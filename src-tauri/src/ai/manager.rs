use crate::ai::manifest::{get_official_manifest, AiModelDto, AiModelEntry, ModelInstallState};
use crate::error::{AppError, AppResult};
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::fs::{self, File};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Instant;

#[derive(Debug, Clone)]
pub struct ActiveDownload {
    pub model_id: String,
    pub bytes_downloaded: Arc<AtomicU64>,
    pub total_bytes: Arc<AtomicU64>,
    pub is_cancelled: Arc<AtomicBool>,
    pub start_time: Instant,
    pub error_msg: Arc<Mutex<Option<String>>>,
    pub is_verifying: Arc<AtomicBool>,
}

pub struct AiModelManager {
    models_dir: PathBuf,
    active_downloads: Arc<Mutex<HashMap<String, ActiveDownload>>>,
    active_model_id: Arc<Mutex<Option<String>>>,
}

impl AiModelManager {
    pub fn new(app_data_dir: &Path) -> Self {
        let models_dir = app_data_dir.join("ai_models");
        let manager = Self {
            models_dir: models_dir.clone(),
            active_downloads: Arc::new(Mutex::new(HashMap::new())),
            active_model_id: Arc::new(Mutex::new(None)),
        };
        let _ = manager.ensure_directories();
        manager.load_initial_active_model();
        manager
    }

    pub fn get_models_dir(&self) -> &PathBuf {
        &self.models_dir
    }

    pub fn get_active_dir(&self) -> PathBuf {
        self.models_dir.join("active")
    }

    pub fn get_downloads_dir(&self) -> PathBuf {
        self.models_dir.join("downloads")
    }

    pub fn ensure_directories(&self) -> AppResult<()> {
        fs::create_dir_all(self.get_active_dir()).map_err(|e| {
            AppError::Internal(format!("Failed to create AI active models dir: {e}"))
        })?;
        fs::create_dir_all(self.get_downloads_dir()).map_err(|e| {
            AppError::Internal(format!("Failed to create AI downloads staging dir: {e}"))
        })?;
        Ok(())
    }

    fn load_initial_active_model(&self) {
        let config_file = self.models_dir.join("active_config.json");
        if config_file.exists() {
            if let Ok(content) = fs::read_to_string(&config_file) {
                if let Ok(val) = serde_json::from_str::<serde_json::Value>(&content) {
                    if let Some(id) = val.get("active_model_id").and_then(|v| v.as_str()) {
                        let model_path = self.get_active_dir().join(format!("{id}.onnx"));
                        if model_path.exists() {
                            let mut lock = self.active_model_id.lock().unwrap();
                            *lock = Some(id.to_string());
                            return;
                        }
                    }
                }
            }
        }

        // If no saved config or file missing, pick the first installed model or recommended
        let active_dir = self.get_active_dir();
        if let Ok(entries) = fs::read_dir(&active_dir) {
            for entry in entries.flatten() {
                let p = entry.path();
                if p.extension().and_then(|ext| ext.to_str()) == Some("onnx") {
                    if let Some(stem) = p.file_stem().and_then(|s| s.to_str()) {
                        let mut lock = self.active_model_id.lock().unwrap();
                        *lock = Some(stem.to_string());
                        return;
                    }
                }
            }
        }
    }

    pub fn get_active_model_path(&self) -> Option<PathBuf> {
        let lock = self.active_model_id.lock().unwrap();
        if let Some(ref id) = *lock {
            let p = self.get_active_dir().join(format!("{id}.onnx"));
            if p.exists() {
                return Some(p);
            }
        }
        // Fallback: check any .onnx in active dir
        if let Ok(entries) = fs::read_dir(self.get_active_dir()) {
            for entry in entries.flatten() {
                let p = entry.path();
                if p.extension().and_then(|ext| ext.to_str()) == Some("onnx") {
                    return Some(p);
                }
            }
        }
        None
    }

    pub fn get_active_model_id(&self) -> Option<String> {
        self.active_model_id.lock().unwrap().clone()
    }

    pub fn set_active_model(&self, model_id: &str) -> AppResult<()> {
        let target_file = self.get_active_dir().join(format!("{model_id}.onnx"));
        if !target_file.exists() {
            return Err(AppError::NotFound(format!(
                "Model {model_id} is not installed"
            )));
        }

        {
            let mut lock = self.active_model_id.lock().unwrap();
            *lock = Some(model_id.to_string());
        }

        let config_file = self.models_dir.join("active_config.json");
        let json = serde_json::json!({
            "active_model_id": model_id,
            "updated_at": chrono::Utc::now().to_rfc3339()
        });
        let _ = fs::write(config_file, json.to_string());
        Ok(())
    }

    pub fn get_models_status(&self) -> Vec<AiModelDto> {
        let manifest = get_official_manifest();
        let active_id = self.active_model_id.lock().unwrap().clone();
        let downloads = self.active_downloads.lock().unwrap().clone();

        manifest
            .into_iter()
            .map(|entry| {
                let model_path = self.get_active_dir().join(format!("{}.onnx", entry.id));
                let is_active = active_id.as_deref() == Some(&entry.id);

                let state = if let Some(dl) = downloads.get(&entry.id) {
                    if let Some(ref err) = *dl.error_msg.lock().unwrap() {
                        ModelInstallState::Error {
                            message: err.clone(),
                        }
                    } else if dl.is_verifying.load(Ordering::Relaxed) {
                        ModelInstallState::Verifying
                    } else {
                        let downloaded = dl.bytes_downloaded.load(Ordering::Relaxed);
                        let total = dl
                            .total_bytes
                            .load(Ordering::Relaxed)
                            .max(entry.file_size_bytes);
                        let elapsed = dl.start_time.elapsed().as_secs_f64().max(0.01);
                        let speed = (downloaded as f64 / elapsed) as u64;
                        let progress_pct = if total > 0 {
                            (downloaded as f32 / total as f32) * 100.0
                        } else {
                            0.0
                        };

                        ModelInstallState::Downloading {
                            progress_pct,
                            bytes_downloaded: downloaded,
                            total_bytes: total,
                            speed_bps: speed,
                        }
                    }
                } else if model_path.exists() {
                    let meta = fs::metadata(&model_path);
                    let size = meta.map(|m| m.len()).unwrap_or(0);
                    ModelInstallState::Ready {
                        active: is_active,
                        local_path: model_path.to_string_lossy().to_string(),
                        file_size_bytes: size,
                        installed_at: "Installed".to_string(),
                    }
                } else {
                    ModelInstallState::NotInstalled
                };

                AiModelDto {
                    manifest: entry,
                    state,
                    is_active,
                }
            })
            .collect()
    }

    pub async fn start_download(self: Arc<Self>, model_id: String) -> AppResult<()> {
        let manifest_entry = get_official_manifest()
            .into_iter()
            .find(|m| m.id == model_id)
            .ok_or_else(|| {
                AppError::NotFound(format!("Model '{model_id}' not found in manifest"))
            })?;

        // Prevent simultaneous downloads of same model
        {
            let downloads = self.active_downloads.lock().unwrap();
            if downloads.contains_key(&model_id) {
                return Ok(());
            }
        }

        let bytes_downloaded = Arc::new(AtomicU64::new(0));
        let total_bytes = Arc::new(AtomicU64::new(manifest_entry.file_size_bytes));
        let is_cancelled = Arc::new(AtomicBool::new(false));
        let error_msg = Arc::new(Mutex::new(None));
        let is_verifying = Arc::new(AtomicBool::new(false));

        let active_download = ActiveDownload {
            model_id: model_id.clone(),
            bytes_downloaded: bytes_downloaded.clone(),
            total_bytes: total_bytes.clone(),
            is_cancelled: is_cancelled.clone(),
            start_time: Instant::now(),
            error_msg: error_msg.clone(),
            is_verifying: is_verifying.clone(),
        };

        {
            let mut downloads = self.active_downloads.lock().unwrap();
            downloads.insert(model_id.clone(), active_download);
        }

        let manager = self.clone();
        tokio::spawn(async move {
            let res = manager
                .execute_download(
                    &manifest_entry,
                    bytes_downloaded,
                    total_bytes,
                    is_cancelled,
                    is_verifying,
                )
                .await;

            if let Err(ref e) = res {
                let mut err_lock = error_msg.lock().unwrap();
                *err_lock = Some(e.to_string());
                log::error!("AI Model download failed for {}: {}", manifest_entry.id, e);
            } else {
                // If this is the recommended model or only model, set active automatically
                if manager.get_active_model_id().is_none()
                    || manifest_entry.id == "manateca-art-embedder-v1"
                {
                    let _ = manager.set_active_model(&manifest_entry.id);
                }
            }

            // Remove from active downloads map after brief grace period so UI sees ready/error
            tokio::time::sleep(std::time::Duration::from_millis(500)).await;
            let mut downloads = manager.active_downloads.lock().unwrap();
            downloads.remove(&manifest_entry.id);
        });

        Ok(())
    }

    async fn execute_download(
        &self,
        entry: &AiModelEntry,
        bytes_downloaded: Arc<AtomicU64>,
        total_bytes: Arc<AtomicU64>,
        is_cancelled: Arc<AtomicBool>,
        is_verifying: Arc<AtomicBool>,
    ) -> AppResult<()> {
        let staging_file = self.get_downloads_dir().join(format!("{}.tmp", entry.id));

        let client = reqwest::Client::builder()
            .timeout(std::time::Duration::from_secs(300))
            .build()
            .map_err(|e| AppError::Internal(format!("Failed to build HTTP client: {e}")))?;

        let mut resp = client
            .get(&entry.download_url)
            .header("User-Agent", "ManaTeca-Desktop/0.1.0")
            .send()
            .await
            .map_err(|e| AppError::Network(format!("Failed to connect to model host: {e}")))?;

        if !resp.status().is_success() {
            return Err(AppError::Network(format!(
                "Model download returned HTTP error: {}",
                resp.status()
            )));
        }

        if let Some(len) = resp.content_length() {
            total_bytes.store(len, Ordering::Relaxed);
        }

        let mut file = File::create(&staging_file)
            .map_err(|e| AppError::Internal(format!("Failed to create staging file: {e}")))?;

        let mut hasher = Sha256::new();

        while let Some(chunk) = resp
            .chunk()
            .await
            .map_err(|e| AppError::Network(format!("Download stream error: {e}")))?
        {
            if is_cancelled.load(Ordering::Relaxed) {
                let _ = fs::remove_file(&staging_file);
                return Err(AppError::Internal("Download cancelled by user".to_string()));
            }

            file.write_all(&chunk)
                .map_err(|e| AppError::Internal(format!("Failed writing chunk to disk: {e}")))?;
            hasher.update(&chunk);
            bytes_downloaded.fetch_add(chunk.len() as u64, Ordering::Relaxed);
        }

        file.flush()
            .map_err(|e| AppError::Internal(format!("Failed flushing downloaded file: {e}")))?;
        drop(file);

        // Verification phase
        is_verifying.store(true, Ordering::Relaxed);
        let calculated_hash = format!("{:x}", hasher.finalize());

        if !calculated_hash.eq_ignore_ascii_case(&entry.sha256) {
            let _ = fs::remove_file(&staging_file);
            return Err(AppError::Internal(format!(
                "SHA-256 Checksum verification failed! Expected {}, got {}. Installation aborted.",
                entry.sha256, calculated_hash
            )));
        }

        // Atomic install to active directory
        let final_path = self.get_active_dir().join(format!("{}.onnx", entry.id));
        fs::rename(&staging_file, &final_path).map_err(|e| {
            AppError::Internal(format!(
                "Failed to atomically install model from staging: {e}"
            ))
        })?;

        log::info!(
            "AI Model {} installed successfully at {:?}",
            entry.id,
            final_path
        );
        Ok(())
    }

    pub fn cancel_download(&self, model_id: &str) -> AppResult<()> {
        let mut downloads = self.active_downloads.lock().unwrap();
        if let Some(dl) = downloads.get(model_id) {
            dl.is_cancelled.store(true, Ordering::Relaxed);
        }
        downloads.remove(model_id);

        let staging_file = self.get_downloads_dir().join(format!("{model_id}.tmp"));
        if staging_file.exists() {
            let _ = fs::remove_file(staging_file);
        }
        Ok(())
    }

    pub fn delete_model(&self, model_id: &str) -> AppResult<()> {
        if model_id.is_empty()
            || model_id.len() > 128
            || model_id.contains('/')
            || model_id.contains('\\')
            || model_id.contains("..")
            || !model_id
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '_' || c == '-')
        {
            return Err(AppError::Validation("ID modello non valido".into()));
        }
        let target = self.get_active_dir().join(format!("{model_id}.onnx"));
        if target.exists() {
            fs::remove_file(&target).map_err(|e| {
                AppError::Internal(format!("Failed to delete model {model_id}: {e}"))
            })?;
        }

        let mut active = self.active_model_id.lock().unwrap();
        if active.as_deref() == Some(model_id) {
            *active = None;
            // Pick fallback if available
            drop(active);
            self.load_initial_active_model();
        }
        Ok(())
    }

    pub fn get_total_storage_used_bytes(&self) -> u64 {
        let mut total = 0u64;
        if let Ok(entries) = fs::read_dir(self.get_active_dir()) {
            for entry in entries.flatten() {
                if let Ok(meta) = entry.metadata() {
                    total += meta.len();
                }
            }
        }
        total
    }
}
