use serde::{Deserialize, Serialize};
use uuid::Uuid;

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum DecisionKind {
    OptionalPayment,
    OptionalAbility,
    TargetSelection,
    Choice,
    LegendRuleChoice,
    ModeSelection,
    OrderTriggers,
    ConcurrentReplacementsChoice,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct DecisionOption {
    pub id: String,
    pub label: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct PendingDecision {
    pub id: Uuid,
    pub player: Uuid,
    pub title: String,
    pub description: String,
    pub kind: DecisionKind,
    pub options: Vec<DecisionOption>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub source_card: Option<Uuid>,
    pub source_name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub stack_item_id: Option<Uuid>,
    pub context: String,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ManaColor {
    White,
    Blue,
    Black,
    Red,
    Green,
    Colorless,
}

#[derive(Clone, Copy, Default, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct ManaPool {
    pub white: u16,
    pub blue: u16,
    pub black: u16,
    pub red: u16,
    pub green: u16,
    pub colorless: u16,
}

impl ManaPool {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn total(&self) -> u16 {
        self.white + self.blue + self.black + self.red + self.green + self.colorless
    }

    pub fn is_empty(&self) -> bool {
        self.total() == 0
    }

    pub fn add_color(&mut self, color: ManaColor, amount: u16) {
        match color {
            ManaColor::White => self.white = self.white.saturating_add(amount),
            ManaColor::Blue => self.blue = self.blue.saturating_add(amount),
            ManaColor::Black => self.black = self.black.saturating_add(amount),
            ManaColor::Red => self.red = self.red.saturating_add(amount),
            ManaColor::Green => self.green = self.green.saturating_add(amount),
            ManaColor::Colorless => self.colorless = self.colorless.saturating_add(amount),
        }
    }

    pub fn add(&mut self, other: ManaPool) {
        self.white = self.white.saturating_add(other.white);
        self.blue = self.blue.saturating_add(other.blue);
        self.black = self.black.saturating_add(other.black);
        self.red = self.red.saturating_add(other.red);
        self.green = self.green.saturating_add(other.green);
        self.colorless = self.colorless.saturating_add(other.colorless);
    }

    pub fn clear(&mut self) {
        *self = Self::default();
    }

    pub fn can_pay(&self, cost: &ManaCost) -> bool {
        if self.white < cost.white
            || self.blue < cost.blue
            || self.black < cost.black
            || self.red < cost.red
            || self.green < cost.green
            || self.colorless < cost.colorless
        {
            return false;
        }

        let remaining_colored = (self.white - cost.white)
            + (self.blue - cost.blue)
            + (self.black - cost.black)
            + (self.red - cost.red)
            + (self.green - cost.green)
            + (self.colorless - cost.colorless);

        remaining_colored >= cost.generic
    }

    pub fn pay(&mut self, cost: &ManaCost) -> bool {
        if !self.can_pay(cost) {
            return false;
        }

        self.white -= cost.white;
        self.blue -= cost.blue;
        self.black -= cost.black;
        self.red -= cost.red;
        self.green -= cost.green;
        self.colorless -= cost.colorless;

        let mut remaining_generic = cost.generic;

        // Pay generic first using colorless, then colored mana
        let pay_c = self.colorless.min(remaining_generic);
        self.colorless -= pay_c;
        remaining_generic -= pay_c;

        for pool in [
            &mut self.white,
            &mut self.blue,
            &mut self.black,
            &mut self.red,
            &mut self.green,
        ] {
            if remaining_generic == 0 {
                break;
            }
            let pay = (*pool).min(remaining_generic);
            *pool -= pay;
            remaining_generic -= pay;
        }

        true
    }
}

#[derive(Clone, Default, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct ManaCost {
    pub generic: u16,
    pub white: u16,
    pub blue: u16,
    pub black: u16,
    pub red: u16,
    pub green: u16,
    pub colorless: u16,
    #[serde(default)]
    pub x: u16,
    #[serde(default)]
    pub snow: u16,
    #[serde(default)]
    pub hybrid: Vec<String>,
    #[serde(default)]
    pub phyrexian: Vec<String>,
}

impl ManaCost {
    pub fn cmc(&self) -> u16 {
        let hybrid_cmc: u16 = self
            .hybrid
            .iter()
            .map(|h| {
                if let Some((left, right)) = h.split_once('/') {
                    let left_val = left.parse::<u16>().unwrap_or(1);
                    let right_val = right.parse::<u16>().unwrap_or(1);
                    left_val.max(right_val)
                } else {
                    1
                }
            })
            .sum();
        let phyrexian_cmc: u16 = self.phyrexian.len() as u16;

        self.generic
            + self.white
            + self.blue
            + self.black
            + self.red
            + self.green
            + self.colorless
            + self.snow
            + hybrid_cmc
            + phyrexian_cmc
    }

    pub fn is_free(&self) -> bool {
        self.cmc() == 0 && self.x == 0
    }

    pub fn parse(raw: &str) -> Self {
        let mut cost = Self::default();
        let cleaned = raw.trim();
        if cleaned.is_empty() {
            return cost;
        }

        let mut pips = Vec::new();
        let mut in_brace = false;
        let mut current_pip = String::new();

        for ch in cleaned.chars() {
            if ch == '{' {
                in_brace = true;
                current_pip.clear();
            } else if ch == '}' {
                in_brace = false;
                pips.push(current_pip.clone());
                current_pip.clear();
            } else if in_brace {
                current_pip.push(ch);
            }
        }

        // Handle shorthand notation without braces (e.g., "2UU", "1B", "RG")
        if pips.is_empty() && !cleaned.contains('{') {
            let mut num_buf = String::new();
            for ch in cleaned.chars() {
                if ch.is_ascii_digit() {
                    num_buf.push(ch);
                } else {
                    if !num_buf.is_empty() {
                        if let Ok(n) = num_buf.parse::<u16>() {
                            cost.generic += n;
                        }
                        num_buf.clear();
                    }
                    match ch.to_ascii_uppercase() {
                        'W' => cost.white += 1,
                        'U' => cost.blue += 1,
                        'B' => cost.black += 1,
                        'R' => cost.red += 1,
                        'G' => cost.green += 1,
                        'C' => cost.colorless += 1,
                        'X' => cost.x += 1,
                        'S' => cost.snow += 1,
                        _ => {}
                    }
                }
            }
            if !num_buf.is_empty() {
                if let Ok(n) = num_buf.parse::<u16>() {
                    cost.generic += n;
                }
            }
            return cost;
        }

        for pip in pips {
            let upper = pip.to_uppercase();
            let upper_str = upper.as_str();

            if upper_str == "X" {
                cost.x += 1;
            } else if upper_str == "S" {
                cost.snow += 1;
            } else if upper_str.contains("/P") || upper_str.contains("P/") {
                cost.phyrexian.push(upper);
            } else if upper_str.contains('/') {
                cost.hybrid.push(upper);
            } else {
                match upper_str {
                    "W" => cost.white += 1,
                    "U" => cost.blue += 1,
                    "B" => cost.black += 1,
                    "R" => cost.red += 1,
                    "G" => cost.green += 1,
                    "C" => cost.colorless += 1,
                    digits if digits.chars().all(|c| c.is_ascii_digit()) => {
                        if let Ok(num) = digits.parse::<u16>() {
                            cost.generic += num;
                        }
                    }
                    _ => {}
                }
            }
        }

        cost
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct LoyaltyAbility {
    pub cost: i16,
    pub text: String,
    pub effects: Vec<super::effects::Effect>,
    #[serde(default)]
    pub requires_target: bool,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct LoyaltyAbilityInfo {
    pub cost: i16,
    pub text: String,
    #[serde(default)]
    pub requires_target: bool,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum CardKind {
    Land,
    Creature,
    Instant,
    Sorcery,
    Artifact,
    Enchantment,
    Planeswalker,
    Battle,
    Token,
}

impl CardKind {
    pub fn is_permanent(&self) -> bool {
        matches!(
            self,
            Self::Land
                | Self::Creature
                | Self::Artifact
                | Self::Enchantment
                | Self::Planeswalker
                | Self::Battle
                | Self::Token
        )
    }

    pub fn from_type_line(type_line: &str) -> Vec<Self> {
        let mut kinds = Vec::new();
        let lower = type_line.to_lowercase();
        if lower.contains("land") || lower.contains("terra") {
            kinds.push(Self::Land);
        }
        if lower.contains("creature") || lower.contains("creatura") {
            kinds.push(Self::Creature);
        }
        if lower.contains("instant") || lower.contains("istantaneo") {
            kinds.push(Self::Instant);
        }
        if lower.contains("sorcery") || lower.contains("stregoneria") {
            kinds.push(Self::Sorcery);
        }
        if lower.contains("artifact") || lower.contains("artefatto") {
            kinds.push(Self::Artifact);
        }
        if lower.contains("enchantment") || lower.contains("incantesimo") {
            kinds.push(Self::Enchantment);
        }
        if lower.contains("planeswalker") {
            kinds.push(Self::Planeswalker);
        }
        if lower.contains("token") || lower.contains("pedina") {
            kinds.push(Self::Token);
        }
        kinds
    }
}

/// Keyword abilities recognized by CR 702
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum KeywordAbility {
    Flying,
    Reach,
    FirstStrike,
    DoubleStrike,
    Deathtouch,
    Lifelink,
    Trample,
    Vigilance,
    Haste,
    Hexproof,
    Indestructible,
    Menace,
    Defender,
}

/// Filter for targeting or applying continuous/replacement effects
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum TargetFilter {
    AllCreatures,
    CreaturesYouControl,
    OtherCreaturesYouControl,
    NonTokenCreaturesYouControl,
    OpponentsCreatures,
    OpponentOrOpponentsPermanent,
    AllPermanents,
    PermanentsYouControl,
    PlaneswalkersYouControl,
    OtherPlaneswalkersYouControl,
    LandsYouControl,
    BasicLands,
    SingleCard(Uuid),
}

/// Continuous Effect Layers defined by CR 613
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Layer {
    Layer1Copy = 1,
    Layer2Control = 2,
    Layer3Text = 3,
    Layer4Type = 4,
    Layer5Color = 5,
    Layer6Abilities = 6,
    Layer7aCDA = 71,
    Layer7bSetPT = 72,
    Layer7cModifyPT = 73,
    Layer7dCounters = 74,
    Layer7eSwitchPT = 75,
}

/// Duration of a continuous effect
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum EffectDuration {
    UntilEndOfTurn,
    UntilEndOfCombat,
    WhileSourceOnBattlefield,
    Permanent,
}

/// Damage record for combat and non-combat damage resolution
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct DamageRecord {
    pub source: Uuid,
    pub source_name: String,
    pub target_is_player: bool,
    pub target_id: Uuid,
    pub amount: i16,
    pub is_combat: bool,
    pub is_commander: bool,
    pub has_lifelink: bool,
    pub has_deathtouch: bool,
}
