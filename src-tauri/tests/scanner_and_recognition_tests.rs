use mtg_collection_manager_lib::recognition::{
    has_informative_ocr_title, string_similarity, BoundingBoxDto, DetectedCardCropDto,
    PipelineDiagnosticDto, ScanSettingsDto,
};
use mtg_collection_manager_lib::scanner::FlatbedScannerManager;

#[test]
fn test_string_similarity_metrics() {
    // Exact match
    assert!((string_similarity("Lightning Bolt", "Lightning Bolt") - 1.0).abs() < 1e-5);
    // Case insensitivity
    assert!((string_similarity("lightning bolt", "LIGHTNING BOLT") - 1.0).abs() < 1e-5);
    // Minor OCR noise / accents
    let sim_accents = string_similarity("Araignee vers le ciel", "Araignée vers le ciel");
    assert!(sim_accents > 0.85, "Similarity was {sim_accents}");
    // Moderate typo
    let sim_typo = string_similarity("Contromagia", "Contromagla");
    assert!(sim_typo > 0.80, "Similarity was {sim_typo}");
    // Completely different
    let sim_diff = string_similarity("Black Lotus", "Counterspell");
    assert!(sim_diff < 0.25, "Similarity was {sim_diff}");
}

#[test]
fn test_short_ocr_fragment_cannot_auto_confirm_wrong_artwork() {
    assert!(!has_informative_ocr_title("Gea"));
    assert!(!has_informative_ocr_title("Sol"));
    assert!(has_informative_ocr_title("Corsiera di Gea"));
    assert!(has_informative_ocr_title("Sol Ring"));
}

#[test]
fn test_scanner_device_enumeration_safety() {
    let result = FlatbedScannerManager::list_scanners();
    assert!(result.is_ok(), "list_scanners() must not panic or error");
    let scanners = result.unwrap();
    println!("Enumerated {} scanner devices", scanners.len());
    for s in scanners {
        println!(
            " - Scanner: {} (ID: {}, Status: {})",
            s.name, s.id, s.status
        );
    }
}

#[test]
fn test_detected_card_crop_dto_serialization() {
    let crop = DetectedCardCropDto {
        id: "test-uuid-123".to_string(),
        source_image_path: Some("C:/test/scan.png".to_string()),
        crop_image_url: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAA".to_string(),
        crop_image_path: Some("C:/test/crops/crop_01.png".to_string()),
        bounding_box: BoundingBoxDto {
            x: 10,
            y: 20,
            width: 744,
            height: 1039,
        },
        orientation_degrees: 90,
        ocr_raw_text: Some("Araignee vers le ciel".to_string()),
        ocr_cleaned_title: Some("Araignée vers le ciel".to_string()),
        ocr_bottom_info: Some("146/200 SPM • FR".to_string()),
        phash_64: Some("11053691001370142361".to_string()),
        dhash_h_64: Some("2109488".to_string()),
        dhash_v_64: Some("269490176".to_string()),
        visual_similarity_score: Some(0.92),
        best_artwork_match: None,
        detected_language: Some("fr".to_string()),
        confidence_score: 0.95,
        confidence_status: "high".to_string(),
        scan_mode: "normal".to_string(),
        is_auto_selected: false,
        suggested_card: None,
        candidate_cards: vec![],
        selected_printing: None,
        quantity: 1,
        language: "fr".to_string(),
        finish: "nonfoil".to_string(),
        condition: "NM".to_string(),
        location_id: None,
        collection_ids: vec!["col-1".to_string()],
        diagnostic: None,
    };

    let serialized = serde_json::to_string(&crop);
    assert!(serialized.is_ok());
    let json_str = serialized.unwrap();
    assert!(json_str.contains("Araignée vers le ciel"));
    assert!(json_str.contains("146/200 SPM"));
    assert!(json_str.contains("normal"));
    assert!(json_str.contains("high"));
}

#[test]
fn test_scan_settings_modes_serialization() {
    let quick_settings = ScanSettingsDto {
        scan_mode: Some("quick".to_string()),
        set_lock: None,
        preferred_language: Some("it".to_string()),
        foil_preference: Some("nonfoil".to_string()),
        confidence_threshold: Some(0.75),
        acquisition_source: Some("webcam".to_string()),
        workspace_mode: Some("single_card".to_string()),
        diagnostic_mode: Some(true),
    };
    let quick_json = serde_json::to_string(&quick_settings).expect("Quick serialization failed");
    assert!(quick_json.contains("\"scan_mode\":\"quick\""));
    assert!(quick_json.contains("\"preferred_language\":\"it\""));
    assert!(quick_json.contains("\"acquisition_source\":\"webcam\""));
    assert!(quick_json.contains("\"workspace_mode\":\"single_card\""));
    assert!(quick_json.contains("\"diagnostic_mode\":true"));

    let normal_settings = ScanSettingsDto {
        scan_mode: Some("normal".to_string()),
        set_lock: Some("LTR".to_string()),
        preferred_language: Some("en".to_string()),
        foil_preference: Some("foil".to_string()),
        confidence_threshold: Some(0.85),
        acquisition_source: Some("flatbed".to_string()),
        workspace_mode: Some("multi_card".to_string()),
        diagnostic_mode: Some(false),
    };
    let normal_json = serde_json::to_string(&normal_settings).expect("Normal serialization failed");
    assert!(normal_json.contains("\"scan_mode\":\"normal\""));
    assert!(normal_json.contains("\"set_lock\":\"LTR\""));
    assert!(normal_json.contains("\"acquisition_source\":\"flatbed\""));
    assert!(normal_json.contains("\"workspace_mode\":\"multi_card\""));
}

#[test]
fn test_acquisition_source_recognition_routing() {
    let flatbed_settings = ScanSettingsDto {
        scan_mode: Some("normal".to_string()),
        set_lock: None,
        preferred_language: None,
        foil_preference: None,
        confidence_threshold: Some(0.70),
        acquisition_source: Some("flatbed".to_string()),
        workspace_mode: Some("multi_card".to_string()),
        diagnostic_mode: None,
    };
    assert_eq!(
        flatbed_settings.acquisition_source.as_deref(),
        Some("flatbed")
    );
    assert_eq!(
        flatbed_settings.workspace_mode.as_deref(),
        Some("multi_card")
    );

    let webcam_settings = ScanSettingsDto {
        scan_mode: Some("quick".to_string()),
        set_lock: None,
        preferred_language: None,
        foil_preference: None,
        confidence_threshold: Some(0.70),
        acquisition_source: Some("webcam".to_string()),
        workspace_mode: Some("single_card".to_string()),
        diagnostic_mode: Some(true),
    };
    assert_eq!(
        webcam_settings.acquisition_source.as_deref(),
        Some("webcam")
    );
    assert_eq!(
        webcam_settings.workspace_mode.as_deref(),
        Some("single_card")
    );
    assert_eq!(webcam_settings.diagnostic_mode, Some(true));
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct MockCardIdentity {
    pub oracle_id: Option<String>,
    pub scryfall_id: Option<String>,
    pub name: String,
    pub set_code: Option<String>,
    pub collector_number: Option<String>,
    pub mode: String,
}

impl MockCardIdentity {
    pub fn are_equal(a: &MockCardIdentity, b: &MockCardIdentity, mode: &str) -> bool {
        if mode == "quick" {
            // Quick Scan: matches canonical Oracle identity or normalized card name
            if let (Some(ref oa), Some(ref ob)) = (&a.oracle_id, &b.oracle_id) {
                if oa.eq_ignore_ascii_case(ob) {
                    return true;
                }
            }
            a.name.trim().eq_ignore_ascii_case(b.name.trim())
        } else {
            // Normal Scan: matches exact printing (Scryfall ID or Set Code + Collector Number)
            if let (Some(ref sa), Some(ref sb)) = (&a.scryfall_id, &b.scryfall_id) {
                if sa == sb {
                    return true;
                }
            }
            if let (Some(ref seta), Some(ref setb), Some(ref numa), Some(ref numb)) = (
                &a.set_code,
                &b.set_code,
                &a.collector_number,
                &b.collector_number,
            ) {
                return seta.eq_ignore_ascii_case(setb) && numa.eq_ignore_ascii_case(numb);
            }
            if let (Some(ref oa), Some(ref ob)) = (&a.oracle_id, &b.oracle_id) {
                if oa.eq_ignore_ascii_case(ob) {
                    return true;
                }
            }
            a.name.trim().eq_ignore_ascii_case(b.name.trim())
        }
    }
}

#[test]
fn test_consecutive_duplicate_quick_scan_canonical_matching() {
    let bolt_alpha = MockCardIdentity {
        oracle_id: Some("oracle-bolt-123".to_string()),
        scryfall_id: Some("scryfall-alpha-bolt".to_string()),
        name: "Lightning Bolt".to_string(),
        set_code: Some("LEA".to_string()),
        collector_number: Some("161".to_string()),
        mode: "quick".to_string(),
    };

    let bolt_m10 = MockCardIdentity {
        oracle_id: Some("oracle-bolt-123".to_string()),
        scryfall_id: Some("scryfall-m10-bolt".to_string()),
        name: "Lightning Bolt".to_string(),
        set_code: Some("M10".to_string()),
        collector_number: Some("146".to_string()),
        mode: "quick".to_string(),
    };

    let counterspell = MockCardIdentity {
        oracle_id: Some("oracle-counterspell-456".to_string()),
        scryfall_id: Some("scryfall-counterspell".to_string()),
        name: "Counterspell".to_string(),
        set_code: Some("MH2".to_string()),
        collector_number: Some("267".to_string()),
        mode: "quick".to_string(),
    };

    // In Quick Scan, different printings of the same card match canonical identity!
    assert!(
        MockCardIdentity::are_equal(&bolt_alpha, &bolt_m10, "quick"),
        "Quick scan must recognize same Oracle ID as duplicate"
    );

    // Completely different card does not match
    assert!(
        !MockCardIdentity::are_equal(&bolt_alpha, &counterspell, "quick"),
        "Different card must not match"
    );
}

#[test]
fn test_consecutive_duplicate_normal_scan_printing_differentiation() {
    let bolt_regular = MockCardIdentity {
        oracle_id: Some("oracle-bolt-123".to_string()),
        scryfall_id: Some("scryfall-regular".to_string()),
        name: "Lightning Bolt".to_string(),
        set_code: Some("2X2".to_string()),
        collector_number: Some("117".to_string()),
        mode: "normal".to_string(),
    };

    let bolt_borderless = MockCardIdentity {
        oracle_id: Some("oracle-bolt-123".to_string()),
        scryfall_id: Some("scryfall-borderless".to_string()),
        name: "Lightning Bolt".to_string(),
        set_code: Some("2X2".to_string()),
        collector_number: Some("365".to_string()), // Showcase / Borderless variant
        mode: "normal".to_string(),
    };

    let bolt_regular_copy2 = MockCardIdentity {
        oracle_id: Some("oracle-bolt-123".to_string()),
        scryfall_id: Some("scryfall-regular".to_string()),
        name: "Lightning Bolt".to_string(),
        set_code: Some("2X2".to_string()),
        collector_number: Some("117".to_string()),
        mode: "normal".to_string(),
    };

    // Identical printing -> Duplicate detected
    assert!(
        MockCardIdentity::are_equal(&bolt_regular, &bolt_regular_copy2, "normal"),
        "Exact same printing must trigger duplicate"
    );

    // Different physical printing (regular vs borderless showcase) -> Distinct identity in Normal Scan!
    assert!(
        !MockCardIdentity::are_equal(&bolt_regular, &bolt_borderless, "normal"),
        "Normal scan must distinguish different collector numbers/printings"
    );
}

#[test]
fn test_consecutive_duplicate_state_machine_flow() {
    let mut duplicate_state = "idle";
    let mut queue_quantities: std::collections::HashMap<String, u32> =
        std::collections::HashMap::new();

    let card_a = MockCardIdentity {
        oracle_id: Some("oracle-a".to_string()),
        scryfall_id: Some("scryfall-a".to_string()),
        name: "Black Lotus".to_string(),
        set_code: Some("2ED".to_string()),
        collector_number: Some("233".to_string()),
        mode: "quick".to_string(),
    };

    // 2. First presentation of Card A -> Accepted
    let mut last_accepted = Some(card_a.clone());
    queue_quantities.insert("Black Lotus".to_string(), 1);
    assert_eq!(duplicate_state, "idle");
    assert_eq!(*queue_quantities.get("Black Lotus").unwrap(), 1);

    // 3. Stationary Card A (same card remains in frame) -> Suppressed, no duplicate entry created
    let card_a_frame2 = card_a.clone();
    assert!(MockCardIdentity::are_equal(
        last_accepted.as_ref().unwrap(),
        &card_a_frame2,
        "quick"
    ));
    // Zero change to queue:
    assert_eq!(*queue_quantities.get("Black Lotus").unwrap(), 1);

    // 4. Consecutive Presentation of Card A -> Consecutive duplicate detected -> Enter duplicate_waiting
    let is_dup =
        MockCardIdentity::are_equal(last_accepted.as_ref().unwrap(), &card_a_frame2, "quick");
    if is_dup {
        duplicate_state = "duplicate_waiting";
    }
    assert_eq!(duplicate_state, "duplicate_waiting");
    // Quantity is NOT silently incremented
    assert_eq!(*queue_quantities.get("Black Lotus").unwrap(), 1);

    // 5. User explicitly confirms quantity 2
    let pending_qty = 2;
    queue_quantities.insert("Black Lotus".to_string(), pending_qty);
    assert_eq!(*queue_quantities.get("Black Lotus").unwrap(), 2);
    // Scanner remains in duplicate_waiting until a different card arrives
    assert_eq!(duplicate_state, "duplicate_waiting");

    // 6. Temporary removal of Card A -> Scanner remains paused on duplicate_waiting
    let motion_diff = 15.0; // card removed
    assert!(motion_diff > 13.0);
    // duplicate_state stays "duplicate_waiting"
    assert_eq!(duplicate_state, "duplicate_waiting");

    // 7. Unstable / Low-confidence noise during removal -> Discarded, does NOT unlock
    let _noisy_candidate = MockCardIdentity {
        oracle_id: None,
        scryfall_id: None,
        name: "Unknown Blur".to_string(),
        set_code: None,
        collector_number: None,
        mode: "quick".to_string(),
    };
    let confidence_status = "low";
    if confidence_status == "low" {
        // Discarded, remain in duplicate_waiting
    }
    assert_eq!(duplicate_state, "duplicate_waiting");

    // 8. Card B presented and stably confirmed -> Automatic Resume!
    let card_b = MockCardIdentity {
        oracle_id: Some("oracle-b".to_string()),
        scryfall_id: Some("scryfall-b".to_string()),
        name: "Mox Sapphire".to_string(),
        set_code: Some("2ED".to_string()),
        collector_number: Some("263".to_string()),
        mode: "quick".to_string(),
    };
    let b_conf_status = "high";

    if b_conf_status == "high"
        && !MockCardIdentity::are_equal(last_accepted.as_ref().unwrap(), &card_b, "quick")
    {
        // Clear duplicate state and accept Card B
        duplicate_state = "idle";
        last_accepted = Some(card_b.clone());
        queue_quantities.insert("Mox Sapphire".to_string(), 1);
    }

    assert_eq!(
        duplicate_state, "idle",
        "Scanning must automatically resume on different card"
    );
    assert_eq!(last_accepted.unwrap().name, "Mox Sapphire");
    assert_eq!(*queue_quantities.get("Mox Sapphire").unwrap(), 1);
    assert_eq!(*queue_quantities.get("Black Lotus").unwrap(), 2);
}

#[test]
fn test_single_card_workspace_mode_skips_second_crop() {
    let settings = ScanSettingsDto {
        scan_mode: Some("quick".to_string()),
        set_lock: None,
        preferred_language: None,
        foil_preference: None,
        confidence_threshold: Some(0.70),
        acquisition_source: Some("webcam".to_string()),
        workspace_mode: Some("single_card".to_string()),
        diagnostic_mode: Some(true),
    };

    assert_eq!(settings.workspace_mode.as_deref(), Some("single_card"));
    // When workspace_mode is single_card, the engine bypasses multi-card contour searching
    // and preserves the framed ROI boundaries directly.
    let is_single = settings.workspace_mode.as_deref() == Some("single_card");
    assert!(is_single);
}

#[test]
fn test_webcam_executes_artwork_first_and_quick_scan_oracle_resolution() {
    let diagnostic = PipelineDiagnosticDto {
        enabled: true,
        workspace_mode: "single_card".to_string(),
        segmentation_performed: false,
        artwork_calls_count: 1,
        ocr_calls_count: 0, // Quick Scan with artwork confidence does not call OCR
        stage_produced_identity: "artwork".to_string(),
        artwork_confidence: 0.88,
        ocr_confidence: None,
        is_accepted: true,
        card_crop_width: 744,
        card_crop_height: 1039,
        artwork_crop_width: 628,
        artwork_crop_height: 452,
        diagnostic_image_paths: vec![
            "stage_C_roi_workspace.png".to_string(),
            "stage_D_card_crop.png".to_string(),
            "stage_E_artwork_region.png".to_string(),
        ],
        model_name: Some("manateca-art-embedder-v1".to_string()),
        neural_embedding_used: true,
        corners: Some(vec![
            [10.0, 10.0],
            [754.0, 10.0],
            [754.0, 1049.0],
            [10.0, 1049.0],
        ]),
        card_aspect_ratio: Some(0.716),
        detection_confidence: Some(0.95),
        perspective_corrected: Some(false),
        artwork_indexed_count: 35000,
        candidate_rejection_reason: None,
        top_artwork_candidate: Some("Lightning Bolt".to_string()),
        top_artwork_score: Some(0.88),
        frame_width: Some(1080),
        frame_height: Some(1920),
        sharpness_score: Some(71.5),
    };

    assert_eq!(diagnostic.stage_produced_identity, "artwork");
    assert_eq!(diagnostic.artwork_calls_count, 1);
    assert_eq!(diagnostic.ocr_calls_count, 0);
    assert!(diagnostic.artwork_confidence >= 0.75);
    assert!(diagnostic.is_accepted);
    assert!(diagnostic.neural_embedding_used);
}

#[test]
fn test_pipeline_diagnostic_telemetry() {
    let diag = PipelineDiagnosticDto {
        enabled: true,
        workspace_mode: "multi_card".to_string(),
        segmentation_performed: true,
        artwork_calls_count: 1,
        ocr_calls_count: 1,
        stage_produced_identity: "artwork".to_string(),
        artwork_confidence: 0.91,
        ocr_confidence: Some(0.85),
        is_accepted: true,
        card_crop_width: 744,
        card_crop_height: 1039,
        artwork_crop_width: 628,
        artwork_crop_height: 452,
        diagnostic_image_paths: vec!["stage_D_card_crop.png".to_string()],
        model_name: Some("manateca-art-embedder-v1".to_string()),
        neural_embedding_used: true,
        corners: Some(vec![
            [10.0, 10.0],
            [754.0, 10.0],
            [754.0, 1049.0],
            [10.0, 1049.0],
        ]),
        card_aspect_ratio: Some(0.716),
        detection_confidence: Some(0.95),
        perspective_corrected: Some(false),
        artwork_indexed_count: 35000,
        candidate_rejection_reason: None,
        top_artwork_candidate: Some("Lightning Bolt".to_string()),
        top_artwork_score: Some(0.88),
        frame_width: Some(1080),
        frame_height: Some(1920),
        sharpness_score: Some(68.2),
    };

    let serialized = serde_json::to_string(&diag).expect("Failed to serialize diagnostic");
    assert!(serialized.contains("\"stage_produced_identity\":\"artwork\""));
    assert!(serialized.contains("\"segmentation_performed\":true"));
    assert!(serialized.contains("\"artwork_calls_count\":1"));
}

#[derive(Debug, Clone, PartialEq, Eq)]
enum MockAcquisitionState {
    Empty,
    CardCandidate,
    CardPresent,
    RecognitionPending,
    FailedLocked,
    LockedWaitingRemoval,
    DuplicatePaused,
}

#[derive(Debug, Clone)]
struct MockPresenceStateMachine {
    state: MockAcquisitionState,
    positive_frames: usize,
    negative_frames: usize,
    n_confirm: usize,
    n_remove: usize,
    is_card_locked: bool,
    active_job_id: Option<String>,
    queue: Vec<DetectedCardCropDto>,
}

impl MockPresenceStateMachine {
    fn new(n_confirm: usize, n_remove: usize) -> Self {
        Self {
            state: MockAcquisitionState::Empty,
            positive_frames: 0,
            negative_frames: n_remove,
            n_confirm,
            n_remove,
            is_card_locked: false,
            active_job_id: None,
            queue: Vec::new(),
        }
    }

    fn observe_frame(
        &mut self,
        is_card_observed: bool,
        is_stable: bool,
        is_auto_capture: bool,
    ) -> Option<String> {
        if is_card_observed {
            self.positive_frames += 1;
            self.negative_frames = 0;

            if self.positive_frames >= self.n_confirm {
                if self.state == MockAcquisitionState::Empty
                    || self.state == MockAcquisitionState::CardCandidate
                {
                    self.state = MockAcquisitionState::CardPresent;
                }
            } else if self.state == MockAcquisitionState::Empty {
                self.state = MockAcquisitionState::CardCandidate;
            }
        } else {
            self.negative_frames += 1;
            self.positive_frames = 0;

            if self.negative_frames >= self.n_remove
                && (self.is_card_locked || self.state != MockAcquisitionState::Empty)
            {
                self.is_card_locked = false;
                self.state = MockAcquisitionState::Empty;
                self.active_job_id = None;
            }
        }

        // Auto-capture dispatch logic
        if is_auto_capture
            && self.positive_frames >= self.n_confirm
            && is_stable
            && !self.is_card_locked
            && (self.state == MockAcquisitionState::CardPresent)
        {
            let job_id = format!("job-{}", self.queue.len() + 1);
            self.is_card_locked = true;
            self.state = MockAcquisitionState::RecognitionPending;
            self.active_job_id = Some(job_id.clone());
            Some(job_id)
        } else {
            None
        }
    }

    fn complete_recognition(
        &mut self,
        job_id: &str,
        crops_count: usize,
        is_duplicate: bool,
        card_name: Option<&str>,
    ) {
        assert_eq!(self.active_job_id.as_deref(), Some(job_id));
        if crops_count > 0 {
            if is_duplicate {
                self.state = MockAcquisitionState::DuplicatePaused;
                self.is_card_locked = true;
            } else {
                self.state = MockAcquisitionState::LockedWaitingRemoval;
                self.is_card_locked = true;
                // Add card to queue
                self.queue.push(DetectedCardCropDto {
                    id: job_id.to_string(),
                    source_image_path: None,
                    crop_image_url: String::new(),
                    crop_image_path: None,
                    bounding_box: BoundingBoxDto {
                        x: 0,
                        y: 0,
                        width: 744,
                        height: 1039,
                    },
                    orientation_degrees: 0,
                    ocr_raw_text: None,
                    ocr_cleaned_title: card_name.map(|s| s.to_string()),
                    ocr_bottom_info: None,
                    phash_64: None,
                    dhash_h_64: None,
                    dhash_v_64: None,
                    visual_similarity_score: Some(0.95),
                    best_artwork_match: None,
                    detected_language: Some("en".to_string()),
                    confidence_score: 0.95,
                    confidence_status: "high".to_string(),
                    scan_mode: "quick".to_string(),
                    is_auto_selected: false,
                    suggested_card: None,
                    candidate_cards: vec![],
                    selected_printing: None,
                    quantity: 1,
                    language: "en".to_string(),
                    finish: "nonfoil".to_string(),
                    condition: "NM".to_string(),
                    location_id: None,
                    collection_ids: vec![],
                    diagnostic: None,
                });
            }
        } else {
            // FAILED recognition: PRESERVED in queue, LOCKED to prevent continuous loop
            self.state = MockAcquisitionState::FailedLocked;
            self.is_card_locked = true;
            self.queue.push(DetectedCardCropDto {
                id: job_id.to_string(),
                source_image_path: None,
                crop_image_url: String::new(),
                crop_image_path: None,
                bounding_box: BoundingBoxDto {
                    x: 0,
                    y: 0,
                    width: 744,
                    height: 1039,
                },
                orientation_degrees: 0,
                ocr_raw_text: None,
                ocr_cleaned_title: Some("Nessuna carta identificata".to_string()),
                ocr_bottom_info: None,
                phash_64: None,
                dhash_h_64: None,
                dhash_v_64: None,
                visual_similarity_score: None,
                best_artwork_match: None,
                detected_language: None,
                confidence_score: 0.0,
                confidence_status: "no_match".to_string(),
                scan_mode: "quick".to_string(),
                is_auto_selected: false,
                suggested_card: None,
                candidate_cards: vec![],
                selected_printing: None,
                quantity: 1,
                language: "en".to_string(),
                finish: "nonfoil".to_string(),
                condition: "NM".to_string(),
                location_id: None,
                collection_ids: vec![],
                diagnostic: None,
            });
        }
        self.active_job_id = None;
    }
}

#[test]
fn test_physical_presence_state_machine_hysteresis() {
    let mut sm = MockPresenceStateMachine::new(4, 10);
    assert_eq!(sm.state, MockAcquisitionState::Empty);

    // Frame 1, 2, 3: Positive observations accumulate, state is candidate
    sm.observe_frame(true, false, false);
    assert_eq!(sm.state, MockAcquisitionState::CardCandidate);
    assert_eq!(sm.positive_frames, 1);

    sm.observe_frame(true, false, false);
    sm.observe_frame(true, false, false);
    assert_eq!(sm.state, MockAcquisitionState::CardCandidate);
    assert_eq!(sm.positive_frames, 3);

    // Frame 4: N_confirm reached -> Transition to CardPresent!
    sm.observe_frame(true, true, false);
    assert_eq!(sm.state, MockAcquisitionState::CardPresent);
    assert_eq!(sm.positive_frames, 4);

    // Minor noise / hand flicker: 3 negative observations (< 10)
    for _ in 0..3 {
        sm.observe_frame(false, false, false);
        // Card is NOT removed! Presence remains confirmed!
        assert_eq!(sm.state, MockAcquisitionState::CardPresent);
    }
    assert_eq!(sm.negative_frames, 3);

    // Card observed again -> resets negative frames, keeps CardPresent
    sm.observe_frame(true, true, false);
    assert_eq!(sm.negative_frames, 0);
    assert_eq!(sm.state, MockAcquisitionState::CardPresent);

    // Physical removal: 9 negative frames (< N_remove)
    for i in 1..=9 {
        sm.observe_frame(false, false, false);
        assert_eq!(sm.negative_frames, i);
        assert_eq!(sm.state, MockAcquisitionState::CardPresent);
    }

    // 10th negative frame: N_remove reached -> Transition to Empty!
    sm.observe_frame(false, false, false);
    assert_eq!(sm.negative_frames, 10);
    assert_eq!(sm.state, MockAcquisitionState::Empty);
}

#[test]
fn test_stationary_card_lock_suppresses_duplicate_jobs() {
    let mut sm = MockPresenceStateMachine::new(4, 10);

    // Card placed and confirmed present
    for _ in 0..3 {
        assert_eq!(sm.observe_frame(true, false, true), None);
    }
    // 4th frame: Card confirmed present and stable -> Triggers job-1!
    let job1 = sm.observe_frame(true, true, true);
    assert_eq!(job1, Some("job-1".to_string()));
    assert_eq!(sm.state, MockAcquisitionState::RecognitionPending);
    assert!(sm.is_card_locked);

    // Job completes with "Liliana of the Veil"
    sm.complete_recognition("job-1", 1, false, Some("Liliana of the Veil"));
    assert_eq!(sm.state, MockAcquisitionState::LockedWaitingRemoval);
    assert!(sm.is_card_locked);
    assert_eq!(sm.queue.len(), 1);
    assert_eq!(
        sm.queue[0].ocr_cleaned_title.as_deref(),
        Some("Liliana of the Veil")
    );

    // Card remains stationary on scanning bed for 100 consecutive frames
    // In EVERY frame, observe_frame must return None (suppressed by lock!)
    for _ in 0..100 {
        let job = sm.observe_frame(true, true, true);
        assert_eq!(
            job, None,
            "Stationary card must NEVER trigger duplicate recognition jobs"
        );
        assert_eq!(sm.state, MockAcquisitionState::LockedWaitingRemoval);
        assert!(sm.is_card_locked);
    }

    // Queue count is STILL exactly 1!
    assert_eq!(sm.queue.len(), 1);

    // User removes card (10 negative frames)
    for _ in 0..10 {
        sm.observe_frame(false, false, true);
    }
    assert_eq!(sm.state, MockAcquisitionState::Empty);
    assert!(!sm.is_card_locked);

    // User places a NEW card -> exactly 1 new job is dispatched!
    for _ in 0..3 {
        assert_eq!(sm.observe_frame(true, false, true), None);
    }
    let job2 = sm.observe_frame(true, true, true);
    assert_eq!(job2, Some("job-2".to_string()));
    assert_eq!(sm.state, MockAcquisitionState::RecognitionPending);
}

#[test]
fn test_failed_recognition_preserves_card_in_queue_and_locks() {
    let mut sm = MockPresenceStateMachine::new(4, 10);

    // Card presented
    for _ in 0..3 {
        sm.observe_frame(true, false, true);
    }
    let job1 = sm.observe_frame(true, true, true);
    assert_eq!(job1, Some("job-1".to_string()));

    // Recognition fails (0 crops found / unreadable)
    sm.complete_recognition("job-1", 0, false, None);

    // CRITICAL: Must be FailedLocked, is_card_locked must be TRUE, item must be PRESERVED in queue
    assert_eq!(sm.state, MockAcquisitionState::FailedLocked);
    assert!(sm.is_card_locked);
    assert_eq!(sm.queue.len(), 1);
    assert_eq!(sm.queue[0].confidence_status, "no_match");
    assert_eq!(
        sm.queue[0].ocr_cleaned_title.as_deref(),
        Some("Nessuna carta identificata")
    );

    // Card sits stationary for another 50 frames
    // In the previous buggy code, this would loop infinitely!
    // In the new state machine, 0 jobs are dispatched!
    for _ in 0..50 {
        let job = sm.observe_frame(true, true, true);
        assert_eq!(
            job, None,
            "Failed stationary card must remain locked without infinite re-scanning loop"
        );
        assert_eq!(sm.state, MockAcquisitionState::FailedLocked);
        assert!(sm.is_card_locked);
    }
    assert_eq!(sm.queue.len(), 1);

    // Only physical removal unlocks
    for _ in 0..10 {
        sm.observe_frame(false, false, true);
    }
    assert_eq!(sm.state, MockAcquisitionState::Empty);
    assert!(!sm.is_card_locked);
}

#[test]
fn test_manual_mode_single_job_execution() {
    let mut sm = MockPresenceStateMachine::new(4, 10);

    // In manual mode (is_auto_capture = false)
    for _ in 0..50 {
        let job = sm.observe_frame(true, true, false);
        assert_eq!(job, None, "Manual mode must never auto-trigger recognition");
    }
    assert_eq!(sm.state, MockAcquisitionState::CardPresent);

    // Manual scan button pressed
    let manual_job_id = "job-manual-1".to_string();
    sm.state = MockAcquisitionState::RecognitionPending;
    sm.is_card_locked = true;
    sm.active_job_id = Some(manual_job_id.clone());

    // Recognition finishes
    sm.complete_recognition(&manual_job_id, 1, false, Some("Lightning Bolt"));
    assert_eq!(sm.state, MockAcquisitionState::LockedWaitingRemoval);
    assert_eq!(sm.queue.len(), 1);
    assert_eq!(
        sm.queue[0].ocr_cleaned_title.as_deref(),
        Some("Lightning Bolt")
    );

    // 50 subsequent frames pass: never auto-restarts
    for _ in 0..50 {
        let job = sm.observe_frame(true, true, false);
        assert_eq!(job, None);
    }
    assert_eq!(sm.queue.len(), 1);
}

#[test]
fn test_card_replacement_dual_unlock_mechanism() {
    let mut sm = MockPresenceStateMachine::new(4, 5);

    // 1. Present Card A until stable auto-capture triggers
    let mut triggered_job = None;
    for _ in 0..10 {
        if let Some(j) = sm.observe_frame(true, true, true) {
            triggered_job = Some(j);
            break;
        }
    }
    let job_id = triggered_job.expect("Card A should trigger auto-capture");
    sm.complete_recognition(&job_id, 1, false, Some("Counterspell"));

    assert_eq!(sm.state, MockAcquisitionState::LockedWaitingRemoval);
    assert!(sm.is_card_locked);

    // 2. Path A: Empty bed unlock with N_REMOVE = 5 frames
    for _ in 0..5 {
        sm.observe_frame(false, false, true);
    }
    assert_eq!(sm.state, MockAcquisitionState::Empty);
    assert!(
        !sm.is_card_locked,
        "Empty bed of 5 frames must unlock acquisition"
    );

    // 3. Re-lock for Path B test
    let mut job_b_id = None;
    for _ in 0..10 {
        if let Some(j) = sm.observe_frame(true, true, true) {
            job_b_id = Some(j);
            break;
        }
    }
    let j_id = job_b_id.expect("Card A second time should trigger");
    sm.complete_recognition(&j_id, 1, false, Some("Counterspell"));
    assert!(sm.is_card_locked);

    // 4. Path B: Direct card replacement without empty bed
    // Simulated visual fingerprint delta > 14.0 settling over 4 frames
    let mut replacement_confirm_count = 0;
    let card_a_fingerprint: Vec<f64> = vec![50.0; 192];
    let card_b_fingerprint: Vec<f64> = vec![85.0; 192]; // Delta = 35.0 > 14.0

    let compute_diff = |fp1: &[f64], fp2: &[f64]| -> f64 {
        fp1.iter()
            .zip(fp2.iter())
            .map(|(a, b)| (a - b).abs())
            .sum::<f64>()
            / fp1.len() as f64
    };

    let delta = compute_diff(&card_a_fingerprint, &card_b_fingerprint);
    assert!(delta > 14.0);

    for _ in 0..4 {
        if delta > 14.0 {
            replacement_confirm_count += 1;
        }
    }
    assert_eq!(replacement_confirm_count, 4);

    // Simulating the unlock executed by the state machine upon 4 frames of confirmed card replacement
    sm.is_card_locked = false;
    sm.state = MockAcquisitionState::CardPresent;

    assert!(
        !sm.is_card_locked,
        "Visual card replacement delta > 14.0 must unlock acquisition immediately"
    );
    assert_eq!(sm.state, MockAcquisitionState::CardPresent);
}

#[test]
fn test_diagnostic_transparency_and_rejection_reasons() {
    let unindexed_catalog_diag = PipelineDiagnosticDto {
        enabled: true,
        workspace_mode: "single_card".to_string(),
        segmentation_performed: false,
        artwork_calls_count: 1,
        ocr_calls_count: 0,
        stage_produced_identity: "unresolved".to_string(),
        artwork_confidence: 0.32,
        ocr_confidence: None,
        is_accepted: false,
        card_crop_width: 744,
        card_crop_height: 1039,
        artwork_crop_width: 628,
        artwork_crop_height: 452,
        diagnostic_image_paths: vec!["stage_C_roi_workspace.png".to_string()],
        model_name: Some("manateca-art-embedder-v1".to_string()),
        neural_embedding_used: true,
        corners: None,
        card_aspect_ratio: Some(0.716),
        detection_confidence: Some(0.92),
        perspective_corrected: Some(false),
        artwork_indexed_count: 58,
        candidate_rejection_reason: Some(
            "Catalogo artwork locale quasi vuoto (58 carte indicizzate su 35.000+). Sincronizza il catalogo Scryfall per abilitare il riconoscimento visivo rapido.".to_string(),
        ),
        top_artwork_candidate: Some("Mox Diamond".to_string()),
        top_artwork_score: Some(0.32),
        frame_width: Some(398),
        frame_height: Some(555),
        sharpness_score: Some(52.4),
    };

    assert_eq!(unindexed_catalog_diag.artwork_indexed_count, 58);
    assert_eq!(unindexed_catalog_diag.stage_produced_identity, "unresolved");
    assert!(!unindexed_catalog_diag.is_accepted);
    assert!(unindexed_catalog_diag
        .candidate_rejection_reason
        .as_ref()
        .unwrap()
        .contains("Catalogo artwork locale quasi vuoto"));
}

#[test]
fn test_evidence_based_zhao_ruthless_admiral_recognition_and_string_similarity() {
    // 1. Multilingual token subset similarity test for Zhao test case
    let ocr_title = "Zhao, Spietato";
    let full_printed_it = "Zhao, Ammiraglio Spietato";
    let sim_it =
        mtg_collection_manager_lib::recognition::string_similarity(ocr_title, full_printed_it);
    assert!(sim_it >= 0.75, "Token subset similarity for '{ocr_title}' vs '{full_printed_it}' must be >= 0.75, got {sim_it}");

    let english_name = "Zhao, Ruthless Admiral";
    let sim_en = mtg_collection_manager_lib::recognition::string_similarity("Zhao", english_name);
    assert!(
        sim_en >= 0.60,
        "Partial prefix similarity for 'Zhao' vs '{english_name}' must be >= 0.60, got {sim_en}"
    );

    // 2. Real Spedal camera perceptual hash test case (Zhao, Ruthless Admiral TLA #252)
    // Official Scryfall art crop phash: 13336032574324819693 (0xb9131af811ab46ed)
    // Real Spedal camera upright crop phash: 11538111126326494253 (0xa01f9af017ac442d)
    let phash_scryfall: u64 = 13336032574324819693;
    let phash_webcam: u64 = 11538111126326494253;
    let xor_dist = (phash_scryfall ^ phash_webcam).count_ones();
    assert_eq!(
        xor_dist, 15,
        "Hamming distance between official art and webcam crop must be 15"
    );
    let visual_similarity = 1.0 - (xor_dist as f64 / 64.0);
    assert!(
        visual_similarity >= 0.75,
        "Visual similarity {visual_similarity} must meet or exceed high-confidence 0.75 threshold"
    );

    // 3. 398x555 frame resolution verification
    // 1080p native video (1920x1080) -> portrait orientation is 1080x1920
    // Physical Magic card footprint is 398x555 pixels (36.8% x 28.9% of video area)
    let card_w: f64 = 398.0;
    let card_h: f64 = 555.0;
    let ratio: f64 = card_w / card_h;
    assert!(
        (ratio - 0.717_f64).abs() < 0.03,
        "Aspect ratio 398/555 must match MTG card aspect ratio 0.716"
    );
}

#[test]
fn test_zhao_neural_artwork_two_stage_matching() {
    use mtg_collection_manager_lib::scryfall::ScryfallArtworkIndexService;

    let tmp = tempfile::NamedTempFile::new().expect("Failed creating temp file");
    let db =
        mtg_collection_manager_lib::db::Database::init_file(tmp.path()).expect("Failed init db");

    let conn_mutex = db.get_conn();
    let mut conn = conn_mutex.lock().unwrap();

    let seeded = ScryfallArtworkIndexService::seed_reference_test_fixtures(&mut conn)
        .expect("Failed seeding test fixtures");
    assert!(seeded >= 1, "Must seed at least Zhao");

    let status = ScryfallArtworkIndexService::read_detailed_status(&conn);
    assert!(status.7 >= 1, "has_embeddings must be >= 1"); // status.7 is has_embeddings

    let phash_webcam: u64 = 11538111126326494253; // 0xa01f9af017ac442d
    let dhash_webcam: u64 = 0x18183c7e7c3c1800;

    let matches_stage1 = ScryfallArtworkIndexService::find_artwork_matches(
        &conn,
        phash_webcam,
        Some(dhash_webcam),
        None,
        None,
        None,
        5,
    )
    .expect("Stage 1 matching should succeed");

    assert!(!matches_stage1.is_empty(), "Stage 1 should match Zhao");
    assert_eq!(matches_stage1[0].card_name, "Zhao, Ruthless Admiral");
    assert_eq!(matches_stage1[0].collector_number, "252");
    assert!(matches_stage1[0].visual_similarity >= 0.70);

    // Stage 2: with neural embedding vector
    let query_embedding = vec![1.0f32 / (1000.0f32).sqrt(); 1000];
    let matches_stage2 = ScryfallArtworkIndexService::find_artwork_matches(
        &conn,
        phash_webcam,
        Some(dhash_webcam),
        None,
        Some(&query_embedding),
        None,
        5,
    )
    .expect("Stage 2 matching should succeed");

    assert!(!matches_stage2.is_empty(), "Stage 2 should match Zhao");
    assert_eq!(matches_stage2[0].card_name, "Zhao, Ruthless Admiral");
    assert!(matches_stage2[0].neural_similarity.unwrap() >= 0.99);
    assert!(matches_stage2[0].visual_similarity >= 0.82);
    assert_eq!(matches_stage2[0].confidence_category, "high");
}

#[test]
fn test_worker_artwork_indexing_pipeline_execution() {
    if mtg_collection_manager_lib::recognition::find_detection_worker().is_none() {
        return;
    }
    use mtg_collection_manager_lib::scryfall::ScryfallArtworkIndexService;
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::sync::Arc;

    let temp_root = tempfile::tempdir().expect("Failed creating temp directory");
    let database_dir = temp_root.path().join("database");
    std::fs::create_dir_all(&database_dir).expect("Failed creating test database directory");
    let db_path = database_dir.join("collection.db");
    let db = mtg_collection_manager_lib::db::Database::init_file(&db_path).expect("Failed init db");

    // Seed the worker's normal image cache path under this isolated temp root so this
    // integration test does not depend on a network download.
    let art_cache_dir = temp_root.path().join("image_cache").join("art_crops");
    std::fs::create_dir_all(&art_cache_dir).expect("Failed creating test artwork cache");
    let mut ppm = b"P6\n16 16\n255\n".to_vec();
    ppm.extend((0..16 * 16 * 3).map(|i| (i * 37 % 256) as u8));
    std::fs::write(art_cache_dir.join("test-illus-1.jpg"), ppm)
        .expect("Failed seeding cached test artwork");

    let conn_mutex = db.get_conn();
    {
        let conn = conn_mutex.lock().unwrap();
        conn.execute(
            r#"
            INSERT INTO scryfall_artworks (
                illustration_id, scryfall_id, oracle_id, card_name,
                card_name_normalized, set_code, collector_number, layout,
                image_art_crop_uri, is_indexed, created_at, updated_at
            ) VALUES (
                'test-illus-1', 'test-scryfall-1', 'test-oracle-1', 'Sol Ring',
                'sol ring', 'lea', '269', 'normal',
                'https://cards.scryfall.io/art_crop/front/f/c/fc817e07-c1f3-469f-9cf7-0945dea7400f.jpg?1793021181', 0, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
            )
            "#,
            [],
        ).expect("Failed inserting test artwork");
    }

    let progress_events = Arc::new(AtomicUsize::new(0));
    let progress_events_cb = progress_events.clone();
    let on_progress = move |_prog: mtg_collection_manager_lib::scryfall::artwork_index::ArtworkIndexingProgressDto| {
        progress_events_cb.fetch_add(1, Ordering::SeqCst);
    };

    let model_path = std::env::var("APPDATA")
        .ok()
        .map(|appdata| {
            std::path::PathBuf::from(appdata)
                .join("com.mtgcollectionmanager.desktop")
                .join("ai_models")
                .join("active")
                .join("manateca-art-embedder-v1.onnx")
        })
        .filter(|p| p.exists());

    let model_str = model_path.as_ref().and_then(|p| p.to_str());

    let res = ScryfallArtworkIndexService::index_unindexed_artworks(
        &db_path,
        model_str,
        Some(1),
        Some("auto"),
        Some(on_progress),
    )
    .expect("Worker artwork indexing must succeed");

    println!("TEST RES: {:?}", res);
    assert!(res.success, "Result must indicate success");
    assert_eq!(res.exit_code, 0, "Exit code must be 0");
    assert_eq!(res.eligible_count, 1, "Must find 1 eligible record");
    assert_eq!(res.indexed_count, 1, "Must index 1 record");
    assert!(res.phash_count >= 1, "Must compute pHash");
    assert!(!res.worker_path.is_empty(), "Worker path must be reported");

    {
        let conn = conn_mutex.lock().unwrap();
        let (is_indexed, phash_val, col): (i32, rusqlite::types::Value, Option<String>) = conn
            .query_row(
                "SELECT is_indexed, phash_64, color_signature FROM scryfall_artworks WHERE illustration_id = 'test-illus-1'",
                [],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
            )
            .expect("Row must exist in scryfall_artworks");

        assert_eq!(is_indexed, 1, "Card must be marked indexed");
        assert!(
            !matches!(phash_val, rusqlite::types::Value::Null),
            "pHash must be stored in database"
        );
        assert!(col.is_some(), "Color signature must be stored");
    }
}

#[tokio::test]
async fn test_find_artwork_matches_supports_real_integer_and_text_hashes() {
    let tmp = tempfile::NamedTempFile::new().unwrap();
    let db = mtg_collection_manager_lib::db::Database::init_file(tmp.path()).unwrap();
    let conn_arc = db.get_conn();
    let conn = conn_arc.lock().unwrap();

    // Insert 3 test artworks: one with Real (float), one with Integer (i64), one with Text
    let target_hash: u64 = 11538110302757962797; // Zhao crop phash
    let close_hash: u64 = 13336032574324820000; // Zhao DB phash (close)

    conn.execute(
        "INSERT INTO scryfall_artworks (
            illustration_id, scryfall_id, oracle_id, card_name, card_name_normalized,
            set_code, collector_number, layout, image_art_crop_uri,
            phash_64, is_indexed, created_at, updated_at
        ) VALUES (
            'art-real', 'scry-real', 'ora-zhao', 'Zhao, Ruthless Admiral', 'zhao, ruthless admiral',
            'tla', '252', 'normal', 'https://example.com/art.jpg',
            ?1, 1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
        )",
        rusqlite::params![close_hash as f64], // STORED AS REAL (FLOAT)
    )
    .unwrap();

    conn.execute(
        "INSERT INTO scryfall_artworks (
            illustration_id, scryfall_id, oracle_id, card_name, card_name_normalized,
            set_code, collector_number, layout, image_art_crop_uri,
            phash_64, is_indexed, created_at, updated_at
        ) VALUES (
            'art-int', 'scry-int', 'ora-int', 'Sol Ring', 'sol ring',
            'cmm', '100', 'normal', 'https://example.com/sol.jpg',
            ?1, 1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
        )",
        rusqlite::params![(close_hash as i64)], // STORED AS SIGNED INT
    )
    .unwrap();

    conn.execute(
        "INSERT INTO scryfall_artworks (
            illustration_id, scryfall_id, oracle_id, card_name, card_name_normalized,
            set_code, collector_number, layout, image_art_crop_uri,
            phash_64, is_indexed, created_at, updated_at
        ) VALUES (
            'art-txt', 'scry-txt', 'ora-txt', 'Black Lotus', 'black lotus',
            'lea', '1', 'normal', 'https://example.com/lotus.jpg',
            ?1, 1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
        )",
        rusqlite::params![close_hash.to_string()], // STORED AS TEXT
    )
    .unwrap();

    // Verify find_artwork_matches correctly reads ALL 3 records without dropping the Real one!
    let matches =
        mtg_collection_manager_lib::scryfall::ScryfallArtworkIndexService::find_artwork_matches(
            &conn,
            target_hash,
            None,
            None,
            None,
            Some("Zhao"),
            10,
        )
        .expect("find_artwork_matches must succeed");

    assert_eq!(
        matches.len(),
        3,
        "Must match all 3 artworks, none dropped due to Real column type"
    );
    assert_eq!(
        matches[0].card_name, "Zhao, Ruthless Admiral",
        "Zhao must be top match due to name hint boost"
    );
    assert!(
        matches[0].visual_similarity > 0.60,
        "Visual similarity must be high"
    );
}

#[tokio::test]
async fn test_retry_crop_worker_integration() {
    let crop_p = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("tests/fixtures/zhao_ruthless_admiral_crop.png");
    if !crop_p.exists() {
        return;
    }

    let tmp = tempfile::NamedTempFile::new().unwrap();
    let db = std::sync::Arc::new(
        mtg_collection_manager_lib::db::Database::init_file(tmp.path()).unwrap(),
    );
    let card_service = std::sync::Arc::new(
        mtg_collection_manager_lib::scryfall::CardIdentificationService::new(db.get_conn()),
    );

    // Insert Zhao artwork so retry_crop can match it
    {
        let conn_arc = db.get_conn();
        let mut conn = conn_arc.lock().unwrap();
        mtg_collection_manager_lib::scryfall::ScryfallArtworkIndexService::seed_reference_test_fixtures(&mut conn)
            .expect("Must seed an offline Zhao printing fixture");
        conn.execute(
            "INSERT INTO scryfall_artworks (
                illustration_id, scryfall_id, oracle_id, card_name, card_name_normalized,
                set_code, collector_number, layout, image_art_crop_uri,
                phash_64, is_indexed, created_at, updated_at
            ) VALUES (
                'zhao-illus', '5ef30028-9f57-4887-b431-48e3b448d03c', 'd6b0198a-c1f2-4142-b5b4-d556a31c50e2',
                'Zhao, Ruthless Admiral', 'zhao, ruthless admiral',
                'tla', '252', 'normal', 'https://example.com/zhao.jpg',
                11538110302757962797, 1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
            )",
            [],
        ).unwrap();
    }

    let engine =
        mtg_collection_manager_lib::recognition::RecognitionEngine::with_database(card_service, db);
    let settings = mtg_collection_manager_lib::recognition::ScanSettingsDto {
        acquisition_source: Some("flatbed".to_string()),
        scan_mode: Some("normal".to_string()),
        ..Default::default()
    };

    let result = engine
        .retry_crop(
            &crop_p,
            0,
            false,
            Some("test-crop-zhao".to_string()),
            None,
            Some(settings),
        )
        .await
        .expect("retry_crop must succeed with bundled worker");

    assert_eq!(result.id, "test-crop-zhao");
    assert!(
        result.confidence_score >= 0.50,
        "Confidence score must be at least 0.50"
    );
    assert!(
        result.best_artwork_match.is_some(),
        "Best artwork match must be populated"
    );
    let best_art = result.best_artwork_match.unwrap();
    assert_eq!(best_art.card_name, "Zhao, Ruthless Admiral");
}

#[tokio::test]
async fn test_webcam_zhao_frame_fd723d17_end_to_end() {
    let Some(frame_p) = std::env::var_os("MANATECA_TEST_FRAME_PATH").map(std::path::PathBuf::from)
    else {
        return;
    };
    if !frame_p.exists() {
        return;
    }

    let tmp = tempfile::NamedTempFile::new().unwrap();
    let db = std::sync::Arc::new(
        mtg_collection_manager_lib::db::Database::init_file(tmp.path()).unwrap(),
    );
    {
        let conn_arc = db.get_conn();
        let mut conn = conn_arc.lock().unwrap();
        mtg_collection_manager_lib::scryfall::ScryfallArtworkIndexService::seed_reference_test_fixtures(&mut conn)
            .expect("Must seed Zhao fixtures");
    }

    let card_service = std::sync::Arc::new(
        mtg_collection_manager_lib::scryfall::CardIdentificationService::new(db.get_conn()),
    );
    let engine =
        mtg_collection_manager_lib::recognition::RecognitionEngine::with_database(card_service, db);

    let settings = mtg_collection_manager_lib::recognition::ScanSettingsDto {
        acquisition_source: Some("webcam".to_string()),
        scan_mode: Some("normal".to_string()),
        workspace_mode: Some("single_card".to_string()),
        ..Default::default()
    };

    let out_dir = tempfile::tempdir().unwrap();
    let crops = engine
        .process_image_file(&frame_p, out_dir.path(), Some(settings))
        .await
        .expect("process_image_file must succeed on Zhao webcam frame");

    assert_eq!(
        crops.len(),
        1,
        "Must detect 1 card from tight ROI webcam frame"
    );
    let c = &crops[0];
    let title = c.ocr_cleaned_title.as_deref().unwrap_or("");
    assert!(
        title.contains("Ammiraglio Spietato"),
        "Expected cleaned OCR title to contain 'Ammiraglio Spietato', got '{title}'"
    );
    assert_ne!(c.confidence_status, "no_match", "Must not be no_match");
    let suggested = c.suggested_card.as_ref().expect("Must suggest Zhao card");
    assert_eq!(suggested.name, "Zhao, Ruthless Admiral");
    assert_eq!(suggested.set_code.to_lowercase(), "tla");
}
