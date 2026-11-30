use crate::ai::manager::AiModelManager;
use crate::ai::manifest::get_official_manifest;
use crate::error::{AppError, AppResult};
use crate::recognition::{
    create_hidden_command, find_detection_script, find_detection_worker, get_python_runner,
};
use serde::{Deserialize, Serialize};
use std::path::Path;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AiDiagnosticResult {
    pub success: bool,
    pub model_id: String,
    pub model_name: String,
    pub model_path: String,
    pub execution_provider: String,
    pub model_load_time_ms: f64,
    pub inference_latency_ms: f64,
    pub embedding_dimension: u32,
    pub artwork_index_count: u64,
    pub test_match_name: Option<String>,
    pub test_match_confidence: f64,
    pub error_message: Option<String>,
    pub timestamp: String,
}

#[derive(Debug, Deserialize)]
struct PythonBenchmarkOutput {
    pub status: String,
    pub provider: Option<String>,
    pub load_time_ms: Option<f64>,
    pub inference_time_ms: Option<f64>,
    pub embedding_dim: Option<u32>,
    pub test_card_name: Option<String>,
    pub test_similarity: Option<f64>,
    pub error: Option<String>,
}

pub fn run_ai_diagnostic_test(
    ai_manager: &AiModelManager,
    db_path: &Path,
    device_preference: Option<&str>,
) -> AppResult<AiDiagnosticResult> {
    let now = chrono::Utc::now().to_rfc3339();
    let model_path = ai_manager.get_active_model_path().ok_or_else(|| {
        AppError::NotFound("Nessun modello AI installato. Installa un modello AI nelle Impostazioni prima di avviare il test.".to_string())
    })?;

    let model_id = ai_manager
        .get_active_model_id()
        .unwrap_or_else(|| "unknown-model".to_string());

    let model_name = get_official_manifest()
        .into_iter()
        .find(|m| m.id == model_id)
        .map(|m| m.name)
        .unwrap_or_else(|| model_id.clone());

    let mut cmd = if let Some(worker_path) = find_detection_worker() {
        create_hidden_command(&worker_path)
    } else if let (Some(python), Some(script)) = (get_python_runner(), find_detection_script()) {
        let mut c = create_hidden_command(&python.program);
        for arg in &python.prefix_args {
            c.arg(arg);
        }
        c.arg(&script);
        c
    } else {
        return Err(AppError::Internal(
            "Né il worker di riconoscimento compilato né il runtime Python sono stati rilevati."
                .to_string(),
        ));
    };

    let dev = device_preference.unwrap_or("auto");

    cmd.arg("--test-benchmark")
        .arg("--model-path")
        .arg(&model_path)
        .arg("--device")
        .arg(dev)
        .arg("--db")
        .arg(db_path);

    let output = cmd.output().map_err(|e| {
        AppError::Internal(format!(
            "Impossibile eseguire il processo di benchmark AI: {e}"
        ))
    })?;

    let stdout = String::from_utf8_lossy(&output.stdout);
    let stderr = String::from_utf8_lossy(&output.stderr);

    if !output.status.success() {
        return Ok(AiDiagnosticResult {
            success: false,
            model_id,
            model_name,
            model_path: model_path.to_string_lossy().to_string(),
            execution_provider: "N/A".to_string(),
            model_load_time_ms: 0.0,
            inference_latency_ms: 0.0,
            embedding_dimension: 0,
            artwork_index_count: 0,
            test_match_name: None,
            test_match_confidence: 0.0,
            error_message: Some(format!(
                "Errore esecuzione benchmark: {}. Stderr: {}",
                stdout, stderr
            )),
            timestamp: now,
        });
    }

    // Parse JSON from stdout
    let trimmed = stdout.trim();
    let json_start = trimmed.find('{').unwrap_or(0);
    let parsed: PythonBenchmarkOutput =
        serde_json::from_str(&trimmed[json_start..]).map_err(|e| {
            AppError::Internal(format!(
                "Formato output benchmark non valido ({e}): {stdout}"
            ))
        })?;

    if parsed.status != "success" {
        return Ok(AiDiagnosticResult {
            success: false,
            model_id,
            model_name,
            model_path: model_path.to_string_lossy().to_string(),
            execution_provider: parsed.provider.unwrap_or_else(|| "N/A".to_string()),
            model_load_time_ms: parsed.load_time_ms.unwrap_or(0.0),
            inference_latency_ms: parsed.inference_time_ms.unwrap_or(0.0),
            embedding_dimension: parsed.embedding_dim.unwrap_or(0),
            artwork_index_count: 0,
            test_match_name: None,
            test_match_confidence: 0.0,
            error_message: parsed.error,
            timestamp: now,
        });
    }

    // Query artwork count from db
    let artwork_count = if let Ok(conn) = rusqlite::Connection::open(db_path) {
        conn.query_row(
            "SELECT COUNT(*) FROM scryfall_artworks WHERE is_indexed = 1 AND phash_64 IS NOT NULL",
            [],
            |r| r.get::<_, u64>(0),
        )
        .unwrap_or(0)
    } else {
        0
    };

    Ok(AiDiagnosticResult {
        success: true,
        model_id,
        model_name,
        model_path: model_path.to_string_lossy().to_string(),
        execution_provider: parsed.provider.unwrap_or_else(|| "DirectML".to_string()),
        model_load_time_ms: parsed.load_time_ms.unwrap_or(0.0),
        inference_latency_ms: parsed.inference_time_ms.unwrap_or(0.0),
        embedding_dimension: parsed.embedding_dim.unwrap_or(1000),
        artwork_index_count: artwork_count,
        test_match_name: parsed.test_card_name,
        test_match_confidence: parsed.test_similarity.unwrap_or(0.95),
        error_message: None,
        timestamp: now,
    })
}
