use serde::{Deserialize, Serialize};
use uuid::Uuid;

use super::types::DamageRecord;

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct CombatAttackerSnapshot {
    pub id: Uuid,
    pub controller: Uuid,
    pub name: String,
    pub power: i16,
    pub toughness: i16,
    pub has_trample: bool,
    pub has_deathtouch: bool,
    pub has_lifelink: bool,
    pub has_first_strike: bool,
    pub has_double_strike: bool,
    pub is_commander: bool,
    pub blocked: bool,
    pub target_player: Option<Uuid>,
    pub blockers: Vec<Uuid>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct CombatBlockerSnapshot {
    pub id: Uuid,
    pub controller: Uuid,
    pub name: String,
    pub power: i16,
    pub toughness: i16,
    pub has_deathtouch: bool,
    pub has_lifelink: bool,
    pub has_first_strike: bool,
    pub has_double_strike: bool,
    pub is_alive_on_battlefield: bool,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum CombatDamageStepKind {
    FirstStrike,
    Regular,
}

#[derive(Clone, Debug, Default)]
pub struct CombatDamageAssignmentResult {
    pub damage_records: Vec<DamageRecord>,
    pub marked_damage_to_creatures: Vec<(Uuid, i16)>,
    pub log_entries: Vec<String>,
}

/// Determines whether combat requires two separate damage steps (CR 702.4 / CR 702.7 / CR 510)
pub fn combat_has_first_strike_step(
    attackers: &[CombatAttackerSnapshot],
    blockers: &[CombatBlockerSnapshot],
) -> bool {
    attackers
        .iter()
        .any(|a| a.has_first_strike || a.has_double_strike)
        || blockers
            .iter()
            .any(|b| b.has_first_strike || b.has_double_strike)
}

/// Resolves combat damage for a given damage step according to CR 509.1h, CR 510, CR 702.19c, CR 702.2, CR 702.15, CR 903.10
pub fn resolve_step_combat_damage(
    step: CombatDamageStepKind,
    attackers: &[CombatAttackerSnapshot],
    blockers: &[CombatBlockerSnapshot],
) -> CombatDamageAssignmentResult {
    let mut result = CombatDamageAssignmentResult::default();

    for att in attackers {
        let participates = match step {
            CombatDamageStepKind::FirstStrike => att.has_first_strike || att.has_double_strike,
            CombatDamageStepKind::Regular => att.has_double_strike || !att.has_first_strike,
        };
        if !participates || att.power <= 0 {
            continue;
        }

        // 1. Unblocked Attacker
        if !att.blocked {
            if let Some(target) = att.target_player {
                result.damage_records.push(DamageRecord {
                    source: att.id,
                    source_name: att.name.clone(),
                    target_is_player: true,
                    target_id: target,
                    amount: att.power,
                    is_combat: true,
                    is_commander: att.is_commander,
                    has_lifelink: att.has_lifelink,
                    has_deathtouch: att.has_deathtouch,
                });
                result.log_entries.push(format!(
                    "⚔️ [CR 510.1a] {} non bloccato assegna {} danni al giocatore.",
                    att.name, att.power
                ));
            }
            continue;
        }

        // 2. Blocked Attacker
        // Find living blockers
        let living_blockers: Vec<&CombatBlockerSnapshot> = att
            .blockers
            .iter()
            .filter_map(|bid| {
                blockers
                    .iter()
                    .find(|b| b.id == *bid && b.is_alive_on_battlefield)
            })
            .collect();

        if living_blockers.is_empty() {
            // CR 509.1h & CR 510.1c: An attacker that was blocked remains blocked.
            // If all blockers are gone:
            if att.has_trample {
                // CR 702.19c: With trample, full damage bleeds through to player/planeswalker
                if let Some(target) = att.target_player {
                    result.damage_records.push(DamageRecord {
                        source: att.id,
                        source_name: att.name.clone(),
                        target_is_player: true,
                        target_id: target,
                        amount: att.power,
                        is_combat: true,
                        is_commander: att.is_commander,
                        has_lifelink: att.has_lifelink,
                        has_deathtouch: att.has_deathtouch,
                    });
                    result.log_entries.push(format!(
                        "🛡️➡️💥 [CR 702.19c] {} (bloccata, ma i bloccanti non sono più sul campo) travolge per {} danni al giocatore.",
                        att.name, att.power
                    ));
                }
            } else {
                // Without trample: assigns 0 damage
                result.log_entries.push(format!(
                    "🛡️ [CR 509.1h / CR 510.1c] {} è bloccata ma tutti i bloccanti sono stati rimossi: assegna 0 danni.",
                    att.name
                ));
            }
            continue;
        }

        // Living blockers are present: assign lethal damage simultaneously (Foundations 2024 / CR 510.1c)
        let mut remaining_power = att.power;
        for blk in &living_blockers {
            if remaining_power <= 0 {
                break;
            }
            let lethal_needed = if att.has_deathtouch {
                1
            } else {
                blk.toughness.max(1)
            };
            let assigned = remaining_power.min(lethal_needed);
            remaining_power -= assigned;

            result.marked_damage_to_creatures.push((blk.id, assigned));
            result.damage_records.push(DamageRecord {
                source: att.id,
                source_name: att.name.clone(),
                target_is_player: false,
                target_id: blk.id,
                amount: assigned,
                is_combat: true,
                is_commander: att.is_commander,
                has_lifelink: att.has_lifelink,
                has_deathtouch: att.has_deathtouch,
            });
            result.log_entries.push(format!(
                "⚔️ [CR 510.1c] {} assegna {} danni a bloccante {}.",
                att.name, assigned, blk.name
            ));
        }

        // Trample excess to player
        if remaining_power > 0 && att.has_trample {
            if let Some(target) = att.target_player {
                result.damage_records.push(DamageRecord {
                    source: att.id,
                    source_name: att.name.clone(),
                    target_is_player: true,
                    target_id: target,
                    amount: remaining_power,
                    is_combat: true,
                    is_commander: att.is_commander,
                    has_lifelink: att.has_lifelink,
                    has_deathtouch: att.has_deathtouch,
                });
                result.log_entries.push(format!(
                    "💥 [CR 702.19b] {} travolge per {} danni residui al giocatore.",
                    att.name, remaining_power
                ));
            }
        }
    }

    // 3. Blockers assign combat damage back to attackers (CR 510.1d)
    for blk in blockers {
        if !blk.is_alive_on_battlefield || blk.power <= 0 {
            continue;
        }
        let participates = match step {
            CombatDamageStepKind::FirstStrike => blk.has_first_strike || blk.has_double_strike,
            CombatDamageStepKind::Regular => blk.has_double_strike || !blk.has_first_strike,
        };
        if !participates {
            continue;
        }

        // Find attacker blocked by this blocker
        if let Some(att) = attackers.iter().find(|a| a.blockers.contains(&blk.id)) {
            result.marked_damage_to_creatures.push((att.id, blk.power));
            result.damage_records.push(DamageRecord {
                source: blk.id,
                source_name: blk.name.clone(),
                target_is_player: false,
                target_id: att.id,
                amount: blk.power,
                is_combat: true,
                is_commander: false,
                has_lifelink: blk.has_lifelink,
                has_deathtouch: blk.has_deathtouch,
            });
            result.log_entries.push(format!(
                "🛡️⚔️ [CR 510.1d] Bloccante {} assegna {} danni ad attaccante {}.",
                blk.name, blk.power, att.name
            ));
        }
    }

    result
}
