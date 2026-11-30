use serde::{Deserialize, Serialize};
use uuid::Uuid;

use super::types::TargetFilter;

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum ReplacementKind {
    EntersBattlefieldTapped {
        filter: TargetFilter,
    },
    EntersBattlefieldWithCounters {
        counter_name: String,
        count: i16,
        filter: TargetFilter,
    },
    PreventDamage {
        amount: i16,
        source_id: Option<Uuid>,
        target_id: Option<Uuid>,
    },
    ModifyDamageDealt {
        bonus: i16,
        source_is_red: bool,
        filter: TargetFilter,
    },
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct ReplacementEffect {
    pub id: Uuid,
    pub source_id: Option<Uuid>,
    pub controller: Uuid,
    pub kind: ReplacementKind,
}

#[derive(Clone, Debug, Default)]
pub struct EntersBattlefieldModifiers {
    pub tapped: bool,
    pub starting_counters: Vec<(String, i16)>,
}

/// Evaluates replacement effects modifying a permanent entering the battlefield (CR 614.1c / CR 614.12)
pub fn evaluate_etb_replacements(
    card_id: Uuid,
    card_controller: Uuid,
    is_creature: bool,
    is_planeswalker: bool,
    is_token: bool,
    replacements: &[ReplacementEffect],
) -> EntersBattlefieldModifiers {
    evaluate_etb_replacements_with_land(
        card_id,
        card_controller,
        is_creature,
        is_planeswalker,
        is_token,
        false,
        false,
        replacements,
    )
}

/// Extended ETB replacement evaluation supporting land filters
pub fn evaluate_etb_replacements_with_land(
    card_id: Uuid,
    card_controller: Uuid,
    is_creature: bool,
    is_planeswalker: bool,
    is_token: bool,
    is_land: bool,
    is_basic_land: bool,
    replacements: &[ReplacementEffect],
) -> EntersBattlefieldModifiers {
    let mut modifiers = EntersBattlefieldModifiers::default();

    for r in replacements {
        match &r.kind {
            ReplacementKind::EntersBattlefieldTapped { filter } => {
                if matches_target(
                    filter,
                    card_id,
                    card_controller,
                    r.controller,
                    r.source_id,
                    is_creature,
                    is_planeswalker,
                    is_token,
                    is_land,
                    is_basic_land,
                ) {
                    modifiers.tapped = true;
                }
            }
            ReplacementKind::EntersBattlefieldWithCounters {
                counter_name,
                count,
                filter,
            } => {
                if matches_target(
                    filter,
                    card_id,
                    card_controller,
                    r.controller,
                    r.source_id,
                    is_creature,
                    is_planeswalker,
                    is_token,
                    is_land,
                    is_basic_land,
                ) {
                    modifiers
                        .starting_counters
                        .push((counter_name.clone(), *count));
                }
            }
            _ => {}
        }
    }

    modifiers
}

fn matches_target(
    filter: &TargetFilter,
    target_id: Uuid,
    target_controller: Uuid,
    effect_controller: Uuid,
    source_id: Option<Uuid>,
    is_creature: bool,
    is_planeswalker: bool,
    is_token: bool,
    is_land: bool,
    is_basic_land: bool,
) -> bool {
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
        TargetFilter::BasicLands => is_land && is_basic_land,
        TargetFilter::SingleCard(cid) => *cid == target_id,
    }
}

#[derive(Clone, Debug)]
pub struct DamageEvaluationParams {
    pub raw_amount: i16,
    pub source_id: Option<Uuid>,
    pub source_controller: Uuid,
    pub source_is_red: bool,
    pub target_is_player: bool,
    pub target_id: Uuid,
    pub target_controller: Uuid,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum AppliedReplacementOrder {
    Default,
    PreventionFirst,
    BonusFirst,
}

/// Evaluates damage replacement and prevention effects (CR 614.16, CR 616.1)
pub fn evaluate_damage_replacements(
    params: &DamageEvaluationParams,
    replacements: &[ReplacementEffect],
    order: AppliedReplacementOrder,
) -> i16 {
    let mut current_damage = params.raw_amount;
    if current_damage <= 0 {
        return 0;
    }

    let mut bonus_effects = Vec::new();
    let mut prevention_effects = Vec::new();

    for r in replacements {
        match &r.kind {
            ReplacementKind::ModifyDamageDealt {
                bonus,
                source_is_red,
                filter,
            } => {
                if r.controller == params.source_controller {
                    if *source_is_red && !params.source_is_red {
                        continue;
                    }
                    let matches = match filter {
                        TargetFilter::OpponentOrOpponentsPermanent
                        | TargetFilter::OpponentsCreatures => {
                            params.target_controller != r.controller
                        }
                        TargetFilter::SingleCard(cid) => Some(*cid) == Some(params.target_id),
                        _ => false,
                    };
                    if matches {
                        bonus_effects.push(*bonus);
                    }
                }
            }
            ReplacementKind::PreventDamage {
                amount,
                source_id,
                target_id,
            } => {
                if let Some(tid) = target_id {
                    if *tid != params.target_id {
                        continue;
                    }
                }
                if let Some(sid) = source_id {
                    if Some(*sid) != params.source_id {
                        continue;
                    }
                }
                prevention_effects.push(*amount);
            }
            _ => {}
        }
    }

    if bonus_effects.is_empty() && prevention_effects.is_empty() {
        return current_damage;
    }

    // Under CR 616.1, the affected player chooses the order of concurrent replacement/prevention effects.
    match order {
        AppliedReplacementOrder::PreventionFirst | AppliedReplacementOrder::Default => {
            for prev in prevention_effects {
                current_damage = (current_damage - prev).max(0);
            }
            // CR 614.16: If damage is 0, no damage is dealt, so bonus replacement doesn't apply!
            if current_damage > 0 {
                for bonus in bonus_effects {
                    current_damage += bonus;
                }
            }
        }
        AppliedReplacementOrder::BonusFirst => {
            for bonus in bonus_effects {
                current_damage += bonus;
            }
            for prev in prevention_effects {
                current_damage = (current_damage - prev).max(0);
            }
        }
    }

    current_damage
}
