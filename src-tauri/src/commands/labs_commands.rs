use std::sync::atomic::Ordering;
use std::sync::Arc;

use chrono::Utc;
use rusqlite::params;
use tauri::State;
use uuid::Uuid;

use crate::db::Database;
use crate::error::{AppError, AppResult};
use crate::labs::availability::{AvailabilitySnapshot, CollectionAvailabilityService};
use crate::labs::catalog::{CardCatalogRepository, CatalogCard, CatalogPrintingOption};
use crate::labs::forge::{
    evaluate_forge_deck, generate_forge_proposals, suggest_forge_commanders,
    ForgeCommanderSuggestRequest, ForgeCommanderSuggestion, ForgeEvaluateRequest,
    ForgeGenerateRequest, ForgeGenerateResponse, ForgeProposal,
};
use crate::labs::legality::{
    list_forge_profiles, DeckCheckInputCard, DeckValidationReport, DeckValidationService,
    ForgeProfile, ForgeProfileRules,
};
use crate::labs::scenario::{
    analyze_scenario_interactions, builtin_scenario_presets, delete_scenario, export_scenario_json,
    import_scenario_json, inspect_m5_readiness, list_scenarios, load_scenario, save_scenario,
    validate_scenario, ScenarioAnalysisRequest, ScenarioInteractionReport, ScenarioLibrarySummary,
    ScenarioRecord, ScenarioV1, ScenarioValidationReport, SimulationCapabilityReport,
};
use crate::labs::synergy::{
    analyze_grimorio, delete_synergy_bookmark, list_synergy_bookmarks, save_synergy_bookmark,
    GrimorioRequest, GrimorioResponse, SaveBookmarkRequest, SynergyBookmark,
};
use crate::labs::LabsService;

#[tauri::command]
pub fn labs_availability_snapshot(
    exclude_deck_id: Option<String>,
    db: State<'_, Arc<Database>>,
) -> AppResult<AvailabilitySnapshot> {
    let conn = db.get_conn();
    let guard = conn.lock().map_err(|e| AppError::Internal(e.to_string()))?;
    CollectionAvailabilityService::compute_snapshot(&guard, exclude_deck_id.as_deref())
}

#[tauri::command]
pub fn labs_search_catalog(
    query: String,
    color_identity_max: Option<Vec<String>>,
    limit: Option<usize>,
    db: State<'_, Arc<Database>>,
    labs: State<'_, Arc<LabsService>>,
) -> AppResult<Vec<CatalogCard>> {
    let trimmed = query.trim();
    if trimmed.is_empty() || trimmed.len() > 200 {
        return Err(AppError::Validation("Query di ricerca non valida".into()));
    }
    let conn = db.get_conn();
    let guard = conn.lock().map_err(|e| AppError::Internal(e.to_string()))?;
    CardCatalogRepository::search_offline(
        &guard,
        labs.oracle_path(),
        trimmed,
        color_identity_max.as_deref(),
        limit.unwrap_or(25).clamp(1, 100),
    )
}

#[tauri::command]
pub fn labs_validate_deck(
    entries: Vec<DeckCheckInputCard>,
    profile_id: Option<String>,
    db: State<'_, Arc<Database>>,
    labs: State<'_, Arc<LabsService>>,
) -> AppResult<DeckValidationReport> {
    if entries.len() > 300 {
        return Err(AppError::Validation(
            "Numero eccessivo di carte per la validazione".into(),
        ));
    }
    let conn = db.get_conn();
    let guard = conn.lock().map_err(|e| AppError::Internal(e.to_string()))?;
    let profiles = list_forge_profiles(&guard)?;
    let selected = profile_id
        .as_deref()
        .and_then(|pid| profiles.iter().find(|p| p.id == pid));
    DeckValidationService::validate_commander_deck(&guard, labs.oracle_path(), &entries, selected)
}

#[tauri::command]
pub fn labs_list_profiles(db: State<'_, Arc<Database>>) -> AppResult<Vec<ForgeProfile>> {
    let conn = db.get_conn();
    let guard = conn.lock().map_err(|e| AppError::Internal(e.to_string()))?;
    list_forge_profiles(&guard)
}

#[tauri::command]
pub fn labs_save_profile(
    id: Option<String>,
    name: String,
    bracket: u8,
    is_house_rule: bool,
    rules: ForgeProfileRules,
    db: State<'_, Arc<Database>>,
) -> AppResult<ForgeProfile> {
    let trimmed_name = name.trim();
    if trimmed_name.is_empty() || trimmed_name.len() > 140 {
        return Err(AppError::Validation("Nome profilo non valido".into()));
    }
    if !(1..=5).contains(&bracket) {
        return Err(AppError::Validation(
            "Il Bracket deve essere compreso tra 1 e 5".into(),
        ));
    }
    let profile_id = id
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| Uuid::new_v4().to_string());
    let rules_json =
        serde_json::to_string(&rules).map_err(|e| AppError::Internal(e.to_string()))?;
    let now = Utc::now().to_rfc3339();

    let conn = db.get_conn();
    let guard = conn.lock().map_err(|e| AppError::Internal(e.to_string()))?;
    let existing_builtin: Option<i64> = guard
        .query_row(
            "SELECT is_builtin FROM lab_forge_profiles WHERE id = ?1",
            params![profile_id],
            |r| r.get(0),
        )
        .ok();
    let is_builtin = existing_builtin.unwrap_or(0) != 0;

    guard.execute(
        "INSERT INTO lab_forge_profiles (id, name, bracket, is_house_rule, is_builtin, rules_json, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?7)
         ON CONFLICT(id) DO UPDATE SET
           name = excluded.name,
           bracket = excluded.bracket,
           is_house_rule = excluded.is_house_rule,
           rules_json = excluded.rules_json,
           updated_at = excluded.updated_at",
        params![
            profile_id,
            trimmed_name,
            i64::from(bracket),
            if is_house_rule { 1 } else { 0 },
            if is_builtin { 1 } else { 0 },
            rules_json,
            now
        ],
    )?;

    Ok(ForgeProfile {
        id: profile_id,
        name: trimmed_name.to_string(),
        bracket,
        is_house_rule,
        is_builtin,
        rules,
    })
}

#[tauri::command]
pub async fn labs_grimorio_analyze(
    request: GrimorioRequest,
    db: State<'_, Arc<Database>>,
    labs: State<'_, Arc<LabsService>>,
) -> AppResult<GrimorioResponse> {
    let conn = db.get_conn();
    analyze_grimorio(&conn, labs.oracle_path(), &labs.spellbook, &request).await
}

#[tauri::command]
pub fn labs_list_synergy_bookmarks(
    db: State<'_, Arc<Database>>,
) -> AppResult<Vec<SynergyBookmark>> {
    let conn = db.get_conn();
    let guard = conn.lock().map_err(|e| AppError::Internal(e.to_string()))?;
    list_synergy_bookmarks(&guard)
}

#[tauri::command]
pub fn labs_save_synergy_bookmark(
    request: SaveBookmarkRequest,
    db: State<'_, Arc<Database>>,
) -> AppResult<SynergyBookmark> {
    let conn = db.get_conn();
    let guard = conn.lock().map_err(|e| AppError::Internal(e.to_string()))?;
    save_synergy_bookmark(&guard, &request)
}

#[tauri::command]
pub fn labs_delete_synergy_bookmark(id: String, db: State<'_, Arc<Database>>) -> AppResult<()> {
    let conn = db.get_conn();
    let guard = conn.lock().map_err(|e| AppError::Internal(e.to_string()))?;
    delete_synergy_bookmark(&guard, id.trim())
}

#[tauri::command]
pub async fn labs_forge_suggest_commanders(
    request: ForgeCommanderSuggestRequest,
    db: State<'_, Arc<Database>>,
    labs: State<'_, Arc<LabsService>>,
) -> AppResult<Vec<ForgeCommanderSuggestion>> {
    let db_arc = Arc::clone(&db);
    let labs_arc = Arc::clone(&labs);
    tokio::task::spawn_blocking(move || {
        let conn = db_arc.get_conn();
        let guard = conn.lock().map_err(|e| AppError::Internal(e.to_string()))?;
        suggest_forge_commanders(&guard, labs_arc.oracle_path(), &request)
    })
    .await
    .map_err(|e| AppError::Internal(format!("Task suggerimento comandanti interrotto: {e}")))?
}

#[tauri::command]
pub async fn labs_forge_generate(
    request: ForgeGenerateRequest,
    db: State<'_, Arc<Database>>,
    labs: State<'_, Arc<LabsService>>,
) -> AppResult<ForgeGenerateResponse> {
    let db_arc = Arc::clone(&db);
    let labs_arc = Arc::clone(&labs);
    labs_arc.forge_cancel.store(false, Ordering::SeqCst);
    tokio::task::spawn_blocking(move || {
        let conn = db_arc.get_conn();
        let guard = conn.lock().map_err(|e| AppError::Internal(e.to_string()))?;
        generate_forge_proposals(
            &guard,
            labs_arc.oracle_path(),
            &request,
            &labs_arc.forge_cancel,
        )
    })
    .await
    .map_err(|e| AppError::Internal(format!("Task generazione Forgia interrotto: {e}")))?
}

#[tauri::command]
pub fn labs_forge_cancel(labs: State<'_, Arc<LabsService>>) -> AppResult<()> {
    labs.forge_cancel.store(true, Ordering::SeqCst);
    Ok(())
}

#[tauri::command]
pub fn labs_forge_evaluate(
    request: ForgeEvaluateRequest,
    db: State<'_, Arc<Database>>,
    labs: State<'_, Arc<LabsService>>,
) -> AppResult<ForgeProposal> {
    let conn = db.get_conn();
    let guard = conn.lock().map_err(|e| AppError::Internal(e.to_string()))?;
    evaluate_forge_deck(&guard, labs.oracle_path(), &request)
}

#[tauri::command]
pub fn labs_list_card_printings_offline(
    oracle_id: Option<String>,
    card_name: String,
    limit: Option<usize>,
    db: State<'_, Arc<Database>>,
    labs: State<'_, Arc<LabsService>>,
) -> AppResult<Vec<CatalogPrintingOption>> {
    let conn = db.get_conn();
    let guard = conn.lock().map_err(|e| AppError::Internal(e.to_string()))?;
    CardCatalogRepository::list_printings_offline(
        &guard,
        labs.oracle_path(),
        oracle_id.as_deref(),
        &card_name,
        limit.unwrap_or(20),
    )
}

#[tauri::command]
pub fn labs_scenario_presets() -> AppResult<Vec<ScenarioV1>> {
    Ok(builtin_scenario_presets())
}

#[tauri::command]
pub fn labs_scenario_list(db: State<'_, Arc<Database>>) -> AppResult<Vec<ScenarioLibrarySummary>> {
    let conn = db.get_conn();
    let guard = conn.lock().map_err(|e| AppError::Internal(e.to_string()))?;
    list_scenarios(&guard)
}

#[tauri::command]
pub fn labs_scenario_load(id: String, db: State<'_, Arc<Database>>) -> AppResult<ScenarioRecord> {
    let conn = db.get_conn();
    let guard = conn.lock().map_err(|e| AppError::Internal(e.to_string()))?;
    load_scenario(&guard, id.trim())
}

#[tauri::command]
pub fn labs_scenario_save(
    scenario: ScenarioV1,
    db: State<'_, Arc<Database>>,
) -> AppResult<ScenarioRecord> {
    let conn = db.get_conn();
    let guard = conn.lock().map_err(|e| AppError::Internal(e.to_string()))?;
    save_scenario(&guard, &scenario)
}

#[tauri::command]
pub fn labs_scenario_delete(id: String, db: State<'_, Arc<Database>>) -> AppResult<()> {
    let conn = db.get_conn();
    let guard = conn.lock().map_err(|e| AppError::Internal(e.to_string()))?;
    delete_scenario(&guard, id.trim())
}

#[tauri::command]
pub fn labs_scenario_validate(scenario: ScenarioV1) -> AppResult<ScenarioValidationReport> {
    Ok(validate_scenario(&scenario))
}

#[tauri::command]
pub fn labs_scenario_export_json(scenario: ScenarioV1) -> AppResult<String> {
    export_scenario_json(&scenario)
}

#[tauri::command]
pub fn labs_scenario_import_json(
    raw_json: String,
) -> AppResult<(ScenarioV1, ScenarioValidationReport)> {
    import_scenario_json(&raw_json)
}

#[tauri::command]
pub async fn labs_scenario_analyze_interactions(
    request: ScenarioAnalysisRequest,
    db: State<'_, Arc<Database>>,
    labs: State<'_, Arc<LabsService>>,
) -> AppResult<ScenarioInteractionReport> {
    let db_arc = Arc::clone(&db);
    let labs_arc = Arc::clone(&labs);
    tokio::task::spawn_blocking(move || {
        let conn = db_arc.get_conn();
        let guard = conn.lock().map_err(|e| AppError::Internal(e.to_string()))?;
        analyze_scenario_interactions(
            &guard,
            labs_arc.oracle_path(),
            &labs_arc.spellbook,
            &request,
        )
    })
    .await
    .map_err(|e| AppError::Internal(format!("Analisi interazioni interrotta: {e}")))?
}

#[tauri::command]
pub fn labs_scenario_inspect_m5_readiness(
    scenario: ScenarioV1,
) -> AppResult<SimulationCapabilityReport> {
    Ok(inspect_m5_readiness(&scenario))
}
