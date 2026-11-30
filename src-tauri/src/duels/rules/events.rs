use serde::{Deserialize, Serialize};
use uuid::Uuid;

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum GameEvent {
    SpellCast {
        card_id: Uuid,
        spell_name: String,
        controller: Uuid,
        target: String,
    },
    SpellResolved {
        card_id: Option<Uuid>,
        spell_name: String,
        controller: Uuid,
    },
    PermanentEntered {
        card_id: Uuid,
        controller: Uuid,
        name: String,
        is_creature: bool,
        is_land: bool,
    },
    PermanentLeft {
        card_id: Uuid,
        controller: Uuid,
        name: String,
        was_creature: bool,
    },
    CreatureDied {
        card_id: Uuid,
        controller: Uuid,
        name: String,
    },
    CardDrawn {
        player: Uuid,
        count: usize,
    },
    DamageDealt {
        source: Option<Uuid>,
        target_player: Option<Uuid>,
        target_card: Option<Uuid>,
        amount: i16,
    },
    LifeGained {
        player: Uuid,
        amount: i16,
    },
    LifeLost {
        player: Uuid,
        amount: i16,
    },
    AbilityActivated {
        card_id: Option<Uuid>,
        ability_name: String,
        controller: Uuid,
        #[serde(default)]
        is_loyalty: bool,
    },
    AbilityResolved {
        ability_name: String,
        controller: Uuid,
    },
    AttackDeclared {
        attacker_id: Uuid,
        controller: Uuid,
        target: Option<Uuid>,
    },
    CombatDamageDealt {
        source: Uuid,
        target_player: Option<Uuid>,
        target_card: Option<Uuid>,
        amount: i16,
    },
    PhaseBegun {
        phase: String,
        active_player: Uuid,
    },
}
