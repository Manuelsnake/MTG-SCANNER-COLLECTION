use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::Arc;
use uuid::Uuid;

use crate::error::{AppError, AppResult};
use crate::scryfall::models::ScryfallSearchResult;
use crate::scryfall::CardIdentificationService;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BoundingBoxDto {
    pub x: i32,
    pub y: i32,
    pub width: i32,
    pub height: i32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RawCardDetection {
    pub crop_index: usize,
    pub crop_filename: String,
    pub crop_path: String,
    pub crop_image_url: String,
    pub bounding_box: BoundingBoxDto,
    pub orientation_degrees: i32,
    pub ocr_raw_text: Option<String>,
    pub ocr_cleaned_title: Option<String>,
    pub ocr_bottom_info: Option<String>,
    pub phash_64: Option<String>,
    pub dhash_h_64: Option<String>,
    pub dhash_v_64: Option<String>,
    pub color_signature: Option<String>,
    pub card_width: Option<u32>,
    pub card_height: Option<u32>,
    pub artwork_width: Option<u32>,
    pub artwork_height: Option<u32>,
    pub neural_embedding: Option<Vec<f32>>,
    pub corners: Option<Vec<[f64; 2]>>,
    pub card_aspect_ratio: Option<f64>,
    pub detection_confidence: Option<f64>,
    pub perspective_corrected: Option<bool>,
    #[serde(default)]
    pub frame_width: Option<u32>,
    #[serde(default)]
    pub frame_height: Option<u32>,
    #[serde(default)]
    pub sharpness_score: Option<f64>,
    #[serde(default)]
    pub clipped_artwork_fraction: Option<f64>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct ScanSettingsDto {
    pub scan_mode: Option<String>, // "quick" | "normal"
    pub set_lock: Option<String>,
    pub preferred_language: Option<String>,
    pub foil_preference: Option<String>,
    pub confidence_threshold: Option<f64>,
    pub acquisition_source: Option<String>, // "flatbed" | "webcam" | "file" | "obs"
    pub workspace_mode: Option<String>,     // "single_card" | "multi_card"
    pub diagnostic_mode: Option<bool>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PipelineDiagnosticDto {
    pub enabled: bool,
    pub workspace_mode: String,
    pub segmentation_performed: bool,
    pub artwork_calls_count: u32,
    pub ocr_calls_count: u32,
    pub stage_produced_identity: String, // "artwork" | "ocr_fallback" | "unresolved"
    pub artwork_confidence: f64,
    pub ocr_confidence: Option<f64>,
    pub is_accepted: bool,
    pub card_crop_width: u32,
    pub card_crop_height: u32,
    pub artwork_crop_width: u32,
    pub artwork_crop_height: u32,
    pub diagnostic_image_paths: Vec<String>,
    pub model_name: Option<String>,
    pub neural_embedding_used: bool,
    pub corners: Option<Vec<[f64; 2]>>,
    pub card_aspect_ratio: Option<f64>,
    pub detection_confidence: Option<f64>,
    pub perspective_corrected: Option<bool>,
    pub artwork_indexed_count: u32,
    pub candidate_rejection_reason: Option<String>,
    pub top_artwork_candidate: Option<String>,
    pub top_artwork_score: Option<f64>,
    #[serde(default)]
    pub frame_width: Option<u32>,
    #[serde(default)]
    pub frame_height: Option<u32>,
    #[serde(default)]
    pub sharpness_score: Option<f64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PythonCliOutput {
    pub status: String,
    pub cards: Option<Vec<RawCardDetection>>,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DetectedCardCropDto {
    pub id: String,
    pub source_image_path: Option<String>,
    pub crop_image_url: String,
    pub crop_image_path: Option<String>,
    pub bounding_box: BoundingBoxDto,
    pub orientation_degrees: i32,
    pub ocr_raw_text: Option<String>,
    pub ocr_cleaned_title: Option<String>,
    pub ocr_bottom_info: Option<String>,
    pub phash_64: Option<String>,
    pub dhash_h_64: Option<String>,
    pub dhash_v_64: Option<String>,
    pub visual_similarity_score: Option<f64>,
    pub best_artwork_match: Option<crate::scryfall::ArtworkMatchCandidateDto>,
    pub detected_language: Option<String>,
    pub confidence_score: f64,
    pub confidence_status: String, // "high", "likely", "candidates", "low", "no_match"
    pub scan_mode: String,         // "quick" | "normal"
    pub is_auto_selected: bool,
    pub suggested_card: Option<ScryfallSearchResult>,
    pub candidate_cards: Vec<ScryfallSearchResult>,
    pub selected_printing: Option<ScryfallSearchResult>,
    pub quantity: i64,
    pub language: String,
    pub finish: String,
    pub condition: String,
    pub location_id: Option<String>,
    pub collection_ids: Vec<String>,
    pub diagnostic: Option<PipelineDiagnosticDto>,
}

/// Normalized Levenshtein distance ratio combined with token subset coverage
pub fn has_informative_ocr_title(title: &str) -> bool {
    let words: Vec<&str> = title
        .split(|c: char| !c.is_alphanumeric())
        .filter(|word| word.chars().count() >= 4)
        .collect();
    words.iter().map(|word| word.chars().count()).sum::<usize>() >= 4
}

pub fn string_similarity(a: &str, b: &str) -> f64 {
    let s1 = a.trim().to_lowercase();
    let s2 = b.trim().to_lowercase();

    if s1.is_empty() && s2.is_empty() {
        return 1.0;
    }
    if s1.is_empty() || s2.is_empty() {
        return 0.0;
    }
    if s1 == s2 {
        return 1.0;
    }

    let len1 = s1.chars().count();
    let len2 = s2.chars().count();
    let max_len = len1.max(len2);

    let v1: Vec<char> = s1.chars().collect();
    let v2: Vec<char> = s2.chars().collect();

    let mut dp = vec![vec![0usize; len2 + 1]; len1 + 1];
    for (i, row) in dp.iter_mut().enumerate() {
        row[0] = i;
    }
    for (j, cell) in dp[0].iter_mut().enumerate() {
        *cell = j;
    }

    for i in 1..=len1 {
        for j in 1..=len2 {
            let cost = if v1[i - 1] == v2[j - 1] { 0 } else { 1 };
            dp[i][j] = (dp[i - 1][j] + 1)
                .min(dp[i][j - 1] + 1)
                .min(dp[i - 1][j - 1] + cost);
        }
    }

    let dist = dp[len1][len2];
    let lev_sim = 1.0 - (dist as f64 / max_len as f64);

    // Token subset / coverage ratio:
    // If all or most significant words of a (e.g. "Zhao", "Spietato" or "Nomadi", "dell") are present in b (or vice versa),
    // boost the score so partial OCR title matches or 1-char OCR typos aren't crushed by missing words.
    let words_1: Vec<&str> = s1
        .split(|c: char| !c.is_alphanumeric())
        .filter(|w| w.len() >= 2)
        .collect();
    let words_2: Vec<&str> = s2
        .split(|c: char| !c.is_alphanumeric())
        .filter(|w| w.len() >= 2)
        .collect();

    if !words_1.is_empty() && !words_2.is_empty() {
        let mut weighted_matches = 0.0f64;
        for w in &words_1 {
            if words_2
                .iter()
                .any(|w2| w2 == w || w2.starts_with(w) || w.starts_with(w2))
            {
                weighted_matches += 1.0;
            } else if w.chars().count() >= 4 {
                // Check 1-char edit distance on word tokens >= 4 chars (e.g. "combartenti" vs "combattenti")
                let w_chars: Vec<char> = w.chars().collect();
                let mut fuzzy_hit = false;
                for w2 in &words_2 {
                    if w2.chars().count() >= 4 {
                        let w2_chars: Vec<char> = w2.chars().collect();
                        if w_chars.len().abs_diff(w2_chars.len()) <= 1 {
                            let mut w_dp =
                                vec![vec![0usize; w2_chars.len() + 1]; w_chars.len() + 1];
                            for (i, r) in w_dp.iter_mut().enumerate() {
                                r[0] = i;
                            }
                            for (j, c) in w_dp[0].iter_mut().enumerate() {
                                *c = j;
                            }
                            for i in 1..=w_chars.len() {
                                for j in 1..=w2_chars.len() {
                                    let cost = if w_chars[i - 1] == w2_chars[j - 1] {
                                        0
                                    } else {
                                        1
                                    };
                                    w_dp[i][j] = (w_dp[i - 1][j] + 1)
                                        .min(w_dp[i][j - 1] + 1)
                                        .min(w_dp[i - 1][j - 1] + cost);
                                }
                            }
                            if w_dp[w_chars.len()][w2_chars.len()] <= 1 {
                                fuzzy_hit = true;
                                break;
                            }
                        }
                    }
                }
                if fuzzy_hit {
                    weighted_matches += 0.85;
                }
            }
        }
        let coverage = weighted_matches / words_1.len() as f64;
        if coverage >= 0.65 {
            let token_sim = 0.35 * lev_sim + 0.65 * coverage;
            return lev_sim.max(token_sim);
        }
    }

    lev_sim
}

/// Extracts (set_code, collector_number) from MTG bottom collector footer text when present
/// (e.g. "217/361 M\nCMR • EN SVETLIN VELINOV" -> Some(("cmr", "217"))).
pub(crate) fn extract_set_and_collector_from_bottom_info(
    bottom_info: &str,
) -> Option<(String, String)> {
    let text = bottom_info.to_uppercase();
    if text.trim().is_empty() {
        return None;
    }

    // 1. Extract collector number: look for NNN/MMM pattern first (e.g. 217/361 or 0217/0361)
    let mut collector_num: Option<String> = None;
    let chars: Vec<char> = text.chars().collect();
    for i in 0..chars.len() {
        if chars[i] == '/' && i > 0 && i + 1 < chars.len() {
            // Walk backward for numerator digits
            let mut start = i;
            while start > 0 && chars[start - 1].is_ascii_digit() {
                start -= 1;
            }
            // Walk forward for denominator digits
            let mut end = i + 1;
            while end < chars.len() && chars[end].is_ascii_digit() {
                end += 1;
            }
            let num_len = i - start;
            let den_len = end - (i + 1);
            if (1..=4).contains(&num_len) && (2..=4).contains(&den_len) {
                let raw_num: String = chars[start..i].iter().collect();
                let trimmed_num = raw_num.trim_start_matches('0');
                let final_num = if trimmed_num.is_empty() {
                    "0"
                } else {
                    trimmed_num
                };
                collector_num = Some(final_num.to_string());
                break;
            }
        }
    }

    // Also support modern collector format like "M 0217" or "R 0121" or "C 0045"
    if collector_num.is_none() {
        let tokens: Vec<&str> = text
            .split(|c: char| !c.is_ascii_alphanumeric())
            .filter(|t| !t.is_empty())
            .collect();
        for w in tokens.windows(2) {
            if matches!(w[0], "C" | "U" | "R" | "M" | "L" | "S" | "P")
                && w[1].len() >= 3
                && w[1].len() <= 4
                && w[1].chars().all(|c| c.is_ascii_digit())
            {
                let trimmed = w[1].trim_start_matches('0');
                let final_num = if trimmed.is_empty() { "0" } else { trimmed };
                collector_num = Some(final_num.to_string());
                break;
            }
        }
    }

    let col_num = collector_num?;

    // 2. Extract 3-character set code (typically precedes language code EN/IT/FR/DE/ES/JP/PT)
    let ignored_words = [
        "THE", "AND", "FOR", "NOT", "LLC", "INC", "TM", "WOT", "ILL", "EN", "IT", "FR", "DE", "ES",
        "PT", "JA", "JP", "KO", "ZHS", "ZHT", "RU",
    ];
    let lang_codes = ["EN", "IT", "FR", "DE", "ES", "PT", "JA", "JP"];
    let tokens: Vec<&str> = text
        .split(|c: char| !c.is_ascii_alphanumeric())
        .filter(|t| !t.is_empty())
        .collect();

    // Priority A: 3-char alphanumeric token immediately preceding a 2-letter language code (e.g. "CMR • EN")
    for w in tokens.windows(2) {
        if w[0].len() == 3
            && w[0].chars().any(|c| c.is_ascii_alphabetic())
            && !ignored_words.contains(&w[0])
            && lang_codes.contains(&w[1])
        {
            return Some((w[0].to_lowercase(), col_num));
        }
    }

    // Priority B: Any 3-char uppercase/alphanumeric token that isn't a common footer word or pure number
    for &tok in &tokens {
        if tok.len() == 3
            && tok.chars().any(|c| c.is_ascii_alphabetic())
            && !tok.chars().all(|c| c.is_ascii_digit())
            && !ignored_words.contains(&tok)
        {
            return Some((tok.to_lowercase(), col_num));
        }
    }

    None
}

#[derive(Debug, Clone)]
pub struct PythonRunner {
    pub program: PathBuf,
    pub prefix_args: Vec<String>,
}

#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;

#[cfg(target_os = "windows")]
const CREATE_NO_WINDOW: u32 = 0x08000000;

#[inline]
pub fn create_hidden_command<P: AsRef<std::ffi::OsStr>>(program: P) -> Command {
    let mut cmd = Command::new(program);
    #[cfg(target_os = "windows")]
    cmd.creation_flags(CREATE_NO_WINDOW);
    cmd
}

static CACHED_PYTHON: std::sync::OnceLock<Option<PythonRunner>> = std::sync::OnceLock::new();

/// Discovers Python executable on system, prioritizing environments with OpenCV (cv2) and ONNX Runtime installed
fn find_python_executable() -> Option<PythonRunner> {
    // Standard Windows installation paths to inspect
    let standard_paths = [
        PathBuf::from(r"C:\Python314\python.exe"),
        PathBuf::from(r"C:\Python313\python.exe"),
        PathBuf::from(r"C:\Python312\python.exe"),
        PathBuf::from(r"C:\Python311\python.exe"),
    ];

    // Priority 1: Check standard paths with both cv2 and onnxruntime
    for p in &standard_paths {
        if p.exists() {
            if let Ok(output) = create_hidden_command(p)
                .args(["-c", "import cv2; import onnxruntime"])
                .output()
            {
                if output.status.success() {
                    return Some(PythonRunner {
                        program: p.clone(),
                        prefix_args: vec![],
                    });
                }
            }
        }
    }

    // Priority 2: Check py launcher versions (-3.14, -3.13, -3.12, -3.11, -3.15) with both cv2 and onnxruntime
    for ver in ["-3.14", "-3.13", "-3.12", "-3.11", "-3.15"] {
        if let Ok(output) = create_hidden_command("py")
            .args([ver, "-c", "import cv2; import onnxruntime"])
            .output()
        {
            if output.status.success() {
                return Some(PythonRunner {
                    program: PathBuf::from("py"),
                    prefix_args: vec![ver.to_string()],
                });
            }
        }
    }

    // Priority 3: Check generic launchers ("python", "python3", "py") with both cv2 and onnxruntime
    let candidates = ["python", "python3", "py"];
    for cand in candidates {
        if let Ok(output) = create_hidden_command(cand)
            .args(["-c", "import cv2; import onnxruntime"])
            .output()
        {
            if output.status.success() {
                return Some(PythonRunner {
                    program: PathBuf::from(cand),
                    prefix_args: vec![],
                });
            }
        }
    }

    // Priority 4: Check standard paths with cv2 only
    for p in &standard_paths {
        if p.exists() {
            if let Ok(output) = create_hidden_command(p).args(["-c", "import cv2"]).output() {
                if output.status.success() {
                    return Some(PythonRunner {
                        program: p.clone(),
                        prefix_args: vec![],
                    });
                }
            }
        }
    }

    // Priority 5: Check py launcher with -3.15 / -3.14 for cv2 only
    for ver in ["-3.15", "-3.14"] {
        if let Ok(output) = create_hidden_command("py")
            .args([ver, "-c", "import cv2"])
            .output()
        {
            if output.status.success() {
                return Some(PythonRunner {
                    program: PathBuf::from("py"),
                    prefix_args: vec![ver.to_string()],
                });
            }
        }
    }

    // Priority 6: Test generic launchers with cv2 check
    for cand in candidates {
        if let Ok(output) = create_hidden_command(cand)
            .args(["-c", "import cv2"])
            .output()
        {
            if output.status.success() {
                return Some(PythonRunner {
                    program: PathBuf::from(cand),
                    prefix_args: vec![],
                });
            }
        }
    }

    // Priority 7: Fallback to basic version check if cv2 check fails
    for cand in candidates {
        if let Ok(output) = create_hidden_command(cand).arg("--version").output() {
            if output.status.success() {
                return Some(PythonRunner {
                    program: PathBuf::from(cand),
                    prefix_args: vec![],
                });
            }
        }
    }

    None
}

/// Retrieves or discovers cached Python runtime configuration
pub fn get_python_runner() -> Option<PythonRunner> {
    CACHED_PYTHON.get_or_init(find_python_executable).clone()
}

/// Locates the bundled card detection script
pub fn find_detection_script() -> Option<PathBuf> {
    let script_name = "detect_cards.py";
    let candidates = [
        PathBuf::from("src-tauri/scripts").join(script_name),
        PathBuf::from("scripts").join(script_name),
        PathBuf::from("../src-tauri/scripts").join(script_name),
    ];

    candidates.into_iter().find(|path| path.exists())
}

/// Locates standalone compiled recognition worker executable (for zero-dependency systems)
pub fn find_detection_worker() -> Option<PathBuf> {
    let worker_name = if cfg!(windows) {
        "manateca-worker.exe"
    } else {
        "manateca-worker"
    };

    let mut candidates = Vec::new();

    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            candidates.push(dir.join("bin").join("manateca-worker").join(worker_name));
            candidates.push(
                dir.join("resources")
                    .join("bin")
                    .join("manateca-worker")
                    .join(worker_name),
            );
            candidates.push(dir.join(worker_name));
            candidates.push(dir.join("resources").join(worker_name));
        }
    }

    candidates.extend([
        PathBuf::from("src-tauri/bin/manateca-worker").join(worker_name),
        PathBuf::from("bin/manateca-worker").join(worker_name),
    ]);

    if let Ok(appdata) = std::env::var("APPDATA") {
        candidates.push(
            PathBuf::from(&appdata)
                .join("com.mtgcollectionmanager.desktop")
                .join("bin")
                .join("manateca-worker")
                .join(worker_name),
        );
        candidates.push(
            PathBuf::from(&appdata)
                .join("com.mtgcollectionmanager.desktop")
                .join("runtime")
                .join(worker_name),
        );
    }

    candidates.into_iter().find(|path| path.exists())
}

pub struct RecognitionEngine {
    card_service: Arc<CardIdentificationService>,
    db: Option<Arc<crate::db::Database>>,
    pub ai_model_path: Option<PathBuf>,
}

impl RecognitionEngine {
    pub fn new(card_service: Arc<CardIdentificationService>) -> Self {
        Self {
            card_service,
            db: None,
            ai_model_path: None,
        }
    }

    pub fn with_database(
        card_service: Arc<CardIdentificationService>,
        db: Arc<crate::db::Database>,
    ) -> Self {
        Self {
            card_service,
            db: Some(db),
            ai_model_path: None,
        }
    }

    pub fn with_ai_model(mut self, model_path: Option<PathBuf>) -> Self {
        self.ai_model_path = model_path;
        self
    }

    /// Routes raw card detection to the dedicated recognition strategy based on acquisition source
    pub(crate) async fn process_raw_detection(
        &self,
        raw: RawCardDetection,
        crop_id: Option<String>,
        source_image_path: Option<String>,
        settings: &ScanSettingsDto,
    ) -> DetectedCardCropDto {
        let source = settings.acquisition_source.as_deref().unwrap_or("webcam");

        if source == "flatbed" || source == "file" {
            self.process_flatbed_detection(raw, crop_id, source_image_path, settings)
                .await
        } else {
            self.process_webcam_detection(raw, crop_id, source_image_path, settings)
                .await
        }
    }

    /// Strategy A: Physical Flatbed Scanner — OCR-First Recognition
    ///
    /// Preserves the working high-resolution OCR pipeline:
    /// - High-resolution, static images under controlled acquisition conditions
    /// - Tesseract OCR card name, collector number and set code extraction
    /// - Primary candidate matching via Scryfall database/cache
    /// - Strict collector number and set identification in Normal Scan
    /// - Visual artwork matching used ONLY as an optional secondary confirmation/boost signal if present
    /// - Functions 100% autonomously without requiring the artwork reference catalog to be downloaded
    async fn process_flatbed_detection(
        &self,
        raw: RawCardDetection,
        crop_id: Option<String>,
        source_image_path: Option<String>,
        settings: &ScanSettingsDto,
    ) -> DetectedCardCropDto {
        let final_id = crop_id.unwrap_or_else(|| Uuid::new_v4().to_string());
        let scan_mode = settings
            .scan_mode
            .clone()
            .unwrap_or_else(|| "normal".to_string()); // Flatbed default is normal scan
        let threshold = settings.confidence_threshold.unwrap_or(0.70);
        let set_lock = settings.set_lock.clone().filter(|s| !s.trim().is_empty());
        let preferred_lang = settings
            .preferred_language
            .clone()
            .filter(|s| !s.trim().is_empty() && s != "any");
        let foil_pref = settings
            .foil_preference
            .clone()
            .unwrap_or_else(|| "nonfoil".to_string());
        let default_finish = if foil_pref == "foil" {
            "foil".to_string()
        } else {
            "nonfoil".to_string()
        };

        let ocr_title = raw.ocr_cleaned_title.clone().unwrap_or_default();
        let target_phash = raw.phash_64.as_deref().and_then(|s| s.parse::<u64>().ok());
        let target_dh_h = raw
            .dhash_h_64
            .as_deref()
            .and_then(|s| s.parse::<u64>().ok());
        let target_dh_v = raw
            .dhash_v_64
            .as_deref()
            .and_then(|s| s.parse::<u64>().ok());

        // Optional secondary artwork signal (never blocks or degrades flatbed OCR pipeline)
        let mut best_art_match: Option<crate::scryfall::ArtworkMatchCandidateDto> = None;
        let mut visual_sim = 0.0;
        if let (Some(ph), Some(db)) = (target_phash, &self.db) {
            if let Ok(conn) = db.get_conn().lock() {
                if let Ok(matches) =
                    crate::scryfall::ScryfallArtworkIndexService::find_artwork_matches(
                        &conn,
                        ph,
                        target_dh_h,
                        target_dh_v,
                        raw.neural_embedding.as_deref(),
                        raw.ocr_cleaned_title.as_deref(),
                        5,
                    )
                {
                    if let Some(top_art) = matches.first() {
                        visual_sim = top_art.visual_similarity;
                        best_art_match = Some(top_art.clone());
                    }
                }
            }
        }

        // Primary OCR Title Search
        let mut candidate_cards = Vec::new();
        let mut suggested_card: Option<ScryfallSearchResult> = None;
        let mut selected_printing: Option<ScryfallSearchResult> = None;
        let mut is_auto_selected = false;
        let mut confidence_score = 0.0;
        let mut confidence_status = "no_match".to_string();

        let mut resolved_results = Vec::new();

        // The printed edition and collector number can resolve a title with
        // OCR typos. Require a language marker beside the edition and agreement
        // with the readable part of the title before trusting this route.
        let mut verified_footer = false;
        let mut scryfall_rate_limited = false;
        if let Some(footer) = raw.ocr_bottom_info.as_deref() {
            if let Some((set_code, number)) = extract_set_and_collector_from_bottom_info(footer) {
                let tokens: Vec<&str> = footer
                    .split(|c: char| !c.is_ascii_alphanumeric())
                    .filter(|word| !word.is_empty())
                    .collect();
                let language = tokens
                    .windows(2)
                    .find(|pair| {
                        pair[0].eq_ignore_ascii_case(&set_code)
                            && matches!(
                                pair[1].to_ascii_lowercase().as_str(),
                                "en" | "it"
                                    | "fr"
                                    | "de"
                                    | "es"
                                    | "pt"
                                    | "ja"
                                    | "ko"
                                    | "ru"
                                    | "zhs"
                                    | "zht"
                            )
                    })
                    .map(|pair| pair[1].to_ascii_lowercase());
                if let Some(language) = language {
                    if set_lock
                        .as_ref()
                        .is_none_or(|lock| lock.eq_ignore_ascii_case(&set_code))
                    {
                        match self
                            .card_service
                            .identify_by_set_and_number_lang(&set_code, &number, Some(&language))
                            .await
                        {
                            Ok(card) => {
                                let name = card.printed_name.as_deref().unwrap_or(&card.name);
                                let agreement = string_similarity(&ocr_title, name)
                                    .max(string_similarity(&ocr_title, &card.name));
                                if ocr_title.trim().is_empty() || agreement >= 0.68 {
                                    resolved_results.push(card.to_search_result());
                                    verified_footer = true;
                                }
                            }
                            Err(crate::error::AppError::RateLimit(msg)) => {
                                log::warn!(
                                    "Recognition paused Scryfall footer lookup on HTTP 429: {msg}"
                                );
                                scryfall_rate_limited = true;
                            }
                            Err(_) => {}
                        }
                    }
                }
            }
        }

        // 1. Primary OCR Title Search
        if !scryfall_rate_limited && resolved_results.is_empty() && !ocr_title.trim().is_empty() {
            match self
                .card_service
                .search_cards(ocr_title.trim(), 1, Some("any"))
                .await
            {
                Ok(candidates) => resolved_results = candidates,
                Err(crate::error::AppError::RateLimit(msg)) => {
                    log::warn!(
                        "Recognition aborted further Scryfall fallbacks due to HTTP 429: {msg}"
                    );
                    scryfall_rate_limited = true;
                }
                Err(_) => {}
            }

            // Resilient Fallback 1a: Search at most the single longest distinctive word (len >= 4)
            if resolved_results.is_empty() && !scryfall_rate_limited {
                let cleaned_term =
                    ocr_title.replace(|c: char| !c.is_alphanumeric() && !c.is_whitespace(), " ");
                let mut words: Vec<&str> = cleaned_term
                    .split_whitespace()
                    .filter(|w| w.len() >= 4)
                    .collect();
                words.sort_by_key(|w| std::cmp::Reverse(w.len()));

                if let Some(word) = words.first() {
                    match self.card_service.search_cards(word, 1, Some("any")).await {
                        Ok(candidates) => {
                            for cand in candidates {
                                if !resolved_results.iter().any(
                                    |existing: &ScryfallSearchResult| {
                                        existing.scryfall_id == cand.scryfall_id
                                    },
                                ) {
                                    resolved_results.push(cand);
                                }
                            }
                        }
                        Err(crate::error::AppError::RateLimit(_)) => {
                            scryfall_rate_limited = true;
                        }
                        Err(_) => {}
                    }
                }
            }
        }

        // Resilient Fallback 1b: If OCR title yielded no cards or was empty, try collector number + set code from bottom info!
        let mut resolved_via_collector_footer = false;
        if resolved_results.is_empty() && !scryfall_rate_limited {
            if let Some(ref bot_info) = raw.ocr_bottom_info {
                if let Some((set_code, col_num)) =
                    extract_set_and_collector_from_bottom_info(bot_info)
                {
                    match self
                        .card_service
                        .identify_by_set_and_number(&set_code, &col_num)
                        .await
                    {
                        Ok(card) => {
                            resolved_results = vec![card.to_search_result()];
                            resolved_via_collector_footer = true;
                        }
                        Err(crate::error::AppError::RateLimit(_)) => {
                            scryfall_rate_limited = true;
                        }
                        Err(_) => {}
                    }
                }
            }
        }

        // Resilient Fallback 1c: If best artwork match has visual similarity >= 0.65 (not low) and is not yet in resolved_results, include it as a candidate!
        if !scryfall_rate_limited {
            if let Some(ref art) = best_art_match.as_ref().filter(|_| !verified_footer) {
                if visual_sim >= 0.65 && art.confidence_category != "low" {
                    let already_has_art = resolved_results.iter().any(|c| {
                        c.oracle_id
                            .as_deref()
                            .map(|o| o.eq_ignore_ascii_case(&art.oracle_id))
                            .unwrap_or(false)
                            || c.name.eq_ignore_ascii_case(&art.card_name)
                    });
                    if !already_has_art {
                        if let Ok(candidates) = self
                            .card_service
                            .search_cards(&art.card_name, 1, Some("any"))
                            .await
                        {
                            for cand in candidates {
                                if !resolved_results
                                    .iter()
                                    .any(|existing| existing.scryfall_id == cand.scryfall_id)
                                {
                                    resolved_results.push(cand);
                                }
                            }
                        }
                    }
                }
            }
        }

        if !resolved_results.is_empty() {
            let mut results = resolved_results;
            let effective_query: String = if verified_footer || resolved_via_collector_footer {
                results[0].name.clone()
            } else if !ocr_title.trim().is_empty() {
                ocr_title.trim().to_string()
            } else if let Some(ref art) = best_art_match {
                art.card_name.clone()
            } else {
                String::new()
            };

            // Rank results by string similarity to query (or visual similarity when matching best artwork)
            results.sort_by(|a, b| {
                let name_a = a.printed_name.as_deref().unwrap_or(&a.name);
                let name_b = b.printed_name.as_deref().unwrap_or(&b.name);
                let mut sim_a = string_similarity(&effective_query, name_a)
                    .max(string_similarity(&effective_query, &a.name));
                let mut sim_b = string_similarity(&effective_query, name_b)
                    .max(string_similarity(&effective_query, &b.name));
                if let Some(ref art) = best_art_match {
                    let a_matches_art = a
                        .oracle_id
                        .as_deref()
                        .map(|o| o.eq_ignore_ascii_case(&art.oracle_id))
                        .unwrap_or(false)
                        || a.name.eq_ignore_ascii_case(&art.card_name);
                    let b_matches_art = b
                        .oracle_id
                        .as_deref()
                        .map(|o| o.eq_ignore_ascii_case(&art.oracle_id))
                        .unwrap_or(false)
                        || b.name.eq_ignore_ascii_case(&art.card_name);
                    if a_matches_art && visual_sim >= 0.65 {
                        sim_a = sim_a.max(visual_sim);
                    }
                    if b_matches_art && visual_sim >= 0.65 {
                        sim_b = sim_b.max(visual_sim);
                    }
                }
                sim_b
                    .partial_cmp(&sim_a)
                    .unwrap_or(std::cmp::Ordering::Equal)
            });

            let top = results[0].clone();
            let top_name = top.printed_name.as_deref().unwrap_or(&top.name);
            let ocr_sim = string_similarity(&effective_query, top_name)
                .max(string_similarity(&effective_query, &top.name));

            let matches_art = if let Some(ref art) = best_art_match {
                top.oracle_id
                    .as_deref()
                    .map(|o| o.eq_ignore_ascii_case(&art.oracle_id))
                    .unwrap_or(false)
                    || top.name.eq_ignore_ascii_case(&art.card_name)
            } else {
                false
            };

            // Primary confidence for flatbed is OCR string similarity, boosted or rescued by artwork
            confidence_score = if matches_art {
                visual_sim.max(ocr_sim)
            } else {
                ocr_sim
            };

            if matches_art && visual_sim >= 0.60 && ocr_sim >= 0.35 {
                confidence_score = (confidence_score + 0.10).min(1.0);
            }

            if confidence_score >= threshold {
                suggested_card = Some(top.clone());

                if verified_footer {
                    selected_printing = Some(top);
                    confidence_status = "high".to_string();
                    candidate_cards = results;
                } else if scan_mode == "quick" {
                    let mut chosen = top.clone();
                    let same_identity = |candidate: &&ScryfallSearchResult| match (
                        &top.oracle_id,
                        &candidate.oracle_id,
                    ) {
                        (Some(a), Some(b)) => a.eq_ignore_ascii_case(b),
                        _ => top.name.eq_ignore_ascii_case(&candidate.name),
                    };
                    if let Some(ref lock) = set_lock {
                        if let Some(matching_set) = results
                            .iter()
                            .filter(same_identity)
                            .find(|c| c.set_code.eq_ignore_ascii_case(lock))
                        {
                            chosen = matching_set.clone();
                        }
                    } else if let Some(ref pref) = preferred_lang {
                        if let Some(matching_lang) = results
                            .iter()
                            .filter(same_identity)
                            .find(|c| c.lang.eq_ignore_ascii_case(pref))
                        {
                            chosen = matching_lang.clone();
                        }
                    }
                    selected_printing = Some(chosen);
                    is_auto_selected = true;
                    confidence_status = "high".to_string();
                    candidate_cards = results;
                } else {
                    // NORMAL SCAN (Flatbed Default):
                    // Strict collector number and set identification using bottom info strip
                    let all_printings = if let Some(oracle_id) = &top.oracle_id {
                        match self.card_service.get_printings(oracle_id).await {
                            Ok(prints) if !prints.is_empty() => prints,
                            _ => results.clone(),
                        }
                    } else {
                        results.clone()
                    };

                    let bottom_info = raw
                        .ocr_bottom_info
                        .as_deref()
                        .unwrap_or_default()
                        .to_uppercase();
                    let raw_full = raw
                        .ocr_raw_text
                        .as_deref()
                        .unwrap_or_default()
                        .to_uppercase();

                    let mut matched_printing: Option<ScryfallSearchResult> = None;

                    if let Some(ref lock) = set_lock {
                        let set_matches: Vec<_> = all_printings
                            .iter()
                            .filter(|p| p.set_code.eq_ignore_ascii_case(lock))
                            .cloned()
                            .collect();

                        if set_matches.len() == 1 {
                            matched_printing = Some(set_matches[0].clone());
                        } else if !set_matches.is_empty() {
                            for p in &set_matches {
                                if bottom_info.contains(&p.collector_number.to_uppercase())
                                    || raw_full.contains(&p.collector_number.to_uppercase())
                                {
                                    matched_printing = Some(p.clone());
                                    break;
                                }
                            }
                        }
                    } else if !bottom_info.is_empty() {
                        for p in &all_printings {
                            let num = p.collector_number.to_uppercase();
                            let set = p.set_code.to_uppercase();
                            if (bottom_info.contains(&num) || raw_full.contains(&num))
                                && (bottom_info.contains(&set) || raw_full.contains(&set))
                            {
                                matched_printing = Some(p.clone());
                                break;
                            }
                        }
                    }

                    if let Some(matched) = matched_printing {
                        selected_printing = Some(matched);
                        is_auto_selected = false;
                        confidence_status = "high".to_string();
                    } else {
                        selected_printing = None;
                        is_auto_selected = false;
                        confidence_status = "candidates".to_string();
                    }

                    candidate_cards = all_printings;
                }
            } else if confidence_score >= 0.45 {
                suggested_card = Some(top);
                candidate_cards = results;
                selected_printing = None;
                is_auto_selected = false;
                confidence_status = "candidates".to_string();
            } else {
                confidence_status = "low".to_string();
            }
        }

        let lang = selected_printing
            .as_ref()
            .map(|p| p.lang.clone())
            .or_else(|| suggested_card.as_ref().map(|p| p.lang.clone()))
            .or_else(|| preferred_lang.clone())
            .unwrap_or_else(|| "en".to_string());

        let artwork_indexed_count = if let Some(db) = &self.db {
            if let Ok(conn) = db.get_conn().lock() {
                let (_, indexed, _, _) =
                    crate::scryfall::ScryfallArtworkIndexService::read_local_status(&conn);
                indexed as u32
            } else {
                0
            }
        } else {
            0
        };

        let top_artwork_candidate = best_art_match.as_ref().map(|a| a.card_name.clone());
        let top_artwork_score = if best_art_match.is_some() {
            Some(visual_sim)
        } else {
            None
        };

        let mut candidate_rejection_reason = None;
        if confidence_status == "no_match" || confidence_status == "low" {
            if !ocr_title.trim().is_empty() {
                candidate_rejection_reason = Some(format!(
                    "Titolo letto tramite OCR ('{}') non trovato su Scryfall.",
                    ocr_title
                ));
            } else {
                candidate_rejection_reason = Some(
                    "Impossibile leggere il titolo della carta tramite OCR. Verifica l'allineamento sul piano dello scanner.".to_string(),
                );
            }
        }

        let is_accepted = is_auto_selected || confidence_status == "high";
        let diag_dir = Path::new(&raw.crop_path)
            .parent()
            .unwrap_or_else(|| Path::new("."))
            .join("diagnostic");
        let mut image_paths = Vec::new();
        for stage_name in &[
            "stage_A_raw_frame.png",
            "stage_C_roi_workspace.png",
            "stage_D_detected_overlay.png",
            "stage_D_card_crop.png",
            "stage_E_artwork_region.png",
            "stage_F_ocr_title_strip.png",
            "stage_F_ocr_region.png",
        ] {
            let p = diag_dir.join(stage_name);
            if p.exists() {
                image_paths.push(p.to_string_lossy().to_string());
            }
        }

        let diagnostic = Some(PipelineDiagnosticDto {
            enabled: true,
            workspace_mode: "flatbed_multicard".to_string(),
            segmentation_performed: true,
            artwork_calls_count: if target_phash.is_some() { 1 } else { 0 },
            ocr_calls_count: 1,
            stage_produced_identity: if suggested_card.is_some() {
                "ocr_first".to_string()
            } else {
                "unresolved".to_string()
            },
            artwork_confidence: visual_sim,
            ocr_confidence: Some(confidence_score),
            is_accepted,
            card_crop_width: raw.card_width.unwrap_or(744),
            card_crop_height: raw.card_height.unwrap_or(1039),
            artwork_crop_width: raw.artwork_width.unwrap_or(628),
            artwork_crop_height: raw.artwork_height.unwrap_or(452),
            diagnostic_image_paths: image_paths,
            model_name: self
                .ai_model_path
                .as_ref()
                .and_then(|p| p.file_stem().map(|s| s.to_string_lossy().to_string())),
            neural_embedding_used: raw.neural_embedding.is_some(),
            corners: raw.corners.clone(),
            card_aspect_ratio: raw.card_aspect_ratio,
            detection_confidence: raw.detection_confidence,
            perspective_corrected: raw.perspective_corrected,
            artwork_indexed_count,
            candidate_rejection_reason,
            top_artwork_candidate,
            top_artwork_score,
            frame_width: raw.frame_width,
            frame_height: raw.frame_height,
            sharpness_score: raw.sharpness_score,
        });

        DetectedCardCropDto {
            id: final_id,
            source_image_path,
            crop_image_url: raw.crop_image_url,
            crop_image_path: Some(raw.crop_path),
            bounding_box: raw.bounding_box,
            orientation_degrees: raw.orientation_degrees,
            ocr_raw_text: raw.ocr_raw_text,
            ocr_cleaned_title: raw.ocr_cleaned_title,
            ocr_bottom_info: raw.ocr_bottom_info,
            phash_64: raw.phash_64,
            dhash_h_64: raw.dhash_h_64,
            dhash_v_64: raw.dhash_v_64,
            visual_similarity_score: Some(visual_sim),
            best_artwork_match: best_art_match,
            detected_language: Some(lang.clone()),
            confidence_score,
            confidence_status: confidence_status.clone(),
            scan_mode,
            is_auto_selected,
            suggested_card,
            candidate_cards,
            selected_printing,
            quantity: 1,
            language: lang,
            finish: default_finish,
            condition: "NM".to_string(),
            location_id: None,
            collection_ids: vec![],
            diagnostic,
        }
    }

    /// Strategy B: Webcam — Artwork-First Recognition
    ///
    /// Dedicated visual recognition workflow:
    /// 1. Searches locally available Scryfall artwork reference index (pHash + dHash + Color)
    /// 2. In Quick Scan:
    ///    - Prioritizes canonical Oracle identity
    ///    - Minimizes unnecessary OCR processing
    ///    - Selects default printing directly when visual confidence is high (>= 0.75)
    ///    - Resolves uncertain or ambiguous matches when visual similarity is moderate
    /// 3. In Normal Scan:
    ///    - Artwork-first candidate retrieval seeds all printings of the matched artwork
    ///    - OCR-assisted verification checks collector number and set code
    ///    - Identifies exact physical printing ONLY when supported by sufficient evidence
    ///    - Requests manual confirmation in the review queue when multiple printings remain plausible
    /// 4. Tolerates moderate blur, lighting variance, and sleeve glare
    /// 5. Does NOT claim visual match when artwork is severely blurred or missing; falls back gracefully to OCR
    async fn process_webcam_detection(
        &self,
        raw: RawCardDetection,
        crop_id: Option<String>,
        source_image_path: Option<String>,
        settings: &ScanSettingsDto,
    ) -> DetectedCardCropDto {
        let final_id = crop_id.unwrap_or_else(|| Uuid::new_v4().to_string());
        let scan_mode = settings
            .scan_mode
            .clone()
            .unwrap_or_else(|| "quick".to_string()); // Webcam default is quick scan
        let threshold = settings.confidence_threshold.unwrap_or(0.70);
        let set_lock = settings.set_lock.clone().filter(|s| !s.trim().is_empty());
        let preferred_lang = settings
            .preferred_language
            .clone()
            .filter(|s| !s.trim().is_empty() && s != "any");
        let foil_pref = settings
            .foil_preference
            .clone()
            .unwrap_or_else(|| "nonfoil".to_string());
        let default_finish = if foil_pref == "foil" {
            "foil".to_string()
        } else {
            "nonfoil".to_string()
        };

        let ocr_title = raw.ocr_cleaned_title.clone().unwrap_or_default();
        let informative_ocr_title = has_informative_ocr_title(&ocr_title);
        let target_phash = raw.phash_64.as_deref().and_then(|s| s.parse::<u64>().ok());
        let target_dh_h = raw
            .dhash_h_64
            .as_deref()
            .and_then(|s| s.parse::<u64>().ok());
        let target_dh_v = raw
            .dhash_v_64
            .as_deref()
            .and_then(|s| s.parse::<u64>().ok());

        let mut artwork_calls_count = 0u32;
        let mut ocr_calls_count = 0u32;
        let stage_produced_identity;

        if target_phash.is_some() {
            artwork_calls_count += 1;
        }

        // 1. Stage 1: Primary Artwork-First Search in Local Scryfall Index
        let mut best_art_match: Option<crate::scryfall::ArtworkMatchCandidateDto> = None;
        let mut visual_sim = 0.0;

        if let (Some(ph), Some(db)) = (target_phash, &self.db) {
            if let Ok(conn) = db.get_conn().lock() {
                if let Ok(matches) =
                    crate::scryfall::ScryfallArtworkIndexService::find_artwork_matches(
                        &conn,
                        ph,
                        target_dh_h,
                        target_dh_v,
                        raw.neural_embedding.as_deref(),
                        informative_ocr_title.then_some(ocr_title.as_str()),
                        5,
                    )
                {
                    if let Some(top_art) = matches.first() {
                        visual_sim = top_art.visual_similarity;
                        best_art_match = Some(top_art.clone());
                    }
                }
            }
        }

        let mut candidate_cards = Vec::new();
        let mut suggested_card: Option<ScryfallSearchResult> = None;
        let mut selected_printing: Option<ScryfallSearchResult> = None;
        let mut is_auto_selected = false;
        let mut confidence_score = 0.0;
        let mut confidence_status = "no_match".to_string();

        let artwork_indexed_count = if let Some(db) = &self.db {
            if let Ok(conn) = db.get_conn().lock() {
                let (_, indexed, _, _) =
                    crate::scryfall::ScryfallArtworkIndexService::read_local_status(&conn);
                indexed as u32
            } else {
                0
            }
        } else {
            0
        };

        let top_artwork_candidate = best_art_match.as_ref().map(|a| a.card_name.clone());
        let top_artwork_score = if best_art_match.is_some() {
            Some(visual_sim)
        } else {
            None
        };

        // 2. Resolve Primary Query Term (Artwork has priority on webcam, strictly calibrated)
        let primary_query_term = if let Some(ref art) = best_art_match {
            if visual_sim >= 0.72 {
                stage_produced_identity = "artwork".to_string();
                Some(art.card_name.clone())
            } else if informative_ocr_title {
                stage_produced_identity = "ocr_fallback".to_string();
                ocr_calls_count += 1;
                Some(ocr_title.trim().to_string())
            } else if visual_sim >= 0.70 && art.confidence_category != "low" {
                stage_produced_identity = "artwork_provisional".to_string();
                Some(art.card_name.clone())
            } else {
                stage_produced_identity = "unresolved".to_string();
                None
            }
        } else if informative_ocr_title {
            stage_produced_identity = "ocr_fallback".to_string();
            ocr_calls_count += 1;
            Some(ocr_title.trim().to_string())
        } else {
            stage_produced_identity = "unresolved".to_string();
            None
        };

        if let Some(ref search_term) = primary_query_term {
            let mut scryfall_rate_limited = false;
            let mut resolved_results = match self
                .card_service
                .search_cards(search_term, 1, Some("any"))
                .await
            {
                Ok(list) => list,
                Err(crate::error::AppError::RateLimit(msg)) => {
                    log::warn!("Recognition paused Scryfall queries due to HTTP 429: {msg}");
                    scryfall_rate_limited = true;
                    Vec::new()
                }
                Err(_) => Vec::new(),
            };

            let best_sim = |list: &[ScryfallSearchResult]| -> f64 {
                list.iter()
                    .map(|c| {
                        let pn = c.printed_name.as_deref().unwrap_or(&c.name);
                        string_similarity(search_term, pn)
                            .max(string_similarity(search_term, &c.name))
                    })
                    .fold(0.0f64, f64::max)
            };

            // Resilient Fallback A: Check local 56,521-card scryfall_artworks table BEFORE firing extra Scryfall queries
            if resolved_results.is_empty() || best_sim(&resolved_results) < 0.68 {
                if let Some(db) = &self.db {
                    if let Ok(conn) = db.get_conn().lock() {
                        if let Ok(art_cands) =
                            crate::scryfall::ScryfallArtworkIndexService::search_artworks_by_name(
                                &conn,
                                search_term,
                                15,
                            )
                        {
                            for cand in art_cands {
                                if !resolved_results
                                    .iter()
                                    .any(|ex| ex.scryfall_id == cand.scryfall_id)
                                {
                                    resolved_results.push(cand);
                                }
                            }
                        }
                    }
                }
            }

            // Resilient Fallback B: If still empty/weak and not rate-limited, try at most 1 longest distinctive word (>= 4 chars)
            if !scryfall_rate_limited
                && (resolved_results.is_empty() || best_sim(&resolved_results) < 0.68)
                && (!ocr_title.trim().is_empty() || stage_produced_identity == "ocr_fallback")
            {
                let cleaned_term =
                    search_term.replace(|c: char| !c.is_alphanumeric() && !c.is_whitespace(), " ");
                let mut words: Vec<&str> = cleaned_term
                    .split_whitespace()
                    .filter(|w| w.chars().count() >= 4)
                    .collect();
                words.sort_by_key(|w| std::cmp::Reverse(w.chars().count()));

                if let Some(word) = words.first() {
                    match self.card_service.search_cards(word, 1, Some("any")).await {
                        Ok(candidates) => {
                            for cand in candidates {
                                if !resolved_results
                                    .iter()
                                    .any(|ex| ex.scryfall_id == cand.scryfall_id)
                                {
                                    resolved_results.push(cand);
                                }
                            }
                        }
                        Err(crate::error::AppError::RateLimit(_)) => {
                            scryfall_rate_limited = true;
                        }
                        Err(_) => {}
                    }
                }
            }

            // Resilient Fallback C: Collector number + set code from bottom info strip
            if resolved_results.is_empty() && !scryfall_rate_limited {
                if let Some(ref bot_info) = raw.ocr_bottom_info {
                    if let Some((set_code, col_num)) =
                        extract_set_and_collector_from_bottom_info(bot_info)
                    {
                        if let Ok(card) = self
                            .card_service
                            .identify_by_set_and_number(&set_code, &col_num)
                            .await
                        {
                            resolved_results.push(card.to_search_result());
                        }
                    }
                }
            }

            if !resolved_results.is_empty() {
                let mut results = resolved_results;
                results.sort_by(|a, b| {
                    let sim_a = string_similarity(search_term, &a.name).max(
                        a.printed_name
                            .as_deref()
                            .map(|pn| string_similarity(search_term, pn))
                            .unwrap_or(0.0),
                    );
                    let sim_b = string_similarity(search_term, &b.name).max(
                        b.printed_name
                            .as_deref()
                            .map(|pn| string_similarity(search_term, pn))
                            .unwrap_or(0.0),
                    );
                    sim_b
                        .partial_cmp(&sim_a)
                        .unwrap_or(std::cmp::Ordering::Equal)
                });

                let top = results[0].clone();
                let ocr_sim = if informative_ocr_title {
                    let sim_eng = string_similarity(&ocr_title, &top.name);
                    let sim_printed = top
                        .printed_name
                        .as_deref()
                        .map(|pn| string_similarity(&ocr_title, pn))
                        .unwrap_or(0.0);
                    sim_eng.max(sim_printed)
                } else {
                    0.0
                };

                if scan_mode == "quick" {
                    // ==========================================
                    // QUICK SCAN (WEBCAM):
                    // Artwork-First, Prioritize Oracle Identity
                    // ==========================================
                    if visual_sim >= 0.75 {
                        // High visual confidence: Oracle identity definitively resolved!
                        // Minimize unnecessary OCR dependency.
                        confidence_score = visual_sim;
                        suggested_card = Some(top.clone());

                        let mut chosen = top.clone();
                        if let Some(ref lock) = set_lock {
                            if let Some(matching_set) = results
                                .iter()
                                .find(|c| c.set_code.eq_ignore_ascii_case(lock))
                            {
                                chosen = matching_set.clone();
                            }
                        } else if let Some(ref pref) = preferred_lang {
                            if let Some(matching_lang) =
                                results.iter().find(|c| c.lang.eq_ignore_ascii_case(pref))
                            {
                                chosen = matching_lang.clone();
                            }
                        }

                        selected_printing = Some(chosen);
                        is_auto_selected = true;
                        confidence_status = "high".to_string();
                        candidate_cards = results;
                    } else if visual_sim >= 0.60 {
                        // Moderate visual confidence: cross-check with OCR if available
                        if informative_ocr_title {
                            if ocr_sim >= 0.60 {
                                // Reinforced agreement
                                confidence_score = (0.70 * visual_sim + 0.30 * ocr_sim).min(1.0);
                                suggested_card = Some(top.clone());
                                selected_printing = Some(top.clone());
                                is_auto_selected = true;
                                confidence_status = "high".to_string();
                                candidate_cards = results;
                            } else if ocr_sim >= 0.40 {
                                // Ambiguous / uncertain match
                                confidence_score = visual_sim;
                                suggested_card = Some(top);
                                selected_printing = None;
                                is_auto_selected = false;
                                confidence_status = "candidates".to_string();
                                candidate_cards = results;
                            } else {
                                // Conflict
                                confidence_score = visual_sim * 0.70;
                                suggested_card = Some(top);
                                selected_printing = None;
                                is_auto_selected = false;
                                confidence_status = "candidates".to_string();
                                candidate_cards = results;
                            }
                        } else {
                            // No OCR text readable, but visual similarity moderate
                            confidence_score = visual_sim;
                            suggested_card = Some(top);
                            selected_printing = None;
                            is_auto_selected = false;
                            confidence_status = "candidates".to_string();
                            candidate_cards = results;
                        }
                    } else if informative_ocr_title && ocr_sim >= threshold {
                        // Artwork was weak, but OCR text was clearly readable
                        confidence_score = ocr_sim;
                        suggested_card = Some(top.clone());
                        selected_printing = Some(top);
                        is_auto_selected = ocr_sim >= 0.75;
                        confidence_status = if ocr_sim >= 0.75 {
                            "high".to_string()
                        } else {
                            "candidates".to_string()
                        };
                        candidate_cards = results;
                    } else {
                        // Both visual artwork and OCR were insufficient
                        confidence_score = visual_sim.max(ocr_sim);
                        confidence_status = "low".to_string();
                    }
                } else {
                    // ==========================================
                    // NORMAL SCAN (WEBCAM):
                    // Artwork-First Candidate Retrieval, OCR-Assisted Verification
                    // ==========================================
                    let all_printings = if let Some(oracle_id) = &top.oracle_id {
                        match self.card_service.get_printings(oracle_id).await {
                            Ok(prints) if !prints.is_empty() => prints,
                            _ => results.clone(),
                        }
                    } else {
                        results.clone()
                    };

                    let bottom_info = raw
                        .ocr_bottom_info
                        .as_deref()
                        .unwrap_or_default()
                        .to_uppercase();
                    let raw_full = raw
                        .ocr_raw_text
                        .as_deref()
                        .unwrap_or_default()
                        .to_uppercase();

                    let mut matched_printing: Option<ScryfallSearchResult> = None;

                    // Check exact collector number & set code
                    if let Some(ref lock) = set_lock {
                        let set_matches: Vec<_> = all_printings
                            .iter()
                            .filter(|p| p.set_code.eq_ignore_ascii_case(lock))
                            .cloned()
                            .collect();

                        if set_matches.len() == 1 {
                            matched_printing = Some(set_matches[0].clone());
                        } else if !set_matches.is_empty() {
                            for p in &set_matches {
                                if bottom_info.contains(&p.collector_number.to_uppercase())
                                    || raw_full.contains(&p.collector_number.to_uppercase())
                                {
                                    matched_printing = Some(p.clone());
                                    break;
                                }
                            }
                        }
                    } else if !bottom_info.is_empty() {
                        for p in &all_printings {
                            let num = p.collector_number.to_uppercase();
                            let set = p.set_code.to_uppercase();
                            if (bottom_info.contains(&num) || raw_full.contains(&num))
                                && (bottom_info.contains(&set) || raw_full.contains(&set))
                            {
                                matched_printing = Some(p.clone());
                                break;
                            }
                        }
                    }

                    suggested_card = Some(top);

                    if let Some(matched) = matched_printing {
                        // Exact physical printing supported by sufficient evidence!
                        selected_printing = Some(matched);
                        is_auto_selected = false;
                        confidence_score = (0.60 * visual_sim + 0.40).min(1.0);
                        confidence_status = "high".to_string();
                    } else {
                        // Multiple printings plausible: request manual confirmation in queue
                        selected_printing = None;
                        is_auto_selected = false;
                        confidence_score = if visual_sim >= 0.60 {
                            visual_sim
                        } else {
                            ocr_sim
                        };
                        confidence_status = "candidates".to_string();
                    }

                    candidate_cards = all_printings;
                }
            }
        }

        let lang = selected_printing
            .as_ref()
            .map(|p| p.lang.clone())
            .or_else(|| suggested_card.as_ref().map(|p| p.lang.clone()))
            .or_else(|| preferred_lang.clone())
            .unwrap_or_else(|| "en".to_string());

        let ws_mode = settings
            .workspace_mode
            .clone()
            .unwrap_or_else(|| "single_card".to_string());
        let seg_performed = ws_mode == "multi_card";
        let is_accepted = is_auto_selected || confidence_status == "high";
        let diag_dir = Path::new(&raw.crop_path)
            .parent()
            .unwrap_or_else(|| Path::new("."))
            .join("diagnostic");
        let mut image_paths = Vec::new();
        for stage_name in &[
            "stage_A_raw_frame.png",
            "stage_C_roi_workspace.png",
            "stage_D_detected_overlay.png",
            "stage_D_card_crop.png",
            "stage_E_artwork_region.png",
            "stage_F_ocr_title_strip.png",
            "stage_F_ocr_region.png",
        ] {
            let p = diag_dir.join(stage_name);
            if p.exists() {
                image_paths.push(p.to_string_lossy().to_string());
            }
        }

        let mut candidate_rejection_reason = None;
        if confidence_status == "no_match" || confidence_status == "low" {
            if artwork_indexed_count < 500 {
                candidate_rejection_reason = Some(format!(
                    "Catalogo artwork locale quasi vuoto ({} carte indicizzate su 35.000+). Sincronizza il catalogo Scryfall per abilitare il riconoscimento visivo rapido.",
                    artwork_indexed_count
                ));
            } else if visual_sim < 0.55 && ocr_title.trim().is_empty() {
                candidate_rejection_reason = Some(
                    "Nessuna corrispondenza visiva sufficiente e testo del titolo non leggibile. Regola la messa a fuoco manuale della webcam o l'illuminazione.".to_string(),
                );
            } else if !ocr_title.trim().is_empty() && suggested_card.is_none() {
                candidate_rejection_reason = Some(format!(
                    "Testo OCR ('{}') non trovato nel catalogo Scryfall. Verifica inquadratura o messa a fuoco.",
                    ocr_title
                ));
            } else {
                candidate_rejection_reason = Some(
                    "Confidenza di riconoscimento inferiore alla soglia minima. Regola nitidezza o inquadratura.".to_string(),
                );
            }
        }

        let diagnostic = Some(PipelineDiagnosticDto {
            enabled: true,
            workspace_mode: ws_mode,
            segmentation_performed: seg_performed,
            artwork_calls_count,
            ocr_calls_count,
            stage_produced_identity,
            artwork_confidence: visual_sim,
            ocr_confidence: if !ocr_title.trim().is_empty() {
                Some(confidence_score)
            } else {
                None
            },
            is_accepted,
            card_crop_width: raw.card_width.unwrap_or(744),
            card_crop_height: raw.card_height.unwrap_or(1039),
            artwork_crop_width: raw.artwork_width.unwrap_or(628),
            artwork_crop_height: raw.artwork_height.unwrap_or(452),
            diagnostic_image_paths: image_paths,
            model_name: self
                .ai_model_path
                .as_ref()
                .and_then(|p| p.file_stem().map(|s| s.to_string_lossy().to_string())),
            neural_embedding_used: raw.neural_embedding.is_some(),
            corners: raw.corners.clone(),
            card_aspect_ratio: raw.card_aspect_ratio,
            detection_confidence: raw.detection_confidence,
            perspective_corrected: raw.perspective_corrected,
            artwork_indexed_count,
            candidate_rejection_reason,
            top_artwork_candidate,
            top_artwork_score,
            frame_width: raw.frame_width,
            frame_height: raw.frame_height,
            sharpness_score: raw.sharpness_score,
        });

        DetectedCardCropDto {
            id: final_id,
            source_image_path,
            crop_image_url: raw.crop_image_url,
            crop_image_path: Some(raw.crop_path),
            bounding_box: raw.bounding_box,
            orientation_degrees: raw.orientation_degrees,
            ocr_raw_text: raw.ocr_raw_text,
            ocr_cleaned_title: raw.ocr_cleaned_title,
            ocr_bottom_info: raw.ocr_bottom_info,
            phash_64: raw.phash_64,
            dhash_h_64: raw.dhash_h_64,
            dhash_v_64: raw.dhash_v_64,
            visual_similarity_score: Some(visual_sim),
            best_artwork_match: best_art_match,
            detected_language: Some(lang.clone()),
            confidence_score,
            confidence_status: confidence_status.clone(),
            scan_mode,
            is_auto_selected,
            suggested_card,
            candidate_cards,
            selected_printing,
            quantity: 1,
            language: lang,
            finish: default_finish,
            condition: "NM".to_string(),
            location_id: None,
            collection_ids: vec![],
            diagnostic,
        }
    }

    /// Full image card segmentation & recognition
    pub async fn process_image_file(
        &self,
        image_path: &Path,
        output_dir: &Path,
        settings: Option<ScanSettingsDto>,
    ) -> AppResult<Vec<DetectedCardCropDto>> {
        if !image_path.exists() {
            return Err(AppError::NotFound(format!(
                "Image file not found: {}",
                image_path.display()
            )));
        }

        let mut cmd = if let Some(worker_path) = find_detection_worker() {
            create_hidden_command(&worker_path)
        } else if let (Some(python), Some(script)) = (get_python_runner(), find_detection_script())
        {
            let mut c = create_hidden_command(&python.program);
            for arg in &python.prefix_args {
                c.arg(arg);
            }
            c.arg(&script);
            c
        } else {
            return Err(AppError::Internal(
                "Neither standalone detection worker nor Python runtime detected".to_string(),
            ));
        };

        cmd.arg("--image")
            .arg(image_path)
            .arg("--outdir")
            .arg(output_dir);

        if let Some(ref s) = settings
            .as_ref()
            .and_then(|st| st.acquisition_source.as_ref())
        {
            cmd.arg("--source").arg(s);
        }
        if let Some(ref m) = settings.as_ref().and_then(|st| st.scan_mode.as_ref()) {
            cmd.arg("--scan-mode").arg(m);
        }

        if let Some(ref model_p) = self.ai_model_path {
            cmd.arg("--model-path").arg(model_p);
        }
        let ws_mode = settings
            .as_ref()
            .and_then(|st| st.workspace_mode.as_deref())
            .unwrap_or_else(|| {
                if settings
                    .as_ref()
                    .and_then(|st| st.acquisition_source.as_deref())
                    == Some("flatbed")
                {
                    "multi_card"
                } else {
                    "single_card"
                }
            });
        cmd.arg("--workspace-mode").arg(ws_mode);

        if let Some(true) = settings.as_ref().and_then(|st| st.diagnostic_mode) {
            let diag_dir = output_dir.join("diagnostic");
            std::fs::create_dir_all(&diag_dir)?;
            cmd.arg("--diagnostic-dir").arg(&diag_dir);
        }

        if let Some(ref model_p) = self.ai_model_path {
            cmd.arg("--model-path").arg(model_p);
        }

        let output = cmd.output().map_err(|e| {
            log::error!("Failed to execute card detection script: {e}");
            AppError::Internal(format!("Failed to execute card detection script: {e}"))
        })?;

        if !output.status.success() {
            let err_msg = String::from_utf8_lossy(&output.stderr);
            log::error!("Card detection script returned error: {err_msg}");
            return Err(AppError::Internal(format!(
                "Card detection script returned error: {err_msg}"
            )));
        }

        let stdout = String::from_utf8_lossy(&output.stdout);
        let cli_result: PythonCliOutput = serde_json::from_str(&stdout).map_err(|e| {
            AppError::Internal(format!(
                "Failed to parse detection script output JSON: {e}\nRaw output: {stdout}"
            ))
        })?;

        if cli_result.status != "success" {
            let msg = cli_result
                .error
                .unwrap_or_else(|| "Unknown detection failure".to_string());
            return Err(AppError::Internal(msg));
        }

        let settings = settings.unwrap_or_default();
        let raw_cards = cli_result.cards.unwrap_or_default();
        let mut processed_crops = Vec::new();

        for raw in raw_cards {
            let processed = self
                .process_raw_detection(
                    raw,
                    None,
                    Some(image_path.to_string_lossy().to_string()),
                    &settings,
                )
                .await;
            processed_crops.push(processed);
        }

        Ok(processed_crops)
    }

    /// Retries recognition on an existing single crop with manual/automatic rotation
    pub async fn retry_crop(
        &self,
        crop_image_path: &Path,
        rotation_degrees: i32,
        manual_orientation: bool,
        crop_id: Option<String>,
        source_image_path: Option<String>,
        settings: Option<ScanSettingsDto>,
    ) -> AppResult<DetectedCardCropDto> {
        if !crop_image_path.exists() {
            return Err(AppError::NotFound(format!(
                "Crop file not found: {}",
                crop_image_path.display()
            )));
        }

        let mut cmd = if let Some(worker_path) = find_detection_worker() {
            create_hidden_command(&worker_path)
        } else if let (Some(python), Some(script)) = (get_python_runner(), find_detection_script())
        {
            let mut c = create_hidden_command(&python.program);
            for arg in &python.prefix_args {
                c.arg(arg);
            }
            c.arg(&script);
            c
        } else {
            return Err(AppError::Internal(
                "Neither standalone detection worker nor Python runtime detected".to_string(),
            ));
        };

        let output_dir = crop_image_path.parent().unwrap_or_else(|| Path::new("."));

        cmd.arg("--image")
            .arg(crop_image_path)
            .arg("--outdir")
            .arg(output_dir)
            .arg("--rotate")
            .arg(rotation_degrees.to_string())
            .arg("--force-single");

        if manual_orientation {
            cmd.arg("--manual");
        }

        if let Some(ref s) = settings
            .as_ref()
            .and_then(|st| st.acquisition_source.as_ref())
        {
            cmd.arg("--source").arg(s);
        }
        if let Some(ref m) = settings.as_ref().and_then(|st| st.scan_mode.as_ref()) {
            cmd.arg("--scan-mode").arg(m);
        }

        if let Some(ref model_p) = self.ai_model_path {
            cmd.arg("--model-path").arg(model_p);
        }

        let output = cmd.output().map_err(|e| {
            log::error!("Failed to execute card retry script: {e}");
            AppError::Internal(format!("Failed to execute card detection script: {e}"))
        })?;

        if !output.status.success() {
            let err_msg = String::from_utf8_lossy(&output.stderr);
            log::error!("Card retry script failed: {err_msg}");
            return Err(AppError::Internal(format!(
                "Card detection script returned error: {err_msg}"
            )));
        }

        let stdout = String::from_utf8_lossy(&output.stdout);
        let cli_result: PythonCliOutput = serde_json::from_str(&stdout).map_err(|e| {
            AppError::Internal(format!(
                "Failed to parse detection script output JSON: {e}\nRaw output: {stdout}"
            ))
        })?;

        if cli_result.status != "success" {
            let msg = cli_result
                .error
                .unwrap_or_else(|| "Unknown retry failure".to_string());
            return Err(AppError::Internal(msg));
        }

        let raw_cards = cli_result.cards.unwrap_or_default();
        if raw_cards.is_empty() {
            return Err(AppError::Internal(
                "No card crop was returned by retry engine".to_string(),
            ));
        }

        let raw = raw_cards.into_iter().next().unwrap();
        let settings = settings.unwrap_or_default();
        let processed = self
            .process_raw_detection(raw, crop_id, source_image_path, &settings)
            .await;

        Ok(processed)
    }
}
