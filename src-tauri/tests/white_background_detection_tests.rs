use mtg_collection_manager_lib::recognition::{
    create_hidden_command, find_detection_script, get_python_runner, PythonCliOutput,
};
use std::path::PathBuf;

fn has_cv2_and_zhao_fixture() -> bool {
    let fixture = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("tests/fixtures/zhao_ruthless_admiral_crop.jpg");
    if !fixture.exists() {
        return false;
    }
    let Some(python) = get_python_runner() else {
        return false;
    };
    let mut cmd = create_hidden_command(&python.program);
    cmd.args(&python.prefix_args)
        .arg("-c")
        .arg("import cv2, numpy");
    cmd.output().is_ok_and(|o| o.status.success())
}

fn printed_card_scene(border: &str) -> (tempfile::TempDir, PathBuf) {
    let temporary = tempfile::tempdir().unwrap();
    let image = temporary.path().join("printed_card.png");
    let fixture = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("tests/fixtures/zhao_ruthless_admiral_crop.jpg");
    let code = format!(
        r#"
import cv2, numpy as np
card = cv2.imread(r'{}')
assert card is not None
if '{border}' == 'borderless':
    h, w = card.shape[:2]
    card = card[int(h*.025):int(h*.975), int(w*.025):int(w*.975)]
card = cv2.resize(card, (315, 440), interpolation=cv2.INTER_AREA)
color = {{'black': (16,16,16), 'white': (240,240,240), 'silver': (170,175,180), 'gold': (80,155,185)}}.get('{border}')
if color:
    cv2.rectangle(card, (0,0), (314,439), color, 7)
scene = np.full((720,1280,3), 195, np.uint8)
scene[140:580, 455:770] = card
scene = cv2.warpAffine(scene, cv2.getRotationMatrix2D((612,360), 6, 1), (1280,720), borderMode=cv2.BORDER_REPLICATE)
assert cv2.imwrite(r'{}', scene)
"#,
        fixture.display(),
        image.display()
    );
    let python = get_python_runner().unwrap();
    let mut command = create_hidden_command(&python.program);
    command.args(&python.prefix_args).arg("-c").arg(code);
    let output = command.output().unwrap();
    assert!(
        output.status.success(),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
    (temporary, image)
}

#[test]
fn test_real_spedal_1080p_frame_detection() {
    let python = get_python_runner().expect("Python runner must be available");
    let script = find_detection_script().expect("Detection script must be available");

    let real_img = std::env::var_os("MANATECA_TEST_SPEDAL_FRAME")
        .map(PathBuf::from)
        .unwrap_or_else(|| {
            PathBuf::from(env!("CARGO_MANIFEST_DIR"))
                .parent()
                .unwrap()
                .join("scratch")
                .join("forensic_investigation")
                .join("spedal_stage1_raw_camera_frame.png")
        });
    if !real_img.exists() {
        return; // Skip if scratch file missing in CI
    }

    let temp_out = tempfile::tempdir().expect("Failed creating tempdir");
    let diag_dir = tempfile::tempdir().expect("Failed creating diagdir");

    let mut cmd = create_hidden_command(&python.program);
    for arg in &python.prefix_args {
        cmd.arg(arg);
    }
    cmd.arg(&script)
        .arg("--image")
        .arg(&real_img)
        .arg("--outdir")
        .arg(temp_out.path())
        .arg("--source")
        .arg("webcam")
        .arg("--workspace-mode")
        .arg("single_card")
        .arg("--diagnostic-dir")
        .arg(diag_dir.path());

    let output = cmd.output().expect("detect_cards.py command failed");
    assert!(
        output.status.success(),
        "Command failed with stderr: {}",
        String::from_utf8_lossy(&output.stderr)
    );

    let stdout = String::from_utf8_lossy(&output.stdout);
    let cli_res: PythonCliOutput =
        serde_json::from_str(&stdout).expect("Failed parsing Python CLI JSON output");

    assert_eq!(cli_res.status, "success");
    let cards = cli_res.cards.expect("Expected cards field in output");
    assert_eq!(
        cards.len(),
        1,
        "Exactly one card should be detected on Spedal frame"
    );

    let card = &cards[0];
    assert!(card.corners.is_some(), "Corners must be present");
    let corners = card.corners.as_ref().unwrap();
    assert_eq!(corners.len(), 4, "Must identify exactly 4 corners");

    let ratio = card
        .card_aspect_ratio
        .expect("Aspect ratio must be present");
    assert!(
        (ratio - 0.716).abs() < 0.05,
        "Card aspect ratio {ratio} must be close to MTG standard 0.716"
    );

    let conf = card
        .detection_confidence
        .expect("Detection confidence must be present");
    assert!(conf >= 0.70, "Detection confidence {conf} must be >= 70%");

    // Verify diagnostic stages generated
    assert!(diag_dir.path().join("stage_C_roi_workspace.png").exists());
    assert!(diag_dir
        .path()
        .join("stage_D_detected_overlay.png")
        .exists());
    assert!(diag_dir.path().join("stage_D_card_crop.png").exists());
    assert!(diag_dir.path().join("stage_E_artwork_region.png").exists());
}

#[test]
fn test_all_card_border_types_on_white_surface() {
    if !has_cv2_and_zhao_fixture() {
        return;
    }
    let python = get_python_runner().expect("Python runner must be available");
    let script = find_detection_script().expect("Detection script must be available");

    for border in ["black", "white", "silver", "gold", "borderless"] {
        let (_scene_directory, img_path) = printed_card_scene(border);

        let temp_out = tempfile::tempdir().expect("Failed creating tempdir");
        let mut cmd = create_hidden_command(&python.program);
        for arg in &python.prefix_args {
            cmd.arg(arg);
        }
        cmd.arg(&script)
            .arg("--image")
            .arg(&img_path)
            .arg("--outdir")
            .arg(temp_out.path())
            .arg("--source")
            .arg("webcam")
            .arg("--workspace-mode")
            .arg("single_card");

        let output = cmd.output().expect("detect_cards.py failed");
        assert!(output.status.success());

        let stdout = String::from_utf8_lossy(&output.stdout);
        let cli_res: PythonCliOutput = serde_json::from_str(&stdout).unwrap();
        assert_eq!(cli_res.status, "success");

        let cards = cli_res.cards.unwrap();
        assert_eq!(
            cards.len(),
            1,
            "Border type {border} should be detected accurately"
        );

        let card = &cards[0];
        let ratio = card.card_aspect_ratio.unwrap();
        assert!(
            (ratio - 0.716).abs() < 0.03,
            "Border {border} ratio was {ratio}"
        );
        let conf = card.detection_confidence.unwrap();
        assert!(
            conf >= 0.80,
            "Border {border} confidence was {conf}, expected >= 0.80"
        );
    }
}

#[test]
fn test_empty_white_scanning_surface_no_false_positives() {
    if !has_cv2_and_zhao_fixture() {
        return;
    }
    let python = get_python_runner().expect("Python runner must be available");
    let script = find_detection_script().expect("Detection script must be available");

    let temp_dir = tempfile::tempdir().expect("Failed creating tempdir");
    let blank_img_path = temp_dir.path().join("empty_white_surface.png");

    // Generate pure white/light grey bed using Python
    let py_gen = format!(
        "import cv2, numpy as np; img = np.full((720, 1280, 3), (185, 185, 190), dtype=np.uint8); cv2.imwrite(r'{}', img)",
        blank_img_path.display()
    );
    let mut cmd_gen = create_hidden_command(&python.program);
    for arg in &python.prefix_args {
        cmd_gen.arg(arg);
    }
    cmd_gen.arg("-c").arg(&py_gen).output().unwrap();

    let temp_out = tempfile::tempdir().expect("Failed creating tempdir");
    let mut cmd = create_hidden_command(&python.program);
    for arg in &python.prefix_args {
        cmd.arg(arg);
    }
    cmd.arg(&script)
        .arg("--image")
        .arg(&blank_img_path)
        .arg("--outdir")
        .arg(temp_out.path())
        .arg("--source")
        .arg("webcam")
        .arg("--workspace-mode")
        .arg("single_card");

    let output = cmd.output().expect("detect_cards.py command failed");
    assert!(output.status.success());

    let stdout = String::from_utf8_lossy(&output.stdout);
    let cli_res: PythonCliOutput = serde_json::from_str(&stdout).unwrap();
    assert_eq!(cli_res.status, "success");

    let cards = cli_res.cards.unwrap_or_default();
    assert_eq!(
        cards.len(),
        0,
        "Empty white surface must yield 0 card detections (no ghost crops)"
    );
}

#[test]
fn test_workspace_roi_distinguished_from_card_boundary() {
    if !has_cv2_and_zhao_fixture() {
        return;
    }
    let python = get_python_runner().expect("Python runner must be available");
    let script = find_detection_script().expect("Detection script must be available");

    // Test scene black: 1280x720, card is 315x440 in center
    let (_scene_directory, test_img) = printed_card_scene("black");

    let temp_out = tempfile::tempdir().expect("Failed creating tempdir");
    let mut cmd = create_hidden_command(&python.program);
    for arg in &python.prefix_args {
        cmd.arg(arg);
    }
    cmd.arg(&script)
        .arg("--image")
        .arg(&test_img)
        .arg("--outdir")
        .arg(temp_out.path())
        .arg("--source")
        .arg("webcam")
        .arg("--workspace-mode")
        .arg("single_card");

    let output = cmd.output().expect("detect_cards.py command failed");
    assert!(output.status.success());

    let stdout = String::from_utf8_lossy(&output.stdout);
    let cli_res: PythonCliOutput = serde_json::from_str(&stdout).unwrap();
    let cards = cli_res.cards.unwrap();
    assert_eq!(cards.len(), 1);

    let card = &cards[0];
    let bbox = &card.bounding_box;

    // Card should be isolated inside the 1280x720 scene, not matching full frame
    assert!(
        bbox.width < 500,
        "Card width {} should be around 315, not full 1280",
        bbox.width
    );
    assert!(
        bbox.height < 550,
        "Card height {} should be around 440, not full 720",
        bbox.height
    );
    assert!(bbox.x > 350, "Card should be centered (x > 350)");
    assert!(bbox.y > 80, "Card should be centered (y > 80)");
}
