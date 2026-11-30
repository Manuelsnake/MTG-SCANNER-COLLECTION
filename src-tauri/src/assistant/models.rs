use std::fs::{self, File};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, Output, Stdio};
use std::thread;
use std::time::{Duration, Instant};

use serde::Serialize;
use sha2::{Digest, Sha256};

use super::{Assistant, Transfer};
use crate::error::{AppError, AppResult};

struct ModelFile {
    name: &'static str,
    bytes: u64,
    sha256: &'static str,
}

pub(super) struct Model {
    pub id: &'static str,
    name: &'static str,
    repo: &'static str,
    revision: &'static str,
    pub ram_mb: u64,
    pub vram_mb: u64,
    files: &'static [ModelFile],
}

pub(super) const MODELS: &[Model] = &[
    Model {
        id: "light",
        name: "Qwen2.5 0.5B",
        repo: "Qwen/Qwen2.5-0.5B-Instruct-GGUF",
        revision: "9217f5db79a29953eb74d5343926648285ec7e67",
        ram_mb: 2048,
        vram_mb: 1300,
        files: &[ModelFile {
            name: "qwen2.5-0.5b-instruct-q4_k_m.gguf",
            bytes: 491400032,
            sha256: "74a4da8c9fdbcd15bd1f6d01d621410d31c6fc00986f5eb687824e7b93d7a9db",
        }],
    },
    Model {
        id: "balanced",
        name: "Qwen2.5 1.5B",
        repo: "Qwen/Qwen2.5-1.5B-Instruct-GGUF",
        revision: "91cad51170dc346986eccefdc2dd33a9da36ead9",
        ram_mb: 4096,
        vram_mb: 2200,
        files: &[ModelFile {
            name: "qwen2.5-1.5b-instruct-q4_k_m.gguf",
            bytes: 1117320736,
            sha256: "6a1a2eb6d15622bf3c96857206351ba97e1af16c30d7a74ee38970e434e9407e",
        }],
    },
    Model {
        id: "advanced",
        name: "Qwen2.5 7B",
        repo: "Qwen/Qwen2.5-7B-Instruct-GGUF",
        revision: "bb5d59e06d9551d752d08b292a50eb208b07ab1f",
        ram_mb: 9216,
        vram_mb: 6800,
        files: &[
            ModelFile {
                name: "qwen2.5-7b-instruct-q4_k_m-00001-of-00002.gguf",
                bytes: 3993201344,
                sha256: "dfce12e3862a5283ccfb88221b48480e58745165de856439950d0f22590580db",
            },
            ModelFile {
                name: "qwen2.5-7b-instruct-q4_k_m-00002-of-00002.gguf",
                bytes: 689872288,
                sha256: "539cf93f78e887edea1c04e2d7d8cdaca9d01dae9c9025bcb8accbe29df3d72a",
            },
        ],
    },
];

#[derive(Serialize)]
pub struct ModelStatus {
    pub id: &'static str,
    name: &'static str,
    pub bytes: u64,
    ram_mb: u64,
    vram_mb: u64,
    license: &'static str,
    source: String,
    pub installed: bool,
    active: bool,
}

impl Model {
    pub fn bytes(&self) -> u64 {
        self.files.iter().map(|file| file.bytes).sum()
    }

    pub fn installed(&self, root: &Path) -> bool {
        let dir = root.join(self.id);
        self.files.iter().all(|file| {
            fs::metadata(dir.join(file.name)).is_ok_and(|data| data.len() == file.bytes)
        })
    }

    pub fn path(&self, root: &Path) -> PathBuf {
        root.join(self.id).join(self.files[0].name)
    }

    pub fn status(&self, root: &Path, active: Option<&str>) -> ModelStatus {
        ModelStatus {
            id: self.id,
            name: self.name,
            bytes: self.bytes(),
            ram_mb: self.ram_mb,
            vram_mb: self.vram_mb,
            license: "Apache-2.0",
            source: format!(
                "https://huggingface.co/{}/tree/{}",
                self.repo, self.revision
            ),
            installed: self.installed(root),
            active: active == Some(self.id),
        }
    }
}

pub(super) fn model(id: &str) -> AppResult<&'static Model> {
    MODELS
        .iter()
        .find(|model| model.id == id)
        .ok_or_else(|| AppError::Validation("Modello sconosciuto.".into()))
}

pub(super) async fn download(
    assistant: &Assistant,
    model: &Model,
    transfer: &Transfer,
) -> AppResult<()> {
    let dir = assistant.root.join(model.id);
    fs::create_dir_all(&dir)?;
    let missing: u64 = model
        .files
        .iter()
        .filter(|file| {
            !fs::metadata(dir.join(file.name)).is_ok_and(|data| data.len() == file.bytes)
        })
        .map(|file| file.bytes)
        .sum();
    let free = crate::ai::hardware::get_free_disk_space_mb(&assistant.root) * 1_048_576;
    if free < missing + 128 * 1_048_576 {
        return Err(AppError::Validation(
            "Spazio libero insufficiente per il modello.".into(),
        ));
    }
    for file in model.files {
        let destination = dir.join(file.name);
        if fs::metadata(&destination).is_ok_and(|info| info.len() == file.bytes) {
            transfer.advance(file.bytes);
            continue;
        }
        let temp = destination.with_extension("part");
        let result = async {
            let url = format!(
                "https://huggingface.co/{}/resolve/{}/{}",
                model.repo, model.revision, file.name
            );
            let mut response = assistant
                .client
                .get(&url)
                .send()
                .await
                .map_err(Assistant::network)?;
            if !response.status().is_success() {
                return Err(AppError::Network(format!(
                    "Download Qwen HTTP {}.",
                    response.status()
                )));
            }
            let mut output = File::create(&temp)?;
            let mut digest = Sha256::new();
            let mut bytes = 0;
            while let Some(chunk) = response.chunk().await.map_err(Assistant::network)? {
                transfer.check()?;
                bytes += chunk.len() as u64;
                if bytes > file.bytes {
                    return Err(AppError::Validation(
                        "Il file supera la dimensione attesa.".into(),
                    ));
                }
                digest.update(&chunk);
                output.write_all(&chunk)?;
                transfer.advance(chunk.len() as u64);
            }
            if bytes != file.bytes || format!("{:x}", digest.finalize()) != file.sha256 {
                return Err(AppError::Validation(
                    "SHA-256 del modello non valido.".into(),
                ));
            }
            transfer.check()?;
            output.sync_all()?;
            drop(output);
            fs::rename(&temp, &destination)?;
            Ok(())
        }
        .await;
        if result.is_err() {
            let _ = fs::remove_file(&temp);
        }
        result?;
    }
    Ok(())
}

pub(super) fn remove(root: &Path, model: &Model) -> AppResult<()> {
    for file in model.files {
        let path = root.join(model.id).join(file.name);
        if path.is_file() {
            fs::remove_file(path)?;
        }
    }
    Ok(())
}

#[derive(Serialize, Clone)]
pub struct VulkanDevice {
    pub id: String,
    pub name: String,
    pub total_mb: u64,
    pub free_mb: u64,
}

pub(super) fn parse_vulkan(text: &str) -> Option<VulkanDevice> {
    text.lines()
        .filter_map(|line| {
            let (id, description) = line.trim().split_once(": ")?;
            if !id
                .strip_prefix("Vulkan")
                .is_some_and(|n| !n.is_empty() && n.bytes().all(|b| b.is_ascii_digit()))
            {
                return None;
            }
            let (name, memory) = description.rsplit_once(" (")?;
            let (total, free) = memory.split_once(" MiB, ")?;
            Some(VulkanDevice {
                id: id.into(),
                name: name.into(),
                total_mb: total.parse().ok()?,
                free_mb: free.split_whitespace().next()?.parse().ok()?,
            })
        })
        .max_by_key(|gpu| gpu.free_mb)
}

pub(super) fn probe(runtime: &Path) -> Option<VulkanDevice> {
    let output = bounded_output(runtime, &["--list-devices"], Duration::from_secs(6)).ok()?;
    if !output.status.success() {
        return None;
    }
    parse_vulkan(&String::from_utf8_lossy(&output.stdout))
        .or_else(|| parse_vulkan(&String::from_utf8_lossy(&output.stderr)))
}

fn bounded_output(runtime: &Path, args: &[&str], timeout: Duration) -> AppResult<Output> {
    let dir = runtime
        .parent()
        .ok_or_else(|| AppError::Internal("Runtime senza percorso.".into()))?;
    let mut cmd = Command::new(runtime);
    cmd.current_dir(dir)
        .args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    if let Some(bin) = dir.parent() {
        let worker_dlls = bin.join("manateca-worker").join("_internal");
        let original_path = std::env::var_os("PATH").unwrap_or_default();
        if let Ok(path) = std::env::join_paths(
            std::iter::once(worker_dlls).chain(std::env::split_paths(&original_path)),
        ) {
            cmd.env("PATH", path);
        }
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x08000000);
    }
    let mut child = cmd.spawn()?;
    let mut stdout = child.stdout.take().expect("piped stdout");
    let mut stderr = child.stderr.take().expect("piped stderr");
    let out = thread::spawn(move || {
        let mut bytes = Vec::new();
        let _ = stdout.read_to_end(&mut bytes);
        bytes
    });
    let err = thread::spawn(move || {
        let mut bytes = Vec::new();
        let _ = stderr.read_to_end(&mut bytes);
        bytes
    });
    let start = Instant::now();
    let status = loop {
        if let Some(status) = child.try_wait()? {
            break status;
        }
        if start.elapsed() > timeout {
            let _ = child.kill();
            let _ = child.wait();
            return Err(AppError::Internal(
                "Il modello locale ha superato il tempo massimo.".into(),
            ));
        }
        thread::sleep(Duration::from_millis(25));
    };
    Ok(Output {
        status,
        stdout: out.join().unwrap_or_default(),
        stderr: err.join().unwrap_or_default(),
    })
}

pub(super) fn interpret(
    runtime: &Path,
    root: &Path,
    model: &Model,
    question: &str,
    allow_gpu: bool,
) -> AppResult<(String, String)> {
    let path = model.path(root);
    let file = path
        .to_str()
        .ok_or_else(|| AppError::Validation("Percorso del modello non valido.".into()))?;
    const SCHEMA: &str = r#"{"type":"object","properties":{"kind":{"enum":["creature","artifact","instant","sorcery","enchantment","planeswalker","land","battle"]},"terms":{"type":"array","items":{"type":"string"},"maxItems":3}},"additionalProperties":false}"#;
    let prompt = format!("<|im_start|>system\nExtract only explicit Magic card search filters. Translate Italian effects to short English Oracle keywords. Return an optional card kind and up to three keywords. Example: black creature that deals damage when a creature dies -> {{\"kind\":\"creature\",\"terms\":[\"dies\",\"damage\"]}}. Never name cards.\n<|im_end|>\n<|im_start|>user\n{}\n<|im_end|>\n<|im_start|>assistant\n", question.replace("<|", "").replace("|>", ""));
    let run = |device: &str, layers: &str| {
        let verbosity = if device == "none" { "3" } else { "5" };
        let args = [
            "-m",
            file,
            "-p",
            &prompt,
            "--no-conversation",
            "--no-display-prompt",
            "--no-warmup",
            "--offline",
            "--log-verbosity",
            verbosity,
            "--json-schema",
            SCHEMA,
            "-c",
            "768",
            "-n",
            "96",
            "--temp",
            "0",
            "-t",
            "4",
            "--device",
            device,
            "-ngl",
            layers,
        ];
        let output = bounded_output(runtime, &args, Duration::from_secs(45))?;
        if !output.status.success() {
            return Err(AppError::Internal(
                "Esecuzione del modello locale non riuscita.".into(),
            ));
        }
        if device != "none"
            && !String::from_utf8_lossy(&output.stderr).lines().any(|line| {
                line.contains("offloaded")
                    && line.split_whitespace().any(|word| {
                        word.split_once('/').is_some_and(|(count, _)| {
                            count.parse::<u32>().is_ok_and(|count| count > 0)
                        })
                    })
            })
        {
            return Err(AppError::Internal(
                "Scaricamento degli strati su GPU non confermato.".into(),
            ));
        }
        let text = String::from_utf8_lossy(&output.stdout);
        let json = text
            .find('{')
            .and_then(|start| {
                text.rfind('}')
                    .filter(|end| *end > start)
                    .map(|end| &text[start..=end])
            })
            .ok_or_else(|| {
                AppError::Internal("Il modello non ha restituito filtri utilizzabili.".into())
            })?;
        serde_json::from_str::<serde_json::Value>(json)
            .map_err(|_| AppError::Internal("I filtri del modello non sono validi.".into()))?;
        Ok(json.to_owned())
    };
    if allow_gpu {
        if let Some(gpu) = probe(runtime).filter(|device| device.free_mb >= model.vram_mb) {
            if let Ok(json) = run(&gpu.id, "99") {
                return Ok((json, format!("Vulkan · {}", gpu.name)));
            }
        }
    }
    run("none", "0").map(|json| (json, "CPU".into()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn chooses_vulkan_device_using_reported_free_memory() {
        let data = "Available devices:\n  Vulkan0: Integrated (4096 MiB, 3900 MiB free)\n  Vulkan1: AMD Radeon RX 7800 XT (16368 MiB, 15408 MiB free)";
        let gpu = parse_vulkan(data).unwrap();
        assert_eq!(
            (gpu.id.as_str(), gpu.total_mb, gpu.free_mb),
            ("Vulkan1", 16368, 15408)
        );
    }

    #[test]
    #[ignore = "requires MANATECA_ASSISTANT_TEST_ROOT with verified light model"]
    fn real_inference_uses_cpu_and_supported_vulkan() {
        let root = PathBuf::from(std::env::var_os("MANATECA_ASSISTANT_TEST_ROOT").unwrap());
        let executable = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("bin/manateca-assistant/llama-completion.exe");
        let model = model("light").unwrap();
        assert!(model.installed(&root));
        let prompt = "A black creature that deals damage when another creature dies";
        for allow_gpu in [false, true] {
            let start = Instant::now();
            let (json, backend) = interpret(&executable, &root, model, prompt, allow_gpu).unwrap();
            println!("{backend} in {:?} · {json}", start.elapsed());
            if !allow_gpu {
                assert_eq!(backend, "CPU");
            } else if probe(&executable).is_some_and(|device| device.free_mb >= model.vram_mb) {
                assert!(backend.starts_with("Vulkan"));
            }
        }
    }
}
