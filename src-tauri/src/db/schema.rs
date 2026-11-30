pub const CREATE_MIGRATIONS_TABLE: &str = r#"
CREATE TABLE IF NOT EXISTS schema_migrations (
    version INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    applied_at TEXT NOT NULL
);
"#;

pub const MIGRATION_001_INITIAL_SCHEMA: &str = r#"
-- Canonical Card Identity
CREATE TABLE IF NOT EXISTS cards (
    id TEXT PRIMARY KEY,
    oracle_id TEXT,
    name TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_cards_name ON cards(name);
CREATE INDEX IF NOT EXISTS idx_cards_oracle_id ON cards(oracle_id);

-- Specific Printed Versions
CREATE TABLE IF NOT EXISTS printings (
    id TEXT PRIMARY KEY,
    card_id TEXT NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
    scryfall_id TEXT,
    set_code TEXT NOT NULL,
    collector_number TEXT NOT NULL,
    set_name TEXT NOT NULL,
    release_date TEXT,
    layout TEXT NOT NULL DEFAULT 'normal',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    CONSTRAINT uq_printings_set_collector UNIQUE (set_code, collector_number)
);

CREATE INDEX IF NOT EXISTS idx_printings_card_id ON printings(card_id);
CREATE INDEX IF NOT EXISTS idx_printings_set_code ON printings(set_code);
CREATE INDEX IF NOT EXISTS idx_printings_scryfall_id ON printings(scryfall_id);

-- Physical Storage Locations
CREATE TABLE IF NOT EXISTS locations (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    location_type TEXT NOT NULL,
    parent_id TEXT REFERENCES locations(id) ON DELETE SET NULL,
    description TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_locations_parent_id ON locations(parent_id);

-- Physical Inventory Copies Owned by User
CREATE TABLE IF NOT EXISTS inventory_items (
    id TEXT PRIMARY KEY,
    printing_id TEXT NOT NULL REFERENCES printings(id) ON DELETE RESTRICT,
    quantity INTEGER NOT NULL CHECK (quantity >= 0),
    language TEXT NOT NULL DEFAULT 'en',
    finish TEXT NOT NULL DEFAULT 'nonfoil',
    condition TEXT NOT NULL DEFAULT 'NM',
    acquisition_date TEXT,
    purchase_price INTEGER,
    currency TEXT NOT NULL DEFAULT 'EUR',
    location_id TEXT REFERENCES locations(id) ON DELETE SET NULL,
    notes TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_inventory_printing_id ON inventory_items(printing_id);
CREATE INDEX IF NOT EXISTS idx_inventory_location_id ON inventory_items(location_id);
CREATE INDEX IF NOT EXISTS idx_inventory_condition ON inventory_items(condition);
CREATE INDEX IF NOT EXISTS idx_inventory_finish ON inventory_items(finish);

-- User-Created Virtual Collections
CREATE TABLE IF NOT EXISTS collections (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL UNIQUE,
    description TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_collections_name ON collections(name);

-- Many-to-Many Relationship Between Inventory Items and Virtual Collections
CREATE TABLE IF NOT EXISTS collection_items (
    id TEXT PRIMARY KEY,
    inventory_item_id TEXT NOT NULL REFERENCES inventory_items(id) ON DELETE CASCADE,
    collection_id TEXT NOT NULL REFERENCES collections(id) ON DELETE CASCADE,
    assigned_at TEXT NOT NULL,
    CONSTRAINT uq_collection_inventory UNIQUE (collection_id, inventory_item_id)
);

CREATE INDEX IF NOT EXISTS idx_col_items_inventory ON collection_items(inventory_item_id);
CREATE INDEX IF NOT EXISTS idx_col_items_collection ON collection_items(collection_id);
"#;

pub const MIGRATION_002_SCRYFALL_CACHE: &str = r#"
-- Persistent Scryfall Card & Printing Cache
CREATE TABLE IF NOT EXISTS scryfall_cache (
    scryfall_id TEXT PRIMARY KEY,
    oracle_id TEXT,
    name TEXT NOT NULL,
    name_normalized TEXT NOT NULL,
    set_code TEXT NOT NULL,
    collector_number TEXT NOT NULL,
    set_name TEXT NOT NULL,
    released_at TEXT,
    rarity TEXT NOT NULL,
    mana_cost TEXT,
    type_line TEXT,
    colors TEXT,
    image_small TEXT,
    image_normal TEXT,
    image_large TEXT,
    image_art_crop TEXT,
    finishes TEXT NOT NULL,
    price_eur INTEGER,
    price_eur_foil INTEGER,
    raw_json TEXT NOT NULL,
    cached_at TEXT NOT NULL,
    expires_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_scryfall_cache_name_norm ON scryfall_cache(name_normalized);
CREATE INDEX IF NOT EXISTS idx_scryfall_cache_oracle_id ON scryfall_cache(oracle_id);
CREATE INDEX IF NOT EXISTS idx_scryfall_cache_set_num ON scryfall_cache(set_code, collector_number);

-- Extend printings with cached visual & metadata columns
ALTER TABLE printings ADD COLUMN rarity TEXT;
ALTER TABLE printings ADD COLUMN mana_cost TEXT;
ALTER TABLE printings ADD COLUMN type_line TEXT;
ALTER TABLE printings ADD COLUMN image_url TEXT;
ALTER TABLE printings ADD COLUMN price_eur INTEGER;
"#;

pub const MIGRATION_003_IMAGE_METADATA_AND_SYNC: &str = r#"
-- Table for tracking synchronized oracle printing sets
CREATE TABLE IF NOT EXISTS scryfall_oracle_sync (
    oracle_id TEXT PRIMARY KEY,
    synced_at TEXT NOT NULL,
    total_printings INTEGER NOT NULL
);

-- Extend printings with full image metadata, face data and status
ALTER TABLE printings ADD COLUMN image_small TEXT;
ALTER TABLE printings ADD COLUMN image_art_crop TEXT;
ALTER TABLE printings ADD COLUMN image_status TEXT DEFAULT 'available';
ALTER TABLE printings ADD COLUMN card_faces TEXT;

-- Table for tracking disk-cached card images
CREATE TABLE IF NOT EXISTS local_image_cache (
    scryfall_id TEXT NOT NULL,
    image_size TEXT NOT NULL,
    local_path TEXT NOT NULL,
    file_size_bytes INTEGER NOT NULL,
    cached_at TEXT NOT NULL,
    PRIMARY KEY (scryfall_id, image_size)
);

CREATE INDEX IF NOT EXISTS idx_local_image_cache_id ON local_image_cache(scryfall_id);
"#;

pub const MIGRATION_004_MULTILINGUAL_SUPPORT: &str = r#"
-- Recreate printings table with lang and printed_name and UNIQUE(set_code, collector_number, lang)
CREATE TABLE IF NOT EXISTS printings_multilingual (
    id TEXT PRIMARY KEY,
    card_id TEXT NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
    scryfall_id TEXT,
    set_code TEXT NOT NULL,
    collector_number TEXT NOT NULL,
    set_name TEXT NOT NULL,
    release_date TEXT,
    layout TEXT NOT NULL DEFAULT 'normal',
    rarity TEXT,
    mana_cost TEXT,
    type_line TEXT,
    image_url TEXT,
    price_eur INTEGER,
    image_small TEXT,
    image_art_crop TEXT,
    image_status TEXT DEFAULT 'available',
    card_faces TEXT,
    lang TEXT NOT NULL DEFAULT 'en',
    printed_name TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    CONSTRAINT uq_printings_set_collector_lang UNIQUE (set_code, collector_number, lang)
);

INSERT INTO printings_multilingual (
    id, card_id, scryfall_id, set_code, collector_number, set_name,
    release_date, layout, rarity, mana_cost, type_line, image_url,
    price_eur, image_small, image_art_crop, image_status, card_faces,
    lang, printed_name, created_at, updated_at
)
SELECT 
    id, card_id, scryfall_id, set_code, collector_number, set_name,
    release_date, layout, rarity, mana_cost, type_line, image_url,
    price_eur, image_small, image_art_crop, image_status, card_faces,
    'en', NULL, created_at, updated_at
FROM printings;

DROP TABLE printings;
ALTER TABLE printings_multilingual RENAME TO printings;

CREATE INDEX IF NOT EXISTS idx_printings_card_id ON printings(card_id);
CREATE INDEX IF NOT EXISTS idx_printings_set_code ON printings(set_code);
CREATE INDEX IF NOT EXISTS idx_printings_scryfall_id ON printings(scryfall_id);
CREATE INDEX IF NOT EXISTS idx_printings_lang ON printings(lang);
CREATE INDEX IF NOT EXISTS idx_printings_printed_name ON printings(printed_name);

-- Extend scryfall_cache with localized printed name and indexes
ALTER TABLE scryfall_cache ADD COLUMN lang TEXT NOT NULL DEFAULT 'en';
ALTER TABLE scryfall_cache ADD COLUMN printed_name TEXT;
ALTER TABLE scryfall_cache ADD COLUMN printed_name_normalized TEXT;

CREATE INDEX IF NOT EXISTS idx_scryfall_cache_printed_name ON scryfall_cache(printed_name_normalized);
CREATE INDEX IF NOT EXISTS idx_scryfall_cache_lang ON scryfall_cache(lang);

-- Add printed_name to inventory_items
ALTER TABLE inventory_items ADD COLUMN printed_name TEXT;
"#;

pub const MIGRATION_005_SETS_AND_WISHLIST: &str = r#"
-- Persistent Scryfall Sets Cache
CREATE TABLE IF NOT EXISTS scryfall_sets_cache (
    id TEXT PRIMARY KEY,
    code TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    set_type TEXT NOT NULL,
    released_at TEXT,
    card_count INTEGER NOT NULL DEFAULT 0,
    digital INTEGER NOT NULL DEFAULT 0,
    foil_only INTEGER NOT NULL DEFAULT 0,
    nonfoil_only INTEGER NOT NULL DEFAULT 0,
    scryfall_uri TEXT,
    icon_svg_uri TEXT,
    search_uri TEXT,
    cached_at TEXT NOT NULL,
    expires_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_sets_code ON scryfall_sets_cache(code);
CREATE INDEX IF NOT EXISTS idx_sets_release ON scryfall_sets_cache(released_at);
CREATE INDEX IF NOT EXISTS idx_sets_type ON scryfall_sets_cache(set_type);

-- Persistent Wishlist Items Table
CREATE TABLE IF NOT EXISTS wishlist_items (
    id TEXT PRIMARY KEY,
    scryfall_id TEXT NOT NULL,
    oracle_id TEXT,
    card_name TEXT NOT NULL,
    printed_name TEXT,
    set_code TEXT NOT NULL,
    collector_number TEXT NOT NULL,
    set_name TEXT NOT NULL,
    rarity TEXT,
    mana_cost TEXT,
    type_line TEXT,
    image_url TEXT,
    image_small TEXT,
    desired_quantity INTEGER NOT NULL DEFAULT 1 CHECK (desired_quantity > 0),
    preferred_language TEXT NOT NULL DEFAULT 'en',
    preferred_finish TEXT NOT NULL DEFAULT 'nonfoil',
    condition_target TEXT NOT NULL DEFAULT 'NM',
    estimated_price_eur INTEGER,
    estimated_price_usd INTEGER,
    notes TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_wishlist_scryfall_id ON wishlist_items(scryfall_id);
CREATE INDEX IF NOT EXISTS idx_wishlist_set_num ON wishlist_items(set_code, collector_number);
CREATE INDEX IF NOT EXISTS idx_wishlist_oracle_id ON wishlist_items(oracle_id);
"#;

pub const MIGRATION_006_STORAGE_ALLOCATIONS: &str = r#"
-- Physical Storage Allocations Table (Many-to-Many with Quantities)
CREATE TABLE IF NOT EXISTS storage_allocations (
    id TEXT PRIMARY KEY,
    inventory_item_id TEXT NOT NULL REFERENCES inventory_items(id) ON DELETE CASCADE,
    location_id TEXT NOT NULL REFERENCES locations(id) ON DELETE CASCADE,
    quantity INTEGER NOT NULL CHECK (quantity > 0),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    CONSTRAINT uq_inventory_location UNIQUE (inventory_item_id, location_id)
);

CREATE INDEX IF NOT EXISTS idx_storage_alloc_inventory ON storage_allocations(inventory_item_id);
CREATE INDEX IF NOT EXISTS idx_storage_alloc_location ON storage_allocations(location_id);

-- Migrate any pre-existing 1:1 location records into storage_allocations
INSERT OR IGNORE INTO storage_allocations (id, inventory_item_id, location_id, quantity, created_at, updated_at)
SELECT
    lower(hex(randomblob(16))),
    id,
    location_id,
    quantity,
    created_at,
    updated_at
FROM inventory_items
WHERE location_id IS NOT NULL AND quantity > 0;

-- Extend locations table with color and max capacity columns for visual containers
ALTER TABLE locations ADD COLUMN color TEXT DEFAULT '#6366f1';
ALTER TABLE locations ADD COLUMN max_capacity INTEGER;
"#;

pub const MIGRATION_007_VISUAL_ARTWORK_INDEX: &str = r#"
-- Persistent Scryfall Visual Artwork Index
CREATE TABLE IF NOT EXISTS scryfall_artworks (
    illustration_id TEXT PRIMARY KEY,
    scryfall_id TEXT NOT NULL,
    oracle_id TEXT NOT NULL,
    card_name TEXT NOT NULL,
    card_name_normalized TEXT NOT NULL,
    set_code TEXT NOT NULL,
    collector_number TEXT NOT NULL,
    layout TEXT NOT NULL DEFAULT 'normal',
    image_art_crop_uri TEXT NOT NULL,
    phash_64 INTEGER,
    dhash_h_64 INTEGER,
    dhash_v_64 INTEGER,
    color_signature TEXT,
    is_indexed INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_artworks_oracle ON scryfall_artworks(oracle_id);
CREATE INDEX IF NOT EXISTS idx_artworks_scryfall ON scryfall_artworks(scryfall_id);
CREATE INDEX IF NOT EXISTS idx_artworks_name_norm ON scryfall_artworks(card_name_normalized);
CREATE INDEX IF NOT EXISTS idx_artworks_phash ON scryfall_artworks(phash_64);
CREATE INDEX IF NOT EXISTS idx_artworks_indexed ON scryfall_artworks(is_indexed);

-- Scryfall Bulk Metadata & Catalog Version Tracking
CREATE TABLE IF NOT EXISTS scryfall_bulk_metadata (
    bulk_type TEXT PRIMARY KEY,
    scryfall_bulk_id TEXT NOT NULL,
    updated_at_scryfall TEXT NOT NULL,
    download_uri TEXT NOT NULL,
    compressed_size_bytes INTEGER NOT NULL,
    total_records INTEGER NOT NULL DEFAULT 0,
    indexed_records INTEGER NOT NULL DEFAULT 0,
    last_sync_completed_at TEXT
);
"#;

pub const MIGRATION_008_CARD_SEARCH_METADATA: &str = r#"
-- Extend printings with card search, filtering and sorting metadata
ALTER TABLE printings ADD COLUMN cmc REAL;
ALTER TABLE printings ADD COLUMN power TEXT;
ALTER TABLE printings ADD COLUMN toughness TEXT;
ALTER TABLE printings ADD COLUMN loyalty TEXT;
ALTER TABLE printings ADD COLUMN colors TEXT;
ALTER TABLE printings ADD COLUMN color_identity TEXT;
ALTER TABLE printings ADD COLUMN oracle_text TEXT;
ALTER TABLE printings ADD COLUMN artist TEXT;
ALTER TABLE printings ADD COLUMN price_usd INTEGER;
ALTER TABLE printings ADD COLUMN edhrec_rank INTEGER;

-- Backfill existing printings from scryfall_cache where matching scryfall_id exists
UPDATE printings 
SET 
  cmc = COALESCE(cmc, (SELECT json_extract(raw_json, '$.cmc') FROM scryfall_cache sc WHERE sc.scryfall_id = printings.scryfall_id)),
  power = COALESCE(power, (SELECT json_extract(raw_json, '$.power') FROM scryfall_cache sc WHERE sc.scryfall_id = printings.scryfall_id)),
  toughness = COALESCE(toughness, (SELECT json_extract(raw_json, '$.toughness') FROM scryfall_cache sc WHERE sc.scryfall_id = printings.scryfall_id)),
  loyalty = COALESCE(loyalty, (SELECT json_extract(raw_json, '$.loyalty') FROM scryfall_cache sc WHERE sc.scryfall_id = printings.scryfall_id)),
  colors = COALESCE(colors, (SELECT sc.colors FROM scryfall_cache sc WHERE sc.scryfall_id = printings.scryfall_id)),
  color_identity = COALESCE(color_identity, (SELECT json_extract(raw_json, '$.color_identity') FROM scryfall_cache sc WHERE sc.scryfall_id = printings.scryfall_id)),
  oracle_text = COALESCE(oracle_text, (SELECT json_extract(raw_json, '$.oracle_text') FROM scryfall_cache sc WHERE sc.scryfall_id = printings.scryfall_id)),
  artist = COALESCE(artist, (SELECT json_extract(raw_json, '$.artist') FROM scryfall_cache sc WHERE sc.scryfall_id = printings.scryfall_id)),
  price_usd = COALESCE(price_usd, (SELECT CAST(ROUND(json_extract(raw_json, '$.prices.usd') * 100) AS INTEGER) FROM scryfall_cache sc WHERE sc.scryfall_id = printings.scryfall_id)),
  edhrec_rank = COALESCE(edhrec_rank, (SELECT json_extract(raw_json, '$.edhrec_rank') FROM scryfall_cache sc WHERE sc.scryfall_id = printings.scryfall_id))
WHERE scryfall_id IS NOT NULL;

-- Performance indexes for advanced collection filtering and sorting
CREATE INDEX IF NOT EXISTS idx_printings_type_line ON printings(type_line);
CREATE INDEX IF NOT EXISTS idx_printings_cmc ON printings(cmc);
CREATE INDEX IF NOT EXISTS idx_printings_rarity ON printings(rarity);
CREATE INDEX IF NOT EXISTS idx_printings_price_eur ON printings(price_eur);
CREATE INDEX IF NOT EXISTS idx_printings_price_usd ON printings(price_usd);
"#;

pub const MIGRATION_010_COLLECTION_TOOLS: &str = r#"
CREATE TABLE IF NOT EXISTS decks (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    cards_json TEXT NOT NULL,
    updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS csv_imports (
    id TEXT PRIMARY KEY,
    row_count INTEGER NOT NULL CHECK(row_count > 0)
);
CREATE TABLE IF NOT EXISTS commander_game_changers (
    singleton INTEGER PRIMARY KEY CHECK(singleton = 1),
    data_json TEXT NOT NULL,
    fetched_at INTEGER NOT NULL
);
"#;

pub const MIGRATION_011_WISHLISTS: &str = r#"
CREATE TABLE wishlists (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL COLLATE NOCASE UNIQUE
);
INSERT INTO wishlists (id, name) VALUES ('default', 'Wishlist');
ALTER TABLE wishlist_items ADD COLUMN list_id TEXT NOT NULL DEFAULT 'default'
    REFERENCES wishlists(id) ON DELETE CASCADE;
CREATE INDEX idx_wishlist_list_printing ON wishlist_items(list_id, scryfall_id);
"#;

pub const MIGRATION_012_INVENTORY_CACHE_INDEXES: &str = r#"
CREATE INDEX IF NOT EXISTS idx_scryfall_cache_legacy_print
    ON scryfall_cache(LOWER(set_code), LOWER(collector_number), lang);
CREATE INDEX IF NOT EXISTS idx_scryfall_cache_market_print
    ON scryfall_cache(set_code, collector_number COLLATE NOCASE, lang, name COLLATE NOCASE, cached_at DESC);
"#;

pub const MIGRATION_013_CARD_ASSIGNMENTS: &str = r#"
CREATE TABLE IF NOT EXISTS card_assignments (
    id TEXT PRIMARY KEY,
    inventory_item_id TEXT NOT NULL REFERENCES inventory_items(id) ON DELETE CASCADE,
    quantity INTEGER NOT NULL CHECK (quantity > 0),
    active_quantity INTEGER NOT NULL CHECK (active_quantity >= 0 AND active_quantity <= quantity),
    assignment_type TEXT NOT NULL CHECK (assignment_type IN ('personal', 'loan', 'deck', 'other')),
    recipient TEXT NOT NULL,
    destination TEXT,
    notes TEXT,
    status TEXT NOT NULL CHECK (status IN ('active', 'partially_returned', 'returned')),
    assigned_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_card_assignments_inv ON card_assignments(inventory_item_id);
CREATE INDEX IF NOT EXISTS idx_card_assignments_status ON card_assignments(status);

CREATE TABLE IF NOT EXISTS card_assignment_events (
    id TEXT PRIMARY KEY,
    assignment_id TEXT NOT NULL REFERENCES card_assignments(id) ON DELETE CASCADE,
    inventory_item_id TEXT NOT NULL REFERENCES inventory_items(id) ON DELETE CASCADE,
    event_type TEXT NOT NULL CHECK (event_type IN ('assigned', 'partial_return', 'returned')),
    quantity INTEGER NOT NULL CHECK (quantity > 0),
    recipient TEXT NOT NULL,
    destination TEXT,
    assignment_type TEXT NOT NULL,
    notes TEXT,
    created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_card_assignment_events_inv ON card_assignment_events(inventory_item_id);
CREATE INDEX IF NOT EXISTS idx_card_assignment_events_assign ON card_assignment_events(assignment_id);
"#;

pub const MIGRATION_009_NEURAL_ARTWORK_INDEX: &str = r#"
-- Extend scryfall_artworks with neural vector embedding blob and local image cache path
ALTER TABLE scryfall_artworks ADD COLUMN embedding_blob BLOB;
ALTER TABLE scryfall_artworks ADD COLUMN image_cached_path TEXT;
ALTER TABLE scryfall_artworks ADD COLUMN index_version INTEGER DEFAULT 1;

CREATE INDEX IF NOT EXISTS idx_artworks_index_version ON scryfall_artworks(index_version);

-- Artwork Index Metadata & Version Management for Atomic Activation
CREATE TABLE IF NOT EXISTS artwork_index_metadata (
    version INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    total_artworks INTEGER NOT NULL DEFAULT 0,
    indexed_artworks INTEGER NOT NULL DEFAULT 0,
    has_embeddings INTEGER NOT NULL DEFAULT 0,
    is_active INTEGER NOT NULL DEFAULT 0,
    file_size_bytes INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    activated_at TEXT
);

INSERT OR IGNORE INTO artwork_index_metadata (
    version, name, total_artworks, indexed_artworks, has_embeddings, is_active, file_size_bytes, created_at, activated_at
) VALUES (
    1, 'Default Artwork Index v1',
    (SELECT COUNT(*) FROM scryfall_artworks),
    (SELECT COUNT(*) FROM scryfall_artworks WHERE is_indexed = 1),
    (SELECT COUNT(*) FROM scryfall_artworks WHERE embedding_blob IS NOT NULL),
    1, 0, datetime('now'), datetime('now')
);
"#;

pub const MIGRATION_014_LABS_FOUNDATION: &str = r#"
-- Persistent cache for Commander Spellbook combo queries (isolated from collection mutations)
CREATE TABLE IF NOT EXISTS lab_spellbook_cache (
    cache_key TEXT PRIMARY KEY,
    query_signature TEXT NOT NULL,
    payload_json TEXT NOT NULL,
    source_version TEXT NOT NULL DEFAULT 'commanderspellbook-v1',
    fetched_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_lab_spellbook_expires ON lab_spellbook_cache(expires_at);

-- Bookmarked / curated synergies and combos from Grimorio
CREATE TABLE IF NOT EXISTS lab_synergy_bookmarks (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    verification_tier TEXT NOT NULL CHECK (verification_tier IN ('documented_combo', 'deterministic_synergy', 'heuristic_synergy')),
    interaction_kind TEXT NOT NULL CHECK (interaction_kind IN ('simple_synergy', 'value_engine', 'finite_combo', 'infinite_combo', 'win_condition')),
    source_label TEXT NOT NULL,
    source_url TEXT,
    cards_json TEXT NOT NULL,
    payload_json TEXT NOT NULL,
    notes TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_lab_synergy_bookmarks_tier ON lab_synergy_bookmarks(verification_tier);

-- Configurable Commander Bracket & House Rule Profiles (for Forgia & Grimorio warnings)
CREATE TABLE IF NOT EXISTS lab_forge_profiles (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    bracket INTEGER NOT NULL CHECK (bracket BETWEEN 1 AND 5),
    is_house_rule INTEGER NOT NULL DEFAULT 0 CHECK (is_house_rule IN (0, 1)),
    is_builtin INTEGER NOT NULL DEFAULT 0 CHECK (is_builtin IN (0, 1)),
    rules_json TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

INSERT OR IGNORE INTO lab_forge_profiles (id, name, bracket, is_house_rule, is_builtin, rules_json, created_at, updated_at) VALUES
('official-bracket-1', 'Bracket 1 · Exhibition (Ufficiale)', 1, 0, 1, '{"maxGameChangers":0,"allowMassLandDestruction":false,"allowExtraTurnChains":false,"allowEarlyTwoCardInfinite":false,"allowInfiniteCombos":false,"minExpectedWinTurn":9,"onlyCommonsUncommons":false,"onlyBasicLandsWithExceptions":[],"notes":"Definizione orientativa Wizards: focus su tema e narrazione casual, 0 Game Changers."}', datetime('now'), datetime('now')),
('official-bracket-2', 'Bracket 2 · Core (Ufficiale)', 2, 0, 1, '{"maxGameChangers":0,"allowMassLandDestruction":false,"allowExtraTurnChains":false,"allowEarlyTwoCardInfinite":false,"allowInfiniteCombos":false,"minExpectedWinTurn":8,"onlyCommonsUncommons":false,"onlyBasicLandsWithExceptions":[],"notes":"Livello precon / casual bilanciato: 0 Game Changers, nessuna MLD o chiusura rapida a 2 carte."}', datetime('now'), datetime('now')),
('official-bracket-3', 'Bracket 3 · Upgraded (Ufficiale)', 3, 0, 1, '{"maxGameChangers":3,"allowMassLandDestruction":false,"allowExtraTurnChains":false,"allowEarlyTwoCardInfinite":false,"allowInfiniteCombos":true,"minExpectedWinTurn":6,"onlyCommonsUncommons":false,"onlyBasicLandsWithExceptions":[],"notes":"Mazzi ottimizzati fino a 3 Game Changers; combo tardive tollerate se non chiudono nei primi turni."}', datetime('now'), datetime('now')),
('official-bracket-4', 'Bracket 4 · Optimized (Ufficiale)', 4, 0, 1, '{"maxGameChangers":null,"allowMassLandDestruction":true,"allowExtraTurnChains":true,"allowEarlyTwoCardInfinite":true,"allowInfiniteCombos":true,"minExpectedWinTurn":null,"onlyCommonsUncommons":false,"onlyBasicLandsWithExceptions":[],"notes":"Alta potenza casual senza limiti di Game Changers."}', datetime('now'), datetime('now')),
('official-bracket-5', 'Bracket 5 · cEDH (Ufficiale)', 5, 0, 1, '{"maxGameChangers":null,"allowMassLandDestruction":true,"allowExtraTurnChains":true,"allowEarlyTwoCardInfinite":true,"allowInfiniteCombos":true,"minExpectedWinTurn":null,"onlyCommonsUncommons":false,"onlyBasicLandsWithExceptions":[],"notes":"Livello competitivo da torneo cEDH."}', datetime('now'), datetime('now')),
('house-group-b3', 'Gruppo Amici · Bracket 3 (Regole del gruppo)', 3, 1, 1, '{"maxGameChangers":3,"allowMassLandDestruction":false,"allowExtraTurnChains":false,"allowEarlyTwoCardInfinite":false,"allowInfiniteCombos":true,"allowOppressiveLocks":false,"minExpectedWinTurn":6,"onlyCommonsUncommons":false,"onlyBasicLandsWithExceptions":[],"notes":"Regola casalinga modificabile: max 3 Game Changers, no distruzione di massa delle terre, no turni infiniti/lock oppressivi, no vittorie prima del turno 6."}', datetime('now'), datetime('now')),
('house-group-b2-cu', 'Bracket 2 · Commons/Uncommons (Regole del gruppo)', 2, 1, 1, '{"maxGameChangers":0,"allowMassLandDestruction":false,"allowExtraTurnChains":false,"allowEarlyTwoCardInfinite":false,"allowInfiniteCombos":false,"allowOppressiveLocks":false,"minExpectedWinTurn":7,"onlyCommonsUncommons":true,"onlyBasicLandsWithExceptions":["Evolving Wilds","Terramorphic Expanse"],"notes":"Regola casalinga modificabile: comandante e 99 comuni/non comuni, sole terre base più Evolving Wilds e Terramorphic Expanse, 0 Game Changers/combo vietate."}', datetime('now'), datetime('now'));

-- Versioned scenarios for Laboratorio del Multiverso (prepared cleanly for M4)
CREATE TABLE IF NOT EXISTS lab_scenarios (
    id TEXT PRIMARY KEY,
    schema_version INTEGER NOT NULL DEFAULT 1,
    name TEXT NOT NULL,
    description TEXT,
    is_preset INTEGER NOT NULL DEFAULT 0 CHECK (is_preset IN (0, 1)),
    scenario_json TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_lab_scenarios_updated ON lab_scenarios(updated_at DESC);
"#;

pub const MIGRATION_015_CONTAINER_IMAGES: &str = r#"
-- Version 15: Optional custom artwork path for physical Libreria containers
ALTER TABLE locations ADD COLUMN image_path TEXT;
"#;


