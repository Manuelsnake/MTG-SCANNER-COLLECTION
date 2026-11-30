use mtg_collection_manager_lib::{
    commands::collection_tools::{commander_combos, DeckEntry},
    db::Database,
    scryfall::CardIdentificationService,
};

// Opt-in smoke test: network availability must not affect the offline suite.
#[tokio::test]
#[ignore = "requires live Commander Spellbook and Scryfall"]
async fn live_combo_steps_and_italian_printing_details() {
    let cards: Vec<DeckEntry> = [
        "Nuka-Cola Vending Machine",
        "Academy Manufactor",
        "Krark-Clan Ironworks",
    ]
    .into_iter()
    .map(|name| {
        serde_json::from_value(serde_json::json!({
            "name":name,"quantity":1,"commander":false
        }))
        .unwrap()
    })
    .collect();
    let result = serde_json::to_value(commander_combos(cards, 0).await.unwrap()).unwrap();
    let combo = result["included"]
        .as_array()
        .unwrap()
        .iter()
        .find(|combo| combo["id"] == "1575-4231-4659")
        .unwrap();
    assert!(combo["description"]
        .as_str()
        .unwrap()
        .contains("sacrificing a Food"));
    assert!(combo["notable_prerequisites"]
        .as_str()
        .unwrap()
        .contains("Food"));
    assert_eq!(combo["pieces"].as_array().unwrap().len(), 3);

    let db = Database::init_memory().unwrap();
    let service = CardIdentificationService::new(db.get_conn());
    let card = service
        .card_by_id("dbbbbeac-a7bc-4e39-a294-d6c3de8321e3", true)
        .await
        .unwrap();
    assert_eq!(card.lang.as_deref(), Some("it"));
    assert!(card
        .printed_text
        .as_deref()
        .unwrap()
        .starts_with("Difensore, indistruttibile"));
    assert_eq!(
        card.printed_type_line.as_deref(),
        Some("Creatura Artefatto — Golem")
    );
    assert_eq!(
        service
            .card_by_id(&card.id, true)
            .await
            .unwrap()
            .printed_text,
        card.printed_text
    );
}

#[tokio::test]
#[ignore = "requires live Scryfall prices and image CDN"]
async fn live_market_batch_and_thumbnail_upgrade() {
    let db = Database::init_memory().unwrap();
    let service = CardIdentificationService::new(db.get_conn());
    assert_eq!(
        service
            .refresh_market_prices(vec![
                ("rix".into(), "122".into()),
                ("fra".into(), "318".into()),
            ])
            .await
            .unwrap(),
        2
    );
    let reference = service
        .identify_by_set_and_number_lang("fra", "318", Some("en"))
        .await
        .unwrap();
    assert_eq!(reference.lang.as_deref(), Some("en"));
    assert!(reference.get_eur_cents().is_some());

    let printing = service
        .identify_by_set_and_number_lang("ltr", "115", Some("it"))
        .await
        .unwrap();
    let tmp = tempfile::tempdir().unwrap();
    let cache = mtg_collection_manager_lib::image_cache::ImageCacheManager::new(tmp.path());
    let thumbnail = printing.get_image_url("small").unwrap();
    cache
        .download_and_cache(&printing.id, &thumbnail, "small")
        .await
        .unwrap();
    let image = cache
        .get_image(&printing.id, Some(&thumbnail), "normal")
        .await
        .unwrap()
        .unwrap();
    assert!(cache.has_image(&printing.id, "normal"));
    assert!(cache.has_image(&printing.id, "small"));
    assert!(image.len() > cache.get_base64(&printing.id, "small").unwrap().len());
}

#[tokio::test]
#[ignore = "requires live Scryfall and MANATECA_FLATBED_REPLAY"]
async fn live_localized_search_and_flatbed_footers() {
    use mtg_collection_manager_lib::recognition::{RecognitionEngine, ScanSettingsDto};
    use std::sync::Arc;

    let scan = std::path::PathBuf::from(std::env::var_os("MANATECA_FLATBED_REPLAY").unwrap());
    let db = Arc::new(Database::init_memory().unwrap());
    let service = Arc::new(CardIdentificationService::new(db.get_conn()));
    service
        .identify_by_set_and_number_lang("c13", "116", Some("it"))
        .await
        .unwrap();
    let matches = service
        .search_cards("Ammutinamento", 1, Some("any"))
        .await
        .unwrap();
    assert_eq!(
        (
            matches[0].set_code.to_lowercase().as_str(),
            matches[0].collector_number.as_str()
        ),
        ("rix", "106")
    );

    let engine = RecognitionEngine::with_database(service, db);
    let output = tempfile::tempdir().unwrap();
    let crops = engine
        .process_image_file(
            &scan,
            output.path(),
            Some(ScanSettingsDto {
                acquisition_source: Some("flatbed".into()),
                workspace_mode: Some("multi_card".into()),
                scan_mode: Some("quick".into()),
                preferred_language: Some("it".into()),
                ..Default::default()
            }),
        )
        .await
        .unwrap();
    assert_eq!(crops.len(), 9);
    for (name, set, number) in [
        ("Growth Spiral", "sld", "7054"),
        ("Farseek", "sld", "2222"),
        ("Sol Ring", "dsc", "94"),
    ] {
        assert!(
            crops
                .iter()
                .any(|crop| crop
                    .selected_printing
                    .as_ref()
                    .is_some_and(|printing| printing.name == name
                        && printing.set_code.eq_ignore_ascii_case(set)
                        && printing.collector_number == number)),
            "missing {name} ({set} {number})"
        );
    }
}
