#![allow(unused_imports, dead_code)]

pub mod catalog;
pub mod combat;
pub mod continuous;
pub mod decisions;
pub mod effects;
pub mod events;
pub mod replacement;
pub mod sba;
pub mod triggers;
pub mod types;

pub use catalog::{get_card_definition, CardDefinition};
pub use combat::{
    combat_has_first_strike_step, resolve_step_combat_damage, CombatAttackerSnapshot,
    CombatBlockerSnapshot, CombatDamageAssignmentResult, CombatDamageStepKind,
};
pub use continuous::{
    evaluate_continuous_effects, CardLayerSnapshot, ContinuousEffect, ContinuousModifier,
    EvaluatedCardCharacteristics,
};
pub use decisions::{
    create_concurrent_replacement_decision, create_legend_rule_decision,
    create_optional_ability_decision, create_optional_payment_decision,
};
pub use effects::{Effect, SearchFilter};
pub use events::GameEvent;
pub use replacement::{
    evaluate_damage_replacements, evaluate_etb_replacements, evaluate_etb_replacements_with_land,
    AppliedReplacementOrder, DamageEvaluationParams, EntersBattlefieldModifiers, ReplacementEffect,
    ReplacementKind,
};
pub use sba::{
    evaluate_state_based_actions, SbaCardSnapshot, SbaCommanderDamageRecord, SbaEvaluationResult,
    SbaPlayerSnapshot,
};
pub use triggers::{
    sort_triggers_apnap, DelayedTrigger, InterveningIfClause, TriggerCondition, TriggeredAbility,
};
pub use types::{
    CardKind, DamageRecord, DecisionKind, DecisionOption, EffectDuration, KeywordAbility, Layer,
    LoyaltyAbility, LoyaltyAbilityInfo, ManaColor, ManaCost, ManaPool, PendingDecision,
    TargetFilter,
};
