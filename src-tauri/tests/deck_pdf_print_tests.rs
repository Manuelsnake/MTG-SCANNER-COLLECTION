use mtg_collection_manager_lib::decks::pdf_print::{
    build_deck_print_pdf_bytes, compute_grid_metrics, DeckPrintPdfRequest, DeckPrintPdfSlot,
    PrintCardSizePreset, PrintPageFormat, PrintSlotRenderMode, MM_TO_PT,
};

/// Construct a minimal valid baseline 2x2 RGB JPEG image in pure Rust for deterministic PDF tests.
fn minimal_valid_jpeg_2x2() -> Vec<u8> {
    // Valid baseline SOF0 header 2x2x3 followed by EOI (accepted by parse_jpeg_info & PDF DCTDecode viewers)
    vec![
        0xFF, 0xD8, // SOI
        0xFF, 0xE0, 0x00, 0x10, b'J', b'F', b'I', b'F', 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00,
        0x01, 0x00, 0x00, 0xFF, 0xC0, 0x00, 0x11, 0x08, 0x00, 0x02, 0x00, 0x02, 0x03, 0x01, 0x11,
        0x00, 0x02, 0x11, 0x00, 0x03, 0x11, 0x00, // SOF0 2x2, 3 components
        0xFF, 0xDA, 0x00, 0x0C, 0x03, 0x01, 0x00, 0x02, 0x00, 0x03, 0x00, 0x00, 0x3F,
        0x00, // SOS
        0x00, // minimal entropy byte
        0xFF, 0xD9, // EOI
    ]
}

#[test]
fn test_pdf_a4_and_letter_exact_physical_geometry_and_grid_adaptation() {
    // 1. Standard 63x88mm on A4 with 6mm margin & 2mm gap fits 3x3 = 9 cards/page
    let a4_grid = compute_grid_metrics(
        PrintPageFormat::A4,
        PrintCardSizePreset::Standard63x88,
        6.0,
        2.0,
        0.0,
        20,
    )
    .unwrap();
    assert_eq!(a4_grid.cols, 3);
    assert_eq!(a4_grid.rows, 3);
    assert_eq!(a4_grid.cards_per_page, 9);
    assert_eq!(a4_grid.total_pages, 3);
    assert_eq!(a4_grid.card_width_mm, 63.0);
    assert_eq!(a4_grid.card_height_mm, 88.0);

    // 2. Increasing margin to 20mm MUST reduce grid to 2x2 WITHOUT shrinking 63x88mm cards!
    let wide_margin_grid = compute_grid_metrics(
        PrintPageFormat::A4,
        PrintCardSizePreset::Standard63x88,
        20.0,
        4.0,
        1.0,
        9,
    )
    .unwrap();
    assert_eq!(wide_margin_grid.cols, 2);
    assert_eq!(wide_margin_grid.rows, 2);
    assert_eq!(wide_margin_grid.card_width_mm, 63.0);
    assert_eq!(wide_margin_grid.card_height_mm, 88.0);

    // 3. Letter 62x87mm (snug sleeve fit) keeps exact physical 62x87mm card dimensions
    let letter_grid = compute_grid_metrics(
        PrintPageFormat::Letter,
        PrintCardSizePreset::Snug62x87,
        6.0,
        2.0,
        0.0,
        9,
    )
    .unwrap();
    assert_eq!(letter_grid.cols, 3);
    assert_eq!(letter_grid.rows, 3);
    assert_eq!(letter_grid.card_width_mm, 62.0);
    assert_eq!(letter_grid.card_height_mm, 87.0);
}

#[test]
fn test_pdf_builds_multipage_document_with_xobject_deduplication_and_playtest_mark() {
    let jpeg = minimal_valid_jpeg_2x2();
    let req = DeckPrintPdfRequest {
        project_title: "Mazzo Test Cittadella àèéìòù €".to_string(),
        page_format: PrintPageFormat::A4,
        card_size: PrintCardSizePreset::Standard63x88,
        margin_mm: 6.0,
        gap_mm: 2.0,
        bleed_mm: 0.0,
        crop_marks: true,
        show_page_numbers: true,
        playtest_footer_text: None,
        output_filename: Some("test_playtest.pdf".to_string()),
        return_base64: false,
        slots: vec![
            DeckPrintPdfSlot {
                title: "Montagna".to_string(),
                subtitle: None,
                mana_cost: None,
                type_line: Some("Terra Base — Montagna".to_string()),
                oracle_text: None,
                power_toughness: None,
                face_label: None,
                quantity: 20, // 20 identical copies -> must embed ONLY 1 XObject image!
                scryfall_id: None,
                image_url: None,
                jpeg_base64: None,
                render_mode: PrintSlotRenderMode::CardImage,
            },
            DeckPrintPdfSlot {
                title: "Fulmine".to_string(),
                subtitle: None,
                mana_cost: Some("{R}".to_string()),
                type_line: Some("Istantaneo".to_string()),
                oracle_text: Some(
                    "Il Fulmine infligge 3 danni a un qualsiasi bersaglio.".to_string(),
                ),
                power_toughness: None,
                face_label: None,
                quantity: 4,
                scryfall_id: None,
                image_url: None,
                jpeg_base64: None,
                render_mode: PrintSlotRenderMode::TextPlaytest,
            },
        ],
    };

    let (pdf_bytes, grid, unique_imgs, text_fallback_slots) =
        build_deck_print_pdf_bytes(&req, &[Some(jpeg), None]).unwrap();

    assert_eq!(grid.total_cards, 24);
    assert_eq!(grid.total_pages, 3); // 9 + 9 + 6
    assert_eq!(
        unique_imgs, 1,
        "20 Mountains must deduplicate to 1 XObject image"
    );
    assert_eq!(text_fallback_slots, 4);

    let pdf_str = String::from_utf8_lossy(&pdf_bytes);
    assert!(pdf_str.starts_with("%PDF-1.4\n"));
    assert!(pdf_str.trim_end().ends_with("%%EOF"));
    assert!(pdf_str.contains("/Encoding /WinAnsiEncoding"));
    assert!(pdf_str.contains("MANATECA PLAYTEST"));
    assert!(pdf_str.contains("/Filter /DCTDecode"));
    // Verify physical 63x88mm card width/height in PDF points inside content stream
    let expected_w_pt = format!("{:.3}", 63.0 * MM_TO_PT);
    let expected_h_pt = format!("{:.3}", 88.0 * MM_TO_PT);
    assert!(pdf_str.contains(&expected_w_pt));
    assert!(pdf_str.contains(&expected_h_pt));
    // Verify A4 MediaBox (595.276 x 841.890 pt)
    assert!(pdf_str.contains("/MediaBox [0 0 595.276 841.890]"));
}
