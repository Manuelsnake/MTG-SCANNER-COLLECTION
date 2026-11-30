use serde::{Deserialize, Serialize};
use std::path::Path;
use std::process::Command;

#[cfg(windows)]
use std::os::windows::process::CommandExt;

const CREATE_NO_WINDOW: u32 = 0x08000000;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AiHardwareInfo {
    pub os: String,
    pub cpu_name: String,
    pub cpu_cores: u32,
    pub cpu_threads: u32,
    pub total_ram_mb: u64,
    pub free_ram_mb: u64,
    pub gpu_name: String,
    pub gpu_vendor: String,
    pub gpu_vram_mb: u64,
    pub directml_supported: bool,
    pub recommended_backend: String,
    pub available_backends: Vec<String>,
    pub models_disk_free_mb: u64,
    pub models_storage_path: String,
}

pub fn detect_hardware(models_dir: &Path) -> AiHardwareInfo {
    let mut os = std::env::consts::OS.to_string();
    let mut cpu_name = std::env::consts::ARCH.to_string();
    let cpu_threads = std::thread::available_parallelism()
        .map(|n| n.get() as u32)
        .unwrap_or(1);
    let mut cpu_cores = cpu_threads;
    let mut gpu_name = "GPU non rilevata".to_string();
    let mut gpu_vendor = "Generic".to_string();
    let mut gpu_vram_mb = 0;
    let mut total_ram_mb = 0;
    let mut free_ram_mb = 0;

    #[cfg(windows)]
    {
        let script = r#"
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$cpu = Get-CimInstance Win32_Processor | Select-Object -First 1 Name,NumberOfCores
$gpu = Get-CimInstance Win32_VideoController | Sort-Object AdapterRAM -Descending | Select-Object -First 1 Name,AdapterRAM
$os = Get-CimInstance Win32_OperatingSystem | Select-Object Caption,TotalVisibleMemorySize,FreePhysicalMemory
@{cpu=$cpu;gpu=$gpu;os=$os} | ConvertTo-Json -Compress
"#;
        if let Ok(data) = run_hidden_ps(script) {
            if let Ok(value) =
                serde_json::from_str::<serde_json::Value>(data.trim_start_matches('\u{feff}'))
            {
                if let Some(name) = value["cpu"]["Name"].as_str() {
                    cpu_name = name.trim().to_owned();
                }
                if let Some(cores) = value["cpu"]["NumberOfCores"].as_u64() {
                    cpu_cores = cores as u32;
                }
                if let Some(name) = value["gpu"]["Name"].as_str() {
                    gpu_name = name.trim().to_owned();
                }
                if let Some(caption) = value["os"]["Caption"].as_str() {
                    os = caption.to_owned();
                }
                gpu_vram_mb = value["gpu"]["AdapterRAM"].as_u64().unwrap_or(0) / 1_048_576;
                total_ram_mb = value["os"]["TotalVisibleMemorySize"].as_u64().unwrap_or(0) / 1024;
                free_ram_mb = value["os"]["FreePhysicalMemory"].as_u64().unwrap_or(0) / 1024;
                let lower = gpu_name.to_lowercase();
                gpu_vendor = if lower.contains("amd") || lower.contains("radeon") {
                    "AMD"
                } else if lower.contains("nvidia") || lower.contains("geforce") {
                    "NVIDIA"
                } else if lower.contains("intel") {
                    "Intel"
                } else {
                    "Generic"
                }
                .into();
            }
        }
    }
    let directml_supported = gpu_vendor != "Generic";

    let mut available_backends = vec!["CPU".to_string()];
    let recommended_backend = if directml_supported {
        available_backends.insert(0, "DirectML".to_string());
        "DirectML".to_string()
    } else {
        "CPU".to_string()
    };

    let models_disk_free_mb = get_free_disk_space_mb(models_dir);

    AiHardwareInfo {
        os,
        cpu_name,
        cpu_cores,
        cpu_threads,
        total_ram_mb,
        free_ram_mb,
        gpu_name,
        gpu_vendor,
        gpu_vram_mb,
        directml_supported,
        recommended_backend,
        available_backends,
        models_disk_free_mb,
        models_storage_path: models_dir.to_string_lossy().to_string(),
    }
}

pub(crate) fn get_free_disk_space_mb(path: &Path) -> u64 {
    #[cfg(windows)]
    {
        use std::os::windows::ffi::OsStrExt;
        #[link(name = "kernel32")]
        extern "system" {
            fn GetDiskFreeSpaceExW(
                path: *const u16,
                available: *mut u64,
                total: *mut u64,
                free: *mut u64,
            ) -> i32;
        }
        let path: Vec<u16> = path
            .as_os_str()
            .encode_wide()
            .chain(std::iter::once(0))
            .collect();
        let mut available = 0;
        let valid = unsafe {
            GetDiskFreeSpaceExW(
                path.as_ptr(),
                &mut available,
                std::ptr::null_mut(),
                std::ptr::null_mut(),
            )
        };
        if valid != 0 {
            return available / 1_048_576;
        }
    }
    0
}

#[cfg(windows)]
fn run_hidden_ps(script: &str) -> std::io::Result<String> {
    let mut cmd = Command::new("powershell");
    cmd.creation_flags(CREATE_NO_WINDOW);
    cmd.args(["-NoProfile", "-NonInteractive", "-Command", script]);
    let output = cmd.output()?;
    if output.status.success() {
        Ok(String::from_utf8_lossy(&output.stdout).trim().to_string())
    } else {
        Err(std::io::Error::other(String::from_utf8_lossy(
            &output.stderr,
        )))
    }
}

#[cfg(not(windows))]
fn run_hidden_ps(_script: &str) -> std::io::Result<String> {
    Ok(String::new())
}
