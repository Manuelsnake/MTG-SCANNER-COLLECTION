// Prevents additional console window on Windows in release, DO NOT REMOVE!!
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::path::PathBuf;

fn main() {
    let args: Vec<String> = std::env::args().collect();

    #[cfg(windows)]
    if args
        .get(1)
        .is_some_and(|arg| arg == mtg_collection_manager_lib::duels::firewall::FLAG)
    {
        let allowed = args.len() == 3
            && args[2]
                .parse()
                .is_ok_and(mtg_collection_manager_lib::duels::firewall::apply);
        std::process::exit(i32::from(!allowed));
    }

    // Headless / CLI diagnostic flag (useful for CI, server environments and automated verification)
    if args.iter().any(|a| a == "--init-db" || a == "--db-check") {
        let db_path = {
            let is_isolated = std::env::var("MANATECA_ISOLATED_TEST_MODE").as_deref() == Ok("1");
            let custom_override = std::env::var("MANATECA_TEST_DATABASE_PATH")
                .ok()
                .and_then(|v| {
                    let s = v.trim().to_string();
                    if s.is_empty() {
                        None
                    } else {
                        Some(PathBuf::from(s))
                    }
                });

            if is_isolated {
                custom_override
                    .unwrap_or_else(|| std::env::temp_dir().join("manateca_isolated_test.db"))
            } else if let Some(custom) = custom_override {
                custom
            } else {
                let app_data = std::env::var("APPDATA")
                    .map(PathBuf::from)
                    .unwrap_or_else(|_| PathBuf::from("."));
                app_data
                    .join("com.mtgcollectionmanager.desktop")
                    .join("database")
                    .join("collection.db")
            }
        };

        println!("Initializing SQLite database at: {}", db_path.display());
        let db = mtg_collection_manager_lib::db::Database::init_file(&db_path)
            .expect("Failed to initialize database");
        let info = db.get_info().expect("Failed to get db info");

        println!("Database initialized successfully!");
        println!("Path: {}", info.path);
        println!("Schema Version: {}", info.schema_version);
        println!("Integrity Status: {}", info.integrity_status);
        return;
    }

    mtg_collection_manager_lib::run();
}
