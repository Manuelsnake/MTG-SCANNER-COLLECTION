use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::process::Command;

#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;

use crate::error::{AppError, AppResult};

#[cfg(target_os = "windows")]
const CREATE_NO_WINDOW: u32 = 0x08000000;

#[inline]
fn create_hidden_powershell_cmd() -> Command {
    let mut cmd = Command::new("powershell");
    #[cfg(target_os = "windows")]
    cmd.creation_flags(CREATE_NO_WINDOW);
    cmd
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ScannerDeviceInfo {
    pub id: String,
    pub name: String,
    pub manufacturer: Option<String>,
    pub device_type: String, // "flatbed", "feeder", "unknown"
    pub is_default: bool,
    pub status: String, // "online", "standby", "unverified"
}

pub struct FlatbedScannerManager;

impl FlatbedScannerManager {
    /// Enumerate connected imaging devices using Windows Image Acquisition (WIA) and Windows PnP
    pub fn list_scanners() -> AppResult<Vec<ScannerDeviceInfo>> {
        #[cfg(target_os = "windows")]
        {
            let mut scanners = Vec::new();

            // 1. Check WIA DeviceManager
            let wia_script = r#"
                $res = @()
                try {
                    $mgr = New-Object -ComObject WIA.DeviceManager
                    foreach ($d in $mgr.DeviceInfos) {
                        $name = $d.Properties('Name').Value
                        $mfg = $d.Properties('Manufacturer').Value
                        $res += [PSCustomObject]@{
                            Id = $d.DeviceId
                            Name = $name
                            Manufacturer = $mfg
                            Status = "online"
                        }
                    }
                } catch {}
                $res | ConvertTo-Json -Compress
            "#;

            if let Ok(output) = create_hidden_powershell_cmd()
                .args(["-NoProfile", "-NonInteractive", "-Command", wia_script])
                .output()
            {
                if output.status.success() {
                    let text = String::from_utf8_lossy(&output.stdout).trim().to_string();
                    if !text.is_empty() && text != "null" {
                        if let Ok(parsed) = serde_json::from_str::<serde_json::Value>(&text) {
                            if let Some(arr) = parsed.as_array() {
                                for item in arr {
                                    scanners.push(ScannerDeviceInfo {
                                        id: item["Id"].as_str().unwrap_or("wia-device").to_string(),
                                        name: item["Name"]
                                            .as_str()
                                            .unwrap_or("Flatbed Scanner")
                                            .to_string(),
                                        manufacturer: item["Manufacturer"]
                                            .as_str()
                                            .map(|s| s.to_string()),
                                        device_type: "flatbed".to_string(),
                                        is_default: scanners.is_empty(),
                                        status: "online".to_string(),
                                    });
                                }
                            } else if parsed.is_object() {
                                scanners.push(ScannerDeviceInfo {
                                    id: parsed["Id"].as_str().unwrap_or("wia-device").to_string(),
                                    name: parsed["Name"]
                                        .as_str()
                                        .unwrap_or("Flatbed Scanner")
                                        .to_string(),
                                    manufacturer: parsed["Manufacturer"]
                                        .as_str()
                                        .map(|s| s.to_string()),
                                    device_type: "flatbed".to_string(),
                                    is_default: true,
                                    status: "online".to_string(),
                                });
                            }
                        }
                    }
                }
            }

            // 2. Also inspect PnP imaging entities (e.g. Brother MFC-L2710DW connected over USB)
            let pnp_script = r#"
                Get-PnpDevice -Class "Image" -ErrorAction SilentlyContinue | 
                Select-Object FriendlyName, InstanceId, Status | 
                ConvertTo-Json -Compress
            "#;

            if let Ok(output) = create_hidden_powershell_cmd()
                .args(["-NoProfile", "-NonInteractive", "-Command", pnp_script])
                .output()
            {
                if output.status.success() {
                    let text = String::from_utf8_lossy(&output.stdout).trim().to_string();
                    if !text.is_empty() && text != "null" {
                        if let Ok(parsed) = serde_json::from_str::<serde_json::Value>(&text) {
                            let items = if let Some(arr) = parsed.as_array() {
                                arr.clone()
                            } else if parsed.is_object() {
                                vec![parsed]
                            } else {
                                vec![]
                            };

                            for item in items {
                                let name = item["FriendlyName"].as_str().unwrap_or_default();
                                let id = item["InstanceId"].as_str().unwrap_or_default();
                                let status_str = item["Status"].as_str().unwrap_or("Standby");

                                // If not already in list
                                if !scanners.iter().any(|s| s.id == id || s.name == name) {
                                    scanners.push(ScannerDeviceInfo {
                                        id: id.to_string(),
                                        name: if name.is_empty() {
                                            "Physical Scanner".to_string()
                                        } else {
                                            name.to_string()
                                        },
                                        manufacturer: if name.contains("Brother") {
                                            Some("Brother".to_string())
                                        } else {
                                            None
                                        },
                                        device_type: "flatbed".to_string(),
                                        is_default: scanners.is_empty(),
                                        status: status_str.to_lowercase(),
                                    });
                                }
                            }
                        }
                    }
                }
            }

            Ok(scanners)
        }

        #[cfg(not(target_os = "windows"))]
        {
            // Non-Windows stub
            Ok(vec![])
        }
    }

    /// Triggers a flatbed scan via Windows Image Acquisition at the specified DPI (defaults to 300)
    pub fn scan_flatbed(
        device_id: Option<&str>,
        dpi: u32,
        output_file: &Path,
    ) -> AppResult<PathBuf> {
        #[cfg(target_os = "windows")]
        {
            let dev_filter = device_id.unwrap_or("");
            let scan_dpi = if dpi == 0 { 300 } else { dpi };
            let out_str = output_file.to_string_lossy().to_string();

            let ps_script = r#"
                $ErrorActionPreference = 'Stop'
                $devFilter = [string]$env:MANATECA_SCANNER_DEVICE_ID
                $outPath = [string]$env:MANATECA_SCANNER_OUTPUT_PATH
                $mgr = New-Object -ComObject WIA.DeviceManager
                $device = $null
                foreach ($d in $mgr.DeviceInfos) {
                    if ($devFilter -eq '' -or $d.DeviceId -eq $devFilter) {
                        $device = $d.Connect()
                        break
                    }
                }
                if ($null -eq $device) {
                    throw "No online WIA flatbed scanner responded to connect request."
                }

                $item = $device.Items(1)
                # 6146 = Current Intent (1 = Color, 2 = Grayscale, 4 = Text)
                # 6147 = Horizontal Resolution, 6148 = Vertical Resolution
                try { $item.Properties('6146').Value = 1 } catch {}
                try { $item.Properties('6147').Value = [int]$env:MANATECA_SCANNER_DPI } catch {}
                try { $item.Properties('6148').Value = [int]$env:MANATECA_SCANNER_DPI } catch {}

                $image = $item.Transfer()
                if (Test-Path -LiteralPath $outPath) { Remove-Item -LiteralPath $outPath -Force }
                $image.SaveFile($outPath)
                Write-Output 'SCAN_SUCCESS'
            "#;

            let output = create_hidden_powershell_cmd()
                .env("MANATECA_SCANNER_DEVICE_ID", dev_filter)
                .env("MANATECA_SCANNER_OUTPUT_PATH", &out_str)
                .env("MANATECA_SCANNER_DPI", scan_dpi.to_string())
                .args(["-NoProfile", "-NonInteractive", "-Command", ps_script])
                .output()
                .map_err(|e| {
                    log::error!("Failed to execute scanner capture command: {e}");
                    AppError::Internal(format!("Failed to execute scanner capture command: {e}"))
                })?;

            if !output.status.success() {
                let err = String::from_utf8_lossy(&output.stderr);
                let out = String::from_utf8_lossy(&output.stdout);
                log::error!("WIA flatbed scan failed: stderr='{err}', stdout='{out}'");
                return Err(AppError::Internal(format!(
                    "Scanner acquisition failed or device not ready: {err} {out}"
                )));
            }

            if !output_file.exists() {
                return Err(AppError::Internal(
                    "Scanned image file was not created by WIA".to_string(),
                ));
            }

            Ok(output_file.to_path_buf())
        }

        #[cfg(not(target_os = "windows"))]
        {
            Err(AppError::Internal(
                "Physical flatbed scanner integration requires Windows WIA or Linux SANE"
                    .to_string(),
            ))
        }
    }
}
pub mod turbo;
mod turbo_worker;
