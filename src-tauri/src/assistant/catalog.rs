use std::fs::{self, File};
use std::io::{BufRead, BufReader, Write};
use std::path::Path;

use flate2::read::MultiGzDecoder;
use rusqlite::{params, Connection, OpenFlags};
use serde::{Deserialize, Serialize};

use super::{Assistant, Transfer};
use crate::db::Database;
use crate::error::{AppError, AppResult};
use crate::scryfall::{
    models::{ScryfallCard, ScryfallSearchResult},
    CardIdentificationService, ScryfallArtworkIndexService,
};

const CATALOG_FILE: &str = "oracle-cards.db";

#[derive(Default, Serialize, Deserialize, Clone, Debug)]
#[serde(default)]
pub struct SearchPlan {
    name: String,
    kind: String,
    colors: String,
    mana_max: Option<u8>,
    terms: Vec<String>,
    death_damage: bool,
    another_creature: bool,
}

#[derive(Serialize)]
pub struct CatalogState {
    pub count: usize,
    pub updated: Option<String>,
}

#[derive(Serialize)]
pub struct Match {
    card: ScryfallSearchResult,
    owned: i64,
    matched: Vec<String>,
    evidence: Option<String>,
    complete: bool,
}

#[derive(Serialize)]
pub struct Answer {
    pub plan: SearchPlan,
    pub matches: Vec<Match>,
    pub backend: String,
    pub source: String,
    pub warning: Option<String>,
}

fn rules(card: &ScryfallCard) -> String {
    if let Some(text) = &card.oracle_text {
        return text.clone();
    }
    card.card_faces
        .iter()
        .flatten()
        .filter_map(|face| face.oracle_text.as_deref())
        .collect::<Vec<_>>()
        .join("\n")
}

fn card_colors(card: &ScryfallCard) -> String {
    card.colors.iter().flatten().map(String::as_str).collect()
}

pub(super) fn status(root: &Path) -> CatalogState {
    let data =
        Connection::open_with_flags(root.join(CATALOG_FILE), OpenFlags::SQLITE_OPEN_READ_ONLY)
            .ok()
            .and_then(|conn| {
                conn.query_row("SELECT count, updated FROM snapshot", [], |row| {
                    Ok((row.get::<_, usize>(0)?, row.get::<_, String>(1)?))
                })
                .ok()
            });
    CatalogState {
        count: data.as_ref().map_or(0, |(count, _)| *count),
        updated: data.map(|(_, date)| date),
    }
}

pub(super) async fn sync(assistant: &Assistant, transfer: &Transfer) -> AppResult<usize> {
    let entry = ScryfallArtworkIndexService::new()
        .fetch_all_bulk_metadata()
        .await?
        .into_iter()
        .find(|entry| entry.bulk_type == "oracle_cards")
        .ok_or_else(|| AppError::NotFound("Catalogo Oracle non trovato.".into()))?;
    let url = reqwest::Url::parse(&entry.remote_download_uri)
        .map_err(|_| AppError::Validation("Indirizzo Oracle non valido.".into()))?;
    if url.scheme() != "https"
        || url.host_str() != Some("data.scryfall.io")
        || !url.path().ends_with(".jsonl.gz")
    {
        return Err(AppError::Validation(
            "Formato del catalogo Oracle non supportato.".into(),
        ));
    }
    let root = assistant.root.clone();
    let compressed = root.join("oracle-cards.part.gz");
    let staging = root.join("oracle-cards.part.db");
    let result = async {
        let mut response = assistant
            .client
            .get(url)
            .send()
            .await
            .map_err(Assistant::network)?;
        if !response.status().is_success() {
            return Err(AppError::Network(format!(
                "Catalogo Scryfall HTTP {}.",
                response.status()
            )));
        }
        let total = response.content_length().unwrap_or(0);
        if crate::ai::hardware::get_free_disk_space_mb(&root) < 512 + total.div_ceil(1_048_576) {
            return Err(AppError::Validation(
                "Spazio insufficiente per il catalogo offline.".into(),
            ));
        }
        transfer.set_total(total);
        let mut output = File::create(&compressed)?;
        while let Some(chunk) = response.chunk().await.map_err(Assistant::network)? {
            transfer.check()?;
            output.write_all(&chunk)?;
            transfer.advance(chunk.len() as u64);
        }
        drop(output);
        let task = transfer.clone();
        let downloaded = compressed.clone();
        let indexed = staging.clone();
        let updated = entry.remote_updated_at;
        let count =
            tokio::task::spawn_blocking(move || index(&downloaded, &indexed, &updated, &task))
                .await
                .map_err(|_| {
                    AppError::Internal("Indicizzazione del catalogo interrotta.".into())
                })??;
        transfer.check()?;
        fs::rename(&staging, root.join(CATALOG_FILE))?;
        Ok(count)
    }
    .await;
    let _ = fs::remove_file(&compressed);
    if result.is_err() {
        let _ = fs::remove_file(&staging);
    }
    result
}

fn index(
    compressed: &Path,
    staging: &Path,
    updated: &str,
    transfer: &Transfer,
) -> AppResult<usize> {
    if staging.is_file() {
        fs::remove_file(staging)?;
    }
    let reader = BufReader::new(MultiGzDecoder::new(File::open(compressed)?));
    let mut conn = Connection::open(staging)?;
    conn.execute_batch("PRAGMA journal_mode=OFF; PRAGMA synchronous=OFF;
        CREATE TABLE oracle_cards(id TEXT PRIMARY KEY, name TEXT, kind TEXT, rules TEXT, colors TEXT, mana REAL, json TEXT);
        CREATE TABLE snapshot(count INTEGER, updated TEXT);")?;
    let tx = conn.transaction()?;
    let mut count = 0;
    {
        let mut insert =
            tx.prepare("INSERT OR IGNORE INTO oracle_cards VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)")?;
        for line in reader.lines() {
            transfer.check()?;
            let line = line?;
            if line.trim().is_empty() {
                continue;
            }
            let card: ScryfallCard = serde_json::from_str(&line).map_err(|_| {
                AppError::Validation("Il catalogo contiene un record illeggibile.".into())
            })?;
            if !card.is_paper() {
                continue;
            }
            let json = serde_json::to_string(&card)
                .map_err(|_| AppError::Internal("Errore nel salvataggio del catalogo.".into()))?;
            count += insert.execute(params![
                card.id,
                card.name.to_lowercase(),
                card.type_line.as_deref().unwrap_or("").to_lowercase(),
                rules(&card).to_lowercase(),
                card_colors(&card),
                card.cmc,
                json
            ])?;
        }
    }
    if count < 20_000 {
        return Err(AppError::Validation(
            "Il catalogo Oracle risulta incompleto.".into(),
        ));
    }
    tx.execute(
        "INSERT INTO snapshot VALUES (?1, ?2)",
        params![count, updated],
    )?;
    tx.commit()?;
    Ok(count)
}

const TYPES: &[(&str, &[&str])] = &[
    ("creature", &["creature", "creatura"]),
    ("artifact", &["artifact", "artefatto"]),
    ("instant", &["instant", "istantaneo"]),
    ("sorcery", &["sorcery", "stregoneria"]),
    ("enchantment", &["enchantment", "incantesimo"]),
    ("planeswalker", &["planeswalker"]),
    ("land", &["land", "terra"]),
    ("battle", &["battle", "battaglia"]),
];

fn words(text: &str) -> impl Iterator<Item = &str> {
    text.split(|c: char| !c.is_alphanumeric())
        .filter(|word| !word.is_empty())
}

pub(super) fn plan_from_query(query: &str) -> SearchPlan {
    let lower = query.to_lowercase();
    let words: Vec<_> = words(&lower).collect();
    let mut plan = SearchPlan::default();
    for word in &words {
        if let Some((kind, _)) = TYPES.iter().find(|(_, names)| names.contains(word)) {
            plan.kind = (*kind).into();
            break;
        }
    }
    for (color, keys) in [
        ('W', &["white", "bianca", "bianco"][..]),
        ('U', &["blue", "blu"][..]),
        ('B', &["black", "nero", "nera"][..]),
        ('R', &["red", "rossa", "rosso"][..]),
        ('G', &["green", "verde"][..]),
    ] {
        if keys.iter().any(|key| words.contains(key)) {
            plan.colors.push(color);
        }
    }
    for (term, keys) in [
        (
            "dies",
            &["dies", "die", "died", "muore", "muoiono", "morte"][..],
        ),
        ("damage", &["damage", "danno", "danni"][..]),
        ("draw", &["draw", "draws", "pesca", "pescare", "pesco"][..]),
        ("token", &["token", "tokens", "pedina", "pedine"][..]),
        (
            "destroy",
            &[
                "destroy",
                "destroys",
                "distrugge",
                "distruggi",
                "distruggere",
            ][..],
        ),
        (
            "sacrifice",
            &["sacrifice", "sacrifices", "sacrifica", "sacrificare"][..],
        ),
        ("lifelink", &["lifelink", "legame vitale"][..]),
        ("flying", &["flying", "volare"][..]),
        ("trample", &["trample", "travolgere"][..]),
        ("exile", &["exile", "esilia", "esiliare"][..]),
        ("gain", &["guadagna", "guadagnare", "gain", "gains"][..]),
        (
            "counter",
            &[
                "counter",
                "counterspell",
                "neutralizza",
                "neutralizzare",
                "segnalino",
            ][..],
        ),
        ("return", &["return", "rimetti", "riprendi", "ritorna"][..]),
    ] {
        if keys
            .iter()
            .any(|key| words.contains(key) || (key.contains(' ') && lower.contains(key)))
        {
            plan.terms.push(term.into());
        }
    }
    plan.mana_max = words.windows(2).find_map(|pair| {
        (pair[1] == "mana")
            .then(|| pair[0].parse::<u8>().ok())
            .flatten()
            .filter(|n| *n <= 20)
    });
    plan.death_damage = plan.terms.iter().any(|term| term == "dies")
        && plan.terms.iter().any(|term| term == "damage")
        && (words
            .iter()
            .any(|word| ["when", "whenever", "quando"].contains(word))
            || lower.contains("ogni volta"));
    plan.another_creature = lower.contains("another creature") || lower.contains("altra creatura");
    if let Some(name) = query
        .split('"')
        .nth(1)
        .filter(|_| query.matches('"').count() >= 2)
    {
        plan.name = name.trim().to_lowercase();
    } else if plan.kind.is_empty()
        && plan.terms.is_empty()
        && words.len() <= 5
        && !query.ends_with('?')
    {
        plan.name = query.trim().to_lowercase();
        plan.colors.clear();
    }
    plan
}

pub(super) fn refine(plan: &mut SearchPlan, generated: &str) {
    let Ok(extra) = serde_json::from_str::<SearchPlan>(generated) else {
        return;
    };
    if plan.kind.is_empty() && TYPES.iter().any(|(kind, _)| *kind == extra.kind) {
        plan.kind = extra.kind;
    }
    // Name fragments must come from the user. The model may only add rules keywords.
    if plan.terms.is_empty() {
        plan.terms = extra
            .terms
            .into_iter()
            .map(|term| term.trim().to_lowercase())
            .filter(|term| {
                !term.is_empty()
                    && term.len() <= 32
                    && term.chars().all(|c| c.is_ascii_alphabetic() || c == ' ')
            })
            .take(3)
            .collect();
    }
}

impl SearchPlan {
    pub(super) fn searchable(&self) -> bool {
        !self.name.is_empty()
            || !self.kind.is_empty()
            || !self.colors.is_empty()
            || self.mana_max.is_some()
            || !self.terms.is_empty()
    }

    fn relaxed(&self) -> Self {
        let mut plan = self.clone();
        plan.terms.truncate(1);
        plan
    }

    fn query(&self) -> String {
        let quote = |s: &str| s.replace('"', "").replace('\\', "");
        let mut filters = vec!["game:paper".to_string()];
        if !self.name.is_empty() {
            filters.push(format!("name:\"{}\"", quote(&self.name)));
        }
        if !self.kind.is_empty() {
            filters.push(format!("t:{}", self.kind));
        }
        if !self.colors.is_empty() {
            filters.push(format!("c>={}", self.colors.to_lowercase()));
        }
        if let Some(mana) = self.mana_max {
            filters.push(format!("mv<={mana}"));
        }
        filters.extend(
            self.terms
                .iter()
                .map(|term| format!("o:\"{}\"", quote(term))),
        );
        filters.join(" ")
    }
}

fn local_candidates(
    conn: &Connection,
    plan: &SearchPlan,
    is_catalog: bool,
) -> AppResult<Vec<ScryfallCard>> {
    if !plan.searchable() {
        return Ok(Vec::new());
    }
    let mut sql = if is_catalog {
        "SELECT json FROM oracle_cards WHERE 1=1".to_string()
    } else {
        "SELECT raw_json FROM scryfall_cache WHERE 1=1".to_string()
    };
    let mut values: Vec<String> = Vec::new();
    let (names, kind, rules, colors, mana) = if is_catalog {
        ("name", "kind", "rules", "colors", "mana")
    } else {
        ("name_normalized || ' ' || COALESCE(printed_name_normalized, '')", "LOWER(COALESCE(type_line, ''))",
         "LOWER(COALESCE(json_extract(raw_json, '$.oracle_text'), '') || ' ' || COALESCE(json_extract(raw_json, '$.card_faces'), ''))",
         "COALESCE(colors, '')", "json_extract(raw_json, '$.cmc')")
    };
    if !plan.name.is_empty() {
        sql.push_str(&format!(" AND INSTR({names}, ?) > 0"));
        values.push(plan.name.clone());
    }
    if !plan.kind.is_empty() {
        sql.push_str(&format!(" AND INSTR({kind}, ?) > 0"));
        values.push(plan.kind.clone());
    }
    for color in plan.colors.chars() {
        sql.push_str(&format!(" AND INSTR({colors}, ?) > 0"));
        values.push(color.to_string());
    }
    if let Some(maximum) = plan.mana_max {
        sql.push_str(&format!(" AND {mana} <= CAST(? AS INTEGER)"));
        values.push(maximum.to_string());
    }
    for term in &plan.terms {
        sql.push_str(&format!(" AND INSTR({rules}, ?) > 0"));
        values.push(term.clone());
    }
    sql.push_str(" LIMIT 60");
    let mut statement = conn.prepare(&sql)?;
    let rows = statement.query_map(rusqlite::params_from_iter(values), |row| {
        row.get::<_, String>(0)
    })?;
    Ok(rows
        .filter_map(Result::ok)
        .filter_map(|json| serde_json::from_str::<ScryfallCard>(&json).ok())
        .collect())
}

fn lookup(root: &Path, db: &Database, plan: &SearchPlan) -> AppResult<Vec<ScryfallSearchResult>> {
    let mut cards =
        Connection::open_with_flags(root.join(CATALOG_FILE), OpenFlags::SQLITE_OPEN_READ_ONLY)
            .ok()
            .map(|conn| local_candidates(&conn, plan, true))
            .transpose()?
            .unwrap_or_default();
    if cards.len() < 12 {
        let conn = db.get_conn();
        cards.extend(local_candidates(&conn.lock().unwrap(), plan, false)?);
    }
    Ok(cards
        .into_iter()
        .filter(ScryfallCard::is_paper)
        .map(|card| card.to_search_result())
        .collect())
}

fn rank(
    db: &Database,
    cards: Vec<ScryfallSearchResult>,
    plan: &SearchPlan,
) -> AppResult<Vec<Match>> {
    let connection = db.get_conn();
    let connection = connection.lock().unwrap();
    let mut own = connection.prepare_cached(
        "SELECT COALESCE(SUM(i.quantity), 0) FROM inventory_items i JOIN printings p ON i.printing_id = p.id
         JOIN cards c ON p.card_id = c.id WHERE c.oracle_id = ?1 OR c.name = ?2 COLLATE NOCASE",
    )?;
    let mut ranked = Vec::new();
    let mut seen = std::collections::HashSet::new();
    for card in cards {
        let oracle = card.oracle_id.as_deref().unwrap_or(&card.scryfall_id);
        if !seen.insert(oracle.to_owned()) {
            continue;
        }
        let original = card.oracle_text.clone().unwrap_or_else(|| {
            card.card_faces
                .iter()
                .flatten()
                .filter_map(|face| face.oracle_text.as_deref())
                .collect::<Vec<_>>()
                .join("\n")
        });
        let text = original.to_lowercase();
        let matched = plan
            .terms
            .iter()
            .filter(|term| text.contains(term.as_str()))
            .cloned()
            .collect::<Vec<_>>();
        let names = card.name.to_lowercase()
            + " "
            + &card.printed_name.as_deref().unwrap_or("").to_lowercase();
        let causal_evidence = if plan.death_damage {
            original.lines().find(|line| {
                let lower = line.to_lowercase();
                let Some((trigger, effect)) = lower.split_once(',') else {
                    return false;
                };
                let trigger = trigger.rsplit(" — ").next().unwrap_or(trigger);
                (trigger.starts_with("when ") || trigger.starts_with("whenever "))
                    && trigger.contains("dies")
                    && !trigger.contains("damage")
                    && (!plan.another_creature || trigger.contains("another creature"))
                    && effect.contains("damage")
            })
        } else {
            None
        };
        let complete = matched.len() == plan.terms.len()
            && (!plan.death_damage || causal_evidence.is_some())
            && (plan.name.is_empty() || names.contains(&plan.name))
            && (plan.kind.is_empty()
                || card
                    .type_line
                    .as_deref()
                    .unwrap_or("")
                    .to_lowercase()
                    .contains(&plan.kind))
            && plan
                .colors
                .chars()
                .all(|color| card.colors.iter().any(|c| c.starts_with(color)))
            && plan
                .mana_max
                .is_none_or(|mana| card.cmc.is_some_and(|value| value <= f64::from(mana)));
        if !complete && matched.is_empty() {
            continue;
        }
        let owned = own.query_row(params![card.oracle_id, card.name], |row| row.get(0))?;
        let evidence = if let Some(line) = causal_evidence {
            Some(line.to_owned())
        } else if matched.is_empty() {
            None
        } else {
            original
                .lines()
                .max_by_key(|line| {
                    let line = line.to_lowercase();
                    matched
                        .iter()
                        .filter(|term| line.contains(term.as_str()))
                        .count()
                })
                .map(str::to_owned)
        };
        ranked.push(Match {
            card,
            owned,
            matched,
            evidence,
            complete,
        });
    }
    ranked.sort_by_key(|entry| {
        (
            std::cmp::Reverse(entry.complete),
            std::cmp::Reverse(entry.matched.len()),
            std::cmp::Reverse(entry.owned > 0),
        )
    });
    ranked.truncate(12);
    Ok(ranked)
}

pub(super) async fn search(
    root: &Path,
    db: &Database,
    service: &CardIdentificationService,
    plan: SearchPlan,
    backend: String,
    online: bool,
    mut warning: Option<String>,
) -> AppResult<Answer> {
    let mut cards = lookup(root, db, &plan)?;
    let mut source = "local";
    if online && plan.searchable() && cards.len() < 3 {
        match service.search_cards(&plan.query(), 1, Some("any")).await {
            Ok(found) if !found.is_empty() => {
                source = "scryfall";
                cards.extend(found);
            }
            Ok(_) | Err(AppError::NotFound(_)) => {}
            Err(_) => {
                warning = Some("Scryfall non raggiungibile. Risultati locali disponibili.".into());
            }
        }
    }
    if cards.len() < 3 && plan.terms.len() > 1 {
        cards.extend(lookup(root, db, &plan.relaxed())?);
    }
    let matches = rank(db, cards, &plan)?;
    Ok(Answer {
        plan,
        matches,
        backend,
        source: source.into(),
        warning,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn italian_and_english_description_preserve_color_type_and_trigger() {
        for text in [
            "Una creatura nera che infligge danni quando un'altra creatura muore",
            "A black creature that deals damage whenever another creature dies",
        ] {
            let plan = plan_from_query(text);
            assert_eq!(plan.kind, "creature");
            assert_eq!(plan.colors, "B");
            assert_eq!(plan.terms, ["dies", "damage"]);
            assert!(plan.death_damage);
            assert!(plan.another_creature);
        }
    }

    #[tokio::test]
    #[ignore = "downloads the official Scryfall Oracle snapshot"]
    async fn live_catalog_then_offline_search() {
        let directory = tempfile::tempdir().unwrap();
        let assistant = Assistant::new(directory.path());
        let transfer = assistant.transfer("catalog", 0).unwrap();
        let started = std::time::Instant::now();
        let count = sync(&assistant, &transfer).await.unwrap();
        println!("Indexed {count} cards in {:?}", started.elapsed());
        let db = Database::init_memory().unwrap();
        let service = CardIdentificationService::new(db.get_conn());
        let started = std::time::Instant::now();
        let answer = search(
            &assistant.root,
            &db,
            &service,
            plan_from_query("Una creatura nera che infligge danni quando un'altra creatura muore"),
            "local-filters".into(),
            false,
            None,
        )
        .await
        .unwrap();
        println!("Offline search in {:?}", started.elapsed());
        assert_eq!(answer.source, "local");
        for entry in &answer.matches {
            println!(
                "{} · complete={} · {:?}",
                entry.card.name, entry.complete, entry.evidence
            );
        }
        assert!(answer.matches.iter().any(|entry| entry.complete
            && entry.matched.len() == 2
            && entry.card.image_url.is_some()));
        assert_eq!(status(&assistant.root).count, count);
    }
}
