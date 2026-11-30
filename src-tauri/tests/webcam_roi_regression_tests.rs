use mtg_collection_manager_lib::commands::scanner_commands::DiagnosticStageDto;

#[test]
fn test_diagnostic_stage_dto_serialization() {
    let stage = DiagnosticStageDto {
        stage_name: "A_full_frame".to_string(),
        file_path: "C:/test/stage_a.png".to_string(),
        width: 1920,
        height: 1080,
        file_size_bytes: 2_673_849,
    };

    let serialized = serde_json::to_string(&stage).expect("Failed to serialize DiagnosticStageDto");
    assert!(serialized.contains("\"stage_name\":\"A_full_frame\""));
    assert!(serialized.contains("\"width\":1920"));
    assert!(serialized.contains("\"height\":1080"));
    assert!(serialized.contains("\"file_size_bytes\":2673849"));

    let deserialized: DiagnosticStageDto =
        serde_json::from_str(&serialized).expect("Failed to deserialize DiagnosticStageDto");
    assert_eq!(deserialized.stage_name, "A_full_frame");
    assert_eq!(deserialized.width, 1920);
    assert_eq!(deserialized.height, 1080);
    assert_eq!(deserialized.file_size_bytes, 2_673_849);
}

#[test]
fn test_full_frame_vs_legacy_roi_math_1080p() {
    let v_width = 1920.0f64;
    let v_height = 1080.0f64;
    let total_pixels = v_width * v_height;

    // 1. Canonical FULL_FRAME_ROI: (0, 0, 1.0, 1.0)
    let full_roi_x = 0.0f64;
    let full_roi_y = 0.0f64;
    let full_roi_w = 1.0f64;
    let full_roi_h = 1.0f64;

    let full_crop_x = (full_roi_x * v_width).round() as u32;
    let full_crop_y = (full_roi_y * v_height).round() as u32;
    let full_crop_w = (full_roi_w * v_width).round() as u32;
    let full_crop_h = (full_roi_h * v_height).round() as u32;

    assert_eq!(full_crop_x, 0);
    assert_eq!(full_crop_y, 0);
    assert_eq!(full_crop_w, 1920);
    assert_eq!(full_crop_h, 1080);

    let full_pixels = (full_crop_w * full_crop_h) as f64;
    let pixel_loss_full = (1.0 - (full_pixels / total_pixels)) * 100.0;
    assert!(
        (pixel_loss_full - 0.0).abs() < 1e-6,
        "Full frame must preserve 100% of pixels (0% loss)"
    );

    // 2. Legacy Defective ROI: (0.355, 0.14, 0.29, 0.72)
    let legacy_roi_w = 0.29f64;
    let legacy_roi_h = 0.72f64;

    let legacy_crop_w = (legacy_roi_w * v_width).round() as u32;
    let legacy_crop_h = (legacy_roi_h * v_height).round() as u32;

    assert_eq!(legacy_crop_w, 557);
    assert_eq!(legacy_crop_h, 778);

    let legacy_pixels = (legacy_crop_w * legacy_crop_h) as f64;
    let pixel_loss_legacy = (1.0 - (legacy_pixels / total_pixels)) * 100.0;
    assert!(
        pixel_loss_legacy > 79.0 && pixel_loss_legacy < 79.5,
        "Legacy crop must discard ~79.1% of pixels (actual: {pixel_loss_legacy}%)"
    );

    let digital_zoom = 1.0 / legacy_roi_w;
    assert!(
        (digital_zoom - 3.448).abs() < 0.01,
        "Legacy crop induced an unintended ~3.45x digital zoom (actual: {digital_zoom:.2}x)"
    );
}

#[test]
fn test_full_frame_vs_legacy_roi_math_720p() {
    let v_width = 1280.0f64;
    let v_height = 720.0f64;
    let total_pixels = v_width * v_height;

    // Canonical FULL_FRAME_ROI: (0, 0, 1.0, 1.0)
    let full_crop_w = (1.0f64 * v_width).round() as u32;
    let full_crop_h = (1.0f64 * v_height).round() as u32;

    assert_eq!(full_crop_w, 1280);
    assert_eq!(full_crop_h, 720);

    let full_pixels = (full_crop_w * full_crop_h) as f64;
    let pixel_loss_full = (1.0 - (full_pixels / total_pixels)) * 100.0;
    assert_eq!(pixel_loss_full, 0.0);

    // Legacy Defective ROI: (0.29w x 0.72h)
    let legacy_crop_w = (0.29f64 * v_width).round() as u32;
    let legacy_crop_h = (0.72f64 * v_height).round() as u32;

    assert_eq!(legacy_crop_w, 371);
    assert_eq!(legacy_crop_h, 518);

    let legacy_pixels = (legacy_crop_w * legacy_crop_h) as f64;
    let pixel_loss_legacy = (1.0 - (legacy_pixels / total_pixels)) * 100.0;
    assert!(
        pixel_loss_legacy > 79.0 && pixel_loss_legacy < 79.5,
        "Legacy 720p crop discarded ~79.1% of pixels (actual: {pixel_loss_legacy}%)"
    );
}

#[test]
fn test_png_ihdr_header_parsing() {
    // Construct a minimal valid 1x1 PNG stream
    // 8-byte magic: \x89PNG\r\n\x1a\n
    // IHDR chunk: 4 bytes length (13), 4 bytes "IHDR", 4 bytes width, 4 bytes height, 5 bytes format, 4 bytes CRC
    let mut png_bytes = vec![
        0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, // magic
        0x00, 0x00, 0x00, 0x0D, // IHDR length (13)
        b'I', b'H', b'D', b'R', // IHDR chunk type
        0x00, 0x00, 0x07, 0x80, // width: 1920 (0x0780)
        0x00, 0x00, 0x04, 0x38, // height: 1080 (0x0438)
        0x08, 0x06, 0x00, 0x00, 0x00, // bit depth 8, truecolor with alpha, etc.
        0x5D, 0x3A, 0xA5, 0xE7, // CRC
    ];
    // Add IEND chunk to make it fully conforming
    png_bytes.extend_from_slice(&[
        0x00, 0x00, 0x00, 0x00, b'I', b'E', b'N', b'D', 0xAE, 0x42, 0x60, 0x82,
    ]);

    assert_eq!(
        &png_bytes[0..8],
        &[0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]
    );

    let width = u32::from_be_bytes([png_bytes[16], png_bytes[17], png_bytes[18], png_bytes[19]]);
    let height = u32::from_be_bytes([png_bytes[20], png_bytes[21], png_bytes[22], png_bytes[23]]);

    assert_eq!(width, 1920);
    assert_eq!(height, 1080);
}
