mod catalog;
mod models;

use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{
    atomic::{AtomicBool, AtomicU64, Ordering},
    Arc, Mutex,
};
use std::time::Duration;

use serde::Serialize;
use tauri::{path::BaseDirectory, AppHandle, Manager, State};

use crate::ai::{detect_hardware, AiHardwareInfo};
use crate::db::Database;
use crate::error::{AppError, AppResult};
use crate::scryfall::CardIdentificationService;

#[derive(Clone)]
struct Transfer {
    downloaded: Arc<AtomicU64>,
    total: Arc<AtomicU64>,
    cancelled: Arc<AtomicBool>,
}

impl Transfer {
    fn advance(&self, bytes: u64) {
        self.downloaded.fetch_add(bytes, Ordering::Relaxed);
    }
    fn set_total(&self, bytes: u64) {
        self.total.store(bytes, Ordering::Relaxed);
    }
    fn check(&self) -> AppResult<()> {
        if self.cancelled.load(Ordering::Relaxed) {
            return Err(AppError::Conflict("Download annullato.".into()));
        }
        Ok(())
    }
}

pub struct Assistant {
    root: PathBuf,
    client: reqwest::Client,
    transfers: Mutex<HashMap<String, Transfer>>,
    inference: tokio::sync::Mutex<()>,
}

impl Assistant {
    pub fn new(app_data: &Path) -> Self {
        Self {
            root: app_data.join("ai_models").join("assistant"),
            client: reqwest::Client::builder()
                .user_agent("ManaTeca/0.1 (local assistant)")
                .connect_timeout(Duration::from_secs(15))
                .read_timeout(Duration::from_secs(45))
                .redirect(reqwest::redirect::Policy::limited(5))
                .build()
                .unwrap_or_default(),
            transfers: Mutex::new(HashMap::new()),
            inference: tokio::sync::Mutex::new(()),
        }
    }

    fn network(error: reqwest::Error) -> AppError {
        AppError::Network(
            if error.is_timeout() {
                "Download scaduto."
            } else {
                "Download non riuscito."
            }
            .into(),
        )
    }

    fn active(&self) -> Option<String> {
        let id = fs::read_to_string(self.root.join("active-model.txt")).ok()?;
        models::model(id.trim())
            .ok()
            .filter(|model| model.installed(&self.root))
            .map(|model| model.id.to_owned())
    }

    fn transfer(&self, id: &str, total: u64) -> AppResult<Transfer> {
        fs::create_dir_all(&self.root)?;
        let mut transfers = self.transfers.lock().unwrap();
        if transfers.contains_key(id) {
            return Err(AppError::Conflict("Download già in corso.".into()));
        }
        let state = Transfer {
            downloaded: Arc::new(AtomicU64::new(0)),
            total: Arc::new(AtomicU64::new(total)),
            cancelled: Arc::new(AtomicBool::new(false)),
        };
        transfers.insert(id.into(), state.clone());
        Ok(state)
    }
}

fn runtime(app: &AppHandle) -> AppResult<PathBuf> {
    let relative = Path::new("bin/manateca-assistant/llama-completion.exe");
    let path = app
        .path()
        .resolve(relative, BaseDirectory::Resource)
        .map_err(|_| AppError::Internal("Runtime locale non disponibile.".into()))?;
    if path.is_file() {
        return Ok(path);
    }
    #[cfg(debug_assertions)]
    {
        let dev = Path::new(env!("CARGO_MANIFEST_DIR")).join(relative);
        if dev.is_file() {
            return Ok(dev);
        }
    }
    Err(AppError::NotFound(
        "Il runtime locale Windows x64 non è presente.".into(),
    ))
}

#[derive(Serialize)]
pub struct HardwareStatus {
    hardware: AiHardwareInfo,
    vulkan: Option<models::VulkanDevice>,
    recommended: Option<String>,
    runtime_available: bool,
}

#[tauri::command]
pub async fn assistant_hardware(
    app: AppHandle,
    assistant: State<'_, Arc<Assistant>>,
) -> AppResult<HardwareStatus> {
    let root = assistant.root.clone();
    let runtime = runtime(&app).ok();
    fs::create_dir_all(&root)?;
    tokio::task::spawn_blocking(move || {
        let hardware = detect_hardware(&root);
        let vulkan = runtime.as_deref().and_then(models::probe);
        let recommended = models::MODELS
            .iter()
            .rev()
            .find(|model| {
                (hardware.free_ram_mb >= model.ram_mb
                    || vulkan
                        .as_ref()
                        .is_some_and(|gpu| gpu.free_mb >= model.vram_mb)
                        && hardware.free_ram_mb >= 2048)
                    && (model.installed(&root)
                        || hardware.models_disk_free_mb >= model.bytes().div_ceil(1_048_576) + 128)
            })
            .filter(|_| runtime.is_some())
            .map(|model| model.id.into());
        HardwareStatus {
            hardware,
            vulkan,
            recommended,
            runtime_available: runtime.is_some(),
        }
    })
    .await
    .map_err(|_| AppError::Internal("Rilevamento hardware interrotto.".into()))
}

#[derive(Serialize)]
pub struct TransferStatus {
    id: String,
    downloaded: u64,
    total: u64,
}

#[derive(Serialize)]
pub struct AssistantStatus {
    models: Vec<models::ModelStatus>,
    catalog: catalog::CatalogState,
    downloads: Vec<TransferStatus>,
}

#[tauri::command]
pub fn assistant_status(assistant: State<'_, Arc<Assistant>>) -> AssistantStatus {
    let active = assistant.active();
    AssistantStatus {
        models: models::MODELS
            .iter()
            .map(|model| model.status(&assistant.root, active.as_deref()))
            .collect(),
        catalog: catalog::status(&assistant.root),
        downloads: assistant
            .transfers
            .lock()
            .unwrap()
            .iter()
            .map(|(id, transfer)| TransferStatus {
                id: id.clone(),
                downloaded: transfer.downloaded.load(Ordering::Relaxed),
                total: transfer.total.load(Ordering::Relaxed),
            })
            .collect(),
    }
}

#[tauri::command]
pub async fn assistant_download(id: String, assistant: State<'_, Arc<Assistant>>) -> AppResult<()> {
    let model = models::model(&id)?;
    let transfer = assistant.transfer(&id, model.bytes())?;
    let result = models::download(&assistant, model, &transfer).await;
    assistant.transfers.lock().unwrap().remove(&id);
    result
}

#[tauri::command]
pub async fn assistant_sync_catalog(assistant: State<'_, Arc<Assistant>>) -> AppResult<usize> {
    let transfer = assistant.transfer("catalog", 0)?;
    let result = catalog::sync(&assistant, &transfer).await;
    assistant.transfers.lock().unwrap().remove("catalog");
    result
}

#[tauri::command]
pub fn assistant_cancel(id: String, assistant: State<'_, Arc<Assistant>>) {
    if let Some(transfer) = assistant.transfers.lock().unwrap().get(&id) {
        transfer.cancelled.store(true, Ordering::Relaxed);
    }
}

#[tauri::command]
pub fn assistant_set_model(
    id: Option<String>,
    assistant: State<'_, Arc<Assistant>>,
) -> AppResult<()> {
    let _gate = assistant
        .inference
        .try_lock()
        .map_err(|_| AppError::Conflict("Ricerca in corso.".into()))?;
    fs::create_dir_all(&assistant.root)?;
    let path = assistant.root.join("active-model.txt");
    if let Some(id) = id {
        let model = models::model(&id)?;
        if !model.installed(&assistant.root) {
            return Err(AppError::NotFound("Installa prima il modello.".into()));
        }
        let staging = path.with_extension("part");
        fs::write(&staging, model.id)?;
        fs::rename(&staging, &path)?;
    } else if path.is_file() {
        fs::remove_file(path)?;
    }
    Ok(())
}

#[tauri::command]
pub fn assistant_remove_model(id: String, assistant: State<'_, Arc<Assistant>>) -> AppResult<()> {
    let model = models::model(&id)?;
    let _gate = assistant
        .inference
        .try_lock()
        .map_err(|_| AppError::Conflict("Ricerca in corso.".into()))?;
    let transfers = assistant.transfers.lock().unwrap();
    if transfers.contains_key(&id) {
        return Err(AppError::Conflict("Annulla prima il download.".into()));
    }
    if assistant.active().as_deref() == Some(&id) {
        fs::remove_file(assistant.root.join("active-model.txt"))?;
    }
    models::remove(&assistant.root, model)
}

#[tauri::command]
pub async fn assistant_search(
    question: String,
    use_online: bool,
    allow_gpu: bool,
    app: AppHandle,
    assistant: State<'_, Arc<Assistant>>,
    db: State<'_, Arc<Database>>,
    scryfall: State<'_, Arc<CardIdentificationService>>,
) -> AppResult<catalog::Answer> {
    let text = question.trim();
    if text.is_empty() || text.chars().count() > 800 {
        return Err(AppError::Validation("Scrivi da 1 a 800 caratteri.".into()));
    }
    let _gate = assistant
        .inference
        .try_lock()
        .map_err(|_| AppError::Conflict("Ricerca in corso.".into()))?;
    let mut plan = catalog::plan_from_query(text);
    let mut backend = "local-filters".to_string();
    let mut warning = None;
    if let Some(model) = assistant
        .active()
        .as_deref()
        .and_then(|id| models::model(id).ok())
    {
        let root = assistant.root.clone();
        let question = text.to_owned();
        let model_result = match runtime(&app) {
            Ok(runtime) => tokio::task::spawn_blocking(move || {
                models::interpret(&runtime, &root, model, &question, allow_gpu)
            })
            .await
            .map_err(|_| AppError::Internal("Processo locale interrotto.".into()))?,
            Err(error) => Err(error),
        };
        match model_result {
            Ok((generated, device)) => {
                catalog::refine(&mut plan, &generated);
                backend = device;
            }
            Err(_) => {
                warning = Some(
                    "Modello non disponibile per questa ricerca. Ho usato i filtri locali.".into(),
                );
            }
        }
    }
    catalog::search(
        &assistant.root,
        &db,
        &scryfall,
        plan,
        backend,
        use_online,
        warning,
    )
    .await
}
