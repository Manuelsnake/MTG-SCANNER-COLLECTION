use super::effects::Effect;
use serde::{Deserialize, Serialize};
use uuid::Uuid;

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum TriggerCondition {
    WhenEntersBattlefield,
    WheneverAnotherCreatureEnters,
    WheneverCreatureDies,
    WheneverOpponentCastsSpell,
    WheneverLifeGained,
    WheneverYouActivateLoyalty,
    AtBeginningOfUpkeep,
    AtBeginningOfDrawStep,
    AtBeginningOfCombat,
    AtBeginningOfEndStep,
    WheneverAttacks,
    WheneverDealsCombatDamage,
    WheneverYouDrawCard,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum InterveningIfClause {
    #[default]
    None,
    ControlsFourOrMoreLands,
    SourceIsOnBattlefield,
    TargetStillValid,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct TriggeredAbility {
    pub id: Uuid,
    pub source_card_id: Uuid,
    pub source_name: String,
    pub controller: Uuid,
    pub condition: TriggerCondition,
    pub description: String,
    pub effects: Vec<Effect>,
    pub is_optional: bool,
    pub requires_payment: Option<String>,
    #[serde(default)]
    pub intervening_if: InterveningIfClause,
    #[serde(default)]
    pub target: Option<String>,
}

impl TriggeredAbility {
    pub fn new(
        source_card_id: Uuid,
        source_name: String,
        controller: Uuid,
        condition: TriggerCondition,
        description: String,
        effects: Vec<Effect>,
    ) -> Self {
        Self {
            id: Uuid::new_v4(),
            source_card_id,
            source_name,
            controller,
            condition,
            description,
            effects,
            is_optional: false,
            requires_payment: None,
            intervening_if: InterveningIfClause::None,
            target: None,
        }
    }

    pub fn with_intervening_if(mut self, clause: InterveningIfClause) -> Self {
        self.intervening_if = clause;
        self
    }
}

/// Sorts triggers in APNAP (Active Player, Non-Active Player) order according to CR 101.4 & CR 603.3b.
/// The active player's triggers come first in the returned vector.
/// When pushed sequentially onto a LIFO stack, the non-active player's triggers end up on top
/// and resolve first, perfectly adhering to the rules.
pub fn sort_triggers_apnap(
    triggers: Vec<TriggeredAbility>,
    active_player: Uuid,
    turn_order: &[Uuid],
) -> Vec<TriggeredAbility> {
    if turn_order.is_empty() {
        return triggers;
    }

    // Determine circular order starting from active_player
    let active_idx = turn_order
        .iter()
        .position(|&id| id == active_player)
        .unwrap_or(0);
    let mut ordered_players = Vec::with_capacity(turn_order.len());
    for i in 0..turn_order.len() {
        let idx = (active_idx + i) % turn_order.len();
        ordered_players.push(turn_order[idx]);
    }

    let mut result = Vec::with_capacity(triggers.len());
    for player_id in ordered_players {
        for trig in &triggers {
            if trig.controller == player_id {
                result.push(trig.clone());
            }
        }
    }

    // Any remaining triggers for unseated players
    for trig in triggers {
        if !result.iter().any(|r| r.id == trig.id) {
            result.push(trig);
        }
    }

    result
}

/// Delayed triggered ability per CR 603.7
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct DelayedTrigger {
    pub id: Uuid,
    pub source_card_id: Uuid,
    pub source_name: String,
    pub controller: Uuid,
    pub target_phase: String,
    pub description: String,
    pub effects: Vec<Effect>,
}

impl DelayedTrigger {
    pub fn new(
        source_card_id: Uuid,
        source_name: String,
        controller: Uuid,
        target_phase: &str,
        description: String,
        effects: Vec<Effect>,
    ) -> Self {
        Self {
            id: Uuid::new_v4(),
            source_card_id,
            source_name,
            controller,
            target_phase: target_phase.to_string(),
            description,
            effects,
        }
    }
}
