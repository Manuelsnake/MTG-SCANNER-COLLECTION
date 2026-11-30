use std::fs;
use std::path::PathBuf;
use std::sync::atomic::AtomicBool;
use std::sync::Arc;
use tauri::{AppHandle, Manager, State};
use uuid::Uuid;

use crate::db::Database;
use crate::error::{AppError, AppResult};
use crate::recognition::{DetectedCardCropDto, RecognitionEngine, ScanSettingsDto};
use crate::scanner::{FlatbedScannerManager, ScannerDeviceInfo};
use crate::scryfall::{
    ArtworkBulkStatusDto, CardIdentificationService, ScryfallArtworkIndexService,
};

fn get_scanner_cache_dir(app: &AppHandle) -> AppResult<PathBuf> {
    let app_data_dir = app
        .path()
        .app_data_dir()
        .map_err(|e| AppError::Internal(format!("Failed to resolve app data directory: {e}")))?;
    let scan_dir = app_data_dir.join("scans");
    if !scan_dir.exists() {
        fs::create_dir_all(&scan_dir).map_err(|e| {
            AppError::Internal(format!("Failed to create scan cache directory: {e}"))
        })?;
    }
    Ok(scan_dir)
}

#[tauri::command]
pub async fn scanner_list_devices() -> AppResult<Vec<ScannerDeviceInfo>> {
    tokio::task::spawn_blocking(FlatbedScannerManager::list_scanners)
        .await
        .map_err(|e| {
            AppError::Internal(format!("Failed to execute device enumeration task: {e}"))
        })?
}

#[tauri::command]
pub async fn scanner_scan_flatbed(
    device_id: Option<String>,
    dpi: Option<u32>,
    settings: Option<ScanSettingsDto>,
    app: AppHandle,
    card_service: State<'_, Arc<CardIdentificationService>>,
    db: State<'_, Arc<Database>>,
    ai_manager: State<'_, Arc<crate::ai::AiModelManager>>,
) -> AppResult<Vec<DetectedCardCropDto>> {
    let scan_dir = get_scanner_cache_dir(&app)?;
    let scan_filename = format!("scan_{}.png", Uuid::new_v4());
    let output_file = scan_dir.join(&scan_filename);
    let crops_dir = scan_dir.join(format!("crops_{}", Uuid::new_v4()));

    // 1. Perform flatbed acquisition
    let dev_id_clone = device_id.clone();
    let scan_dpi = dpi.unwrap_or(300);
    let file_to_save = output_file.clone();

    let scanned_path = tokio::task::spawn_blocking(move || {
        FlatbedScannerManager::scan_flatbed(dev_id_clone.as_deref(), scan_dpi, &file_to_save)
    })
    .await
    .map_err(|e| AppError::Internal(format!("Scanner task panicked: {e}")))??;

    // 2. Feed scanned image to dedicated OCR-first flatbed recognition pipeline
    let mut scan_settings = settings.unwrap_or_default();
    scan_settings.acquisition_source = Some("flatbed".to_string());
    scan_settings.workspace_mode = Some("multi_card".to_string());
    if scan_settings.scan_mode.is_none() {
        scan_settings.scan_mode = Some("normal".to_string());
    }

    let engine = RecognitionEngine::with_database(card_service.inner().clone(), db.inner().clone())
        .with_ai_model(ai_manager.get_active_model_path());
    let crops = engine
        .process_image_file(&scanned_path, &crops_dir, Some(scan_settings))
        .await?;
    Ok(crops)
}

#[tauri::command]
pub async fn scanner_process_frame(
    image_base64: String,
    settings: Option<ScanSettingsDto>,
    app: AppHandle,
    card_service: State<'_, Arc<CardIdentificationService>>,
    db: State<'_, Arc<Database>>,
    ai_manager: State<'_, Arc<crate::ai::AiModelManager>>,
) -> AppResult<Vec<DetectedCardCropDto>> {
    let scan_dir = get_scanner_cache_dir(&app)?;
    let frame_filename = format!("frame_{}.png", Uuid::new_v4());
    let frame_path = scan_dir.join(&frame_filename);
    let crops_dir = scan_dir.join(format!("crops_{}", Uuid::new_v4()));

    // Strip data URL header if present (e.g. data:image/jpeg;base64,...)
    let b64_clean = if let Some(idx) = image_base64.find(',') {
        &image_base64[idx + 1..]
    } else {
        &image_base64
    };

    use base64::Engine;
    let decoded = base64::engine::general_purpose::STANDARD
        .decode(b64_clean.trim())
        .map_err(|e| AppError::Internal(format!("Failed to decode base64 frame: {e}")))?;

    fs::write(&frame_path, decoded)
        .map_err(|e| AppError::Internal(format!("Failed to write capture frame to disk: {e}")))?;

    let mut scan_settings = settings.unwrap_or_default();
    if scan_settings.acquisition_source.is_none() {
        scan_settings.acquisition_source = Some("webcam".to_string());
    }

    let engine = RecognitionEngine::with_database(card_service.inner().clone(), db.inner().clone())
        .with_ai_model(ai_manager.get_active_model_path());
    let crops = engine
        .process_image_file(&frame_path, &crops_dir, Some(scan_settings.clone()))
        .await?;

    if crops.is_empty() {
        // An empty detector result means no card was found. Returning the raw
        // frame as a synthetic crop made the webcam queue faces and room scenes.
        // Manual capture already creates its own review row in the UI when no
        // card is found, so keep the command contract honest for every source.
        let _ = fs::remove_file(&frame_path);
        let _ = fs::remove_dir_all(&crops_dir);
        return Ok(Vec::new());
    }

    Ok(crops)
}

/// Fast camera-only geometry probe. It returns card bounds without running OCR,
/// artwork matching, or adding anything to the shared recognition queue.
#[tauri::command]
pub async fn scanner_detect_card_live(
    image_base64: String,
    turbo: State<'_, Arc<crate::scanner::turbo::Turbo>>,
) -> AppResult<Vec<serde_json::Value>> {
    let turbo = turbo.inner().clone();
    tokio::task::spawn_blocking(move || {
        let mut result = turbo.detect_live_geometry(&image_base64)?;
        Ok(result["cards"]
            .as_array_mut()
            .map(std::mem::take)
            .unwrap_or_default())
    })
    .await
    .map_err(|error| AppError::Internal(format!("Live detector task failed: {error}")))?
}

#[tauri::command]
pub async fn scanner_import_batch(
    file_paths: Vec<String>,
    settings: Option<ScanSettingsDto>,
    app: AppHandle,
    card_service: State<'_, Arc<CardIdentificationService>>,
    db: State<'_, Arc<Database>>,
    ai_manager: State<'_, Arc<crate::ai::AiModelManager>>,
) -> AppResult<Vec<DetectedCardCropDto>> {
    let scan_dir = get_scanner_cache_dir(&app)?;
    let mut scan_settings = settings.unwrap_or_default();
    if scan_settings.acquisition_source.is_none() {
        scan_settings.acquisition_source = Some("file".to_string());
    }

    let engine = RecognitionEngine::with_database(card_service.inner().clone(), db.inner().clone())
        .with_ai_model(ai_manager.get_active_model_path());
    let mut all_crops = Vec::new();

    for path_str in file_paths {
        let p = PathBuf::from(&path_str);
        if !p.exists() {
            continue;
        }
        let crops_dir = scan_dir.join(format!("crops_{}", Uuid::new_v4()));
        if let Ok(crops) = engine
            .process_image_file(&p, &crops_dir, Some(scan_settings.clone()))
            .await
        {
            all_crops.extend(crops);
        }
    }

    Ok(all_crops)
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn scanner_retry_crop(
    crop_id: String,
    image_path: String,
    rotation_degrees: i32,
    manual_orientation: bool,
    source_image_path: Option<String>,
    settings: Option<ScanSettingsDto>,
    card_service: State<'_, Arc<CardIdentificationService>>,
    db: State<'_, Arc<Database>>,
    ai_manager: State<'_, Arc<crate::ai::AiModelManager>>,
) -> AppResult<DetectedCardCropDto> {
    let crop_p = PathBuf::from(&image_path);
    let engine = RecognitionEngine::with_database(card_service.inner().clone(), db.inner().clone())
        .with_ai_model(ai_manager.get_active_model_path());
    engine
        .retry_crop(
            &crop_p,
            rotation_degrees,
            manual_orientation,
            Some(crop_id),
            source_image_path,
            settings,
        )
        .await
}

#[tauri::command]
pub async fn scanner_check_artwork_bulk_status(
    db: State<'_, Arc<Database>>,
) -> AppResult<ArtworkBulkStatusDto> {
    let service = ScryfallArtworkIndexService::new();
    let remote = service.fetch_remote_bulk_metadata().await?;

    let (
        total_cache,
        unique_art,
        downloaded_img,
        gen_desc,
        indexed_art,
        oracle_identities,
        has_embeddings,
        active_version,
        last_sync,
        last_remote_updated,
    ) = {
        let conn_arc = db.get_conn();
        let locked = conn_arc
            .lock()
            .map_err(|e| AppError::Internal(format!("Failed to acquire database lock: {e}")))?;
        ScryfallArtworkIndexService::read_detailed_status(&locked)
    };

    let update_available = match last_remote_updated {
        Some(prev) => prev != remote.remote_updated_at,
        None => true,
    };

    let is_engine_ready = indexed_art >= 50;
    let import_completed = unique_art > 0;
    let indexing_completed = unique_art > 0 && indexed_art >= unique_art;

    Ok(ArtworkBulkStatusDto {
        bulk_type: remote.bulk_type,
        remote_updated_at: remote.remote_updated_at,
        remote_download_uri: remote.remote_download_uri,
        compressed_size_bytes: remote.compressed_size_bytes,
        local_total_records: unique_art,
        local_indexed_records: indexed_art,
        last_sync_completed_at: last_sync,
        update_available,
        total_card_records: total_cache,
        unique_artworks_count: unique_art,
        downloaded_images_count: downloaded_img,
        generated_descriptors_count: gen_desc,
        indexed_artworks_count: indexed_art,
        failed_records_count: 0,
        skipped_records_count: 0,
        is_engine_ready,
        download_completed: downloaded_img > 0,
        import_completed,
        indexing_completed,
        oracle_identities_count: oracle_identities,
        active_index_version: active_version,
        index_file_size_bytes: 0,
        engine_loaded: is_engine_ready,
        has_embeddings_count: has_embeddings,
        all_cards_bulk_updated_at: None,
        oracle_cards_bulk_updated_at: None,
    })
}

#[tauri::command]
pub async fn scanner_save_frame_data_url(data_url: String, app: AppHandle) -> AppResult<String> {
    let scan_dir = get_scanner_cache_dir(&app)?;
    let filename = format!("saved_crop_{}.png", Uuid::new_v4());
    let file_path = scan_dir.join(&filename);

    let b64_clean = if let Some(idx) = data_url.find(',') {
        &data_url[idx + 1..]
    } else {
        &data_url
    };

    use base64::Engine;
    let decoded = base64::engine::general_purpose::STANDARD
        .decode(b64_clean.trim())
        .map_err(|e| AppError::Internal(format!("Failed to decode base64 data URL: {e}")))?;

    fs::write(&file_path, decoded)
        .map_err(|e| AppError::Internal(format!("Failed to write saved crop to disk: {e}")))?;

    Ok(file_path.to_string_lossy().to_string())
}

#[tauri::command]
pub async fn open_external_url(url: String) -> AppResult<()> {
    let trimmed = url.trim();
    if !trimmed.starts_with("http://") && !trimmed.starts_with("https://") {
        return Err(AppError::Validation(
            "Only http and https URLs can be opened externally".to_string(),
        ));
    }
    if trimmed.chars().any(|c| c.is_control() || c.is_whitespace()) {
        return Err(AppError::Validation(
            "Caratteri di controllo o spazi non validi nell'URL".to_string(),
        ));
    }

    #[cfg(target_os = "windows")]
    {
        use std::os::windows::ffi::OsStrExt;
        let url_wide: Vec<u16> = std::ffi::OsStr::new(trimmed)
            .encode_wide()
            .chain(std::iter::once(0))
            .collect();
        let op_wide: Vec<u16> = std::ffi::OsStr::new("open")
            .encode_wide()
            .chain(std::iter::once(0))
            .collect();
        let res = unsafe {
            windows_sys::Win32::UI::Shell::ShellExecuteW(
                std::ptr::null_mut(),
                op_wide.as_ptr(),
                url_wide.as_ptr(),
                std::ptr::null(),
                std::ptr::null(),
                windows_sys::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL as i32,
            )
        };
        let code = res as usize;
        if code <= 32 {
            return Err(AppError::Internal(format!(
                "ShellExecuteW failed to open URL with code {code}"
            )));
        }
    }

    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open")
            .arg(trimmed)
            .spawn()
            .map_err(|e| AppError::Internal(format!("Failed to open URL externally: {e}")))?;
    }

    #[cfg(all(not(target_os = "windows"), not(target_os = "macos")))]
    {
        std::process::Command::new("xdg-open")
            .arg(trimmed)
            .spawn()
            .map_err(|e| AppError::Internal(format!("Failed to open URL externally: {e}")))?;
    }

    Ok(())
}

fn is_allowed_scryfall_download_uri(uri: &str) -> bool {
    let trimmed = uri.trim();
    if !trimmed.starts_with("https://") {
        return false;
    }
    let rest = &trimmed["https://".len()..];
    let host = rest.split(['/', '?', '#', ':']).next().unwrap_or("");
    let host_lower = host.to_ascii_lowercase();
    host_lower == "scryfall.com"
        || host_lower.ends_with(".scryfall.com")
        || host_lower == "scryfall.io"
        || host_lower.ends_with(".scryfall.io")
}

#[tauri::command]
pub async fn scanner_sync_artwork_index(
    download_uri: String,
    remote_updated_at: String,
    db: State<'_, Arc<Database>>,
) -> AppResult<i64> {
    if !is_allowed_scryfall_download_uri(&download_uri) {
        return Err(AppError::Validation(
            "URI non valido per il download bulk: sono ammessi solo URL HTTPS verso domini Scryfall (*.scryfall.com, *.scryfall.io)".into(),
        ));
    }
    let service = ScryfallArtworkIndexService::new();
    let conn_arc = db.get_conn();
    let cancel = Arc::new(AtomicBool::new(false));

    tokio::task::spawn_blocking(move || {
        let mut locked = conn_arc
            .lock()
            .map_err(|e| AppError::Internal(format!("Database lock error: {e}")))?;
        // Run sync on blocking thread
        tokio::runtime::Handle::current().block_on(async {
            service
                .sync_unique_artworks(&download_uri, &remote_updated_at, &mut locked, cancel)
                .await
        })
    })
    .await
    .map_err(|e| AppError::Internal(format!("Sync task panicked: {e}")))?
}

#[tauri::command]
pub async fn scanner_seed_artworks_from_cache(
    app: AppHandle,
    db: State<'_, Arc<Database>>,
) -> AppResult<i64> {
    let app_dir = app
        .path()
        .app_data_dir()
        .unwrap_or_else(|_| PathBuf::from("."));
    let image_cache_dir = app_dir.join("image_cache");
    let db_path = db.get_path().to_path_buf();
    let conn_arc = db.get_conn();
    let locked = conn_arc
        .lock()
        .map_err(|e| AppError::Internal(format!("Database lock error: {e}")))?;
    ScryfallArtworkIndexService::seed_from_scryfall_cache(
        &locked,
        Some(&image_cache_dir),
        Some(&db_path),
    )
}

#[tauri::command]
pub async fn scanner_seed_test_fixtures(db: State<'_, Arc<Database>>) -> AppResult<usize> {
    let conn_arc = db.get_conn();
    let mut locked = conn_arc
        .lock()
        .map_err(|e| AppError::Internal(format!("Database lock error: {e}")))?;
    ScryfallArtworkIndexService::seed_reference_test_fixtures(&mut locked)
}

#[tauri::command]
pub async fn scanner_index_cached_artworks(
    app: AppHandle,
    db: State<'_, Arc<Database>>,
) -> AppResult<usize> {
    let app_dir = app
        .path()
        .app_data_dir()
        .unwrap_or_else(|_| PathBuf::from("."));
    let image_cache_dir = app_dir.join("image_cache");
    let db_path = db.get_path().to_path_buf();
    tokio::task::spawn_blocking(move || {
        ScryfallArtworkIndexService::index_cached_artworks(&image_cache_dir, &db_path)
    })
    .await
    .map_err(|e| AppError::Internal(format!("Artwork indexing task panicked: {e}")))?
}

#[tauri::command]
pub async fn scanner_build_artwork_index(
    limit: Option<usize>,
    device: Option<String>,
    app: AppHandle,
    db: State<'_, Arc<Database>>,
    ai_manager: State<'_, Arc<crate::ai::AiModelManager>>,
) -> AppResult<crate::scryfall::artwork_index::ArtworkIndexingResultDto> {
    use tauri::Emitter;

    let db_path = db.get_path().to_path_buf();
    let model_str = ai_manager
        .get_active_model_path()
        .as_ref()
        .and_then(|p| p.to_str())
        .map(|s| s.to_string());
    let dev = device.unwrap_or_else(|| "auto".to_string());

    let app_clone = app.clone();
    tokio::task::spawn_blocking(move || {
        let on_progress =
            move |prog: crate::scryfall::artwork_index::ArtworkIndexingProgressDto| {
                let _ = app_clone.emit("artwork-indexing-progress", &prog);
            };
        ScryfallArtworkIndexService::index_unindexed_artworks(
            &db_path,
            model_str.as_deref(),
            limit,
            Some(&dev),
            Some(on_progress),
        )
    })
    .await
    .map_err(|e| AppError::Internal(format!("Artwork index task joined with error: {e}")))?
}

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
pub struct DiagnosticStageDto {
    pub stage_name: String,
    pub file_path: String,
    pub width: u32,
    pub height: u32,
    pub file_size_bytes: usize,
}

#[tauri::command]
pub async fn scanner_save_diagnostic_stage(
    stage: String,
    image_base64: String,
    width: Option<u32>,
    height: Option<u32>,
    app: AppHandle,
) -> AppResult<DiagnosticStageDto> {
    if stage.is_empty()
        || stage.len() > 64
        || !stage
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-')
    {
        return Err(AppError::Validation(
            "Nome stage diagnostico non valido (solo caratteri alfanumerici, trattino e underscore)".into(),
        ));
    }

    let scan_dir = get_scanner_cache_dir(&app)?;
    let diag_dir = scan_dir.join("diagnostic_stages");
    if !diag_dir.exists() {
        let _ = fs::create_dir_all(&diag_dir);
    }

    // Strip data URL header if present
    let b64_clean = if let Some(idx) = image_base64.find(',') {
        &image_base64[idx + 1..]
    } else {
        &image_base64
    };

    use base64::Engine;
    let decoded = base64::engine::general_purpose::STANDARD
        .decode(b64_clean.trim())
        .map_err(|e| {
            AppError::Internal(format!("Failed to decode base64 diagnostic frame: {e}"))
        })?;

    let size_bytes = decoded.len();
    let filename = format!("diagnostic_{}_{}.png", stage, Uuid::new_v4());
    let file_path = diag_dir.join(&filename);

    fs::write(&file_path, &decoded)
        .map_err(|e| AppError::Internal(format!("Failed to save diagnostic stage image: {e}")))?;

    // Determine dimensions
    let mut resolved_w = width.unwrap_or(0);
    let mut resolved_h = height.unwrap_or(0);

    if (resolved_w == 0 || resolved_h == 0) && decoded.len() >= 24 {
        // Parse PNG IHDR chunk (bytes 16..20 = width, 20..24 = height)
        if &decoded[0..8] == b"\x89PNG\r\n\x1a\n" && &decoded[12..16] == b"IHDR" {
            resolved_w = u32::from_be_bytes([decoded[16], decoded[17], decoded[18], decoded[19]]);
            resolved_h = u32::from_be_bytes([decoded[20], decoded[21], decoded[22], decoded[23]]);
        }
    }

    // Mirror to scratch/diagnostic_stages if accessible
    let scratch_diag = PathBuf::from("scratch/diagnostic_stages");
    if scratch_diag.exists() || fs::create_dir_all(&scratch_diag).is_ok() {
        let _ = fs::write(scratch_diag.join(&filename), &decoded);
    }

    Ok(DiagnosticStageDto {
        stage_name: stage,
        file_path: file_path.to_string_lossy().to_string(),
        width: resolved_w,
        height: resolved_h,
        file_size_bytes: size_bytes,
    })
}
