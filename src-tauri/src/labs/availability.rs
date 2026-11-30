use std::collections::HashMap;

use chrono::Utc;
use rusqlite::Connection;
use serde::{Deserialize, Serialize};

use crate::error::{AppError, AppResult};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct DeckUsageRef {
    pub deck_id: String,
    pub deck_name: String,
    pub quantity: i64,
    pub is_commander: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct AssignmentBreakdown {
    pub assignment_id: String,
    pub inventory_item_id: String,
    pub assignment_type: String,
    pub recipient: String,
    pub destination: Option<String>,
    pub active_quantity: i64,
    pub set_code: String,
    pub collector_number: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct PrintingStock {
    pub inventory_item_id: String,
    pub printing_id: String,
    pub scryfall_id: Option<String>,
    pub set_code: String,
    pub collector_number: String,
    pub language: String,
    pub finish: String,
    pub condition: String,
    pub owned_physical: i64,
    pub assigned_or_loaned: i64,
    pub physically_available: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct CardAvailabilitySummary {
    pub canonical_key: String,
    pub oracle_id: Option<String>,
    pub card_name: String,
    pub owned_physical: i64,
    pub assigned_or_loaned: i64,
    pub physically_available: i64,
    pub requested_by_decks: i64,
    pub requested_in_other_decks: i64,
    pub conflict_shortage_vs_physical: i64,
    pub status: String,
    pub deck_usages: Vec<DeckUsageRef>,
    pub assignments: Vec<AssignmentBreakdown>,
    pub printings: Vec<PrintingStock>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct AvailabilitySnapshot {
    pub cards: Vec<CardAvailabilitySummary>,
    pub total_owned_copies: i64,
    pub total_assigned_copies: i64,
    pub total_physically_available: i64,
    pub total_deck_requests: i64,
    pub generated_at: String,
}

#[derive(Default)]
struct CardAccumulator {
    oracle_id: Option<String>,
    card_name: String,
    owned_physical: i64,
    assigned_or_loaned: i64,
    physically_available: i64,
    requested_by_decks: i64,
    requested_in_other_decks: i64,
    deck_usages: Vec<DeckUsageRef>,
    assignments: Vec<AssignmentBreakdown>,
    printings: Vec<PrintingStock>,
}

#[derive(Deserialize)]
struct RawDeckEntry {
    name: String,
    #[serde(default)]
    oracle_id: Option<String>,
    #[serde(default = "default_qty")]
    quantity: i64,
    #[serde(default)]
    commander: bool,
}

fn default_qty() -> i64 {
    1
}

pub fn normalize_card_name(name: &str) -> String {
    name.split(" // ")
        .next()
        .unwrap_or(name)
        .trim()
        .to_lowercase()
}

/// Strictly read-only availability snapshot aggregating physical inventory,
/// active physical assignments/loans, and digital deck lists without mutating
/// quantities or double-counting.
pub struct CollectionAvailabilityService;

impl CollectionAvailabilityService {
    pub fn compute_snapshot(
        conn: &Connection,
        exclude_deck_id: Option<&str>,
    ) -> AppResult<AvailabilitySnapshot> {
        let mut by_key: HashMap<String, CardAccumulator> = HashMap::new();
        let mut name_to_key: HashMap<String, String> = HashMap::new();
        let mut item_to_key: HashMap<String, (String, String, String)> = HashMap::new();

        // 1. Read active physical assignments once per inventory_item_id
        let mut assigned_by_item: HashMap<String, i64> = HashMap::new();
        let mut raw_assignments: Vec<(String, String, i64, String, String, Option<String>)> =
            Vec::new();
        {
            let mut stmt = conn.prepare(
                "SELECT id, inventory_item_id, active_quantity, assignment_type, recipient, destination
                 FROM card_assignments
                 WHERE status != 'returned' AND active_quantity > 0",
            )?;
            let rows = stmt.query_map([], |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, String>(1)?,
                    row.get::<_, i64>(2)?,
                    row.get::<_, String>(3)?,
                    row.get::<_, String>(4)?,
                    row.get::<_, Option<String>>(5)?,
                ))
            })?;
            for row in rows {
                let record = row?;
                *assigned_by_item.entry(record.1.clone()).or_default() += record.2.max(0);
                raw_assignments.push(record);
            }
        }

        // 2. Read inventory items & aggregate physical vs available without modifying DB
        {
            let mut stmt = conn.prepare(
                "SELECT i.id, i.printing_id, p.scryfall_id, c.oracle_id, c.name, i.quantity,
                        i.language, i.finish, i.condition, p.set_code, p.collector_number
                 FROM inventory_items i
                 JOIN printings p ON p.id = i.printing_id
                 JOIN cards c ON c.id = p.card_id
                 WHERE i.quantity >= 0",
            )?;
            let rows = stmt.query_map([], |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, String>(1)?,
                    row.get::<_, Option<String>>(2)?,
                    row.get::<_, Option<String>>(3)?,
                    row.get::<_, String>(4)?,
                    row.get::<_, i64>(5)?,
                    row.get::<_, String>(6)?,
                    row.get::<_, String>(7)?,
                    row.get::<_, String>(8)?,
                    row.get::<_, String>(9)?,
                    row.get::<_, String>(10)?,
                ))
            })?;

            for row in rows {
                let (
                    item_id,
                    printing_id,
                    scryfall_id,
                    oracle_id,
                    card_name,
                    quantity,
                    language,
                    finish,
                    condition,
                    set_code,
                    collector_number,
                ) = row?;

                let oracle_clean = oracle_id
                    .as_deref()
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .map(|s| s.to_lowercase());
                let norm_full = card_name.trim().to_lowercase();
                let norm_front = normalize_card_name(&card_name);

                let canonical_key = if let Some(ref oid) = oracle_clean {
                    format!("oracle:{oid}")
                } else if let Some(existing) = name_to_key
                    .get(&norm_full)
                    .or_else(|| name_to_key.get(&norm_front))
                {
                    existing.clone()
                } else {
                    format!("name:{norm_full}")
                };

                name_to_key
                    .entry(norm_full)
                    .or_insert_with(|| canonical_key.clone());
                name_to_key
                    .entry(norm_front)
                    .or_insert_with(|| canonical_key.clone());
                item_to_key.insert(
                    item_id.clone(),
                    (
                        canonical_key.clone(),
                        set_code.clone(),
                        collector_number.clone(),
                    ),
                );

                let item_assigned_raw = assigned_by_item.get(&item_id).copied().unwrap_or(0);
                let item_assigned = item_assigned_raw.min(quantity);
                let item_available = (quantity - item_assigned).max(0);

                let entry = by_key.entry(canonical_key).or_default();
                if entry.oracle_id.is_none() {
                    entry.oracle_id = oracle_clean;
                }
                if entry.card_name.is_empty() {
                    entry.card_name = card_name;
                }
                entry.owned_physical += quantity;
                entry.assigned_or_loaned += item_assigned;
                entry.physically_available += item_available;
                entry.printings.push(PrintingStock {
                    inventory_item_id: item_id,
                    printing_id,
                    scryfall_id,
                    set_code,
                    collector_number,
                    language,
                    finish,
                    condition,
                    owned_physical: quantity,
                    assigned_or_loaned: item_assigned,
                    physically_available: item_available,
                });
            }
        }

        // Attach individual active assignment breakdowns
        for (
            assignment_id,
            inventory_item_id,
            active_quantity,
            assignment_type,
            recipient,
            destination,
        ) in raw_assignments
        {
            if let Some((canonical_key, set_code, collector_number)) =
                item_to_key.get(&inventory_item_id)
            {
                if let Some(acc) = by_key.get_mut(canonical_key) {
                    acc.assignments.push(AssignmentBreakdown {
                        assignment_id,
                        inventory_item_id,
                        assignment_type,
                        recipient,
                        destination,
                        active_quantity,
                        set_code: set_code.clone(),
                        collector_number: collector_number.clone(),
                    });
                }
            }
        }

        // 3. Read digital decks (NEVER modifies owned or physically_available)
        {
            let mut stmt = conn
                .prepare("SELECT id, name, cards_json FROM decks ORDER BY name COLLATE NOCASE")?;
            let rows = stmt.query_map([], |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, String>(1)?,
                    row.get::<_, String>(2)?,
                ))
            })?;

            for row in rows {
                let (deck_id, deck_name, cards_json) = row?;
                let value: serde_json::Value = serde_json::from_str(&cards_json).map_err(|e| {
                    AppError::Internal(format!("Invalid deck JSON in {deck_id}: {e}"))
                })?;
                let raw_cards = if value.is_array() {
                    value
                } else {
                    value
                        .get("cards")
                        .cloned()
                        .unwrap_or(serde_json::Value::Array(Vec::new()))
                };
                let entries: Vec<RawDeckEntry> =
                    serde_json::from_value(raw_cards).unwrap_or_default();

                // Coalesce entries within the same deck per card
                let mut per_deck: HashMap<String, (i64, bool, Option<String>, String)> =
                    HashMap::new();
                for entry in entries {
                    let qty = entry.quantity.max(0);
                    if qty == 0 || entry.name.trim().is_empty() {
                        continue;
                    }
                    let oracle_clean = entry
                        .oracle_id
                        .as_deref()
                        .map(str::trim)
                        .filter(|s| !s.is_empty())
                        .map(|s| s.to_lowercase());
                    let norm_full = entry.name.trim().to_lowercase();
                    let norm_front = normalize_card_name(&entry.name);

                    let key = oracle_clean
                        .as_ref()
                        .map(|oid| format!("oracle:{oid}"))
                        .filter(|k| by_key.contains_key(k))
                        .or_else(|| name_to_key.get(&norm_full).cloned())
                        .or_else(|| name_to_key.get(&norm_front).cloned())
                        .unwrap_or_else(|| {
                            if let Some(ref oid) = oracle_clean {
                                format!("oracle:{oid}")
                            } else {
                                format!("name:{norm_full}")
                            }
                        });

                    let slot = per_deck
                        .entry(key)
                        .or_insert((0, false, oracle_clean, entry.name));
                    slot.0 += qty;
                    slot.1 |= entry.commander;
                }

                let is_excluded = exclude_deck_id.is_some_and(|ex| ex == deck_id);
                for (key, (qty, is_commander, oracle_opt, display_name)) in per_deck {
                    let acc = by_key.entry(key.clone()).or_default();
                    if acc.oracle_id.is_none() {
                        acc.oracle_id = oracle_opt;
                    }
                    if acc.card_name.is_empty() {
                        acc.card_name = display_name;
                    }
                    acc.requested_by_decks += qty;
                    if !is_excluded {
                        acc.requested_in_other_decks += qty;
                    }
                    acc.deck_usages.push(DeckUsageRef {
                        deck_id: deck_id.clone(),
                        deck_name: deck_name.clone(),
                        quantity: qty,
                        is_commander,
                    });
                }
            }
        }

        let mut cards = Vec::with_capacity(by_key.len());
        let mut total_owned_copies = 0;
        let mut total_assigned_copies = 0;
        let mut total_physically_available = 0;
        let mut total_deck_requests = 0;

        for (canonical_key, acc) in by_key {
            let conflict_shortage_vs_physical =
                (acc.requested_by_decks - acc.physically_available).max(0);
            let status = if acc.owned_physical <= 0 {
                "not_owned"
            } else if acc.physically_available <= 0 {
                "loaned_out"
            } else if acc.assigned_or_loaned > 0 {
                "partially_loaned"
            } else if acc.requested_in_other_decks > 0 {
                "in_other_decks_only"
            } else {
                "available"
            }
            .to_string();

            total_owned_copies += acc.owned_physical;
            total_assigned_copies += acc.assigned_or_loaned;
            total_physically_available += acc.physically_available;
            total_deck_requests += acc.requested_by_decks;

            cards.push(CardAvailabilitySummary {
                canonical_key,
                oracle_id: acc.oracle_id,
                card_name: acc.card_name,
                owned_physical: acc.owned_physical,
                assigned_or_loaned: acc.assigned_or_loaned,
                physically_available: acc.physically_available,
                requested_by_decks: acc.requested_by_decks,
                requested_in_other_decks: acc.requested_in_other_decks,
                conflict_shortage_vs_physical,
                status,
                deck_usages: acc.deck_usages,
                assignments: acc.assignments,
                printings: acc.printings,
            });
        }

        cards.sort_by(|a, b| a.card_name.to_lowercase().cmp(&b.card_name.to_lowercase()));

        Ok(AvailabilitySnapshot {
            cards,
            total_owned_copies,
            total_assigned_copies,
            total_physically_available,
            total_deck_requests,
            generated_at: Utc::now().to_rfc3339(),
        })
    }

    pub fn lookup_card<'a>(
        snapshot: &'a AvailabilitySnapshot,
        oracle_id: Option<&str>,
        card_name: &str,
    ) -> Option<&'a CardAvailabilitySummary> {
        if let Some(oid) = oracle_id.map(str::trim).filter(|s| !s.is_empty()) {
            let oid_low = oid.to_lowercase();
            if let Some(found) = snapshot
                .cards
                .iter()
                .find(|c| c.oracle_id.as_deref() == Some(oid_low.as_str()))
            {
                return Some(found);
            }
        }
        let full = card_name.trim().to_lowercase();
        let front = normalize_card_name(card_name);
        snapshot.cards.iter().find(|c| {
            let cf = c.card_name.trim().to_lowercase();
            cf == full || normalize_card_name(&c.card_name) == front
        })
    }
}
