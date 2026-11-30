use crate::ai::{
    detect_hardware, run_ai_diagnostic_test, AiDiagnosticResult, AiHardwareInfo, AiModelDto,
    AiModelManager,
};
use crate::db::Database;
use crate::error::{AppError, AppResult};
use serde::{Deserialize, Serialize};
use std::fs;
use std::sync::Arc;
use tauri::{AppHandle, State};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AiSetupStatusDto {
    pub is_model_installed: bool,
    pub active_model_id: Option<String>,
    pub is_artwork_index_ready: bool,
    pub indexed_artworks_count: u64,
    pub hardware: AiHardwareInfo,
    pub setup_dismissed: bool,
}

#[tauri::command]
pub async fn ai_get_system_info(
    ai_manager: State<'_, Arc<AiModelManager>>,
) -> AppResult<AiHardwareInfo> {
    let models_dir = ai_manager.get_models_dir();
    let hw = tokio::task::spawn_blocking({
        let m = models_dir.clone();
        move || detect_hardware(&m)
    })
    .await
    .map_err(|e| AppError::Internal(format!("Hardware detection task failed: {e}")))?;
    Ok(hw)
}

#[tauri::command]
pub async fn ai_get_models_status(
    ai_manager: State<'_, Arc<AiModelManager>>,
) -> AppResult<Vec<AiModelDto>> {
    Ok(ai_manager.get_models_status())
}

#[tauri::command]
pub async fn ai_start_download_model(
    model_id: String,
    ai_manager: State<'_, Arc<AiModelManager>>,
) -> AppResult<()> {
    ai_manager.inner().clone().start_download(model_id).await
}

#[tauri::command]
pub async fn ai_cancel_download_model(
    model_id: String,
    ai_manager: State<'_, Arc<AiModelManager>>,
) -> AppResult<()> {
    ai_manager.cancel_download(&model_id)
}

#[tauri::command]
pub async fn ai_delete_model(
    model_id: String,
    ai_manager: State<'_, Arc<AiModelManager>>,
) -> AppResult<()> {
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
    ai_manager.delete_model(&model_id)
}

#[tauri::command]
pub async fn ai_set_active_model(
    model_id: String,
    ai_manager: State<'_, Arc<AiModelManager>>,
) -> AppResult<()> {
    ai_manager.set_active_model(&model_id)
}

#[tauri::command]
pub async fn ai_run_diagnostic_test(
    device: Option<String>,
    ai_manager: State<'_, Arc<AiModelManager>>,
    db: State<'_, Arc<Database>>,
) -> AppResult<AiDiagnosticResult> {
    let db_path = db.get_path().to_path_buf();
    let mgr = ai_manager.inner().clone();
    let dev = device.clone();

    tokio::task::spawn_blocking(move || run_ai_diagnostic_test(&mgr, &db_path, dev.as_deref()))
        .await
        .map_err(|e| AppError::Internal(format!("Benchmark task failed: {e}")))?
}

#[tauri::command]
pub async fn ai_get_setup_status(
    _app: AppHandle,
    ai_manager: State<'_, Arc<AiModelManager>>,
    db: State<'_, Arc<Database>>,
) -> AppResult<AiSetupStatusDto> {
    let models_dir = ai_manager.get_models_dir();
    let is_model_installed = ai_manager.get_active_model_path().is_some();
    let active_model_id = ai_manager.get_active_model_id();

    // Query artwork index count from db
    let conn = db.get_conn();
    let indexed_artworks_count: u64 = conn
        .lock()
        .map_err(|e| AppError::Internal(format!("DB lock poisoned: {e}")))?
        .query_row(
            "SELECT COUNT(*) FROM scryfall_artworks WHERE is_indexed = 1 AND phash_64 IS NOT NULL",
            [],
            |r| r.get(0),
        )
        .unwrap_or(0);

    let is_artwork_index_ready = indexed_artworks_count > 0;

    // Check setup dismissed flag in ai_models/setup_state.json
    let setup_state_file = models_dir.join("setup_state.json");
    let setup_dismissed = if setup_state_file.exists() {
        fs::read_to_string(&setup_state_file)
            .ok()
            .and_then(|s| serde_json::from_str::<serde_json::Value>(&s).ok())
            .and_then(|v| v.get("dismissed").and_then(|d| d.as_bool()))
            .unwrap_or(false)
    } else {
        false
    };

    let hw = tokio::task::spawn_blocking({
        let m = models_dir.clone();
        move || detect_hardware(&m)
    })
    .await
    .map_err(|e| AppError::Internal(format!("Hardware detection task failed: {e}")))?;

    Ok(AiSetupStatusDto {
        is_model_installed,
        active_model_id,
        is_artwork_index_ready,
        indexed_artworks_count,
        hardware: hw,
        setup_dismissed,
    })
}

#[tauri::command]
pub async fn ai_dismiss_setup(ai_manager: State<'_, Arc<AiModelManager>>) -> AppResult<()> {
    let models_dir = ai_manager.get_models_dir();
    let setup_state_file = models_dir.join("setup_state.json");
    let json = serde_json::json!({
        "dismissed": true,
        "dismissed_at": chrono::Utc::now().to_rfc3339()
    });
    fs::write(setup_state_file, json.to_string())
        .map_err(|e| AppError::Internal(format!("Failed to record setup state: {e}")))?;
    Ok(())
}
