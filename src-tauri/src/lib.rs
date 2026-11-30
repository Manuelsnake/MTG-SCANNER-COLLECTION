pub mod ai;
pub mod assistant;
pub mod commands;
pub mod db;
pub mod decks;
pub mod duels;
pub mod error;
pub mod image_cache;
pub mod labs;
pub mod models;
pub mod recognition;
pub mod scanner;
pub mod scryfall;

use std::sync::Arc;
use tauri::Manager;

use crate::db::Database;
use crate::image_cache::ImageCacheManager;
use crate::scryfall::CardIdentificationService;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let _ = env_logger::try_init();

    let mut builder = tauri::Builder::default();
    #[cfg(desktop)]
    if !(cfg!(debug_assertions)
        && std::env::var("MANATECA_ISOLATED_TEST_MODE").as_deref() == Ok("1"))
    {
        builder = builder.plugin(tauri_plugin_single_instance::init(|app, _, _| {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.set_focus();
            }
        }));
    }
    builder
        .plugin(tauri_plugin_deep_link::init())
        .setup(|app| {
            let app_data_dir = app
                .path()
                .app_data_dir()
                .expect("Failed to resolve application data directory");

            let db_path = {
                #[cfg(debug_assertions)]
                {
                    let is_isolated = std::env::var("MANATECA_ISOLATED_TEST_MODE").as_deref() == Ok("1");
                    let custom_override = std::env::var("MANATECA_TEST_DATABASE_PATH").ok().and_then(|v| {
                        let s = v.trim().to_string();
                        if s.is_empty() { None } else { Some(std::path::PathBuf::from(s)) }
                    });

                    let is_beta = app.config().identifier.ends_with(".beta")
                        || app.config().product_name.as_deref().unwrap_or("").contains("BETA");

                    if is_isolated {
                        // Strict isolation mode: ZERO fallback to production database.
                        let isolated_path = custom_override.unwrap_or_else(|| {
                            std::env::temp_dir().join("manateca_isolated_test.db")
                        });

                        // Explicit safeguard: Ensure this path is NOT the production database!
                        let prod_db = app_data_dir.join("database").join("collection.db");
                        if isolated_path == prod_db {
                            panic!("[FATAL ISOLATION ERROR] MANATECA_ISOLATED_TEST_MODE is set but path resolves to production database! Aborting immediately.");
                        }

                        if let Some(parent) = isolated_path.parent() {
                            if !parent.exists() {
                                std::fs::create_dir_all(parent).unwrap_or_else(|e| {
                                    panic!("[FATAL ISOLATION ERROR] Cannot create parent dir for isolated DB at {}: {}", isolated_path.display(), e);
                                });
                            }
                        }

                        log::warn!("[STRICT ISOLATION ACTIVE] Using isolated test DB: {}", isolated_path.display());
                        println!("[STRICT ISOLATION ACTIVE] Using isolated test DB: {}", isolated_path.display());
                        isolated_path
                    } else if let Some(custom) = custom_override {
                        log::warn!("[SAFETY OVERRIDE] Using custom dev database at: {}", custom.display());
                        println!("[SAFETY OVERRIDE] Using custom dev database at: {}", custom.display());
                        custom
                    } else if is_beta {
                        let db_name = "collection_beta.db";
                        let resolved = app_data_dir.join("database").join(db_name);
                        let prod_stable = std::env::var("APPDATA")
                            .map(std::path::PathBuf::from)
                            .unwrap_or_default()
                            .join("com.mtgcollectionmanager.desktop")
                            .join("database")
                            .join("collection.db");
                        if resolved == prod_stable {
                            panic!("[FATAL ISOLATION ERROR] Beta dev build resolved to stable production database! Aborting immediately.");
                        }
                        log::warn!("[BETA DEV ACTIVE] Using beta database: {}", resolved.display());
                        println!("[BETA DEV ACTIVE] Using beta database: {}", resolved.display());
                        resolved
                    } else {
                        // Default dev mode: strictly use collection_dev.db to guarantee ZERO collision with stable collection.db
                        let resolved = app_data_dir.join("database").join("collection_dev.db");
                        log::info!("[DEV ACTIVE] Using dev database: {}", resolved.display());
                        println!("[DEV ACTIVE] Using dev database: {}", resolved.display());
                        resolved
                    }
                }
                #[cfg(not(debug_assertions))]
                {
                    // Production builds strictly use the official AppData directory.
                    // Environment variable overrides are strictly disabled in production.
                    let is_beta = app.config().identifier.ends_with(".beta")
                        || app.config().product_name.as_deref().unwrap_or("").contains("BETA");
                    let db_name = if is_beta { "collection_beta.db" } else { "collection.db" };
                    let resolved = app_data_dir.join("database").join(db_name);

                    // Safeguard: Never allow Beta to touch the stable production database!
                    if is_beta {
                        let prod_stable = std::env::var("APPDATA")
                            .map(std::path::PathBuf::from)
                            .unwrap_or_default()
                            .join("com.mtgcollectionmanager.desktop")
                            .join("database")
                            .join("collection.db");
                        if resolved == prod_stable {
                            panic!("[FATAL ISOLATION ERROR] Beta build resolved to stable production database! Aborting immediately.");
                        }
                    }
                    resolved
                }
            };
            log::info!("Initializing SQLite database at: {}", db_path.display());

            let db = Database::init_file(&db_path)
                .expect("Failed to initialize SQLite database with migrations");

            let db_arc = Arc::new(db);
            let card_service = Arc::new(CardIdentificationService::new(db_arc.get_conn()));
            let image_cache = Arc::new(ImageCacheManager::new(&app_data_dir));
            let ai_manager = Arc::new(crate::ai::AiModelManager::new(&app_data_dir));

            app.manage(db_arc);
            app.manage(card_service);
            app.manage(image_cache);
            app.manage(ai_manager);
            app.manage(Arc::new(crate::assistant::Assistant::new(&app_data_dir)));
            app.manage(Arc::new(crate::labs::LabsService::new(
                app_data_dir.join("ai_models").join("assistant").join("oracle-cards.db"),
            )));
            app.manage(Arc::new(crate::duels::Duels::default()));
            #[cfg(windows)]
            app.manage(crate::duels::xmage::Supervisor::default());
            app.manage(Arc::new(crate::scanner::turbo::Turbo::new(app_data_dir.join("scans").join("turbo"))));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            crate::assistant::assistant_hardware,
            crate::assistant::assistant_status,
            crate::assistant::assistant_download,
            crate::assistant::assistant_sync_catalog,
            crate::assistant::assistant_cancel,
            crate::assistant::assistant_set_model,
            crate::assistant::assistant_remove_model,
            crate::assistant::assistant_search,
            crate::duels::duel_host,
            crate::duels::duel_join,
            crate::duels::duel_status,
            crate::duels::duel_poll,
            crate::duels::duel_action,
            crate::duels::duel_leave,
            crate::duels::duel_solo_start,
            crate::duels::duel_solo_switch,
            crate::duels::duel_solo_reset,
            crate::duels::duel_allow_private_network,
            crate::duels::artwork::duel_english_art,
            #[cfg(windows)]
            crate::duels::xmage::xmage_start,
            #[cfg(windows)]
            crate::duels::xmage::xmage_status,
            #[cfg(windows)]
            crate::duels::xmage::xmage_stop,
            #[cfg(windows)]
            crate::duels::xmage::xmage_host_room,
            #[cfg(windows)]
            crate::duels::xmage::xmage_join_room,
            #[cfg(windows)]
            crate::duels::xmage::xmage_relay_available,
            // Database
            crate::commands::get_db_info,
            crate::commands::verify_integrity,
            // Collections
            crate::commands::create_collection,
            crate::commands::list_collections,
            crate::commands::rename_collection,
            crate::commands::delete_collection,
            crate::commands::assign_to_collection,
            crate::commands::remove_from_collection,
            crate::commands::collection_tools::resolve_collection_card,
            crate::commands::collection_tools::save_csv_import,
            crate::commands::collection_tools::list_decks,
            crate::commands::collection_tools::deck_cached_cards,
            crate::commands::collection_tools::deck_format_cards,
            crate::commands::collection_tools::deck_fetch_card,
            crate::commands::collection_tools::save_deck,
            crate::commands::collection_tools::delete_deck,
            crate::commands::collection_tools::deck_print_resolve_lang_batch,
            crate::decks::pdf_print::deck_print_export_pdf,
            crate::commands::collection_tools::commander_game_changers,
            crate::commands::collection_tools::commander_combos,
            // Inventory
            crate::commands::add_manual_card,
            crate::commands::add_card_from_scryfall,
            crate::commands::change_inventory_printing,
            crate::commands::get_inventory_items,
            crate::commands::inventory_placement,
            crate::commands::refresh_inventory_prices,
            crate::commands::search_inventory_advanced,
            crate::commands::update_inventory_quantity,
            crate::commands::delete_inventory_item,
            crate::commands::heal_inventory_images,
            crate::commands::get_card_availability,
            crate::commands::get_availability_by_printing,
            crate::commands::get_availability_by_scryfall_id,
            crate::commands::create_card_assignment,
            crate::commands::return_card_assignment,
            // Locations & Storage ("Libreria" / "Storage")
            crate::commands::create_location,
            crate::commands::list_locations,
            crate::commands::delete_location,
            crate::commands::get_storage_boxes,
            crate::commands::create_storage_box,
            crate::commands::rename_storage_box,
            crate::commands::set_storage_box_image,
            crate::commands::clear_storage_box_image,
            crate::commands::delete_storage_box,
            crate::commands::get_box_contents,
            crate::commands::get_unassigned_cards,
            crate::commands::move_copies,
            crate::commands::bulk_move_storage,
            // Scryfall
            crate::commands::get_scryfall_rate_limit_status,
            crate::commands::scryfall_card_details,
            crate::commands::scryfall_autocomplete,
            crate::commands::scryfall_search,
            crate::commands::scryfall_get_printings,
            crate::commands::scryfall_get_printings_by_name,
            crate::commands::scryfall_get_card,
            // Image Cache
            crate::commands::get_card_image,
            crate::commands::clear_card_image_cache,
            crate::commands::get_card_image_cache_stats,
            // Scanner & Acquisition
            crate::commands::scanner_list_devices,
            crate::commands::scanner_scan_flatbed,
            crate::commands::scanner_process_frame,
            crate::commands::scanner_detect_card_live,
            crate::scanner::turbo::turbo_probe,
            crate::scanner::turbo::turbo_capture,
            crate::scanner::turbo::turbo_snapshot,
            crate::scanner::turbo::turbo_review,
            crate::scanner::turbo::turbo_retry,
            crate::scanner::turbo::turbo_retry_one,
            crate::scanner::turbo::turbo_discard,
            crate::scanner::turbo::turbo_save,
            crate::scanner::turbo::turbo_release_saved_images,
            crate::commands::scanner_import_batch,
            crate::commands::scanner_retry_crop,
            crate::commands::scanner_save_diagnostic_stage,
            crate::commands::scanner_save_frame_data_url,
            crate::commands::open_external_url,
            crate::commands::scanner_check_artwork_bulk_status,
            crate::commands::scanner_sync_artwork_index,
            crate::commands::scanner_seed_artworks_from_cache,
            crate::commands::scanner_seed_test_fixtures,
            crate::commands::scanner_index_cached_artworks,
            crate::commands::scanner_build_artwork_index,
            // Sets & Set Explorer
            crate::commands::get_scryfall_sets,
            crate::commands::get_set_cards,
            crate::commands::get_set_ownership_summary,
            // Wishlist
            crate::commands::get_wishlist,
            crate::commands::list_wishlists,
            crate::commands::save_wishlist,
            crate::commands::delete_wishlist,
            crate::commands::cardtrader::cardtrader_quotes,
            crate::commands::cardtrader::cardtrader_add_to_cart,
            crate::commands::cardtrader::cardtrader_credential_status,
            crate::commands::cardtrader::cardtrader_save_credential,
            crate::commands::cardtrader::cardtrader_disconnect,
            crate::commands::add_to_wishlist,
            crate::commands::edit_wishlist_item,
            crate::commands::update_wishlist_item,
            crate::commands::delete_wishlist_item,
            crate::commands::move_wishlist_to_inventory,
            // Artificial Intelligence & Model Management
            crate::commands::ai_get_system_info,
            crate::commands::ai_get_models_status,
            crate::commands::ai_start_download_model,
            crate::commands::ai_cancel_download_model,
            crate::commands::ai_delete_model,
            crate::commands::ai_set_active_model,
            crate::commands::ai_run_diagnostic_test,
            crate::commands::ai_get_setup_status,
            crate::commands::ai_dismiss_setup,
            // Laboratori (Grimorio / Forgia / Laboratorio)
            crate::commands::labs_availability_snapshot,
            crate::commands::labs_search_catalog,
            crate::commands::labs_validate_deck,
            crate::commands::labs_list_profiles,
            crate::commands::labs_save_profile,
            crate::commands::labs_grimorio_analyze,
            crate::commands::labs_list_synergy_bookmarks,
            crate::commands::labs_save_synergy_bookmark,
            crate::commands::labs_delete_synergy_bookmark,
            crate::commands::labs_forge_suggest_commanders,
            crate::commands::labs_forge_generate,
            crate::commands::labs_forge_cancel,
            crate::commands::labs_forge_evaluate,
            crate::commands::labs_list_card_printings_offline,
            crate::commands::labs_scenario_presets,
            crate::commands::labs_scenario_list,
            crate::commands::labs_scenario_load,
            crate::commands::labs_scenario_save,
            crate::commands::labs_scenario_delete,
            crate::commands::labs_scenario_validate,
            crate::commands::labs_scenario_export_json,
            crate::commands::labs_scenario_import_json,
            crate::commands::labs_scenario_analyze_interactions,
            crate::commands::labs_scenario_inspect_m5_readiness,
        ])
        .build(tauri::generate_context!())
        .expect("error while building tauri application")
        .run(|_app, _event| {
            #[cfg(windows)]
            if matches!(_event, tauri::RunEvent::Exit) {
                _app.state::<crate::duels::xmage::Supervisor>().stop_all();
            }
        });
}
