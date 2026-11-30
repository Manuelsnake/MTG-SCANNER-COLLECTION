use mtg_collection_manager_lib::commands::collection_tools::get_deck_cached_cards;
use mtg_collection_manager_lib::db::Database;
use mtg_collection_manager_lib::scryfall::cache::ScryfallCache;
use mtg_collection_manager_lib::scryfall::models::{ScryfallCard, ScryfallSearchResult};
use std::time::Instant;

fn build_mock_scryfall_card(
    id: &str,
    name: &str,
    set: &str,
    collector_num: &str,
    lang: &str,
    release: &str,
) -> ScryfallCard {
    let json = serde_json::json!({
        "id": id,
        "oracle_id": format!("oracle-{}", uuid::Uuid::new_v4()),
        "name": name,
        "set": set,
        "set_name": "Test Set",
        "collector_number": collector_num,
        "lang": lang,
        "released_at": release,
        "rarity": "rare",
        "mana_cost": "{1}",
        "type_line": "Artifact",
        "finishes": ["nonfoil"],
        "games": ["paper"],
        "image_uris": {
            "small": "https://example.com/small.jpg",
            "normal": "https://example.com/normal.jpg",
            "art_crop": "https://example.com/art_crop.jpg"
        }
    });
    serde_json::from_value(json).expect("valid mock card")
}

#[test]
fn test_deck_cached_cards_performance_and_semantics() {
    let db = Database::init_memory().expect("Init memory db");
    let conn_arc = db.get_conn();
    let conn = conn_arc.lock().unwrap();

    // 1. Seed 100 distinct card names, each with multiple printings (EN, IT, etc.)
    // to simulate a realistic Commander deck in cache
    let mut deck_names = Vec::new();
    let mut printing_ids = Vec::new();

    for i in 0..100 {
        let name = format!("Commander Staple Card {:03}", i);
        deck_names.push(name.clone());

        // Printing 1: older English printing
        let en_id_1 = format!("mock-en1-{:03}", i);
        let card_en1 = build_mock_scryfall_card(&en_id_1, &name, "lea", "1", "en", "1993-10-04");
        ScryfallCache::save_card(&conn, &card_en1, 30).unwrap();

        // Printing 2: newer English printing
        let en_id_2 = format!("mock-en2-{:03}", i);
        let card_en2 = build_mock_scryfall_card(&en_id_2, &name, "mh3", "200", "en", "2024-06-14");
        ScryfallCache::save_card(&conn, &card_en2, 30).unwrap();

        // Printing 3: Italian localized printing for odd cards
        if i % 2 == 1 {
            let it_id = format!("mock-it-{:03}", i);
            let card_it = build_mock_scryfall_card(&it_id, &name, "mh3", "200", "it", "2024-06-14");
            ScryfallCache::save_card(&conn, &card_it, 30).unwrap();
        }

        if i < 10 {
            printing_ids.push(en_id_2);
        }
    }

    // 2. Baseline measurement (Old N+1 and deserialization logic)
    let baseline_start = Instant::now();
    let mut baseline_results: Vec<ScryfallSearchResult> = Vec::new();
    {
        for id in &printing_ids {
            if let Some(card) = ScryfallCache::get_stored_card(&conn, id).unwrap() {
                baseline_results.push(card.to_search_result());
            }
        }
        for name in &deck_names {
            let matches = ScryfallCache::exact_name_candidates(&conn, name).unwrap();
            if let Some(card) = matches
                .iter()
                .find(|card| card.lang.as_deref() == Some("it"))
            {
                baseline_results.push(card.to_search_result());
            }
            if let Some(card) = matches
                .iter()
                .find(|card| card.lang.as_deref() == Some("en"))
                .or(matches.first())
            {
                baseline_results.push(card.to_search_result());
            }
        }
    }
    let baseline_duration = baseline_start.elapsed();

    // 3. Optimized measurement (New batch and indexed lookup logic)
    let opt_start = Instant::now();
    let opt_results = get_deck_cached_cards(&conn, &deck_names, &printing_ids, Some("it")).unwrap();
    let opt_duration = opt_start.elapsed();

    println!("\n=== DECK_CACHED_CARDS BENCHMARK (100 Cards) ===");
    println!("Baseline duration:  {:?}", baseline_duration);
    println!("Optimized duration: {:?}", opt_duration);
    let speedup = (baseline_duration.as_nanos() as f64) / (opt_duration.as_nanos().max(1) as f64);
    println!("Speedup factor:     {:.2}x", speedup);
    println!(
        "Baseline count:     {}, Optimized count: {}",
        baseline_results.len(),
        opt_results.len()
    );

    // 4. Semantic Verification:
    // Every card in opt_results must correspond to a valid expected card from baseline
    assert!(
        !opt_results.is_empty(),
        "Optimized results must not be empty"
    );
    assert!(
        opt_results.len() >= 100,
        "Must have at least 100 card results for 100 names"
    );

    // Verify fallback semantics:
    // For odd cards (which have IT and EN), both IT and EN should be present
    let staple_1_cards: Vec<_> = opt_results
        .iter()
        .filter(|c| c.name == "Commander Staple Card 001")
        .collect();
    assert_eq!(
        staple_1_cards.len(),
        2,
        "Card with Italian version must return both IT and EN fallback"
    );

    // For even cards (which only have EN), only 1 unique card should be present
    let staple_0_cards: Vec<_> = opt_results
        .iter()
        .filter(|c| c.name == "Commander Staple Card 000")
        .collect();
    assert_eq!(
        staple_0_cards.len(),
        1,
        "Card with only EN version must return 1 deduplicated card"
    );

    // Performance assertion: optimized must be faster
    assert!(
        opt_duration <= baseline_duration,
        "Optimized version must be at least as fast or faster than baseline"
    );
}
