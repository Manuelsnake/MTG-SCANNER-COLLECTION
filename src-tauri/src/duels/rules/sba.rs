use std::collections::{BTreeMap, HashMap};
use uuid::Uuid;

pub struct SbaPlayerSnapshot {
    pub id: Uuid,
    pub name: String,
    pub life: i32,
    pub poison: i16,
    pub conceded: bool,
}

pub struct SbaCommanderDamageRecord {
    pub receiver: Uuid,
    pub amount: i16,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct SbaCardSnapshot<'a> {
    pub id: Uuid,
    pub owner: Uuid,
    pub controller: Uuid,
    pub name: &'a str,
    pub zone_is_battlefield: bool,
    pub is_token: bool,
    pub is_creature: bool,
    pub is_planeswalker: bool,
    pub is_legendary: bool,
    pub effective_toughness: i16,
    pub damage_marked: i16,
    pub loyalty: i16,
    pub plus_one_counters: i16,
    pub minus_one_counters: i16,
    pub is_indestructible: bool,
    pub dealt_damage_by_deathtouch: bool,
}

impl<'a> Default for SbaCardSnapshot<'a> {
    fn default() -> Self {
        Self {
            id: Uuid::nil(),
            owner: Uuid::nil(),
            controller: Uuid::nil(),
            name: "",
            zone_is_battlefield: true,
            is_token: false,
            is_creature: true,
            is_planeswalker: false,
            is_legendary: false,
            effective_toughness: 1,
            damage_marked: 0,
            loyalty: 0,
            plus_one_counters: 0,
            minus_one_counters: 0,
            is_indestructible: false,
            dealt_damage_by_deathtouch: false,
        }
    }
}

#[derive(Default, Debug)]
pub struct SbaEvaluationResult {
    pub eliminated_players: Vec<(Uuid, String, String)>,
    pub tokens_to_remove: Vec<Uuid>,
    pub dead_creatures_zero_toughness: Vec<(Uuid, String)>,
    pub destroyed_creatures_lethal_damage: Vec<(Uuid, String)>,
    pub dead_planeswalkers_zero_loyalty: Vec<(Uuid, String)>,
    pub legend_rule_duplicates: Vec<(Uuid, String, Vec<Uuid>)>,
    pub counter_annihilations: Vec<(Uuid, i16)>,
}

impl SbaEvaluationResult {
    pub fn has_actions(&self) -> bool {
        !self.eliminated_players.is_empty()
            || !self.tokens_to_remove.is_empty()
            || !self.dead_creatures_zero_toughness.is_empty()
            || !self.destroyed_creatures_lethal_damage.is_empty()
            || !self.dead_planeswalkers_zero_loyalty.is_empty()
            || !self.legend_rule_duplicates.is_empty()
            || !self.counter_annihilations.is_empty()
    }
}

/// Evaluates state-based actions systematically according to CR 704
pub fn evaluate_state_based_actions(
    players: &[SbaPlayerSnapshot],
    commander_damage: &[SbaCommanderDamageRecord],
    cards: &[SbaCardSnapshot],
) -> SbaEvaluationResult {
    let mut result = SbaEvaluationResult::default();

    // 1. Player loss conditions: CR 704.5a (life <= 0), CR 704.5c (poison >= 10), CR 704.6c (commander damage >= 21)
    for p in players {
        if p.conceded {
            continue;
        }
        if p.life <= 0 {
            result.eliminated_players.push((
                p.id,
                p.name.clone(),
                "CR 704.5a: Ha 0 o meno punti vita ed esce dalla partita.".into(),
            ));
        } else if p.poison >= 10 {
            result.eliminated_players.push((
                p.id,
                p.name.clone(),
                "CR 704.5c: Ha 10 o più segnalini veleno ed esce dalla partita.".into(),
            ));
        } else if commander_damage
            .iter()
            .any(|d| d.receiver == p.id && d.amount >= 21)
        {
            result.eliminated_players.push((
                p.id,
                p.name.clone(),
                "CR 704.6c: Ha subito 21 o più danni da combattimento da un singolo comandante ed esce dalla partita.".into(),
            ));
        }
    }

    // 2. CR 704.5d: Tokens in zones other than the battlefield cease to exist
    for c in cards {
        if c.is_token && !c.zone_is_battlefield {
            result.tokens_to_remove.push(c.id);
        }
    }

    // 3. Battlefield checks
    let mut legendary_by_controller_and_name: HashMap<(Uuid, String), Vec<Uuid>> = HashMap::new();

    for c in cards {
        if !c.zone_is_battlefield {
            continue;
        }

        // CR 704.5q: +1/+1 and -1/-1 counter annihilation
        if c.plus_one_counters > 0 && c.minus_one_counters > 0 {
            let cancel = c.plus_one_counters.min(c.minus_one_counters);
            result.counter_annihilations.push((c.id, cancel));
        }

        // CR 704.5f: Creature with toughness 0 or less (not destruction, bypasses indestructible)
        if c.is_creature {
            if c.effective_toughness <= 0 {
                result
                    .dead_creatures_zero_toughness
                    .push((c.id, c.name.to_string()));
                continue;
            } else if !c.is_indestructible {
                // CR 704.5g (lethal damage) and CR 704.5h (deathtouch damage)
                if (c.damage_marked > 0 && c.damage_marked >= c.effective_toughness)
                    || (c.damage_marked > 0 && c.dealt_damage_by_deathtouch)
                {
                    result
                        .destroyed_creatures_lethal_damage
                        .push((c.id, c.name.to_string()));
                    continue;
                }
            }
        }

        // CR 704.5i: Planeswalker with 0 or less loyalty
        if c.is_planeswalker && c.loyalty <= 0 {
            result
                .dead_planeswalkers_zero_loyalty
                .push((c.id, c.name.to_string()));
            continue;
        }

        // CR 704.5j: Legend Rule
        if c.is_legendary {
            let key = (c.controller, c.name.to_lowercase());
            legendary_by_controller_and_name
                .entry(key)
                .or_default()
                .push(c.id);
        }
    }

    // Evaluate Legend Rule duplicates
    for ((controller, name), ids) in legendary_by_controller_and_name {
        if ids.len() > 1 {
            result.legend_rule_duplicates.push((controller, name, ids));
        }
    }

    result
}
