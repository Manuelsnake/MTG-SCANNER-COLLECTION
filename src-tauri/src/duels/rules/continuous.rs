use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};
use uuid::Uuid;

use super::types::{CardKind, EffectDuration, KeywordAbility, Layer, ManaColor, TargetFilter};

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum ContinuousModifier {
    ModifyPowerToughness {
        power: i16,
        toughness: i16,
        filter: TargetFilter,
    },
    SetPowerToughness {
        power: i16,
        toughness: i16,
        filter: TargetFilter,
    },
    GrantKeyword {
        keyword: KeywordAbility,
        filter: TargetFilter,
    },
    RemoveKeyword {
        keyword: KeywordAbility,
        filter: TargetFilter,
    },
    RemoveAllAbilities {
        filter: TargetFilter,
    },
    ChangeControl {
        new_controller: Uuid,
        filter: TargetFilter,
    },
    ChangeType {
        kinds: Vec<CardKind>,
        filter: TargetFilter,
    },
    ChangeColor {
        colors: Vec<ManaColor>,
        filter: TargetFilter,
    },
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct ContinuousEffect {
    pub id: Uuid,
    pub source_id: Option<Uuid>,
    pub controller: Uuid,
    pub layer: Layer,
    pub duration: EffectDuration,
    pub timestamp: u64,
    pub modifier: ContinuousModifier,
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct EvaluatedCardCharacteristics {
    pub controller: Uuid,
    pub kinds: Vec<CardKind>,
    pub power: i16,
    pub toughness: i16,
    pub keywords: BTreeSet<KeywordAbility>,
    pub abilities_removed: bool,
}

impl EvaluatedCardCharacteristics {
    pub fn has_keyword(&self, kw: KeywordAbility) -> bool {
        if self.abilities_removed {
            false
        } else {
            self.keywords.contains(&kw)
        }
    }
}

pub struct CardLayerSnapshot<'a> {
    pub id: Uuid,
    pub owner: Uuid,
    pub controller: Uuid,
    pub name: &'a str,
    pub type_line: Option<&'a str>,
    pub oracle: Option<&'a str>,
    pub base_power: i16,
    pub base_toughness: i16,
    pub is_creature: bool,
    pub is_planeswalker: bool,
    pub is_token: bool,
    pub counters: &'a BTreeMap<String, i16>,
}

fn matches_filter(
    filter: &TargetFilter,
    target_id: Uuid,
    target_controller: Uuid,
    effect_controller: Uuid,
    source_id: Option<Uuid>,
    is_creature: bool,
    is_planeswalker: bool,
    is_token: bool,
    type_line: Option<&str>,
) -> bool {
    let tl_lower = type_line.unwrap_or("").to_lowercase();
    let is_land = tl_lower.contains("land") || tl_lower.contains("terra");
    let is_basic = tl_lower.contains("basic") || tl_lower.contains("base");

    match filter {
        TargetFilter::AllCreatures => is_creature,
        TargetFilter::CreaturesYouControl => is_creature && target_controller == effect_controller,
        TargetFilter::OtherCreaturesYouControl => {
            is_creature && target_controller == effect_controller && Some(target_id) != source_id
        }
        TargetFilter::NonTokenCreaturesYouControl => {
            is_creature && target_controller == effect_controller && !is_token
        }
        TargetFilter::OpponentsCreatures => is_creature && target_controller != effect_controller,
        TargetFilter::OpponentOrOpponentsPermanent => target_controller != effect_controller,
        TargetFilter::AllPermanents => true,
        TargetFilter::PermanentsYouControl => target_controller == effect_controller,
        TargetFilter::PlaneswalkersYouControl => {
            is_planeswalker && target_controller == effect_controller
        }
        TargetFilter::OtherPlaneswalkersYouControl => {
            is_planeswalker
                && target_controller == effect_controller
                && Some(target_id) != source_id
        }
        TargetFilter::LandsYouControl => is_land && target_controller == effect_controller,
        TargetFilter::BasicLands => is_land && is_basic,
        TargetFilter::SingleCard(cid) => *cid == target_id,
    }
}

/// Evaluates all continuous effects across all layers according to CR 613
pub fn evaluate_continuous_effects(
    cards: &[CardLayerSnapshot],
    effects: &[ContinuousEffect],
) -> BTreeMap<Uuid, EvaluatedCardCharacteristics> {
    let mut state: BTreeMap<Uuid, EvaluatedCardCharacteristics> = BTreeMap::new();

    // 1. Initialize base characteristics
    for c in cards {
        let mut keywords = BTreeSet::new();
        let oracle_lower = c.oracle.unwrap_or("").to_lowercase();
        if oracle_lower.contains("flying") || oracle_lower.contains("volare") {
            keywords.insert(KeywordAbility::Flying);
        }
        if oracle_lower.contains("reach") || oracle_lower.contains("raggiungere") {
            keywords.insert(KeywordAbility::Reach);
        }
        if oracle_lower.contains("first strike") || oracle_lower.contains("attacco improvviso") {
            keywords.insert(KeywordAbility::FirstStrike);
        }
        if oracle_lower.contains("double strike") || oracle_lower.contains("doppio attacco") {
            keywords.insert(KeywordAbility::DoubleStrike);
        }
        if oracle_lower.contains("deathtouch") || oracle_lower.contains("tocco letale") {
            keywords.insert(KeywordAbility::Deathtouch);
        }
        if oracle_lower.contains("lifelink") || oracle_lower.contains("legame vitale") {
            keywords.insert(KeywordAbility::Lifelink);
        }
        if oracle_lower.contains("trample") || oracle_lower.contains("travolgere") {
            keywords.insert(KeywordAbility::Trample);
        }
        if oracle_lower.contains("vigilance") || oracle_lower.contains("cautela") {
            keywords.insert(KeywordAbility::Vigilance);
        }
        if oracle_lower.contains("haste") || oracle_lower.contains("rapidità") {
            keywords.insert(KeywordAbility::Haste);
        }
        if oracle_lower.contains("hexproof") || oracle_lower.contains("anti-malocchio") {
            keywords.insert(KeywordAbility::Hexproof);
        }
        if oracle_lower.contains("indestructible") || oracle_lower.contains("indistruttibile") {
            keywords.insert(KeywordAbility::Indestructible);
        }
        if oracle_lower.contains("menace") || oracle_lower.contains("minacciare") {
            keywords.insert(KeywordAbility::Menace);
        }
        if oracle_lower.contains("defender") || oracle_lower.contains("difensore") {
            keywords.insert(KeywordAbility::Defender);
        }

        // Also incorporate keywords from keyword counters (CR 122.1b)
        for (name, count) in c.counters {
            if *count > 0 {
                match name.as_str() {
                    "flying" => {
                        keywords.insert(KeywordAbility::Flying);
                    }
                    "reach" => {
                        keywords.insert(KeywordAbility::Reach);
                    }
                    "first_strike" => {
                        keywords.insert(KeywordAbility::FirstStrike);
                    }
                    "double_strike" => {
                        keywords.insert(KeywordAbility::DoubleStrike);
                    }
                    "deathtouch" => {
                        keywords.insert(KeywordAbility::Deathtouch);
                    }
                    "lifelink" => {
                        keywords.insert(KeywordAbility::Lifelink);
                    }
                    "trample" => {
                        keywords.insert(KeywordAbility::Trample);
                    }
                    "vigilance" => {
                        keywords.insert(KeywordAbility::Vigilance);
                    }
                    "haste" => {
                        keywords.insert(KeywordAbility::Haste);
                    }
                    "hexproof" => {
                        keywords.insert(KeywordAbility::Hexproof);
                    }
                    "indestructible" => {
                        keywords.insert(KeywordAbility::Indestructible);
                    }
                    "menace" => {
                        keywords.insert(KeywordAbility::Menace);
                    }
                    _ => {}
                }
            }
        }

        let mut kinds = Vec::new();
        if c.is_creature {
            kinds.push(CardKind::Creature);
        }
        if c.is_planeswalker {
            kinds.push(CardKind::Planeswalker);
        }

        state.insert(
            c.id,
            EvaluatedCardCharacteristics {
                controller: c.controller,
                kinds,
                power: c.base_power,
                toughness: c.base_toughness,
                keywords,
                abilities_removed: false,
            },
        );
    }

    // Sort continuous effects by layer then timestamp (CR 613.7)
    let mut sorted_effects = effects.to_vec();
    sorted_effects.sort_by_key(|e| (e.layer, e.timestamp));

    // Apply layers sequentially
    for eff in &sorted_effects {
        match &eff.modifier {
            ContinuousModifier::ChangeControl {
                new_controller,
                filter,
            } => {
                for c in cards {
                    if matches_filter(
                        filter,
                        c.id,
                        state
                            .get(&c.id)
                            .map(|s| s.controller)
                            .unwrap_or(c.controller),
                        eff.controller,
                        eff.source_id,
                        c.is_creature,
                        c.is_planeswalker,
                        c.is_token,
                        c.type_line,
                    ) {
                        if let Some(s) = state.get_mut(&c.id) {
                            s.controller = *new_controller;
                        }
                    }
                }
            }
            ContinuousModifier::ChangeType { kinds, filter } => {
                for c in cards {
                    if matches_filter(
                        filter,
                        c.id,
                        state
                            .get(&c.id)
                            .map(|s| s.controller)
                            .unwrap_or(c.controller),
                        eff.controller,
                        eff.source_id,
                        c.is_creature,
                        c.is_planeswalker,
                        c.is_token,
                        c.type_line,
                    ) {
                        if let Some(s) = state.get_mut(&c.id) {
                            s.kinds = kinds.clone();
                        }
                    }
                }
            }
            ContinuousModifier::GrantKeyword { keyword, filter } => {
                for c in cards {
                    if matches_filter(
                        filter,
                        c.id,
                        state
                            .get(&c.id)
                            .map(|s| s.controller)
                            .unwrap_or(c.controller),
                        eff.controller,
                        eff.source_id,
                        c.is_creature,
                        c.is_planeswalker,
                        c.is_token,
                        c.type_line,
                    ) {
                        if let Some(s) = state.get_mut(&c.id) {
                            if !s.abilities_removed {
                                s.keywords.insert(*keyword);
                            }
                        }
                    }
                }
            }
            ContinuousModifier::RemoveKeyword { keyword, filter } => {
                for c in cards {
                    if matches_filter(
                        filter,
                        c.id,
                        state
                            .get(&c.id)
                            .map(|s| s.controller)
                            .unwrap_or(c.controller),
                        eff.controller,
                        eff.source_id,
                        c.is_creature,
                        c.is_planeswalker,
                        c.is_token,
                        c.type_line,
                    ) {
                        if let Some(s) = state.get_mut(&c.id) {
                            s.keywords.remove(keyword);
                        }
                    }
                }
            }
            ContinuousModifier::RemoveAllAbilities { filter } => {
                for c in cards {
                    if matches_filter(
                        filter,
                        c.id,
                        state
                            .get(&c.id)
                            .map(|s| s.controller)
                            .unwrap_or(c.controller),
                        eff.controller,
                        eff.source_id,
                        c.is_creature,
                        c.is_planeswalker,
                        c.is_token,
                        c.type_line,
                    ) {
                        if let Some(s) = state.get_mut(&c.id) {
                            s.abilities_removed = true;
                            s.keywords.clear();
                        }
                    }
                }
            }
            ContinuousModifier::SetPowerToughness {
                power,
                toughness,
                filter,
            } => {
                for c in cards {
                    if matches_filter(
                        filter,
                        c.id,
                        state
                            .get(&c.id)
                            .map(|s| s.controller)
                            .unwrap_or(c.controller),
                        eff.controller,
                        eff.source_id,
                        c.is_creature,
                        c.is_planeswalker,
                        c.is_token,
                        c.type_line,
                    ) {
                        if let Some(s) = state.get_mut(&c.id) {
                            s.power = *power;
                            s.toughness = *toughness;
                        }
                    }
                }
            }
            ContinuousModifier::ModifyPowerToughness {
                power,
                toughness,
                filter,
            } => {
                for c in cards {
                    if matches_filter(
                        filter,
                        c.id,
                        state
                            .get(&c.id)
                            .map(|s| s.controller)
                            .unwrap_or(c.controller),
                        eff.controller,
                        eff.source_id,
                        c.is_creature,
                        c.is_planeswalker,
                        c.is_token,
                        c.type_line,
                    ) {
                        if let Some(s) = state.get_mut(&c.id) {
                            s.power += power;
                            s.toughness += toughness;
                        }
                    }
                }
            }
            _ => {}
        }
    }

    // Layer 7d: Apply counters (+1/+1, +1/+0, -1/-1)
    for c in cards {
        if let Some(s) = state.get_mut(&c.id) {
            let plus = c.counters.get("+1/+1").copied().unwrap_or(0)
                + c.counters.get("+1/+0").copied().unwrap_or(0);
            let minus = c.counters.get("-1/-1").copied().unwrap_or(0);
            s.power = (s.power + plus - minus).max(0);
            s.toughness = s.toughness + c.counters.get("+1/+1").copied().unwrap_or(0) - minus;
        }
    }

    state
}
