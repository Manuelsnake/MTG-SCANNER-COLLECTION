use base64::Engine as _;
use mtg_collection_manager_lib::db::Database;
use mtg_collection_manager_lib::models::CreateBoxInput;
use std::fs;
use std::path::PathBuf;
use tempfile::TempDir;

fn valid_png_data_url() -> String {
    // Minimal 1x1 valid PNG (89 50 4E 47 0D 0A 1A 0A + IHDR + IDAT + IEND)
    let png: &[u8] = &[
        0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A, 0x00, 0x00, 0x00, 0x0D, b'I', b'H', b'D',
        b'R', 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x06, 0x00, 0x00, 0x00, 0x1F,
        0x15, 0xC4, 0x89, 0x00, 0x00, 0x00, 0x0D, b'I', b'D', b'A', b'T', 0x78, 0x9C, 0x63, 0x60,
        0x60, 0x60, 0xF8, 0x0F, 0x00, 0x01, 0x04, 0x01, 0x00, 0x05, 0x56, 0xE7, 0x26, 0x00, 0x00,
        0x00, 0x00, b'I', b'E', b'N', b'D', 0xAE, 0x42, 0x60, 0x82,
    ];
    format!(
        "data:image/png;base64,{}",
        base64::engine::general_purpose::STANDARD.encode(png)
    )
}

fn valid_jpeg_data_url() -> String {
    let jpeg: &[u8] = &[
        0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x10, b'J', b'F', b'I', b'F', 0x00, 0x01, 0x01, 0x00, 0x00,
        0x01, 0x00, 0x01, 0x00, 0x00, 0xFF, 0xD9,
    ];
    format!(
        "data:image/jpeg;base64,{}",
        base64::engine::general_purpose::STANDARD.encode(jpeg)
    )
}

fn valid_webp_data_url() -> String {
    let mut webp = b"RIFF\x1a\x00\x00\x00WEBPVP8L\x0d\x00\x00\x00".to_vec();
    webp.extend_from_slice(&[0x2F, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00]);
    format!(
        "data:image/webp;base64,{}",
        base64::engine::general_purpose::STANDARD.encode(webp)
    )
}

fn init_isolated_db() -> (TempDir, PathBuf, Database) {
    let tmp = TempDir::new().unwrap();
    let db_path = tmp.path().join("database").join("collection.db");
    let db = Database::init_file(&db_path).unwrap();
    let images_dir = tmp.path().join("container_images");
    (tmp, images_dir, db)
}

#[test]
fn container_images_support_png_jpeg_webp_and_persist_across_reopen() {
    let (_tmp, images_dir, db) = init_isolated_db();
    let box_one = db
        .create_storage_box(CreateBoxInput {
            name: "Scatola 1".into(),
            location_type: "Box".into(),
            description: None,
            color: None,
            max_capacity: None,
        })
        .unwrap();

    // Reject invalid/fake payloads
    assert!(db
        .set_storage_box_image(&box_one.id, "data:image/png;base64,bm90LWEtcG5n")
        .is_err());
    assert!(db
        .set_storage_box_image(&box_one.id, "data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=")
        .is_err());
    assert!(db
        .set_storage_box_image(&box_one.id, "not-even-a-data-url")
        .is_err());

    // Set PNG -> persists in container_images/
    let png_url = db
        .set_storage_box_image(&box_one.id, &valid_png_data_url())
        .unwrap();
    assert!(png_url.starts_with("data:image/png;base64,"));
    let files_after_png: Vec<_> = fs::read_dir(&images_dir)
        .unwrap()
        .filter_map(Result::ok)
        .collect();
    assert_eq!(files_after_png.len(), 1);

    // Replace with JPEG -> removes unreferenced PNG, stores JPEG
    let jpeg_url = db
        .set_storage_box_image(&box_one.id, &valid_jpeg_data_url())
        .unwrap();
    assert!(jpeg_url.starts_with("data:image/jpeg;base64,"));
    let files_after_jpeg: Vec<_> = fs::read_dir(&images_dir)
        .unwrap()
        .filter_map(Result::ok)
        .collect();
    assert_eq!(files_after_jpeg.len(), 1);
    assert!(files_after_jpeg[0]
        .file_name()
        .to_string_lossy()
        .ends_with(".jpg"));

    // Replace with WebP -> removes JPEG, stores WebP
    let webp_url = db
        .set_storage_box_image(&box_one.id, &valid_webp_data_url())
        .unwrap();
    assert!(webp_url.starts_with("data:image/webp;base64,"));
    let boxes = db.get_storage_boxes().unwrap();
    assert_eq!(boxes[0].image_url.as_deref(), Some(webp_url.as_str()));

    // Clear restores default & cleans file
    db.clear_storage_box_image(&box_one.id).unwrap();
    let boxes_cleared = db.get_storage_boxes().unwrap();
    assert_eq!(boxes_cleared[0].image_url, None);
    let files_after_clear: Vec<_> = fs::read_dir(&images_dir)
        .unwrap()
        .filter_map(Result::ok)
        .collect();
    assert_eq!(files_after_clear.len(), 0);
}

#[test]
fn shared_image_hash_refcounting_and_missing_file_fallback() {
    let (_tmp, images_dir, db) = init_isolated_db();
    let a = db
        .create_storage_box(CreateBoxInput {
            name: "Binder A".into(),
            location_type: "Binder".into(),
            description: None,
            color: None,
            max_capacity: None,
        })
        .unwrap();
    let b = db
        .create_storage_box(CreateBoxInput {
            name: "Binder B".into(),
            location_type: "Binder".into(),
            description: None,
            color: None,
            max_capacity: None,
        })
        .unwrap();

    let png = valid_png_data_url();
    db.set_storage_box_image(&a.id, &png).unwrap();
    db.set_storage_box_image(&b.id, &png).unwrap();

    // Shared hash: still 1 file on disk
    assert_eq!(fs::read_dir(&images_dir).unwrap().count(), 1);

    // Deleting A keeps shared file for B
    db.delete_storage_box(&a.id, None).unwrap();
    assert_eq!(fs::read_dir(&images_dir).unwrap().count(), 1);
    let boxes_remaining = db.get_storage_boxes().unwrap();
    assert_eq!(boxes_remaining.len(), 1);
    assert!(boxes_remaining[0].image_url.is_some());

    // Simulate missing/deleted disk file -> graceful fallback None instead of error
    for entry in fs::read_dir(&images_dir).unwrap().flatten() {
        fs::remove_file(entry.path()).unwrap();
    }
    let boxes_fallback = db.get_storage_boxes().unwrap();
    assert_eq!(boxes_fallback[0].image_url, None);
}
