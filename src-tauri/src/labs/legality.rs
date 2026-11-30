use std::collections::{HashMap, HashSet};
use std::path::Path;

use rusqlite::Connection;
use serde::{Deserialize, Serialize};

use super::availability::normalize_card_name;
use super::catalog::{CardCatalogRepository, CatalogCard};
use crate::error::AppResult;

/// Official Commander Banned List (verified against Wizards B&R updates through Nov 2026,
/// including Feb 9, 2026 unban of Biorhythm and companion-only restriction for Lutri).
pub const COMMANDER_BANNED_CARDS: &[&str] = &[
    "amulet of quoz",
    "ancestral recall",
    "balance",
    "black lotus",
    "bronze tablet",
    "channel",
    "chaos orb",
    "cleanse",
    "contract from below",
    "crusade",
    "darkpact",
    "demonic attorney",
    "dockside extortionist",
    "emrakul, the aeons torn",
    "erayo, soratami ascendant",
    "falling star",
    "fastbond",
    "flash",
    "golos, tireless pilgrim",
    "griselbrand",
    "hullbreacher",
    "imprison",
    "invoke prejudice",
    "iona, shield of emeria",
    "jeweled bird",
    "jeweled lotus",
    "jihad",
    "karakas",
    "leovold, emissary of trest",
    "library of alexandria",
    "limited resources",
    "mana crypt",
    "mox emerald",
    "mox jet",
    "mox pearl",
    "mox ruby",
    "mox sapphire",
    "nadu, winged wisdom",
    "paradox engine",
    "pradesh gypsies",
    "primeval titan",
    "prophet of kruphix",
    "rebirth",
    "recurring nightmare",
    "rofellos, llanowar emissary",
    "shahrazad",
    "stone-throwing devils",
    "sundering titan",
    "sylvan primordial",
    "tempest efreet",
    "time vault",
    "time walk",
    "timmerian fiends",
    "tinker",
    "tolarian academy",
    "trade secrets",
    "upheaval",
    "yawgmoth's bargain",
];

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ForgeProfileRules {
    #[serde(default)]
    pub max_game_changers: Option<u32>,
    #[serde(default = "default_true")]
    pub allow_mass_land_destruction: bool,
    #[serde(default = "default_true")]
    pub allow_extra_turn_chains: bool,
    #[serde(default = "default_true")]
    pub allow_early_two_card_infinite: bool,
    #[serde(default = "default_true")]
    pub allow_infinite_combos: bool,
    #[serde(default = "default_true")]
    pub allow_oppressive_locks: bool,
    #[serde(default)]
    pub min_expected_win_turn: Option<u32>,
    #[serde(default)]
    pub only_commons_uncommons: bool,
    #[serde(default)]
    pub only_basic_lands_with_exceptions: Vec<String>,
    #[serde(default)]
    pub notes: String,
}

fn default_true() -> bool {
    true
}

impl Default for ForgeProfileRules {
    fn default() -> Self {
        Self {
            max_game_changers: None,
            allow_mass_land_destruction: true,
            allow_extra_turn_chains: true,
            allow_early_two_card_infinite: true,
            allow_infinite_combos: true,
            allow_oppressive_locks: true,
            min_expected_win_turn: None,
            only_commons_uncommons: false,
            only_basic_lands_with_exceptions: Vec::new(),
            notes: String::new(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ForgeProfile {
    pub id: String,
    pub name: String,
    pub bracket: u8,
    pub is_house_rule: bool,
    pub is_builtin: bool,
    pub rules: ForgeProfileRules,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DeckCheckInputCard {
    pub name: String,
    #[serde(default)]
    pub oracle_id: Option<String>,
    pub quantity: u32,
    #[serde(default)]
    pub commander: bool,
    #[serde(default)]
    pub companion: bool,
    #[serde(default)]
    pub sideboard: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct DeckValidationReport {
    pub is_commander_legal: bool,
    pub meets_house_profile: bool,
    pub deck_size: u32,
    pub color_identity: Vec<String>,
    pub game_changers_count: usize,
    pub game_changers: Vec<String>,
    pub estimated_bracket: String,
    pub official_errors: Vec<String>,
    pub warnings: Vec<String>,
    pub house_rule_violations: Vec<String>,
    pub unverified: Vec<String>,
}

pub fn list_forge_profiles(conn: &Connection) -> AppResult<Vec<ForgeProfile>> {
    let mut stmt = conn.prepare(
        "SELECT id, name, bracket, is_house_rule, is_builtin, rules_json
         FROM lab_forge_profiles
         ORDER BY is_house_rule ASC, bracket ASC, name COLLATE NOCASE ASC",
    )?;
    let rows = stmt.query_map([], |row| {
        Ok((
            row.get::<_, String>(0)?,
            row.get::<_, String>(1)?,
            row.get::<_, u8>(2)?,
            row.get::<_, i64>(3)? != 0,
            row.get::<_, i64>(4)? != 0,
            row.get::<_, String>(5)?,
        ))
    })?;
    let mut out = Vec::new();
    for row in rows {
        let (id, name, bracket, is_house_rule, is_builtin, json) = row?;
        let rules: ForgeProfileRules = serde_json::from_str(&json).unwrap_or_default();
        out.push(ForgeProfile {
            id,
            name,
            bracket,
            is_house_rule,
            is_builtin,
            rules,
        });
    }
    Ok(out)
}

pub fn is_official_commander_banned(card_name: &str) -> bool {
    let norm = normalize_card_name(card_name);
    let full = card_name.trim().to_lowercase();
    COMMANDER_BANNED_CARDS
        .iter()
        .any(|&b| b == norm || b == full)
}

pub fn load_cached_game_changers(conn: &Connection) -> HashSet<String> {
    #[derive(Deserialize)]
    struct Row {
        name: String,
    }
    let stored: Option<String> = conn
        .query_row(
            "SELECT data_json FROM commander_game_changers WHERE singleton = 1",
            [],
            |r| r.get(0),
        )
        .ok();
    let mut set = HashSet::new();
    if let Some(json) = stored {
        if let Ok(items) = serde_json::from_str::<Vec<Row>>(&json) {
            for item in items {
                set.insert(item.name.trim().to_lowercase());
            }
        }
    }
    // Minimal well-known fallback seed if local DB hasn't fetched Scryfall yet (keeps warnings useful offline)
    if set.is_empty() {
        for name in [
            "rhystic study",
            "smothering tithe",
            "cyclonic rift",
            "demonic tutor",
            "vampiric tutor",
            "fierce guardianship",
            "deflecting swat",
            "force of will",
            "the one ring",
            "jeska's will",
            "chrome mox",
            "mox diamond",
            "ancient tomb",
            "gaea's cradle",
            "thassa's oracle",
            "underworld breach",
            "drannith magistrate",
            "tergrid, god of fright",
            "vorinclex, voice of hunger",
            "jin-gitaxias, core augur",
            "grand arbiter augustin iv",
            "farewell",
        ] {
            set.insert(name.to_string());
        }
    }
    set
}

fn card_has_pt_box(card: &CatalogCard) -> bool {
    let top_has_pt = card.power.as_deref().is_some_and(|p| !p.trim().is_empty())
        && card
            .toughness
            .as_deref()
            .is_some_and(|t| !t.trim().is_empty());
    if top_has_pt {
        return true;
    }
    card.faces.first().is_some_and(|f| {
        f.power.as_deref().is_some_and(|p| !p.trim().is_empty())
            && f.toughness.as_deref().is_some_and(|t| !t.trim().is_empty())
    })
}

pub fn is_card_eligible_as_commander(card: &CatalogCard) -> bool {
    let front_type = card.front_type_line();
    let all_tokens: Vec<&str> = front_type
        .split(|c: char| !c.is_alphanumeric())
        .filter(|w| !w.is_empty())
        .collect();
    let has_any_token = |alts: &[&str]| {
        all_tokens
            .iter()
            .any(|w| alts.iter().any(|a| w.eq_ignore_ascii_case(a)))
    };
    let is_legendary = has_any_token(&[
        "Legendary",
        "Leggendaria",
        "Leggendario",
        "Légendaire",
        "Legendär",
    ]);
    let is_creature = has_any_token(&["Creature", "Creatura", "Créature", "Kreatur", "Criatura"]);
    if is_legendary && is_creature {
        return true;
    }
    // CR 903.3 (Commander update July 2025 / Edge of Eternities): Legendary Vehicles and Spacecraft with a P/T box
    let is_vehicle_or_spacecraft = has_any_token(&[
        "Vehicle",
        "Veicolo",
        "Véhicule",
        "Fahrzeug",
        "Vehículo",
        "Spacecraft",
        "Astronave",
        "Vaisseau",
        "Raumschiff",
        "Nave",
    ]);
    if is_legendary && is_vehicle_or_spacecraft && card_has_pt_box(card) {
        return true;
    }
    let front_oracle = card
        .faces
        .first()
        .and_then(|f| f.oracle_text.as_deref())
        .unwrap_or(&card.oracle_text)
        .to_lowercase();
    if front_oracle.contains("can be your commander")
        || front_oracle.contains("può essere il tuo comandante")
    {
        return true;
    }
    false
}

pub fn has_generic_partner(card: &CatalogCard) -> bool {
    let oracle = card.oracle_text.to_lowercase();
    oracle.lines().any(|line| {
        let trimmed = line.trim();
        trimmed == "partner" || trimmed.starts_with("partner (")
    })
}

fn extract_partner_variant(line: &str) -> Option<String> {
    let trimmed = line.trim();
    if trimmed == "partner" || trimmed.starts_with("partner (") {
        return Some("partner".to_string());
    }
    if trimmed == "friends forever" || trimmed.starts_with("friends forever (") {
        return Some("friends forever".to_string());
    }
    for sep in ["partner—", "partner —", "partner-"] {
        if let Some(rest) = trimmed.strip_prefix(sep) {
            let tag = rest.split('(').next().unwrap_or(rest).trim();
            if !tag.is_empty() {
                return Some(format!("partner—{tag}"));
            }
        }
    }
    None
}

pub fn has_any_partner_ability(oracle_lower: &str) -> bool {
    if oracle_lower.lines().any(|line| {
        let trimmed = line.trim();
        extract_partner_variant(trimmed).is_some()
            || trimmed.starts_with("partner with ")
            || trimmed.starts_with("choose a background")
            || trimmed.starts_with("doctor's companion")
    }) {
        return true;
    }
    let tokens: Vec<&str> = oracle_lower
        .split(|c: char| !c.is_alphanumeric() && c != '—' && c != '-')
        .filter(|w| !w.is_empty())
        .collect();
    for (i, &w) in tokens.iter().enumerate() {
        if w == "partner" {
            return true;
        }
        if w == "friends" && tokens.get(i + 1).is_some_and(|&next| next == "forever") {
            return true;
        }
        if w == "choose"
            && tokens.get(i + 1).is_some_and(|&next| next == "a")
            && tokens.get(i + 2).is_some_and(|&next| next == "background")
        {
            return true;
        }
        if w == "doctor"
            && tokens.get(i + 1).is_some_and(|&next| next == "s")
            && tokens.get(i + 2).is_some_and(|&next| next == "companion")
        {
            return true;
        }
    }
    false
}

pub fn can_pair_commanders(a: &CatalogCard, b: &CatalogCard) -> bool {
    let text = |c: &CatalogCard| c.oracle_text.to_lowercase();
    let ta = text(a);
    let tb = text(b);
    let variants_a: HashSet<String> = ta.lines().filter_map(extract_partner_variant).collect();
    let variants_b: HashSet<String> = tb.lines().filter_map(extract_partner_variant).collect();
    if variants_a.iter().any(|va| variants_b.contains(va)) {
        return true;
    }
    let directed_pair =
        |_leader: &CatalogCard, leader_txt: &str, second: &CatalogCard, second_txt: &str| {
            let sec_low = second.name.to_lowercase();
            let sec_front = normalize_card_name(&second.name);
            if leader_txt.contains(&format!("partner with {sec_low}"))
                || leader_txt.contains(&format!("partner with {sec_front}"))
            {
                return true;
            }
            if leader_txt.contains("choose a background")
                && second
                    .front_type_line()
                    .split_whitespace()
                    .any(|w| w.eq_ignore_ascii_case("Background"))
                && second
                    .front_type_line()
                    .split_whitespace()
                    .any(|w| w.eq_ignore_ascii_case("Legendary"))
            {
                return true;
            }
            if leader_txt.contains("doctor's companion")
                && second.front_type_line().contains("Time Lord")
                && second.front_type_line().contains("Doctor")
            {
                // CR 702.124m: Doctor's Companion requires a legendary Time Lord Doctor with no other partner ability
                return second.front_type_line().contains("Legendary")
                    && !has_any_partner_ability(second_txt);
            }
            false
        };
    directed_pair(a, &ta, b, &tb) || directed_pair(b, &tb, a, &ta)
}

pub fn deck_copy_limit(card: &CatalogCard) -> u32 {
    let front_type = card.front_type_line();
    if front_type.split_whitespace().any(|w| {
        ["Basic", "Base", "Basis", "Básica", "Básico"]
            .iter()
            .any(|b| w.eq_ignore_ascii_case(b))
    }) {
        return u32::MAX;
    }
    let low = card.oracle_text.to_lowercase();
    if low.contains("a deck can have any number of cards named ") {
        return u32::MAX;
    }
    if low.contains("a deck can have up to seven cards named ") {
        return 7;
    }
    if low.contains("a deck can have up to nine cards named ") {
        return 9;
    }
    1
}

pub fn is_officially_banned_in_commander(
    card: &CatalogCard,
    as_companion: bool,
) -> Option<&'static str> {
    let low_name = card.name.trim().to_lowercase();
    let low_front = normalize_card_name(&card.name);

    if low_front == "lutri, the spellchaser" || low_name == "lutri, the spellchaser" {
        if as_companion {
            return Some("Lutri, the Spellchaser è bandita come compagno (ammessa nel mazzo dal 9 feb 2026).");
        }
        return None;
    }

    if COMMANDER_BANNED_CARDS
        .iter()
        .any(|b| *b == low_name || *b == low_front)
    {
        return Some("Carta nella banlist ufficiale Commander.");
    }

    let type_lower = card.type_line.to_lowercase();
    let type_words: Vec<&str> = type_lower
        .split(|c: char| !c.is_ascii_alphabetic())
        .filter(|w| !w.is_empty())
        .collect();
    if type_words.contains(&"conspiracy") {
        return Some("Le carte Conspiracy non sono legali in Commander.");
    }
    if type_words
        .iter()
        .any(|w| matches!(*w, "scheme" | "plane" | "phenomenon" | "vanguard"))
    {
        return Some("Le carte Scheme, Plane, Phenomenon e Vanguard non sono legali in Commander.");
    }
    if card.oracle_text.to_lowercase().contains("playing for ante") {
        return Some("Le carte che fanno riferimento all'Ante sono bandite in Commander.");
    }
    if let Some(state) = card.legalities.get("commander") {
        if state == "banned" {
            return Some("Segnalata come bandita in Commander nei dati Scryfall locali.");
        }
        if state == "not_legal" {
            return Some("Non legale nel formato Commander.");
        }
    }
    None
}

fn is_named_basic_land(name: &str) -> bool {
    matches!(
        name.trim().to_lowercase().as_str(),
        "plains"
            | "island"
            | "swamp"
            | "mountain"
            | "forest"
            | "wastes"
            | "pianura"
            | "isola"
            | "palude"
            | "montagna"
            | "foresta"
            | "terre desolate"
            | "snow-covered plains"
            | "snow-covered island"
            | "snow-covered swamp"
            | "snow-covered mountain"
            | "snow-covered forest"
            | "snow-covered wastes"
    )
}

fn synthetic_basic_land_for_legality(name: &str) -> CatalogCard {
    let low = name.trim().to_lowercase();
    let ci = if low.ends_with("plains") || low == "pianura" {
        vec!["W".to_string()]
    } else if low.ends_with("island") || low == "isola" {
        vec!["U".to_string()]
    } else if low.ends_with("swamp") || low == "palude" {
        vec!["B".to_string()]
    } else if low.ends_with("mountain") || low == "montagna" {
        vec!["R".to_string()]
    } else if low.ends_with("forest") || low == "foresta" {
        vec!["G".to_string()]
    } else {
        Vec::new()
    };
    CatalogCard {
        canonical_key: format!("name:{low}"),
        oracle_id: None,
        scryfall_id: None,
        name: name.trim().to_string(),
        printed_name: None,
        mana_cost: None,
        cmc: Some(0.0),
        type_line: "Basic Land".to_string(),
        oracle_text: String::new(),
        colors: Vec::new(),
        color_identity: ci,
        rarity: Some("common".to_string()),
        set_code: None,
        collector_number: None,
        legalities: HashMap::from([("commander".to_string(), "legal".to_string())]),
        image_small: None,
        image_normal: None,
        edhrec_rank: None,
        price_eur_cents: None,
        price_updated_at: None,
        power: None,
        toughness: None,
        loyalty: None,
        faces: Vec::new(),
        source: "builtin_basic_land".to_string(),
    }
}

pub struct DeckValidationService;

impl DeckValidationService {
    pub fn validate_commander_deck(
        conn: &Connection,
        oracle_db_path: Option<&Path>,
        entries: &[DeckCheckInputCard],
        profile: Option<&ForgeProfile>,
    ) -> AppResult<DeckValidationReport> {
        let mut official_errors = Vec::new();
        let mut warnings = Vec::new();
        let mut house_rule_violations = Vec::new();
        let mut unverified = Vec::new();

        let leaders: Vec<&DeckCheckInputCard> = entries.iter().filter(|e| e.commander).collect();
        let companions: Vec<&DeckCheckInputCard> = entries.iter().filter(|e| e.companion).collect();
        let deck_size: u32 = entries
            .iter()
            .filter(|e| !e.companion && !e.sideboard)
            .map(|e| e.quantity)
            .sum();

        if deck_size != 100 {
            official_errors.push(format!(
                "Servono esattamente 100 carte (inclusi i comandanti). Presenti: {deck_size}."
            ));
        }
        if leaders.is_empty() {
            official_errors.push("Nessun comandante designato.".to_string());
        } else if leaders.len() > 2 {
            official_errors.push("Sono presenti più di due comandanti.".to_string());
        }
        if leaders.iter().any(|l| l.quantity != 1) {
            official_errors
                .push("Ogni comandante deve essere presente in 1 sola copia.".to_string());
        }
        if entries.iter().any(|e| e.sideboard) {
            official_errors.push("Il formato Commander non prevede sideboard.".to_string());
        }
        if companions.len() > 1 || companions.iter().any(|c| c.quantity != 1) {
            official_errors.push("È consentito al massimo 1 compagno in 1 sola copia.".to_string());
        }

        let mut resolved: HashMap<usize, CatalogCard> = HashMap::new();
        for (idx, entry) in entries.iter().enumerate() {
            if let Some(card) = CardCatalogRepository::resolve_local(
                conn,
                oracle_db_path,
                entry.oracle_id.as_deref(),
                &entry.name,
            )? {
                resolved.insert(idx, card);
            } else if is_named_basic_land(&entry.name) {
                resolved.insert(idx, synthetic_basic_land_for_legality(&entry.name));
            } else {
                unverified.push(format!(
                    "{}: dati Oracle locali non presenti — impossibile verificare identità/legalità offline.",
                    entry.name
                ));
            }
        }

        let leader_cards: Vec<&CatalogCard> = entries
            .iter()
            .enumerate()
            .filter(|(_, e)| e.commander)
            .filter_map(|(i, _)| resolved.get(&i))
            .collect();

        if leaders.len() == 1 {
            if let Some(only) = leader_cards.first() {
                if !is_card_eligible_as_commander(only) {
                    official_errors
                        .push(format!("{} non risulta idoneo come comandante.", only.name));
                }
            }
        } else if leaders.len() == 2 && leader_cards.len() == 2 {
            let (a, b) = (leader_cards[0], leader_cards[1]);
            if !can_pair_commanders(a, b) {
                official_errors.push(format!(
                    "{} e {} non formano una coppia di comandanti valida (Partner / Background / Doctor's Companion).",
                    a.name, b.name
                ));
            }
        }

        let mut identity_set: HashSet<String> = HashSet::new();
        for c in &leader_cards {
            for col in &c.color_identity {
                identity_set.insert(col.to_uppercase());
            }
        }
        let mut color_identity: Vec<String> = identity_set.iter().cloned().collect();
        let wubrg = ["W", "U", "B", "R", "G"];
        color_identity.sort_by_key(|c| wubrg.iter().position(|o| o == c).unwrap_or(99));

        // Singleton aggregation (by canonical name, excluding companion/sideboard)
        let mut copy_counts: HashMap<String, (u32, Option<&CatalogCard>, String)> = HashMap::new();
        let game_changer_names = load_cached_game_changers(conn);
        let mut found_game_changers: Vec<String> = Vec::new();
        let mut seen_gc: HashSet<String> = HashSet::new();
        let mut has_mld = false;
        let mut has_extra_turns = false;
        let all_leaders_resolved = !leaders.is_empty() && leader_cards.len() == leaders.len();

        for (idx, entry) in entries.iter().enumerate() {
            let card = resolved.get(&idx);
            let cname = card.map_or(entry.name.as_str(), |c| c.name.as_str());
            let low = cname.trim().to_lowercase();

            if game_changer_names.contains(&low) && seen_gc.insert(low.clone()) {
                found_game_changers.push(cname.to_string());
            }

            if !entry.companion && !entry.sideboard {
                let slot = copy_counts
                    .entry(low.clone())
                    .or_insert((0, card, cname.to_string()));
                slot.0 += entry.quantity;
            }

            let Some(card) = card else {
                continue;
            };

            if is_mass_land_destruction(card) {
                has_mld = true;
            }
            if is_extra_turn_card(card) {
                has_extra_turns = true;
            }

            if entry.companion {
                let oracle_low = card.oracle_text.to_lowercase();
                if !oracle_low.contains("companion —") && !oracle_low.contains("companion—") {
                    official_errors.push(format!(
                        "{}: non risulta possedere l'abilità Companion.",
                        card.name
                    ));
                } else if normalize_card_name(&card.name) == "yorion, sky nomad" {
                    official_errors.push(
                        "Yorion, Sky Nomad: non può essere usato come Compagno in Commander (CR 903.5a impone esattamente 100 carte)."
                            .to_string(),
                    );
                }
            }

            if let Some(reason) = is_officially_banned_in_commander(card, entry.companion) {
                official_errors.push(format!("{}: {reason}", card.name));
            } else if card.legalities.is_empty() {
                warnings.push(format!(
                    "{}: tabella legalità Scryfall non presente localmente (verificato solo banlist offline).",
                    card.name
                ));
            }

            if all_leaders_resolved
                && card
                    .color_identity
                    .iter()
                    .any(|c| !identity_set.contains(&c.to_uppercase()))
            {
                official_errors.push(format!(
                    "{}: identità di colore ({}) incompatibile con il comandante ({}).",
                    card.name,
                    card.color_identity.join(""),
                    if color_identity.is_empty() {
                        "Incolore".to_string()
                    } else {
                        color_identity.join("")
                    }
                ));
            }

            // House rule checks (strictly separated from official errors!)
            if let Some(prof) = profile {
                let rules = &prof.rules;
                let tag = if prof.is_house_rule {
                    "Regola del gruppo"
                } else {
                    "Vincolo Bracket"
                };

                if rules.only_commons_uncommons {
                    let rar = card.rarity.as_deref().unwrap_or("").to_lowercase();
                    if !rar.is_empty() && rar != "common" && rar != "uncommon" {
                        house_rule_violations.push(format!(
                            "[{tag}] {}: rarità '{rar}' non ammessa (solo comuni/non comuni).",
                            card.name
                        ));
                    } else if rar.is_empty() {
                        warnings.push(format!(
                            "{}: rarità sconosciuta per controllo Common/Uncommon.",
                            card.name
                        ));
                    }
                }

                if rules.only_commons_uncommons
                    && !rules.only_basic_lands_with_exceptions.is_empty()
                {
                    let front_t = card.front_type_line();
                    let is_land = front_t.to_lowercase().contains("land");
                    let is_basic = front_t
                        .split_whitespace()
                        .any(|w| w.eq_ignore_ascii_case("Basic"));
                    if is_land && !is_basic {
                        let allowed = rules
                            .only_basic_lands_with_exceptions
                            .iter()
                            .any(|ex| ex.trim().eq_ignore_ascii_case(&card.name));
                        if !allowed {
                            house_rule_violations.push(format!(
                                "[{tag}] {}: terra non base esclusa dalla regola (ammessi solo tipi base e {}).",
                                card.name,
                                rules.only_basic_lands_with_exceptions.join(", ")
                            ));
                        }
                    }
                }

                if !rules.allow_mass_land_destruction && is_mass_land_destruction(card) {
                    house_rule_violations.push(format!(
                        "[{tag}] {}: possibile distruzione di massa delle terre (MLD).",
                        card.name
                    ));
                }
                if !rules.allow_extra_turn_chains && is_extra_turn_card(card) {
                    house_rule_violations.push(format!(
                        "[{tag}] {}: carta che concede turni extra.",
                        card.name
                    ));
                }
                if !rules.allow_oppressive_locks && is_oppressive_lock_piece(card) {
                    house_rule_violations.push(format!(
                        "[{tag}] {}: pezzo tipicamente associato a lock/stax pesanti.",
                        card.name
                    ));
                }
            }
        }

        for (low, (qty, card_opt, display_name)) in copy_counts {
            let is_named_basic = matches!(
                low.as_str(),
                "plains"
                    | "island"
                    | "swamp"
                    | "mountain"
                    | "forest"
                    | "wastes"
                    | "snow-covered plains"
                    | "snow-covered island"
                    | "snow-covered swamp"
                    | "snow-covered mountain"
                    | "snow-covered forest"
                    | "snow-covered wastes"
            );
            let limit = if let Some(card) = card_opt {
                deck_copy_limit(card)
            } else if is_named_basic {
                u32::MAX
            } else {
                1
            };
            if qty > limit {
                official_errors.push(format!(
                    "{display_name}: {qty} copie presenti (limite formato Commander: {limit})."
                ));
            }
        }

        found_game_changers.sort();
        let gc_count = found_game_changers.len();
        if let Some(prof) = profile {
            if let Some(max_gc) = prof.rules.max_game_changers {
                if gc_count > max_gc as usize {
                    house_rule_violations.push(format!(
                        "[{}] Presenti {gc_count} Game Changers (massimo consentito nel profilo '{}': {max_gc}).",
                        if prof.is_house_rule { "Regola del gruppo" } else { "Vincolo Bracket" },
                        prof.name
                    ));
                }
            }
        }

        let cached_combos = super::synergy::load_all_cached_spellbook_variants(conn);
        let deck_card_norms: HashSet<String> = resolved
            .values()
            .map(|c| normalize_card_name(&c.name))
            .collect();
        let cmc_by_norm: HashMap<String, f64> = resolved
            .values()
            .map(|c| (normalize_card_name(&c.name), c.cmc.unwrap_or(3.0)))
            .collect();
        let has_early_two_card_infinite = cached_combos.iter().any(|v| {
            let is_inf = v
                .produces
                .iter()
                .any(|p| p.feature.name.to_lowercase().contains("infinite"));
            if !is_inf || v.uses.is_empty() || v.uses.len() > 2 {
                return false;
            }
            let all_present = v
                .uses
                .iter()
                .all(|u| deck_card_norms.contains(&normalize_card_name(&u.card.name)));
            if !all_present {
                return false;
            }
            let total_cmc: f64 = v
                .uses
                .iter()
                .map(|u| {
                    cmc_by_norm
                        .get(&normalize_card_name(&u.card.name))
                        .copied()
                        .unwrap_or(3.0)
                })
                .sum();
            total_cmc <= 8.0
        });

        let estimated_bracket =
            if gc_count >= 4 || has_mld || has_extra_turns || has_early_two_card_infinite {
                "4–5".to_string()
            } else if gc_count >= 1 {
                "3".to_string()
            } else {
                "1–2".to_string()
            };

        let is_commander_legal = official_errors.is_empty() && unverified.is_empty();
        let meets_house_profile = is_commander_legal && house_rule_violations.is_empty();

        Ok(DeckValidationReport {
            is_commander_legal,
            meets_house_profile,
            deck_size,
            color_identity,
            game_changers_count: gc_count,
            game_changers: found_game_changers,
            estimated_bracket,
            official_errors,
            warnings,
            house_rule_violations,
            unverified,
        })
    }
}

pub fn is_mass_land_destruction(card: &CatalogCard) -> bool {
    let low_name = card.name.to_lowercase();
    if [
        "armageddon",
        "ravages of war",
        "jokulhaups",
        "obliterate",
        "decree of annihilation",
        "devastation",
        "catastrophe",
        "boom // bust",
        "ruination",
        "blood moon",
        "back to basics",
        "sunder",
    ]
    .contains(&low_name.as_str())
    {
        return true;
    }
    let oracle = card.oracle_text.to_lowercase();
    oracle.contains("destroy all lands")
        || oracle.contains("exile all lands")
        || oracle.contains("each player sacrifices all lands")
}

pub fn is_extra_turn_card(card: &CatalogCard) -> bool {
    let oracle = card.oracle_text.to_lowercase();
    oracle.contains("take an extra turn") || oracle.contains("takes an extra turn")
}

pub fn is_oppressive_lock_piece(card: &CatalogCard) -> bool {
    let low = card.name.to_lowercase();
    [
        "winter orb",
        "static orb",
        "stasis",
        "smokestack",
        "nether void",
        "trinisphere",
        "drannith magistrate",
        "knowledge pool",
        "possibility storm",
        "humility",
        "vorinclex, voice of hunger",
    ]
    .contains(&low.as_str())
}
