pub mod benchmark;
pub mod hardware;
pub mod manager;
pub mod manifest;

pub use benchmark::{run_ai_diagnostic_test, AiDiagnosticResult};
pub use hardware::{detect_hardware, AiHardwareInfo};
pub use manager::AiModelManager;
pub use manifest::{
    get_official_manifest, AiModelCategory, AiModelDto, AiModelEntry, ModelInstallState,
};
