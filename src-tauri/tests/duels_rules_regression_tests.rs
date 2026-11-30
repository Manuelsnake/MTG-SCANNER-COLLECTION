use std::collections::BTreeMap;
use uuid::Uuid;

use mtg_collection_manager_lib::duels::rules::{
    evaluate_continuous_effects, evaluate_etb_replacements_with_land, evaluate_state_based_actions,
    get_card_definition, CardKind, CardLayerSnapshot, ContinuousEffect, ContinuousModifier,
    EffectDuration, KeywordAbility, Layer, ManaCost, ReplacementEffect, ReplacementKind,
    SbaCardSnapshot, TargetFilter,
};

#[test]
fn sba_indestructible_survives_lethal_damage() {
    let creature_id = Uuid::new_v4();
    let player_id = Uuid::new_v4();

    let cards = vec![SbaCardSnapshot {
        id: creature_id,
        owner: player_id,
        controller: player_id,
        name: "Darksteel Colossus",
        zone_is_battlefield: true,
        is_token: false,
        is_creature: true,
        is_planeswalker: false,
        is_legendary: false,
        effective_toughness: 11,
        damage_marked: 20, // Lethal damage!
        loyalty: 0,
        plus_one_counters: 0,
        minus_one_counters: 0,
        is_indestructible: true,
        dealt_damage_by_deathtouch: false,
    }];

    let res = evaluate_state_based_actions(&[], &[], &cards);

    // CR 704.5g: Indestructible prevents destruction from lethal damage
    assert!(
        res.destroyed_creatures_lethal_damage.is_empty(),
        "Creature with Indestructible must not be destroyed by lethal damage"
    );
    assert!(
        res.dead_creatures_zero_toughness.is_empty(),
        "Creature with 11 toughness is not dead from 0 toughness"
    );
}

#[test]
fn sba_zero_toughness_kills_indestructible() {
    let creature_id = Uuid::new_v4();
    let player_id = Uuid::new_v4();

    let cards = vec![SbaCardSnapshot {
        id: creature_id,
        owner: player_id,
        controller: player_id,
        name: "Darksteel Colossus (Withered)",
        zone_is_battlefield: true,
        is_token: false,
        is_creature: true,
        is_planeswalker: false,
        is_legendary: false,
        effective_toughness: 0, // Reduced to 0 or less (e.g. Dismember / -1/-1 counters)
        damage_marked: 0,
        loyalty: 0,
        plus_one_counters: 0,
        minus_one_counters: 11,
        is_indestructible: true,
        dealt_damage_by_deathtouch: false,
    }];

    let res = evaluate_state_based_actions(&[], &[], &cards);

    // CR 704.5f: 0 toughness bypasses Indestructible (it is put into graveyard, not destroyed)
    assert_eq!(
        res.dead_creatures_zero_toughness.len(),
        1,
        "Creature with 0 toughness must be put into graveyard even if Indestructible"
    );
    assert_eq!(res.dead_creatures_zero_toughness[0].0, creature_id);
}

#[test]
fn sba_deathtouch_destroys_creature_with_damage() {
    let creature_norm_id = Uuid::new_v4();
    let creature_ind_id = Uuid::new_v4();
    let player_id = Uuid::new_v4();

    let cards = vec![
        // Normal creature dealt 1 damage from deathtouch source
        SbaCardSnapshot {
            id: creature_norm_id,
            owner: player_id,
            controller: player_id,
            name: "Colossal Dreadmaw",
            zone_is_battlefield: true,
            is_token: false,
            is_creature: true,
            is_planeswalker: false,
            is_legendary: false,
            effective_toughness: 6,
            damage_marked: 1, // Non-lethal normal damage, but deathtouch!
            loyalty: 0,
            plus_one_counters: 0,
            minus_one_counters: 0,
            is_indestructible: false,
            dealt_damage_by_deathtouch: true,
        },
        // Indestructible creature dealt deathtouch damage
        SbaCardSnapshot {
            id: creature_ind_id,
            owner: player_id,
            controller: player_id,
            name: "Blightsteel Colossus",
            zone_is_battlefield: true,
            is_token: false,
            is_creature: true,
            is_planeswalker: false,
            is_legendary: false,
            effective_toughness: 11,
            damage_marked: 1,
            loyalty: 0,
            plus_one_counters: 0,
            minus_one_counters: 0,
            is_indestructible: true,
            dealt_damage_by_deathtouch: true,
        },
    ];

    let res = evaluate_state_based_actions(&[], &[], &cards);

    // CR 704.5h: Deathtouch destroys normal creature
    assert_eq!(res.destroyed_creatures_lethal_damage.len(), 1);
    assert_eq!(res.destroyed_creatures_lethal_damage[0].0, creature_norm_id);
}

#[test]
fn mana_cost_parse_hybrid_phyrexian_x_snow() {
    // 1. Hybrid {2/B} and {W/U}
    let cost_hybrid = ManaCost::parse("{2/B}{W/U}");
    assert_eq!(cost_hybrid.hybrid.len(), 2);
    assert_eq!(cost_hybrid.cmc(), 3); // 2 + 1 = 3

    // 2. Phyrexian {G/P}
    let cost_phyrexian = ManaCost::parse("{1}{G/P}");
    assert_eq!(cost_phyrexian.generic, 1);
    assert_eq!(cost_phyrexian.phyrexian.len(), 1);
    assert_eq!(cost_phyrexian.cmc(), 2);

    // 3. X and Snow {X}{S}{R}
    let cost_x_snow = ManaCost::parse("{X}{S}{R}");
    assert_eq!(cost_x_snow.x, 1);
    assert_eq!(cost_x_snow.snow, 1);
    assert_eq!(cost_x_snow.red, 1);
    assert_eq!(cost_x_snow.cmc(), 2); // X is 0 outside stack, S is 1, R is 1 -> CMC 2

    // 4. Shorthand notation
    let cost_shorthand = ManaCost::parse("2UU");
    assert_eq!(cost_shorthand.generic, 2);
    assert_eq!(cost_shorthand.blue, 2);
    assert_eq!(cost_shorthand.cmc(), 4);
}

#[test]
fn continuous_effects_lands_you_control_and_basic_lands() {
    let p1 = Uuid::new_v4();
    let p2 = Uuid::new_v4();
    let land1_id = Uuid::new_v4();
    let land2_opp_id = Uuid::new_v4();
    let basic_land_id = Uuid::new_v4();
    let creature_id = Uuid::new_v4();
    let counters = BTreeMap::new();

    let cards = vec![
        CardLayerSnapshot {
            id: land1_id,
            owner: p1,
            controller: p1,
            name: "Overgrown Tomb",
            type_line: Some("Land — Swamp Forest"),
            oracle: None,
            base_power: 0,
            base_toughness: 0,
            is_creature: false,
            is_planeswalker: false,
            is_token: false,
            counters: &counters,
        },
        CardLayerSnapshot {
            id: land2_opp_id,
            owner: p2,
            controller: p2,
            name: "Stomping Ground",
            type_line: Some("Land — Mountain Forest"),
            oracle: None,
            base_power: 0,
            base_toughness: 0,
            is_creature: false,
            is_planeswalker: false,
            is_token: false,
            counters: &counters,
        },
        CardLayerSnapshot {
            id: basic_land_id,
            owner: p1,
            controller: p1,
            name: "Forest",
            type_line: Some("Basic Land — Forest"),
            oracle: None,
            base_power: 0,
            base_toughness: 0,
            is_creature: false,
            is_planeswalker: false,
            is_token: false,
            counters: &counters,
        },
        CardLayerSnapshot {
            id: creature_id,
            owner: p1,
            controller: p1,
            name: "Llanowar Elves",
            type_line: Some("Creature — Elf Druid"),
            oracle: None,
            base_power: 1,
            base_toughness: 1,
            is_creature: true,
            is_planeswalker: false,
            is_token: false,
            counters: &counters,
        },
    ];

    // Effect 1: LandsYouControl gain Hexproof
    let eff_lands_you_control = ContinuousEffect {
        id: Uuid::new_v4(),
        source_id: None,
        controller: p1,
        layer: Layer::Layer6Abilities,
        timestamp: 1,
        duration: EffectDuration::Permanent,
        modifier: ContinuousModifier::GrantKeyword {
            keyword: KeywordAbility::Hexproof,
            filter: TargetFilter::LandsYouControl,
        },
    };

    // Effect 2: BasicLands gain Indestructible
    let eff_basic_lands = ContinuousEffect {
        id: Uuid::new_v4(),
        source_id: None,
        controller: p1,
        layer: Layer::Layer6Abilities,
        timestamp: 2,
        duration: EffectDuration::Permanent,
        modifier: ContinuousModifier::GrantKeyword {
            keyword: KeywordAbility::Indestructible,
            filter: TargetFilter::BasicLands,
        },
    };

    let result = evaluate_continuous_effects(&cards, &[eff_lands_you_control, eff_basic_lands]);

    // Overgrown Tomb (Land of p1): has Hexproof, no Indestructible
    let c_land1 = result.get(&land1_id).unwrap();
    assert!(c_land1.has_keyword(KeywordAbility::Hexproof));
    assert!(!c_land1.has_keyword(KeywordAbility::Indestructible));

    // Stomping Ground (Land of p2): neither Hexproof nor Indestructible
    let c_land2 = result.get(&land2_opp_id).unwrap();
    assert!(!c_land2.has_keyword(KeywordAbility::Hexproof));
    assert!(!c_land2.has_keyword(KeywordAbility::Indestructible));

    // Forest (Basic Land of p1): has BOTH Hexproof (LandYouControl) and Indestructible (BasicLand)
    let c_basic = result.get(&basic_land_id).unwrap();
    assert!(c_basic.has_keyword(KeywordAbility::Hexproof));
    assert!(c_basic.has_keyword(KeywordAbility::Indestructible));

    // Llanowar Elves: creature, neither
    let c_cr = result.get(&creature_id).unwrap();
    assert!(!c_cr.has_keyword(KeywordAbility::Hexproof));
    assert!(!c_cr.has_keyword(KeywordAbility::Indestructible));
}

#[test]
fn replacement_effects_enters_battlefield_tapped_for_lands() {
    let p1 = Uuid::new_v4();
    let p2 = Uuid::new_v4();
    let land_id = Uuid::new_v4();

    // Replacement effect: Opponents' lands or BasicLands enter tapped
    let replacements = vec![ReplacementEffect {
        id: Uuid::new_v4(),
        source_id: None,
        controller: p1,
        kind: ReplacementKind::EntersBattlefieldTapped {
            filter: TargetFilter::BasicLands,
        },
    }];

    // 1. Basic land enters
    let mods_basic = evaluate_etb_replacements_with_land(
        land_id,
        p2,
        false, // creature
        false, // planeswalker
        false, // token
        true,  // is_land
        true,  // is_basic_land
        &replacements,
    );
    assert!(
        mods_basic.tapped,
        "Basic land must enter tapped under replacement effect"
    );

    // 2. Non-basic land enters
    let mods_non_basic = evaluate_etb_replacements_with_land(
        land_id,
        p2,
        false,
        false,
        false,
        true,  // is_land
        false, // not basic
        &replacements,
    );
    assert!(
        !mods_non_basic.tapped,
        "Non-basic land must not enter tapped"
    );
}

#[test]
fn catalog_phyrexian_arena_encoding() {
    // English name
    let def_en = get_card_definition("Phyrexian Arena", None, None, None);
    assert!(def_en.rules_supported);
    assert_eq!(def_en.name, "Phyrexian Arena");
    assert!(def_en.kinds.contains(&CardKind::Enchantment));
    assert!(def_en.static_trigger.is_some());

    // Italian alias "Arena Firexiana" (fixed typo from arena fイレkiana)
    let def_it = get_card_definition("Arena Firexiana", None, None, None);
    assert!(def_it.rules_supported);
    assert_eq!(def_it.name, "Phyrexian Arena");
    assert!(def_it.kinds.contains(&CardKind::Enchantment));
}
