use rand::seq::SliceRandom;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet, VecDeque};
use std::sync::Arc;
use uuid::Uuid;

use super::rules::{
    get_card_definition, CardKind, DecisionKind, DecisionOption, Effect, ManaPool, PendingDecision,
    TriggerCondition,
};

pub type Id = Uuid;
pub type Result<T> = std::result::Result<T, String>;

#[derive(Clone, Serialize, Deserialize, Default)]
pub struct CardInfo {
    pub name: String,
    pub printing: Option<Id>,
    pub image: Option<String>,
    pub oracle: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub edition: Option<Edition>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub type_line: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub power: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub toughness: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub mana_cost: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub loyalty: Option<String>,
    #[serde(default)]
    pub loyalty_abilities: Vec<crate::duels::rules::types::LoyaltyAbilityInfo>,
    #[serde(default)]
    pub static_abilities: Vec<String>,
    #[serde(default = "default_rules_supported")]
    pub rules_supported: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub unsupported_reason: Option<String>,
}

fn default_rules_supported() -> bool {
    true
}

pub fn enrich_card_info(info: &Arc<CardInfo>) -> Arc<CardInfo> {
    if !info.loyalty_abilities.is_empty() || info.unsupported_reason.is_some() {
        return info.clone();
    }
    let def = get_card_definition(
        &info.name,
        info.type_line.as_deref(),
        info.oracle.as_deref(),
        info.mana_cost.as_deref(),
    );
    let mut enriched = (**info).clone();
    enriched.loyalty_abilities = def
        .loyalty_abilities
        .into_iter()
        .map(|la| crate::duels::rules::types::LoyaltyAbilityInfo {
            cost: la.cost,
            text: la.text,
            requires_target: la.requires_target,
        })
        .collect();
    enriched.static_abilities = def.static_abilities;
    enriched.rules_supported = def.rules_supported;
    enriched.unsupported_reason = def.unsupported_reason;
    Arc::new(enriched)
}

#[derive(Clone, Serialize, Deserialize)]
pub struct Edition {
    pub set: String,
    pub number: String,
    pub lang: String,
    pub name: String,
    pub oracle_id: Option<Id>,
    #[serde(default)]
    pub faces: Vec<Face>,
}

#[derive(Clone, Serialize, Deserialize)]
pub struct Face {
    pub name: String,
    pub image: Option<String>,
    pub oracle: Option<String>,
}

#[derive(Clone, Copy, Serialize, Deserialize)]
pub struct Position {
    pub x: u16,
    pub y: u16,
}

const MAT_LIMIT: u16 = 1000;
impl Position {
    fn offset(self, x: i32, y: i32) -> Self {
        Self {
            x: (i32::from(self.x) + x).clamp(0, MAT_LIMIT.into()) as u16,
            y: (i32::from(self.y) + y).clamp(0, MAT_LIMIT.into()) as u16,
        }
    }
}

#[derive(Clone, Serialize, Deserialize)]
pub struct DeckCard {
    #[serde(flatten)]
    pub info: Arc<CardInfo>,
    pub copies: u16,
    pub commander: bool,
}

#[derive(Clone, Serialize, Deserialize)]
pub struct Setup {
    pub name: String,
    pub color: u8,
    pub deck: Vec<DeckCard>,
}

#[derive(Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Stage {
    Lobby,
    Opening,
    Playing,
    Finished,
}

#[derive(Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Phase {
    Untap,
    Upkeep,
    Draw,
    Main,
    Combat,
    SecondMain,
    End,
    Cleanup,
}

impl Phase {
    #[allow(dead_code)]
    pub fn as_str(&self) -> &'static str {
        match self {
            Phase::Untap => "untap",
            Phase::Upkeep => "upkeep",
            Phase::Draw => "draw",
            Phase::Main => "main",
            Phase::Combat => "combat",
            Phase::SecondMain => "second_main",
            Phase::End => "end",
            Phase::Cleanup => "cleanup",
        }
    }
}

#[derive(Clone, Copy, PartialEq, Eq, Serialize, Debug)]
#[serde(rename_all = "snake_case")]
pub enum Zone {
    Library,
    Hand,
    Battlefield,
    Graveyard,
    Exile,
    Command,
    Stack,
}

#[derive(Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum To {
    Hand,
    Battlefield,
    Graveyard,
    Exile,
    Command,
    Top,
    Bottom,
}

#[derive(Clone, Serialize)]
pub struct Card {
    pub id: Id,
    pub owner: Id,
    pub controller: Id,
    pub info: Arc<CardInfo>,
    pub commander: bool,
    pub token: bool,
    pub zone: Zone,
    pub tapped: bool,
    pub rotation: u16,
    pub counters: BTreeMap<String, i16>,
    pub attachment: Option<Id>,
    pub attacking: Option<Id>,
    pub blocking: Option<Id>,
    #[serde(default)]
    pub blocked: bool,
    #[serde(default)]
    pub blockers: Vec<Id>,
    #[serde(default)]
    pub damage_marked: i16,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub position: Option<Position>,
    pub face: usize,
    pub commander_casts: u32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub loyalty_activated_turn: Option<u32>,
    #[serde(skip_serializing)]
    order: u64,
}

#[allow(dead_code)]
impl Card {
    pub fn is_creature(
        &self,
        eval_chars: Option<&crate::duels::rules::EvaluatedCardCharacteristics>,
    ) -> bool {
        if let Some(ec) = eval_chars {
            if ec.kinds.contains(&crate::duels::rules::CardKind::Creature) {
                return true;
            }
        }
        let type_line = self.info.type_line.as_deref().unwrap_or("").to_lowercase();
        if type_line.contains("creature") || type_line.contains("creatura") {
            return true;
        }
        let def = crate::duels::rules::get_card_definition(
            &self.info.name,
            self.info.type_line.as_deref(),
            self.info.oracle.as_deref(),
            self.info.mana_cost.as_deref(),
        );
        if def.kinds.contains(&crate::duels::rules::CardKind::Creature) {
            return true;
        }
        if self.info.power.is_some() && self.info.toughness.is_some() {
            return true;
        }
        false
    }

    pub fn has_haste(
        &self,
        eval_chars: Option<&crate::duels::rules::EvaluatedCardCharacteristics>,
    ) -> bool {
        if let Some(ec) = eval_chars {
            if ec.has_keyword(crate::duels::rules::KeywordAbility::Haste) {
                return true;
            }
        }
        let oracle = self.info.oracle.as_deref().unwrap_or("").to_lowercase();
        oracle.contains("haste")
            || oracle.contains("rapidità")
            || self.counters.get("haste").is_some_and(|&v| v > 0)
    }

    pub fn has_defender(
        &self,
        eval_chars: Option<&crate::duels::rules::EvaluatedCardCharacteristics>,
    ) -> bool {
        if let Some(ec) = eval_chars {
            if ec.has_keyword(crate::duels::rules::KeywordAbility::Defender) {
                return true;
            }
        }
        let oracle = self.info.oracle.as_deref().unwrap_or("").to_lowercase();
        oracle.contains("defender") || oracle.contains("difensore")
    }

    pub fn has_trample(&self) -> bool {
        let oracle = self.info.oracle.as_deref().unwrap_or("").to_lowercase();
        oracle.contains("trample")
            || oracle.contains("travolgere")
            || self.counters.get("trample").is_some_and(|&v| v > 0)
    }

    pub fn has_flying(
        &self,
        eval_chars: Option<&crate::duels::rules::EvaluatedCardCharacteristics>,
    ) -> bool {
        if let Some(ec) = eval_chars {
            if ec.has_keyword(crate::duels::rules::KeywordAbility::Flying) {
                return true;
            }
        }
        let oracle = self.info.oracle.as_deref().unwrap_or("").to_lowercase();
        oracle.contains("flying")
            || oracle.contains("volare")
            || self.counters.get("flying").is_some_and(|&v| v > 0)
    }

    pub fn has_reach(
        &self,
        eval_chars: Option<&crate::duels::rules::EvaluatedCardCharacteristics>,
    ) -> bool {
        if let Some(ec) = eval_chars {
            if ec.has_keyword(crate::duels::rules::KeywordAbility::Reach) {
                return true;
            }
        }
        let oracle = self.info.oracle.as_deref().unwrap_or("").to_lowercase();
        oracle.contains("reach")
            || oracle.contains("raggiungere")
            || self.counters.get("reach").is_some_and(|&v| v > 0)
    }

    pub fn has_deathtouch(&self) -> bool {
        let oracle = self.info.oracle.as_deref().unwrap_or("").to_lowercase();
        oracle.contains("deathtouch")
            || oracle.contains("tocco letale")
            || self.counters.get("deathtouch").is_some_and(|&v| v > 0)
    }

    pub fn has_lifelink(&self) -> bool {
        let oracle = self.info.oracle.as_deref().unwrap_or("").to_lowercase();
        oracle.contains("lifelink")
            || oracle.contains("legame vitale")
            || self.counters.get("lifelink").is_some_and(|&v| v > 0)
    }

    pub fn has_first_strike(&self) -> bool {
        let oracle = self.info.oracle.as_deref().unwrap_or("").to_lowercase();
        oracle.contains("first strike")
            || oracle.contains("attacco improvviso")
            || self.counters.get("first_strike").is_some_and(|&v| v > 0)
    }

    pub fn has_double_strike(&self) -> bool {
        let oracle = self.info.oracle.as_deref().unwrap_or("").to_lowercase();
        oracle.contains("double strike")
            || oracle.contains("doppio attacco")
            || self.counters.get("double_strike").is_some_and(|&v| v > 0)
    }

    pub fn effective_power(&self) -> i16 {
        let base = self
            .info
            .power
            .as_deref()
            .and_then(|p| p.parse::<i16>().ok())
            .unwrap_or(0);
        let plus = self.counters.get("+1/+1").copied().unwrap_or(0)
            + self.counters.get("+1/+0").copied().unwrap_or(0);
        let minus = self.counters.get("-1/-1").copied().unwrap_or(0);
        (base + plus - minus).max(0)
    }

    pub fn effective_toughness(&self) -> i16 {
        let base = self
            .info
            .toughness
            .as_deref()
            .and_then(|t| t.parse::<i16>().ok())
            .unwrap_or(0);
        let plus = self.counters.get("+1/+1").copied().unwrap_or(0);
        let minus = self.counters.get("-1/-1").copied().unwrap_or(0);
        base + plus - minus
    }
}

#[derive(Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Debug)]
pub struct Stops {
    pub upkeep: bool,
    pub draw: bool,
    pub main1: bool,
    pub combat: bool,
    pub attackers: bool,
    pub blockers: bool,
    pub main2: bool,
    pub end: bool,
    pub stack: bool,
}

impl Default for Stops {
    fn default() -> Self {
        Self {
            upkeep: false,
            draw: false,
            main1: true,
            combat: true,
            attackers: false,
            blockers: false,
            main2: false,
            end: false,
            stack: true,
        }
    }
}

impl Stops {
    pub fn none() -> Self {
        Self {
            upkeep: false,
            draw: false,
            main1: false,
            combat: false,
            attackers: false,
            blockers: false,
            main2: false,
            end: false,
            stack: false,
        }
    }

    pub fn all() -> Self {
        Self {
            upkeep: true,
            draw: true,
            main1: true,
            combat: true,
            attackers: true,
            blockers: true,
            main2: false,
            end: true,
            stack: true,
        }
    }
}

#[derive(Clone, Serialize)]
pub struct Player {
    pub id: Id,
    pub name: String,
    pub color: u8,
    pub life: i32,
    pub poison: i16,
    pub ready: bool,
    pub kept: bool,
    pub conceded: bool,
    pub library_count: usize,
    pub hand_count: usize,
    pub roll: Option<u16>,
    pub auto_pass: bool,
    #[serde(default)]
    pub mana_pool: ManaPool,
}

#[derive(Clone)]
pub(crate) struct Seat {
    pub(crate) public: Player,
    pub(crate) library: Vec<Id>,
    pub(crate) viewed: Vec<Id>,
    pub(crate) mulligans: usize,
    pub(crate) stops: Stops,
    pub(crate) hold_priority: bool,
}

#[derive(Clone, Serialize)]
pub struct StackItem {
    pub id: Id,
    pub actor: Id,
    pub name: String,
    pub card: Option<Id>,
    pub target: String,
    #[serde(default)]
    pub is_trigger: bool,
    #[serde(default)]
    pub source_card: Option<Id>,
    #[serde(skip)]
    pub effects: Vec<Effect>,
}

#[derive(Clone, Serialize)]
pub struct Damage {
    pub commander: Id,
    pub commander_name: String,
    pub receiver: Id,
    pub amount: i16,
}

#[derive(Clone, Serialize)]
pub struct View {
    pub revision: u64,
    pub host: Id,
    pub me: Id,
    pub stage: Stage,
    pub turn: u32,
    pub active: Option<Id>,
    pub phase: Phase,
    pub priority: Option<Id>,
    pub passes: usize,
    pub resolving: bool,
    pub players: Vec<Player>,
    pub battlefield: Vec<Card>,
    pub public_zones: Vec<Card>,
    pub hand: Vec<Card>,
    pub private_library: Vec<Card>,
    pub bottom_due: usize,
    pub stack: Vec<StackItem>,
    pub damage: Vec<Damage>,
    pub revealed: Vec<Card>,
    pub events: VecDeque<String>,
    pub hold_priority: bool,
    pub stops: Stops,
    pub max_players: usize,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pending_decision: Option<PendingDecision>,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum Action {
    Ready {
        value: bool,
    },
    Start,
    Mulligan,
    Keep {
        bottom: Vec<Id>,
    },
    Draw {
        count: usize,
    },
    Mill {
        count: usize,
    },
    Shuffle,
    Search,
    Look {
        count: usize,
    },
    Scry {
        top: Vec<Id>,
        bottom: Vec<Id>,
    },
    Surveil {
        to_graveyard: Vec<Id>,
        top: Vec<Id>,
    },
    RevealTop {
        count: usize,
    },
    RevealHand {
        cards: Vec<Id>,
    },
    CloseLibrary,
    Move {
        cards: Vec<Id>,
        to: To,
        shuffle: bool,
    },
    Place {
        cards: Vec<Id>,
        position: Position,
        #[serde(default)]
        pile: bool,
    },
    Flip {
        card: Id,
    },
    Tap {
        cards: Vec<Id>,
        value: bool,
    },
    UntapAll,
    Rotate {
        cards: Vec<Id>,
    },
    Arrange {
        cards: Vec<Id>,
    },
    Counter {
        cards: Vec<Id>,
        name: String,
        delta: i16,
    },
    Attach {
        cards: Vec<Id>,
        target: Option<Id>,
    },
    GiveControl {
        cards: Vec<Id>,
        player: Id,
    },
    Attack {
        cards: Vec<Id>,
        player: Option<Id>,
    },
    Block {
        cards: Vec<Id>,
        attacker: Option<Id>,
    },
    Token {
        name: String,
        count: usize,
    },
    Cast {
        card: Id,
        target: String,
    },
    Ability {
        name: String,
        target: String,
    },
    ChangeTarget {
        item: Id,
        target: String,
    },
    Respond,
    Pass,
    Advance,
    Resolve {
        to: To,
        countered: bool,
    },
    Life {
        delta: i16,
    },
    Poison {
        delta: i16,
    },
    CommanderDamage {
        commander: Id,
        receiver: Id,
        delta: i16,
        adjust_life: bool,
    },
    Roll {
        sides: u16,
    },
    AutoPass {
        enabled: bool,
    },
    SetStops {
        stops: Stops,
    },
    HoldPriority {
        enabled: bool,
    },
    CommandZoneChoice {
        card: Id,
        to_command: bool,
    },
    SetMaxPlayers {
        count: usize,
    },
    ActivatePassage {
        card: Id,
    },
    ResolvePassage {
        #[serde(default)]
        basic_land: Option<Id>,
    },
    ActivateMana {
        card: Id,
    },
    ActivateLoyalty {
        card: Id,
        ability_index: usize,
        #[serde(default)]
        target: Option<String>,
    },
    DecisionChoice {
        decision_id: Id,
        choice: String,
    },
    PassTurn,
    Correction,
    Concede,
}

#[derive(Clone)]
pub struct Game {
    pub revision: u64,
    pub host: Id,
    pub stage: Stage,
    pub(crate) players: Vec<Seat>,
    pub(crate) cards: BTreeMap<Id, Card>,
    pub(crate) stack: Vec<StackItem>,
    pub(crate) damage: Vec<Damage>,
    pub(crate) revealed: Vec<Card>,
    pub(crate) events: VecDeque<String>,
    pub(crate) active: Option<Id>,
    pub(crate) priority: Option<Id>,
    pub(crate) turn: u32,
    pub(crate) phase: Phase,
    pub(crate) passes: usize,
    pub(crate) resolving: bool,
    pub(crate) order: u64,
    pub(crate) duel: bool,
    pub max_players: usize,
    pub(crate) land_played_turn: Option<(Id, u32)>,
    pub(crate) pass_turn_actor: Option<Id>,
    pub(crate) pending_decision: Option<PendingDecision>,
    pub(crate) pending_decisions: Vec<PendingDecision>,
    pub(crate) continuous_effects: Vec<crate::duels::rules::ContinuousEffect>,
    pub(crate) replacement_effects: Vec<crate::duels::rules::ReplacementEffect>,
    pub(crate) pending_triggers: Vec<crate::duels::rules::TriggeredAbility>,
    pub(crate) delayed_triggers: Vec<crate::duels::rules::DelayedTrigger>,
}

fn check(condition: bool, message: &str) -> Result<()> {
    if condition {
        Ok(())
    } else {
        Err(message.into())
    }
}

fn label(text: &str, max: usize) -> bool {
    !text.trim().is_empty() && text.len() <= max && !text.chars().any(char::is_control)
}

fn card_image(value: &Option<String>) -> bool {
    value.as_ref().is_none_or(|url| {
        url.len() <= 700
            && reqwest::Url::parse(url).is_ok_and(|url| {
                url.scheme() == "https"
                    && url
                        .host_str()
                        .is_some_and(|h| h.ends_with("scryfall.io") || h.ends_with("scryfall.com"))
                    && url.username().is_empty()
                    && url.password().is_none()
            })
    })
}

pub fn is_land(info: &CardInfo) -> bool {
    let type_l = info.type_line.as_deref().unwrap_or("").to_lowercase();
    let name_l = info.name.to_lowercase();
    type_l.contains("land")
        || type_l.contains("terra")
        || name_l.contains("land")
        || name_l.contains("terra")
        || matches!(
            name_l.as_str(),
            "isola"
                | "pianura"
                | "palude"
                | "montagna"
                | "foresta"
                | "island"
                | "plains"
                | "swamp"
                | "mountain"
                | "forest"
        )
}

pub fn is_basic_land(info: &CardInfo) -> bool {
    let type_l = info.type_line.as_deref().unwrap_or("").to_lowercase();
    let name_l = info.name.to_lowercase();
    type_l.contains("basic")
        || type_l.contains("base")
        || name_l.contains("basic")
        || name_l.contains("base")
        || name_l.contains("land")
        || name_l.contains("terra")
        || matches!(
            name_l.as_str(),
            "isola"
                | "pianura"
                | "palude"
                | "montagna"
                | "foresta"
                | "island"
                | "plains"
                | "swamp"
                | "mountain"
                | "forest"
        )
}

pub fn is_passage_or_fetch(info: &CardInfo) -> bool {
    let name_l = info.name.to_lowercase();
    name_l.contains("fabled passage")
        || name_l.contains("passaggio leggendario")
        || name_l.contains("evolving wilds")
        || name_l.contains("distese sconfinate")
        || name_l.contains("terramorphic expanse")
        || name_l.contains("distese terramorfiche")
        || name_l.contains("cabaretti courtyard")
        || name_l.contains("riveteers overlook")
        || name_l.contains("maestros theater")
        || name_l.contains("obscura storefront")
        || name_l.contains("brokers hideout")
}

pub fn is_mana_source(info: &CardInfo) -> bool {
    let name_l = info.name.to_lowercase();
    let oracle_l = info.oracle.as_deref().unwrap_or("").to_lowercase();
    name_l.contains("sol ring")
        || name_l.contains("anello solare")
        || name_l.contains("signet")
        || name_l.contains("sigillo")
        || name_l.contains("llanowar")
        || name_l.contains("talisman")
        || name_l.contains("taliesmano")
        || name_l.contains("command tower")
        || name_l.contains("torre del comando")
        || oracle_l.contains("{t}: add")
        || oracle_l.contains("{t}: aggiungi")
}

pub fn parse_mana_cost_cmc(cost: &str) -> usize {
    if cost.is_empty() {
        return 0;
    }
    let mut cmc = 0;
    for token in cost.split('{').filter(|s| !s.is_empty()) {
        let inside = token.trim_end_matches('}');
        if let Ok(n) = inside.parse::<usize>() {
            cmc += n;
        } else if !inside.is_empty() && inside != "X" {
            cmc += 1;
        }
    }
    if cmc == 0 && !cost.is_empty() {
        cmc = cost
            .chars()
            .filter(|c| c.is_alphanumeric() && *c != '{' && *c != '}')
            .count();
    }
    cmc
}

impl Game {
    pub fn new(host: Id, setup: Setup) -> Result<Self> {
        let mut game = Self {
            revision: 0,
            host,
            stage: Stage::Lobby,
            players: vec![],
            cards: BTreeMap::new(),
            stack: vec![],
            damage: vec![],
            revealed: vec![],
            events: VecDeque::new(),
            active: None,
            priority: None,
            turn: 0,
            phase: Phase::Untap,
            passes: 0,
            resolving: false,
            order: 0,
            duel: false,
            max_players: 4,
            land_played_turn: None,
            pass_turn_actor: None,
            pending_decision: None,
            pending_decisions: vec![],
            continuous_effects: vec![],
            replacement_effects: vec![],
            pending_triggers: vec![],
            delayed_triggers: vec![],
        };
        game.join(host, setup)?;
        Ok(game)
    }

    pub fn join(&mut self, id: Id, setup: Setup) -> Result<()> {
        check(
            self.stage == Stage::Lobby && self.players.len() < self.max_players,
            "Stanza piena o partita già iniziata.",
        )?;
        let name = setup.name.trim();
        check(
            label(name, 48) && setup.color < 8,
            "Nickname o colore non valido.",
        )?;
        check(
            !self
                .players
                .iter()
                .any(|p| p.public.name.eq_ignore_ascii_case(name)),
            "Questo nickname è già in uso. Scegline un altro.",
        )?;
        let color = std::iter::once(setup.color)
            .chain(0..8)
            .find(|color| {
                self.players
                    .iter()
                    .all(|player| player.public.color != *color)
            })
            .expect("a four-seat room has a free color");
        let total: usize = setup.deck.iter().map(|card| card.copies as usize).sum();
        let commanders = setup.deck.iter().filter(|card| card.commander).count();
        check(
            (1..=2).contains(&commanders) && (7 + commanders..=250).contains(&total),
            "Il mazzo deve contenere uno o due comandanti e almeno sette altre carte.",
        )?;
        for card in &setup.deck {
            check(
                label(&card.info.name, 300)
                    && card.copies > 0
                    && (!card.commander || card.copies == 1)
                    && card
                        .info
                        .oracle
                        .as_ref()
                        .is_none_or(|value| value.len() <= 6000)
                    && card_image(&card.info.image)
                    && card.info.edition.as_ref().is_none_or(|edition| {
                        label(&edition.name, 300)
                            && label(&edition.set, 12)
                            && label(&edition.number, 32)
                            && label(&edition.lang, 10)
                            && edition.faces.len() <= 2
                            && edition.faces.iter().all(|face| {
                                label(&face.name, 300)
                                    && card_image(&face.image)
                                    && face.oracle.as_ref().is_none_or(|value| value.len() <= 6000)
                            })
                    }),
                "Il mazzo contiene una carta non valida.",
            )?;
        }
        let mut seat = Seat {
            public: Player {
                id,
                name: name.into(),
                color,
                life: 40,
                poison: 0,
                ready: false,
                kept: false,
                conceded: false,
                library_count: 0,
                hand_count: 0,
                roll: None,
                auto_pass: false,
                mana_pool: ManaPool::default(),
            },
            library: vec![],
            viewed: vec![],
            mulligans: 0,
            stops: Stops::default(),
            hold_priority: false,
        };
        for card in setup.deck {
            for _ in 0..card.copies {
                let zone = if card.commander {
                    Zone::Command
                } else {
                    Zone::Library
                };
                let id = self.insert(id, card.info.clone(), zone, card.commander, false);
                if zone == Zone::Library {
                    seat.library.push(id);
                }
            }
        }
        self.players.push(seat);
        self.log(format!("{name} entra al tavolo."));
        self.revision += 1;
        Ok(())
    }

    fn insert(
        &mut self,
        owner: Id,
        info: Arc<CardInfo>,
        zone: Zone,
        commander: bool,
        token: bool,
    ) -> Id {
        let info = enrich_card_info(&info);
        let id = Id::new_v4();
        let position = (zone == Zone::Battlefield).then(|| self.automatic_position(owner));
        self.order += 1;
        let mut counters = BTreeMap::new();
        if zone == Zone::Battlefield {
            let def = get_card_definition(
                &info.name,
                info.type_line.as_deref(),
                info.oracle.as_deref(),
                info.mana_cost.as_deref(),
            );
            if let Some(starting) = def.starting_loyalty {
                counters.insert("loyalty".into(), starting as i16);
            } else if let Some(ref loyalty_str) = info.loyalty {
                if let Ok(l) = loyalty_str.parse::<i16>() {
                    counters.insert("loyalty".into(), l);
                }
            }
        }
        self.cards.insert(
            id,
            Card {
                id,
                owner,
                controller: owner,
                info,
                commander,
                token,
                zone,
                tapped: false,
                rotation: 0,
                counters,
                attachment: None,
                attacking: None,
                blocking: None,
                blocked: false,
                blockers: vec![],
                damage_marked: 0,
                position,
                face: 0,
                commander_casts: 0,
                loyalty_activated_turn: None,
                order: self.order,
            },
        );
        id
    }

    fn automatic_position(&self, player: Id) -> Position {
        let occupied: BTreeSet<_> = self
            .cards
            .values()
            .filter(|card| card.controller == player && card.zone == Zone::Battlefield)
            .filter_map(|card| card.position.map(|position| (position.x, position.y)))
            .collect();
        let slot = (0..50)
            .find(|slot| !occupied.contains(&(slot % 10 * 110, slot / 10 * 245)))
            .unwrap_or((occupied.len() % 50) as u16);
        Position {
            x: slot % 10 * 110,
            y: slot / 10 * 245,
        }
    }

    fn log(&mut self, text: String) {
        if self.events.len() >= 90 {
            self.events.pop_front();
        }
        self.events.push_back(text);
    }

    pub(crate) fn seat(&self, id: Id) -> Result<usize> {
        self.players
            .iter()
            .position(|p| p.public.id == id)
            .ok_or("Giocatore non trovato.".into())
    }

    pub fn contains(&self, id: Id) -> bool {
        self.seat(id).is_ok()
    }
    pub fn participants(&self) -> impl Iterator<Item = Id> + '_ {
        self.players.iter().map(|seat| seat.public.id)
    }
    pub fn living(&self) -> usize {
        self.players
            .iter()
            .filter(|seat| !seat.public.conceded)
            .count()
    }

    fn next(&self, player: Id) -> Id {
        let index = self.seat(player).expect("seated player");
        self.players
            .iter()
            .cycle()
            .skip(index + 1)
            .take(self.players.len())
            .find(|p| !p.public.conceded)
            .map(|p| p.public.id)
            .unwrap_or(player)
    }

    fn open(&mut self) -> Result<()> {
        check(
            self.players.len() >= 2 && self.players.iter().all(|p| p.public.ready),
            "Servono almeno due giocatori, tutti pronti.",
        )?;
        self.duel = self.players.len() == 2;
        let mut candidates: Vec<_> = (0..self.players.len()).collect();
        while candidates.len() > 1 {
            let mut highest = 0;
            let mut winners = Vec::new();
            for index in candidates {
                let roll = rand::random_range(1..=20);
                self.players[index].public.roll = Some(roll);
                self.log(format!(
                    "{} tira d20 → {roll}.",
                    self.players[index].public.name
                ));
                if roll > highest {
                    highest = roll;
                    winners.clear();
                }
                if roll == highest {
                    winners.push(index);
                }
            }
            candidates = winners;
        }
        self.active = Some(self.players[candidates[0]].public.id);
        self.stage = Stage::Opening;
        for index in 0..self.players.len() {
            self.shuffle(index);
            self.draw(index, 7, Zone::Hand);
        }
        self.log(format!(
            "{} inizia. Ogni giocatore riceve sette carte.",
            self.players[candidates[0]].public.name
        ));
        Ok(())
    }

    fn shuffle(&mut self, seat: usize) {
        self.players[seat].library.shuffle(&mut rand::rng());
        self.players[seat].viewed.clear();
    }

    fn draw(&mut self, seat: usize, count: usize, zone: Zone) -> usize {
        self.players[seat].viewed.clear();
        let mut taken = 0;
        for _ in 0..count {
            let Some(id) = self.players[seat].library.pop() else {
                break;
            };
            self.order += 1;
            let card = self.cards.get_mut(&id).expect("library card");
            card.zone = zone;
            card.order = self.order;
            taken += 1;
        }
        if taken > 0 && zone == Zone::Hand {
            let player_id = self.players[seat].public.id;
            self.emit_event(crate::duels::rules::GameEvent::CardDrawn {
                player: player_id,
                count: taken,
            });
        }
        taken
    }

    fn relocate(&mut self, id: Id, to: To) {
        let card = &self.cards[&id];
        let seat = self.seat(card.owner).expect("owner");
        let previous = card.zone;
        let token = card.token;
        let card_name = card.info.name.clone();
        let was_creature = card
            .info
            .type_line
            .as_deref()
            .unwrap_or("")
            .to_lowercase()
            .contains("creature")
            || card.info.power.is_some()
            || get_card_definition(
                &card.info.name,
                card.info.type_line.as_deref(),
                card.info.oracle.as_deref(),
                card.info.mana_cost.as_deref(),
            )
            .kinds
            .contains(&crate::duels::rules::CardKind::Creature);
        let controller = card.controller;
        let was_battlefield = previous == Zone::Battlefield;

        if previous == Zone::Library {
            self.players[seat]
                .library
                .retain(|candidate| *candidate != id);
            self.players[seat].viewed.clear();
        }
        if was_battlefield && to != To::Battlefield {
            for other in self.cards.values_mut() {
                if other.attachment == Some(id) {
                    other.attachment = None;
                }
                if other.blocking == Some(id) {
                    other.blocking = None;
                }
            }
            if to == To::Graveyard && was_creature {
                self.emit_event(crate::duels::rules::GameEvent::CreatureDied {
                    card_id: id,
                    controller,
                    name: card_name.clone(),
                });
            }
            self.emit_event(crate::duels::rules::GameEvent::PermanentLeft {
                card_id: id,
                controller,
                name: card_name.clone(),
                was_creature,
            });
        }
        if token && to != To::Battlefield {
            self.cards.remove(&id);
            return;
        }
        let zone = match to {
            To::Hand => Zone::Hand,
            To::Battlefield => Zone::Battlefield,
            To::Graveyard => Zone::Graveyard,
            To::Exile => Zone::Exile,
            To::Command => Zone::Command,
            To::Top | To::Bottom => Zone::Library,
        };
        let position = (zone == Zone::Battlefield && zone != previous)
            .then(|| self.automatic_position(controller));
        if zone == Zone::Library {
            let player = &mut self.players[seat];
            player.viewed.clear();
            if to == To::Top {
                player.library.push(id);
            } else {
                player.library.insert(0, id);
            }
        }
        self.order += 1;
        let (
            is_entering_battlefield,
            entering_ctrl,
            entering_name,
            entering_is_cr,
            entering_is_land,
        ) = {
            let card = self.cards.get_mut(&id).expect("existing card");
            card.order = self.order;
            if zone != previous {
                card.zone = zone;
                if zone != Zone::Battlefield {
                    card.controller = card.owner;
                }
                card.tapped = false;
                card.rotation = 0;
                card.counters.clear();
                card.attachment = None;
                card.attacking = None;
                card.blocking = None;
                card.position = position;
                card.face = 0;
                card.loyalty_activated_turn = None;

                if zone == Zone::Battlefield {
                    let def = get_card_definition(
                        &card.info.name,
                        card.info.type_line.as_deref(),
                        card.info.oracle.as_deref(),
                        card.info.mana_cost.as_deref(),
                    );
                    if let Some(starting) = def.starting_loyalty {
                        card.counters.insert("loyalty".into(), starting as i16);
                    } else if let Some(ref loyalty_str) = card.info.loyalty {
                        if let Ok(l) = loyalty_str.parse::<i16>() {
                            card.counters.insert("loyalty".into(), l);
                        }
                    }

                    // CR 614.1c / CR 614.12: ETB replacement effects
                    let is_cr = card
                        .info
                        .type_line
                        .as_deref()
                        .unwrap_or("")
                        .to_lowercase()
                        .contains("creature")
                        || def.kinds.contains(&crate::duels::rules::CardKind::Creature);
                    let is_pw = card
                        .info
                        .type_line
                        .as_deref()
                        .unwrap_or("")
                        .to_lowercase()
                        .contains("planeswalker")
                        || def
                            .kinds
                            .contains(&crate::duels::rules::CardKind::Planeswalker);
                    let is_tok = card.token;

                    let is_land_c = card
                        .info
                        .type_line
                        .as_deref()
                        .unwrap_or("")
                        .to_lowercase()
                        .contains("land")
                        || is_land(&card.info);
                    let is_basic_c = card
                        .info
                        .type_line
                        .as_deref()
                        .unwrap_or("")
                        .to_lowercase()
                        .contains("basic");

                    let etb_mods = crate::duels::rules::evaluate_etb_replacements_with_land(
                        id,
                        card.controller,
                        is_cr,
                        is_pw,
                        is_tok,
                        is_land_c,
                        is_basic_c,
                        &self.replacement_effects,
                    );

                    if etb_mods.tapped || def.static_abilities.iter().any(|s| s == "enters_tapped")
                    {
                        card.tapped = true;
                    }
                    for (c_name, c_count) in etb_mods.starting_counters {
                        *card.counters.entry(c_name).or_insert(0) += c_count;
                    }

                    let is_land_c = card
                        .info
                        .type_line
                        .as_deref()
                        .unwrap_or("")
                        .to_lowercase()
                        .contains("land")
                        || is_land(&card.info);

                    (
                        true,
                        card.controller,
                        card.info.name.clone(),
                        is_cr,
                        is_land_c,
                    )
                } else {
                    (false, card.controller, card.info.name.clone(), false, false)
                }
            } else {
                (false, card.controller, card.info.name.clone(), false, false)
            }
        };

        if is_entering_battlefield {
            self.emit_event(crate::duels::rules::GameEvent::PermanentEntered {
                card_id: id,
                controller: entering_ctrl,
                name: entering_name,
                is_creature: entering_is_cr,
                is_land: entering_is_land,
            });
        }
    }

    fn verify_ids(&self, actor: Id, ids: &[Id], eligible: impl Fn(&Card) -> bool) -> Result<()> {
        check(
            !ids.is_empty()
                && ids.len() <= 250
                && ids.iter().collect::<BTreeSet<_>>().len() == ids.len()
                && ids.iter().all(|id| {
                    self.cards
                        .get(id)
                        .is_some_and(|card| card.controller == actor && eligible(card))
                }),
            "La selezione contiene carte indisponibili.",
        )
    }

    fn board_ids(&self, actor: Id, cards: &[Id]) -> Result<()> {
        self.verify_ids(actor, cards, |card| card.zone == Zone::Battlefield)
    }

    fn expect_priority(&self, actor: Id) -> Result<()> {
        check(
            self.priority == Some(actor) && !self.resolving,
            "Attendi la tua priorità o la risoluzione in corso.",
        )
    }

    fn advance(&mut self) {
        self.passes = 0;
        // CR 106.4: I mana pool non spesi si svuotano alla fine di ogni fase o sottofase.
        for player in &mut self.players {
            player.public.mana_pool.clear();
        }
        let active = self.active.expect("active player");
        self.phase = match self.phase {
            Phase::Untap => Phase::Upkeep,
            Phase::Upkeep if self.duel && self.turn == 1 => {
                self.log("Il primo giocatore salta la fase di pesca nel duello a due.".into());
                Phase::Main
            }
            Phase::Upkeep => Phase::Draw,
            Phase::Draw => Phase::Main,
            Phase::Main => Phase::Combat,
            Phase::Combat => {
                self.resolve_combat_damage();
                Phase::SecondMain
            }
            Phase::SecondMain => Phase::End,
            Phase::End => Phase::Cleanup,
            Phase::Cleanup => {
                let next = self.next(active);
                self.active = Some(next);
                self.turn += 1;
                let seat = self.seat(next).expect("seated player");
                self.log(format!(
                    "Turno {} · {}.",
                    self.turn, self.players[seat].public.name
                ));
                for card in self.cards.values_mut() {
                    if card.controller == next && card.zone == Zone::Battlefield {
                        card.tapped = false;
                    }
                    card.damage_marked = 0;
                    card.counters.remove("+1/+0");
                }
                self.continuous_effects.retain(|e| {
                    e.duration != crate::duels::rules::EffectDuration::UntilEndOfTurn
                        && e.duration != crate::duels::rules::EffectDuration::UntilEndOfCombat
                });
                self.land_played_turn = None;
                self.pass_turn_actor = None;
                Phase::Untap
            }
        };
        if self.phase == Phase::SecondMain {
            self.continuous_effects
                .retain(|e| e.duration != crate::duels::rules::EffectDuration::UntilEndOfCombat);
            for card in self.cards.values_mut() {
                card.attacking = None;
                card.blocking = None;
                card.blocked = false;
                card.blockers.clear();
            }
        }
        if self.phase == Phase::Upkeep {
            self.trigger_phase_event(
                crate::duels::rules::TriggerCondition::AtBeginningOfUpkeep,
                active,
            );
        }
        if self.phase == Phase::Draw {
            self.trigger_phase_event(
                crate::duels::rules::TriggerCondition::AtBeginningOfDrawStep,
                active,
            );
            let seat = self.seat(active).expect("active seat");
            let count = self.draw(seat, 1, Zone::Hand);
            self.log(format!(
                "{} pesca {count} nella fase di pesca.",
                self.players[seat].public.name
            ));
        }
        if self.phase == Phase::Combat {
            self.trigger_phase_event(
                crate::duels::rules::TriggerCondition::AtBeginningOfCombat,
                active,
            );
        }
        if self.phase == Phase::End {
            self.trigger_phase_event(
                crate::duels::rules::TriggerCondition::AtBeginningOfEndStep,
                active,
            );
            // CR 603.7: Fire delayed triggers targeting the end step
            let mut end_delayed = Vec::new();
            self.delayed_triggers.retain(|dt| {
                if dt.target_phase == "end" {
                    end_delayed.push(dt.clone());
                    false
                } else {
                    true
                }
            });
            for dt in end_delayed {
                self.queue_trigger(crate::duels::rules::TriggeredAbility::new(
                    dt.source_card_id,
                    dt.source_name,
                    dt.controller,
                    crate::duels::rules::TriggerCondition::AtBeginningOfEndStep,
                    dt.description,
                    dt.effects,
                ));
            }
            self.flush_pending_triggers();
        }
        self.priority = if matches!(self.phase, Phase::Untap | Phase::Cleanup) {
            None
        } else {
            self.active
        };
    }

    pub fn pass_one(&mut self, actor: Id) -> Result<()> {
        self.expect_priority(actor)?;
        self.passes += 1;
        if self.passes >= self.living() {
            if self.stack.is_empty() {
                self.advance();
            } else {
                self.resolving = true;
                self.priority = None;
            }
        } else {
            self.priority = Some(self.next(actor));
        }
        Ok(())
    }

    pub fn should_auto_pass(&self, actor: Id) -> bool {
        let Ok(seat_idx) = self.seat(actor) else {
            return false;
        };
        let seat = &self.players[seat_idx];
        if seat.public.conceded {
            return true;
        }
        if self.pass_turn_actor == Some(actor) && self.stack.is_empty() {
            return true;
        }
        if !seat.public.auto_pass {
            return false;
        }
        if seat.hold_priority {
            return false;
        }
        if !self.stack.is_empty() {
            return !seat.stops.stack;
        }
        let is_stopped = match self.phase {
            Phase::Untap => false,
            Phase::Upkeep => seat.stops.upkeep,
            Phase::Draw => seat.stops.draw,
            Phase::Main => seat.stops.main1 && self.active == Some(actor),
            Phase::Combat => {
                if self.active == Some(actor) {
                    seat.stops.combat || seat.stops.attackers
                } else {
                    seat.stops.combat || seat.stops.blockers
                }
            }
            Phase::SecondMain => seat.stops.main2 && self.active == Some(actor),
            Phase::End => seat.stops.end,
            Phase::Cleanup => false,
        };
        !is_stopped
    }

    pub fn process_auto_pass(&mut self) {
        let mut count = 0;
        while count < 32 {
            count += 1;
            if self.stage != Stage::Playing || self.resolving {
                break;
            }
            if let Some(actor) = self.priority {
                if self.should_auto_pass(actor) {
                    if self.pass_one(actor).is_err() {
                        break;
                    }
                } else {
                    break;
                }
            } else if let Some(active) = self.active {
                // If priority is None (Untap or Cleanup) and active player auto-passes
                if self.should_auto_pass(active) && self.stack.is_empty() {
                    self.advance();
                } else {
                    break;
                }
            } else {
                break;
            }
        }
    }

    pub(crate) fn free_mulligans(&self) -> usize {
        if self.duel {
            0
        } else {
            1
        }
    }

    pub(crate) fn bottom_due(&self, seat: &Seat) -> usize {
        seat.mulligans.saturating_sub(self.free_mulligans())
    }

    fn finish_opening(&mut self) {
        if self.stage == Stage::Opening
            && self
                .players
                .iter()
                .all(|p| p.public.kept || p.public.conceded)
        {
            self.stage = Stage::Playing;
            self.turn = 1;
            let first = self
                .seat(self.active.expect("active player"))
                .expect("seated player");
            self.phase = Phase::Untap;
            self.priority = None;
            self.land_played_turn = None;
            self.pass_turn_actor = None;
            self.log(format!(
                "Mani confermate. Turno 1 · {}.",
                self.players[first].public.name
            ));
            self.process_auto_pass();
        }
    }

    fn concede(&mut self, actor: Id, seat: usize) {
        self.cards.retain(|_, card| card.owner != actor);
        if self.stage == Stage::Lobby {
            self.players.remove(seat);
            return;
        }
        self.players[seat].public.conceded = true;
        self.players[seat].viewed.clear();
        self.players[seat].library.clear();
        let remaining: BTreeSet<_> = self.cards.keys().copied().collect();
        for card in self.cards.values_mut() {
            if card.controller == actor {
                card.controller = card.owner;
            }
            if card.attacking == Some(actor) {
                card.attacking = None;
            }
            if card.attachment.is_some_and(|id| !remaining.contains(&id)) {
                card.attachment = None;
            }
            if card.blocking.is_some_and(|id| !remaining.contains(&id)) {
                card.blocking = None;
            }
        }
        self.stack.retain(|item| {
            item.actor != actor && item.card.is_none_or(|id| remaining.contains(&id))
        });
        self.passes = 0;
        let was_resolving = self.resolving;
        self.resolving = false;
        if self.living() <= 1 {
            self.stage = Stage::Finished;
            self.priority = None;
        } else if self.active == Some(actor) {
            self.active = Some(self.next(actor));
            self.turn += u32::from(self.stage == Stage::Playing);
            self.phase = Phase::Untap;
            self.priority = if self.stack.is_empty() {
                None
            } else {
                self.active
            };
        } else if self.priority == Some(actor) {
            self.priority = Some(self.next(actor));
        } else if was_resolving {
            self.priority = self.active;
        }
        self.finish_opening();
    }

    pub fn resolve_combat_damage(&mut self) {
        let active_player = match self.active {
            Some(p) => p,
            None => return,
        };

        // Gather all attacking cards controlled by active_player on battlefield
        let attacking_ids: Vec<Id> = self
            .cards
            .iter()
            .filter(|(_, c)| {
                c.controller == active_player
                    && c.zone == Zone::Battlefield
                    && c.attacking.is_some()
            })
            .map(|(id, _)| *id)
            .collect();

        if attacking_ids.is_empty() {
            return;
        }

        let has_first_strike_combatant = attacking_ids.iter().any(|&aid| {
            self.cards
                .get(&aid)
                .is_some_and(|c| c.has_first_strike() || c.has_double_strike())
                || self.cards.get(&aid).is_some_and(|c| {
                    c.blockers.iter().any(|bid| {
                        self.cards
                            .get(bid)
                            .is_some_and(|b| b.has_first_strike() || b.has_double_strike())
                    })
                })
        });

        if has_first_strike_combatant {
            self.log(
                "⚔️⚡ Fase di Danno da Combattimento: Primo Impatto (CR 702.4 / CR 702.7)..."
                    .into(),
            );
            self.execute_combat_damage_pass(&attacking_ids, true, false);
            self.check_state_based_actions();

            self.log("⚔️ Fase di Danno da Combattimento: Danno Regolare...".into());
            self.execute_combat_damage_pass(&attacking_ids, false, true);
            self.check_state_based_actions();
        } else {
            self.log("⚔️ Risoluzione del danno da combattimento (CR 510)...".into());
            self.execute_combat_damage_pass(&attacking_ids, false, false);
            self.check_state_based_actions();
        }
    }

    fn execute_combat_damage_pass(
        &mut self,
        attacking_ids: &[Id],
        is_first_strike: bool,
        is_regular_after_first_strike: bool,
    ) {
        let active_player = match self.active {
            Some(p) => p,
            None => return,
        };

        let eval_chars = self.evaluate_characteristics();

        for &att_id in attacking_ids {
            let (
                att_name,
                att_power,
                att_trample,
                att_deathtouch,
                att_lifelink,
                att_first_strike,
                att_double_strike,
                att_blocked,
                att_blocker_ids,
                target_id,
                is_commander,
            ) = {
                let att = match self.cards.get(&att_id) {
                    Some(c) if c.zone == Zone::Battlefield => c,
                    _ => continue,
                };
                let ec = eval_chars.get(&att_id);
                let p = ec.map(|c| c.power).unwrap_or(att.effective_power());
                let tr = ec.map_or(att.has_trample(), |c| {
                    c.has_keyword(crate::duels::rules::KeywordAbility::Trample)
                });
                let dt = ec.map_or(att.has_deathtouch(), |c| {
                    c.has_keyword(crate::duels::rules::KeywordAbility::Deathtouch)
                });
                let ll = ec.map_or(att.has_lifelink(), |c| {
                    c.has_keyword(crate::duels::rules::KeywordAbility::Lifelink)
                });
                let fs = ec.map_or(att.has_first_strike(), |c| {
                    c.has_keyword(crate::duels::rules::KeywordAbility::FirstStrike)
                });
                let ds = ec.map_or(att.has_double_strike(), |c| {
                    c.has_keyword(crate::duels::rules::KeywordAbility::DoubleStrike)
                });
                (
                    att.info.name.clone(),
                    p,
                    tr,
                    dt,
                    ll,
                    fs,
                    ds,
                    att.blocked,
                    att.blockers.clone(),
                    att.attacking,
                    att.commander,
                )
            };

            let att_participates = if is_first_strike {
                att_first_strike || att_double_strike
            } else if is_regular_after_first_strike {
                att_double_strike || !att_first_strike
            } else {
                true
            };

            let Some(target) = target_id else {
                continue;
            };

            if !att_blocked {
                // UNBLOCKED ATTACKER
                if att_participates && att_power > 0 {
                    if let Ok(target_seat) = self.seat(target) {
                        let target_name = self.players[target_seat].public.name.clone();
                        let eff_dmg = self.calculate_effective_damage(
                            att_power,
                            Some(att_id),
                            active_player,
                            true,
                            target,
                            target,
                            crate::duels::rules::AppliedReplacementOrder::Default,
                        );
                        self.players[target_seat].public.life = self.players[target_seat]
                            .public
                            .life
                            .saturating_sub(eff_dmg as i32);
                        if is_commander {
                            self.damage.push(Damage {
                                commander: att_id,
                                commander_name: att_name.clone(),
                                receiver: target,
                                amount: eff_dmg,
                            });
                        }
                        self.emit_event(crate::duels::rules::GameEvent::CombatDamageDealt {
                            source: att_id,
                            target_player: Some(target),
                            target_card: None,
                            amount: eff_dmg,
                        });
                        if att_lifelink {
                            if let Ok(att_seat) = self.seat(active_player) {
                                self.players[att_seat].public.life = self.players[att_seat]
                                    .public
                                    .life
                                    .saturating_add(eff_dmg as i32);
                                self.on_life_gained(active_player, eff_dmg);
                            }
                        }
                        self.log(format!(
                            "💥 {att_name} infligge {eff_dmg} danni da combattimento a {target_name}."
                        ));
                    } else if let Some((pw_ctrl, pw_name, cur_loyalty)) =
                        self.cards.get(&target).map(|c| {
                            (
                                c.controller,
                                c.info.name.clone(),
                                c.counters.get("loyalty").copied().unwrap_or(0),
                            )
                        })
                    {
                        let eff_dmg = self.calculate_effective_damage(
                            att_power,
                            Some(att_id),
                            active_player,
                            false,
                            target,
                            pw_ctrl,
                            crate::duels::rules::AppliedReplacementOrder::Default,
                        );
                        let new_loyalty = cur_loyalty.saturating_sub(eff_dmg);
                        if let Some(pw) = self.cards.get_mut(&target) {
                            pw.counters.insert("loyalty".into(), new_loyalty);
                        }
                        if att_lifelink {
                            if let Ok(att_seat) = self.seat(active_player) {
                                self.players[att_seat].public.life = self.players[att_seat]
                                    .public
                                    .life
                                    .saturating_add(eff_dmg as i32);
                            }
                        }
                        self.log(format!(
                            "💥 {att_name} infligge {eff_dmg} danni da combattimento a {pw_name} (fedeltà: {new_loyalty})."
                        ));
                    }
                }
            } else {
                // BLOCKED ATTACKER (CR 509.1h & CR 510.1c)
                let active_blockers: Vec<Id> = att_blocker_ids
                    .into_iter()
                    .filter(|bid| {
                        self.cards
                            .get(bid)
                            .is_some_and(|c| c.zone == Zone::Battlefield)
                    })
                    .collect();

                if active_blockers.is_empty() {
                    // All blockers left the battlefield (sacrificed, bounced, destroyed, exiled)
                    if att_participates {
                        if att_trample && att_power > 0 {
                            // CR 702.19c: With trample, full damage carries over to the defending player/planeswalker!
                            if let Ok(target_seat) = self.seat(target) {
                                let target_name = self.players[target_seat].public.name.clone();
                                let eff_trample = self.calculate_effective_damage(
                                    att_power,
                                    Some(att_id),
                                    active_player,
                                    true,
                                    target,
                                    target,
                                    crate::duels::rules::AppliedReplacementOrder::Default,
                                );
                                self.players[target_seat].public.life = self.players[target_seat]
                                    .public
                                    .life
                                    .saturating_sub(eff_trample as i32);
                                if is_commander {
                                    self.damage.push(Damage {
                                        commander: att_id,
                                        commander_name: att_name.clone(),
                                        receiver: target,
                                        amount: eff_trample,
                                    });
                                }
                                if att_lifelink {
                                    if let Ok(att_seat) = self.seat(active_player) {
                                        self.players[att_seat].public.life = self.players[att_seat]
                                            .public
                                            .life
                                            .saturating_add(eff_trample as i32);
                                    }
                                }
                                self.log(format!(
                                    "🌪️ {att_name} ha travolgere e tutti i bloccanti hanno lasciato il campo: infligge {eff_trample} danni a {target_name}!"
                                ));
                            } else if let Some((pw_ctrl, pw_name, cur_loyalty)) =
                                self.cards.get(&target).map(|c| {
                                    (
                                        c.controller,
                                        c.info.name.clone(),
                                        c.counters.get("loyalty").copied().unwrap_or(0),
                                    )
                                })
                            {
                                let eff_trample = self.calculate_effective_damage(
                                    att_power,
                                    Some(att_id),
                                    active_player,
                                    false,
                                    target,
                                    pw_ctrl,
                                    crate::duels::rules::AppliedReplacementOrder::Default,
                                );
                                let new_loyalty = cur_loyalty.saturating_sub(eff_trample);
                                if let Some(pw) = self.cards.get_mut(&target) {
                                    pw.counters.insert("loyalty".into(), new_loyalty);
                                }
                                if att_lifelink {
                                    if let Ok(att_seat) = self.seat(active_player) {
                                        self.players[att_seat].public.life = self.players[att_seat]
                                            .public
                                            .life
                                            .saturating_add(eff_trample as i32);
                                    }
                                }
                                self.log(format!(
                                    "🌪️ {att_name} ha travolgere e tutti i bloccanti hanno lasciato il campo: infligge {eff_trample} danni a {pw_name}!"
                                ));
                            }
                        } else {
                            // CR 510.1c: Blocked with no remaining blockers -> 0 damage assigned!
                            self.log(format!(
                                "🛡️ {att_name} rimane bloccata (CR 509.1h), ma il bloccatore ha lasciato il campo prima del danno: infligge 0 danni (CR 510.1c)."
                            ));
                        }
                    }
                } else {
                    // Active blockers exist: assign damage simultaneously (Foundations 2024)
                    let mut remaining_power = att_power;
                    let mut total_att_damage_dealt: i16 = 0;

                    for b_id in &active_blockers {
                        let (
                            b_name,
                            b_toughness,
                            b_power,
                            b_lifelink,
                            b_first_strike,
                            b_double_strike,
                            b_controller,
                        ) = {
                            let b = self.cards.get(b_id).unwrap();
                            let bec = eval_chars.get(b_id);
                            (
                                b.info.name.clone(),
                                bec.map(|c| c.toughness).unwrap_or(b.effective_toughness()),
                                bec.map(|c| c.power).unwrap_or(b.effective_power()),
                                bec.map_or(b.has_lifelink(), |c| {
                                    c.has_keyword(crate::duels::rules::KeywordAbility::Lifelink)
                                }),
                                bec.map_or(b.has_first_strike(), |c| {
                                    c.has_keyword(crate::duels::rules::KeywordAbility::FirstStrike)
                                }),
                                bec.map_or(b.has_double_strike(), |c| {
                                    c.has_keyword(crate::duels::rules::KeywordAbility::DoubleStrike)
                                }),
                                b.controller,
                            )
                        };

                        if att_participates && remaining_power > 0 {
                            let lethal_needed = if att_deathtouch {
                                1
                            } else {
                                b_toughness.max(1)
                            };
                            let assign = remaining_power.min(lethal_needed);
                            remaining_power -= assign;
                            total_att_damage_dealt += assign;

                            let eff_assign = self.calculate_effective_damage(
                                assign,
                                Some(att_id),
                                active_player,
                                false,
                                *b_id,
                                b_controller,
                                crate::duels::rules::AppliedReplacementOrder::Default,
                            );

                            if let Some(b_card) = self.cards.get_mut(b_id) {
                                b_card.damage_marked += eff_assign;
                                self.log(format!(
                                    "⚔️ {att_name} assegna {eff_assign} danni a {b_name}."
                                ));
                            }
                        }

                        // Blocker strikes back if it participates in this damage step
                        let b_participates = if is_first_strike {
                            b_first_strike || b_double_strike
                        } else if is_regular_after_first_strike {
                            b_double_strike || !b_first_strike
                        } else {
                            true
                        };

                        if b_participates && b_power > 0 {
                            let eff_counter = self.calculate_effective_damage(
                                b_power,
                                Some(*b_id),
                                b_controller,
                                false,
                                att_id,
                                active_player,
                                crate::duels::rules::AppliedReplacementOrder::Default,
                            );
                            if let Some(att_card) = self.cards.get_mut(&att_id) {
                                att_card.damage_marked += eff_counter;
                                self.log(format!(
                                    "🛡️ {b_name} contrattacca infliggendo {eff_counter} danni a {att_name}."
                                ));
                            }
                            if b_lifelink {
                                if let Ok(b_seat) = self.seat(b_controller) {
                                    self.players[b_seat].public.life = self.players[b_seat]
                                        .public
                                        .life
                                        .saturating_add(eff_counter as i32);
                                    self.on_life_gained(b_controller, eff_counter);
                                }
                            }
                        }
                    }

                    // Excess trample damage to player/planeswalker
                    if att_participates && att_trample && remaining_power > 0 {
                        total_att_damage_dealt += remaining_power;
                        if let Ok(target_seat) = self.seat(target) {
                            let target_name = self.players[target_seat].public.name.clone();
                            let eff_excess = self.calculate_effective_damage(
                                remaining_power,
                                Some(att_id),
                                active_player,
                                true,
                                target,
                                target,
                                crate::duels::rules::AppliedReplacementOrder::Default,
                            );
                            self.players[target_seat].public.life = self.players[target_seat]
                                .public
                                .life
                                .saturating_sub(eff_excess as i32);
                            self.emit_event(crate::duels::rules::GameEvent::CombatDamageDealt {
                                source: att_id,
                                target_player: Some(target),
                                target_card: None,
                                amount: eff_excess,
                            });
                            self.log(format!(
                                "🌪️ {att_name} travolge oltre i bloccanti assegnando {eff_excess} danni a {target_name}!"
                            ));
                        }
                    }

                    if att_participates && att_lifelink && total_att_damage_dealt > 0 {
                        if let Ok(att_seat) = self.seat(active_player) {
                            self.players[att_seat].public.life = self.players[att_seat]
                                .public
                                .life
                                .saturating_add(total_att_damage_dealt as i32);
                            self.on_life_gained(active_player, total_att_damage_dealt);
                        }
                    }
                }
            }
        }
    }

    pub fn check_state_based_actions(&mut self) -> bool {
        let mut action_taken = false;
        let num_players = self.players.len();
        for i in 0..num_players {
            if !self.players[i].public.conceded {
                let id = self.players[i].public.id;
                let name = self.players[i].public.name.clone();

                if self.players[i].public.life <= 0 {
                    self.log(format!(
                        "CR 704.5a: {name} ha 0 o meno punti vita ed esce dalla partita."
                    ));
                    self.players[i].public.conceded = true;
                    self.cleanup_eliminated_player(id);
                    action_taken = true;
                } else if self.players[i].public.poison >= 10 {
                    self.log(format!(
                        "CR 704.5c: {name} ha 10 o più segnalini veleno ed esce dalla partita."
                    ));
                    self.players[i].public.conceded = true;
                    self.cleanup_eliminated_player(id);
                    action_taken = true;
                } else if self
                    .damage
                    .iter()
                    .any(|d| d.receiver == id && d.amount >= 21)
                {
                    self.log(format!("CR 704.6c: {name} ha subito 21 o più danni da comandante ed esce dalla partita."));
                    self.players[i].public.conceded = true;
                    self.cleanup_eliminated_player(id);
                    action_taken = true;
                }
            }
        }

        // CR 704.5g / CR 704.5f: Creature with lethal damage or 0 toughness
        let eval_chars = self.evaluate_characteristics();
        let dead_creatures: Vec<(Id, String)> = self
            .cards
            .iter()
            .filter(|(&id, c)| {
                if c.zone != Zone::Battlefield {
                    return false;
                }
                let is_creature = c
                    .info
                    .type_line
                    .as_deref()
                    .unwrap_or("")
                    .to_lowercase()
                    .contains("creature")
                    || c.info.power.is_some();
                if !is_creature {
                    return false;
                }
                let t = eval_chars
                    .get(&id)
                    .map(|ec| ec.toughness)
                    .unwrap_or_else(|| c.effective_toughness());
                let ind = eval_chars.get(&id).is_some_and(|ec| {
                    ec.has_keyword(crate::duels::rules::KeywordAbility::Indestructible)
                });
                t <= 0 || (!ind && c.damage_marked > 0 && c.damage_marked >= t)
            })
            .map(|(id, c)| (*id, c.info.name.clone()))
            .collect();

        for (id, name) in dead_creatures {
            self.log(format!(
                "💀 CR 704.5g: {name} subisce danno letale e viene distrutta."
            ));
            self.relocate(id, To::Graveyard);
            action_taken = true;
        }

        // CR 704.5i: If a planeswalker has loyalty 0 or less, it's put into its owner's graveyard.
        let dead_planeswalkers: Vec<(Id, String)> = self
            .cards
            .iter()
            .filter(|(_, c)| {
                c.zone == Zone::Battlefield
                    && (c
                        .info
                        .type_line
                        .as_deref()
                        .unwrap_or("")
                        .to_lowercase()
                        .contains("planeswalker")
                        || get_card_definition(
                            &c.info.name,
                            c.info.type_line.as_deref(),
                            c.info.oracle.as_deref(),
                            c.info.mana_cost.as_deref(),
                        )
                        .kinds
                        .contains(&CardKind::Planeswalker))
                    && *c.counters.get("loyalty").unwrap_or(&0) <= 0
            })
            .map(|(id, c)| (*id, c.info.name.clone()))
            .collect();

        for (id, name) in dead_planeswalkers {
            self.log(format!(
                "CR 704.5i: {name} ha 0 o meno segnalini fedeltà e viene messo nel cimitero."
            ));
            self.relocate(id, To::Graveyard);
            action_taken = true;
        }

        // CR 704.5d: Tokens in zones other than the battlefield cease to exist
        let dead_tokens: Vec<Id> = self
            .cards
            .iter()
            .filter(|(_, c)| c.token && c.zone != Zone::Battlefield)
            .map(|(id, _)| *id)
            .collect();

        for tid in dead_tokens {
            self.cards.remove(&tid);
            action_taken = true;
        }

        // CR 704.5q: +1/+1 and -1/-1 counter annihilation
        let annihilations: Vec<(Id, i16, String)> = self
            .cards
            .iter()
            .filter(|(_, c)| c.zone == Zone::Battlefield)
            .filter_map(|(id, c)| {
                let p = c.counters.get("+1/+1").copied().unwrap_or(0);
                let m = c.counters.get("-1/-1").copied().unwrap_or(0);
                if p > 0 && m > 0 {
                    Some((*id, p.min(m), c.info.name.clone()))
                } else {
                    None
                }
            })
            .collect();

        for (id, cancel, name) in annihilations {
            if let Some(card) = self.cards.get_mut(&id) {
                if let Some(p) = card.counters.get_mut("+1/+1") {
                    *p = p.saturating_sub(cancel);
                }
                if let Some(m) = card.counters.get_mut("-1/-1") {
                    *m = m.saturating_sub(cancel);
                }
                self.log(format!("⚖️ CR 704.5q: {cancel} segnalini +1/+1 e -1/-1 si annullano a vicenda su {name}."));
                action_taken = true;
            }
        }

        // CR 704.5j: Legend Rule
        let mut legend_groups: BTreeMap<(Id, String), Vec<Id>> = BTreeMap::new();
        for (id, c) in &self.cards {
            if c.zone == Zone::Battlefield {
                let type_l = c.info.type_line.as_deref().unwrap_or("").to_lowercase();
                if type_l.contains("legendary") || type_l.contains("leggendari") {
                    let key = (c.controller, c.info.name.to_lowercase());
                    legend_groups.entry(key).or_default().push(*id);
                }
            }
        }

        for ((ctrl, name), ids) in legend_groups {
            if ids.len() > 1 {
                if self.pending_decision.is_none() {
                    let dup_cards: Vec<(Id, String)> = ids
                        .iter()
                        .filter_map(|&cid| self.cards.get(&cid).map(|c| (cid, c.info.name.clone())))
                        .collect();
                    self.enqueue_decision(crate::duels::rules::create_legend_rule_decision(
                        ctrl, &name, &dup_cards,
                    ));
                    self.log(format!("👑 CR 704.5j: Regola delle Leggende per '{name}' — controllore deve scegliere una copia."));
                    action_taken = true;
                } else if self
                    .pending_decision
                    .as_ref()
                    .is_some_and(|d| d.kind != DecisionKind::LegendRuleChoice)
                {
                    for extra_id in ids.into_iter().skip(1) {
                        self.log(format!("👑 CR 704.5j: Regola delle Leggende applicata su '{name}' (copia al cimitero)."));
                        self.relocate(extra_id, To::Graveyard);
                        action_taken = true;
                    }
                }
            }
        }

        if self.stage == Stage::Playing && self.living() <= 1 {
            self.stage = Stage::Finished;
            self.priority = None;
            if let Some(winner) = self.players.iter().find(|p| !p.public.conceded) {
                self.log(format!(
                    "🏆 Partita conclusa! Vittoria per {}.",
                    winner.public.name
                ));
            }
        }
        action_taken
    }

    pub fn cleanup_eliminated_player(&mut self, eliminated: Id) {
        // CR 800.4a: When a player leaves the game, all objects owned by that player leave the game
        self.cards.retain(|_, c| c.owner != eliminated);
        self.stack.retain(|item| item.actor != eliminated);
        self.continuous_effects
            .retain(|e| e.controller != eliminated);
        self.replacement_effects
            .retain(|e| e.controller != eliminated);
        self.delayed_triggers
            .retain(|dt| dt.controller != eliminated);
        if self.priority == Some(eliminated) {
            let next = self.next(eliminated);
            self.priority = Some(next);
        }
        if self.active == Some(eliminated) {
            let next = self.next(eliminated);
            self.active = Some(next);
        }
    }

    pub fn evaluate_characteristics(
        &self,
    ) -> std::collections::BTreeMap<Id, crate::duels::rules::EvaluatedCardCharacteristics> {
        let snapshots: Vec<crate::duels::rules::CardLayerSnapshot> = self
            .cards
            .iter()
            .filter(|(_, c)| c.zone == Zone::Battlefield)
            .map(|(&id, c)| {
                let base_p = c
                    .info
                    .power
                    .as_deref()
                    .and_then(|p| p.parse::<i16>().ok())
                    .unwrap_or(0);
                let base_t = c
                    .info
                    .toughness
                    .as_deref()
                    .and_then(|t| t.parse::<i16>().ok())
                    .unwrap_or(0);
                let is_cr = c
                    .info
                    .type_line
                    .as_deref()
                    .unwrap_or("")
                    .to_lowercase()
                    .contains("creature")
                    || get_card_definition(
                        &c.info.name,
                        c.info.type_line.as_deref(),
                        c.info.oracle.as_deref(),
                        c.info.mana_cost.as_deref(),
                    )
                    .kinds
                    .contains(&crate::duels::rules::CardKind::Creature);
                let is_pw = c
                    .info
                    .type_line
                    .as_deref()
                    .unwrap_or("")
                    .to_lowercase()
                    .contains("planeswalker")
                    || get_card_definition(
                        &c.info.name,
                        c.info.type_line.as_deref(),
                        c.info.oracle.as_deref(),
                        c.info.mana_cost.as_deref(),
                    )
                    .kinds
                    .contains(&crate::duels::rules::CardKind::Planeswalker);
                let is_tok = c.token;

                crate::duels::rules::CardLayerSnapshot {
                    id,
                    owner: c.owner,
                    controller: c.controller,
                    name: &c.info.name,
                    type_line: c.info.type_line.as_deref(),
                    oracle: c.info.oracle.as_deref(),
                    base_power: base_p,
                    base_toughness: base_t,
                    is_creature: is_cr,
                    is_planeswalker: is_pw,
                    is_token: is_tok,
                    counters: &c.counters,
                }
            })
            .collect();

        crate::duels::rules::evaluate_continuous_effects(&snapshots, &self.continuous_effects)
    }

    pub fn legal_attackers(&self, actor: Id) -> Vec<Id> {
        if self.phase != Phase::Combat || self.active != Some(actor) {
            return Vec::new();
        }
        let chars = self.evaluate_characteristics();
        self.cards
            .values()
            .filter(|c| {
                c.controller == actor
                    && c.zone == Zone::Battlefield
                    && !c.tapped
                    && c.is_creature(chars.get(&c.id))
                    && !c.has_defender(chars.get(&c.id))
            })
            .map(|c| c.id)
            .collect()
    }

    #[allow(dead_code)]
    pub fn legal_blockers(&self, actor: Id, attacker_id: Option<Id>) -> Vec<Id> {
        if self.phase != Phase::Combat || self.active == Some(actor) {
            return Vec::new();
        }
        let chars = self.evaluate_characteristics();
        let att_flying = attacker_id
            .and_then(|aid| self.cards.get(&aid))
            .is_some_and(|att| att.has_flying(chars.get(&att.id)));

        self.cards
            .values()
            .filter(|c| {
                if c.controller != actor || c.zone != Zone::Battlefield || c.tapped {
                    return false;
                }
                if !c.is_creature(chars.get(&c.id)) {
                    return false;
                }
                if att_flying && !c.has_flying(chars.get(&c.id)) && !c.has_reach(chars.get(&c.id)) {
                    return false;
                }
                true
            })
            .map(|c| c.id)
            .collect()
    }

    // Public rules-engine helper with 11 call sites; keeping explicit parameters preserves signature stability.
    #[allow(clippy::too_many_arguments)]
    pub fn calculate_effective_damage(
        &self,
        raw_damage: i16,
        source_id: Option<Id>,
        source_controller: Id,
        target_is_player: bool,
        target_id: Id,
        target_controller: Id,
        order: crate::duels::rules::AppliedReplacementOrder,
    ) -> i16 {
        let is_red = source_id
            .and_then(|sid| self.cards.get(&sid))
            .is_some_and(|c| {
                let cost = c.info.mana_cost.as_deref().unwrap_or("");
                cost.contains("{R}") || cost.contains("R")
            });

        let mut replacements = self.replacement_effects.clone();
        for (cid, card) in &self.cards {
            if card.zone == Zone::Battlefield {
                let name = card.info.name.to_lowercase();
                if name.contains("torbran") {
                    replacements.push(crate::duels::rules::ReplacementEffect {
                        id: *cid,
                        source_id: Some(*cid),
                        controller: card.controller,
                        kind: crate::duels::rules::ReplacementKind::ModifyDamageDealt {
                            bonus: 2,
                            source_is_red: true,
                            filter: crate::duels::rules::TargetFilter::OpponentOrOpponentsPermanent,
                        },
                    });
                }
            }
        }

        let params = crate::duels::rules::DamageEvaluationParams {
            raw_amount: raw_damage,
            source_id,
            source_controller,
            source_is_red: is_red,
            target_is_player,
            target_id,
            target_controller,
        };

        crate::duels::rules::evaluate_damage_replacements(&params, &replacements, order)
    }

    pub fn enqueue_decision(&mut self, decision: PendingDecision) {
        if self.pending_decision.is_none() {
            self.pending_decision = Some(decision.clone());
        }
        self.pending_decisions.push(decision);
    }

    pub fn pop_decision(&mut self) -> Option<PendingDecision> {
        if !self.pending_decisions.is_empty() {
            let removed = self.pending_decisions.remove(0);
            self.pending_decision = self.pending_decisions.first().cloned();
            Some(removed)
        } else {
            self.pending_decision.take()
        }
    }

    pub fn trigger_phase_event(
        &mut self,
        condition: crate::duels::rules::TriggerCondition,
        active: Id,
    ) {
        let phase_str = match condition {
            crate::duels::rules::TriggerCondition::AtBeginningOfUpkeep => "upkeep",
            crate::duels::rules::TriggerCondition::AtBeginningOfDrawStep => "draw",
            crate::duels::rules::TriggerCondition::AtBeginningOfCombat => "combat",
            crate::duels::rules::TriggerCondition::AtBeginningOfEndStep => "end",
            _ => "other",
        };
        self.emit_event(crate::duels::rules::GameEvent::PhaseBegun {
            phase: phase_str.into(),
            active_player: active,
        });
    }

    pub fn emit_event(&mut self, event: crate::duels::rules::GameEvent) {
        use crate::duels::rules::{Effect, GameEvent, TriggerCondition, TriggeredAbility};

        let _active = self.active.unwrap_or(self.host);

        match &event {
            GameEvent::PhaseBegun { phase, .. } => {
                let target_cond = match phase.as_str() {
                    "upkeep" => Some(TriggerCondition::AtBeginningOfUpkeep),
                    "draw" => Some(TriggerCondition::AtBeginningOfDrawStep),
                    "combat" => Some(TriggerCondition::AtBeginningOfCombat),
                    "end" => Some(TriggerCondition::AtBeginningOfEndStep),
                    _ => None,
                };
                if let Some(cond) = target_cond {
                    // CR 503.1 / CR 603.3b: Evaluate ALL permanents on the battlefield across ALL players!
                    let candidates: Vec<(Id, String, Id, Vec<Effect>, String)> = self
                        .cards
                        .values()
                        .filter(|c| c.zone == Zone::Battlefield)
                        .filter_map(|c| {
                            let def = get_card_definition(
                                &c.info.name,
                                c.info.type_line.as_deref(),
                                c.info.oracle.as_deref(),
                                c.info.mana_cost.as_deref(),
                            );
                            if let Some((c_cond, desc, effs, _)) = def.static_trigger {
                                if c_cond == cond {
                                    return Some((
                                        c.id,
                                        c.info.name.clone(),
                                        c.controller,
                                        effs,
                                        desc,
                                    ));
                                }
                            }
                            None
                        })
                        .collect();

                    for (cid, name, ctrl, effs, desc) in candidates {
                        self.queue_trigger(TriggeredAbility::new(
                            cid,
                            name,
                            ctrl,
                            cond.clone(),
                            desc,
                            effs,
                        ));
                    }
                    self.flush_pending_triggers();
                }
            }
            GameEvent::CreatureDied {
                card_id,
                controller,
                name,
            } => {
                // 1. The dying creature itself (LKI - its own death trigger, CR 603.6c)
                let def = if let Some(c) = self.cards.get(card_id) {
                    get_card_definition(
                        &c.info.name,
                        c.info.type_line.as_deref(),
                        c.info.oracle.as_deref(),
                        c.info.mana_cost.as_deref(),
                    )
                } else {
                    get_card_definition(name, None, None, None)
                };
                if let Some((cond, desc, effs, _)) = def.static_trigger {
                    if cond == TriggerCondition::WheneverCreatureDies {
                        self.queue_trigger(TriggeredAbility::new(
                            *card_id,
                            name.clone(),
                            *controller,
                            cond,
                            desc,
                            effs,
                        ));
                    }
                }

                // 2. Any other permanent on the battlefield with WheneverCreatureDies (e.g. Zulaport Cutthroat, Blood Artist)
                let other_death_triggers: Vec<(Id, String, Id, Vec<Effect>, String)> = self
                    .cards
                    .values()
                    .filter(|c| c.zone == Zone::Battlefield && c.id != *card_id)
                    .filter_map(|c| {
                        let c_def = get_card_definition(
                            &c.info.name,
                            c.info.type_line.as_deref(),
                            c.info.oracle.as_deref(),
                            c.info.mana_cost.as_deref(),
                        );
                        if let Some((cond, desc, effs, _)) = c_def.static_trigger {
                            if cond == TriggerCondition::WheneverCreatureDies {
                                return Some((c.id, c.info.name.clone(), c.controller, effs, desc));
                            }
                        }
                        None
                    })
                    .collect();

                for (cid, cname, ctrl, effs, desc) in other_death_triggers {
                    self.queue_trigger(TriggeredAbility::new(
                        cid,
                        cname,
                        ctrl,
                        TriggerCondition::WheneverCreatureDies,
                        desc,
                        effs,
                    ));
                }
                self.flush_pending_triggers();
            }
            GameEvent::AttackDeclared {
                attacker_id,
                controller,
                ..
            } => {
                // Attacking creature itself (e.g. Hero of Bladehold)
                if let Some(att_card) = self.cards.get(attacker_id) {
                    let def = get_card_definition(
                        &att_card.info.name,
                        att_card.info.type_line.as_deref(),
                        att_card.info.oracle.as_deref(),
                        att_card.info.mana_cost.as_deref(),
                    );
                    if let Some((cond, desc, effs, _)) = def.static_trigger {
                        if cond == TriggerCondition::WheneverAttacks {
                            self.queue_trigger(TriggeredAbility::new(
                                *attacker_id,
                                att_card.info.name.clone(),
                                *controller,
                                cond,
                                desc,
                                effs,
                            ));
                        }
                    }
                }

                // Any other permanent on battlefield with WheneverAttacks
                let other_attack_triggers: Vec<(Id, String, Id, Vec<Effect>, String)> = self
                    .cards
                    .values()
                    .filter(|c| c.zone == Zone::Battlefield && c.id != *attacker_id)
                    .filter_map(|c| {
                        let c_def = get_card_definition(
                            &c.info.name,
                            c.info.type_line.as_deref(),
                            c.info.oracle.as_deref(),
                            c.info.mana_cost.as_deref(),
                        );
                        if let Some((cond, desc, effs, _)) = c_def.static_trigger {
                            if cond == TriggerCondition::WheneverAttacks {
                                return Some((c.id, c.info.name.clone(), c.controller, effs, desc));
                            }
                        }
                        None
                    })
                    .collect();

                for (cid, cname, ctrl, effs, desc) in other_attack_triggers {
                    self.queue_trigger(TriggeredAbility::new(
                        cid,
                        cname,
                        ctrl,
                        TriggerCondition::WheneverAttacks,
                        desc,
                        effs,
                    ));
                }
                self.flush_pending_triggers();
            }
            GameEvent::PermanentEntered {
                card_id,
                controller,
                name,
                is_creature,
                ..
            } => {
                // 1. ETB effects of the entering permanent itself (e.g. Mulldrifter, Tranquil Cove, Emry)
                let (c_type, c_oracle, c_cost) = self
                    .cards
                    .get(card_id)
                    .map(|c| {
                        (
                            c.info.type_line.clone(),
                            c.info.oracle.clone(),
                            c.info.mana_cost.clone(),
                        )
                    })
                    .unwrap_or((None, None, None));
                let def = get_card_definition(
                    name,
                    c_type.as_deref(),
                    c_oracle.as_deref(),
                    c_cost.as_deref(),
                );
                if !def.etb_effects.is_empty() {
                    self.queue_trigger(TriggeredAbility::new(
                        *card_id,
                        name.clone(),
                        *controller,
                        TriggerCondition::WhenEntersBattlefield,
                        format!("{name} (ETB)"),
                        def.etb_effects.clone(),
                    ));
                }
                if let Some((cond, desc, effs, _)) = def.static_trigger {
                    if cond == TriggerCondition::WhenEntersBattlefield {
                        self.queue_trigger(TriggeredAbility::new(
                            *card_id,
                            name.clone(),
                            *controller,
                            cond,
                            desc,
                            effs,
                        ));
                    }
                }

                // 2. WheneverAnotherCreatureEnters on OTHER battlefield permanents (e.g. Soul Warden)
                if *is_creature {
                    let other_triggers: Vec<(Id, String, Id, Vec<Effect>, String)> = self
                        .cards
                        .values()
                        .filter(|c| c.zone == Zone::Battlefield && c.id != *card_id)
                        .filter_map(|c| {
                            let c_def = get_card_definition(
                                &c.info.name,
                                c.info.type_line.as_deref(),
                                c.info.oracle.as_deref(),
                                c.info.mana_cost.as_deref(),
                            );
                            if let Some((cond, desc, effs, _)) = c_def.static_trigger {
                                if cond == TriggerCondition::WheneverAnotherCreatureEnters {
                                    return Some((
                                        c.id,
                                        c.info.name.clone(),
                                        c.controller,
                                        effs,
                                        desc,
                                    ));
                                }
                            }
                            None
                        })
                        .collect();

                    for (cid, cname, ctrl, effs, desc) in other_triggers {
                        self.queue_trigger(TriggeredAbility::new(
                            cid,
                            cname,
                            ctrl,
                            TriggerCondition::WheneverAnotherCreatureEnters,
                            desc,
                            effs,
                        ));
                    }
                }
                self.flush_pending_triggers();
            }
            GameEvent::CardDrawn { player, count } => {
                let draw_triggers: Vec<(Id, String, Id, Vec<Effect>, String)> = self
                    .cards
                    .values()
                    .filter(|c| c.zone == Zone::Battlefield && c.controller == *player)
                    .filter_map(|c| {
                        let c_def = get_card_definition(
                            &c.info.name,
                            c.info.type_line.as_deref(),
                            c.info.oracle.as_deref(),
                            c.info.mana_cost.as_deref(),
                        );
                        if let Some((cond, desc, effs, _)) = c_def.static_trigger {
                            if cond == TriggerCondition::WheneverYouDrawCard {
                                return Some((c.id, c.info.name.clone(), c.controller, effs, desc));
                            }
                        }
                        None
                    })
                    .collect();

                for _ in 0..*count {
                    for (cid, cname, ctrl, effs, desc) in &draw_triggers {
                        self.queue_trigger(TriggeredAbility::new(
                            *cid,
                            cname.clone(),
                            *ctrl,
                            TriggerCondition::WheneverYouDrawCard,
                            desc.clone(),
                            effs.clone(),
                        ));
                    }
                }
                self.flush_pending_triggers();
            }
            GameEvent::LifeGained { player, .. } => {
                let life_triggers: Vec<(Id, String, Id, Vec<Effect>, String)> = self
                    .cards
                    .values()
                    .filter(|c| c.zone == Zone::Battlefield && c.controller == *player)
                    .filter_map(|c| {
                        let c_def = get_card_definition(
                            &c.info.name,
                            c.info.type_line.as_deref(),
                            c.info.oracle.as_deref(),
                            c.info.mana_cost.as_deref(),
                        );
                        if let Some((cond, desc, effs, _)) = c_def.static_trigger {
                            if cond == TriggerCondition::WheneverLifeGained {
                                return Some((c.id, c.info.name.clone(), c.controller, effs, desc));
                            }
                        }
                        None
                    })
                    .collect();

                for (cid, cname, ctrl, effs, desc) in life_triggers {
                    self.queue_trigger(TriggeredAbility::new(
                        cid,
                        cname,
                        ctrl,
                        TriggerCondition::WheneverLifeGained,
                        desc,
                        effs,
                    ));
                }
                self.flush_pending_triggers();
            }
            GameEvent::SpellCast { controller, .. } => {
                type OpponentSpellTrigger = (Id, String, Id, Vec<Effect>, String, Option<String>);
                let opp_triggers: Vec<OpponentSpellTrigger> = self
                    .cards
                    .values()
                    .filter(|c| c.zone == Zone::Battlefield && c.controller != *controller)
                    .filter_map(|c| {
                        let c_def = get_card_definition(
                            &c.info.name,
                            c.info.type_line.as_deref(),
                            c.info.oracle.as_deref(),
                            c.info.mana_cost.as_deref(),
                        );
                        if let Some((cond, desc, effs, pay)) = c_def.static_trigger {
                            if cond == TriggerCondition::WheneverOpponentCastsSpell {
                                return Some((
                                    c.id,
                                    c.info.name.clone(),
                                    c.controller,
                                    effs,
                                    desc,
                                    pay,
                                ));
                            }
                        }
                        None
                    })
                    .collect();

                for (cid, cname, ctrl, effs, desc, pay) in opp_triggers {
                    let mut trig = TriggeredAbility::new(
                        cid,
                        cname,
                        ctrl,
                        TriggerCondition::WheneverOpponentCastsSpell,
                        desc,
                        effs,
                    );
                    trig.requires_payment = pay;
                    trig.target = Some(controller.to_string());
                    self.queue_trigger(trig);
                }
                self.flush_pending_triggers();
            }
            GameEvent::CombatDamageDealt {
                source,
                target_player,
                ..
            } => {
                if target_player.is_some() {
                    if let Some(src_card) = self.cards.get(source) {
                        let def = get_card_definition(
                            &src_card.info.name,
                            src_card.info.type_line.as_deref(),
                            src_card.info.oracle.as_deref(),
                            src_card.info.mana_cost.as_deref(),
                        );
                        if let Some((cond, desc, effs, _)) = def.static_trigger {
                            if cond == TriggerCondition::WheneverDealsCombatDamage {
                                self.queue_trigger(TriggeredAbility::new(
                                    *source,
                                    src_card.info.name.clone(),
                                    src_card.controller,
                                    cond,
                                    desc,
                                    effs,
                                ));
                            }
                        }
                    }
                    self.flush_pending_triggers();
                }
            }
            GameEvent::AbilityActivated {
                controller,
                is_loyalty: true,
                ..
            } => {
                let loyalty_triggers: Vec<(Id, String, Id, Vec<Effect>, String)> = self
                    .cards
                    .values()
                    .filter(|c| c.zone == Zone::Battlefield && c.controller == *controller)
                    .filter_map(|c| {
                        let c_def = get_card_definition(
                            &c.info.name,
                            c.info.type_line.as_deref(),
                            c.info.oracle.as_deref(),
                            c.info.mana_cost.as_deref(),
                        );
                        if let Some((cond, desc, effs, _)) = c_def.static_trigger {
                            if cond == TriggerCondition::WheneverYouActivateLoyalty {
                                return Some((c.id, c.info.name.clone(), c.controller, effs, desc));
                            }
                        }
                        None
                    })
                    .collect();

                for (cid, cname, ctrl, effs, desc) in loyalty_triggers {
                    self.queue_trigger(TriggeredAbility::new(
                        cid,
                        cname,
                        ctrl,
                        TriggerCondition::WheneverYouActivateLoyalty,
                        desc,
                        effs,
                    ));
                }
                self.flush_pending_triggers();
            }
            _ => {}
        }
    }

    pub fn queue_trigger(&mut self, trigger: crate::duels::rules::TriggeredAbility) {
        self.pending_triggers.push(trigger);
    }

    pub fn flush_pending_triggers(&mut self) {
        if self.pending_triggers.is_empty() {
            return;
        }
        let active = self.active.unwrap_or(self.host);
        let turn_order: Vec<Id> = self.players.iter().map(|p| p.public.id).collect();
        let triggers = std::mem::take(&mut self.pending_triggers);
        let sorted = crate::duels::rules::sort_triggers_apnap(triggers, active, &turn_order);
        for trig in sorted {
            self.log(format!(
                "⚡ Innescata (APNAP CR 603.3b): {} di {}",
                trig.description, trig.source_name
            ));
            self.stack.push(StackItem {
                id: Id::new_v4(),
                actor: trig.controller,
                name: format!("{}: {}", trig.source_name, trig.description),
                card: Some(trig.source_card_id),
                target: trig.target.unwrap_or_default(),
                is_trigger: true,
                source_card: Some(trig.source_card_id),
                effects: trig.effects,
            });
        }
        if !self.stack.is_empty()
            && self.priority.is_none()
            && !matches!(self.phase, Phase::Untap | Phase::Cleanup)
        {
            self.priority = self.active;
        }
    }

    pub fn execute_effect(
        &mut self,
        actor: Id,
        effect: &Effect,
        target: &str,
        source_card: Option<Id>,
    ) {
        let Ok(seat_idx) = self.seat(actor) else {
            return;
        };
        let player_name = self.players[seat_idx].public.name.clone();

        match effect {
            Effect::DrawCards { count } => {
                let drawn = self.draw(seat_idx, *count, Zone::Hand);
                self.log(format!(
                    "🔮 {player_name} pesca {drawn} carte dall'effetto."
                ));
            }
            Effect::GainLife { amount } => {
                self.players[seat_idx].public.life = self.players[seat_idx]
                    .public
                    .life
                    .saturating_add(*amount as i32);
                let plife = self.players[seat_idx].public.life;
                self.log(format!(
                    "💚 {player_name} guadagna {amount} punti vita (totale: {plife})."
                ));
                self.on_life_gained(actor, *amount);
            }
            Effect::LoseLife { amount } => {
                self.players[seat_idx].public.life = self.players[seat_idx]
                    .public
                    .life
                    .saturating_sub(*amount as i32);
                self.log(format!(
                    "💔 {player_name} perde {amount} punti vita (totale: {}).",
                    self.players[seat_idx].public.life
                ));
            }
            Effect::DealDamage { amount } => {
                let mut target_hit = false;
                let num_players = self.players.len();
                for i in 0..num_players {
                    if !self.players[i].public.conceded
                        && (self.players[i].public.name.eq_ignore_ascii_case(target)
                            || target.contains(&self.players[i].public.name))
                    {
                        let target_id = self.players[i].public.id;
                        let effective = self.calculate_effective_damage(
                            *amount,
                            source_card,
                            actor,
                            true,
                            target_id,
                            target_id,
                            crate::duels::rules::AppliedReplacementOrder::Default,
                        );
                        self.players[i].public.life =
                            self.players[i].public.life.saturating_sub(effective as i32);
                        let pname = self.players[i].public.name.clone();
                        let plife = self.players[i].public.life;
                        self.log(format!(
                            "⚡ Inflitti {effective} danni a {pname} (vita: {plife})."
                        ));
                        target_hit = true;
                        break;
                    }
                }
                // Check if target is a planeswalker on the battlefield
                if !target_hit && !target.trim().is_empty() {
                    let pw_id = self
                        .cards
                        .iter()
                        .find(|(id, c)| {
                            c.zone == Zone::Battlefield
                                && (id.to_string() == target
                                    || c.info.name.eq_ignore_ascii_case(target)
                                    || target.contains(&c.info.name))
                                && (c
                                    .info
                                    .type_line
                                    .as_deref()
                                    .unwrap_or("")
                                    .to_lowercase()
                                    .contains("planeswalker")
                                    || get_card_definition(
                                        &c.info.name,
                                        c.info.type_line.as_deref(),
                                        c.info.oracle.as_deref(),
                                        c.info.mana_cost.as_deref(),
                                    )
                                    .kinds
                                    .contains(&CardKind::Planeswalker))
                        })
                        .map(|(&id, _)| id);

                    if let Some(pid) = pw_id {
                        let pw_ctrl = self.cards[&pid].controller;
                        let effective = self.calculate_effective_damage(
                            *amount,
                            source_card,
                            actor,
                            false,
                            pid,
                            pw_ctrl,
                            crate::duels::rules::AppliedReplacementOrder::Default,
                        );
                        let pw = self.cards.get_mut(&pid).unwrap();
                        let cur_l = *pw.counters.get("loyalty").unwrap_or(&0);
                        let new_l = (cur_l - effective).max(0);
                        pw.counters.insert("loyalty".into(), new_l);
                        let pw_name = pw.info.name.clone();
                        self.log(format!("⚡ Inflitti {effective} danni al planeswalker {pw_name} (fedeltà rimanente: {new_l})."));
                        target_hit = true;
                    }
                }
                // Check if target is a creature on the battlefield
                if !target_hit && !target.trim().is_empty() {
                    let cr_id = self
                        .cards
                        .iter()
                        .find(|(id, c)| {
                            c.zone == Zone::Battlefield
                                && (id.to_string() == target
                                    || c.info.name.eq_ignore_ascii_case(target)
                                    || target.contains(&c.info.name))
                                && (c
                                    .info
                                    .type_line
                                    .as_deref()
                                    .unwrap_or("")
                                    .to_lowercase()
                                    .contains("creature")
                                    || c.info.power.is_some())
                        })
                        .map(|(&id, _)| id);

                    if let Some(cid) = cr_id {
                        let cr_ctrl = self.cards[&cid].controller;
                        let effective = self.calculate_effective_damage(
                            *amount,
                            source_card,
                            actor,
                            false,
                            cid,
                            cr_ctrl,
                            crate::duels::rules::AppliedReplacementOrder::Default,
                        );
                        let (cr_name, toughness, marked) = {
                            let cr = self.cards.get_mut(&cid).unwrap();
                            cr.damage_marked += effective;
                            let t = cr
                                .info
                                .toughness
                                .as_deref()
                                .and_then(|t| t.parse::<i16>().ok())
                                .unwrap_or(3);
                            (cr.info.name.clone(), t, cr.damage_marked)
                        };
                        self.log(format!(
                            "⚡ Inflitti {effective} danni a {cr_name} (danno marcato: {marked}/{toughness})."
                        ));
                        target_hit = true;
                    }
                }
                if !target_hit {
                    let opp_idx = self
                        .players
                        .iter()
                        .position(|p| p.public.id != actor && !p.public.conceded);
                    if let Some(idx) = opp_idx {
                        let target_id = self.players[idx].public.id;
                        let effective = self.calculate_effective_damage(
                            *amount,
                            source_card,
                            actor,
                            true,
                            target_id,
                            target_id,
                            crate::duels::rules::AppliedReplacementOrder::Default,
                        );
                        self.players[idx].public.life = self.players[idx]
                            .public
                            .life
                            .saturating_sub(effective as i32);
                        let pname = self.players[idx].public.name.clone();
                        let plife = self.players[idx].public.life;
                        self.log(format!(
                            "⚡ Inflitti {effective} danni a {pname} (vita: {plife})."
                        ));
                    }
                }
            }
            Effect::AddMana { pool } => {
                self.players[seat_idx].public.mana_pool.add(*pool);
                self.log(format!(
                    "✨ {player_name} riserva di mana: {}.",
                    self.players[seat_idx].public.mana_pool.total()
                ));
            }
            Effect::TapPermanent => {
                if let Some(target_card) = self.cards.values_mut().find(|c| {
                    c.zone == Zone::Battlefield && c.info.name.eq_ignore_ascii_case(target)
                }) {
                    target_card.tapped = true;
                }
            }
            Effect::UntapPermanent => {
                if let Some(target_card) = self.cards.values_mut().find(|c| {
                    c.zone == Zone::Battlefield && c.info.name.eq_ignore_ascii_case(target)
                }) {
                    target_card.tapped = false;
                }
            }
            Effect::DestroyPermanent => {
                let target_id = self
                    .cards
                    .iter()
                    .find(|(_, c)| {
                        c.zone == Zone::Battlefield
                            && (c.info.name.eq_ignore_ascii_case(target)
                                || target.contains(&c.info.name))
                    })
                    .map(|(&id, _)| id);
                if let Some(cid) = target_id {
                    let name = self.cards[&cid].info.name.clone();
                    self.relocate(cid, To::Graveyard);
                    self.log(format!("💀 {name} viene distrutto."));
                }
            }
            Effect::ExilePermanent => {
                let target_id = self
                    .cards
                    .iter()
                    .find(|(_, c)| {
                        c.zone == Zone::Battlefield
                            && (c.info.name.eq_ignore_ascii_case(target)
                                || target.contains(&c.info.name))
                    })
                    .map(|(&id, _)| id);
                if let Some(cid) = target_id {
                    let name = self.cards[&cid].info.name.clone();
                    let is_cmd = self.cards[&cid].commander;
                    self.relocate(cid, if is_cmd { To::Command } else { To::Exile });
                    self.log(format!("🌀 {name} viene esiliato."));
                }
            }
            Effect::CreateToken {
                name,
                power,
                toughness,
                count,
            } => {
                for _ in 0..*count {
                    let tid = self.insert(
                        actor,
                        Arc::new(CardInfo {
                            name: name.clone(),
                            printing: None,
                            image: None,
                            oracle: None,
                            edition: None,
                            type_line: Some("Creature — Token".to_string()),
                            power: power.clone(),
                            toughness: toughness.clone(),
                            mana_cost: None,
                            loyalty: None,
                            ..Default::default()
                        }),
                        Zone::Battlefield,
                        false,
                        true,
                    );
                    self.on_permanent_entered(tid, true, false);
                }
                self.log(format!("✨ {player_name} crea {count} pedine {name}."));
            }
            Effect::Scry { count } => {
                self.log(format!("👁 {player_name} profetizza {count}."));
            }
            Effect::Surveil { count } => {
                self.log(format!("👁 {player_name} sorveglia {count}."));
            }
            Effect::CounterSpell => {
                let target_idx = if !target.trim().is_empty() {
                    self.stack.iter().position(|s| {
                        s.card.is_some()
                            && (s.name.eq_ignore_ascii_case(target) || target.contains(&s.name))
                    })
                } else {
                    self.stack.iter().position(|s| s.card.is_some())
                };
                if let Some(idx) = target_idx {
                    let countered_item = self.stack.remove(idx);
                    if let Some(cid) = countered_item.card {
                        self.relocate(cid, To::Graveyard);
                    }
                    self.log(format!("⛔ {} è stato neutralizzato.", countered_item.name));
                }
            }
            Effect::RhysticStudy => {
                let opponent_id = Id::parse_str(target).unwrap_or(actor);
                let opponent_name = self
                    .players
                    .iter()
                    .find(|p| p.public.id == opponent_id)
                    .map(|p| p.public.name.clone())
                    .unwrap_or_else(|| "Avversario".into());

                self.enqueue_decision(PendingDecision {
                    id: Id::new_v4(),
                    player: opponent_id,
                    title: "Studio Ristico (Rhystic Study)".into(),
                    description: "Hai lanciato una magia mentre un avversario controlla Studio Ristico. Vuoi pagare {1} per impedire che peschi una carta?".to_string(),
                    kind: DecisionKind::OptionalPayment,
                    options: vec![
                        DecisionOption {
                            id: "pay_1".into(),
                            label: "Paga {1}".into(),
                            description: Some("Paga {1} mana dalla riserva o TAPpa una terra".into()),
                        },
                        DecisionOption {
                            id: "decline".into(),
                            label: "Non pagare".into(),
                            description: Some("Il controllore di Studio Ristico potrà decidere se pescare una carta".into()),
                        },
                    ],
                    source_card: None,
                    source_name: "Studio Ristico".into(),
                    stack_item_id: None,
                    context: format!("rhystic_pay:{}", actor),
                });
                self.log(format!("⚖️ Innescata di Studio Ristico: in attesa della decisione di {opponent_name} (paga {{1}} o rifiuta)."));
            }
            Effect::AjaniMinusTwo | Effect::AjaniGreatheartedMinusTwo => {
                let mut creatures_buffed = 0;
                let mut planeswalkers_buffed = 0;
                let card_ids: Vec<Id> = self.cards.keys().copied().collect();
                for cid in card_ids {
                    let card = self.cards.get_mut(&cid).unwrap();
                    if card.controller == actor && card.zone == Zone::Battlefield {
                        let is_creature = card
                            .info
                            .type_line
                            .as_deref()
                            .unwrap_or("")
                            .to_lowercase()
                            .contains("creature")
                            || card.info.power.is_some();
                        let is_planeswalker = card
                            .info
                            .type_line
                            .as_deref()
                            .unwrap_or("")
                            .to_lowercase()
                            .contains("planeswalker")
                            || get_card_definition(
                                &card.info.name,
                                card.info.type_line.as_deref(),
                                card.info.oracle.as_deref(),
                                card.info.mana_cost.as_deref(),
                            )
                            .kinds
                            .contains(&CardKind::Planeswalker);

                        if is_creature {
                            *card.counters.entry("+1/+1".into()).or_insert(0) += 1;
                            creatures_buffed += 1;
                        }
                        if is_planeswalker
                            && !card
                                .info
                                .name
                                .to_lowercase()
                                .contains("ajani, the greathearted")
                        {
                            *card.counters.entry("loyalty".into()).or_insert(0) += 1;
                            planeswalkers_buffed += 1;
                        }
                    }
                }
                self.log(format!("✨ Ajani, the Greathearted -2: Assegnato un segnalino +1/+1 a {creatures_buffed} creature e un segnalino fedeltà a {planeswalkers_buffed} altri planeswalker."));
            }
            Effect::AjaniUnrelentingPlusOne => {
                let mut count = 0;
                let card_ids: Vec<Id> = self.cards.keys().copied().collect();
                for cid in card_ids {
                    let card = self.cards.get_mut(&cid).unwrap();
                    if card.controller == actor && card.zone == Zone::Battlefield {
                        let is_creature = card
                            .info
                            .type_line
                            .as_deref()
                            .unwrap_or("")
                            .to_lowercase()
                            .contains("creature")
                            || card.info.power.is_some();
                        if is_creature {
                            *card.counters.entry("+1/+0".into()).or_insert(0) += 1;
                            count += 1;
                        }
                    }
                }
                self.log(format!("🔥 Ajani Unrelenting +1: {count} creature prendono +1/+0 e rapidità fino alla fine del turno."));
            }
            Effect::AjaniUnrelentingMinusTwo => {
                let creature_count = self
                    .cards
                    .values()
                    .filter(|c| {
                        c.controller == actor
                            && c.zone == Zone::Battlefield
                            && (c
                                .info
                                .type_line
                                .as_deref()
                                .unwrap_or("")
                                .to_lowercase()
                                .contains("creature")
                                || c.info.power.is_some())
                    })
                    .count();

                let hand_cards: Vec<Id> = self
                    .cards
                    .iter()
                    .filter(|(_, c)| c.controller == actor && c.zone == Zone::Hand)
                    .map(|(id, _)| *id)
                    .collect();
                let discarded = hand_cards.len();
                for hid in hand_cards {
                    self.relocate(hid, To::Graveyard);
                }

                let drawn = self.draw(seat_idx, creature_count, Zone::Hand);
                self.log(format!("🌀 Ajani Unrelenting -2: Scartate {discarded} carte e pescate {drawn} carte ({creature_count} creature controllate)."));
            }
            Effect::AjaniUnrelentingMinusThree => {
                let target_cards: Vec<Id> = self
                    .cards
                    .iter()
                    .filter(|(_, c)| {
                        c.zone == Zone::Battlefield
                            && !c.token
                            && (c
                                .info
                                .type_line
                                .as_deref()
                                .unwrap_or("")
                                .to_lowercase()
                                .contains("creature")
                                || c.info.power.is_some())
                    })
                    .map(|(id, _)| *id)
                    .collect();
                for cid in target_cards {
                    if let Some(card) = self.cards.get_mut(&cid) {
                        card.damage_marked += 4;
                    }
                }
                self.log(
                    "⚡ Ajani Unrelenting -3: Inflitti 4 danni a ogni creatura non-pedina.".into(),
                );
                self.check_state_based_actions();
            }
            Effect::ChandraTorchOfDefiancePlusOneA => {
                let top_card = self.players[seat_idx].library.pop();
                if let Some(cid) = top_card {
                    self.order += 1;
                    if let Some(card) = self.cards.get_mut(&cid) {
                        card.zone = Zone::Exile;
                        card.order = self.order;
                    }
                    let opp_ids: Vec<Id> = self
                        .players
                        .iter()
                        .filter(|p| p.public.id != actor)
                        .map(|p| p.public.id)
                        .collect();
                    for opp_id in opp_ids {
                        if let Some(p) = self.players.iter_mut().find(|p| p.public.id == opp_id) {
                            p.public.life -= 2;
                        }
                    }
                    self.log("🔥 Chandra, Torch of Defiance +1: Esiliata la prima carta del grimorio e inflitti 2 danni a ciascun avversario.".into());
                    self.check_state_based_actions();
                }
            }
            Effect::ChandraTorchOfDefiancePlusOneB => {
                self.players[seat_idx]
                    .public
                    .mana_pool
                    .add(crate::duels::rules::types::ManaPool {
                        red: 2,
                        ..Default::default()
                    });
                self.log(
                    "🔥 Chandra, Torch of Defiance +1: Aggiunto {R}{R} alla riserva di mana."
                        .into(),
                );
            }
            Effect::ChandraTorchOfDefianceMinusThree => {
                let target_cid = Id::parse_str(target).ok();
                let cid_to_damage = if let Some(cid) = target_cid {
                    Some(cid)
                } else {
                    self.cards
                        .iter()
                        .filter(|(_, c)| {
                            c.controller != actor
                                && c.zone == Zone::Battlefield
                                && (c
                                    .info
                                    .type_line
                                    .as_deref()
                                    .unwrap_or("")
                                    .to_lowercase()
                                    .contains("creature")
                                    || c.info.power.is_some())
                        })
                        .map(|(id, _)| *id)
                        .next()
                };
                if let Some(cid) = cid_to_damage {
                    let card_name = if let Some(card) = self.cards.get_mut(&cid) {
                        card.damage_marked += 4;
                        card.info.name.clone()
                    } else {
                        "creatura".into()
                    };
                    self.log(format!(
                        "🔥 Chandra, Torch of Defiance -3: Inflitti 4 danni a {card_name}."
                    ));
                    self.check_state_based_actions();
                }
            }
            Effect::ChandraTorchOfDefianceMinusSeven => {
                self.log("🔥 Chandra, Torch of Defiance -7: Ottenuto emblema: 'Ogniqualvolta lanci una magia, questo emblema infligge 5 danni a un qualsiasi bersaglio.'".into());
            }
            Effect::DiscardHand => {
                let hand_cards: Vec<Id> = self
                    .cards
                    .iter()
                    .filter(|(_, c)| c.controller == actor && c.zone == Zone::Hand)
                    .map(|(id, _)| *id)
                    .collect();
                let count = hand_cards.len();
                for hid in hand_cards {
                    self.relocate(hid, To::Graveyard);
                }
                self.log(format!(
                    "🌀 {player_name} scarta la propria mano ({count} carte)."
                ));
            }
            Effect::DrawPerCreatureControlled => {
                let creature_count = self
                    .cards
                    .values()
                    .filter(|c| {
                        c.controller == actor
                            && c.zone == Zone::Battlefield
                            && (c
                                .info
                                .type_line
                                .as_deref()
                                .unwrap_or("")
                                .to_lowercase()
                                .contains("creature")
                                || c.info.power.is_some())
                    })
                    .count();
                let drawn = self.draw(seat_idx, creature_count, Zone::Hand);
                self.log(format!(
                    "🔮 {player_name} pesca {drawn} carte per le creature controllate."
                ));
            }
            Effect::DamageAllExceptTokens { amount } => {
                let target_cards: Vec<Id> = self
                    .cards
                    .iter()
                    .filter(|(_, c)| {
                        c.zone == Zone::Battlefield
                            && !c.token
                            && (c
                                .info
                                .type_line
                                .as_deref()
                                .unwrap_or("")
                                .to_lowercase()
                                .contains("creature")
                                || c.info.power.is_some())
                    })
                    .map(|(id, _)| *id)
                    .collect();
                for cid in target_cards {
                    if let Some(card) = self.cards.get_mut(&cid) {
                        card.damage_marked += *amount;
                    }
                }
                self.log(format!(
                    "⚡ Inflitti {amount} danni a ogni creatura non-pedina."
                ));
                self.check_state_based_actions();
            }
            Effect::ModifyPowerToughnessUntilEndOfTurn {
                power,
                toughness,
                grant_haste,
            } => {
                let mut count = 0;
                let card_ids: Vec<Id> = self.cards.keys().copied().collect();
                for cid in card_ids {
                    let card = self.cards.get_mut(&cid).unwrap();
                    if card.controller == actor && card.zone == Zone::Battlefield {
                        let is_creature = card
                            .info
                            .type_line
                            .as_deref()
                            .unwrap_or("")
                            .to_lowercase()
                            .contains("creature")
                            || card.info.power.is_some();
                        if is_creature {
                            if *power > 0 {
                                *card.counters.entry(format!("+{}/+0", power)).or_insert(0) += 1;
                            }
                            count += 1;
                        }
                    }
                }
                self.continuous_effects
                    .push(crate::duels::rules::ContinuousEffect {
                        id: Uuid::new_v4(),
                        source_id: None,
                        controller: actor,
                        layer: crate::duels::rules::Layer::Layer7cModifyPT,
                        duration: crate::duels::rules::EffectDuration::UntilEndOfTurn,
                        timestamp: self.order,
                        modifier: crate::duels::rules::ContinuousModifier::ModifyPowerToughness {
                            power: *power,
                            toughness: *toughness,
                            filter: crate::duels::rules::TargetFilter::CreaturesYouControl,
                        },
                    });
                if *grant_haste {
                    self.continuous_effects
                        .push(crate::duels::rules::ContinuousEffect {
                            id: Uuid::new_v4(),
                            source_id: None,
                            controller: actor,
                            layer: crate::duels::rules::Layer::Layer6Abilities,
                            duration: crate::duels::rules::EffectDuration::UntilEndOfTurn,
                            timestamp: self.order,
                            modifier: crate::duels::rules::ContinuousModifier::GrantKeyword {
                                keyword: crate::duels::rules::KeywordAbility::Haste,
                                filter: crate::duels::rules::TargetFilter::CreaturesYouControl,
                            },
                        });
                }
                self.log(format!("✨ Potenziamento fine turno applicato a {count} creature (+{power}/+{toughness}, rapidità: {grant_haste})."));
            }
            Effect::MillCards { count } => {
                let target_seat = self
                    .players
                    .iter()
                    .position(|p| {
                        !p.public.conceded
                            && (p.public.id.to_string() == target
                                || p.public.name.eq_ignore_ascii_case(target))
                    })
                    .or_else(|| {
                        self.players
                            .iter()
                            .position(|p| p.public.id != actor && !p.public.conceded)
                    });
                if let Some(s) = target_seat {
                    let milled = self.draw(s, *count, Zone::Graveyard);
                    let target_name = self.players[s].public.name.clone();
                    self.log(format!(
                        "💀 {target_name} macina {milled} carte nel cimitero."
                    ));
                }
            }
            Effect::MillSelf { count } => {
                let milled = self.draw(seat_idx, *count, Zone::Graveyard);
                self.log(format!(
                    "💀 {player_name} macina {milled} carte dal proprio grimorio nel cimitero."
                ));
            }
            Effect::PreventDamage { amount } => {
                self.replacement_effects
                    .push(crate::duels::rules::ReplacementEffect {
                        id: Id::new_v4(),
                        source_id: None,
                        controller: actor,
                        kind: crate::duels::rules::ReplacementKind::PreventDamage {
                            amount: *amount,
                            source_id: None,
                            target_id: Some(actor),
                        },
                    });
                self.log(format!(
                    "🛡️ Scudo di prevenzione: previene fino a {amount} danni inflitti a {player_name}."
                ));
            }
            Effect::AddCounter { name, count } => {
                let target_id = source_card.or_else(|| {
                    self.cards
                        .iter()
                        .find(|(_, c)| {
                            c.zone == Zone::Battlefield
                                && (c.info.name.eq_ignore_ascii_case(target)
                                    || target.contains(&c.info.name))
                        })
                        .map(|(&id, _)| id)
                });
                if let Some(cid) = target_id {
                    if let Some(c) = self.cards.get_mut(&cid) {
                        *c.counters.entry(name.clone()).or_insert(0) += *count;
                        let total = c.counters[name];
                        let cname = c.info.name.clone();
                        self.log(format!(
                            "✨ Assegnato {count} segnalino {name} a {cname} (totale: {total})."
                        ));
                    }
                }
            }
            _ => {}
        }
    }

    pub fn on_life_gained(&mut self, player: Id, amount: i16) {
        let player_name = self
            .seat(player)
            .map(|s| self.players[s].public.name.clone())
            .unwrap_or_default();
        self.log(format!(
            "💚 Evento guadagno vita: {player_name} ha guadagnato {amount} punti vita."
        ));
        self.emit_event(crate::duels::rules::GameEvent::LifeGained { player, amount });
    }

    pub fn on_permanent_entered(&mut self, card_id: Id, is_creature: bool, is_land: bool) {
        let Some(card) = self.cards.get(&card_id).cloned() else {
            return;
        };
        self.emit_event(crate::duels::rules::GameEvent::PermanentEntered {
            card_id,
            controller: card.controller,
            name: card.info.name.clone(),
            is_creature,
            is_land,
        });
    }

    pub fn on_spell_cast(&mut self, actor: Id, card_id: Id, spell_name: &str) {
        self.emit_event(crate::duels::rules::GameEvent::SpellCast {
            card_id,
            spell_name: spell_name.to_string(),
            controller: actor,
            target: String::new(),
        });
    }

    // Publish a revision only after the complete action is valid.
    pub fn act(&mut self, actor: Id, action: Action) -> Result<()> {
        let mut next = self.clone();
        next.apply(actor, action)?;
        next.revision += 1;
        *self = next;
        Ok(())
    }

    fn apply(&mut self, actor: Id, action: Action) -> Result<()> {
        let index = self.seat(actor)?;
        check(
            !self.players[index].public.conceded,
            "Il giocatore ha lasciato il tavolo.",
        )?;
        let name = self.players[index].public.name.clone();
        let message = match action {
            Action::Ready { value } if self.stage == Stage::Lobby => {
                self.players[index].public.ready = value;
                None
            }
            Action::Start if self.stage == Stage::Lobby && actor == self.host => {
                self.open()?;
                None
            }
            Action::SetMaxPlayers { count } if self.stage == Stage::Lobby => {
                check(
                    actor == self.host,
                    "Soltanto l'host può modificare il numero di partecipanti.",
                )?;
                check(
                    (2..=4).contains(&count),
                    "I partecipanti devono essere tra 2 e 4.",
                )?;
                check(
                    count >= self.players.len(),
                    "Ci sono già più giocatori connessi di questo limite.",
                )?;
                self.max_players = count;
                Some(format!(
                    "{name} imposta il tavolo per {count} partecipanti."
                ))
            }
            Action::Mulligan
                if self.stage == Stage::Opening && !self.players[index].public.kept =>
            {
                check(
                    self.players[index].mulligans < 8,
                    "Hai già raggiunto il massimo di mulligan.",
                )?;
                let hand: Vec<_> = self
                    .cards
                    .values()
                    .filter(|card| card.zone == Zone::Hand && card.owner == actor)
                    .map(|card| card.id)
                    .collect();
                for id in hand {
                    self.relocate(id, To::Bottom);
                }
                self.players[index].mulligans += 1;
                self.shuffle(index);
                self.draw(index, 7, Zone::Hand);
                Some(format!("{name} prende un mulligan."))
            }
            Action::Keep { bottom }
                if self.stage == Stage::Opening && !self.players[index].public.kept =>
            {
                let required = self.bottom_due(&self.players[index]);
                check(
                    bottom.len() == required,
                    "Seleziona il numero richiesto di carte da mettere in fondo.",
                )?;
                if !bottom.is_empty() {
                    self.verify_ids(actor, &bottom, |c| c.zone == Zone::Hand)?;
                    for id in bottom {
                        self.relocate(id, To::Bottom);
                    }
                }
                self.players[index].public.kept = true;
                self.finish_opening();
                Some(format!("{name} tiene la mano."))
            }
            Action::Concede if self.stage != Stage::Finished => {
                self.concede(actor, index);
                Some(format!("{name} lascia il tavolo."))
            }
            _ if self.stage != Stage::Playing => {
                return Err("Azione non disponibile in questa fase.".into())
            }
            Action::Draw { count } | Action::Mill { count } => {
                check((1..=250).contains(&count), "Numero di carte non valido.")?;
                let mill = matches!(action, Action::Mill { .. });
                let actual = self.draw(
                    index,
                    count,
                    if mill { Zone::Graveyard } else { Zone::Hand },
                );
                Some(format!(
                    "{name} {} {actual} carte.",
                    if mill { "macina" } else { "pesca" }
                ))
            }
            Action::Shuffle => {
                self.shuffle(index);
                Some(format!("{name} mescola il grimorio."))
            }
            Action::Search | Action::Look { .. } | Action::RevealTop { .. } => {
                let library = &self.players[index].library;
                let count = match action {
                    Action::Search => library.len(),
                    Action::Look { count } | Action::RevealTop { count } => {
                        check((1..=250).contains(&count), "Numero di carte non valido.")?;
                        count.min(library.len())
                    }
                    _ => unreachable!(),
                };
                let mut ids: Vec<_> = library.iter().rev().take(count).copied().collect();
                match action {
                    Action::Search => {
                        ids.sort_unstable_by(|a, b| {
                            self.cards[a]
                                .info
                                .name
                                .cmp(&self.cards[b].info.name)
                                .then(a.cmp(b))
                        });
                        self.players[index].viewed = ids;
                        Some(format!("{name} cerca nel proprio grimorio."))
                    }
                    Action::Look { .. } => {
                        self.players[index].viewed = ids;
                        Some(format!("{name} guarda in privato {count} carte in cima."))
                    }
                    _ => {
                        self.revealed = ids.iter().map(|id| self.cards[id].clone()).collect();
                        Some(format!("{name} rivela {count} carte in cima."))
                    }
                }
            }
            Action::Scry { top, bottom } => {
                let total = top.len() + bottom.len();
                check(
                    (1..=20).contains(&total),
                    "Numero di carte per profetizzare non valido.",
                )?;
                let mut all_scry_cards = top.clone();
                all_scry_cards.extend_from_slice(&bottom);
                self.verify_ids(actor, &all_scry_cards, |card| card.zone == Zone::Library)?;

                let library = &mut self.players[index].library;
                for id in &all_scry_cards {
                    library.retain(|c| c != id);
                }

                // Place cards on the bottom of the library (bottom[0] is deepest bottom)
                for id in bottom.iter().rev() {
                    library.insert(0, *id);
                }

                // Place cards on top of the library (top[0] is topmost card)
                for id in top.iter().rev() {
                    library.push(*id);
                }

                self.players[index].viewed.clear();
                Some(format!(
                    "{name} profetizza {total} ({} in cima, {} in fondo).",
                    top.len(),
                    bottom.len()
                ))
            }
            Action::Surveil { to_graveyard, top } => {
                let total = to_graveyard.len() + top.len();
                check(
                    (1..=20).contains(&total),
                    "Numero di carte per sorvegliare non valido.",
                )?;
                let mut all_surveil_cards = to_graveyard.clone();
                all_surveil_cards.extend_from_slice(&top);
                self.verify_ids(actor, &all_surveil_cards, |card| card.zone == Zone::Library)?;

                self.players[index]
                    .library
                    .retain(|c| !all_surveil_cards.contains(c));

                // Move to_graveyard cards to graveyard
                for id in &to_graveyard {
                    self.relocate(*id, To::Graveyard);
                }

                // Place remaining cards back on top of library in specified order
                for id in top.iter().rev() {
                    self.players[index].library.push(*id);
                }

                self.players[index].viewed.clear();
                Some(format!(
                    "{name} sorveglia {total} ({} al cimitero, {} in cima).",
                    to_graveyard.len(),
                    top.len()
                ))
            }
            Action::RevealHand { cards } => {
                if cards.is_empty() {
                    self.revealed.clear();
                    Some(format!("{name} chiude le carte rivelate."))
                } else {
                    self.verify_ids(actor, &cards, |card| {
                        card.zone == Zone::Hand
                            || (card.zone == Zone::Library
                                && self.players[index].viewed.contains(&card.id))
                    })?;
                    self.revealed = cards.iter().map(|id| self.cards[id].clone()).collect();
                    let names = cards
                        .iter()
                        .filter_map(|id| self.cards.get(id))
                        .map(|c| c.info.name.as_str())
                        .collect::<Vec<_>>()
                        .join(", ");
                    Some(format!("{name} rivela: {names}."))
                }
            }
            Action::CloseLibrary => {
                self.players[index].viewed.clear();
                None
            }
            Action::Move {
                mut cards,
                to,
                shuffle,
            } => {
                self.verify_ids(actor, &cards, |card| {
                    card.zone != Zone::Stack
                        && (card.zone != Zone::Library
                            || self.players[index].viewed.contains(&card.id))
                        && (to != To::Command || card.commander)
                })?;
                check(
                    !shuffle || cards.iter().all(|id| self.cards[id].owner == actor),
                    "Puoi mescolare soltanto il tuo grimorio.",
                )?;
                if to == To::Top {
                    cards.reverse();
                }
                for id in &cards {
                    self.relocate(*id, to);
                }
                if shuffle {
                    self.shuffle(index);
                }
                Some(format!(
                    "{name} sposta {} carte{}.",
                    cards.len(),
                    if shuffle { " e mescola" } else { "" }
                ))
            }
            Action::Place {
                cards,
                position,
                pile,
            } => {
                check(
                    position.x <= MAT_LIMIT && position.y <= MAT_LIMIT,
                    "Posizione fuori dal tavolo.",
                )?;
                self.verify_ids(actor, &cards, |card| {
                    card.zone != Zone::Stack
                        && (card.zone != Zone::Library
                            || self.players[index].viewed.contains(&card.id))
                })?;
                let anchor = self.cards[&cards[0]].position;
                for (number, id) in cards.iter().copied().enumerate() {
                    let previous = self.cards[&id].position;
                    if self.cards[&id].zone != Zone::Battlefield {
                        if is_land(&self.cards[&id].info) {
                            self.land_played_turn = Some((actor, self.turn));
                        }
                        self.relocate(id, To::Battlefield);
                    } else {
                        self.order += 1;
                        self.cards.get_mut(&id).unwrap().order = self.order;
                    }
                    let (dx, dy) = if pile {
                        let step = (number % 10) as i32;
                        (step * 12, step * 20)
                    } else if let (Some(anchor), Some(previous)) = (anchor, previous) {
                        (
                            i32::from(previous.x) - i32::from(anchor.x),
                            i32::from(previous.y) - i32::from(anchor.y),
                        )
                    } else {
                        ((number % 6) as i32 * 75, (number / 6) as i32 * 145)
                    };
                    self.cards.get_mut(&id).unwrap().position = Some(position.offset(dx, dy));
                }
                Some(format!("{name} dispone {} carte sul campo.", cards.len()))
            }
            Action::Flip { card } => {
                self.board_ids(actor, &[card])?;
                let card = self.cards.get_mut(&card).unwrap();
                check(
                    card.info
                        .edition
                        .as_ref()
                        .is_some_and(|edition| edition.faces.len() == 2),
                    "Questa carta non ha un’altra faccia.",
                )?;
                card.face = 1 - card.face;
                Some(format!("{name} gira {}.", card.info.name))
            }
            Action::Tap { cards, value } => {
                self.board_ids(actor, &cards)?;
                for id in cards {
                    self.cards.get_mut(&id).unwrap().tapped = value;
                }
                Some(format!(
                    "{name} {} permanenti.",
                    if value { "tappa" } else { "stappa" }
                ))
            }
            Action::UntapAll => {
                for card in self
                    .cards
                    .values_mut()
                    .filter(|c| c.controller == actor && c.zone == Zone::Battlefield)
                {
                    card.tapped = false;
                }
                Some(format!("{name} stappa tutti i propri permanenti."))
            }
            Action::Rotate { ref cards } | Action::Arrange { ref cards } => {
                self.board_ids(actor, cards)?;
                let rotate = matches!(action, Action::Rotate { .. });
                for &id in cards {
                    let card = self.cards.get_mut(&id).unwrap();
                    if rotate {
                        card.rotation = (card.rotation + 90) % 360;
                    } else {
                        self.order += 1;
                        card.order = self.order;
                    }
                }
                None
            }
            Action::Counter {
                cards,
                name: counter,
                delta,
            } => {
                self.board_ids(actor, &cards)?;
                check(
                    label(&counter, 40) && (-100..=100).contains(&delta),
                    "Contatore non valido.",
                )?;
                let counter = counter.trim();
                for id in &cards {
                    let counters = &mut self.cards.get_mut(id).unwrap().counters;
                    check(
                        counters.contains_key(counter) || counters.len() < 16,
                        "Troppi tipi di segnalino.",
                    )?;
                    let value = counters
                        .get(counter)
                        .copied()
                        .unwrap_or(0)
                        .saturating_add(delta)
                        .clamp(0, 999);
                    if value == 0 {
                        counters.remove(counter);
                    } else {
                        counters.insert(counter.into(), value);
                    }
                }
                self.check_state_based_actions();
                Some(format!("{name} aggiorna i segnalini."))
            }
            Action::Attach { cards, target } => {
                self.board_ids(actor, &cards)?;
                check(
                    target.is_none_or(|id| {
                        self.cards
                            .get(&id)
                            .is_some_and(|card| card.zone == Zone::Battlefield)
                    }),
                    "Bersaglio allegato non valido.",
                )?;
                let mut chain = target;
                while let Some(id) = chain {
                    check(
                        !cards.contains(&id),
                        "Gli allegati non possono formare un ciclo.",
                    )?;
                    chain = self.cards.get(&id).and_then(|card| card.attachment);
                }
                for id in cards {
                    self.cards.get_mut(&id).unwrap().attachment = target;
                }
                Some(format!("{name} aggiorna gli allegati."))
            }
            Action::GiveControl { cards, player } => {
                self.board_ids(actor, &cards)?;
                check(
                    !self.players[self.seat(player)?].public.conceded,
                    "Giocatore non disponibile.",
                )?;
                for id in cards {
                    self.cards.get_mut(&id).unwrap().controller = player;
                }
                Some(format!("{name} trasferisce il controllo di permanenti."))
            }
            Action::Attack { cards, player } => {
                self.board_ids(actor, &cards)?;
                check(
                    self.active == Some(actor) && self.phase == Phase::Combat,
                    "Dichiara gli attacchi durante il tuo combattimento.",
                )?;
                if let Some(target_id) = player {
                    let is_player = self
                        .seat(target_id)
                        .is_ok_and(|s| target_id != actor && !self.players[s].public.conceded);
                    let is_planeswalker = self.cards.get(&target_id).is_some_and(|c| {
                        c.zone == Zone::Battlefield
                            && c.controller != actor
                            && (c
                                .info
                                .type_line
                                .as_deref()
                                .unwrap_or("")
                                .to_lowercase()
                                .contains("planeswalker")
                                || get_card_definition(
                                    &c.info.name,
                                    c.info.type_line.as_deref(),
                                    c.info.oracle.as_deref(),
                                    c.info.mana_cost.as_deref(),
                                )
                                .kinds
                                .contains(&CardKind::Planeswalker))
                    });
                    check(
                        is_player || is_planeswalker,
                        "Difensore non valido (deve essere un giocatore o un planeswalker avversario).",
                    )?;

                    // Strict attack legality validation (CR 508.1)
                    let eval_chars = self.evaluate_characteristics();
                    for id in &cards {
                        let card = &self.cards[id];
                        let ec = eval_chars.get(id);
                        check(
                            card.is_creature(ec),
                            &format!("Attacco illegale: {} non è una creatura e non può attaccare (CR 508.1a).", card.info.name),
                        )?;
                        check(
                            !card.tapped,
                            &format!("Attacco illegale: {} è già TAPpata e non può attaccare (CR 508.1a).", card.info.name),
                        )?;
                        check(
                            !card.has_defender(ec),
                            &format!("Attacco illegale: {} ha difensore e non può attaccare (CR 702.3b).", card.info.name),
                        )?;
                    }
                }

                // Check static vigilance across all battlefield permanents controlled by actor (e.g. Ajani, the Greathearted)
                let army_has_vigilance = self.cards.values().any(|c| {
                    c.controller == actor
                        && c.zone == Zone::Battlefield
                        && (get_card_definition(
                            &c.info.name,
                            c.info.type_line.as_deref(),
                            c.info.oracle.as_deref(),
                            c.info.mana_cost.as_deref(),
                        )
                        .static_vigilance
                            || c.info
                                .oracle
                                .as_deref()
                                .unwrap_or("")
                                .to_lowercase()
                                .contains("creatures you control have vigilance")
                            || c.info
                                .oracle
                                .as_deref()
                                .unwrap_or("")
                                .to_lowercase()
                                .contains("hanno cautela"))
                });

                for id in &cards {
                    let card = self.cards.get_mut(id).unwrap();
                    card.attacking = player;
                    card.blocked = false;
                    card.blockers.clear();
                    if player.is_some() {
                        let self_vigilance = card
                            .info
                            .oracle
                            .as_deref()
                            .unwrap_or("")
                            .to_lowercase()
                            .contains("vigilance")
                            || card
                                .info
                                .oracle
                                .as_deref()
                                .unwrap_or("")
                                .to_lowercase()
                                .contains("cautela");
                        if !army_has_vigilance && !self_vigilance {
                            card.tapped = true;
                        }
                    }
                }
                if player.is_some() {
                    for id in &cards {
                        self.emit_event(crate::duels::rules::GameEvent::AttackDeclared {
                            attacker_id: *id,
                            controller: actor,
                            target: player,
                        });
                    }
                }
                Some(format!("{name} aggiorna gli attacchi."))
            }
            Action::Block { cards, attacker } => {
                self.board_ids(actor, &cards)?;
                check(
                    self.phase == Phase::Combat
                        && self.active != Some(actor)
                        && attacker.is_none_or(|id| {
                            self.cards
                                .get(&id)
                                .is_some_and(|card| card.attacking == Some(actor))
                        }),
                    "Scegli un attaccante diretto contro di te.",
                )?;

                // Strict block legality validation (CR 509.1)
                if attacker.is_some() {
                    let eval_chars = self.evaluate_characteristics();
                    let att_flying = attacker
                        .and_then(|aid| self.cards.get(&aid))
                        .is_some_and(|att| att.has_flying(eval_chars.get(&att.id)));

                    for id in &cards {
                        let card = &self.cards[id];
                        let ec = eval_chars.get(id);
                        check(
                            card.is_creature(ec),
                            &format!("Blocco illegale: {} non è una creatura e non può bloccare (CR 509.1a).", card.info.name),
                        )?;
                        check(
                            !card.tapped,
                            &format!(
                                "Blocco illegale: {} è TAPpata e non può bloccare (CR 509.1a).",
                                card.info.name
                            ),
                        )?;
                        if att_flying {
                            check(
                                card.has_flying(ec) || card.has_reach(ec),
                                &format!("Blocco illegale: {} non può bloccare una creatura con volare senza avere volare o raggiungere (CR 702.9c).", card.info.name),
                            )?;
                        }
                    }
                }

                if let Some(att_id) = attacker {
                    if let Some(att_card) = self.cards.get_mut(&att_id) {
                        att_card.blocked = true;
                        for bid in &cards {
                            if !att_card.blockers.contains(bid) {
                                att_card.blockers.push(*bid);
                            }
                        }
                    }
                }
                for id in &cards {
                    self.cards.get_mut(id).unwrap().blocking = attacker;
                }
                Some(format!("{name} aggiorna i bloccanti."))
            }
            Action::Token { name: token, count } => {
                check(
                    label(&token, 150)
                        && (1..=30).contains(&count)
                        && self.cards.len() + count <= 1300,
                    "Pedina o quantità non valida.",
                )?;
                let (p, t) = if let Some(slash_idx) = token.find('/') {
                    let left = token[..slash_idx].split_whitespace().last();
                    let right = token[slash_idx + 1..].split_whitespace().next();
                    match (left, right) {
                        (Some(l), Some(r))
                            if l.chars().all(|c| c.is_ascii_digit())
                                && r.chars().all(|c| c.is_ascii_digit()) =>
                        {
                            (Some(l.to_string()), Some(r.to_string()))
                        }
                        _ => (None, None),
                    }
                } else {
                    (None, None)
                };

                for _ in 0..count {
                    self.insert(
                        actor,
                        Arc::new(CardInfo {
                            name: token.trim().into(),
                            printing: None,
                            image: None,
                            oracle: None,
                            edition: None,
                            type_line: Some("Creature — Token".to_string()),
                            power: p.clone(),
                            toughness: t.clone(),
                            mana_cost: None,
                            loyalty: None,
                            ..Default::default()
                        }),
                        Zone::Battlefield,
                        false,
                        true,
                    );
                }
                Some(format!("{name} crea {count} pedine {}.", token.trim()))
            }
            action => self.apply_stack_or_score(actor, index, &name, action)?,
        };
        if let Some(message) = message {
            self.log(message);
        }
        Ok(())
    }

    fn apply_stack_or_score(
        &mut self,
        actor: Id,
        index: usize,
        name: &str,
        action: Action,
    ) -> Result<Option<String>> {
        Ok(match action {
            Action::Cast { card, target } => {
                self.expect_priority(actor)?;
                self.verify_ids(actor, &[card], |c| {
                    matches!(c.zone, Zone::Hand | Zone::Command)
                })?;
                check(
                    target.len() <= 200 && self.stack.len() < 60,
                    "Bersaglio o pila non validi.",
                )?;
                let current = self.cards.get_mut(&card).unwrap();
                let from_command = current.commander && current.zone == Zone::Command;
                let tax = current.commander_casts * 2;
                if from_command {
                    current.commander_casts += 1;
                }
                current.zone = Zone::Stack;
                let card_name = current.info.name.clone();
                let card_type_line = current.info.type_line.clone();
                let card_oracle = current.info.oracle.clone();
                let card_mana_cost = current.info.mana_cost.clone();

                let stack_name = if from_command && tax > 0 {
                    format!("{card_name} (+{{{tax}}})")
                } else {
                    card_name.clone()
                };

                let def = get_card_definition(
                    &card_name,
                    card_type_line.as_deref(),
                    card_oracle.as_deref(),
                    card_mana_cost.as_deref(),
                );

                // Timing check (CR 307.1 / CR 304.1)
                let _is_instant = def.kinds.contains(&CardKind::Instant)
                    || card_type_line
                        .as_deref()
                        .unwrap_or("")
                        .to_lowercase()
                        .contains("instant")
                    || card_type_line
                        .as_deref()
                        .unwrap_or("")
                        .to_lowercase()
                        .contains("istantaneo");

                let is_strictly_sorcery = def.kinds.contains(&CardKind::Sorcery)
                    || (def.kinds.contains(&CardKind::Creature)
                        && !card_type_line
                            .as_deref()
                            .unwrap_or("")
                            .to_lowercase()
                            .contains("flash"));

                if is_strictly_sorcery {
                    check(
                        self.active == Some(actor),
                        "Puoi lanciare magie non-istantanee solo durante il tuo turno.",
                    )?;
                    check(
                        self.phase == Phase::Main || self.phase == Phase::SecondMain,
                        "Puoi lanciare magie non-istantanee solo durante la fase principale.",
                    )?;
                    check(
                        self.stack.is_empty(),
                        "Puoi lanciare magie non-istantanee solo a pila vuota.",
                    )?;
                }

                // Cost and Mana Pool check (CR 601.2f)
                if let Some(cost) = &def.mana_cost {
                    let total_cmc = cost.cmc() + if from_command { tax as u16 } else { 0 };
                    let pool = self.players[index].public.mana_pool;

                    let untapped_sources = self
                        .cards
                        .values()
                        .filter(|c| {
                            c.controller == actor
                                && c.zone == Zone::Battlefield
                                && !c.tapped
                                && (is_land(&c.info) || is_mana_source(&c.info))
                        })
                        .count() as u16;

                    check(
                        pool.total() + untapped_sources >= total_cmc,
                        &format!(
                            "Mana insufficiente: serve {total_cmc} mana, ma ne hai solo {}.",
                            pool.total() + untapped_sources
                        ),
                    )?;

                    if pool.can_pay(cost) {
                        self.players[index].public.mana_pool.pay(cost);
                    } else {
                        // Auto-tap delle terre e fonti di mana se la riserva è insufficiente
                        let mut needed = total_cmc.saturating_sub(pool.total()) as usize;
                        for c in self.cards.values_mut() {
                            if needed == 0 {
                                break;
                            }
                            if c.controller == actor
                                && c.zone == Zone::Battlefield
                                && !c.tapped
                                && (is_land(&c.info) || is_mana_source(&c.info))
                            {
                                c.tapped = true;
                                needed -= 1;
                            }
                        }
                        self.players[index].public.mana_pool.clear();
                    }
                }

                let stack_item_id = Id::new_v4();
                let mut target_to_store = target.clone();

                // Target selection prompt if target is empty
                if target_to_store.trim().is_empty() {
                    let needs_target = def.spell_effects.iter().any(|e| {
                        matches!(
                            e,
                            Effect::DealDamage { .. }
                                | Effect::CounterSpell
                                | Effect::ExilePermanent
                        )
                    });
                    if needs_target {
                        let mut options = Vec::new();
                        if def
                            .spell_effects
                            .iter()
                            .any(|e| matches!(e, Effect::CounterSpell))
                        {
                            for s in &self.stack {
                                if s.card.is_some() {
                                    options.push(DecisionOption {
                                        id: s.name.clone(),
                                        label: format!("Magia in pila: {}", s.name),
                                        description: None,
                                    });
                                }
                            }
                        } else if def
                            .spell_effects
                            .iter()
                            .any(|e| matches!(e, Effect::ExilePermanent))
                        {
                            for c in self.cards.values() {
                                if c.zone == Zone::Battlefield {
                                    options.push(DecisionOption {
                                        id: c.info.name.clone(),
                                        label: format!("Permanente: {}", c.info.name),
                                        description: None,
                                    });
                                }
                            }
                        } else {
                            // DealDamage (e.g. Lightning Bolt)
                            for p in &self.players {
                                if p.public.id != actor && !p.public.conceded {
                                    options.push(DecisionOption {
                                        id: p.public.name.clone(),
                                        label: format!(
                                            "Giocatore: {} ({} PV)",
                                            p.public.name, p.public.life
                                        ),
                                        description: None,
                                    });
                                }
                            }
                            for c in self.cards.values() {
                                if c.zone == Zone::Battlefield
                                    && c.info
                                        .type_line
                                        .as_deref()
                                        .unwrap_or("")
                                        .to_lowercase()
                                        .contains("creature")
                                {
                                    options.push(DecisionOption {
                                        id: c.info.name.clone(),
                                        label: format!("Creatura: {}", c.info.name),
                                        description: None,
                                    });
                                }
                            }
                        }

                        if !options.is_empty() {
                            target_to_store = options[0].id.clone();
                            self.enqueue_decision(PendingDecision {
                                id: Id::new_v4(),
                                player: actor,
                                title: format!("Scegli Bersaglio per {card_name}"),
                                description: format!("Seleziona un bersaglio per {card_name}:"),
                                kind: DecisionKind::TargetSelection,
                                options,
                                source_card: Some(card),
                                source_name: card_name.clone(),
                                stack_item_id: Some(stack_item_id),
                                context: "target:cast".into(),
                            });
                        }
                    }
                }

                self.stack.push(StackItem {
                    id: stack_item_id,
                    actor,
                    name: stack_name,
                    card: Some(card),
                    target: target_to_store,
                    is_trigger: false,
                    source_card: Some(card),
                    effects: def.spell_effects.clone(),
                });
                self.passes = 0;
                self.priority = Some(actor);
                self.pass_turn_actor = None;

                // Controllo innescate al lancio (es. Rhystic Study)
                self.on_spell_cast(actor, card, &card_name);

                if self.players[index].public.auto_pass && !self.players[index].hold_priority {
                    self.pass_one(actor)?;
                    self.process_auto_pass();
                }
                Some(if from_command {
                    if tax > 0 {
                        format!("{name} lancia il comandante {card_name} dalla zona di comando (tassa: +{{{tax}}}).")
                    } else {
                        format!("{name} lancia il comandante {card_name} dalla zona di comando.")
                    }
                } else {
                    format!("{name} lancia {card_name}.")
                })
            }
            Action::Ability {
                name: ability,
                target,
            } => {
                self.expect_priority(actor)?;
                check(
                    label(&ability, 150) && target.len() <= 200 && self.stack.len() < 60,
                    "Abilità o bersaglio non validi.",
                )?;
                self.stack.push(StackItem {
                    id: Id::new_v4(),
                    actor,
                    name: ability.trim().into(),
                    card: None,
                    target,
                    is_trigger: false,
                    source_card: None,
                    effects: vec![],
                });
                self.passes = 0;
                self.priority = Some(actor);
                if self.players[index].public.auto_pass && !self.players[index].hold_priority {
                    self.pass_one(actor)?;
                    self.process_auto_pass();
                }
                Some(format!("{name} mette un’abilità in pila."))
            }
            Action::ChangeTarget { item, target } => {
                self.expect_priority(actor)?;
                check(target.len() <= 200, "Bersaglio non valido.")?;
                let item = self
                    .stack
                    .iter_mut()
                    .find(|entry| entry.id == item && entry.actor == actor)
                    .ok_or("Elemento della pila non disponibile.")?;
                item.target = target;
                self.passes = 0;
                Some(format!("{name} cambia un bersaglio."))
            }
            Action::Respond => {
                self.expect_priority(actor)?;
                self.players[index].public.auto_pass = false;
                self.pass_turn_actor = None;
                Some(format!("{name} chiede di rispondere."))
            }
            Action::Pass => {
                self.pass_one(actor)?;
                self.process_auto_pass();
                None
            }
            Action::Advance => {
                check(
                    self.active == Some(actor) && !self.resolving && self.stack.is_empty(),
                    "La fase avanza quando tutti passano a pila vuota.",
                )?;
                self.advance();
                self.process_auto_pass();
                None
            }
            Action::Resolve { to, countered } => {
                check(
                    self.resolving,
                    "Servono i passaggi consecutivi di tutti i giocatori.",
                )?;
                let item = self.stack.last().ok_or("Pila vuota.")?;
                check(
                    item.actor == actor || self.active == Some(actor),
                    "Conferma riservata al controllore o al giocatore attivo.",
                )?;
                if let Some(id) = item.card {
                    check(
                        to != To::Command || self.cards[&id].commander,
                        "Solo i comandanti possono tornare in zona di comando.",
                    )?;
                }
                let item = self.stack.pop().unwrap();
                let item_actor = item.actor;
                let item_target = item.target.clone();
                let item_effects = item.effects.clone();
                let item_name = item.name.clone();

                if countered {
                    if !item.is_trigger {
                        if let Some(card) = item.card {
                            self.relocate(card, To::Graveyard);
                        }
                    }
                    self.log(format!("{item_name} è stato neutralizzato."));
                } else {
                    if let Some(card_id) = item.card.filter(|_| !item.is_trigger) {
                        let card_info = self
                            .cards
                            .get(&card_id)
                            .map(|c| c.info.clone())
                            .unwrap_or_default();
                        let kinds =
                            CardKind::from_type_line(card_info.type_line.as_deref().unwrap_or(""));

                        // CR 608.3: Resolving permanent spells enter the battlefield
                        let is_permanent_spell = kinds.contains(&CardKind::Creature)
                            || kinds.contains(&CardKind::Artifact)
                            || kinds.contains(&CardKind::Enchantment)
                            || kinds.contains(&CardKind::Planeswalker)
                            || kinds.contains(&CardKind::Land)
                            || card_info.power.is_some();

                        let target_zone = if to == To::Graveyard && is_permanent_spell {
                            To::Battlefield
                        } else {
                            to
                        };

                        self.relocate(card_id, target_zone);

                        if target_zone == To::Battlefield {
                            let is_creature = kinds.contains(&CardKind::Creature)
                                || card_info.name.to_lowercase().contains("creature")
                                || card_info.name.to_lowercase().contains("creatura")
                                || card_info.power.is_some();
                            let is_land = kinds.contains(&CardKind::Land) || is_land(&card_info);
                            self.on_permanent_entered(card_id, is_creature, is_land);
                        } else {
                            // Esecuzione automatica degli effetti della magia
                            for effect in &item_effects {
                                self.execute_effect(
                                    item_actor,
                                    effect,
                                    &item_target,
                                    item.card.or(item.source_card),
                                );
                            }
                        }
                    } else {
                        // Risoluzione abilità innescata o attivata
                        for effect in &item_effects {
                            self.execute_effect(
                                item_actor,
                                effect,
                                &item_target,
                                item.source_card.or(item.card),
                            );
                        }
                    }
                }

                self.check_state_based_actions();

                self.resolving = false;
                self.passes = 0;
                self.priority = self.active;
                self.process_auto_pass();
                Some(format!(
                    "{} {}.",
                    item_name,
                    if countered {
                        "neutralizzato"
                    } else {
                        "risolto"
                    }
                ))
            }
            Action::Life { delta } => {
                check(
                    (-1000..=1000).contains(&delta) && delta != 0,
                    "Correzione vita non valida.",
                )?;
                self.players[index].public.life =
                    self.players[index].public.life.saturating_add(delta as i32);
                let p_id = self.players[index].public.id;
                if delta > 0 {
                    self.on_life_gained(p_id, delta);
                } else {
                    self.emit_event(crate::duels::rules::GameEvent::LifeLost {
                        player: p_id,
                        amount: -delta,
                    });
                }
                self.check_state_based_actions();
                Some(format!("{name} aggiorna la vita di {delta:+}."))
            }
            Action::Poison { delta } => {
                check(
                    (-100..=100).contains(&delta),
                    "Correzione veleno non valida.",
                )?;
                self.players[index].public.poison = self.players[index]
                    .public
                    .poison
                    .saturating_add(delta)
                    .clamp(0, 999);
                self.check_state_based_actions();
                Some(format!("{name} aggiorna i segnalini veleno."))
            }
            Action::CommanderDamage {
                commander,
                receiver,
                delta,
                adjust_life,
            } => {
                let card = self
                    .cards
                    .get(&commander)
                    .filter(|c| c.commander && (c.controller == actor || receiver == actor))
                    .ok_or("Comandante non disponibile per la registrazione.")?;
                let card_name = card.info.name.clone();
                let receiver = self.seat(receiver)?;
                check(
                    !self.players[receiver].public.conceded
                        && (-100..=100).contains(&delta)
                        && delta != 0,
                    "Danno non valido.",
                )?;
                let receiver_id = self.players[receiver].public.id;
                let old = self.damage.iter().position(|entry| {
                    entry.commander == commander && entry.receiver == receiver_id
                });
                let amount = old.map_or(0, |index| self.damage[index].amount) + delta;
                check(
                    (0..=999).contains(&amount),
                    "Danno comandante fuori intervallo.",
                )?;
                if let Some(index) = old {
                    self.damage[index].amount = amount;
                } else {
                    self.damage.push(Damage {
                        commander,
                        commander_name: card_name.clone(),
                        receiver: receiver_id,
                        amount,
                    });
                }
                if adjust_life {
                    self.players[receiver].public.life = self.players[receiver]
                        .public
                        .life
                        .saturating_sub(delta as i32);
                }
                Some(format!(
                    "{} · {}: {amount} danni comandante{}.",
                    card_name,
                    self.players[receiver].public.name,
                    if amount >= 21 {
                        " · soglia di sconfitta"
                    } else {
                        ""
                    }
                ))
            }
            Action::Roll { sides } => {
                check(
                    (2..=100).contains(&sides),
                    "Scegli un dado da 2 a 100 facce.",
                )?;
                let result = rand::random_range(1..=sides);
                Some(if sides == 2 {
                    format!(
                        "{name} lancia una moneta → {}.",
                        if result == 1 { "testa" } else { "croce" }
                    )
                } else {
                    format!("{name} tira d{sides} → {result}.")
                })
            }
            Action::AutoPass { enabled } => {
                self.players[index].public.auto_pass = enabled;
                if enabled {
                    self.process_auto_pass();
                }
                None
            }
            Action::SetStops { stops } => {
                self.players[index].stops = stops;
                None
            }
            Action::HoldPriority { enabled } => {
                self.players[index].hold_priority = enabled;
                Some(if enabled {
                    format!("{name} mantiene la priorità.")
                } else {
                    format!("{name} rilascia il blocco priorità.")
                })
            }
            Action::CommandZoneChoice { card, to_command } => {
                let target = self.cards.get(&card).ok_or("Carta non trovata.")?;
                check(
                    target.commander && target.owner == actor,
                    "Solo il proprietario può decidere il destino del comandante.",
                )?;
                let card_name = target.info.name.clone();
                let zone_desc = match target.zone {
                    Zone::Graveyard => "cimitero",
                    Zone::Exile => "esilio",
                    Zone::Hand => "mano",
                    Zone::Library => "grimorio",
                    _ => "questa zona",
                };
                if to_command {
                    self.relocate(card, To::Command);
                    Some(format!(
                        "{name} sposta il comandante {card_name} nella zona di comando (CR 903.9)."
                    ))
                } else {
                    Some(format!(
                        "{name} sceglie di lasciare il comandante {card_name} in {zone_desc}."
                    ))
                }
            }

            Action::ActivatePassage { card: card_id } => {
                self.expect_priority(actor)?;
                let target_card = self
                    .cards
                    .get(&card_id)
                    .ok_or("Carta non trovata.")?
                    .clone();
                check(
                    target_card.controller == actor
                        && target_card.zone == Zone::Battlefield
                        && !target_card.tapped
                        && self.stack.len() < 60,
                    "Non puoi attivare questa terra in questo momento.",
                )?;
                let card_name = target_card.info.name.clone();
                self.cards.get_mut(&card_id).unwrap().tapped = true;
                self.relocate(card_id, To::Graveyard);

                self.stack.push(StackItem {
                    id: Id::new_v4(),
                    actor,
                    name: format!("Abilità di {card_name}"),
                    card: Some(card_id),
                    target: String::new(),
                    is_trigger: false,
                    source_card: Some(card_id),
                    effects: vec![],
                });
                self.passes = 0;
                self.priority = Some(actor);
                self.pass_turn_actor = None;
                if self.players[index].public.auto_pass && !self.players[index].hold_priority {
                    self.pass_one(actor)?;
                    self.process_auto_pass();
                }
                Some(format!(
                    "{name} TAPpa e sacrifica {card_name} mettendo l'abilità in pila."
                ))
            }
            Action::ResolvePassage { basic_land } => {
                let item = self.stack.last().cloned().ok_or("Pila vuota.")?;
                check(
                    item.actor == actor || self.active == Some(actor),
                    "Solo il controllore dell'abilità può risolverla.",
                )?;
                let source_card = item.card.and_then(|cid| self.cards.get(&cid).cloned());
                let source_name = source_card
                    .as_ref()
                    .map(|c| c.info.name.as_str())
                    .unwrap_or("Abilità");
                let is_fabled = source_card.as_ref().is_none_or(|c| {
                    let n = c.info.name.to_lowercase();
                    n.contains("fabled passage")
                        || n.contains("passaggio leggendario")
                        || n.contains("land")
                        || n.contains("terra")
                });

                self.stack.pop();
                self.resolving = false;
                self.passes = 0;
                self.priority = self.active;

                if let Some(land_id) = basic_land {
                    check(
                        self.players[index].library.contains(&land_id),
                        "La carta scelta deve essere nel grimorio.",
                    )?;
                    let land_card = self
                        .cards
                        .get(&land_id)
                        .ok_or("Carta non trovata.")?
                        .clone();
                    check(
                        is_land(&land_card.info),
                        "La carta cercata deve essere una terra.",
                    )?;
                    let land_name = land_card.info.name.clone();

                    self.relocate(land_id, To::Battlefield);
                    self.cards.get_mut(&land_id).unwrap().tapped = true;
                    self.shuffle(index);

                    let total_lands = self
                        .cards
                        .values()
                        .filter(|c| {
                            c.controller == actor && c.zone == Zone::Battlefield && is_land(&c.info)
                        })
                        .count();

                    if is_fabled && total_lands >= 4 {
                        self.cards.get_mut(&land_id).unwrap().tapped = false;
                        self.process_auto_pass();
                        Some(format!("{name} risolve l'abilità di Passaggio Leggendario: mette {land_name} sul campo e la STAPpa ({total_lands} terre controllate). Rimescola il grimorio."))
                    } else {
                        self.process_auto_pass();
                        Some(format!("{name} risolve l'abilità di {source_name}: mette {land_name} sul campo TAPpata ({total_lands} terre). Rimescola il grimorio."))
                    }
                } else {
                    self.shuffle(index);
                    self.process_auto_pass();
                    Some(format!("{name} risolve l'abilità di {source_name}: nessuna terra trovata. Rimescola il grimorio."))
                }
            }
            Action::ActivateMana { card: card_id } => {
                let target_card = self
                    .cards
                    .get(&card_id)
                    .ok_or("Carta non trovata.")?
                    .clone();
                check(
                    target_card.controller == actor
                        && target_card.zone == Zone::Battlefield
                        && !target_card.tapped,
                    "Permanente già TAPpato o non controllato.",
                )?;
                let card_name = target_card.info.name.clone();
                self.cards.get_mut(&card_id).unwrap().tapped = true;

                let def = get_card_definition(
                    &card_name,
                    target_card.info.type_line.as_deref(),
                    target_card.info.oracle.as_deref(),
                    target_card.info.mana_cost.as_deref(),
                );

                if let Some(pool) = def.mana_ability {
                    self.players[index].public.mana_pool.add(pool);
                } else {
                    let lower = card_name.to_lowercase();
                    if lower.contains("island") || lower.contains("isola") {
                        self.players[index].public.mana_pool.blue += 1;
                    } else if lower.contains("forest") || lower.contains("foresta") {
                        self.players[index].public.mana_pool.green += 1;
                    } else if lower.contains("mountain") || lower.contains("montagna") {
                        self.players[index].public.mana_pool.red += 1;
                    } else if lower.contains("plains") || lower.contains("pianura") {
                        self.players[index].public.mana_pool.white += 1;
                    } else if lower.contains("swamp") || lower.contains("palude") {
                        self.players[index].public.mana_pool.black += 1;
                    } else {
                        self.players[index].public.mana_pool.colorless += 1;
                    }
                }

                Some(format!(
                    "{name} TAPpa {card_name} per attingere mana (riserva: {}).",
                    self.players[index].public.mana_pool.total()
                ))
            }
            Action::ActivateLoyalty {
                card: card_id,
                ability_index,
                target,
            } => {
                self.expect_priority(actor)?;
                // CR 606.2: Loyalty abilities can only be activated at sorcery speed (main phase of controller's turn, stack empty)
                check(
                    self.active == Some(actor),
                    "Puoi attivare un'abilità di fedeltà solo durante il tuo turno (CR 606.2).",
                )?;
                check(
                    self.phase == Phase::Main || self.phase == Phase::SecondMain,
                    "Puoi attivare un'abilità di fedeltà solo durante una fase principale (CR 606.2).",
                )?;
                check(
                    self.stack.is_empty(),
                    "Puoi attivare un'abilità di fedeltà solo quando la pila è vuota (CR 606.2).",
                )?;

                let target_card = self
                    .cards
                    .get(&card_id)
                    .ok_or("Carta non trovata.")?
                    .clone();
                check(
                    target_card.controller == actor && target_card.zone == Zone::Battlefield,
                    "Il planeswalker deve essere sotto il tuo controllo sul campo di battaglia.",
                )?;

                let def = get_card_definition(
                    &target_card.info.name,
                    target_card.info.type_line.as_deref(),
                    target_card.info.oracle.as_deref(),
                    target_card.info.mana_cost.as_deref(),
                );
                check(
                    def.kinds.contains(&CardKind::Planeswalker)
                        || target_card
                            .info
                            .type_line
                            .as_deref()
                            .unwrap_or("")
                            .to_lowercase()
                            .contains("planeswalker"),
                    "Questa carta non è un planeswalker.",
                )?;

                // CR 606.3: A player may activate a loyalty ability of a permanent they control only once each turn.
                check(
                    target_card.loyalty_activated_turn != Some(self.turn),
                    "Questa carta ha già attivato un'abilità di fedeltà questo turno (CR 606.3).",
                )?;

                check(
                    ability_index < def.loyalty_abilities.len(),
                    "Indice abilità di fedeltà non valido.",
                )?;

                let ability = &def.loyalty_abilities[ability_index];
                let current_loyalty = *target_card.counters.get("loyalty").unwrap_or(&0);

                // Cost check: if ability.cost < 0, must have at least that much loyalty to pay
                if ability.cost < 0 {
                    check(
                        current_loyalty >= ability.cost.abs(),
                        &format!("Fedeltà insufficiente: serve rimuovere {} segnalini, ma ne hai solo {current_loyalty}.", ability.cost.abs()),
                    )?;
                }

                // Pay the loyalty cost (CR 606.4)
                let new_loyalty = current_loyalty + ability.cost;
                let card_name = target_card.info.name.clone();
                {
                    let mutable_card = self.cards.get_mut(&card_id).unwrap();
                    mutable_card.counters.insert("loyalty".into(), new_loyalty);
                    mutable_card.loyalty_activated_turn = Some(self.turn);
                }

                // Put ability on the stack (CR 606.1)
                let item_target = target.unwrap_or_default();
                self.stack.push(StackItem {
                    id: Id::new_v4(),
                    actor,
                    name: format!("{card_name}: {}", ability.text),
                    card: None,
                    target: item_target,
                    is_trigger: false,
                    source_card: Some(card_id),
                    effects: ability.effects.clone(),
                });

                // Check for TriggerCondition::WheneverYouActivateLoyalty (e.g. Ajani Unrelenting Cadet token)
                let loyalty_triggers: Vec<(Id, String, Vec<Effect>)> = self
                    .cards
                    .iter()
                    .filter(|(_, c)| c.controller == actor && c.zone == Zone::Battlefield)
                    .filter_map(|(id, c)| {
                        let def = get_card_definition(
                            &c.info.name,
                            c.info.type_line.as_deref(),
                            c.info.oracle.as_deref(),
                            c.info.mana_cost.as_deref(),
                        );
                        if let Some((cond, desc, effs, _)) = def.static_trigger {
                            if cond == TriggerCondition::WheneverYouActivateLoyalty {
                                return Some((*id, desc, effs));
                            }
                        }
                        None
                    })
                    .collect();

                for (src_id, desc, effs) in loyalty_triggers {
                    self.stack.push(StackItem {
                        id: Id::new_v4(),
                        actor,
                        name: format!("Innescata: {desc}"),
                        card: None,
                        target: String::new(),
                        is_trigger: true,
                        source_card: Some(src_id),
                        effects: effs,
                    });
                    self.log(format!(
                        "⚡ Innescata di fedeltà aggiunta alla pila: {desc}"
                    ));
                }

                self.passes = 0;
                self.priority = Some(actor);
                self.pass_turn_actor = None;

                // Check State-Based Actions (e.g. if loyalty dropped to 0)
                self.check_state_based_actions();

                if self.players[index].public.auto_pass && !self.players[index].hold_priority {
                    self.pass_one(actor)?;
                    self.process_auto_pass();
                }

                let cost_str = if ability.cost > 0 {
                    format!("+{}", ability.cost)
                } else {
                    format!("{}", ability.cost)
                };
                Some(format!(
                    "{name} attiva [{cost_str}] di {card_name} (fedeltà: {new_loyalty}): {}",
                    ability.text
                ))
            }
            Action::DecisionChoice {
                decision_id,
                choice,
            } => {
                let decision = self
                    .pending_decision
                    .clone()
                    .ok_or("Nessuna decisione in attesa.")?;
                check(
                    decision.id == decision_id,
                    "Identificativo decisione non valido.",
                )?;
                check(
                    decision.player == actor,
                    "Non hai titolo per effettuare questa scelta.",
                )?;

                if decision.context.starts_with("rhystic_pay:") {
                    let study_ctrl = Id::parse_str(&decision.context["rhystic_pay:".len()..])
                        .map_err(|_| "Controllore non valido.")?;
                    if choice == "pay_1" {
                        let pool = &mut self.players[index].public.mana_pool;
                        if pool.total() > 0 {
                            if pool.colorless > 0 {
                                pool.colorless -= 1;
                            } else if pool.white > 0 {
                                pool.white -= 1;
                            } else if pool.blue > 0 {
                                pool.blue -= 1;
                            } else if pool.black > 0 {
                                pool.black -= 1;
                            } else if pool.red > 0 {
                                pool.red -= 1;
                            } else if pool.green > 0 {
                                pool.green -= 1;
                            }
                        } else {
                            if let Some(land) = self.cards.values_mut().find(|c| {
                                c.controller == actor
                                    && c.zone == Zone::Battlefield
                                    && !c.tapped
                                    && is_land(&c.info)
                            }) {
                                land.tapped = true;
                            }
                        }
                        self.pop_decision();
                        Some(format!(
                            "{name} paga {{1}} per Studio Ristico. Nessuna carta viene pescata."
                        ))
                    } else {
                        // Opponent declined to pay {1}. Now prompt Rhystic Study controller to draw or not!
                        let opp_name = name.to_string();
                        self.pop_decision();
                        self.enqueue_decision(PendingDecision {
                            id: Id::new_v4(),
                            player: study_ctrl,
                            title: "Studio Ristico (Rhystic Study)".into(),
                            description: format!(
                                "{opp_name} ha scelto di non pagare {{1}}. Vuoi pescare una carta?"
                            ),
                            kind: DecisionKind::OptionalAbility,
                            options: vec![
                                DecisionOption {
                                    id: "draw".into(),
                                    label: "Sì, pesca una carta".into(),
                                    description: Some("Pesca 1 carta dal tuo grimorio".into()),
                                },
                                DecisionOption {
                                    id: "decline".into(),
                                    label: "No, non pescare".into(),
                                    description: None,
                                },
                            ],
                            source_card: decision.source_card,
                            source_name: "Studio Ristico".into(),
                            stack_item_id: None,
                            context: format!("rhystic_draw:{}", study_ctrl),
                        });
                        Some(format!(
                            "{name} sceglie di non pagare {{1}} per Studio Ristico."
                        ))
                    }
                } else if decision.context.starts_with("rhystic_draw:") {
                    if choice == "draw" {
                        self.draw(index, 1, Zone::Hand);
                        self.pop_decision();
                        Some(format!("{name} pesca una carta grazie a Studio Ristico."))
                    } else {
                        self.pop_decision();
                        Some(format!("{name} sceglie di non pescare con Studio Ristico."))
                    }
                } else if decision.context == "legend_rule" {
                    let chosen_card_id =
                        Id::parse_str(&choice).map_err(|_| "Carta scelta non valida.")?;
                    let duplicate_ids: Vec<Id> = decision
                        .options
                        .iter()
                        .filter_map(|opt| Id::parse_str(&opt.id).ok())
                        .filter(|&cid| cid != chosen_card_id)
                        .collect();
                    for unchosen in duplicate_ids {
                        self.log(format!("👑 CR 704.5j: Regola delle Leggende — copia non scelta di '{}' messa nel cimitero.", decision.source_name));
                        self.relocate(unchosen, To::Graveyard);
                    }
                    self.pop_decision();
                    self.check_state_based_actions();
                    Some(format!(
                        "{name} sceglie quale copia leggendaria mantenere sul campo (CR 704.5j)."
                    ))
                } else if decision.context == "concurrent_replacement" {
                    self.pop_decision();
                    Some(format!(
                        "{name} sceglie l'ordine degli effetti sostitutivi (CR 616): {choice}."
                    ))
                } else if decision.context.starts_with("target:") {
                    if let Some(stack_id) = decision.stack_item_id {
                        if let Some(item) = self.stack.iter_mut().find(|s| s.id == stack_id) {
                            item.target = choice.clone();
                        }
                    }
                    self.pop_decision();
                    Some(format!("{name} sceglie il bersaglio: {choice}."))
                } else {
                    self.pop_decision();
                    Some(format!("{name} conferma la decisione."))
                }
            }
            Action::PassTurn => {
                self.players[index].public.auto_pass = true;
                self.pass_turn_actor = Some(actor);
                if self.priority == Some(actor) {
                    let _ = self.pass_one(actor);
                }
                self.process_auto_pass();
                Some(format!("{name} cede priorità fino alla fine del turno."))
            }
            Action::Correction => Some(format!("{name} chiede una correzione concordata.")),
            _ => return Err("Azione non disponibile.".into()),
        })
    }

    pub fn view(&self, me: Id) -> Result<View> {
        let seat = &self.players[self.seat(me)?];
        let mut public_zones = Vec::new();
        let mut battlefield = Vec::new();
        let mut hand = Vec::new();
        if self.stage != Stage::Lobby {
            for card in self.cards.values() {
                match card.zone {
                    Zone::Library => {}
                    Zone::Hand if card.owner == me => hand.push(card.clone()),
                    Zone::Hand => {}
                    Zone::Battlefield => battlefield.push(card.clone()),
                    _ => public_zones.push(card.clone()),
                }
            }
        }
        battlefield.sort_unstable_by_key(|card| card.order);
        hand.sort_unstable_by_key(|card| card.order);
        public_zones.sort_unstable_by_key(|card| card.order);
        let players = self
            .players
            .iter()
            .map(|seat| {
                let mut public = seat.public.clone();
                if self.stage != Stage::Lobby && !public.conceded {
                    public.library_count = seat.library.len();
                    public.hand_count = self
                        .cards
                        .values()
                        .filter(|c| c.owner == public.id && c.zone == Zone::Hand)
                        .count();
                }
                public
            })
            .collect();
        Ok(View {
            revision: self.revision,
            host: self.host,
            me,
            stage: self.stage,
            turn: self.turn,
            active: self.active,
            phase: self.phase,
            priority: self.priority,
            passes: self.passes,
            resolving: self.resolving,
            players,
            battlefield,
            public_zones,
            hand,
            private_library: seat
                .viewed
                .iter()
                .filter_map(|id| self.cards.get(id).cloned())
                .collect(),
            bottom_due: self.bottom_due(seat),
            stack: self.stack.clone(),
            damage: self.damage.clone(),
            revealed: self.revealed.clone(),
            events: self.events.clone(),
            hold_priority: seat.hold_priority,
            stops: seat.stops,
            max_players: self.max_players,
            pending_decision: self.pending_decision.clone(),
        })
    }
}
