use std::io::{BufRead, BufReader, Write};
use std::process::{Child, Stdio};
use std::sync::mpsc::{self, Receiver, SyncSender};
use std::time::Duration;

use serde_json::Value;

use crate::error::{AppError, AppResult};
use crate::recognition::{
    create_hidden_command, find_detection_script, find_detection_worker, get_python_runner,
};

#[derive(Default)]
pub(super) struct Worker {
    process: Option<Process>,
}

struct Process {
    child: Child,
    input: SyncSender<String>,
    output: Receiver<String>,
}

impl Process {
    fn start() -> AppResult<Self> {
        let mut command = if let Some(path) = find_detection_worker() {
            create_hidden_command(path)
        } else if let (Some(python), Some(script)) = (get_python_runner(), find_detection_script())
        {
            let mut command = create_hidden_command(python.program);
            command.args(python.prefix_args).arg(script);
            command
        } else {
            return Err(AppError::Internal("Worker webcam non disponibile".into()));
        };
        let mut child = command
            .arg("--serve")
            .env("OMP_THREAD_LIMIT", "1")
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()?;
        let mut stdin = child.stdin.take().expect("piped stdin");
        let (input, requests) = mpsc::sync_channel::<String>(1);
        std::thread::spawn(move || {
            for request in requests {
                if stdin
                    .write_all(request.as_bytes())
                    .and_then(|_| stdin.write_all(b"\n"))
                    .and_then(|_| stdin.flush())
                    .is_err()
                {
                    break;
                }
            }
        });
        let stdout = child.stdout.take().expect("piped stdout");
        let stderr = child.stderr.take().expect("piped stderr");
        std::thread::spawn(move || {
            for line in BufReader::new(stderr).lines().map_while(Result::ok) {
                log::debug!(target: "manateca_turbo", "worker stderr: {line}");
            }
        });
        let (sender, output) = mpsc::sync_channel(1);
        std::thread::spawn(move || {
            for line in BufReader::new(stdout).lines().map_while(Result::ok) {
                if sender.send(line).is_err() {
                    break;
                }
            }
        });
        Ok(Self {
            child,
            input,
            output,
        })
    }
}

impl Drop for Process {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

impl Worker {
    pub(super) fn request(&mut self, request: &Value, timeout: Duration) -> AppResult<Value> {
        if self.process.is_none() {
            self.process = Some(Process::start()?);
        }
        let process = self.process.as_mut().expect("started worker");
        let response =
            (|| {
                let line = serde_json::to_string(request)
                    .map_err(|e| AppError::Internal(format!("Invio al worker: {e}")))?;
                process.input.try_send(line).map_err(|e| {
                    AppError::Internal(format!("Canale worker non disponibile: {e}"))
                })?;
                let line = process.output.recv_timeout(timeout).map_err(|e| {
                    AppError::Internal(format!("Worker interrotto o in timeout: {e}"))
                })?;
                serde_json::from_str::<Value>(&line)
                    .map_err(|e| AppError::Internal(format!("Risposta worker incompatibile: {e}")))
            })();
        match response {
            Ok(value) if value["status"] == "success" => Ok(value),
            Ok(value) => Err(AppError::Internal(
                value["error"].as_str().unwrap_or("Errore worker").into(),
            )),
            Err(error) => {
                self.process = None;
                Err(error)
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use base64::{engine::general_purpose::STANDARD, Engine};
    use serde_json::json;

    #[test]
    fn bundled_worker_reuses_process_after_a_rejected_request() {
        if find_detection_worker().is_none() {
            return;
        }
        let mut worker = Worker::default();
        let invalid = json!({"image_base64":"bad","output_dir":null,"detect_only":true});
        assert!(worker.request(&invalid, Duration::from_secs(12)).is_err());
        let pid = worker
            .process
            .as_ref()
            .expect("protocol kept the worker alive")
            .child
            .id();
        let request = json!({
            "image_base64": STANDARD.encode(include_bytes!("../../icons/128x128.png")),
            "output_dir": null, "detect_only": true
        });
        let response = worker.request(&request, Duration::from_secs(12)).unwrap();
        assert!(response["cards"].is_array());
        assert_eq!(worker.process.as_ref().unwrap().child.id(), pid);
    }
}
