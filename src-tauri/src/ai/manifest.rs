use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum AiModelCategory {
    Recommended,
    Lightweight,
    HighPerformance,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AiModelEntry {
    pub id: String,
    pub name: String,
    pub version: String,
    pub description: String,
    pub category: AiModelCategory,
    pub format: String,
    pub file_size_bytes: u64,
    pub sha256: String,
    pub download_url: String,
    pub input_resolution: (u32, u32),
    pub embedding_dim: u32,
    pub license: String,
    pub supports_directml: bool,
    pub supports_cpu: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "status", content = "data", rename_all = "snake_case")]
pub enum ModelInstallState {
    NotInstalled,
    Downloading {
        progress_pct: f32,
        bytes_downloaded: u64,
        total_bytes: u64,
        speed_bps: u64,
    },
    Verifying,
    Installing,
    Ready {
        active: bool,
        local_path: String,
        file_size_bytes: u64,
        installed_at: String,
    },
    UpdateAvailable {
        current_version: String,
        new_version: String,
    },
    Error {
        message: String,
    },
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AiModelDto {
    #[serde(flatten)]
    pub manifest: AiModelEntry,
    pub state: ModelInstallState,
    pub is_active: bool,
}

/// Returns the official curated and tested ManaTeca AI model catalog.
pub fn get_official_manifest() -> Vec<AiModelEntry> {
    vec![
        AiModelEntry {
            id: "manateca-art-embedder-v1".to_string(),
            name: "MobileNetV4 Small (Consigliato)".to_string(),
            version: "1.0.0".to_string(),
            description: "Modello ad altissima velocità ottimizzato per il riconoscimento visuale istantaneo dell'artwork. Ideale per la maggior parte dei PC desktop e laptop.".to_string(),
            category: AiModelCategory::Recommended,
            format: "onnx".to_string(),
            file_size_bytes: 15_086_122,
            sha256: "ca5b8dbf490f54e83c5d72f787821565447ea94347935f6b834cf0a4af0e8d37".to_string(),
            download_url: "https://huggingface.co/onnx-community/mobilenetv4_conv_small.e2400_r224_in1k/resolve/main/onnx/model.onnx".to_string(),
            input_resolution: (224, 224),
            embedding_dim: 1000,
            license: "Apache-2.0".to_string(),
            supports_directml: true,
            supports_cpu: true,
        },
        AiModelEntry {
            id: "manateca-art-embedder-lite".to_string(),
            name: "MobileNetV4 Small INT8 (Ultra Leggero)".to_string(),
            version: "1.0.0".to_string(),
            description: "Modello quantizzato a 8 bit con ingombro minimo (< 4 MB). Pensato per sistemi a basso consumo energetico, GPU integrate e CPU più datate.".to_string(),
            category: AiModelCategory::Lightweight,
            format: "onnx".to_string(),
            file_size_bytes: 3_931_745,
            sha256: "270717121efb0960d60feb712574d55fa27b585f3c4afc14741d81ea980bcd9a".to_string(),
            download_url: "https://huggingface.co/onnx-community/mobilenetv4_conv_small.e2400_r224_in1k/resolve/main/onnx/model_quantized.onnx".to_string(),
            input_resolution: (224, 224),
            embedding_dim: 1000,
            license: "Apache-2.0".to_string(),
            supports_directml: true,
            supports_cpu: true,
        },
        AiModelEntry {
            id: "manateca-art-embedder-pro".to_string(),
            name: "MobileNetV4 Medium (Alta Fedeltà)".to_string(),
            version: "1.0.0".to_string(),
            description: "Modello ad alta risoluzione (256x256) con capacità discriminativa avanzata per artwork con stili simili o edizioni speciali.".to_string(),
            category: AiModelCategory::HighPerformance,
            format: "onnx".to_string(),
            file_size_bytes: 38_790_007,
            sha256: "f67257da6f91c00cd1d063a61a377718f004305c1299360a5c077e4c2b02b67a".to_string(),
            download_url: "https://huggingface.co/onnx-community/mobilenetv4_conv_medium.e500_r256_in1k/resolve/main/onnx/model.onnx".to_string(),
            input_resolution: (256, 256),
            embedding_dim: 1000,
            license: "Apache-2.0".to_string(),
            supports_directml: true,
            supports_cpu: true,
        },
    ]
}
