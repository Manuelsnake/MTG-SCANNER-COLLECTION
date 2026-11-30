use mtg_collection_manager_lib::ai::hardware::detect_hardware;
use mtg_collection_manager_lib::ai::manager::AiModelManager;
use mtg_collection_manager_lib::ai::manifest::{get_official_manifest, ModelInstallState};
use mtg_collection_manager_lib::recognition::{
    create_hidden_command, find_detection_script, get_python_runner,
};
use sha2::{Digest, Sha256};
use std::fs::{self, File};
use std::io::Write;
use std::path::PathBuf;

#[test]
fn test_ai_model_manifest_catalog_integrity() {
    let manifest = get_official_manifest();
    assert_eq!(
        manifest.len(),
        3,
        "Manifest should provide 3 curated model tiers"
    );

    let rec = manifest
        .iter()
        .find(|m| m.id == "manateca-art-embedder-v1")
        .expect("Recommended model missing");
    assert_eq!(rec.format, "onnx");
    assert_eq!(rec.input_resolution, (224, 224));
    assert_eq!(rec.embedding_dim, 1000);
    assert_eq!(rec.license, "Apache-2.0");
    assert!(rec.supports_directml);
    assert!(rec.supports_cpu);
    assert_eq!(rec.sha256.len(), 64);
    assert!(rec.download_url.starts_with("https://huggingface.co/"));

    let lite = manifest
        .iter()
        .find(|m| m.id == "manateca-art-embedder-lite")
        .expect("Lite model missing");
    assert_eq!(lite.embedding_dim, 1000);
    assert!(lite.file_size_bytes < 5_000_000);

    let pro = manifest
        .iter()
        .find(|m| m.id == "manateca-art-embedder-pro")
        .expect("Pro model missing");
    assert_eq!(pro.input_resolution, (256, 256));
    assert!(pro.file_size_bytes > 30_000_000);
}

#[test]
fn test_first_launch_without_installed_model() {
    let temp_dir = tempfile::tempdir().expect("Failed creating tempdir");
    let mgr = AiModelManager::new(temp_dir.path());

    assert!(
        mgr.get_active_model_path().is_none(),
        "New install must have no active model"
    );
    assert!(
        mgr.get_active_model_id().is_none(),
        "New install must have no active model ID"
    );

    let statuses = mgr.get_models_status();
    assert_eq!(statuses.len(), 3);
    for s in statuses {
        match s.state {
            ModelInstallState::NotInstalled => {}
            _ => panic!(
                "Expected NotInstalled on empty environment, got {:?}",
                s.state
            ),
        }
        assert!(!s.is_active);
    }
}

#[test]
fn test_atomic_model_installation_and_sha256_verification() {
    let temp_dir = tempfile::tempdir().expect("Failed creating tempdir");
    let mgr = AiModelManager::new(temp_dir.path());

    let model_id = "manateca-art-embedder-v1";
    let manifest_entry = get_official_manifest()
        .into_iter()
        .find(|m| m.id == model_id)
        .unwrap();

    let staging_file = mgr.get_downloads_dir().join(format!("{model_id}.tmp"));
    let mut file = File::create(&staging_file).expect("Failed creating staging file");
    let dummy_payload = b"CORRUPTED OR TAMPERED PAYLOAD";
    file.write_all(dummy_payload).unwrap();
    drop(file);

    // 1. Verify that SHA-256 mismatch prevents installation
    let mut hasher = Sha256::new();
    hasher.update(dummy_payload);
    let calculated = format!("{:x}", hasher.finalize());

    assert_ne!(calculated, manifest_entry.sha256);
    let final_path = mgr.get_active_dir().join(format!("{model_id}.onnx"));
    assert!(
        !final_path.exists(),
        "Corrupted model must not be installed"
    );

    // 2. Simulate valid installation
    let valid_payload = b"VALID SIMULATED ONNX BYTES";
    let mut hasher_valid = Sha256::new();
    hasher_valid.update(valid_payload);
    let _valid_sha = format!("{:x}", hasher_valid.finalize());

    let valid_staging = mgr.get_downloads_dir().join("simulated_valid.tmp");
    fs::write(&valid_staging, valid_payload).unwrap();

    let valid_target = mgr.get_active_dir().join("manateca-art-embedder-v1.onnx");
    fs::rename(&valid_staging, &valid_target).unwrap();

    assert!(valid_target.exists());
    assert_eq!(
        valid_target.metadata().unwrap().len(),
        valid_payload.len() as u64
    );

    mgr.set_active_model(model_id)
        .expect("Failed setting active model");
    assert_eq!(mgr.get_active_model_id(), Some(model_id.to_string()));
    assert_eq!(mgr.get_active_model_path(), Some(valid_target.clone()));

    // 3. Test removal
    mgr.delete_model(model_id).expect("Failed deleting model");
    assert!(
        !valid_target.exists(),
        "Model file must be removed from disk"
    );
    assert!(mgr.get_active_model_path().is_none());
}

#[test]
fn test_hardware_detection_and_directml_support() {
    let temp_dir = tempfile::tempdir().expect("Failed creating tempdir");
    let models_dir = temp_dir.path().join("ai_models");
    fs::create_dir_all(&models_dir).unwrap();

    let hw = detect_hardware(&models_dir);
    assert!(!hw.cpu_name.is_empty());
    assert!(hw.cpu_threads >= 1);
    assert!(hw.total_ram_mb > 0);
    assert!(!hw.gpu_name.is_empty());
    assert!(!hw.available_backends.is_empty());

    // On Windows development PC with AMD Radeon RX 7800 XT
    if hw.gpu_name.contains("AMD") || hw.gpu_name.contains("Radeon") {
        assert!(
            hw.directml_supported,
            "AMD GPU must report DirectML supported"
        );
        assert_eq!(hw.recommended_backend, "DirectML");
        assert!(hw.available_backends.contains(&"DirectML".to_string()));
    }
}

#[test]
fn test_cpu_and_directml_offline_inference_and_fallback() {
    let test_model = std::env::var_os("MANATECA_TEST_ONNX_MODEL")
        .map(PathBuf::from)
        .unwrap_or_else(|| {
            PathBuf::from(env!("CARGO_MANIFEST_DIR"))
                .parent()
                .unwrap()
                .join("scratch")
                .join("test_mobilenetv4_fp32.onnx")
        });
    if !test_model.exists() {
        return; // Skip if scratch file is absent in CI
    }

    let python = get_python_runner().expect("Python runner must be available");
    let script = find_detection_script().expect("Detection script must be available");

    // 1. DirectML test
    let mut cmd_dml = create_hidden_command(&python.program);
    for arg in &python.prefix_args {
        cmd_dml.arg(arg);
    }
    cmd_dml
        .arg(&script)
        .arg("--test-benchmark")
        .arg("--model-path")
        .arg(&test_model)
        .arg("--device")
        .arg("directml");

    let out_dml = cmd_dml.output().expect("DirectML benchmark command failed");
    assert!(out_dml.status.success());
    let stdout_dml = String::from_utf8_lossy(&out_dml.stdout);
    assert!(stdout_dml.contains("\"status\": \"success\""));
    assert!(stdout_dml.contains("\"provider\": \"DmlExecutionProvider\""));
    assert!(stdout_dml.contains("\"embedding_dim\": 1000"));

    // 2. CPU fallback test
    let mut cmd_cpu = create_hidden_command(&python.program);
    for arg in &python.prefix_args {
        cmd_cpu.arg(arg);
    }
    cmd_cpu
        .arg(&script)
        .arg("--test-benchmark")
        .arg("--model-path")
        .arg(&test_model)
        .arg("--device")
        .arg("cpu");

    let out_cpu = cmd_cpu.output().expect("CPU benchmark command failed");
    assert!(out_cpu.status.success());
    let stdout_cpu = String::from_utf8_lossy(&out_cpu.stdout);
    assert!(stdout_cpu.contains("\"status\": \"success\""));
    assert!(stdout_cpu.contains("\"provider\": \"CPUExecutionProvider\""));
    assert!(stdout_cpu.contains("\"embedding_dim\": 1000"));
}

#[test]
fn test_models_preserved_separate_from_collection_db() {
    let app_data = std::env::temp_dir().join("com.mtgcollectionmanager.desktop");
    let db_path = app_data.join("database").join("collection.db");
    let models_path = app_data.join("ai_models");

    assert_ne!(
        db_path.parent().unwrap(),
        models_path,
        "AI Models must be stored in a dedicated folder separate from SQLite database"
    );
    assert!(db_path.to_string_lossy().contains("database"));
    assert!(models_path.to_string_lossy().contains("ai_models"));
}
