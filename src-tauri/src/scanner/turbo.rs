use std::path::{Path, PathBuf};
use std::sync::{
    atomic::{AtomicBool, Ordering},
    Arc, Mutex,
};
use std::time::{Duration, Instant};

use base64::{engine::general_purpose::STANDARD, Engine};
use chrono::Utc;
use rusqlite::{params, Connection, OpenFlags, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tauri::{AppHandle, Emitter, Manager, State};
use tokio::sync::Notify;
use uuid::Uuid;

use super::turbo_worker::Worker;
use crate::db::Database;
use crate::error::{AppError, AppResult};
use crate::models::AddScryfallCardInput;
use crate::recognition::{DetectedCardCropDto, RawCardDetection, ScanSettingsDto};

mod matching;

const MAX_CAPTURE_BYTES: usize = 8 * 1024 * 1024;
const MAX_RETAINED_BYTES: i64 = 2 * 1024 * 1024 * 1024;
const MAX_PENDING: i64 = 300;
// Includes the normalized PNG, its thumbnail, metadata and room for SQLite overhead.
const CAPTURE_RESERVE: i64 = 4 * 1024 * 1024;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AutoSave {
    language: String,
    finish: String,
    condition: String,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct Capture {
    id: String,
    session_id: String,
    image: String,
    thumbnail: String,
    corners: Option<[[f64; 2]; 4]>,
    quality: Value,
    settings: ScanSettingsDto,
    auto_save: Option<AutoSave>,
    #[serde(default)]
    live_oracle: Option<String>,
}

#[derive(Serialize, Deserialize)]
struct CaptureOptions {
    corners: Option<[[f64; 2]; 4]>,
    quality: Value,
    settings: ScanSettingsDto,
    auto_save: Option<AutoSave>,
    #[serde(default)]
    rotation: Option<i32>,
    #[serde(default)]
    live_oracle: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct Job {
    id: String,
    session_id: String,
    sequence: i64,
    captured_at: i64,
    state: String,
    recognized: bool,
    attempts: i64,
    error: Option<String>,
    thumbnail: Option<String>,
    saved_at: Option<i64>,
    metrics: Value,
    title: Option<String>,
    reason: Option<String>,
}

#[derive(Serialize)]
pub struct Snapshot {
    jobs: Vec<Job>,
    acquired: i64,
    recognized: i64,
    review: i64,
    saved: i64,
    backlog: i64,
    failed: i64,
}

struct Work {
    id: String,
    image: Vec<u8>,
    options: CaptureOptions,
    save: Option<AddScryfallCardInput>,
    captured_at: i64,
}

pub struct Turbo {
    root: PathBuf,
    store: Mutex<Option<(Connection, std::fs::File)>>,
    probe: Mutex<Lane>,
    wake: Notify,
    started: AtomicBool,
}

fn data_error(error: serde_json::Error) -> AppError {
    AppError::Internal(format!("Dati coda Webcam Turbo: {error}"))
}

fn valid_id(value: &str) -> bool {
    value
        .strip_prefix("turbo-")
        .and_then(|s| Uuid::parse_str(s).ok())
        .is_some()
}

fn image_bytes(data: &str, limit: usize) -> AppResult<Vec<u8>> {
    let data = data
        .strip_prefix("data:image/jpeg;base64,")
        .or_else(|| data.strip_prefix("data:image/png;base64,"))
        .unwrap_or(data);
    if data.len() > limit.div_ceil(3) * 4 {
        return Err(AppError::Validation(
            "Immagine troppo grande per Webcam Turbo".into(),
        ));
    }
    let bytes = STANDARD
        .decode(data)
        .map_err(|_| AppError::Validation("Immagine non valida".into()))?;
    let supported =
        bytes.starts_with(&[0xff, 0xd8, 0xff]) || bytes.starts_with(b"\x89PNG\r\n\x1a\n");
    if bytes.len() > limit || !supported {
        return Err(AppError::Validation("Immagine non valida".into()));
    }
    Ok(bytes)
}

impl Turbo {
    pub(crate) fn detect_live_geometry(&self, image: &str) -> AppResult<Value> {
        let bytes = image_bytes(image, 256 * 1024)?;
        self.probe
            .lock()
            .map_err(|_| AppError::Internal("Rilevatore non disponibile".into()))?
            .worker
            .request(
                &json!({
                    "image_base64": STANDARD.encode(bytes), "output_dir": null, "detect_only": true,
                    "source": "webcam", "scan_mode": "quick"
                }),
                Duration::from_secs(6),
            )
    }

    pub fn new(root: PathBuf) -> Self {
        Self {
            root,
            store: Mutex::new(None),
            probe: Mutex::default(),
            wake: Notify::new(),
            started: AtomicBool::new(false),
        }
    }

    fn open(path: &Path) -> AppResult<Connection> {
        let conn = Connection::open(path)?;
        conn.execute_batch(
            "PRAGMA journal_mode = WAL;
             PRAGMA synchronous = FULL;
             PRAGMA max_page_count = 524288;
             CREATE TABLE IF NOT EXISTS jobs (
                seq INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL UNIQUE, session_id TEXT NOT NULL,
                captured_at INTEGER NOT NULL, state TEXT NOT NULL, attempts INTEGER NOT NULL DEFAULT 0,
                image BLOB, thumbnail TEXT, options TEXT NOT NULL, result TEXT,
                recognized INTEGER NOT NULL DEFAULT 0, save_input TEXT, saved_at INTEGER,
                error TEXT, metrics TEXT NOT NULL DEFAULT '{}'
             );
             UPDATE jobs SET state = 'queued' WHERE state = 'processing';
             UPDATE jobs SET state = 'queued_save' WHERE state = 'saving';",
        )?;
        Ok(conn)
    }

    fn with_store<T>(
        &self,
        operation: impl FnOnce(&mut Connection) -> AppResult<T>,
    ) -> AppResult<T> {
        let mut store = self
            .store
            .lock()
            .map_err(|_| AppError::Internal("Coda Turbo non disponibile".into()))?;
        if store.is_none() {
            std::fs::create_dir_all(&self.root)?;
            let lock = std::fs::OpenOptions::new()
                .read(true)
                .write(true)
                .create(true)
                .truncate(false)
                .open(self.root.join("queue.lock"))?;
            lock.try_lock()
                .map_err(|error| AppError::Conflict(format!("Coda Turbo in uso: {error}")))?;
            *store = Some((Self::open(&self.root.join("queue.sqlite"))?, lock));
        }
        operation(&mut store.as_mut().expect("queue opened").0)
    }

    fn accept(&self, capture: Capture) -> AppResult<()> {
        if !valid_id(&capture.id) || Uuid::parse_str(&capture.session_id).is_err() {
            return Err(AppError::Validation(
                "Identificativo di acquisizione non valido".into(),
            ));
        }
        let image = image_bytes(&capture.image, MAX_CAPTURE_BYTES)?;
        image_bytes(&capture.thumbnail, 64 * 1024)?;
        let options = serde_json::to_string(&CaptureOptions {
            corners: capture.corners,
            live_oracle: capture.live_oracle,
            quality: capture.quality,
            settings: capture.settings,
            auto_save: capture.auto_save,
            rotation: None,
        })
        .map_err(data_error)?;
        if options.len() > 8192 {
            return Err(AppError::Validation(
                "Parametri di acquisizione troppo grandi".into(),
            ));
        }
        self.with_store(|conn| {
            let tx = conn.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
            if tx.query_row("SELECT 1 FROM jobs WHERE id = ?1", [&capture.id], |_| Ok(()))
                .optional()?.is_some() {
                return Ok(());
            }
            let (pending, retained): (i64, i64) = tx.query_row(
                "SELECT COUNT(CASE WHEN state NOT IN ('saved','discarded') THEN 1 END),
                   COALESCE(SUM(CASE WHEN image IS NULL THEN 0 ELSE 2 * length(image) + length(thumbnail)
                     + CASE WHEN state IN ('saved','discarded') THEN 0 ELSE ?1 END END), 0)
                 FROM jobs",
                [CAPTURE_RESERVE], |row| Ok((row.get(0)?, row.get(1)?)),
            )?;
            if pending >= MAX_PENDING {
                return Err(AppError::Conflict(format!("Coda di revisione piena ({pending} acquisizioni da gestire). Conferma o scarta le carte in coda")));
            }
            if retained + 2 * image.len() as i64 + CAPTURE_RESERVE > MAX_RETAINED_BYTES {
                return Err(AppError::Conflict("Spazio riservato alle scansioni esaurito (2 GiB). Conferma o scarta le carte in coda".into()));
            }
            tx.execute(
                "INSERT INTO jobs(id, session_id, captured_at, state, image, thumbnail, options)
                 VALUES (?1, ?2, ?3, 'queued', ?4, ?5, ?6)",
                params![capture.id, capture.session_id, Utc::now().timestamp_millis(), image, capture.thumbnail, options],
            )?;
            tx.commit()?;
            Ok(())
        })?;
        self.wake.notify_waiters();
        Ok(())
    }

    fn purge_finalized_images(&self, id: &str) -> AppResult<()> {
        if !valid_id(id) {
            return Err(AppError::Validation(
                "Identificativo Turbo non valido".into(),
            ));
        }
        self.with_store(|conn| {
            let finalized: bool = conn.query_row(
                "SELECT EXISTS(SELECT 1 FROM jobs WHERE id = ?1 AND state IN ('saved','discarded'))",
                [id], |row| row.get(0),
            )?;
            if !finalized { return Ok(()); }
            let crops = self.root.join("crops");
            let target = crops.join(id);
            match std::fs::symlink_metadata(&target) {
                Ok(_) => {
                    let resolved_root = crops.canonicalize()?;
                    let resolved_target = target.canonicalize()?;
                    if resolved_target == resolved_root || !resolved_target.starts_with(&resolved_root) {
                        return Err(AppError::Validation("Percorso foto Turbo esterno alla cartella di scansione".into()));
                    }
                    match std::fs::remove_dir_all(&target) {
                        Ok(()) => {},
                        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {},
                        Err(error) => return Err(error.into()),
                    }
                },
                Err(error) if error.kind() == std::io::ErrorKind::NotFound => {},
                Err(error) => return Err(error.into()),
            }
            conn.execute(
                "UPDATE jobs SET image = NULL, thumbnail = NULL, save_input = NULL, error = NULL,
                 result = CASE WHEN result IS NULL THEN NULL ELSE
                   json_remove(result, '$.crop_image_url', '$.crop_image_path', '$.source_image_path') END
                 WHERE id = ?1 AND state IN ('saved','discarded')", [id],
            )?;
            Ok(())
        })
    }

    fn purge_with_notice(&self, id: &str) {
        if let Err(error) = self.purge_finalized_images(id) {
            let message = format!("Foto della scansione non eliminate: {error}");
            log::warn!(target: "manateca_turbo", "{id}: {message}");
            let _ = self.with_store(|conn| {
                conn.execute(
                    "UPDATE jobs SET error = ?2 WHERE id = ?1 AND state IN ('saved','discarded')",
                    params![id, message],
                )?;
                Ok(())
            });
        }
    }

    fn purge_finalized(&self, database: &Database) -> AppResult<()> {
        let jobs = self.with_store(|conn| {
            let mut statement =
                conn.prepare("SELECT id,state FROM jobs WHERE state IN ('saved','discarded')")?;
            let jobs = statement
                .query_map([], |row| {
                    Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
                })?
                .collect::<Result<Vec<_>, _>>()?;
            Ok(jobs)
        })?;
        for (id, state) in jobs {
            if state == "discarded" || database.turbo_receipt_exists(&id)? {
                self.purge_with_notice(&id);
            }
        }
        Ok(())
    }

    fn discard(&self, ids: Vec<String>) -> AppResult<Vec<String>> {
        if ids.len() > 500 || ids.iter().any(|id| !valid_id(id)) {
            return Err(AppError::Validation("Selezione Turbo non valida".into()));
        }
        let discarded = self.with_store(|conn| {
            let tx = conn.transaction()?;
            let mut discarded = Vec::new();
            for id in ids {
                let changed = tx.execute(
                    "UPDATE jobs SET state = 'discarded' WHERE id = ?1 AND state IN ('review','no_match','failed')", [&id],
                )?;
                let state: Option<String> = tx.query_row("SELECT state FROM jobs WHERE id = ?1", [&id], |row| row.get(0)).optional()?;
                // A rejected write exists only in the frontend; discarding it is idempotent.
                if changed != 0 || state.is_none() || state.as_deref() == Some("discarded") { discarded.push(id); }
            }
            tx.commit()?;
            Ok(discarded)
        })?;
        for id in &discarded {
            self.purge_with_notice(id);
        }
        self.wake.notify_waiters();
        Ok(discarded)
    }

    #[cfg(test)]
    fn claim(&self) -> AppResult<Option<Work>> {
        self.claim_kind(None)
    }

    fn claim_kind(&self, saving: Option<bool>) -> AppResult<Option<Work>> {
        self.with_store(|conn| {
            let tx = conn.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
            let item = tx
                .query_row(
                    "SELECT id, CASE WHEN state = 'queued' THEN image ELSE X'' END, options,
                   CASE WHEN state = 'queued_save' THEN save_input ELSE NULL END, captured_at
                 FROM jobs WHERE state IN ('queued', 'queued_save')
                 AND (?1 IS NULL OR state = CASE WHEN ?1 THEN 'queued_save' ELSE 'queued' END)
                 ORDER BY CASE WHEN state = 'queued_save' THEN 0 ELSE 1 END, seq LIMIT 1",
                    [saving],
                    |r| {
                        Ok((
                            r.get::<_, String>(0)?,
                            r.get::<_, Vec<u8>>(1)?,
                            r.get::<_, String>(2)?,
                            r.get::<_, Option<String>>(3)?,
                            r.get::<_, i64>(4)?,
                        ))
                    },
                )
                .optional()?;
            let Some((id, image, options, save, captured_at)) = item else {
                return Ok(None);
            };
            let parsed = (|| {
                Ok::<Work, serde_json::Error>(Work {
                    id: id.clone(),
                    image,
                    options: serde_json::from_str(&options)?,
                    save: save.as_deref().map(serde_json::from_str).transpose()?,
                    captured_at,
                })
            })();
            let work = match parsed {
                Ok(work) => work,
                Err(error) => {
                    tx.execute(
                        "UPDATE jobs SET state = 'failed', error = ?2 WHERE id = ?1",
                        params![id, data_error(error).to_string()],
                    )?;
                    tx.commit()?;
                    return Err(AppError::Internal(
                        "Acquisizione danneggiata, spostata negli errori".into(),
                    ));
                }
            };
            tx.execute(
                "UPDATE jobs SET state = ?2, attempts = attempts + 1 WHERE id = ?1",
                params![
                    id,
                    if work.save.is_some() {
                        "saving"
                    } else {
                        "processing"
                    }
                ],
            )?;
            tx.commit()?;
            Ok(Some(work))
        })
    }

    fn complete(
        &self,
        work: &Work,
        lane: &mut Lane,
        db: &Database,
        model: Option<PathBuf>,
    ) -> AppResult<()> {
        if let Some(input) = &work.save {
            let start = Instant::now();
            db.add_turbo_capture(&work.id, input.clone())?;
            self.with_store(|conn| {
                conn.execute(
                    "UPDATE jobs SET state = 'saved', saved_at = ?2, error = NULL,
                     metrics = json_set(metrics, '$.inventory_ms', ?3) WHERE id = ?1",
                    params![
                        work.id,
                        Utc::now().timestamp_millis(),
                        start.elapsed().as_millis() as i64
                    ],
                )?;
                Ok(())
            })?;
            // Inventory and its receipt are durable before any scan image is removed.
            self.purge_with_notice(&work.id);
            return Ok(());
        }
        let start = Instant::now();
        let dir = self.root.join("crops").join(&work.id);
        let manual_orientation = work.options.rotation.is_some();
        let mut request = json!({
            "image_base64": STANDARD.encode(&work.image), "output_dir": dir,
            "corners": work.options.corners, "source": "webcam",
            "model_path": model, "device": "cpu", "scan_mode": "quick",
            "skip_ocr": !manual_orientation, "upright_angle": work.options.rotation
        });
        if work.options.settings.diagnostic_mode == Some(true) {
            request["diagnostic_dir"] = json!(dir.join("diagnostic"));
        }
        log::debug!(target: "manateca_turbo", "{} frame → worker", work.id);
        let mut response = lane.worker.request(&request, Duration::from_secs(45))?;
        log::debug!(target: "manateca_turbo", "{} worker response: {}", work.id, response["status"]);
        let mut metrics = response["metrics"].take();
        if !metrics.is_object() {
            metrics = json!({});
        }
        metrics["queue_wait_ms"] = json!((Utc::now().timestamp_millis()
            - work.captured_at
            - start.elapsed().as_millis() as i64)
            .max(0));
        let mut result = None;
        let mut input = None;
        if let Some(raw) = take_raw(&mut response)? {
            let match_start = Instant::now();
            let mut decision = matching::resolve(
                lane.catalog(db)?,
                &work.id,
                raw,
                &work.options,
                manual_orientation,
            )?;
            let mut match_ms = match_start.elapsed();
            if decision.needs_ocr {
                request["skip_ocr"] = json!(false);
                request["scan_mode"] = json!("normal");
                response = lane.worker.request(&request, Duration::from_secs(45))?;
                if let Some(raw) = take_raw(&mut response)? {
                    let match_start = Instant::now();
                    decision = matching::resolve(
                        lane.catalog(db)?,
                        &work.id,
                        raw.clone(),
                        &work.options,
                        true,
                    )?;
                    match_ms += match_start.elapsed();
                    metrics["ocr_ms"] = response["metrics"]["ocr_ms"].clone();
                    metrics["second_pass"] = response["metrics"].take();
                    if decision.crop.confidence_status != "high"
                        && crate::recognition::has_informative_ocr_title(
                            raw.ocr_cleaned_title.as_deref().unwrap_or_default(),
                        )
                    {
                        if let Some(engine) = &lane.recognition {
                            let lookup_start = Instant::now();
                            let mut fallback =
                                tauri::async_runtime::block_on(engine.process_raw_detection(
                                    raw,
                                    Some(work.id.clone()),
                                    None,
                                    &work.options.settings,
                                ));
                            metrics["shared_recognition_ms"] =
                                json!(lookup_start.elapsed().as_millis() as i64);
                            if fallback.suggested_card.is_some()
                                || !fallback.candidate_cards.is_empty()
                            {
                                fallback.selected_printing = None;
                                fallback.is_auto_selected = false;
                                decision.crop = fallback;
                                decision.save = None;
                            }
                        }
                    }
                }
            }
            metrics["matching_and_catalog_ms"] = json!(match_ms.as_millis() as i64);
            input = decision.save;
            result = Some(decision.crop);
        }
        metrics["recognition_ms"] = json!(start.elapsed().as_millis() as i64);
        metrics["capture_to_result_ms"] = json!(Utc::now().timestamp_millis() - work.captured_at);
        metrics["capture_quality"] = work.options.quality.clone();
        self.finish_recognition(&work.id, result, input, metrics)
    }

    fn finish_recognition(
        &self,
        id: &str,
        result: Option<DetectedCardCropDto>,
        input: Option<AddScryfallCardInput>,
        metrics: Value,
    ) -> AppResult<()> {
        let recognized = result
            .as_ref()
            .is_some_and(|crop| crop.confidence_status == "high");
        let state = if input.is_some() {
            "queued_save"
        } else if result
            .as_ref()
            .is_some_and(|crop| !crop.candidate_cards.is_empty())
        {
            "review"
        } else {
            "no_match"
        };
        self.with_store(|conn| {
            conn.execute(
                "UPDATE jobs SET state = ?2, result = ?3, save_input = ?4, recognized = ?5, metrics = ?6, error = NULL
                 WHERE id = ?1 AND state = 'processing'",
                params![id, state, result.map(|crop| serde_json::to_string(&crop)).transpose().map_err(data_error)?,
                    input.map(|item| serde_json::to_string(&item)).transpose().map_err(data_error)?, recognized, metrics.to_string()],
            )?;
            log::debug!(target: "manateca_turbo", "{id} recognition → persisted {state}");
            Ok(())
        })
    }

    fn fail(&self, id: &str, message: &str) -> AppResult<()> {
        self.with_store(|conn| {
            conn.execute("UPDATE jobs SET state = CASE WHEN state = 'saving' THEN 'save_failed' ELSE 'failed' END,
                error = ?2 WHERE id = ?1", params![id, message])?;
            Ok(())
        })
    }
}

fn take_raw(value: &mut Value) -> AppResult<Option<RawCardDetection>> {
    let first = value["cards"]
        .as_array_mut()
        .and_then(|cards| cards.first_mut());
    first
        .map(|card| serde_json::from_value(card.take()).map_err(data_error))
        .transpose()
}

#[derive(Default)]
struct Lane {
    worker: Worker,
    catalog: Option<Connection>,
    interrupted: Option<(String, String)>,
    recognition: Option<crate::recognition::RecognitionEngine>,
}

impl Lane {
    fn catalog(&mut self, db: &Database) -> AppResult<&Connection> {
        if self.catalog.is_none() {
            let conn =
                Connection::open_with_flags(db.get_path(), OpenFlags::SQLITE_OPEN_READ_ONLY)?;
            conn.busy_timeout(Duration::from_secs(2))?;
            self.catalog = Some(conn);
        }
        Ok(self.catalog.as_ref().expect("catalog opened"))
    }

    fn probe_frame(
        &mut self,
        request: Value,
        threshold: Option<f64>,
        db: &Database,
    ) -> AppResult<Value> {
        let mut result = self.worker.request(&request, Duration::from_secs(6))?;
        let match_started = Instant::now();
        if let Some(card) = result["cards"]
            .as_array_mut()
            .and_then(|cards| cards.first_mut())
        {
            let descriptors = card["artwork_descriptors"].take();
            if descriptors.is_array() {
                match self.catalog(db).and_then(|catalog| {
                    matching::live_identity(catalog, descriptors, threshold.unwrap_or(0.70))
                }) {
                    Ok(identity) => card["identity"] = identity,
                    Err(error) => {
                        log::warn!(target: "manateca_turbo", "Live artwork unavailable: {error}")
                    }
                }
            }
        }
        result["metrics"]["artwork_match_ms"] =
            json!(match_started.elapsed().as_secs_f64() * 1000.0);
        Ok(result)
    }
}

fn start_lanes(app: &AppHandle, turbo: &Arc<Turbo>) {
    if turbo.started.swap(true, Ordering::AcqRel) {
        return;
    }
    let db = app.state::<Arc<Database>>().inner().clone();
    let ai = app
        .state::<Arc<crate::ai::AiModelManager>>()
        .inner()
        .clone();
    let service = app
        .state::<Arc<crate::scryfall::CardIdentificationService>>()
        .inner()
        .clone();
    {
        let runner = turbo.clone();
        let database = db.clone();
        let event_app = app.clone();
        tauri::async_runtime::spawn_blocking(move || {
            if let Err(error) = runner.purge_finalized(&database) {
                log::warn!(target: "manateca_turbo", "Pulizia foto concluse: {error}");
            }
            let _ = event_app.emit("turbo:changed", ());
        });
    }
    for saving in [false, false, true] {
        let (turbo, db, ai) = (turbo.clone(), db.clone(), ai.clone());
        let app = app.clone();
        let engine =
            crate::recognition::RecognitionEngine::with_database(service.clone(), db.clone())
                .with_ai_model(ai.get_active_model_path());
        let lane = Arc::new(Mutex::new(Lane {
            recognition: Some(engine),
            ..Lane::default()
        }));
        tauri::async_runtime::spawn(async move {
            loop {
                let notified = turbo.wake.notified();
                tokio::pin!(notified);
                notified.as_mut().enable();
                let (runner, db, ai, lane) = (turbo.clone(), db.clone(), ai.clone(), lane.clone());
                let event_app = app.clone();
                let result = tokio::task::spawn_blocking(move || {
                    let mut lane = lane
                        .lock()
                        .map_err(|_| AppError::Internal("Worker Turbo non disponibile".into()))?;
                    if let Some((id, message)) = &lane.interrupted {
                        runner.fail(id, message)?;
                        lane.interrupted = None;
                    }
                    let Some(work) = runner.claim_kind(Some(saving))? else {
                        return Ok::<_, AppError>(false);
                    };
                    let _ = event_app.emit("turbo:changed", ());
                    if let Err(error) =
                        runner.complete(&work, &mut lane, &db, ai.get_active_model_path())
                    {
                        let message = error.to_string();
                        if let Err(storage_error) = runner.fail(&work.id, &message) {
                            lane.interrupted = Some((work.id, message));
                            return Err(storage_error);
                        }
                    }
                    Ok(true)
                })
                .await;
                match result {
                    Ok(Ok(true)) => {
                        let _ = app.emit("turbo:changed", ());
                    }
                    Ok(Ok(false)) => notified.await,
                    Ok(Err(error)) => {
                        log::error!("Webcam Turbo: {error}");
                        let _ = app.emit("turbo:changed", ());
                        tokio::time::sleep(Duration::from_secs(2)).await;
                    }
                    Err(error) => {
                        log::error!("Webcam Turbo: {error}");
                        tokio::time::sleep(Duration::from_secs(2)).await;
                    }
                }
            }
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn capture(session: &str) -> Capture {
        let jpeg = format!(
            "data:image/jpeg;base64,{}",
            STANDARD.encode([0xff, 0xd8, 0xff, 0xd9])
        );
        Capture {
            id: format!("turbo-{}", Uuid::new_v4()),
            session_id: session.into(),
            image: jpeg.clone(),
            thumbnail: jpeg,
            corners: None,
            quality: json!({"sharpness": 20}),
            settings: ScanSettingsDto::default(),
            auto_save: None,
            live_oracle: None,
        }
    }

    #[test]
    fn accepted_captures_survive_restart_and_are_claimed_once() {
        let directory = tempfile::tempdir().unwrap();
        let queue = Turbo::new(directory.path().into());
        let session = Uuid::new_v4().to_string();
        let first = capture(&session);
        let id = first.id.clone();
        let mut retry = capture(&session);
        retry.id = id.clone();
        queue.accept(first).unwrap();
        queue.accept(retry).unwrap();
        queue.accept(capture(&session)).unwrap();
        assert_eq!(queue.claim().unwrap().unwrap().id, id);
        assert_ne!(queue.claim().unwrap().unwrap().id, id);
        assert!(queue.claim().unwrap().is_none());
        let competing_process = Turbo::new(directory.path().into());
        assert!(competing_process.claim().is_err());
        drop(queue);
        assert_eq!(competing_process.claim().unwrap().unwrap().id, id);
        assert_ne!(competing_process.claim().unwrap().unwrap().id, id);
        assert!(competing_process.claim().unwrap().is_none());
    }

    #[test]
    fn lossless_capture_preserves_native_pixels_and_accepts_legacy_jpeg() {
        let directory = tempfile::tempdir().unwrap();
        let queue = Turbo::new(directory.path().into());
        let session = Uuid::new_v4().to_string();
        let fixture_path = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("tests/fixtures/zhao_ruthless_admiral_crop.png");
        let Ok(png) = std::fs::read(&fixture_path) else {
            return;
        };
        let mut request = capture(&session);
        let id = request.id.clone();
        request.image = format!("data:image/png;base64,{}", STANDARD.encode(&png));
        queue.accept(request).unwrap();
        queue.accept(capture(&session)).unwrap();
        drop(queue);
        let restored = Turbo::new(directory.path().into());
        let row = restored.review_row(&id, false).unwrap().unwrap();
        assert_eq!(row["confidence_status"], "processing");
        assert_eq!(restored.claim().unwrap().unwrap().image, png);
        assert!(restored
            .claim()
            .unwrap()
            .unwrap()
            .image
            .starts_with(&[0xff, 0xd8, 0xff]));
        assert!(image_bytes("data:image/png;base64,aGVsbG8=", MAX_CAPTURE_BYTES).is_err());
        assert!(image_bytes(&STANDARD.encode(&png), png.len() - 1).is_err());
    }

    #[test]
    fn saved_webcam_crop_is_visible_before_and_after_worker() {
        let _ = env_logger::builder().is_test(true).try_init();
        let directory = tempfile::tempdir().unwrap();
        let db = Database::init_file(&directory.path().join("test-collection.db")).unwrap();
        let queue = Turbo::new(directory.path().join("turbo"));
        let fixture_path = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("tests/fixtures/zhao_ruthless_admiral_crop.jpg");
        let Ok(fixture) = std::fs::read(&fixture_path) else {
            return;
        };
        let mut attempt = capture(&Uuid::new_v4().to_string());
        attempt.image = format!("data:image/jpeg;base64,{}", STANDARD.encode(fixture));
        attempt.corners = Some([[0.02, 0.02], [0.98, 0.02], [0.98, 0.98], [0.02, 0.98]]);
        attempt.settings.diagnostic_mode = Some(true);
        let id = attempt.id.clone();
        println!("[Turbo replay] saved webcam capture {id}");
        queue.accept(attempt).unwrap();
        let before = queue.review_row(&id, false).unwrap().unwrap();
        assert_eq!(before["confidence_status"], "processing");
        println!(
            "[Turbo replay] queued row {id}: {}",
            before["confidence_status"]
        );
        let work = queue.claim().unwrap().unwrap();
        queue
            .complete(&work, &mut Lane::default(), &db, None)
            .unwrap();
        let after = queue.review_row(&id, false).unwrap().unwrap();
        assert_eq!(after["id"], id);
        assert_ne!(after["confidence_status"], "processing");
        assert!(directory
            .path()
            .join("turbo/crops")
            .join(&id)
            .join("diagnostic/stage_F_ocr_title_strip.png")
            .is_file());
        println!(
            "[Turbo replay] final row {id}: {}",
            after["confidence_status"]
        );
    }

    #[test]
    #[ignore = "requires a saved-frame manifest and a snapshot of the local artwork index"]
    fn replay_saved_frames_with_local_index() {
        #[derive(Deserialize)]
        struct ReplayFrame {
            name: String,
            jpeg: PathBuf,
            corners: [[f64; 2]; 4],
        }
        let manifest = std::env::var("MANATECA_REPLAY_MANIFEST").unwrap();
        let source_db = std::env::var("MANATECA_REPLAY_DB_COPY").unwrap();
        let model = PathBuf::from(std::env::var("MANATECA_REPLAY_MODEL").unwrap());
        let directory = tempfile::tempdir().unwrap();
        let database_path = directory.path().join("collection-copy.db");
        std::fs::copy(source_db, &database_path).unwrap();
        let db = Arc::new(Database::init_file(&database_path).unwrap());
        let queue = Turbo::new(directory.path().join("turbo"));
        let session = Uuid::new_v4().to_string();
        let mut lane = Lane::default();
        if std::env::var("MANATECA_REPLAY_ONLINE").as_deref() == Ok("1") {
            let service = Arc::new(crate::scryfall::CardIdentificationService::new(
                db.get_conn(),
            ));
            lane.recognition = Some(crate::recognition::RecognitionEngine::with_database(
                service,
                db.clone(),
            ));
        }
        let frames: Vec<ReplayFrame> =
            serde_json::from_slice(&std::fs::read(manifest).unwrap()).unwrap();
        assert!(!frames.is_empty());
        for frame in frames {
            let mut attempt = capture(&session);
            let jpeg = std::fs::read(frame.jpeg).unwrap();
            attempt.image = format!("data:image/jpeg;base64,{}", STANDARD.encode(&jpeg));
            attempt.corners = Some(frame.corners);
            let id = attempt.id.clone();
            queue.accept(attempt).unwrap();
            assert_eq!(
                queue.review_row(&id, false).unwrap().unwrap()["confidence_status"],
                "processing"
            );
            let work = queue.claim().unwrap().unwrap();
            queue
                .complete(&work, &mut lane, &db, Some(model.clone()))
                .unwrap();
            let row = queue.review_row(&id, false).unwrap().unwrap();
            assert_ne!(row["confidence_status"], "processing");
            println!(
                "[Replay result] {}",
                json!({
                    "frame": frame.name, "id": id, "status": row["confidence_status"],
                    "ocr": row["ocr_cleaned_title"], "selected": row["selected_printing"]["name"],
                    "suggested": row["suggested_card"]["name"], "artwork": row["best_artwork_match"]["card_name"],
                    "score": row["confidence_score"], "reason": row["diagnostic"]["candidate_rejection_reason"],
                })
            );
        }
    }

    #[test]
    #[ignore = "requires a continuous replay manifest and a snapshot of the local artwork index"]
    fn replay_live_frames() {
        #[derive(Deserialize)]
        struct Frame {
            name: String,
            jpeg: PathBuf,
            width: f64,
            height: f64,
            capture: bool,
        }
        let directory = tempfile::tempdir().unwrap();
        let database_path = directory.path().join("collection-copy.db");
        std::fs::copy(
            std::env::var("MANATECA_REPLAY_DB_COPY").unwrap(),
            &database_path,
        )
        .unwrap();
        let db = Database::init_file(&database_path).unwrap();
        let model = PathBuf::from(std::env::var("MANATECA_REPLAY_MODEL").unwrap());
        let frames: Vec<Frame> = serde_json::from_slice(
            &std::fs::read(std::env::var("MANATECA_LIVE_REPLAY_MANIFEST").unwrap()).unwrap(),
        )
        .unwrap();
        assert!(!frames.is_empty());
        let queue = Turbo::new(directory.path().join("turbo"));
        let mut probe = Lane::default();
        let mut recognizer = Lane::default();
        let session = Uuid::new_v4().to_string();
        for frame in frames {
            let bytes = std::fs::read(frame.jpeg).unwrap();
            let image = STANDARD.encode(bytes);
            let start = Instant::now();
            let probe_result = probe.probe_frame(json!({
                "image_base64": image, "output_dir": null, "detect_only": true,
                "live_match": true, "model_path": model, "source": "webcam", "scan_mode": "quick", "device": "cpu"
            }), Some(0.70), &db).unwrap();
            let probe_ms = start.elapsed().as_secs_f64() * 1000.0;
            let card = &probe_result["cards"][0];
            let mut review = Value::Null;
            let mut queue_ms = Value::Null;
            if frame.capture && !card.is_null() {
                let mut request = capture(&session);
                request.image = format!("data:image/jpeg;base64,{image}");
                let corners: [[f64; 2]; 4] =
                    serde_json::from_value(card["corners"].clone()).unwrap();
                request.corners = Some(corners.map(|[x, y]| [x / frame.width, y / frame.height]));
                request.live_oracle = card["identity"]["oracle_id"].as_str().map(str::to_owned);
                let id = request.id.clone();
                let start = Instant::now();
                queue.accept(request).unwrap();
                let work = queue.claim().unwrap().unwrap();
                queue
                    .complete(&work, &mut recognizer, &db, Some(model.clone()))
                    .unwrap();
                let row = queue.review_row(&id, false).unwrap().unwrap();
                queue_ms = json!(start.elapsed().as_secs_f64() * 1000.0);
                review = json!({
                    "id": id, "status": row["confidence_status"], "name": row["suggested_card"]["name"],
                    "score": row["confidence_score"], "reason": row["diagnostic"]["candidate_rejection_reason"]
                });
            }
            println!(
                "[Live replay] {}",
                json!({
                    "frame": frame.name, "probe_ms": probe_ms, "metrics": probe_result["metrics"],
                    "card": card, "queue_ms": queue_ms, "review": review
                })
            );
        }
    }

    #[test]
    fn later_capture_can_finish_first_without_stealing_earlier_result() {
        let directory = tempfile::tempdir().unwrap();
        let queue = Turbo::new(directory.path().into());
        let session = Uuid::new_v4().to_string();
        queue.accept(capture(&session)).unwrap();
        queue.accept(capture(&session)).unwrap();
        let first = queue.claim().unwrap().unwrap();
        let second = queue.claim().unwrap().unwrap();
        queue
            .finish_recognition(&second.id, None, None, json!({"capture_to_result_ms":150}))
            .unwrap();
        queue.fail(&first.id, "first failed").unwrap();
        let states = queue
            .with_store(|conn| {
                let mut stmt = conn.prepare("SELECT id,state FROM jobs ORDER BY seq")?;
                let rows = stmt
                    .query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))?
                    .collect::<Result<Vec<_>, _>>()?;
                Ok(rows)
            })
            .unwrap();
        assert_eq!(
            states,
            [(first.id, "failed".into()), (second.id, "no_match".into())]
        );
    }

    #[test]
    fn queue_limits_unresolved_captures_and_excludes_discarded_history() {
        let directory = tempfile::tempdir().unwrap();
        let queue = Turbo::new(directory.path().into());
        let session = Uuid::new_v4().to_string();
        for _ in 0..MAX_PENDING {
            queue.accept(capture(&session)).unwrap();
        }
        assert!(matches!(
            queue.accept(capture(&session)),
            Err(AppError::Conflict(_))
        ));
        let counts: (i64, i64) = queue
            .with_store(|conn| {
                Ok(conn.query_row(
                    "SELECT COUNT(*), COUNT(DISTINCT seq) FROM jobs WHERE image IS NOT NULL",
                    [],
                    |r| Ok((r.get(0)?, r.get(1)?)),
                )?)
            })
            .unwrap();
        assert_eq!(counts, (MAX_PENDING, MAX_PENDING));
        queue
            .with_store(|conn| {
                conn.execute("UPDATE jobs SET state = 'discarded'", [])?;
                Ok(())
            })
            .unwrap();
        queue.accept(capture(&session)).unwrap();
        assert_eq!(
            queue
                .with_store(|conn| Ok(
                    conn.query_row("SELECT COUNT(*) FROM jobs", [], |row| row.get::<_, i64>(0))?
                ))
                .unwrap(),
            MAX_PENDING + 1
        );
    }

    #[test]
    fn rejected_capture_is_discardable_and_processing_capture_is_protected() {
        let directory = tempfile::tempdir().unwrap();
        let queue = Turbo::new(directory.path().into());
        let session = Uuid::new_v4().to_string();
        let rejected = capture(&session).id;
        assert_eq!(
            queue.discard(vec![rejected.clone()]).unwrap(),
            vec![rejected.clone()]
        );
        assert_eq!(
            queue.discard(vec![rejected.clone()]).unwrap(),
            vec![rejected]
        );
        let pending = capture(&session);
        let id = pending.id.clone();
        queue.accept(pending).unwrap();
        assert!(queue.discard(vec![id.clone()]).unwrap().is_empty());
        queue.claim().unwrap().unwrap();
        assert!(queue.discard(vec![id.clone()]).unwrap().is_empty());
        queue.fail(&id, "Recognition failed").unwrap();
        assert_eq!(queue.discard(vec![id.clone()]).unwrap(), vec![id.clone()]);
        assert!(queue.review_row(&id, false).unwrap().is_none());
        let image: Option<Vec<u8>> = queue
            .with_store(|conn| {
                Ok(
                    conn.query_row("SELECT image FROM jobs WHERE id=?1", [&id], |row| {
                        row.get(0)
                    })?,
                )
            })
            .unwrap();
        assert!(image.is_none());
    }

    #[test]
    fn dedicated_save_claim_is_available_while_recognition_is_pending() {
        let directory = tempfile::tempdir().unwrap();
        let db = Database::init_file(&directory.path().join("collection.db")).unwrap();
        let queue = Turbo::new(directory.path().join("turbo"));
        let session = Uuid::new_v4().to_string();
        let first = capture(&session);
        let first_id = first.id.clone();
        queue.accept(first).unwrap();
        let second = capture(&session);
        let second_id = second.id.clone();
        queue.accept(second).unwrap();
        queue
            .with_store(|conn| {
                conn.execute("UPDATE jobs SET state='review' WHERE id=?1", [&second_id])?;
                Ok(())
            })
            .unwrap();
        let input=serde_json::from_value(json!({"scryfall_id":Uuid::new_v4(),"card_name":"Ready to save","set_code":"TST","collector_number":"1","set_name":"Test","quantity":1,"language":"en","finish":"nonfoil","condition":"NM","collection_ids":[]})).unwrap();
        queue.queue_save(&second_id, input, &db).unwrap();
        let save = queue.claim_kind(Some(true)).unwrap().unwrap();
        assert_eq!(save.id, second_id);
        assert!(save.save.is_some());
        assert_eq!(queue.claim_kind(Some(false)).unwrap().unwrap().id, first_id);
        queue
            .complete(&save, &mut Lane::default(), &db, None)
            .unwrap();
        assert!(db.turbo_receipt_exists(&second_id).unwrap());
    }

    #[test]
    fn startup_cleanup_preserves_unconfirmed_and_saved_without_inventory_receipt() {
        let directory = tempfile::tempdir().unwrap();
        let db = Database::init_file(&directory.path().join("collection.db")).unwrap();
        let queue = Turbo::new(directory.path().join("turbo"));
        let session = Uuid::new_v4().to_string();
        for state in ["review", "failed", "save_failed", "saved"] {
            let capture = capture(&session);
            let id = capture.id.clone();
            queue.accept(capture).unwrap();
            queue
                .with_store(|conn| {
                    conn.execute("UPDATE jobs SET state=?2 WHERE id=?1", params![id, state])?;
                    Ok(())
                })
                .unwrap();
            let path = queue.root.join("crops").join(&id);
            std::fs::create_dir_all(&path).unwrap();
            std::fs::write(path.join("capture_crop_001.png"), b"unconfirmed photo").unwrap();
        }
        queue.purge_finalized(&db).unwrap();
        assert_eq!(
            queue
                .with_store(|conn| Ok(conn.query_row(
                    "SELECT COUNT(*) FROM jobs WHERE image IS NOT NULL",
                    [],
                    |row| row.get::<_, i64>(0)
                )?))
                .unwrap(),
            4
        );
        assert_eq!(
            std::fs::read_dir(queue.root.join("crops")).unwrap().count(),
            4
        );
    }

    #[test]
    #[ignore = "requires read-only snapshots of the user's queue and collection"]
    fn replay_capacity_and_cleanup_on_saved_snapshots() {
        let directory = tempfile::tempdir().unwrap();
        let queue_root = directory.path().join("turbo");
        std::fs::create_dir_all(&queue_root).unwrap();
        std::fs::copy(
            std::env::var("MANATECA_CAPACITY_QUEUE").unwrap(),
            queue_root.join("queue.sqlite"),
        )
        .unwrap();
        let database_path = directory.path().join("collection.db");
        std::fs::copy(
            std::env::var("MANATECA_CAPACITY_COLLECTION").unwrap(),
            &database_path,
        )
        .unwrap();
        let db = Database::init_file(&database_path).unwrap();
        let queue = Turbo::new(queue_root);
        let collection_totals = || {
            let connection = db.get_conn();
            let conn = connection.lock().unwrap();
            conn.query_row("SELECT COALESCE(SUM(quantity),0), (SELECT COUNT(*) FROM collection_items), (SELECT COUNT(*) FROM webcam_turbo_receipts) FROM inventory_items", [],
                |row| Ok((row.get::<_, i64>(0)?, row.get::<_, i64>(1)?, row.get::<_, i64>(2)?))).unwrap()
        };
        let before_collection = collection_totals();
        let before = queue.with_store(|conn| {
            let mut query = conn.prepare("SELECT id,state,image FROM jobs WHERE state NOT IN ('saved','discarded') ORDER BY seq")?;
            let rows = query.query_map([], |row| Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?, row.get::<_, Vec<u8>>(2)?)))?
                .collect::<Result<Vec<_>, _>>()?;
            Ok(rows)
        }).unwrap();
        assert_eq!(before.len(), 32);
        let legacy_pending = queue
            .with_store(|conn| {
                Ok(conn.query_row(
                    "SELECT COUNT(*) FROM jobs WHERE state <> 'saved'",
                    [],
                    |row| row.get::<_, i64>(0),
                )?)
            })
            .unwrap();
        assert_eq!(legacy_pending, 300);
        let session = Uuid::new_v4().to_string();
        for _ in 0..100 {
            queue.accept(capture(&session)).unwrap();
        }
        queue.purge_finalized(&db).unwrap();
        let after = queue.with_store(|conn| {
            let mut query = conn.prepare("SELECT id,state,image FROM jobs WHERE seq<=334 AND state NOT IN ('saved','discarded') ORDER BY seq")?;
            let rows = query.query_map([], |row| Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?, row.get::<_, Vec<u8>>(2)?)))?
                .collect::<Result<Vec<_>, _>>()?;
            Ok(rows)
        }).unwrap();
        assert_eq!(before, after);
        let counts = queue.with_store(|conn| Ok(conn.query_row(
            "SELECT COUNT(*),COUNT(CASE WHEN state NOT IN ('saved','discarded') THEN 1 END), COUNT(CASE WHEN state IN ('saved','discarded') AND (image IS NOT NULL OR thumbnail IS NOT NULL) THEN 1 END) FROM jobs", [],
            |row| Ok((row.get::<_,i64>(0)?,row.get::<_,i64>(1)?,row.get::<_,i64>(2)?)),
        )?)).unwrap();
        assert_eq!(counts, (434, 132, 0));
        assert_eq!(before_collection, collection_totals());
        queue.purge_finalized(&db).unwrap();
        println!("[Capacity replay] legacy pending {legacy_pending}, actual unresolved {}; accepted 100 more; 302 finalized scan payloads released; all 32 unconfirmed images and collection totals {:?} unchanged", before.len(), before_collection);
    }

    #[test]
    fn database_full_keeps_the_capture_already_committed() {
        let directory = tempfile::tempdir().unwrap();
        let queue = Turbo::new(directory.path().into());
        let session = Uuid::new_v4().to_string();
        let old = capture(&session);
        let id = old.id.clone();
        queue.accept(old).unwrap();
        queue
            .with_store(|conn| {
                let count: i64 = conn.pragma_query_value(None, "page_count", |row| row.get(0))?;
                conn.pragma_update(None, "max_page_count", count)?;
                Ok(())
            })
            .unwrap();
        let mut new = capture(&session);
        let mut bytes = vec![0; 128 * 1024];
        bytes[..3].copy_from_slice(&[0xff, 0xd8, 0xff]);
        new.image = STANDARD.encode(bytes);
        assert!(queue.accept(new).is_err());
        assert_eq!(queue.claim().unwrap().unwrap().id, id);
        assert!(queue.claim().unwrap().is_none());
    }

    #[test]
    fn inventory_receipt_is_atomic_and_distinct_captures_add_distinct_copies() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("collection.db");
        let input: AddScryfallCardInput = serde_json::from_value(json!({
            "scryfall_id": Uuid::new_v4(), "card_name": "Test Turbo", "set_code": "TST",
            "collector_number": "7", "set_name": "Test", "quantity": 1,
            "language": "en", "finish": "nonfoil", "condition": "NM", "collection_ids": []
        }))
        .unwrap();
        let database = Database::init_file(&path).unwrap();
        database.add_turbo_capture("first", input.clone()).unwrap();
        drop(database);
        let database = Database::init_file(&path).unwrap();
        database.add_turbo_capture("first", input.clone()).unwrap();
        database.add_turbo_capture("second", input).unwrap();
        let conn = database.get_conn();
        let quantity: i64 = conn
            .lock()
            .unwrap()
            .query_row("SELECT SUM(quantity) FROM inventory_items", [], |r| {
                r.get(0)
            })
            .unwrap();
        assert_eq!(quantity, 2);
        assert_eq!(
            std::fs::read_dir(directory.path())
                .unwrap()
                .flatten()
                .filter(|entry| entry
                    .file_name()
                    .to_string_lossy()
                    .starts_with("collection.before-webcam-turbo-"))
                .count(),
            1
        );
    }

    fn verify_confirmations(inputs: Vec<AddScryfallCardInput>) {
        let directory = tempfile::tempdir().unwrap();
        let db = Database::init_file(&directory.path().join("collection.db")).unwrap();
        let collection = db
            .create_collection("Confirmation regression", None)
            .unwrap();
        let queue = Turbo::new(directory.path().join("turbo"));
        let session = Uuid::new_v4().to_string();
        let total: i64 = inputs.iter().map(|input| input.quantity).sum();
        let mut completed = Vec::new();
        for mut input in inputs {
            input.collection_ids = vec![collection.id.clone()];
            input.location_id = None;
            let attempt = capture(&session);
            let id = attempt.id.clone();
            queue.accept(attempt).unwrap();
            queue
                .with_store(|conn| {
                    conn.execute(
                        "UPDATE jobs SET state = 'review', recognized = 1 WHERE id = ?1",
                        [&id],
                    )?;
                    Ok(())
                })
                .unwrap();
            queue.queue_save(&id, input.clone(), &db).unwrap();
            // A repeated click while the save is pending must retain a single job.
            queue.queue_save(&id, input.clone(), &db).unwrap();
            let work = queue.claim().unwrap().unwrap();
            assert!(work.save.is_some());
            let crop_folder = queue.root.join("crops").join(&id);
            std::fs::create_dir_all(crop_folder.join("diagnostic")).unwrap();
            std::fs::write(
                crop_folder.join("capture_crop_001.png"),
                b"confirmed scan photo",
            )
            .unwrap();
            std::fs::write(
                crop_folder.join("diagnostic/title.png"),
                b"diagnostic photo",
            )
            .unwrap();
            queue
                .complete(&work, &mut Lane::default(), &db, None)
                .unwrap();
            assert!(!crop_folder.exists());
            let photos: (Option<Vec<u8>>, Option<String>) = queue
                .with_store(|conn| {
                    Ok(conn.query_row(
                        "SELECT image,thumbnail FROM jobs WHERE id=?1",
                        [&id],
                        |row| Ok((row.get(0)?, row.get(1)?)),
                    )?)
                })
                .unwrap();
            assert!(photos.0.is_none() && photos.1.is_none());
            assert!(queue.review_row(&id, false).unwrap().is_none());
            // Replay after the database write, as if the worker restarted.
            queue
                .complete(&work, &mut Lane::default(), &db, None)
                .unwrap();
            queue.queue_save(&id, input, &db).unwrap();
            completed.push(id);
        }
        assert!(queue.claim().unwrap().is_none());
        let conn = db.get_conn();
        let conn = conn.lock().unwrap();
        let (quantity, linked_quantity): (i64, i64) = conn.query_row(
            "SELECT (SELECT SUM(quantity) FROM inventory_items),
              (SELECT SUM(i.quantity) FROM inventory_items i JOIN collection_items ci ON ci.inventory_item_id = i.id WHERE ci.collection_id = ?1)",
            [&collection.id], |row| Ok((row.get(0)?, row.get(1)?)),
        ).unwrap();
        assert_eq!(quantity, total);
        assert_eq!(linked_quantity, total);
        let receipts: i64 = conn
            .query_row("SELECT COUNT(*) FROM webcam_turbo_receipts", [], |row| {
                row.get(0)
            })
            .unwrap();
        assert_eq!(receipts, completed.len() as i64);
        println!("[Confirmation replay] {} captures, {quantity} copies, {linked_quantity} collection copies, {receipts} receipts; repeated clicks and worker replay did not duplicate", completed.len());
    }

    #[test]
    fn explicit_confirmation_reaches_collection_and_is_idempotent() {
        let input = serde_json::from_value(json!({
            "scryfall_id": Uuid::new_v4(), "card_name": "Confirmed Turbo", "set_code": "TST",
            "collector_number": "7", "set_name": "Test", "quantity": 2,
            "language": "it", "finish": "foil", "condition": "LP", "collection_ids": []
        }))
        .unwrap();
        verify_confirmations(vec![input; 3]);
    }

    #[test]
    #[ignore = "requires confirmation inputs exported from a saved queue snapshot"]
    fn replay_saved_queue_confirmations() {
        let path = std::env::var("MANATECA_CONFIRMATION_INPUTS").unwrap();
        let inputs: Vec<AddScryfallCardInput> =
            serde_json::from_slice(&std::fs::read(path).unwrap()).unwrap();
        assert_eq!(inputs.len(), 68);
        verify_confirmations(inputs);
    }
}

async fn blocking<T: Send + 'static>(
    op: impl FnOnce() -> AppResult<T> + Send + 'static,
) -> AppResult<T> {
    tokio::task::spawn_blocking(op)
        .await
        .map_err(|e| AppError::Internal(e.to_string()))?
}

#[tauri::command]
// Tauri IPC command parameters map 1:1 to frontend `invoke('turbo_probe', ...)` keys and Tauri managed states.
#[allow(clippy::too_many_arguments)]
pub async fn turbo_probe(
    image: String,
    empty_reference: Option<String>,
    diagnostic: Option<bool>,
    confidence_threshold: Option<f64>,
    known_fingerprint: Option<Vec<u8>>,
    turbo: State<'_, Arc<Turbo>>,
    db: State<'_, Arc<Database>>,
    ai: State<'_, Arc<crate::ai::AiModelManager>>,
) -> AppResult<Value> {
    let turbo = turbo.inner().clone();
    let db = db.inner().clone();
    let ai = ai.inner().clone();
    blocking(move || {
        let bytes = image_bytes(&image, 256 * 1024)?;
        let reference = empty_reference.as_deref().map(|value| image_bytes(value, 256 * 1024)).transpose()?;
        let mut probe = turbo
            .probe
            .try_lock()
            .map_err(|_| AppError::Conflict("Rilevatore occupato".into()))?;
        let live_match = reference.is_none() && confidence_threshold.is_some();
        let result = probe.probe_frame(
            json!({"image_base64": STANDARD.encode(&bytes), "slot_reference_base64": reference.map(|value| STANDARD.encode(value)), "output_dir": null,
            "live_match": live_match, "known_fingerprint": known_fingerprint.filter(|values| values.len() == 432),
            "model_path": live_match.then(|| ai.get_active_model_path()).flatten(), "device": "cpu",
            "detect_only": true, "source": "webcam", "scan_mode": "quick"}),
            confidence_threshold, &db,
        )?;
        if diagnostic == Some(true) && result["metrics"]["slot_state"] == "blocked" {
            let dir = turbo.root.join("debug-rejected");
            if std::fs::create_dir_all(&dir).is_ok()
                && std::fs::read_dir(&dir).is_ok_and(|entries| entries.take(30).count() < 30)
            {
                let _ = std::fs::write(dir.join(format!("{}.jpg", Uuid::new_v4())), bytes);
            }
        }
        Ok(result)
    })
    .await
}

#[tauri::command]
pub async fn turbo_capture(
    capture: Capture,
    app: AppHandle,
    turbo: State<'_, Arc<Turbo>>,
) -> AppResult<()> {
    if capture.corners.is_none() {
        return Err(AppError::Validation(
            "Nessuna carta intera rilevata nel vano".into(),
        ));
    }
    start_lanes(&app, turbo.inner());
    let turbo = turbo.inner().clone();
    blocking(move || turbo.accept(capture)).await?;
    log::debug!(target: "manateca_turbo", "capture accepted into persistent queue");
    let _ = app.emit("turbo:changed", ());
    Ok(())
}

#[tauri::command]
pub async fn turbo_snapshot(app: AppHandle, turbo: State<'_, Arc<Turbo>>) -> AppResult<Snapshot> {
    start_lanes(&app, turbo.inner());
    let turbo = turbo.inner().clone();
    blocking(move || turbo.with_store(|conn| {
        let (acquired, recognized, review, saved, backlog, failed) = conn.query_row(
            "SELECT COUNT(*), COUNT(CASE WHEN recognized AND state = 'review' THEN 1 END),
                COUNT(CASE WHEN state = 'no_match' OR (state = 'review' AND NOT recognized) THEN 1 END),
                COUNT(CASE WHEN state = 'saved' THEN 1 END),
                COUNT(CASE WHEN state IN ('queued','processing','queued_save','saving') THEN 1 END),
                COUNT(CASE WHEN state IN ('failed','save_failed') THEN 1 END)
             FROM jobs WHERE state <> 'discarded'", [], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?)),
        )?;
        let mut stmt = conn.prepare(
            "SELECT id, session_id, seq, captured_at, state, recognized, attempts, error,
                CASE WHEN seq > (SELECT MAX(seq)-8 FROM jobs) THEN thumbnail END, saved_at, metrics,
                COALESCE(json_extract(save_input,'$.card_name'), json_extract(result,'$.suggested_card.name')),
                json_extract(result,'$.diagnostic.candidate_rejection_reason')
             FROM jobs WHERE state <> 'discarded' AND (state <> 'saved' OR seq > (SELECT MAX(seq)-8 FROM jobs)) ORDER BY seq DESC",
        )?;
        let jobs = stmt.query_map([], |r| Ok(Job {
            id: r.get(0)?, session_id: r.get(1)?, sequence: r.get(2)?, captured_at: r.get(3)?,
            state: r.get(4)?, recognized: r.get(5)?, attempts: r.get(6)?, error: r.get(7)?,
            thumbnail: r.get(8)?, saved_at: r.get(9)?,
            metrics: serde_json::from_str(&r.get::<_, String>(10)?).unwrap_or(Value::Null),
            title: r.get(11)?, reason: r.get(12)?,
        }))?.collect::<Result<Vec<_>, _>>()?;
        Ok(Snapshot { jobs, acquired, recognized, review, saved, backlog, failed })
    })).await
}

#[tauri::command]
pub async fn turbo_discard(
    ids: Vec<String>,
    app: AppHandle,
    turbo: State<'_, Arc<Turbo>>,
) -> AppResult<Vec<String>> {
    let turbo = turbo.inner().clone();
    let discarded = blocking(move || turbo.discard(ids)).await?;
    let _ = app.emit("turbo:changed", ());
    Ok(discarded)
}

#[tauri::command]
pub async fn turbo_review(
    id: String,
    full_image: bool,
    turbo: State<'_, Arc<Turbo>>,
) -> AppResult<Option<Value>> {
    let turbo = turbo.inner().clone();
    blocking(move || turbo.review_row(&id, full_image)).await
}

impl Turbo {
    fn queue_save(
        &self,
        id: &str,
        input: AddScryfallCardInput,
        database: &Database,
    ) -> AppResult<()> {
        let failed_save = self.with_store(|conn| {
            Ok(conn.query_row(
                "SELECT EXISTS(SELECT 1 FROM jobs WHERE id = ?1 AND state = 'save_failed')",
                [id],
                |row| row.get::<_, bool>(0),
            )?)
        })?;
        let keep_saved_intent = failed_save && database.turbo_receipt_exists(id)?;
        self.with_store(|conn| {
            let changed = conn.execute(
                "UPDATE jobs SET state = 'queued_save',
                    save_input = CASE WHEN ?3 THEN save_input ELSE ?2 END, error = NULL
                 WHERE id = ?1 AND (state IN ('review', 'no_match') OR (state = 'save_failed' AND ?4))",
                params![id, serde_json::to_string(&input).map_err(data_error)?, keep_saved_intent, failed_save],
            )?;
            if changed == 0 && !conn.query_row(
                "SELECT EXISTS(SELECT 1 FROM jobs WHERE id = ?1 AND state IN ('queued_save','saving','saved'))",
                [id], |r| r.get::<_, bool>(0),
            )? {
                return Err(AppError::Conflict("Acquisizione non disponibile per il salvataggio".into()));
            }
            Ok(())
        })?;
        self.wake.notify_waiters();
        Ok(())
    }

    fn review_row(&self, id: &str, full_image: bool) -> AppResult<Option<Value>> {
        let row = self.with_store(|conn| Ok(conn.query_row(
            "SELECT result, thumbnail, CASE WHEN ?2 THEN image END, state, error FROM jobs
             WHERE id = ?1 AND state IN ('queued', 'processing', 'review', 'no_match', 'failed', 'save_failed')",
            params![id, full_image], |r| Ok((r.get::<_, Option<String>>(0)?, r.get::<_, Option<String>>(1)?,
                r.get::<_, Option<Vec<u8>>>(2)?, r.get::<_, String>(3)?, r.get::<_, Option<String>>(4)?))).optional()?))?;
        let Some((result, thumbnail, original, state, error)) = row else {
            return Ok(None);
        };
        let mut result: Value = match (result, thumbnail) {
            (Some(value), _) => serde_json::from_str(&value).map_err(data_error)?,
            (None, Some(thumbnail)) => json!({
                "id": id, "crop_image_url": thumbnail, "bounding_box": {"x":0,"y":0,"width":0,"height":0},
                "orientation_degrees": 0, "confidence_score": 0.0,
                "confidence_status": if state == "queued" || state == "processing" { "processing" } else { "no_match" },
                "scan_mode": "quick", "is_auto_selected": false, "candidate_cards": [],
                "quantity": 1, "language": "en", "finish": "nonfoil", "condition": "NM", "collection_ids": [],
            }),
            _ => return Ok(None),
        };
        if let Some(error) = error {
            result["acquisition_error"] = json!(error);
        }
        if full_image && valid_id(id) {
            let path = self
                .root
                .join("crops")
                .join(id)
                .join("capture_crop_001.png");
            let png = std::fs::metadata(&path)
                .ok()
                .filter(|metadata| metadata.len() <= MAX_CAPTURE_BYTES as u64)
                .and_then(|_| std::fs::read(path).ok());
            let image = png
                .map(|data| format!("data:image/png;base64,{}", STANDARD.encode(data)))
                .or_else(|| {
                    original.map(|data| {
                        let mime = if data.starts_with(b"\x89PNG\r\n\x1a\n") {
                            "png"
                        } else {
                            "jpeg"
                        };
                        format!("data:image/{mime};base64,{}", STANDARD.encode(data))
                    })
                });
            if let Some(image) = image {
                result["crop_image_url"] = json!(image);
            }
        }
        Ok(Some(result))
    }
}

#[tauri::command]
pub async fn turbo_retry(app: AppHandle, turbo: State<'_, Arc<Turbo>>) -> AppResult<()> {
    let turbo = turbo.inner().clone();
    blocking(move || {
        turbo.with_store(|conn| {
            conn.execute("UPDATE jobs SET state = CASE WHEN state = 'save_failed' THEN 'queued_save' ELSE 'queued' END,
                error = NULL WHERE state IN ('failed', 'save_failed')", [])?;
            Ok(())
        })?;
        turbo.wake.notify_waiters();
        Ok(())
    }).await?;
    let _ = app.emit("turbo:changed", ());
    Ok(())
}

#[tauri::command]
pub async fn turbo_retry_one(
    id: String,
    rotation: i32,
    app: AppHandle,
    turbo: State<'_, Arc<Turbo>>,
) -> AppResult<()> {
    if !matches!(rotation, 0 | 90 | 180 | 270) {
        return Err(AppError::Validation("Rotazione Turbo non valida".into()));
    }
    let turbo = turbo.inner().clone();
    blocking(move || {
        turbo.with_store(|conn| {
            let changed = conn.execute(
                "UPDATE jobs SET state = 'queued', error = NULL, recognized = 0,
                    options = json_set(options, '$.rotation', ?2, '$.auto_save', NULL)
                 WHERE id = ?1 AND state IN ('review', 'no_match', 'failed')",
                params![id, rotation],
            )?;
            if changed != 1 {
                return Err(AppError::Conflict(
                    "Acquisizione non disponibile per il riconoscimento".into(),
                ));
            }
            Ok(())
        })?;
        turbo.wake.notify_waiters();
        Ok(())
    })
    .await?;
    let _ = app.emit("turbo:changed", ());
    Ok(())
}

#[tauri::command]
pub async fn turbo_save(
    id: String,
    input: AddScryfallCardInput,
    app: AppHandle,
    turbo: State<'_, Arc<Turbo>>,
    database: State<'_, Arc<Database>>,
) -> AppResult<()> {
    let turbo = turbo.inner().clone();
    let database = database.inner().clone();
    blocking(move || turbo.queue_save(&id, input, &database)).await?;
    let _ = app.emit("turbo:changed", ());
    Ok(())
}

#[tauri::command]
pub async fn turbo_release_saved_images(
    turbo: State<'_, Arc<Turbo>>,
    database: State<'_, Arc<Database>>,
) -> AppResult<()> {
    let turbo = turbo.inner().clone();
    let database = database.inner().clone();
    blocking(move || turbo.purge_finalized(&database)).await
}
