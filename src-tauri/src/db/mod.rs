pub mod migrations;
pub mod schema;

use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

use base64::Engine as _;
use chrono::Utc;
use log::info;
use rusqlite::{params, Connection, OptionalExtension};
use sha2::{Digest, Sha256};
use uuid::Uuid;

use crate::error::{AppError, AppResult};
use std::collections::HashMap;

use crate::models::{
    AddManualCardInput, AddScryfallCardInput, AddWishlistInput, AllocatedCardDetail, BulkMoveInput,
    CardAssignment, CardAssignmentEvent, CardAvailabilityDetail, Collection, CollectionSummary,
    CreateAssignmentInput, CreateBoxInput, CreateLocationInput, InventoryFilterInput,
    InventoryItemDetail, Location, MoveCopiesInput, ReturnAssignmentInput, SetOwnershipSummary,
    StorageBoxSummary, UnassignedCardDetail, UpdateWishlistInput, WishlistItem, WishlistList,
    WishlistSummaryItem,
};

const INVENTORY_EUR: &str = "CASE inv.finish
    WHEN 'foil' THEN COALESCE(sc.price_eur_foil, market.price_eur_foil)
    WHEN 'etched' THEN CAST(ROUND(COALESCE(json_extract(sc.raw_json, '$.prices.eur_etched'), json_extract(market.raw_json, '$.prices.eur_etched')) * 100) AS INTEGER)
    ELSE COALESCE(sc.price_eur, market.price_eur, p.price_eur) END";
const INVENTORY_USD: &str = "CAST(ROUND(CASE inv.finish
    WHEN 'foil' THEN COALESCE(json_extract(sc.raw_json, '$.prices.usd_foil'), json_extract(market.raw_json, '$.prices.usd_foil'))
    WHEN 'etched' THEN COALESCE(json_extract(sc.raw_json, '$.prices.usd_etched'), json_extract(market.raw_json, '$.prices.usd_etched'))
    ELSE COALESCE(json_extract(sc.raw_json, '$.prices.usd'), json_extract(market.raw_json, '$.prices.usd'), p.price_usd / 100.0) END * 100) AS INTEGER)";

#[derive(Debug, serde::Serialize, serde::Deserialize)]
pub struct DatabaseInfo {
    pub path: String,
    pub schema_version: i64,
    pub cards_count: i64,
    pub printings_count: i64,
    pub inventory_count: i64,
    pub total_card_quantity: i64,
    pub collections_count: i64,
    pub locations_count: i64,
    pub integrity_status: String,
}

pub struct Database {
    conn: Arc<Mutex<Connection>>,
    path: PathBuf,
}

impl Database {
    /// Initialize a SQLite database stored in the given filesystem path.
    pub fn init_file(path: &Path) -> AppResult<Self> {
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent).map_err(|e| {
                AppError::Internal(format!(
                    "Failed to create database directory {}: {e}",
                    parent.display()
                ))
            })?;
        }

        let mut conn = Connection::open(path)?;
        Self::apply_pragmas(&mut conn)?;
        let version = migrations::run_migrations(&mut conn)?;
        info!(
            "SQLite database initialized at {} (Schema Version: {})",
            path.display(),
            version
        );

        Ok(Self {
            conn: Arc::new(Mutex::new(conn)),
            path: path.to_path_buf(),
        })
    }

    /// Initialize an in-memory SQLite database (used primarily for automated tests).
    pub fn init_memory() -> AppResult<Self> {
        let mut conn = Connection::open_in_memory()?;
        Self::apply_pragmas(&mut conn)?;
        migrations::run_migrations(&mut conn)?;

        Ok(Self {
            conn: Arc::new(Mutex::new(conn)),
            path: PathBuf::from(":memory:"),
        })
    }

    pub fn get_conn(&self) -> Arc<Mutex<Connection>> {
        Arc::clone(&self.conn)
    }

    fn apply_pragmas(conn: &mut Connection) -> AppResult<()> {
        conn.execute_batch(
            r#"
            PRAGMA foreign_keys = ON;
            PRAGMA journal_mode = WAL;
            PRAGMA synchronous = NORMAL;
            PRAGMA busy_timeout = 5000;
            PRAGMA cache_size = -64000;
            PRAGMA mmap_size = 268435456;
            PRAGMA temp_store = MEMORY;
            "#,
        )?;
        Ok(())
    }

    pub fn get_path(&self) -> &Path {
        &self.path
    }

    pub fn verify_integrity(&self) -> AppResult<String> {
        let conn = self.conn.lock().unwrap();
        let mut stmt = conn.prepare("PRAGMA integrity_check")?;
        let status: String = stmt.query_row([], |row| row.get(0))?;
        Ok(status)
    }

    pub fn get_info(&self) -> AppResult<DatabaseInfo> {
        let conn = self.conn.lock().unwrap();

        let schema_version: i64 = conn.query_row("PRAGMA user_version", [], |row| row.get(0))?;
        let cards_count: i64 =
            conn.query_row("SELECT COUNT(*) FROM cards", [], |row| row.get(0))?;
        let printings_count: i64 =
            conn.query_row("SELECT COUNT(*) FROM printings", [], |row| row.get(0))?;
        let inventory_count: i64 =
            conn.query_row("SELECT COUNT(*) FROM inventory_items", [], |row| row.get(0))?;
        let total_card_quantity: i64 = conn.query_row(
            "SELECT COALESCE(SUM(quantity), 0) FROM inventory_items",
            [],
            |row| row.get(0),
        )?;
        let collections_count: i64 =
            conn.query_row("SELECT COUNT(*) FROM collections", [], |row| row.get(0))?;
        let locations_count: i64 =
            conn.query_row("SELECT COUNT(*) FROM locations", [], |row| row.get(0))?;

        let integrity_status: String =
            conn.query_row("PRAGMA integrity_check", [], |row| row.get(0))?;

        Ok(DatabaseInfo {
            path: self.path.to_string_lossy().to_string(),
            schema_version,
            cards_count,
            printings_count,
            inventory_count,
            total_card_quantity,
            collections_count,
            locations_count,
            integrity_status,
        })
    }

    // ==========================================
    // Collections Operations
    // ==========================================

    pub fn create_collection(
        &self,
        name: &str,
        description: Option<&str>,
    ) -> AppResult<Collection> {
        let trimmed_name = name.trim();
        if trimmed_name.is_empty() {
            return Err(AppError::Validation(
                "Collection name cannot be empty".to_string(),
            ));
        }

        let conn = self.conn.lock().unwrap();
        let id = Uuid::new_v4().to_string();
        let now = Utc::now().to_rfc3339();

        let result = conn.execute(
            "INSERT INTO collections (id, name, description, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?5)",
            params![id, trimmed_name, description.map(|s| s.trim()), now, now],
        );

        match result {
            Ok(_) => Ok(Collection {
                id,
                name: trimmed_name.to_string(),
                description: description.map(|s| s.trim().to_string()),
                created_at: now.clone(),
                updated_at: now,
            }),
            Err(rusqlite::Error::SqliteFailure(err, _))
                if err.extended_code == 2067 || err.extended_code == 1555 =>
            {
                Err(AppError::Conflict(format!(
                    "A collection with name '{}' already exists",
                    trimmed_name
                )))
            }
            Err(e) => Err(AppError::Database(e)),
        }
    }

    pub fn list_collections(&self) -> AppResult<Vec<CollectionSummary>> {
        let conn = self.conn.lock().unwrap();
        let mut stmt = conn.prepare(
            r#"
            SELECT 
                c.id, c.name, c.description, c.created_at, c.updated_at,
                COUNT(ci.id) as total_items,
                COALESCE(SUM(inv.quantity), 0) as total_quantity
            FROM collections c
            LEFT JOIN collection_items ci ON c.id = ci.collection_id
            LEFT JOIN inventory_items inv ON ci.inventory_item_id = inv.id
            GROUP BY c.id
            ORDER BY c.name COLLATE NOCASE ASC
            "#,
        )?;

        let collections = stmt
            .query_map([], |row| {
                Ok(CollectionSummary {
                    id: row.get(0)?,
                    name: row.get(1)?,
                    description: row.get(2)?,
                    created_at: row.get(3)?,
                    updated_at: row.get(4)?,
                    total_items: row.get(5)?,
                    total_quantity: row.get(6)?,
                })
            })?
            .filter_map(Result::ok)
            .collect();

        Ok(collections)
    }

    pub fn rename_collection(
        &self,
        id: &str,
        new_name: &str,
        description: Option<&str>,
    ) -> AppResult<Collection> {
        let trimmed_name = new_name.trim();
        if trimmed_name.is_empty() {
            return Err(AppError::Validation(
                "Collection name cannot be empty".to_string(),
            ));
        }

        let conn = self.conn.lock().unwrap();
        let now = Utc::now().to_rfc3339();

        let updated_rows = conn.execute(
            "UPDATE collections SET name = ?1, description = ?2, updated_at = ?3 WHERE id = ?4",
            params![trimmed_name, description.map(|s| s.trim()), now, id],
        );

        match updated_rows {
            Ok(0) => Err(AppError::NotFound(format!("Collection {id} not found"))),
            Ok(_) => {
                let mut stmt = conn.prepare(
                    "SELECT id, name, description, created_at, updated_at FROM collections WHERE id = ?1",
                )?;
                let col = stmt.query_row([id], |row| {
                    Ok(Collection {
                        id: row.get(0)?,
                        name: row.get(1)?,
                        description: row.get(2)?,
                        created_at: row.get(3)?,
                        updated_at: row.get(4)?,
                    })
                })?;
                Ok(col)
            }
            Err(rusqlite::Error::SqliteFailure(err, _))
                if err.extended_code == 2067 || err.extended_code == 1555 =>
            {
                Err(AppError::Conflict(format!(
                    "A collection with name '{}' already exists",
                    trimmed_name
                )))
            }
            Err(e) => Err(AppError::Database(e)),
        }
    }

    pub fn delete_collection(&self, id: &str) -> AppResult<()> {
        let conn = self.conn.lock().unwrap();
        let rows = conn.execute("DELETE FROM collections WHERE id = ?1", params![id])?;
        if rows == 0 {
            return Err(AppError::NotFound(format!("Collection {id} not found")));
        }
        Ok(())
    }

    pub fn assign_to_collection(
        &self,
        collection_id: &str,
        inventory_item_id: &str,
    ) -> AppResult<()> {
        let conn = self.conn.lock().unwrap();
        let id = Uuid::new_v4().to_string();
        let now = Utc::now().to_rfc3339();

        let result = conn.execute(
            "INSERT INTO collection_items (id, collection_id, inventory_item_id, assigned_at) VALUES (?1, ?2, ?3, ?4)",
            params![id, collection_id, inventory_item_id, now],
        );

        match result {
            Ok(_) => Ok(()),
            Err(rusqlite::Error::SqliteFailure(err, _))
                if err.extended_code == 2067 || err.extended_code == 1555 =>
            {
                // Already assigned, idempotent success
                Ok(())
            }
            Err(e) => Err(AppError::Database(e)),
        }
    }

    pub fn remove_from_collection(
        &self,
        collection_id: &str,
        inventory_item_id: &str,
    ) -> AppResult<()> {
        let conn = self.conn.lock().unwrap();
        conn.execute(
            "DELETE FROM collection_items WHERE collection_id = ?1 AND inventory_item_id = ?2",
            params![collection_id, inventory_item_id],
        )?;
        Ok(())
    }

    // ==========================================
    // Inventory Operations
    // ==========================================

    pub fn add_manual_card(&self, input: AddManualCardInput) -> AppResult<InventoryItemDetail> {
        let card_name = input.card_name.trim();
        let set_code = input.set_code.trim().to_uppercase();
        let collector_number = input.collector_number.trim();
        let set_name = input.set_name.trim();

        if card_name.is_empty() {
            return Err(AppError::Validation(
                "Card name cannot be empty".to_string(),
            ));
        }
        if set_code.is_empty() {
            return Err(AppError::Validation("Set code cannot be empty".to_string()));
        }
        if collector_number.is_empty() {
            return Err(AppError::Validation(
                "Collector number cannot be empty".to_string(),
            ));
        }
        if input.quantity <= 0 {
            return Err(AppError::Validation(
                "Quantity must be greater than zero".to_string(),
            ));
        }

        let mut conn = self.conn.lock().unwrap();
        let tx = conn.transaction()?;

        let now = Utc::now().to_rfc3339();

        // 1. Resolve or create canonical card
        let card_id: String = {
            let existing: Option<String> = tx
                .query_row(
                    "SELECT id FROM cards WHERE LOWER(name) = LOWER(?1)",
                    params![card_name],
                    |row| row.get(0),
                )
                .optional()?;

            if let Some(id) = existing {
                id
            } else {
                let new_id = Uuid::new_v4().to_string();
                tx.execute(
                    "INSERT INTO cards (id, name, created_at, updated_at) VALUES (?1, ?2, ?3, ?4)",
                    params![new_id, card_name, now, now],
                )?;
                new_id
            }
        };

        // 2. Resolve or create printing
        let printing_id: String = {
            let existing: Option<String> = tx
                .query_row(
                    "SELECT id FROM printings WHERE set_code = ?1 AND collector_number = ?2",
                    params![set_code, collector_number],
                    |row| row.get(0),
                )
                .optional()?;

            if let Some(id) = existing {
                id
            } else {
                let new_id = Uuid::new_v4().to_string();
                tx.execute(
                    r#"
                    INSERT INTO printings 
                    (id, card_id, set_code, collector_number, set_name, layout, created_at, updated_at) 
                    VALUES (?1, ?2, ?3, ?4, ?5, 'normal', ?6, ?7)
                    "#,
                    params![new_id, card_id, set_code, collector_number, set_name, now, now],
                )?;
                new_id
            }
        };

        // 3. Insert inventory record
        let inventory_id = Uuid::new_v4().to_string();
        let currency = input
            .currency
            .unwrap_or_else(|| "EUR".to_string())
            .trim()
            .to_uppercase();

        tx.execute(
            r#"
            INSERT INTO inventory_items (
                id, printing_id, quantity, language, finish, condition, 
                purchase_price, currency, location_id, notes, created_at, updated_at
            ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)
            "#,
            params![
                inventory_id,
                printing_id,
                input.quantity,
                input.language.trim().to_lowercase(),
                input.finish.trim().to_lowercase(),
                input.condition.trim().to_uppercase(),
                input.purchase_price,
                currency,
                input.location_id,
                input.notes.as_deref().map(str::trim),
                now,
                now
            ],
        )?;

        // Fetch location name if attached
        let location_name: Option<String> = if let Some(ref loc_id) = input.location_id {
            tx.query_row(
                "SELECT name FROM locations WHERE id = ?1",
                params![loc_id],
                |row| row.get(0),
            )
            .optional()?
        } else {
            None
        };

        tx.commit()?;

        Ok(InventoryItemDetail {
            id: inventory_id,
            printing_id,
            card_id,
            scryfall_id: None,
            card_name: card_name.to_string(),
            printed_name: None,
            set_code,
            collector_number: collector_number.to_string(),
            set_name: set_name.to_string(),
            rarity: None,
            mana_cost: None,
            image_url: None,
            image_small: None,
            image_art_crop: None,
            local_image_path: None,
            image_status: Some("manual".to_string()),
            card_faces: None,
            quantity: input.quantity,
            language: input.language.trim().to_lowercase(),
            finish: input.finish.trim().to_lowercase(),
            condition: input.condition.trim().to_uppercase(),
            acquisition_date: None,
            purchase_price: input.purchase_price,
            currency,
            location_id: input.location_id,
            location_name,
            notes: input.notes,
            collection_ids: vec![],
            type_line: None,
            price_eur: None,
            price_usd: None,
            cmc: None,
            power: None,
            toughness: None,
            loyalty: None,
            colors: vec![],
            color_identity: vec![],
            oracle_text: None,
            artist: None,
            edhrec_rank: None,
            created_at: now.clone(),
            updated_at: now,
        })
    }

    pub fn add_card_from_scryfall(
        &self,
        input: AddScryfallCardInput,
    ) -> AppResult<InventoryItemDetail> {
        self.add_scryfall_card_transaction(input, None)?
            .ok_or_else(|| AppError::Internal("Missing inserted inventory item".into()))
    }

    pub fn change_inventory_printing(
        &self,
        id: &str,
        expected_printing_id: &str,
        input: AddScryfallCardInput,
    ) -> AppResult<()> {
        let mut conn = self.conn.lock().unwrap();
        let tx = conn.transaction()?;
        Self::add_scryfall_card_in_transaction(&tx, input, Some((id, expected_printing_id)))?;
        tx.commit()?;
        Ok(())
    }

    pub fn import_scryfall_cards(
        &self,
        receipt: &str,
        cards: Vec<AddScryfallCardInput>,
    ) -> AppResult<usize> {
        let receipt = Uuid::parse_str(receipt)
            .map_err(|_| AppError::Validation("ID importazione non valido".into()))?
            .to_string();
        if cards.is_empty() || cards.len() > 20_000 {
            return Err(AppError::Validation(
                "L'importazione deve contenere da 1 a 20.000 righe".into(),
            ));
        }
        let mut conn = self.conn.lock().unwrap();
        let tx = conn.transaction()?;
        let inserted = tx.execute(
            "INSERT INTO csv_imports(id, row_count) VALUES (?1, ?2) ON CONFLICT(id) DO NOTHING",
            params![receipt, cards.len()],
        )?;
        if inserted == 0 {
            let count = tx.query_row(
                "SELECT row_count FROM csv_imports WHERE id = ?1",
                [receipt],
                |row| row.get(0),
            )?;
            return Ok(count);
        }
        let count = cards.len();
        for card in cards {
            Self::add_scryfall_card_in_transaction(&tx, card, None)?;
        }
        tx.commit()?;
        Ok(count)
    }

    pub(crate) fn add_turbo_capture(
        &self,
        capture_id: &str,
        input: AddScryfallCardInput,
    ) -> AppResult<()> {
        self.add_scryfall_card_transaction(input, Some(capture_id))?;
        Ok(())
    }

    pub(crate) fn turbo_receipt_exists(&self, id: &str) -> AppResult<bool> {
        let conn = self.conn.lock().unwrap();
        let has_table = conn.query_row(
            "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'webcam_turbo_receipts')",
            [], |row| row.get::<_, bool>(0),
        )?;
        if !has_table {
            return Ok(false);
        }
        Ok(conn.query_row(
            "SELECT EXISTS(SELECT 1 FROM webcam_turbo_receipts WHERE capture_id = ?1)",
            [id],
            |row| row.get(0),
        )?)
    }

    fn add_scryfall_card_transaction(
        &self,
        input: AddScryfallCardInput,
        capture_id: Option<&str>,
    ) -> AppResult<Option<InventoryItemDetail>> {
        let mut conn = self.conn.lock().unwrap();
        if capture_id.is_some() && !conn.query_row(
            "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'webcam_turbo_receipts')",
            [], |row| row.get::<_, bool>(0),
        )? {
            if self.path != Path::new(":memory:") {
                let backup = self.path.with_file_name(format!("collection.before-webcam-turbo-{}.db", Uuid::new_v4()));
                conn.execute("VACUUM INTO ?1", [backup.to_string_lossy().as_ref()])?;
            }
            conn.execute_batch(
                "CREATE TABLE IF NOT EXISTS webcam_turbo_receipts (
                    capture_id TEXT PRIMARY KEY, saved_at TEXT NOT NULL
                )",
            )?;
        }
        let tx = conn.transaction()?;
        if let Some(id) = capture_id {
            if tx.execute(
                "INSERT INTO webcam_turbo_receipts(capture_id, saved_at) VALUES (?1, ?2)
                 ON CONFLICT(capture_id) DO NOTHING",
                params![id, Utc::now().to_rfc3339()],
            )? == 0
            {
                return Ok(None);
            }
        }
        let item = Self::add_scryfall_card_in_transaction(&tx, input, None)?;
        tx.commit()?;
        Ok(item)
    }

    fn add_scryfall_card_in_transaction(
        tx: &rusqlite::Transaction<'_>,
        input: AddScryfallCardInput,
        replace: Option<(&str, &str)>,
    ) -> AppResult<Option<InventoryItemDetail>> {
        let card_name = input.card_name.trim();
        let set_code = input.set_code.trim().to_uppercase();
        let collector_number = input.collector_number.trim();
        let set_name = input.set_name.trim();
        if card_name.is_empty()
            || set_code.is_empty()
            || collector_number.is_empty()
            || input.quantity <= 0
        {
            return Err(AppError::Validation(
                "Card name, set code, collector number and positive quantity are required".into(),
            ));
        }
        let now = Utc::now().to_rfc3339();

        // 1. Resolve or create canonical card
        let card_id: String = {
            let existing: Option<String> = tx
                .query_row(
                    "SELECT id FROM cards WHERE LOWER(name) = LOWER(?1)",
                    params![card_name],
                    |row| row.get(0),
                )
                .optional()?;

            if let Some(id) = existing {
                if let Some(ref oracle) = input.oracle_id {
                    tx.execute(
                        "UPDATE cards SET oracle_id = COALESCE(oracle_id, ?1), updated_at = ?2 WHERE id = ?3",
                        params![oracle, now, id],
                    )?;
                }
                id
            } else {
                let new_id = Uuid::new_v4().to_string();
                tx.execute(
                    "INSERT INTO cards (id, oracle_id, name, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?5)",
                    params![new_id, input.oracle_id, card_name, now, now],
                )?;
                new_id
            }
        };

        // 2. Resolve or create printing
        let lang = input.language.trim().to_lowercase();
        let finish = input.finish.trim().to_lowercase();
        let condition = input.condition.trim().to_uppercase();
        let card_faces_str = input.card_faces.as_ref().map(|v| match v {
            serde_json::Value::String(s) => s.clone(),
            other => other.to_string(),
        });

        #[allow(clippy::type_complexity)]
        let (
            cache_cmc,
            cache_power,
            cache_toughness,
            cache_loyalty,
            cache_colors,
            cache_identity,
            cache_oracle,
            cache_artist,
            cache_eur,
            cache_usd,
            cache_edhrec,
        ): (
            Option<f64>,
            Option<String>,
            Option<String>,
            Option<String>,
            Option<String>,
            Option<String>,
            Option<String>,
            Option<String>,
            Option<i64>,
            Option<i64>,
            Option<i64>,
        ) = tx
            .query_row(
                r#"
            SELECT json_extract(raw_json, '$.cmc'),
                   json_extract(raw_json, '$.power'),
                   json_extract(raw_json, '$.toughness'),
                   json_extract(raw_json, '$.loyalty'),
                   colors,
                   json_extract(raw_json, '$.color_identity'),
                   json_extract(raw_json, '$.oracle_text'),
                   json_extract(raw_json, '$.artist'),
                   price_eur,
                   CAST(ROUND(json_extract(raw_json, '$.prices.usd') * 100) AS INTEGER),
                   json_extract(raw_json, '$.edhrec_rank')
            FROM scryfall_cache WHERE scryfall_id = ?1
            "#,
                params![input.scryfall_id],
                |row| {
                    Ok((
                        row.get(0)?,
                        row.get(1)?,
                        row.get(2)?,
                        row.get(3)?,
                        row.get(4)?,
                        row.get(5)?,
                        row.get(6)?,
                        row.get(7)?,
                        row.get(8)?,
                        row.get(9)?,
                        row.get(10)?,
                    ))
                },
            )
            .unwrap_or((
                None, None, None, None, None, None, None, None, None, None, None,
            ));

        let printing_id: String = {
            let existing: Option<String> = tx
                .query_row(
                    "SELECT id FROM printings WHERE scryfall_id = ?1 OR (set_code = ?2 AND collector_number = ?3 AND lang = ?4)",
                    params![input.scryfall_id, set_code, collector_number, lang],
                    |row| row.get(0),
                )
                .optional()?;

            if let Some(id) = existing {
                tx.execute(
                    r#"
                    UPDATE printings 
                    SET scryfall_id = ?1,
                        set_name = ?2,
                        rarity = COALESCE(?3, rarity),
                        mana_cost = COALESCE(?4, mana_cost),
                        type_line = COALESCE(?5, type_line),
                        image_url = COALESCE(?6, image_url),
                        image_small = COALESCE(?7, image_small),
                        image_art_crop = COALESCE(?8, image_art_crop),
                        card_faces = COALESCE(?9, card_faces),
                        printed_name = COALESCE(?10, printed_name),
                        cmc = COALESCE(?11, cmc),
                        power = COALESCE(?12, power),
                        toughness = COALESCE(?13, toughness),
                        loyalty = COALESCE(?14, loyalty),
                        colors = COALESCE(?15, colors),
                        color_identity = COALESCE(?16, color_identity),
                        oracle_text = COALESCE(?17, oracle_text),
                        artist = COALESCE(?18, artist),
                        price_eur = COALESCE(?19, price_eur),
                        price_usd = COALESCE(?20, price_usd),
                        edhrec_rank = COALESCE(?21, edhrec_rank),
                        image_status = 'available',
                        updated_at = ?22
                    WHERE id = ?23
                    "#,
                    params![
                        input.scryfall_id,
                        set_name,
                        input.rarity,
                        input.mana_cost,
                        input.type_line,
                        input.image_url,
                        input.image_small,
                        input.image_art_crop,
                        card_faces_str,
                        input.printed_name,
                        cache_cmc,
                        cache_power,
                        cache_toughness,
                        cache_loyalty,
                        cache_colors,
                        cache_identity,
                        cache_oracle,
                        cache_artist,
                        cache_eur,
                        cache_usd,
                        cache_edhrec,
                        now,
                        id
                    ],
                )?;
                id
            } else {
                let new_id = Uuid::new_v4().to_string();
                let layout = input.layout.unwrap_or_else(|| "normal".to_string());
                tx.execute(
                    r#"
                    INSERT INTO printings 
                    (id, card_id, scryfall_id, set_code, collector_number, set_name, release_date, layout, rarity, mana_cost, type_line, image_url, image_small, image_art_crop, card_faces, lang, printed_name, cmc, power, toughness, loyalty, colors, color_identity, oracle_text, artist, price_eur, price_usd, edhrec_rank, image_status, created_at, updated_at) 
                    VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19, ?20, ?21, ?22, ?23, ?24, ?25, ?26, ?27, ?28, 'available', ?29, ?30)
                    "#,
                    params![
                        new_id,
                        card_id,
                        input.scryfall_id,
                        set_code,
                        collector_number,
                        set_name,
                        input.release_date,
                        layout,
                        input.rarity,
                        input.mana_cost,
                        input.type_line,
                        input.image_url,
                        input.image_small,
                        input.image_art_crop,
                        card_faces_str,
                        lang,
                        input.printed_name,
                        cache_cmc,
                        cache_power,
                        cache_toughness,
                        cache_loyalty,
                        cache_colors,
                        cache_identity,
                        cache_oracle,
                        cache_artist,
                        cache_eur,
                        cache_usd,
                        cache_edhrec,
                        now,
                        now
                    ],
                )?;
                new_id
            }
        };

        // Keep the inventory ID so collection membership and box allocations stay attached.
        if let Some((id, expected_printing_id)) = replace {
            let updated = tx.execute(
                "UPDATE inventory_items
                 SET printing_id = ?1, language = ?2, printed_name = ?3, updated_at = ?4
                 WHERE id = ?5 AND printing_id = ?6 AND quantity = ?7 AND finish = ?8",
                params![
                    printing_id,
                    lang,
                    input.printed_name,
                    now,
                    id,
                    expected_printing_id,
                    input.quantity,
                    finish
                ],
            )?;
            if updated == 0 {
                return Err(AppError::Conflict(
                    "La voce di inventario è cambiata. Aggiorna la scheda e riprova.".into(),
                ));
            }
            return Ok(None);
        }

        // 3. Resolve existing compatible inventory record or create new
        let currency = input
            .currency
            .unwrap_or_else(|| "EUR".to_string())
            .trim()
            .to_uppercase();

        let existing_inv: Option<(String, i64)> = if let Some(ref loc_id) = input.location_id {
            tx.query_row(
                r#"
                SELECT id, quantity FROM inventory_items 
                WHERE printing_id = ?1 AND language = ?2 AND finish = ?3 AND condition = ?4 AND location_id = ?5
                "#,
                params![printing_id, lang, finish, condition, loc_id],
                |row| Ok((row.get(0)?, row.get(1)?)),
            ).optional()?
        } else {
            tx.query_row(
                r#"
                SELECT id, quantity FROM inventory_items 
                WHERE printing_id = ?1 AND language = ?2 AND finish = ?3 AND condition = ?4 AND location_id IS NULL
                "#,
                params![printing_id, lang, finish, condition],
                |row| Ok((row.get(0)?, row.get(1)?)),
            ).optional()?
        };

        let inventory_id = if let Some((existing_id, existing_qty)) = existing_inv {
            let new_qty = existing_qty + input.quantity;
            tx.execute(
                "UPDATE inventory_items SET quantity = ?1, updated_at = ?2 WHERE id = ?3",
                params![new_qty, now, existing_id],
            )?;
            existing_id
        } else {
            let new_inv_id = Uuid::new_v4().to_string();
            tx.execute(
                r#"
                INSERT INTO inventory_items (
                    id, printing_id, quantity, language, finish, condition, 
                    purchase_price, currency, location_id, notes, printed_name, created_at, updated_at
                ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)
                "#,
                params![
                    new_inv_id,
                    printing_id,
                    input.quantity,
                    lang,
                    finish,
                    condition,
                    input.purchase_price,
                    currency,
                    input.location_id,
                    input.notes.as_deref().map(str::trim),
                    input.printed_name,
                    now,
                    now
                ],
            )?;
            new_inv_id
        };

        // 4. Assign to collections
        for col_id in &input.collection_ids {
            let link_id = Uuid::new_v4().to_string();
            tx.execute(
                "INSERT OR IGNORE INTO collection_items (id, inventory_item_id, collection_id, assigned_at) VALUES (?1, ?2, ?3, ?4)",
                params![link_id, inventory_id, col_id, now],
            )?;
        }

        if let Some(ref location_id) = input.location_id {
            move_copies_tx(
                tx,
                &MoveCopiesInput {
                    inventory_item_id: inventory_id.clone(),
                    from_box_id: None,
                    to_box_id: Some(location_id.clone()),
                    quantity: input.quantity,
                },
            )?;
        }

        let stored_location: Option<String> = tx.query_row(
            "SELECT location_id FROM inventory_items WHERE id = ?1",
            [&inventory_id],
            |row| row.get(0),
        )?;
        let location_name: Option<String> = if let Some(ref loc_id) = stored_location {
            tx.query_row(
                "SELECT name FROM locations WHERE id = ?1",
                params![loc_id],
                |row| row.get(0),
            )
            .optional()?
        } else {
            None
        };

        let final_quantity: i64 = tx.query_row(
            "SELECT quantity FROM inventory_items WHERE id = ?1",
            params![inventory_id],
            |row| row.get(0),
        )?;

        Ok(Some(InventoryItemDetail {
            id: inventory_id,
            printing_id,
            card_id,
            scryfall_id: Some(input.scryfall_id),
            card_name: card_name.to_string(),
            printed_name: input.printed_name,
            set_code,
            collector_number: collector_number.to_string(),
            set_name: set_name.to_string(),
            rarity: input.rarity,
            mana_cost: input.mana_cost,
            type_line: input.type_line,
            image_url: input.image_url,
            image_small: input.image_small,
            image_art_crop: input.image_art_crop,
            local_image_path: None,
            image_status: Some("available".to_string()),
            card_faces: card_faces_str,
            quantity: final_quantity,
            language: lang,
            finish,
            condition,
            acquisition_date: None,
            purchase_price: input.purchase_price,
            price_eur: cache_eur,
            price_usd: cache_usd,
            currency,
            location_id: stored_location,
            location_name,
            notes: input.notes,
            collection_ids: input.collection_ids,
            cmc: cache_cmc,
            power: cache_power,
            toughness: cache_toughness,
            loyalty: cache_loyalty,
            colors: cache_colors
                .as_deref()
                .and_then(|s| serde_json::from_str(s).ok())
                .unwrap_or_default(),
            color_identity: cache_identity
                .as_deref()
                .and_then(|s| serde_json::from_str(s).ok())
                .unwrap_or_default(),
            oracle_text: cache_oracle,
            artist: cache_artist,
            edhrec_rank: cache_edhrec,
            created_at: now.clone(),
            updated_at: now,
        }))
    }

    pub fn get_inventory_items(
        &self,
        search: Option<&str>,
        collection_id: Option<&str>,
    ) -> AppResult<Vec<InventoryItemDetail>> {
        self.search_inventory_advanced(&InventoryFilterInput {
            search: search.map(ToString::to_string),
            collection_id: collection_id.map(ToString::to_string),
            ..Default::default()
        })
    }

    pub fn search_inventory_advanced(
        &self,
        filter: &InventoryFilterInput,
    ) -> AppResult<Vec<InventoryItemDetail>> {
        let conn = self.conn.lock().unwrap();

        let mut query = format!(
            r#"
            SELECT 
                inv.id, inv.printing_id, p.card_id, 
                COALESCE(p.scryfall_id, sc.scryfall_id) as scryfall_id, 
                c.name as card_name,
                COALESCE(inv.printed_name, p.printed_name, sc.printed_name) as printed_name,
                p.set_code, p.collector_number, p.set_name, 
                COALESCE(p.rarity, sc.rarity) as rarity, 
                COALESCE(p.mana_cost, sc.mana_cost) as mana_cost, 
                COALESCE(p.image_url, sc.image_normal, sc.image_small) as image_url,
                COALESCE(p.image_small, sc.image_small, sc.image_normal) as image_small,
                COALESCE(p.image_art_crop, sc.image_art_crop) as image_art_crop,
                p.card_faces,
                p.image_status,
                inv.quantity, inv.language, inv.finish, inv.condition,
                inv.acquisition_date, inv.purchase_price, inv.currency,
                inv.location_id, loc.name as location_name, inv.notes,
                inv.created_at, inv.updated_at,
                (SELECT GROUP_CONCAT(ci.collection_id) FROM collection_items ci WHERE ci.inventory_item_id = inv.id) as collection_ids,
                COALESCE(p.type_line, sc.type_line) as type_line,
                {INVENTORY_EUR} as market_eur,
                {INVENTORY_USD} as market_usd,
                COALESCE(p.cmc, json_extract(sc.raw_json, '$.cmc')) as cmc,
                COALESCE(p.power, json_extract(sc.raw_json, '$.power')) as power,
                COALESCE(p.toughness, json_extract(sc.raw_json, '$.toughness')) as toughness,
                COALESCE(p.loyalty, json_extract(sc.raw_json, '$.loyalty')) as loyalty,
                COALESCE(p.colors, sc.colors, '[]') as colors,
                COALESCE(p.color_identity, json_extract(sc.raw_json, '$.color_identity'), '[]') as color_identity,
                COALESCE(p.oracle_text, json_extract(sc.raw_json, '$.oracle_text')) as oracle_text,
                COALESCE(p.artist, json_extract(sc.raw_json, '$.artist')) as artist,
                COALESCE(p.edhrec_rank, json_extract(sc.raw_json, '$.edhrec_rank')) as edhrec_rank
            FROM inventory_items inv
            JOIN printings p ON inv.printing_id = p.id
            JOIN cards c ON p.card_id = c.id
            LEFT JOIN locations loc ON inv.location_id = loc.id
            LEFT JOIN scryfall_cache sc ON sc.scryfall_id = COALESCE(p.scryfall_id, (
                SELECT cached.scryfall_id FROM scryfall_cache cached
                WHERE LOWER(p.set_code) = LOWER(cached.set_code)
                  AND LOWER(p.collector_number) = LOWER(cached.collector_number)
                  AND COALESCE(p.lang, 'en') = cached.lang LIMIT 1
            ))
            LEFT JOIN scryfall_cache market ON market.scryfall_id = (
                SELECT cached.scryfall_id FROM scryfall_cache cached
                WHERE cached.set_code = LOWER(p.set_code)
                  AND cached.collector_number = p.collector_number COLLATE NOCASE
                  AND cached.lang = 'en' AND cached.name = c.name COLLATE NOCASE
                ORDER BY cached.cached_at DESC LIMIT 1
            )
            WHERE 1=1
            "#,
        );

        let mut param_values: Vec<Box<dyn rusqlite::ToSql>> = Vec::new();

        if let Some(col_id) = &filter.collection_id {
            if !col_id.trim().is_empty() && col_id.trim() != "all" {
                query.push_str(" AND inv.id IN (SELECT inventory_item_id FROM collection_items WHERE collection_id = ?)");
                param_values.push(Box::new(col_id.trim().to_string()));
            }
        }

        let mut text_terms: Vec<String> = Vec::new();
        let mut types_to_match = filter.types.clone().unwrap_or_default();
        let mut colors_to_match = filter.colors.clone().unwrap_or_default();
        let mut color_mode = filter
            .color_mode
            .clone()
            .unwrap_or_else(|| "contains".to_string());
        let mut identity_to_match = filter.identity.clone().unwrap_or_default();
        let mut identity_mode = filter
            .identity_mode
            .clone()
            .unwrap_or_else(|| "commander".to_string());
        let mut rarities_to_match = filter.rarities.clone().unwrap_or_default();
        let mut set_code_filter = filter.set_code.clone();
        let mut cmc_op = filter.cmc_op.clone();
        let mut cmc_val = filter.cmc_value;
        let mut pow_op = filter.power_op.clone();
        let mut pow_val = filter.power_value.clone();
        let mut tou_op = filter.toughness_op.clone();
        let mut tou_val = filter.toughness_value.clone();
        let mut loy_op = filter.loyalty_op.clone();
        let mut loy_val = filter.loyalty_value.clone();
        let mut oracle_filter = filter.oracle_text.clone();
        let mut artist_filter = filter.artist.clone();
        let mut finish_filter = filter.finish.clone();
        let mut lang_filter = filter.language.clone();
        let cond_filter = filter.condition.clone();
        let loc_filter = filter.location_id.clone();
        let mut qty_op = filter.quantity_op.clone();
        let mut qty_val = filter.quantity_value;
        let mut p_min = filter.price_min;
        let mut p_max = filter.price_max;
        let mut currency_filter = filter.currency.clone().unwrap_or_else(|| "EUR".to_string());

        let raw_input = match (&filter.raw_query, &filter.search) {
            (Some(rq), Some(s)) if !rq.trim().is_empty() => format!("{rq} {s}"),
            (Some(rq), None) if !rq.trim().is_empty() => rq.clone(),
            (_, Some(s)) => s.clone(),
            _ => String::new(),
        };

        if !raw_input.trim().is_empty() {
            let tokens = tokenize_scryfall_query(&raw_input);
            for token in tokens {
                let lower = token.to_lowercase();
                if let Some(val) = lower
                    .strip_prefix("t:")
                    .or_else(|| lower.strip_prefix("type:"))
                {
                    let clean = val.trim_matches('"').trim();
                    if !clean.is_empty() && !types_to_match.contains(&clean.to_string()) {
                        types_to_match.push(clean.to_string());
                    }
                } else if let Some(val) = lower
                    .strip_prefix("c:")
                    .or_else(|| lower.strip_prefix("color:"))
                {
                    let clean = val.trim_matches('"').trim();
                    parse_color_token_into(
                        clean,
                        "contains",
                        &mut colors_to_match,
                        &mut color_mode,
                    );
                } else if let Some(val) = lower.strip_prefix("c=") {
                    let clean = val.trim_matches('"').trim();
                    parse_color_token_into(clean, "exact", &mut colors_to_match, &mut color_mode);
                } else if let Some(val) = lower.strip_prefix("c>=") {
                    let clean = val.trim_matches('"').trim();
                    parse_color_token_into(
                        clean,
                        "contains",
                        &mut colors_to_match,
                        &mut color_mode,
                    );
                } else if let Some(val) = lower
                    .strip_prefix("id:")
                    .or_else(|| lower.strip_prefix("identity:"))
                {
                    let clean = val.trim_matches('"').trim();
                    parse_color_token_into(
                        clean,
                        "commander",
                        &mut identity_to_match,
                        &mut identity_mode,
                    );
                } else if let Some(val) = lower.strip_prefix("id<=") {
                    let clean = val.trim_matches('"').trim();
                    parse_color_token_into(
                        clean,
                        "commander",
                        &mut identity_to_match,
                        &mut identity_mode,
                    );
                } else if let Some(val) = lower.strip_prefix("id=") {
                    let clean = val.trim_matches('"').trim();
                    parse_color_token_into(
                        clean,
                        "exact",
                        &mut identity_to_match,
                        &mut identity_mode,
                    );
                } else if let Some(val) = lower
                    .strip_prefix("r:")
                    .or_else(|| lower.strip_prefix("rarity:"))
                {
                    let clean = val.trim_matches('"').trim();
                    if !clean.is_empty() && !rarities_to_match.contains(&clean.to_string()) {
                        rarities_to_match.push(clean.to_string());
                    }
                } else if let Some(val) = lower
                    .strip_prefix("s:")
                    .or_else(|| lower.strip_prefix("set:"))
                {
                    let clean = val.trim_matches('"').trim().to_uppercase();
                    if !clean.is_empty() {
                        set_code_filter = Some(clean);
                    }
                } else if let Some((op, num_str)) = parse_op_num(&lower, &["mv", "cmc"]) {
                    if let Ok(n) = num_str.parse::<f64>() {
                        cmc_op = Some(op);
                        cmc_val = Some(n);
                    }
                } else if let Some((op, num_str)) = parse_op_num(&lower, &["pow", "power"]) {
                    pow_op = Some(op);
                    pow_val = Some(num_str);
                } else if let Some((op, num_str)) = parse_op_num(&lower, &["tou", "toughness"]) {
                    tou_op = Some(op);
                    tou_val = Some(num_str);
                } else if let Some((op, num_str)) = parse_op_num(&lower, &["loy", "loyalty"]) {
                    loy_op = Some(op);
                    loy_val = Some(num_str);
                } else if let Some((op, num_str)) = parse_op_num(&lower, &["qty", "q"]) {
                    if let Ok(n) = num_str.parse::<i64>() {
                        qty_op = Some(op);
                        qty_val = Some(n);
                    }
                } else if let Some(val) = lower
                    .strip_prefix("o:")
                    .or_else(|| lower.strip_prefix("oracle:"))
                {
                    let clean = val.trim_matches('"').trim();
                    if !clean.is_empty() {
                        oracle_filter = Some(clean.to_string());
                    }
                } else if let Some(val) = lower
                    .strip_prefix("a:")
                    .or_else(|| lower.strip_prefix("artist:"))
                {
                    let clean = val.trim_matches('"').trim();
                    if !clean.is_empty() {
                        artist_filter = Some(clean.to_string());
                    }
                } else if let Some(val) = lower.strip_prefix("lang:") {
                    let clean = val.trim_matches('"').trim();
                    if !clean.is_empty() {
                        lang_filter = Some(clean.to_string());
                    }
                } else if lower == "is:foil" {
                    finish_filter = Some("foil".to_string());
                } else if lower == "is:nonfoil" {
                    finish_filter = Some("nonfoil".to_string());
                } else if let Some((op, num_str)) = parse_op_num(&lower, &["eur", "price"]) {
                    if let Ok(price_f) = num_str.parse::<f64>() {
                        let cents = (price_f * 100.0).round() as i64;
                        currency_filter = "EUR".to_string();
                        if op == ">=" || op == ">" {
                            p_min = Some(cents);
                        } else if op == "<=" || op == "<" || op == "=" {
                            p_max = Some(cents);
                        }
                    }
                } else if let Some((op, num_str)) = parse_op_num(&lower, &["usd"]) {
                    if let Ok(price_f) = num_str.parse::<f64>() {
                        let cents = (price_f * 100.0).round() as i64;
                        currency_filter = "USD".to_string();
                        if op == ">=" || op == ">" {
                            p_min = Some(cents);
                        } else if op == "<=" || op == "<" || op == "=" {
                            p_max = Some(cents);
                        }
                    }
                } else {
                    let clean = token.trim_matches('"').trim();
                    if !clean.is_empty() {
                        text_terms.push(clean.to_string());
                    }
                }
            }
        }

        // Apply text terms across name, printed_name, set_code, collector_number
        for term in text_terms {
            query.push_str(" AND (LOWER(c.name) LIKE ? OR LOWER(COALESCE(inv.printed_name, p.printed_name, '')) LIKE ? OR LOWER(p.set_code) = ? OR LOWER(p.collector_number) = ?)");
            let pat = format!("%{}%", term.to_lowercase());
            let exact = term.to_lowercase();
            param_values.push(Box::new(pat.clone()));
            param_values.push(Box::new(pat));
            param_values.push(Box::new(exact.clone()));
            param_values.push(Box::new(exact));
        }

        // Apply type line filters
        for t in types_to_match {
            query.push_str(" AND LOWER(COALESCE(p.type_line, sc.type_line, '')) LIKE ?");
            param_values.push(Box::new(format!("%{}%", t.trim().to_lowercase())));
        }

        // Apply colors filter
        if color_mode == "colorless" {
            query.push_str(" AND (COALESCE(p.colors, sc.colors, '[]') = '[]' OR COALESCE(p.colors, sc.colors, '[]') LIKE ?)");
            param_values.push(Box::new("%\"C\"%".to_string()));
        } else if !colors_to_match.is_empty() {
            match color_mode.as_str() {
                "exact" => {
                    for color in &["W", "U", "B", "R", "G"] {
                        if colors_to_match
                            .iter()
                            .any(|c| c.eq_ignore_ascii_case(color))
                        {
                            query.push_str(" AND COALESCE(p.colors, sc.colors, '[]') LIKE ?");
                            param_values.push(Box::new(format!("%\"{}\"%", color)));
                        } else {
                            query.push_str(" AND COALESCE(p.colors, sc.colors, '[]') NOT LIKE ?");
                            param_values.push(Box::new(format!("%\"{}\"%", color)));
                        }
                    }
                }
                "at_least_one" => {
                    let or_clauses =
                        vec!["COALESCE(p.colors, sc.colors, '[]') LIKE ?"; colors_to_match.len()]
                            .join(" OR ");
                    query.push_str(&format!(" AND ({})", or_clauses));
                    for c in &colors_to_match {
                        param_values.push(Box::new(format!("%\"{}\"%", c.to_uppercase())));
                    }
                }
                "exclude" => {
                    for color in &colors_to_match {
                        query.push_str(" AND COALESCE(p.colors, sc.colors, '[]') NOT LIKE ?");
                        param_values.push(Box::new(format!("%\"{}\"%", color.to_uppercase())));
                    }
                }
                _ => {
                    // "contains"
                    for color in &colors_to_match {
                        query.push_str(" AND COALESCE(p.colors, sc.colors, '[]') LIKE ?");
                        param_values.push(Box::new(format!("%\"{}\"%", color.to_uppercase())));
                    }
                }
            }
        }

        // Apply color identity filter
        if identity_mode == "colorless" {
            query.push_str(" AND (COALESCE(p.color_identity, json_extract(sc.raw_json, '$.color_identity'), '[]') = '[]' OR COALESCE(p.color_identity, json_extract(sc.raw_json, '$.color_identity'), '[]') LIKE ?)");
            param_values.push(Box::new("%\"C\"%".to_string()));
        } else if !identity_to_match.is_empty() {
            match identity_mode.as_str() {
                "exact" => {
                    for color in &["W", "U", "B", "R", "G"] {
                        if identity_to_match
                            .iter()
                            .any(|c| c.eq_ignore_ascii_case(color))
                        {
                            query.push_str(" AND COALESCE(p.color_identity, json_extract(sc.raw_json, '$.color_identity'), '[]') LIKE ?");
                            param_values.push(Box::new(format!("%\"{}\"%", color)));
                        } else {
                            query.push_str(" AND COALESCE(p.color_identity, json_extract(sc.raw_json, '$.color_identity'), '[]') NOT LIKE ?");
                            param_values.push(Box::new(format!("%\"{}\"%", color)));
                        }
                    }
                }
                "at_least_one" => {
                    let or_clauses = vec!["COALESCE(p.color_identity, json_extract(sc.raw_json, '$.color_identity'), '[]') LIKE ?"; identity_to_match.len()].join(" OR ");
                    query.push_str(&format!(" AND ({})", or_clauses));
                    for c in &identity_to_match {
                        param_values.push(Box::new(format!("%\"{}\"%", c.to_uppercase())));
                    }
                }
                _ => {
                    // "commander" subset: card cannot contain any color not in commander's identity
                    for color in &["W", "U", "B", "R", "G"] {
                        if !identity_to_match
                            .iter()
                            .any(|c| c.eq_ignore_ascii_case(color))
                        {
                            query.push_str(" AND COALESCE(p.color_identity, json_extract(sc.raw_json, '$.color_identity'), '[]') NOT LIKE ?");
                            param_values.push(Box::new(format!("%\"{}\"%", color)));
                        }
                    }
                }
            }
        }

        // Apply rarity filter
        if !rarities_to_match.is_empty() {
            let placeholders = vec!["?"; rarities_to_match.len()].join(",");
            query.push_str(&format!(
                " AND LOWER(COALESCE(p.rarity, sc.rarity, '')) IN ({placeholders})"
            ));
            for r in rarities_to_match {
                param_values.push(Box::new(r.trim().to_lowercase()));
            }
        }

        // Apply set code filter
        if let Some(s) = set_code_filter {
            if !s.trim().is_empty() {
                query.push_str(" AND LOWER(p.set_code) = ?");
                param_values.push(Box::new(s.trim().to_lowercase()));
            }
        }

        // Apply CMC filter
        if let (Some(op), Some(val)) = (cmc_op, cmc_val) {
            let valid_op = match op.as_str() {
                ">=" | "<=" | ">" | "<" | "=" | "!=" => op.as_str(),
                _ => "=",
            };
            query.push_str(&format!(
                " AND COALESCE(p.cmc, json_extract(sc.raw_json, '$.cmc')) {valid_op} ?"
            ));
            param_values.push(Box::new(val));
        }

        // Apply Power filter
        if let (Some(op), Some(val)) = (pow_op, pow_val) {
            let valid_op = match op.as_str() {
                ">=" | "<=" | ">" | "<" | "=" | "!=" => op.as_str(),
                _ => "=",
            };
            if let Ok(n) = val.parse::<f64>() {
                query.push_str(&format!(" AND CAST(COALESCE(p.power, json_extract(sc.raw_json, '$.power')) AS REAL) {valid_op} ?"));
                param_values.push(Box::new(n));
            }
        }

        // Apply Toughness filter
        if let (Some(op), Some(val)) = (tou_op, tou_val) {
            let valid_op = match op.as_str() {
                ">=" | "<=" | ">" | "<" | "=" | "!=" => op.as_str(),
                _ => "=",
            };
            if let Ok(n) = val.parse::<f64>() {
                query.push_str(&format!(" AND CAST(COALESCE(p.toughness, json_extract(sc.raw_json, '$.toughness')) AS REAL) {valid_op} ?"));
                param_values.push(Box::new(n));
            }
        }

        // Apply Loyalty filter
        if let (Some(op), Some(val)) = (loy_op, loy_val) {
            let valid_op = match op.as_str() {
                ">=" | "<=" | ">" | "<" | "=" | "!=" => op.as_str(),
                _ => "=",
            };
            if let Ok(n) = val.parse::<f64>() {
                query.push_str(&format!(" AND CAST(COALESCE(p.loyalty, json_extract(sc.raw_json, '$.loyalty')) AS REAL) {valid_op} ?"));
                param_values.push(Box::new(n));
            }
        }

        // Apply Price filter
        if currency_filter.eq_ignore_ascii_case("USD") {
            if let Some(min) = p_min {
                query.push_str(" AND COALESCE(p.price_usd, CAST(ROUND(json_extract(sc.raw_json, '$.prices.usd') * 100) AS INTEGER)) >= ?");
                param_values.push(Box::new(min));
            }
            if let Some(max) = p_max {
                query.push_str(" AND COALESCE(p.price_usd, CAST(ROUND(json_extract(sc.raw_json, '$.prices.usd') * 100) AS INTEGER)) <= ?");
                param_values.push(Box::new(max));
            }
        } else {
            if let Some(min) = p_min {
                query.push_str(&format!(" AND ({INVENTORY_EUR}) >= ?"));
                param_values.push(Box::new(min));
            }
            if let Some(max) = p_max {
                query.push_str(&format!(" AND ({INVENTORY_EUR}) <= ?"));
                param_values.push(Box::new(max));
            }
        }

        // Apply Language filter
        if let Some(l) = lang_filter {
            if !l.trim().is_empty() && l.trim() != "any" {
                query.push_str(" AND LOWER(inv.language) = ?");
                param_values.push(Box::new(l.trim().to_lowercase()));
            }
        }

        // Apply Finish filter
        if let Some(f) = finish_filter {
            if !f.trim().is_empty() && f.trim() != "all" {
                query.push_str(" AND LOWER(inv.finish) = ?");
                param_values.push(Box::new(f.trim().to_lowercase()));
            }
        }

        // Apply Condition filter
        if let Some(c) = cond_filter {
            if !c.trim().is_empty() && c.trim() != "all" {
                query.push_str(" AND LOWER(inv.condition) = ?");
                param_values.push(Box::new(c.trim().to_lowercase()));
            }
        }

        // Apply Location / Storage filter
        if let Some(loc) = loc_filter {
            if !loc.trim().is_empty() && loc.trim() != "all" {
                if loc.trim() == "unassigned" {
                    query.push_str(" AND (inv.location_id IS NULL AND inv.id NOT IN (SELECT inventory_item_id FROM storage_allocations))");
                } else {
                    query.push_str(" AND (inv.location_id = ? OR inv.id IN (SELECT inventory_item_id FROM storage_allocations WHERE location_id = ?))");
                    param_values.push(Box::new(loc.trim().to_string()));
                    param_values.push(Box::new(loc.trim().to_string()));
                }
            }
        }

        // Apply Quantity filter
        if let (Some(op), Some(val)) = (qty_op, qty_val) {
            let valid_op = match op.as_str() {
                ">=" | "<=" | ">" | "<" | "=" | "!=" => op.as_str(),
                _ => "=",
            };
            query.push_str(&format!(" AND inv.quantity {valid_op} ?"));
            param_values.push(Box::new(val));
        }

        // Apply Oracle text filter
        if let Some(o) = oracle_filter {
            if !o.trim().is_empty() {
                query.push_str(" AND LOWER(COALESCE(p.oracle_text, json_extract(sc.raw_json, '$.oracle_text'), '')) LIKE ?");
                param_values.push(Box::new(format!("%{}%", o.trim().to_lowercase())));
            }
        }

        // Apply Artist filter
        if let Some(a) = artist_filter {
            if !a.trim().is_empty() {
                query.push_str(" AND LOWER(COALESCE(p.artist, json_extract(sc.raw_json, '$.artist'), '')) LIKE ?");
                param_values.push(Box::new(format!("%{}%", a.trim().to_lowercase())));
            }
        }

        // Construct ORDER BY clause
        let is_desc = filter
            .sort_direction
            .as_deref()
            .map(|d| d.eq_ignore_ascii_case("desc"))
            .unwrap_or(false);
        let sort_field = filter.sort_field.as_deref().unwrap_or("name");

        let order_by = match sort_field {
            "set" => {
                if is_desc {
                    "ORDER BY p.set_code DESC, p.collector_number DESC"
                } else {
                    "ORDER BY p.set_code ASC, p.collector_number ASC"
                }
            }
            "released" => {
                if is_desc {
                    "ORDER BY CASE WHEN COALESCE(p.release_date, sc.released_at) IS NULL THEN 1 ELSE 0 END, COALESCE(p.release_date, sc.released_at) DESC, c.name ASC"
                } else {
                    "ORDER BY CASE WHEN COALESCE(p.release_date, sc.released_at) IS NULL THEN 1 ELSE 0 END, COALESCE(p.release_date, sc.released_at) ASC, c.name ASC"
                }
            }
            "rarity" => {
                if is_desc {
                    "ORDER BY CASE LOWER(COALESCE(p.rarity, sc.rarity, 'common')) WHEN 'mythic' THEN 5 WHEN 'special' THEN 4 WHEN 'rare' THEN 3 WHEN 'uncommon' THEN 2 WHEN 'common' THEN 1 ELSE 0 END DESC, c.name ASC"
                } else {
                    "ORDER BY CASE LOWER(COALESCE(p.rarity, sc.rarity, 'common')) WHEN 'common' THEN 1 WHEN 'uncommon' THEN 2 WHEN 'rare' THEN 3 WHEN 'special' THEN 4 WHEN 'mythic' THEN 5 ELSE 0 END ASC, c.name ASC"
                }
            }
            "price" | "eur" => {
                if is_desc {
                    "ORDER BY (market_eur IS NULL), market_eur DESC, c.name ASC"
                } else {
                    "ORDER BY (market_eur IS NULL), market_eur ASC, c.name ASC"
                }
            }
            "usd" => {
                if is_desc {
                    "ORDER BY (market_usd IS NULL), market_usd DESC, c.name ASC"
                } else {
                    "ORDER BY (market_usd IS NULL), market_usd ASC, c.name ASC"
                }
            }
            "cmc" => {
                if is_desc {
                    "ORDER BY CASE WHEN COALESCE(p.cmc, json_extract(sc.raw_json, '$.cmc')) IS NULL THEN 1 ELSE 0 END, COALESCE(p.cmc, json_extract(sc.raw_json, '$.cmc')) DESC, c.name ASC"
                } else {
                    "ORDER BY CASE WHEN COALESCE(p.cmc, json_extract(sc.raw_json, '$.cmc')) IS NULL THEN 1 ELSE 0 END, COALESCE(p.cmc, json_extract(sc.raw_json, '$.cmc')) ASC, c.name ASC"
                }
            }
            "power" => {
                if is_desc {
                    "ORDER BY CASE WHEN COALESCE(p.power, json_extract(sc.raw_json, '$.power')) IS NULL THEN 1 ELSE 0 END, CAST(COALESCE(p.power, json_extract(sc.raw_json, '$.power')) AS REAL) DESC, c.name ASC"
                } else {
                    "ORDER BY CASE WHEN COALESCE(p.power, json_extract(sc.raw_json, '$.power')) IS NULL THEN 1 ELSE 0 END, CAST(COALESCE(p.power, json_extract(sc.raw_json, '$.power')) AS REAL) ASC, c.name ASC"
                }
            }
            "toughness" => {
                if is_desc {
                    "ORDER BY CASE WHEN COALESCE(p.toughness, json_extract(sc.raw_json, '$.toughness')) IS NULL THEN 1 ELSE 0 END, CAST(COALESCE(p.toughness, json_extract(sc.raw_json, '$.toughness')) AS REAL) DESC, c.name ASC"
                } else {
                    "ORDER BY CASE WHEN COALESCE(p.toughness, json_extract(sc.raw_json, '$.toughness')) IS NULL THEN 1 ELSE 0 END, CAST(COALESCE(p.toughness, json_extract(sc.raw_json, '$.toughness')) AS REAL) ASC, c.name ASC"
                }
            }
            "artist" => {
                if is_desc {
                    "ORDER BY CASE WHEN COALESCE(p.artist, json_extract(sc.raw_json, '$.artist')) IS NULL THEN 1 ELSE 0 END, COALESCE(p.artist, json_extract(sc.raw_json, '$.artist')) COLLATE NOCASE DESC, c.name ASC"
                } else {
                    "ORDER BY CASE WHEN COALESCE(p.artist, json_extract(sc.raw_json, '$.artist')) IS NULL THEN 1 ELSE 0 END, COALESCE(p.artist, json_extract(sc.raw_json, '$.artist')) COLLATE NOCASE ASC, c.name ASC"
                }
            }
            "quantity" => {
                if is_desc {
                    "ORDER BY inv.quantity DESC, c.name ASC"
                } else {
                    "ORDER BY inv.quantity ASC, c.name ASC"
                }
            }
            "date" => {
                if is_desc {
                    "ORDER BY inv.created_at DESC"
                } else {
                    "ORDER BY inv.created_at ASC"
                }
            }
            "edhrec" => {
                if is_desc {
                    "ORDER BY CASE WHEN COALESCE(p.edhrec_rank, json_extract(sc.raw_json, '$.edhrec_rank')) IS NULL THEN 1 ELSE 0 END, COALESCE(p.edhrec_rank, json_extract(sc.raw_json, '$.edhrec_rank')) DESC, c.name ASC"
                } else {
                    "ORDER BY CASE WHEN COALESCE(p.edhrec_rank, json_extract(sc.raw_json, '$.edhrec_rank')) IS NULL THEN 1 ELSE 0 END, COALESCE(p.edhrec_rank, json_extract(sc.raw_json, '$.edhrec_rank')) ASC, c.name ASC"
                }
            }
            "color" => {
                if is_desc {
                    "ORDER BY COALESCE(p.colors, sc.colors, '[]') DESC, c.name ASC"
                } else {
                    "ORDER BY COALESCE(p.colors, sc.colors, '[]') ASC, c.name ASC"
                }
            }
            _ => {
                // "name" default
                if is_desc {
                    "ORDER BY c.name COLLATE NOCASE DESC, p.set_code ASC, p.collector_number ASC"
                } else {
                    "ORDER BY c.name COLLATE NOCASE ASC, p.set_code ASC, p.collector_number ASC"
                }
            }
        };

        query.push(' ');
        query.push_str(order_by);

        let mut stmt = conn.prepare(&query)?;
        let params_slice: Vec<&dyn rusqlite::ToSql> =
            param_values.iter().map(|b| b.as_ref()).collect();

        let items = stmt
            .query_map(params_slice.as_slice(), map_inventory_item_row)?
            .filter_map(Result::ok)
            .collect();

        Ok(items)
    }

    /// Auto-heal missing metadata for printings using the local Scryfall cache
    pub fn backfill_inventory_metadata_from_cache(&self) -> AppResult<u32> {
        let conn = self.conn.lock().unwrap();
        let now = Utc::now().to_rfc3339();

        let count = conn.execute(
            r#"
            UPDATE printings 
            SET scryfall_id = COALESCE(printings.scryfall_id, sc.scryfall_id),
                image_url = COALESCE(printings.image_url, sc.image_normal, sc.image_small),
                image_small = COALESCE(printings.image_small, sc.image_small, sc.image_normal),
                image_art_crop = COALESCE(printings.image_art_crop, sc.image_art_crop),
                mana_cost = COALESCE(printings.mana_cost, sc.mana_cost),
                rarity = COALESCE(printings.rarity, sc.rarity),
                type_line = COALESCE(printings.type_line, sc.type_line),
                image_status = 'available',
                updated_at = ?1
            FROM scryfall_cache sc
            WHERE (printings.scryfall_id IS NULL OR printings.image_url IS NULL)
              AND (
                (printings.scryfall_id IS NOT NULL AND printings.scryfall_id = sc.scryfall_id)
                OR (LOWER(printings.set_code) = LOWER(sc.set_code) AND LOWER(printings.collector_number) = LOWER(sc.collector_number))
              )
            "#,
            params![now],
        )?;

        Ok(count as u32)
    }

    /// Retrieve all printings currently in inventory that are missing Scryfall image metadata
    pub fn get_unhealed_printings(&self) -> AppResult<Vec<(String, String, String, String)>> {
        let conn = self.conn.lock().unwrap();
        let mut stmt = conn.prepare(
            r#"
            SELECT DISTINCT p.id, p.set_code, p.collector_number, COALESCE(p.lang, 'en')
            FROM printings p
            JOIN inventory_items inv ON p.id = inv.printing_id
            WHERE p.image_url IS NULL OR p.scryfall_id IS NULL
            "#,
        )?;

        let rows = stmt.query_map([], |row| {
            Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?))
        })?;

        let mut results = Vec::new();
        for r in rows {
            results.push(r?);
        }
        Ok(results)
    }

    /// Update a printing with full Scryfall card metadata
    pub fn update_printing_with_scryfall(
        &self,
        printing_id: &str,
        card: &crate::scryfall::models::ScryfallCard,
    ) -> AppResult<()> {
        let conn = self.conn.lock().unwrap();
        let now = Utc::now().to_rfc3339();

        let image_url = card.get_image_url("normal");
        let image_small = card.get_image_url("small");
        let image_art_crop = card.get_image_url("art_crop");
        let card_faces_str = card
            .card_faces
            .as_ref()
            .and_then(|f| serde_json::to_string(f).ok());

        let colors_json = card
            .colors
            .as_ref()
            .and_then(|c| serde_json::to_string(c).ok());
        let id_json = card
            .color_identity
            .as_ref()
            .and_then(|c| serde_json::to_string(c).ok());

        conn.execute(
            r#"
            UPDATE printings
            SET scryfall_id = ?1,
                image_url = COALESCE(?2, image_url),
                image_small = COALESCE(?3, image_small),
                image_art_crop = COALESCE(?4, image_art_crop),
                mana_cost = COALESCE(?5, mana_cost),
                type_line = COALESCE(?6, type_line),
                rarity = COALESCE(?7, rarity),
                card_faces = COALESCE(?8, card_faces),
                cmc = COALESCE(?9, cmc),
                power = COALESCE(?10, power),
                toughness = COALESCE(?11, toughness),
                loyalty = COALESCE(?12, loyalty),
                colors = COALESCE(?13, colors),
                color_identity = COALESCE(?14, color_identity),
                oracle_text = COALESCE(?15, oracle_text),
                artist = COALESCE(?16, artist),
                price_eur = COALESCE(?17, price_eur),
                price_usd = COALESCE(?18, price_usd),
                edhrec_rank = COALESCE(?19, edhrec_rank),
                image_status = 'available',
                updated_at = ?20
            WHERE id = ?21
            "#,
            params![
                card.id,
                image_url,
                image_small,
                image_art_crop,
                card.mana_cost,
                card.type_line,
                card.rarity,
                card_faces_str,
                card.cmc,
                card.power,
                card.toughness,
                card.loyalty,
                colors_json,
                id_json,
                card.oracle_text,
                card.artist,
                card.get_eur_cents(),
                card.get_usd_cents(),
                card.edhrec_rank,
                now,
                printing_id
            ],
        )?;

        Ok(())
    }

    pub fn update_inventory_quantity(
        &self,
        id: &str,
        delta_or_set: i64,
        is_absolute: bool,
    ) -> AppResult<i64> {
        let mut conn = self.conn.lock().unwrap();
        let tx = conn.transaction()?;
        let now = Utc::now().to_rfc3339();

        let current_quantity: i64 = tx
            .query_row(
                "SELECT quantity FROM inventory_items WHERE id = ?1",
                params![id],
                |row| row.get(0),
            )
            .map_err(|e| match e {
                rusqlite::Error::QueryReturnedNoRows => {
                    AppError::NotFound(format!("Inventory item {id} not found"))
                }
                other => AppError::Database(other),
            })?;

        let new_quantity = if is_absolute {
            delta_or_set
        } else {
            current_quantity + delta_or_set
        };

        if new_quantity < 0 {
            return Err(AppError::Validation(
                "Quantity cannot be negative".to_string(),
            ));
        }

        // Query currently allocated copies across all physical storage boxes
        let total_allocated: i64 = tx.query_row(
            "SELECT COALESCE(SUM(quantity), 0) FROM storage_allocations WHERE inventory_item_id = ?1",
            params![id],
            |row| row.get(0),
        )?;

        if new_quantity < total_allocated {
            let excess = total_allocated - new_quantity;
            return Err(AppError::Validation(format!(
                "Cannot reduce inventory quantity to {new_quantity}: {total_allocated} copies are currently allocated across physical storage boxes. Please move or unassign at least {excess} allocated copies first."
            )));
        }

        tx.execute(
            "UPDATE inventory_items SET quantity = ?1, updated_at = ?2 WHERE id = ?3",
            params![new_quantity, now, id],
        )?;

        tx.commit()?;

        Ok(new_quantity)
    }

    pub fn delete_inventory_item(&self, id: &str) -> AppResult<()> {
        let conn = self.conn.lock().unwrap();
        let rows = conn.execute("DELETE FROM inventory_items WHERE id = ?1", params![id])?;
        if rows == 0 {
            return Err(AppError::NotFound(format!("Inventory item {id} not found")));
        }
        Ok(())
    }

    // ==========================================
    // Location Operations
    // ==========================================

    pub fn create_location(&self, input: CreateLocationInput) -> AppResult<Location> {
        let trimmed_name = input.name.trim();
        if trimmed_name.is_empty() {
            return Err(AppError::Validation(
                "Location name cannot be empty".to_string(),
            ));
        }

        let conn = self.conn.lock().unwrap();
        let id = Uuid::new_v4().to_string();
        let now = Utc::now().to_rfc3339();

        conn.execute(
            r#"
            INSERT INTO locations (id, name, location_type, parent_id, description, created_at, updated_at)
            VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
            "#,
            params![
                id,
                trimmed_name,
                input.location_type.trim(),
                input.parent_id,
                input.description.as_deref().map(str::trim),
                now,
                now
            ],
        )?;

        Ok(Location {
            id,
            name: trimmed_name.to_string(),
            location_type: input.location_type.trim().to_string(),
            parent_id: input.parent_id,
            description: input.description.map(|s| s.trim().to_string()),
            created_at: now.clone(),
            updated_at: now,
        })
    }

    pub fn list_locations(&self) -> AppResult<Vec<Location>> {
        let conn = self.conn.lock().unwrap();
        let mut stmt = conn.prepare(
            "SELECT id, name, location_type, parent_id, description, created_at, updated_at FROM locations ORDER BY name ASC",
        )?;

        let locations = stmt
            .query_map([], |row| {
                Ok(Location {
                    id: row.get(0)?,
                    name: row.get(1)?,
                    location_type: row.get(2)?,
                    parent_id: row.get(3)?,
                    description: row.get(4)?,
                    created_at: row.get(5)?,
                    updated_at: row.get(6)?,
                })
            })?
            .filter_map(Result::ok)
            .collect();

        Ok(locations)
    }

    pub fn delete_location(&self, id: &str) -> AppResult<()> {
        let conn = self.conn.lock().unwrap();
        let rows = conn.execute("DELETE FROM locations WHERE id = ?1", params![id])?;
        if rows == 0 {
            return Err(AppError::NotFound(format!("Location {id} not found")));
        }
        Ok(())
    }

    // ==========================================
    // Physical Storage ("Libreria" / "Storage") Operations
    // ==========================================

    fn container_images_dir(&self) -> Option<PathBuf> {
        if self.path == Path::new(":memory:") {
            return None;
        }
        let parent = self.path.parent()?;
        let base = if parent.file_name().and_then(|s| s.to_str()) == Some("database") {
            parent.parent().unwrap_or(parent)
        } else {
            parent
        };
        Some(base.join("container_images"))
    }

    fn is_safe_container_image_name(name: &str) -> bool {
        let Some((stem, ext)) = name.rsplit_once('.') else {
            return false;
        };
        if stem.len() != 64 || !stem.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f')) {
            return false;
        }
        matches!(ext, "png" | "jpg" | "webp")
    }

    fn sniff_image_mime(bytes: &[u8]) -> Option<(&'static str, &'static str)> {
        if bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
            Some(("image/png", "png"))
        } else if bytes.starts_with(&[0xFF, 0xD8, 0xFF]) {
            Some(("image/jpeg", "jpg"))
        } else if bytes.len() >= 12 && &bytes[0..4] == b"RIFF" && &bytes[8..12] == b"WEBP" {
            Some(("image/webp", "webp"))
        } else {
            None
        }
    }

    fn decode_and_validate_container_image(
        data_url: &str,
    ) -> AppResult<(&'static str, &'static str, Vec<u8>)> {
        const MAX_IMAGE_BYTES: usize = 8 * 1024 * 1024;
        let trimmed = data_url.trim();
        let (header, b64_payload) = trimmed.split_once(',').ok_or_else(|| {
            AppError::Validation("Formato immagine contenitore non valido.".to_string())
        })?;
        let header_lc = header.to_ascii_lowercase();
        let allowed_header = matches!(
            header_lc.as_str(),
            "data:image/png;base64"
                | "data:image/jpeg;base64"
                | "data:image/jpg;base64"
                | "data:image/webp;base64"
        );
        if !allowed_header {
            return Err(AppError::Validation(
                "Formato immagine non supportato. Usa PNG, JPEG o WebP.".to_string(),
            ));
        }
        let bytes = base64::engine::general_purpose::STANDARD
            .decode(b64_payload.trim())
            .map_err(|_| AppError::Validation("Dati immagine base64 non validi.".to_string()))?;
        if bytes.is_empty() || bytes.len() > MAX_IMAGE_BYTES {
            return Err(AppError::Validation(
                "L'immagine deve pesare al massimo 8 MB.".to_string(),
            ));
        }
        let (mime, ext) = Self::sniff_image_mime(&bytes).ok_or_else(|| {
            AppError::Validation(
                "Il contenuto del file non corrisponde a un'immagine PNG, JPEG o WebP valida."
                    .to_string(),
            )
        })?;
        Ok((mime, ext, bytes))
    }

    fn resolve_box_image_url(&self, stored_rel: Option<&str>) -> Option<String> {
        let filename = stored_rel?.trim();
        if !Self::is_safe_container_image_name(filename) {
            return None;
        }
        let dir = self.container_images_dir()?;
        let path = dir.join(filename);
        let bytes = fs::read(&path).ok()?;
        let (mime, _) = Self::sniff_image_mime(&bytes)?;
        let encoded = base64::engine::general_purpose::STANDARD.encode(bytes);
        Some(format!("data:{mime};base64,{encoded}"))
    }

    fn cleanup_unused_container_image(
        conn: &Connection,
        dir: Option<&Path>,
        candidate: Option<&str>,
    ) {
        let Some(filename) = candidate.map(str::trim) else {
            return;
        };
        if !Self::is_safe_container_image_name(filename) {
            return;
        }
        let Some(base_dir) = dir else {
            return;
        };
        let remaining: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM locations WHERE image_path = ?1",
                params![filename],
                |row| row.get(0),
            )
            .unwrap_or(1);
        if remaining == 0 {
            let _ = fs::remove_file(base_dir.join(filename));
        }
    }

    pub fn get_storage_boxes(&self) -> AppResult<Vec<StorageBoxSummary>> {
        let conn = self.conn.lock().unwrap();
        let mut stmt = conn.prepare(
            r#"
            SELECT 
                l.id, l.name, l.location_type, l.description, l.color, l.max_capacity, l.image_path,
                COUNT(DISTINCT a.inventory_item_id) AS distinct_cards_count,
                COALESCE(SUM(a.quantity), 0) AS total_copies_count,
                l.created_at, l.updated_at
            FROM locations l
            LEFT JOIN storage_allocations a ON l.id = a.location_id
            GROUP BY l.id, l.name, l.location_type, l.description, l.color, l.max_capacity, l.image_path, l.created_at, l.updated_at
            ORDER BY l.name ASC
            "#,
        )?;

        let rows = stmt.query_map([], |row| {
            let image_path: Option<String> = row.get(6)?;
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, String>(2)?,
                row.get::<_, Option<String>>(3)?,
                row.get::<_, Option<String>>(4)?,
                row.get::<_, Option<i64>>(5)?,
                image_path,
                row.get::<_, i64>(7)?,
                row.get::<_, i64>(8)?,
                row.get::<_, String>(9)?,
                row.get::<_, String>(10)?,
            ))
        })?;

        let mut boxes = Vec::new();
        for r in rows {
            let (
                id,
                name,
                location_type,
                description,
                color,
                max_capacity,
                image_path,
                distinct_cards_count,
                total_copies_count,
                created_at,
                updated_at,
            ) = r?;
            let image_url = self.resolve_box_image_url(image_path.as_deref());
            boxes.push(StorageBoxSummary {
                id,
                name,
                location_type,
                description,
                color,
                max_capacity,
                image_url,
                distinct_cards_count,
                total_copies_count,
                created_at,
                updated_at,
            });
        }
        Ok(boxes)
    }

    pub fn create_storage_box(&self, input: CreateBoxInput) -> AppResult<StorageBoxSummary> {
        let trimmed_name = input.name.trim();
        if trimmed_name.is_empty() {
            return Err(AppError::Validation("Box name cannot be empty".to_string()));
        }

        let new_id = Uuid::new_v4().to_string();
        let now = Utc::now().to_rfc3339();
        let color = input.color.unwrap_or_else(|| "#6366f1".to_string());
        let box_type = if input.location_type.trim().is_empty() {
            "Box".to_string()
        } else {
            input.location_type.trim().to_string()
        };

        let conn = self.conn.lock().unwrap();
        conn.execute(
            r#"
            INSERT INTO locations (id, name, location_type, description, color, max_capacity, created_at, updated_at)
            VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
            "#,
            params![
                new_id,
                trimmed_name,
                box_type,
                input.description.as_deref().map(str::trim),
                color,
                input.max_capacity,
                now,
                now
            ],
        )?;

        Ok(StorageBoxSummary {
            id: new_id,
            name: trimmed_name.to_string(),
            location_type: box_type,
            description: input.description,
            color: Some(color),
            max_capacity: input.max_capacity,
            image_url: None,
            distinct_cards_count: 0,
            total_copies_count: 0,
            created_at: now.clone(),
            updated_at: now,
        })
    }

    pub fn set_storage_box_image(&self, id: &str, image_data_url: &str) -> AppResult<String> {
        let (mime, ext, bytes) = Self::decode_and_validate_container_image(image_data_url)?;
        let dir = self.container_images_dir().ok_or_else(|| {
            AppError::Internal(
                "Archivio immagini contenitori non disponibile per database in memoria."
                    .to_string(),
            )
        })?;
        fs::create_dir_all(&dir).map_err(|e| {
            AppError::Io(format!(
                "Impossibile creare la cartella immagini {}: {e}",
                dir.display()
            ))
        })?;

        let hash_hex = format!("{:x}", Sha256::digest(&bytes));
        let filename = format!("{hash_hex}.{ext}");
        let target_path = dir.join(&filename);

        let now = Utc::now().to_rfc3339();
        let conn = self.conn.lock().unwrap();
        let existing: Option<Option<String>> = conn
            .query_row(
                "SELECT image_path FROM locations WHERE id = ?1",
                params![id],
                |row| row.get(0),
            )
            .optional()?;
        let Some(old_image_path) = existing else {
            return Err(AppError::NotFound(format!("Storage box {id} not found")));
        };

        if !target_path.is_file() {
            let tmp_path = dir.join(format!(".{filename}.{}.tmp", Uuid::new_v4()));
            fs::write(&tmp_path, &bytes).map_err(|e| {
                AppError::Io(format!("Impossibile salvare immagine contenitore: {e}"))
            })?;
            if let Err(e) = fs::rename(&tmp_path, &target_path) {
                let _ = fs::remove_file(&tmp_path);
                if !target_path.is_file() {
                    return Err(AppError::Io(format!(
                        "Impossibile finalizzare immagine contenitore: {e}"
                    )));
                }
            }
        }

        conn.execute(
            "UPDATE locations SET image_path = ?1, updated_at = ?2 WHERE id = ?3",
            params![filename, now, id],
        )?;

        if old_image_path.as_deref() != Some(filename.as_str()) {
            Self::cleanup_unused_container_image(&conn, Some(&dir), old_image_path.as_deref());
        }

        let encoded = base64::engine::general_purpose::STANDARD.encode(bytes);
        Ok(format!("data:{mime};base64,{encoded}"))
    }

    pub fn clear_storage_box_image(&self, id: &str) -> AppResult<()> {
        let dir = self.container_images_dir();
        let now = Utc::now().to_rfc3339();
        let conn = self.conn.lock().unwrap();
        let existing: Option<Option<String>> = conn
            .query_row(
                "SELECT image_path FROM locations WHERE id = ?1",
                params![id],
                |row| row.get(0),
            )
            .optional()?;
        let Some(old_image_path) = existing else {
            return Err(AppError::NotFound(format!("Storage box {id} not found")));
        };
        conn.execute(
            "UPDATE locations SET image_path = NULL, updated_at = ?1 WHERE id = ?2",
            params![now, id],
        )?;
        Self::cleanup_unused_container_image(&conn, dir.as_deref(), old_image_path.as_deref());
        Ok(())
    }

    pub fn rename_storage_box(
        &self,
        id: &str,
        name: &str,
        box_type: &str,
        description: Option<String>,
        color: Option<String>,
        max_capacity: Option<i64>,
    ) -> AppResult<()> {
        let trimmed_name = name.trim();
        if trimmed_name.is_empty() {
            return Err(AppError::Validation("Box name cannot be empty".to_string()));
        }
        let now = Utc::now().to_rfc3339();
        let conn = self.conn.lock().unwrap();
        let rows = conn.execute(
            r#"
            UPDATE locations 
            SET name = ?1, location_type = ?2, description = ?3, color = COALESCE(?4, color), max_capacity = ?5, updated_at = ?6
            WHERE id = ?7
            "#,
            params![
                trimmed_name,
                box_type.trim(),
                description.as_deref().map(str::trim),
                color,
                max_capacity,
                now,
                id
            ],
        )?;

        if rows == 0 {
            return Err(AppError::NotFound(format!("Storage box {id} not found")));
        }
        Ok(())
    }

    pub fn delete_storage_box(
        &self,
        id: &str,
        destination_box_id: Option<String>,
    ) -> AppResult<()> {
        let dir = self.container_images_dir();
        let mut conn = self.conn.lock().unwrap();
        let old_image_path: Option<String> = conn
            .query_row(
                "SELECT image_path FROM locations WHERE id = ?1",
                params![id],
                |row| row.get(0),
            )
            .optional()?
            .flatten();
        let tx = conn.transaction()?;

        // If a destination box is provided, reallocate all items to it
        if let Some(ref dest_id) = destination_box_id {
            if dest_id != id {
                // Fetch all allocations from source box
                let mut stmt = tx.prepare(
                    "SELECT inventory_item_id, quantity FROM storage_allocations WHERE location_id = ?1",
                )?;
                let allocs: Vec<(String, i64)> = stmt
                    .query_map(params![id], |row| Ok((row.get(0)?, row.get(1)?)))?
                    .filter_map(Result::ok)
                    .collect();

                let now = Utc::now().to_rfc3339();
                for (inv_id, qty) in allocs {
                    let existing_dest_alloc: Option<(String, i64)> = tx
                        .query_row(
                            "SELECT id, quantity FROM storage_allocations WHERE inventory_item_id = ?1 AND location_id = ?2",
                            params![inv_id, dest_id],
                            |row| Ok((row.get(0)?, row.get(1)?)),
                        )
                        .optional()?;

                    if let Some((target_alloc_id, current_target_qty)) = existing_dest_alloc {
                        tx.execute(
                            "UPDATE storage_allocations SET quantity = ?1, updated_at = ?2 WHERE id = ?3",
                            params![current_target_qty + qty, now, target_alloc_id],
                        )?;
                    } else {
                        let new_alloc_id = Uuid::new_v4().to_string();
                        tx.execute(
                            "INSERT INTO storage_allocations (id, inventory_item_id, location_id, quantity, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
                            params![new_alloc_id, inv_id, dest_id, qty, now, now],
                        )?;
                    }
                }
            }
        }

        // Delete source allocations
        tx.execute(
            "DELETE FROM storage_allocations WHERE location_id = ?1",
            params![id],
        )?;

        // Update legacy location_id on inventory_items if pointing to this box
        tx.execute(
            "UPDATE inventory_items SET location_id = NULL WHERE location_id = ?1",
            params![id],
        )?;

        let rows = tx.execute("DELETE FROM locations WHERE id = ?1", params![id])?;
        if rows == 0 {
            return Err(AppError::NotFound(format!("Storage box {id} not found")));
        }

        tx.commit()?;
        Self::cleanup_unused_container_image(&conn, dir.as_deref(), old_image_path.as_deref());
        Ok(())
    }

    pub fn get_box_contents(&self, box_id: &str) -> AppResult<Vec<AllocatedCardDetail>> {
        let conn = self.conn.lock().unwrap();
        let mut stmt = conn.prepare(
            r#"
            SELECT 
                a.inventory_item_id, a.id AS allocation_id, a.quantity AS allocated_quantity,
                i.quantity AS total_inventory_quantity,
                c.name AS card_name, p.printed_name, p.set_code, p.collector_number, p.set_name,
                p.rarity, p.mana_cost, p.type_line, p.image_url, p.image_small,
                i.condition, i.finish, i.language,
                l.id AS box_id, l.name AS box_name
            FROM storage_allocations a
            JOIN inventory_items i ON a.inventory_item_id = i.id
            JOIN printings p ON i.printing_id = p.id
            JOIN cards c ON p.card_id = c.id
            JOIN locations l ON a.location_id = l.id
            WHERE a.location_id = ?1
            ORDER BY c.name ASC, p.collector_number ASC
            "#,
        )?;

        let rows = stmt.query_map(params![box_id], |row| {
            Ok(AllocatedCardDetail {
                inventory_item_id: row.get(0)?,
                allocation_id: row.get(1)?,
                allocated_quantity: row.get(2)?,
                total_inventory_quantity: row.get(3)?,
                card_name: row.get(4)?,
                printed_name: row.get(5)?,
                set_code: row.get(6)?,
                collector_number: row.get(7)?,
                set_name: row.get(8)?,
                rarity: row.get(9)?,
                mana_cost: row.get(10)?,
                type_line: row.get(11)?,
                image_url: row.get(12)?,
                image_small: row.get(13)?,
                condition: row.get(14)?,
                finish: row.get(15)?,
                language: row.get(16)?,
                box_id: row.get(17)?,
                box_name: row.get(18)?,
            })
        })?;

        let mut items = Vec::new();
        for r in rows {
            items.push(r?);
        }
        Ok(items)
    }

    pub fn get_unassigned_cards(&self) -> AppResult<Vec<UnassignedCardDetail>> {
        let conn = self.conn.lock().unwrap();
        let mut stmt = conn.prepare(
            r#"
            SELECT 
                i.id AS inventory_item_id,
                i.quantity AS total_quantity,
                COALESCE((SELECT SUM(quantity) FROM storage_allocations WHERE inventory_item_id = i.id), 0) AS allocated_quantity,
                c.name AS card_name, p.printed_name, p.set_code, p.collector_number, p.set_name,
                p.rarity, p.mana_cost, p.type_line, p.image_url, p.image_small,
                i.condition, i.finish, i.language
            FROM inventory_items i
            JOIN printings p ON i.printing_id = p.id
            JOIN cards c ON p.card_id = c.id
            WHERE i.quantity > COALESCE((SELECT SUM(quantity) FROM storage_allocations WHERE inventory_item_id = i.id), 0)
            ORDER BY c.name ASC, p.collector_number ASC
            "#,
        )?;

        let rows = stmt.query_map([], |row| {
            let total_quantity: i64 = row.get(1)?;
            let allocated_quantity: i64 = row.get(2)?;
            let unassigned_quantity = total_quantity - allocated_quantity;

            Ok(UnassignedCardDetail {
                inventory_item_id: row.get(0)?,
                total_quantity,
                allocated_quantity,
                unassigned_quantity,
                card_name: row.get(3)?,
                printed_name: row.get(4)?,
                set_code: row.get(5)?,
                collector_number: row.get(6)?,
                set_name: row.get(7)?,
                rarity: row.get(8)?,
                mana_cost: row.get(9)?,
                type_line: row.get(10)?,
                image_url: row.get(11)?,
                image_small: row.get(12)?,
                condition: row.get(13)?,
                finish: row.get(14)?,
                language: row.get(15)?,
            })
        })?;

        let mut items = Vec::new();
        for r in rows {
            items.push(r?);
        }
        Ok(items)
    }

    pub fn move_copies(&self, input: MoveCopiesInput) -> AppResult<()> {
        let mut conn = self.conn.lock().unwrap();
        let tx = conn.transaction()?;
        move_copies_tx(&tx, &input)?;
        tx.commit()?;
        Ok(())
    }

    pub fn bulk_move_storage(&self, input: BulkMoveInput) -> AppResult<u32> {
        let mut conn = self.conn.lock().unwrap();
        let tx = conn.transaction()?;

        let custom_quantities: Option<HashMap<String, i64>> =
            input.item_quantities.as_ref().map(|list| {
                list.iter()
                    .map(|item| (item.inventory_item_id.clone(), item.quantity))
                    .collect()
            });

        let mut count = 0u32;
        for inv_id in &input.inventory_item_ids {
            let qty_to_move = if let Some(ref map) = custom_quantities {
                map.get(inv_id).copied().unwrap_or(0)
            } else if input.all_copies {
                if let Some(ref from_box) = input.from_box_id {
                    tx.query_row(
                        "SELECT quantity FROM storage_allocations WHERE inventory_item_id = ?1 AND location_id = ?2",
                        params![inv_id, from_box],
                        |row| row.get(0),
                    )
                    .unwrap_or(0i64)
                } else {
                    let total: i64 = tx
                        .query_row(
                            "SELECT quantity FROM inventory_items WHERE id = ?1",
                            params![inv_id],
                            |row| row.get(0),
                        )
                        .unwrap_or(0i64);
                    let allocated: i64 = tx
                        .query_row(
                            "SELECT COALESCE(SUM(quantity), 0) FROM storage_allocations WHERE inventory_item_id = ?1",
                            params![inv_id],
                            |row| row.get(0),
                        )
                        .unwrap_or(0i64);
                    total - allocated
                }
            } else {
                input.quantity_per_card.unwrap_or(1)
            };

            if qty_to_move > 0 {
                move_copies_tx(
                    &tx,
                    &MoveCopiesInput {
                        inventory_item_id: inv_id.clone(),
                        from_box_id: input.from_box_id.clone(),
                        to_box_id: input.to_box_id.clone(),
                        quantity: qty_to_move,
                    },
                )?;
                count += 1;
            }
        }

        tx.commit()?;
        Ok(count)
    }

    // ==========================================
    // Wishlist & Set Ownership Operations
    // ==========================================

    pub fn get_set_ownership_summary(&self, set_code: &str) -> AppResult<SetOwnershipSummary> {
        let conn = self.conn.lock().unwrap();
        let clean_code = set_code.trim().to_lowercase();

        // 1. Batch owned counts by exact scryfall_id
        let mut stmt = conn.prepare(
            r#"
            SELECT p.scryfall_id, SUM(i.quantity)
            FROM inventory_items i
            JOIN printings p ON i.printing_id = p.id
            WHERE LOWER(p.set_code) = ?1 AND p.scryfall_id IS NOT NULL AND i.quantity > 0
            GROUP BY p.scryfall_id
            "#,
        )?;

        let mut owned_counts = HashMap::new();
        let mut owned_total_quantity = 0i64;

        let rows = stmt.query_map(params![clean_code], |row| {
            let scryfall_id: String = row.get(0)?;
            let qty: i64 = row.get(1)?;
            Ok((scryfall_id, qty))
        })?;

        for r in rows {
            let (scryfall_id, qty) = r?;
            owned_total_quantity += qty;
            owned_counts.insert(scryfall_id, qty);
        }

        // 2. Batch wishlist items for this set
        let mut wish_stmt = conn.prepare(
            r#"
            SELECT MIN(id), scryfall_id, SUM(desired_quantity)
            FROM wishlist_items
            WHERE LOWER(set_code) = ?1
            GROUP BY scryfall_id
            "#,
        )?;

        let mut wishlist_items = HashMap::new();
        let wish_rows = wish_stmt.query_map(params![clean_code], |row| {
            let id: String = row.get(0)?;
            let scryfall_id: String = row.get(1)?;
            let desired_quantity: i64 = row.get(2)?;
            Ok((
                scryfall_id,
                WishlistSummaryItem {
                    wishlist_id: id,
                    desired_quantity,
                },
            ))
        })?;

        for r in wish_rows {
            let (scryfall_id, item) = r?;
            wishlist_items.insert(scryfall_id, item);
        }

        // 3. Count total cards in set from cache if available
        let total_cards: u32 = conn
            .query_row(
                "SELECT card_count FROM scryfall_sets_cache WHERE LOWER(code) = ?1",
                params![clean_code],
                |row| row.get(0),
            )
            .unwrap_or(0);

        let owned_unique = owned_counts.len() as u32;

        Ok(SetOwnershipSummary {
            set_code: set_code.trim().to_uppercase(),
            total_cards,
            owned_unique,
            owned_total_quantity,
            owned_counts,
            wishlist_items,
        })
    }

    pub fn list_wishlists(&self) -> AppResult<Vec<WishlistList>> {
        let conn = self.conn.lock().unwrap();
        let mut stmt = conn.prepare(
            "SELECT id, name FROM wishlists ORDER BY (id = 'default') DESC, name COLLATE NOCASE",
        )?;
        let lists = stmt
            .query_map([], |row| {
                Ok(WishlistList {
                    id: row.get(0)?,
                    name: row.get(1)?,
                })
            })?
            .collect::<rusqlite::Result<_>>()?;
        Ok(lists)
    }

    pub fn save_wishlist(&self, id: Option<&str>, name: &str) -> AppResult<WishlistList> {
        let name = name.trim();
        if name.is_empty() || name.chars().count() > 80 {
            return Err(AppError::Validation(
                "Il nome deve contenere da 1 a 80 caratteri.".into(),
            ));
        }
        let conn = self.conn.lock().unwrap();
        let duplicate: bool = conn.query_row(
            "SELECT EXISTS(SELECT 1 FROM wishlists WHERE name = ?1 AND id <> ?2)",
            params![name, id.unwrap_or("")],
            |row| row.get(0),
        )?;
        if duplicate {
            return Err(AppError::Conflict(
                "Esiste già una wishlist con questo nome.".into(),
            ));
        }
        let id = if let Some(id) = id {
            if conn.execute(
                "UPDATE wishlists SET name = ?1 WHERE id = ?2",
                params![name, id],
            )? == 0
            {
                return Err(AppError::NotFound("Wishlist non trovata.".into()));
            }
            id.to_owned()
        } else {
            let id = Uuid::new_v4().to_string();
            conn.execute(
                "INSERT INTO wishlists (id, name) VALUES (?1, ?2)",
                params![id, name],
            )?;
            id
        };
        Ok(WishlistList {
            id,
            name: name.to_owned(),
        })
    }

    pub fn delete_wishlist(&self, id: &str) -> AppResult<()> {
        if id == "default" {
            return Err(AppError::Conflict(
                "La wishlist di base può essere rinominata.".into(),
            ));
        }
        let conn = self.conn.lock().unwrap();
        if conn.execute("DELETE FROM wishlists WHERE id = ?1", [id])? == 0 {
            return Err(AppError::NotFound("Wishlist non trovata.".into()));
        }
        Ok(())
    }

    pub fn list_wishlist(&self) -> AppResult<Vec<WishlistItem>> {
        let conn = self.conn.lock().unwrap();
        let mut stmt = conn.prepare(
            r#"
            SELECT id, scryfall_id, oracle_id, card_name, printed_name,
                   set_code, collector_number, set_name, rarity, mana_cost,
                   type_line, image_url, image_small, desired_quantity,
                   preferred_language, preferred_finish, condition_target,
                   estimated_price_eur, estimated_price_usd, notes,
                   created_at, updated_at, list_id
            FROM wishlist_items
            ORDER BY created_at DESC
            "#,
        )?;

        let rows = stmt.query_map([], |row| {
            Ok(WishlistItem {
                id: row.get(0)?,
                list_id: row.get(22)?,
                scryfall_id: row.get(1)?,
                oracle_id: row.get(2)?,
                card_name: row.get(3)?,
                printed_name: row.get(4)?,
                set_code: row.get(5)?,
                collector_number: row.get(6)?,
                set_name: row.get(7)?,
                rarity: row.get(8)?,
                mana_cost: row.get(9)?,
                type_line: row.get(10)?,
                image_url: row.get(11)?,
                image_small: row.get(12)?,
                desired_quantity: row.get(13)?,
                preferred_language: row.get(14)?,
                preferred_finish: row.get(15)?,
                condition_target: row.get(16)?,
                estimated_price_eur: row.get(17)?,
                estimated_price_usd: row.get(18)?,
                notes: row.get(19)?,
                created_at: row.get(20)?,
                updated_at: row.get(21)?,
            })
        })?;

        let mut items = Vec::new();
        for r in rows {
            items.push(r?);
        }
        Ok(items)
    }

    pub fn add_to_wishlist(&self, input: AddWishlistInput) -> AppResult<WishlistItem> {
        self.add_to_wishlist_list(input, None)
    }

    pub fn add_to_wishlist_list(
        &self,
        input: AddWishlistInput,
        list_id: Option<&str>,
    ) -> AppResult<WishlistItem> {
        let scryfall_id = input.scryfall_id.trim();
        if scryfall_id.is_empty() {
            return Err(AppError::Validation(
                "scryfall_id cannot be empty".to_string(),
            ));
        }
        if input.desired_quantity <= 0 {
            return Err(AppError::Validation(
                "desired_quantity must be greater than zero".to_string(),
            ));
        }

        let conn = self.conn.lock().unwrap();
        let list_id: String = conn.query_row(
            "SELECT id FROM wishlists WHERE ?1 IS NULL OR id = ?1 ORDER BY (id = 'default') DESC, name LIMIT 1",
            [list_id], |row| row.get(0),
        ).optional()?.ok_or_else(|| AppError::NotFound("Wishlist non trovata.".into()))?;
        let now = Utc::now().to_rfc3339();
        let lang = input
            .preferred_language
            .as_deref()
            .unwrap_or("en")
            .trim()
            .to_lowercase();
        let finish = input
            .preferred_finish
            .as_deref()
            .unwrap_or("nonfoil")
            .trim()
            .to_lowercase();
        let condition = input
            .condition_target
            .as_deref()
            .unwrap_or("NM")
            .trim()
            .to_uppercase();

        // Check if this exact printing is already on the wishlist
        let existing: Option<(String, i64, Option<String>)> = conn
            .query_row(
                "SELECT id, desired_quantity, notes FROM wishlist_items
                 WHERE list_id = ?1 AND scryfall_id = ?2
                   AND (?3 IS NULL OR preferred_language = ?3)
                   AND (?4 IS NULL OR preferred_finish = ?4)
                   AND (?5 IS NULL OR condition_target = ?5)
                 ORDER BY created_at, id LIMIT 1",
                params![
                    list_id,
                    scryfall_id,
                    input.preferred_language.as_ref().map(|_| &lang),
                    input.preferred_finish.as_ref().map(|_| &finish),
                    input.condition_target.as_ref().map(|_| &condition)
                ],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
            )
            .optional()?;

        if let Some((existing_id, current_qty, existing_notes)) = existing {
            let new_qty = current_qty
                .checked_add(input.desired_quantity)
                .ok_or_else(|| AppError::Validation("Quantità troppo alta.".into()))?;
            let merged_notes = input.notes.or(existing_notes);
            conn.execute(
                "UPDATE wishlist_items SET desired_quantity = ?1, notes = ?2, updated_at = ?3 WHERE id = ?4",
                params![new_qty, merged_notes, now, existing_id],
            )?;

            drop(conn);
            return self.get_wishlist_item_by_id(&existing_id);
        }

        let new_id = Uuid::new_v4().to_string();

        conn.execute(
            r#"
            INSERT INTO wishlist_items (
                id, scryfall_id, oracle_id, card_name, printed_name,
                set_code, collector_number, set_name, rarity, mana_cost,
                type_line, image_url, image_small, desired_quantity,
                preferred_language, preferred_finish, condition_target,
                estimated_price_eur, estimated_price_usd, notes,
                created_at, updated_at, list_id
            ) VALUES (
                ?1, ?2, ?3, ?4, ?5,
                ?6, ?7, ?8, ?9, ?10,
                ?11, ?12, ?13, ?14,
                ?15, ?16, ?17,
                ?18, ?19, ?20,
                ?21, ?22, ?23
            )
            "#,
            params![
                new_id,
                scryfall_id,
                input.oracle_id,
                input.card_name.trim(),
                input.printed_name.as_deref().map(str::trim),
                input.set_code.trim().to_uppercase(),
                input.collector_number.trim(),
                input.set_name.trim(),
                input.rarity,
                input.mana_cost,
                input.type_line,
                input.image_url,
                input.image_small,
                input.desired_quantity,
                lang,
                finish,
                condition,
                input.estimated_price_eur,
                input.estimated_price_usd,
                input.notes,
                now,
                now,
                list_id
            ],
        )?;

        drop(conn);
        self.get_wishlist_item_by_id(&new_id)
    }

    pub fn get_wishlist_item_by_id(&self, id: &str) -> AppResult<WishlistItem> {
        let conn = self.conn.lock().unwrap();
        conn.query_row(
            r#"
            SELECT id, scryfall_id, oracle_id, card_name, printed_name,
                   set_code, collector_number, set_name, rarity, mana_cost,
                   type_line, image_url, image_small, desired_quantity,
                   preferred_language, preferred_finish, condition_target,
                   estimated_price_eur, estimated_price_usd, notes,
                   created_at, updated_at, list_id
            FROM wishlist_items
            WHERE id = ?1
            "#,
            params![id],
            |row| {
                Ok(WishlistItem {
                    id: row.get(0)?,
                    list_id: row.get(22)?,
                    scryfall_id: row.get(1)?,
                    oracle_id: row.get(2)?,
                    card_name: row.get(3)?,
                    printed_name: row.get(4)?,
                    set_code: row.get(5)?,
                    collector_number: row.get(6)?,
                    set_name: row.get(7)?,
                    rarity: row.get(8)?,
                    mana_cost: row.get(9)?,
                    type_line: row.get(10)?,
                    image_url: row.get(11)?,
                    image_small: row.get(12)?,
                    desired_quantity: row.get(13)?,
                    preferred_language: row.get(14)?,
                    preferred_finish: row.get(15)?,
                    condition_target: row.get(16)?,
                    estimated_price_eur: row.get(17)?,
                    estimated_price_usd: row.get(18)?,
                    notes: row.get(19)?,
                    created_at: row.get(20)?,
                    updated_at: row.get(21)?,
                })
            },
        )
        .map_err(|e| match e {
            rusqlite::Error::QueryReturnedNoRows => {
                AppError::NotFound(format!("Wishlist item {id} not found"))
            }
            _ => AppError::Database(e),
        })
    }

    pub fn update_wishlist_item(
        &self,
        id: &str,
        quantity: i64,
        notes: Option<String>,
    ) -> AppResult<WishlistItem> {
        if quantity <= 0 {
            return Err(AppError::Validation(
                "desired_quantity must be greater than zero".to_string(),
            ));
        }
        let now = Utc::now().to_rfc3339();
        let conn = self.conn.lock().unwrap();
        let rows = conn.execute(
            "UPDATE wishlist_items SET desired_quantity = ?1, notes = COALESCE(?2, notes), updated_at = ?3 WHERE id = ?4",
            params![quantity, notes, now, id],
        )?;
        if rows == 0 {
            return Err(AppError::NotFound(format!("Wishlist item {id} not found")));
        }
        drop(conn);
        self.get_wishlist_item_by_id(id)
    }

    pub fn delete_wishlist_item(&self, id: &str) -> AppResult<()> {
        let conn = self.conn.lock().unwrap();
        let rows = conn.execute("DELETE FROM wishlist_items WHERE id = ?1", params![id])?;
        if rows == 0 {
            return Err(AppError::NotFound(format!("Wishlist item {id} not found")));
        }
        Ok(())
    }

    pub fn edit_wishlist_item(&self, id: &str, input: UpdateWishlistInput) -> AppResult<()> {
        if input.desired_quantity <= 0 {
            return Err(AppError::Validation(
                "La quantità deve essere positiva.".into(),
            ));
        }
        let conn = self.conn.lock().unwrap();
        let rows = conn.execute(
            "UPDATE wishlist_items SET desired_quantity = ?1,
                preferred_language = COALESCE(LOWER(?2), preferred_language),
                preferred_finish = COALESCE(LOWER(?3), preferred_finish),
                condition_target = COALESCE(UPPER(?4), condition_target),
                notes = ?5, updated_at = ?6 WHERE id = ?7",
            params![
                input.desired_quantity,
                input.preferred_language,
                input.preferred_finish,
                input.condition_target,
                input.notes,
                Utc::now().to_rfc3339(),
                id
            ],
        )?;
        if rows == 0 {
            return Err(AppError::NotFound(
                "Carta non trovata nella wishlist.".into(),
            ));
        }
        Ok(())
    }

    pub fn move_wishlist_to_inventory(
        &self,
        wishlist_id: &str,
        input: AddScryfallCardInput,
    ) -> AppResult<InventoryItemDetail> {
        let mut conn = self.conn.lock().unwrap();
        let tx = conn.transaction()?;
        let current_wish_qty: Option<i64> = tx
            .query_row(
                "SELECT desired_quantity FROM wishlist_items WHERE id = ?1",
                params![wishlist_id],
                |row| row.get(0),
            )
            .optional()?;

        if let Some(wish_qty) = current_wish_qty {
            let quantity = input.quantity;
            let added_item = Self::add_scryfall_card_in_transaction(&tx, input, None)?
                .ok_or_else(|| AppError::Internal("Missing inserted inventory item".into()))?;
            if wish_qty <= quantity {
                tx.execute(
                    "DELETE FROM wishlist_items WHERE id = ?1",
                    params![wishlist_id],
                )?;
            } else {
                let now = Utc::now().to_rfc3339();
                let remaining = wish_qty - quantity;
                tx.execute(
                    "UPDATE wishlist_items SET desired_quantity = ?1, updated_at = ?2 WHERE id = ?3",
                    params![remaining, now, wishlist_id],
                )?;
            }
            tx.commit()?;
            return Ok(added_item);
        }
        Err(AppError::NotFound(
            "Carta non trovata nella wishlist.".into(),
        ))
    }
}

fn map_inventory_item_row(row: &rusqlite::Row) -> rusqlite::Result<InventoryItemDetail> {
    let col_ids_str: Option<String> = row.get(28)?;
    let collection_ids = col_ids_str
        .map(|s| s.split(',').map(|id| id.to_string()).collect())
        .unwrap_or_default();

    let colors_str: Option<String> = row.get(36)?;
    let colors: Vec<String> = colors_str
        .as_deref()
        .and_then(|s| serde_json::from_str(s).ok())
        .unwrap_or_default();

    let id_str: Option<String> = row.get(37)?;
    let color_identity: Vec<String> = id_str
        .as_deref()
        .and_then(|s| serde_json::from_str(s).ok())
        .unwrap_or_default();

    Ok(InventoryItemDetail {
        id: row.get(0)?,
        printing_id: row.get(1)?,
        card_id: row.get(2)?,
        scryfall_id: row.get(3)?,
        card_name: row.get(4)?,
        printed_name: row.get(5)?,
        set_code: row.get(6)?,
        collector_number: row.get(7)?,
        set_name: row.get(8)?,
        rarity: row.get(9)?,
        mana_cost: row.get(10)?,
        image_url: row.get(11)?,
        image_small: row.get(12)?,
        image_art_crop: row.get(13)?,
        card_faces: row.get(14)?,
        image_status: row.get(15)?,
        local_image_path: None,
        quantity: row.get(16)?,
        language: row.get(17)?,
        finish: row.get(18)?,
        condition: row.get(19)?,
        acquisition_date: row.get(20)?,
        purchase_price: row.get(21)?,
        currency: row.get(22)?,
        location_id: row.get(23)?,
        location_name: row.get(24)?,
        notes: row.get(25)?,
        created_at: row.get(26)?,
        updated_at: row.get(27)?,
        collection_ids,
        type_line: row.get(29)?,
        price_eur: row.get(30)?,
        price_usd: row.get(31)?,
        cmc: row.get(32)?,
        power: row.get(33)?,
        toughness: row.get(34)?,
        loyalty: row.get(35)?,
        colors,
        color_identity,
        oracle_text: row.get(38)?,
        artist: row.get(39)?,
        edhrec_rank: row.get(40)?,
    })
}

fn tokenize_scryfall_query(query: &str) -> Vec<String> {
    let mut tokens = Vec::new();
    let mut current = String::new();
    let mut in_quotes = false;
    for ch in query.chars() {
        if ch == '"' {
            in_quotes = !in_quotes;
        } else if ch.is_whitespace() && !in_quotes {
            if !current.trim().is_empty() {
                tokens.push(current.trim().to_string());
                current.clear();
            }
        } else {
            current.push(ch);
        }
    }
    if !current.trim().is_empty() {
        tokens.push(current.trim().to_string());
    }
    tokens
}

fn parse_color_token_into(
    token: &str,
    default_mode: &str,
    colors: &mut Vec<String>,
    mode: &mut String,
) {
    let lower = token.to_lowercase();
    match lower.as_str() {
        "c" | "colorless" => {
            colors.clear();
            *mode = "colorless".to_string();
        }
        "white" | "w" => {
            colors.push("W".to_string());
            *mode = default_mode.to_string();
        }
        "blue" | "u" => {
            colors.push("U".to_string());
            *mode = default_mode.to_string();
        }
        "black" | "b" => {
            colors.push("B".to_string());
            *mode = default_mode.to_string();
        }
        "red" | "r" => {
            colors.push("R".to_string());
            *mode = default_mode.to_string();
        }
        "green" | "g" => {
            colors.push("G".to_string());
            *mode = default_mode.to_string();
        }
        "azorius" => {
            colors.extend(vec!["W".to_string(), "U".to_string()]);
            *mode = default_mode.to_string();
        }
        "dimir" => {
            colors.extend(vec!["U".to_string(), "B".to_string()]);
            *mode = default_mode.to_string();
        }
        "rakdos" => {
            colors.extend(vec!["B".to_string(), "R".to_string()]);
            *mode = default_mode.to_string();
        }
        "gruul" => {
            colors.extend(vec!["R".to_string(), "G".to_string()]);
            *mode = default_mode.to_string();
        }
        "selesnya" => {
            colors.extend(vec!["W".to_string(), "G".to_string()]);
            *mode = default_mode.to_string();
        }
        "orzhov" => {
            colors.extend(vec!["W".to_string(), "B".to_string()]);
            *mode = default_mode.to_string();
        }
        "izzet" => {
            colors.extend(vec!["U".to_string(), "R".to_string()]);
            *mode = default_mode.to_string();
        }
        "golgari" => {
            colors.extend(vec!["B".to_string(), "G".to_string()]);
            *mode = default_mode.to_string();
        }
        "boros" => {
            colors.extend(vec!["W".to_string(), "R".to_string()]);
            *mode = default_mode.to_string();
        }
        "simic" => {
            colors.extend(vec!["U".to_string(), "G".to_string()]);
            *mode = default_mode.to_string();
        }
        "esper" => {
            colors.extend(vec!["W".to_string(), "U".to_string(), "B".to_string()]);
            *mode = default_mode.to_string();
        }
        "grixis" => {
            colors.extend(vec!["U".to_string(), "B".to_string(), "R".to_string()]);
            *mode = default_mode.to_string();
        }
        "jund" => {
            colors.extend(vec!["B".to_string(), "R".to_string(), "G".to_string()]);
            *mode = default_mode.to_string();
        }
        "naya" => {
            colors.extend(vec!["W".to_string(), "R".to_string(), "G".to_string()]);
            *mode = default_mode.to_string();
        }
        "bant" => {
            colors.extend(vec!["W".to_string(), "U".to_string(), "G".to_string()]);
            *mode = default_mode.to_string();
        }
        "abzan" => {
            colors.extend(vec!["W".to_string(), "B".to_string(), "G".to_string()]);
            *mode = default_mode.to_string();
        }
        "jeskai" => {
            colors.extend(vec!["W".to_string(), "U".to_string(), "R".to_string()]);
            *mode = default_mode.to_string();
        }
        "sultai" => {
            colors.extend(vec!["U".to_string(), "B".to_string(), "G".to_string()]);
            *mode = default_mode.to_string();
        }
        "mardu" => {
            colors.extend(vec!["W".to_string(), "B".to_string(), "R".to_string()]);
            *mode = default_mode.to_string();
        }
        "temur" => {
            colors.extend(vec!["U".to_string(), "R".to_string(), "G".to_string()]);
            *mode = default_mode.to_string();
        }
        other => {
            for ch in other.chars() {
                match ch {
                    'w' => colors.push("W".to_string()),
                    'u' => colors.push("U".to_string()),
                    'b' => colors.push("B".to_string()),
                    'r' => colors.push("R".to_string()),
                    'g' => colors.push("G".to_string()),
                    'c' => {
                        colors.clear();
                        *mode = "colorless".to_string();
                        return;
                    }
                    _ => {}
                }
            }
            *mode = default_mode.to_string();
        }
    }
}

fn parse_op_num(token: &str, prefixes: &[&str]) -> Option<(String, String)> {
    for prefix in prefixes {
        if let Some(rest) = token.strip_prefix(prefix) {
            for op in &[">=", "<=", "!=", "=", ">", "<", ":"] {
                if let Some(val) = rest.strip_prefix(op) {
                    let standard_op = match *op {
                        ":" | "=" => "=",
                        ">=" => ">=",
                        "<=" => "<=",
                        ">" => ">",
                        "<" => "<",
                        "!=" => "!=",
                        _ => "=",
                    };
                    return Some((standard_op.to_string(), val.trim().to_string()));
                }
            }
        }
    }
    None
}

fn move_copies_tx(tx: &rusqlite::Transaction, input: &MoveCopiesInput) -> AppResult<()> {
    if input.quantity <= 0 {
        return Err(AppError::Validation(
            "Quantity to move must be greater than zero".to_string(),
        ));
    }

    let now = Utc::now().to_rfc3339();

    // 1. Check inventory item exists and get total owned quantity
    let total_owned_qty: i64 = tx
        .query_row(
            "SELECT quantity FROM inventory_items WHERE id = ?1",
            params![input.inventory_item_id],
            |row| row.get(0),
        )
        .map_err(|e| match e {
            rusqlite::Error::QueryReturnedNoRows => AppError::NotFound(format!(
                "Inventory item {} not found",
                input.inventory_item_id
            )),
            _ => AppError::Database(e),
        })?;

    // 2. Query currently allocated total across all boxes for this item
    let current_allocated_total: i64 = tx.query_row(
        "SELECT COALESCE(SUM(quantity), 0) FROM storage_allocations WHERE inventory_item_id = ?1",
        params![input.inventory_item_id],
        |row| row.get(0),
    )?;

    // 3. Handle SOURCE (from_box_id or unassigned)
    if let Some(ref from_box) = input.from_box_id {
        let current_from_alloc: Option<(String, i64)> = tx
            .query_row(
                "SELECT id, quantity FROM storage_allocations WHERE inventory_item_id = ?1 AND location_id = ?2",
                params![input.inventory_item_id, from_box],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .optional()?;

        match current_from_alloc {
            Some((from_alloc_id, alloc_qty)) => {
                if alloc_qty < input.quantity {
                    return Err(AppError::Validation(format!(
                        "Source box only contains {alloc_qty} copies, cannot move {}",
                        input.quantity
                    )));
                }
                if alloc_qty == input.quantity {
                    tx.execute(
                        "DELETE FROM storage_allocations WHERE id = ?1",
                        params![from_alloc_id],
                    )?;
                } else {
                    tx.execute(
                        "UPDATE storage_allocations SET quantity = ?1, updated_at = ?2 WHERE id = ?3",
                        params![alloc_qty - input.quantity, now, from_alloc_id],
                    )?;
                }
            }
            None => {
                return Err(AppError::NotFound(format!(
                    "No allocation found in source box {from_box} for this card"
                )));
            }
        }
    } else {
        // Moving from unassigned: check available unassigned copies
        let unassigned_qty = total_owned_qty - current_allocated_total;
        if unassigned_qty < input.quantity {
            return Err(AppError::Validation(format!(
                "Only {unassigned_qty} unassigned copies available, cannot allocate {}",
                input.quantity
            )));
        }
    }

    // 4. Handle DESTINATION (to_box_id or unassign)
    if let Some(ref to_box) = input.to_box_id {
        // Verify destination box exists
        let box_exists: bool = tx
            .query_row(
                "SELECT COUNT(*) FROM locations WHERE id = ?1",
                params![to_box],
                |row| row.get::<_, i64>(0),
            )
            .map(|c| c > 0)?;

        if !box_exists {
            return Err(AppError::NotFound(format!(
                "Destination box {to_box} not found"
            )));
        }

        // Check if allocation already exists in destination box
        let existing_target_alloc: Option<(String, i64)> = tx
            .query_row(
                "SELECT id, quantity FROM storage_allocations WHERE inventory_item_id = ?1 AND location_id = ?2",
                params![input.inventory_item_id, to_box],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .optional()?;

        if let Some((target_alloc_id, current_target_qty)) = existing_target_alloc {
            tx.execute(
                "UPDATE storage_allocations SET quantity = ?1, updated_at = ?2 WHERE id = ?3",
                params![current_target_qty + input.quantity, now, target_alloc_id],
            )?;
        } else {
            let new_alloc_id = Uuid::new_v4().to_string();
            tx.execute(
                "INSERT INTO storage_allocations (id, inventory_item_id, location_id, quantity, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
                params![
                    new_alloc_id,
                    input.inventory_item_id,
                    to_box,
                    input.quantity,
                    now,
                    now
                ],
            )?;
        }
    }

    // 5. Final validation of invariant: sum of allocations must not exceed total owned
    let final_allocated: i64 = tx.query_row(
        "SELECT COALESCE(SUM(quantity), 0) FROM storage_allocations WHERE inventory_item_id = ?1",
        params![input.inventory_item_id],
        |row| row.get(0),
    )?;

    if final_allocated > total_owned_qty {
        return Err(AppError::Validation(format!(
            "Allocated quantity ({final_allocated}) cannot exceed total owned quantity ({total_owned_qty})"
        )));
    }

    let single_location: Option<String> = if final_allocated == total_owned_qty {
        tx.query_row("SELECT CASE WHEN COUNT(*) = 1 THEN MIN(location_id) END FROM storage_allocations WHERE inventory_item_id = ?1", [&input.inventory_item_id], |row| row.get(0))?
    } else {
        None
    };
    tx.execute(
        "UPDATE inventory_items SET location_id = ?2, updated_at = ?3 WHERE id = ?1",
        params![input.inventory_item_id, single_location, now],
    )?;

    Ok(())
}

// ============================================================================
// Card Availability, Loans & Assignments (Phase 1)
// ============================================================================

impl Database {
    pub fn get_card_availability(
        &self,
        inventory_item_id: &str,
    ) -> AppResult<CardAvailabilityDetail> {
        let conn = self.conn.lock().unwrap();
        Self::fetch_availability_detail(&conn, inventory_item_id)
    }

    pub fn get_availability_by_printing(
        &self,
        printing_id: &str,
    ) -> AppResult<Vec<CardAvailabilityDetail>> {
        let conn = self.conn.lock().unwrap();
        let mut stmt = conn.prepare(
            "SELECT id FROM inventory_items WHERE printing_id = ?1 ORDER BY created_at ASC",
        )?;
        let item_ids: Vec<String> = stmt
            .query_map([printing_id], |row| row.get(0))?
            .filter_map(Result::ok)
            .collect();
        let mut details = Vec::new();
        for id in item_ids {
            if let Ok(detail) = Self::fetch_availability_detail(&conn, &id) {
                details.push(detail);
            }
        }
        Ok(details)
    }

    pub fn get_availability_by_scryfall_id(
        &self,
        scryfall_id: &str,
    ) -> AppResult<Vec<CardAvailabilityDetail>> {
        let conn = self.conn.lock().unwrap();
        let mut stmt = conn.prepare(
            "SELECT DISTINCT ii.id FROM inventory_items ii
             JOIN printings p ON ii.printing_id = p.id
             WHERE p.scryfall_id = ?1
             ORDER BY ii.created_at ASC",
        )?;
        let item_ids: Vec<String> = stmt
            .query_map([scryfall_id], |row| row.get(0))?
            .filter_map(Result::ok)
            .collect();
        let mut details = Vec::new();
        for id in item_ids {
            if let Ok(detail) = Self::fetch_availability_detail(&conn, &id) {
                details.push(detail);
            }
        }
        Ok(details)
    }

    fn fetch_availability_detail(
        conn: &rusqlite::Connection,
        inventory_item_id: &str,
    ) -> AppResult<CardAvailabilityDetail> {
        type AvailabilityDetailRow = (
            String,
            Option<String>,
            String,
            Option<String>,
            String,
            String,
            String,
            String,
            String,
            Option<String>,
            i64,
        );
        let (
            printing_id,
            scryfall_id,
            card_name,
            printed_name,
            set_code,
            collector_number,
            language,
            finish,
            condition,
            location_name,
            total_quantity,
        ): AvailabilityDetailRow = conn
            .query_row(
                r#"
            SELECT 
                ii.printing_id,
                p.scryfall_id,
                c.name as card_name,
                COALESCE(p.printed_name, c.name) as printed_name,
                p.set_code,
                p.collector_number,
                ii.language,
                ii.finish,
                ii.condition,
                l.name as location_name,
                ii.quantity as total_quantity
            FROM inventory_items ii
            JOIN printings p ON ii.printing_id = p.id
            JOIN cards c ON p.card_id = c.id
            LEFT JOIN locations l ON ii.location_id = l.id
            WHERE ii.id = ?1
            "#,
                [inventory_item_id],
                |row| {
                    Ok((
                        row.get(0)?,
                        row.get(1)?,
                        row.get(2)?,
                        row.get(3)?,
                        row.get(4)?,
                        row.get(5)?,
                        row.get(6)?,
                        row.get(7)?,
                        row.get(8)?,
                        row.get(9)?,
                        row.get(10)?,
                    ))
                },
            )
            .map_err(|e| AppError::NotFound(format!("Inventory item not found: {e}")))?;

        let mut stmt = conn.prepare(
            r#"
            SELECT id, inventory_item_id, quantity, active_quantity, assignment_type, recipient, destination, notes, status, assigned_at, updated_at
            FROM card_assignments
            WHERE inventory_item_id = ?1 AND status != 'returned'
            ORDER BY assigned_at DESC
            "#
        )?;
        let active_assignments: Vec<CardAssignment> = stmt
            .query_map([inventory_item_id], |row| {
                Ok(CardAssignment {
                    id: row.get(0)?,
                    inventory_item_id: row.get(1)?,
                    quantity: row.get(2)?,
                    active_quantity: row.get(3)?,
                    assignment_type: row.get(4)?,
                    recipient: row.get(5)?,
                    destination: row.get(6)?,
                    notes: row.get(7)?,
                    status: row.get(8)?,
                    assigned_at: row.get(9)?,
                    updated_at: row.get(10)?,
                })
            })?
            .filter_map(Result::ok)
            .collect();

        let assigned_quantity: i64 = active_assignments.iter().map(|a| a.active_quantity).sum();
        let available_quantity = (total_quantity - assigned_quantity).max(0);

        let mut stmt_events = conn.prepare(
            r#"
            SELECT id, assignment_id, inventory_item_id, event_type, quantity, recipient, destination, assignment_type, notes, created_at
            FROM card_assignment_events
            WHERE inventory_item_id = ?1
            ORDER BY created_at DESC
            "#
        )?;
        let history: Vec<CardAssignmentEvent> = stmt_events
            .query_map([inventory_item_id], |row| {
                Ok(CardAssignmentEvent {
                    id: row.get(0)?,
                    assignment_id: row.get(1)?,
                    inventory_item_id: row.get(2)?,
                    event_type: row.get(3)?,
                    quantity: row.get(4)?,
                    recipient: row.get(5)?,
                    destination: row.get(6)?,
                    assignment_type: row.get(7)?,
                    notes: row.get(8)?,
                    created_at: row.get(9)?,
                })
            })?
            .filter_map(Result::ok)
            .collect();

        Ok(CardAvailabilityDetail {
            inventory_item_id: inventory_item_id.to_string(),
            printing_id,
            scryfall_id,
            card_name,
            printed_name,
            set_code,
            collector_number,
            language,
            finish,
            condition,
            location_name,
            total_quantity,
            assigned_quantity,
            available_quantity,
            active_assignments,
            history,
        })
    }

    pub fn create_card_assignment(
        &self,
        input: CreateAssignmentInput,
    ) -> AppResult<CardAvailabilityDetail> {
        let recipient = input.recipient.trim();
        if recipient.is_empty() {
            return Err(AppError::Validation(
                "Recipient name cannot be empty".to_string(),
            ));
        }
        if input.quantity <= 0 {
            return Err(AppError::Validation(
                "Quantity must be greater than zero".to_string(),
            ));
        }
        let assignment_type = match input.assignment_type.as_str() {
            "personal" | "loan" | "deck" | "other" => input.assignment_type.clone(),
            _ => "loan".to_string(),
        };

        let mut conn = self.conn.lock().unwrap();
        let tx = conn.transaction()?;

        let total_owned: i64 = tx
            .query_row(
                "SELECT quantity FROM inventory_items WHERE id = ?1",
                [&input.inventory_item_id],
                |row| row.get(0),
            )
            .map_err(|e| AppError::NotFound(format!("Inventory item not found: {e}")))?;

        let current_assigned: i64 = tx.query_row(
            "SELECT COALESCE(SUM(active_quantity), 0) FROM card_assignments WHERE inventory_item_id = ?1 AND status != 'returned'",
            [&input.inventory_item_id],
            |row| row.get(0),
        )?;

        let available = total_owned - current_assigned;
        if input.quantity > available {
            return Err(AppError::Validation(format!(
                "Quantità richiesta ({}) superiore alle copie disponibili ({})",
                input.quantity, available
            )));
        }

        let now = chrono::Utc::now().to_rfc3339();
        let aid = uuid::Uuid::new_v4().to_string();
        let eid = uuid::Uuid::new_v4().to_string();

        tx.execute(
            r#"
            INSERT INTO card_assignments 
            (id, inventory_item_id, quantity, active_quantity, assignment_type, recipient, destination, notes, status, assigned_at, updated_at)
            VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, 'active', ?9, ?10)
            "#,
            rusqlite::params![
                aid,
                input.inventory_item_id,
                input.quantity,
                input.quantity,
                assignment_type,
                recipient,
                input.destination.as_deref().map(str::trim),
                input.notes.as_deref().map(str::trim),
                now,
                now,
            ],
        )?;

        tx.execute(
            r#"
            INSERT INTO card_assignment_events
            (id, assignment_id, inventory_item_id, event_type, quantity, recipient, destination, assignment_type, notes, created_at)
            VALUES (?1, ?2, ?3, 'assigned', ?4, ?5, ?6, ?7, ?8, ?9)
            "#,
            rusqlite::params![
                eid,
                aid,
                input.inventory_item_id,
                input.quantity,
                recipient,
                input.destination.as_deref().map(str::trim),
                assignment_type,
                input.notes.as_deref().map(str::trim),
                now,
            ],
        )?;

        tx.commit()?;
        Self::fetch_availability_detail(&conn, &input.inventory_item_id)
    }

    pub fn return_card_assignment(
        &self,
        input: ReturnAssignmentInput,
    ) -> AppResult<CardAvailabilityDetail> {
        if input.quantity <= 0 {
            return Err(AppError::Validation(
                "Quantity to return must be greater than zero".to_string(),
            ));
        }

        let mut conn = self.conn.lock().unwrap();
        let tx = conn.transaction()?;

        let (inventory_item_id, active_quantity, recipient, destination, assignment_type): (String, i64, String, Option<String>, String) = tx.query_row(
            "SELECT inventory_item_id, active_quantity, recipient, destination, assignment_type FROM card_assignments WHERE id = ?1",
            [&input.assignment_id],
            |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?, row.get(4)?)),
        ).map_err(|e| AppError::NotFound(format!("Assignment not found: {e}")))?;

        if input.quantity > active_quantity {
            return Err(AppError::Validation(format!(
                "Quantità da restituire ({}) superiore alle copie ancora assegnate ({})",
                input.quantity, active_quantity
            )));
        }

        let new_active = active_quantity - input.quantity;
        let new_status = if new_active == 0 {
            "returned"
        } else {
            "partially_returned"
        };
        let event_type = if new_active == 0 {
            "returned"
        } else {
            "partial_return"
        };
        let now = chrono::Utc::now().to_rfc3339();
        let eid = uuid::Uuid::new_v4().to_string();

        tx.execute(
            "UPDATE card_assignments SET active_quantity = ?1, status = ?2, updated_at = ?3 WHERE id = ?4",
            rusqlite::params![new_active, new_status, now, input.assignment_id],
        )?;

        tx.execute(
            r#"
            INSERT INTO card_assignment_events
            (id, assignment_id, inventory_item_id, event_type, quantity, recipient, destination, assignment_type, notes, created_at)
            VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)
            "#,
            rusqlite::params![
                eid,
                input.assignment_id,
                inventory_item_id,
                event_type,
                input.quantity,
                recipient,
                destination,
                assignment_type,
                input.notes.as_deref().map(str::trim),
                now,
            ],
        )?;

        tx.commit()?;
        Self::fetch_availability_detail(&conn, &inventory_item_id)
    }
}
