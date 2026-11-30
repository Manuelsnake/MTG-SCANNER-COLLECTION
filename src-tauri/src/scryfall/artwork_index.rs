use flate2::read::GzDecoder;
use log::{info, warn};
use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use std::io::{BufRead, BufReader};
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;

use crate::error::{AppError, AppResult};

const SCRYFALL_USER_AGENT: &str = "ManaTeca/0.1.0 (contact: github/manue)";
const BULK_DATA_API_URL: &str = "https://api.scryfall.com/bulk-data";

pub type DetailedArtworkStatus = (
    i64,            // total_cache_cards
    i64,            // unique_artworks_count
    i64,            // downloaded_images_count
    i64,            // generated_descriptors_count
    i64,            // indexed_artworks_count
    i64,            // oracle_identities_count
    i64,            // has_embeddings_count
    i64,            // active_index_version
    Option<String>, // last_sync
    Option<String>, // last_remote_updated
);

struct ArtworkScoreQuery<'a> {
    target_phash: u64,
    target_dhash_h: Option<u64>,
    target_dhash_v: Option<u64>,
    target_embedding: Option<&'a [f32]>,
    name_hint: Option<&'a str>,
    top_k: usize,
    shortlist: Option<&'a [String]>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ArtworkBulkStatusDto {
    pub bulk_type: String,
    pub remote_updated_at: String,
    pub remote_download_uri: String,
    pub compressed_size_bytes: i64,
    pub local_total_records: i64,
    pub local_indexed_records: i64,
    pub last_sync_completed_at: Option<String>,
    pub update_available: bool,

    // Independent transparent counters
    pub total_card_records: i64,
    pub unique_artworks_count: i64,
    pub downloaded_images_count: i64,
    pub generated_descriptors_count: i64,
    pub indexed_artworks_count: i64,
    pub failed_records_count: i64,
    pub skipped_records_count: i64,
    pub is_engine_ready: bool,
    pub download_completed: bool,
    pub import_completed: bool,
    pub indexing_completed: bool,

    // Multi-dataset and index lifecycle fields
    pub oracle_identities_count: i64,
    pub active_index_version: i64,
    pub index_file_size_bytes: i64,
    pub engine_loaded: bool,
    pub has_embeddings_count: i64,
    pub all_cards_bulk_updated_at: Option<String>,
    pub oracle_cards_bulk_updated_at: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ArtworkIndexingProgressDto {
    pub stage: String,
    pub db_path: String,
    pub worker_path: String,
    pub total_eligible: usize,
    pub processed: usize,
    pub downloaded: usize,
    pub cached: usize,
    pub phash_count: usize,
    pub embeddings_count: usize,
    pub failures: usize,
    pub current_card: Option<String>,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ArtworkIndexingResultDto {
    pub success: bool,
    pub db_path: String,
    pub worker_path: String,
    pub eligible_count: usize,
    pub indexed_count: usize,
    pub total_indexed: usize,
    pub downloaded_count: usize,
    pub cached_count: usize,
    pub phash_count: usize,
    pub embeddings_count: usize,
    pub failures_count: usize,
    pub device_used: String,
    pub model_loaded: bool,
    pub exit_code: i32,
    pub error_message: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ArtworkMatchCandidateDto {
    pub illustration_id: String,
    pub scryfall_id: String,
    pub oracle_id: String,
    pub card_name: String,
    pub set_code: String,
    pub collector_number: String,
    pub image_art_crop_uri: String,
    pub visual_similarity: f64,
    pub hamming_distance: u32,
    pub neural_similarity: Option<f64>,
    pub confidence_category: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RemoteBulkMetadata {
    pub bulk_type: String,
    pub remote_updated_at: String,
    pub remote_download_uri: String,
    pub compressed_size_bytes: i64,
}

#[derive(Debug, Deserialize)]
struct BulkDataResponse {
    data: Vec<BulkDataItem>,
}

#[derive(Debug, Deserialize)]
#[allow(dead_code)]
struct BulkDataItem {
    #[serde(rename = "type")]
    item_type: String,
    id: String,
    updated_at: String,
    jsonl_download_uri: Option<String>,
    download_uri: Option<String>,
    compressed_size: Option<i64>,
}

pub struct ScryfallArtworkIndexService {
    http_client: reqwest::Client,
}

impl ScryfallArtworkIndexService {
    pub fn new() -> Self {
        let http_client = reqwest::Client::builder()
            .user_agent(SCRYFALL_USER_AGENT)
            .timeout(std::time::Duration::from_secs(60))
            .build()
            .unwrap_or_else(|_| reqwest::Client::new());

        Self { http_client }
    }

    /// Fetches all remote bulk data metadata from Scryfall
    pub async fn fetch_all_bulk_metadata(&self) -> AppResult<Vec<RemoteBulkMetadata>> {
        use crate::scryfall::client::{ReqwestTransport, ScryfallTransport};
        let transport = ReqwestTransport::new();
        let raw = transport.get(BULK_DATA_API_URL).await?;
        let body: BulkDataResponse = serde_json::from_str(&raw).map_err(|e| {
            AppError::Network(format!("Failed to parse bulk data response JSON: {e}"))
        })?;

        let mut results = Vec::new();
        for item in body.data {
            let download_uri = item
                .jsonl_download_uri
                .or(item.download_uri)
                .unwrap_or_default();
            let compressed_size = item.compressed_size.unwrap_or(0);

            results.push(RemoteBulkMetadata {
                bulk_type: item.item_type,
                remote_updated_at: item.updated_at,
                remote_download_uri: download_uri,
                compressed_size_bytes: compressed_size,
            });
        }

        Ok(results)
    }

    /// Fetches remote bulk data metadata specifically for unique_artwork
    pub async fn fetch_remote_bulk_metadata(&self) -> AppResult<RemoteBulkMetadata> {
        let all = self.fetch_all_bulk_metadata().await?;
        all.into_iter()
            .find(|item| item.bulk_type == "unique_artwork")
            .ok_or_else(|| {
                AppError::NotFound("unique_artwork bulk dataset not found on Scryfall".to_string())
            })
    }

    /// Reads local artwork table counts and metadata from SQLite synchronously
    pub fn read_local_status(conn: &Connection) -> (i64, i64, Option<String>, Option<String>) {
        let mut local_total = 0i64;
        let mut local_indexed = 0i64;
        let mut last_sync: Option<String> = None;
        let mut last_remote_updated: Option<String> = None;

        let _ = conn.query_row(
            "SELECT COUNT(*), SUM(CASE WHEN is_indexed = 1 THEN 1 ELSE 0 END) FROM scryfall_artworks",
            [],
            |row| {
                local_total = row.get(0).unwrap_or(0);
                local_indexed = row.get(1).unwrap_or(0);
                Ok(())
            },
        );

        let _ = conn.query_row(
            "SELECT updated_at_scryfall, last_sync_completed_at FROM scryfall_bulk_metadata WHERE bulk_type = 'unique_artwork'",
            [],
            |row| {
                last_remote_updated = row.get(0).ok();
                last_sync = row.get(1).ok();
                Ok(())
            },
        );

        (local_total, local_indexed, last_sync, last_remote_updated)
    }

    /// Reads detailed local artwork metrics from SQLite synchronously
    pub fn read_detailed_status(conn: &Connection) -> DetailedArtworkStatus {
        let mut total_cache = 0i64;
        let mut unique_art = 0i64;
        let mut downloaded_img = 0i64;
        let mut gen_desc = 0i64;
        let mut indexed_art = 0i64;
        let mut oracle_identities = 0i64;
        let mut has_embeddings = 0i64;
        let mut active_version = 1i64;
        let mut last_sync: Option<String> = None;
        let mut last_remote_updated: Option<String> = None;

        let _ = conn.query_row("SELECT COUNT(*) FROM scryfall_cache", [], |r| {
            total_cache = r.get(0).unwrap_or(0);
            Ok(())
        });

        let _ = conn.query_row(
            "SELECT COUNT(DISTINCT oracle_id) FROM scryfall_cache WHERE oracle_id IS NOT NULL",
            [],
            |r| {
                oracle_identities = r.get(0).unwrap_or(0);
                Ok(())
            },
        );

        let _ = conn.query_row(
            "SELECT COUNT(*) FROM scryfall_cache WHERE image_cached = 1",
            [],
            |r| {
                downloaded_img = r.get(0).unwrap_or(0);
                Ok(())
            },
        );

        let _ = conn.query_row(
            r#"
            SELECT
                COUNT(*),
                COALESCE(SUM(CASE WHEN phash_64 IS NOT NULL THEN 1 ELSE 0 END), 0),
                COALESCE(SUM(CASE WHEN is_indexed = 1 THEN 1 ELSE 0 END), 0)
            FROM scryfall_artworks
            "#,
            [],
            |row| {
                unique_art = row.get(0).unwrap_or(0);
                gen_desc = row.get(1).unwrap_or(0);
                indexed_art = row.get(2).unwrap_or(0);
                Ok(())
            },
        );

        // Safely check embedding_blob in a separate query to prevent older schema crashes
        let _ = conn.query_row(
            "SELECT COALESCE(SUM(CASE WHEN embedding_blob IS NOT NULL THEN 1 ELSE 0 END), 0) FROM scryfall_artworks",
            [],
            |row| {
                has_embeddings = row.get(0).unwrap_or(0);
                Ok(())
            },
        );

        let _ = conn.query_row(
            "SELECT version FROM artwork_index_metadata WHERE is_active = 1 LIMIT 1",
            [],
            |row| {
                active_version = row.get(0).unwrap_or(1);
                Ok(())
            },
        );

        let _ = conn.query_row(
            "SELECT updated_at_scryfall, last_sync_completed_at FROM scryfall_bulk_metadata WHERE bulk_type = 'unique_artwork'",
            [],
            |row| {
                last_remote_updated = row.get(0).ok();
                last_sync = row.get(1).ok();
                Ok(())
            },
        );

        (
            total_cache,
            unique_art,
            downloaded_img,
            gen_desc,
            indexed_art,
            oracle_identities,
            has_embeddings,
            active_version,
            last_sync,
            last_remote_updated,
        )
    }

    /// Streams and imports the Scryfall unique artwork dataset into SQLite
    pub async fn sync_unique_artworks(
        &self,
        download_uri: &str,
        remote_updated_at: &str,
        conn: &mut Connection,
        cancel_token: Arc<AtomicBool>,
    ) -> AppResult<i64> {
        let trimmed_uri = download_uri.trim();
        if !trimmed_uri.starts_with("https://") {
            return Err(AppError::Validation(
                "Bulk download URI must use HTTPS".into(),
            ));
        }
        let rest = &trimmed_uri["https://".len()..];
        let host = rest
            .split(['/', '?', '#', ':'])
            .next()
            .unwrap_or("")
            .to_ascii_lowercase();
        if !(host == "scryfall.com"
            || host.ends_with(".scryfall.com")
            || host == "scryfall.io"
            || host.ends_with(".scryfall.io"))
        {
            return Err(AppError::Validation(format!(
                "Host '{host}' not allowed for Scryfall bulk download"
            )));
        }

        info!("Beginning Scryfall unique artwork stream download from: {download_uri}");

        let resp = self
            .http_client
            .get(download_uri)
            .send()
            .await
            .map_err(|e| AppError::Network(format!("Failed to stream bulk download: {e}")))?;

        if !resp.status().is_success() {
            return Err(AppError::Network(format!(
                "Bulk download stream returned HTTP error: {}",
                resp.status()
            )));
        }

        let bytes = resp
            .bytes()
            .await
            .map_err(|e| AppError::Network(format!("Failed to read bulk bytes: {e}")))?;

        let cursor = std::io::Cursor::new(bytes);
        let decoder = GzDecoder::new(cursor);
        let reader = BufReader::new(decoder);

        let mut count = 0i64;
        let mut batch: Vec<serde_json::Value> = Vec::with_capacity(1000);

        for line_result in reader.lines() {
            if cancel_token.load(Ordering::Relaxed) {
                warn!("Scryfall artwork sync cancelled by user request.");
                return Ok(count);
            }

            let line = line_result.map_err(|e| {
                AppError::Internal(format!("Error reading decompressed gzip line: {e}"))
            })?;

            if line.trim().is_empty() {
                continue;
            }

            if let Ok(card_json) = serde_json::from_str::<serde_json::Value>(&line) {
                batch.push(card_json);
                if batch.len() >= 1000 {
                    Self::commit_artwork_batch(conn, &batch)?;
                    count += batch.len() as i64;
                    batch.clear();
                }
            }
        }

        if !batch.is_empty() {
            Self::commit_artwork_batch(conn, &batch)?;
            count += batch.len() as i64;
        }

        // Update bulk metadata record
        let now = chrono::Utc::now().to_rfc3339();
        conn.execute(
            r#"
            INSERT INTO scryfall_bulk_metadata (
                bulk_type, scryfall_bulk_id, updated_at_scryfall,
                download_uri, compressed_size_bytes, total_records,
                indexed_records, last_sync_completed_at
            ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
            ON CONFLICT(bulk_type) DO UPDATE SET
                updated_at_scryfall = excluded.updated_at_scryfall,
                download_uri = excluded.download_uri,
                total_records = excluded.total_records,
                last_sync_completed_at = excluded.last_sync_completed_at
            "#,
            params![
                "unique_artwork",
                "unique_artwork",
                remote_updated_at,
                download_uri,
                0i64,
                count,
                0i64,
                now
            ],
        )?;

        info!("Successfully imported {count} Scryfall artwork references.");
        Ok(count)
    }

    fn commit_artwork_batch(conn: &mut Connection, batch: &[serde_json::Value]) -> AppResult<()> {
        let tx = conn.transaction()?;

        {
            let mut stmt = tx.prepare(
                r#"
                INSERT INTO scryfall_artworks (
                    illustration_id, scryfall_id, oracle_id, card_name,
                    card_name_normalized, set_code, collector_number, layout,
                    image_art_crop_uri, is_indexed, created_at, updated_at
                ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, 0, ?10, ?10)
                ON CONFLICT(illustration_id) DO UPDATE SET
                    card_name = excluded.card_name,
                    card_name_normalized = excluded.card_name_normalized,
                    image_art_crop_uri = excluded.image_art_crop_uri,
                    updated_at = excluded.updated_at
                "#,
            )?;

            let now = chrono::Utc::now().to_rfc3339();

            for card in batch {
                let layout = card["layout"].as_str().unwrap_or("normal");
                let scryfall_id = card["id"].as_str().unwrap_or_default();
                let oracle_id = card["oracle_id"].as_str().unwrap_or_default();
                let set_code = card["set"].as_str().unwrap_or_default();
                let collector_number = card["collector_number"].as_str().unwrap_or_default();

                // Multi-faced cards (e.g. transform, flip, modal_dfc) have art per face
                if let Some(faces) = card["card_faces"].as_array() {
                    for face in faces {
                        if let Some(illus_id) = face["illustration_id"].as_str() {
                            let face_name = face["name"].as_str().unwrap_or_default();
                            let norm_name = face_name.to_lowercase();
                            let art_crop =
                                face["image_uris"]["art_crop"].as_str().unwrap_or_default();

                            if !illus_id.is_empty() && !art_crop.is_empty() {
                                let _ = stmt.execute(params![
                                    illus_id,
                                    scryfall_id,
                                    oracle_id,
                                    face_name,
                                    norm_name,
                                    set_code,
                                    collector_number,
                                    layout,
                                    art_crop,
                                    now,
                                ]);
                            }
                        }
                    }
                } else if let Some(illus_id) = card["illustration_id"].as_str() {
                    let name = card["name"].as_str().unwrap_or_default();
                    let norm_name = name.to_lowercase();
                    let art_crop = card["image_uris"]["art_crop"].as_str().unwrap_or_default();

                    if !illus_id.is_empty() && !art_crop.is_empty() {
                        let _ = stmt.execute(params![
                            illus_id,
                            scryfall_id,
                            oracle_id,
                            name,
                            norm_name,
                            set_code,
                            collector_number,
                            layout,
                            art_crop,
                            now,
                        ]);
                    }
                }
            }
        }

        tx.commit()?;
        Ok(())
    }

    /// Two-stage visual matching combining Hamming distance filtering with MobileNetV4 Neural Cosine Similarity
    pub fn find_artwork_matches(
        conn: &Connection,
        target_phash: u64,
        target_dhash_h: Option<u64>,
        target_dhash_v: Option<u64>,
        target_embedding: Option<&[f32]>,
        name_hint: Option<&str>,
        top_k: usize,
    ) -> AppResult<Vec<ArtworkMatchCandidateDto>> {
        Self::score_artworks(
            conn,
            ArtworkScoreQuery {
                target_phash,
                target_dhash_h,
                target_dhash_v,
                target_embedding,
                name_hint,
                top_k,
                shortlist: None,
            },
        )
    }

    pub(crate) fn find_turbo_artwork_matches(
        conn: &Connection,
        phash: u64,
        dhash_h: Option<u64>,
        dhash_v: Option<u64>,
        embedding: Option<&[f32]>,
    ) -> AppResult<Vec<ArtworkMatchCandidateDto>> {
        let mut query = conn.prepare(
            "SELECT illustration_id, phash_64, dhash_h_64, dhash_v_64 FROM scryfall_artworks
             WHERE is_indexed = 1 AND phash_64 IS NOT NULL",
        )?;
        let rows = query.query_map([], |row| {
            Ok((
                row.get::<_, String>(0)?,
                Self::read_hash(row.get(1)?),
                Self::read_hash(row.get(2)?),
                Self::read_hash(row.get(3)?),
            ))
        })?;
        let mut shortlist = std::collections::BinaryHeap::new();
        for (id, p, h, v) in rows.flatten() {
            let Some(p) = p else { continue };
            let primary = (phash ^ p).count_ones();
            let secondary = match (dhash_h, dhash_v, h, v) {
                (Some(a), Some(b), Some(c), Some(d)) => (a ^ c).count_ones() + (b ^ d).count_ones(),
                _ => primary * 2,
            };
            shortlist.push((3 * primary + secondary, id));
            if shortlist.len() > 256 {
                shortlist.pop();
            }
        }
        let ids: Vec<_> = shortlist.into_iter().map(|(_, id)| id).collect();
        if ids.is_empty() {
            return Ok(vec![]);
        }
        Self::score_artworks(
            conn,
            ArtworkScoreQuery {
                target_phash: phash,
                target_dhash_h: dhash_h,
                target_dhash_v: dhash_v,
                target_embedding: embedding,
                name_hint: None,
                top_k: ids.len(),
                shortlist: Some(&ids),
            },
        )
    }

    fn read_hash(value: rusqlite::types::Value) -> Option<u64> {
        match value {
            rusqlite::types::Value::Integer(i) => Some(i as u64),
            rusqlite::types::Value::Real(f) => Some(f as u64),
            rusqlite::types::Value::Text(s) => s
                .parse::<u64>()
                .ok()
                .or_else(|| s.parse::<i64>().ok().map(|i| i as u64))
                .or_else(|| s.parse::<f64>().ok().map(|f| f as u64)),
            _ => None,
        }
    }

    fn score_artworks(
        conn: &Connection,
        query: ArtworkScoreQuery<'_>,
    ) -> AppResult<Vec<ArtworkMatchCandidateDto>> {
        let ArtworkScoreQuery {
            target_phash,
            target_dhash_h,
            target_dhash_v,
            target_embedding,
            name_hint,
            top_k,
            shortlist,
        } = query;
        let mut candidates = Vec::new();

        let mut sql = String::from(
            r#"
            SELECT illustration_id, scryfall_id, oracle_id, card_name,
                   set_code, collector_number, image_art_crop_uri,
                   phash_64, dhash_h_64, dhash_v_64, embedding_blob
            FROM scryfall_artworks
            WHERE is_indexed = 1 AND phash_64 IS NOT NULL
            "#,
        );
        if let Some(ids) = shortlist {
            let placeholders = vec!["?"; ids.len()].join(",");
            sql.push_str(&format!(" AND illustration_id IN ({placeholders})"));
        }
        let mut stmt = conn.prepare(&sql)?;

        let rows = stmt.query_map(
            rusqlite::params_from_iter(shortlist.unwrap_or_default()),
            |row| {
                let illus_id: String = row.get(0)?;
                let scryfall_id: String = row.get(1)?;
                let oracle_id: String = row.get(2)?;
                let card_name: String = row.get(3)?;
                let set_code: String = row.get(4)?;
                let collector_number: String = row.get(5)?;
                let art_uri: String = row.get(6)?;

                let ph_val: rusqlite::types::Value = row.get(7)?;
                let dh_h_val: rusqlite::types::Value = row.get(8)?;
                let dh_v_val: rusqlite::types::Value = row.get(9)?;
                let emb_blob: Option<Vec<u8>> = row.get(10).ok();

                Ok((
                    illus_id,
                    scryfall_id,
                    oracle_id,
                    card_name,
                    set_code,
                    collector_number,
                    art_uri,
                    Self::read_hash(ph_val),
                    Self::read_hash(dh_h_val),
                    Self::read_hash(dh_v_val),
                    emb_blob,
                ))
            },
        )?;

        for item in rows.flatten() {
            let (
                illus_id,
                scryfall_id,
                oracle_id,
                card_name,
                set_code,
                collector_number,
                art_uri,
                ref_phash,
                ref_dh_h,
                ref_dh_v,
                emb_blob,
            ) = item;

            if let Some(ref_ph) = ref_phash {
                let hamming = (target_phash ^ ref_ph).count_ones();
                let phash_sim = 1.0 - (hamming as f64 / 64.0);

                let dhash_sim = match (target_dhash_h, target_dhash_v, ref_dh_h, ref_dh_v) {
                    (Some(t_h), Some(t_v), Some(r_h), Some(r_v)) => {
                        let dh_hamming = (t_h ^ r_h).count_ones() + (t_v ^ r_v).count_ones();
                        1.0 - (dh_hamming as f64 / 128.0)
                    }
                    _ => phash_sim,
                };

                let hash_sim = (0.60 * phash_sim) + (0.40 * dhash_sim);

                // Stage 2: Neural Cosine Similarity (with mean-centering if embedding is present)
                let mut neural_sim: Option<f64> = None;
                if let (Some(t_emb), Some(bytes)) = (target_embedding, emb_blob) {
                    if bytes.len() >= 4000 && t_emb.len() == 1000 {
                        let ref_emb: Vec<f32> = bytes
                            .as_chunks::<4>()
                            .0
                            .iter()
                            .map(|&chunk| f32::from_le_bytes(chunk))
                            .collect();

                        if ref_emb.len() == t_emb.len() {
                            // Apply sample-wise zero-centering to eliminate common ImageNet class bias
                            let t_mean: f32 = t_emb.iter().sum::<f32>() / 1000.0;
                            let ref_mean: f32 = ref_emb.iter().sum::<f32>() / 1000.0;

                            let mut dot = 0.0f32;
                            let mut t_norm_sq = 0.0f32;
                            let mut ref_norm_sq = 0.0f32;

                            for i in 0..1000 {
                                let tc = t_emb[i] - t_mean;
                                let rc = ref_emb[i] - ref_mean;
                                dot += tc * rc;
                                t_norm_sq += tc * tc;
                                ref_norm_sq += rc * rc;
                            }

                            let denom = (t_norm_sq * ref_norm_sq).sqrt();
                            if denom > 1e-6 {
                                let centered_cos = (dot / denom).clamp(-1.0, 1.0);
                                // Map centered cosine [-1.0, 1.0] to [0.0, 1.0] with 0.50 as orthogonal baseline
                                let n_sim = ((centered_cos + 1.0) / 2.0).clamp(0.0, 1.0) as f64;
                                neural_sim = Some(n_sim);
                            } else {
                                // Synthetic constant vector fallback for unit tests
                                let raw_dot: f32 =
                                    t_emb.iter().zip(ref_emb.iter()).map(|(a, b)| a * b).sum();
                                let raw_t: f32 = t_emb.iter().map(|a| a * a).sum::<f32>().sqrt();
                                let raw_r: f32 = ref_emb.iter().map(|b| b * b).sum::<f32>().sqrt();
                                if raw_t > 1e-6 && raw_r > 1e-6 {
                                    let raw_cos =
                                        (raw_dot / (raw_t * raw_r)).clamp(0.0, 1.0) as f64;
                                    neural_sim = Some(raw_cos);
                                }
                            }
                        }
                    }
                }

                // Primary scoring is grounded in perceptual hash (70%) + centered neural embedding (30%),
                // with balanced 50/50 fusion when neural embedding has high confidence (>= 0.80) on real-world photos
                let mut total_sim = if let Some(n_sim) = neural_sim {
                    let base = 0.70 * hash_sim + 0.30 * n_sim;
                    if n_sim >= 0.80 && hash_sim >= 0.56 {
                        base.max(0.50 * hash_sim + 0.50 * n_sim)
                    } else {
                        base
                    }
                } else {
                    hash_sim
                };

                // Name hint reinforcement if available (handles full match or token overlap)
                if let Some(hint) = name_hint {
                    let h_clean = hint.trim().to_lowercase();
                    if !h_clean.is_empty() {
                        let c_lower = card_name.to_lowercase();
                        if c_lower.contains(&h_clean) || h_clean.contains(&c_lower) {
                            total_sim = (total_sim * 1.15).min(1.0);
                        } else {
                            let h_tokens: Vec<&str> = h_clean
                                .split(|c: char| !c.is_alphanumeric())
                                .filter(|w| w.len() >= 3)
                                .collect();
                            let c_tokens: Vec<&str> = c_lower
                                .split(|c: char| !c.is_alphanumeric())
                                .filter(|w| w.len() >= 3)
                                .collect();
                            if h_tokens.iter().any(|ht| c_tokens.contains(ht)) {
                                total_sim = (total_sim * 1.10).min(1.0);
                            }
                        }
                    }
                }

                let n_val = neural_sim.unwrap_or(0.0);
                let confidence_category = if total_sim >= 0.82
                    && (hash_sim >= 0.75 || (n_val >= 0.84 && hash_sim >= 0.58))
                {
                    "high".to_string()
                } else if total_sim >= 0.72
                    && (hash_sim >= 0.68 || (n_val >= 0.80 && hash_sim >= 0.56))
                {
                    "likely".to_string()
                } else if total_sim >= 0.65 {
                    "moderate".to_string()
                } else {
                    "low".to_string()
                };

                candidates.push(ArtworkMatchCandidateDto {
                    illustration_id: illus_id,
                    scryfall_id,
                    oracle_id,
                    card_name,
                    set_code,
                    collector_number,
                    image_art_crop_uri: art_uri,
                    visual_similarity: total_sim,
                    hamming_distance: hamming,
                    neural_similarity: neural_sim,
                    confidence_category,
                });
            }
        }

        candidates.sort_by(|a, b| {
            b.visual_similarity
                .partial_cmp(&a.visual_similarity)
                .unwrap_or(std::cmp::Ordering::Equal)
        });

        candidates.truncate(top_k);
        Ok(candidates)
    }

    /// Indexes a specific artwork record with explicit perceptual hashes and neural embedding blob
    pub fn index_specific_artwork(
        conn: &Connection,
        illustration_id: &str,
        phash_64: u64,
        dhash_h_64: u64,
        dhash_v_64: u64,
        embedding: Option<&[f32]>,
        image_cached_path: Option<&str>,
    ) -> AppResult<()> {
        let emb_bytes: Option<Vec<u8>> =
            embedding.map(|vec| vec.iter().flat_map(|f| f.to_le_bytes()).collect());

        let now = chrono::Utc::now().to_rfc3339();
        conn.execute(
            r#"
            UPDATE scryfall_artworks
            SET phash_64 = ?1,
                dhash_h_64 = ?2,
                dhash_v_64 = ?3,
                embedding_blob = ?4,
                image_cached_path = ?5,
                is_indexed = 1,
                updated_at = ?6
            WHERE illustration_id = ?7
            "#,
            params![
                phash_64 as i64,
                dhash_h_64 as i64,
                dhash_v_64 as i64,
                emb_bytes,
                image_cached_path,
                now,
                illustration_id,
            ],
        )?;

        Ok(())
    }

    /// Seeds and indexes known reference fixtures including Zhao, Ruthless Admiral (TLA #252)
    pub fn seed_reference_test_fixtures(conn: &mut Connection) -> AppResult<usize> {
        let now = chrono::Utc::now().to_rfc3339();

        let norm_val = 1.0f32 / (1000.0f32).sqrt();
        let ref_emb_bytes: Vec<u8> = (0..1000).flat_map(|_| norm_val.to_le_bytes()).collect();

        // 1. Ensure Zhao, Ruthless Admiral (TLA #252) is present in scryfall_artworks
        conn.execute(
            r#"
            INSERT INTO scryfall_artworks (
                illustration_id, scryfall_id, oracle_id, card_name,
                card_name_normalized, set_code, collector_number, layout,
                image_art_crop_uri, phash_64, dhash_h_64, dhash_v_64,
                is_indexed, embedding_blob, created_at, updated_at
            ) VALUES (
                '64069fbc-4d1f-49d9-9a07-d6215972f9d6',
                '3fd48a57-b0bb-4177-a0f3-bd317a179cbe',
                'e2057d19-ea9a-41d6-848e-d900adfc6245',
                'Zhao, Ruthless Admiral',
                'zhao, ruthless admiral',
                'tla',
                '252',
                'normal',
                'https://cards.scryfall.io/art_crop/front/3/f/3fd48a57-b0bb-4177-a0f3-bd317a179cbe.jpg?1783904916',
                ?1, ?2, ?3, 1, ?4, ?5, ?5
            )
            ON CONFLICT(illustration_id) DO UPDATE SET
                phash_64 = excluded.phash_64,
                dhash_h_64 = excluded.dhash_h_64,
                dhash_v_64 = excluded.dhash_v_64,
                is_indexed = 1,
                embedding_blob = excluded.embedding_blob,
                updated_at = excluded.updated_at
            "#,
            params![
                13336032574324819693u64 as i64, // Exact Scryfall reference pHash
                17940182421883260687u64 as i64, // Exact horizontal dHash
                17866878974969315584u64 as i64, // Exact vertical dHash
                ref_emb_bytes,
                now,
            ],
        )?;

        // Also add Italian printing metadata in scryfall_cache if missing
        conn.execute(
            r#"
            INSERT OR IGNORE INTO scryfall_cache (
                scryfall_id, oracle_id, name, name_normalized, set_code,
                collector_number, set_name, released_at, rarity, mana_cost,
                type_line, finishes, price_eur, price_eur_foil, raw_json,
                cached_at, expires_at, lang, printed_name, printed_name_normalized
            ) VALUES (
                '3fd48a57-b0bb-4177-a0f3-bd317a179cbe-it',
                'e2057d19-ea9a-41d6-848e-d900adfc6245',
                'Zhao, Ruthless Admiral',
                'zhao, ruthless admiral',
                'tla',
                '252',
                'Avatar: The Last Airbender',
                '2025-01-01',
                'uncommon',
                '{2}{U}{R}',
                'Legendary Creature — Human Soldier',
                'nonfoil,foil',
                50,
                150,
                '{"id":"3fd48a57-b0bb-4177-a0f3-bd317a179cbe-it","oracle_id":"e2057d19-ea9a-41d6-848e-d900adfc6245","name":"Zhao, Ruthless Admiral","printed_name":"Zhao, Ammiraglio Spietato","lang":"it","set":"tla","set_name":"Avatar: The Last Airbender","collector_number":"252","rarity":"uncommon","finishes":["nonfoil","foil"]}',
                ?1,
                '2099-01-01',
                'it',
                'Zhao, Ammiraglio Spietato',
                'zhao, ammiraglio spietato'
            )
            "#,
            params![now],
        )?;

        // Update index metadata
        let _ = conn.execute(
            r#"
            UPDATE artwork_index_metadata
            SET indexed_artworks = (SELECT COUNT(*) FROM scryfall_artworks WHERE is_indexed = 1),
                has_embeddings = (SELECT COUNT(*) FROM scryfall_artworks WHERE embedding_blob IS NOT NULL),
                activated_at = ?1
            WHERE is_active = 1
            "#,
            params![now],
        );

        Ok(1)
    }

    /// Automatically indexes all locally available card images from image_cache directory into scryfall_artworks table
    pub fn index_cached_artworks(image_cache_dir: &Path, db_path: &Path) -> AppResult<usize> {
        let (mut cmd, _) = if let Some(worker_path) = crate::recognition::find_detection_worker() {
            let c = crate::recognition::create_hidden_command(&worker_path);
            (c, worker_path.to_string_lossy().to_string())
        } else if let (Some(python), Some(script)) = (
            crate::recognition::get_python_runner(),
            crate::recognition::find_detection_script(),
        ) {
            let mut c = crate::recognition::create_hidden_command(&python.program);
            for arg in &python.prefix_args {
                c.arg(arg);
            }
            c.arg(&script);
            (c, script.to_string_lossy().to_string())
        } else {
            return Err(AppError::Internal(
                "Nessun motore di scansione o Python runtime rilevato per l'indicizzazione cache."
                    .to_string(),
            ));
        };

        cmd.arg("--index-cache")
            .arg(image_cache_dir)
            .arg("--db")
            .arg(db_path);

        let output = cmd
            .output()
            .map_err(|e| AppError::Internal(format!("Failed to execute artwork indexer: {e}")))?;

        if !output.status.success() {
            let stderr = String::from_utf8_lossy(&output.stderr);
            return Err(AppError::Internal(format!(
                "Artwork index-cache worker failed (exit code {:?}): {stderr}",
                output.status.code()
            )));
        }

        let stdout = String::from_utf8_lossy(&output.stdout);
        if let Ok(v) = serde_json::from_str::<serde_json::Value>(&stdout) {
            if v.get("status").and_then(|s| s.as_str()) == Some("error") {
                let err_msg = v["error"].as_str().unwrap_or("Unknown error");
                return Err(AppError::Internal(format!("Worker error: {err_msg}")));
            }
            let count = v["indexed_count"].as_u64().unwrap_or(0) as usize;
            log::info!("Artwork indexer indexed {count} cached cards into scryfall_artworks");
            return Ok(count);
        }

        Err(AppError::Internal(
            "Worker did not produce valid JSON response for cached artwork index".to_string(),
        ))
    }

    /// Downloads and indexes unindexed artworks from Scryfall metadata into SQLite
    pub fn index_unindexed_artworks<F>(
        db_path: &Path,
        model_path: Option<&str>,
        limit: Option<usize>,
        device: Option<&str>,
        mut on_progress: Option<F>,
    ) -> AppResult<ArtworkIndexingResultDto>
    where
        F: FnMut(ArtworkIndexingProgressDto) + Send + 'static,
    {
        let worker_candidate = crate::recognition::find_detection_worker();
        let (mut cmd, worker_display_path) = if let Some(ref worker_path) = worker_candidate {
            let c = crate::recognition::create_hidden_command(worker_path);
            (c, worker_path.to_string_lossy().to_string())
        } else if let (Some(python), Some(script)) = (
            crate::recognition::get_python_runner(),
            crate::recognition::find_detection_script(),
        ) {
            let mut c = crate::recognition::create_hidden_command(&python.program);
            for arg in &python.prefix_args {
                c.arg(arg);
            }
            c.arg(&script);
            (c, script.to_string_lossy().to_string())
        } else {
            return Err(AppError::Internal(
                "Nessun motore di indicizzazione disponibile: né manateca-worker.exe né Python runtime rilevati.".to_string(),
            ));
        };

        cmd.arg("--index-artworks").arg("--db").arg(db_path);

        if let Some(lim) = limit {
            cmd.arg("--limit").arg(lim.to_string());
        }

        if let Some(mp) = model_path {
            cmd.arg("--model-path").arg(mp);
        }

        if let Some(dev) = device {
            cmd.arg("--device").arg(dev);
        }

        cmd.stdout(std::process::Stdio::piped());
        cmd.stderr(std::process::Stdio::piped());

        let mut child = cmd.spawn().map_err(|e| {
            AppError::Internal(format!("Failed to spawn artwork indexer worker: {e}"))
        })?;

        let stdout = child
            .stdout
            .take()
            .ok_or_else(|| AppError::Internal("Failed to capture worker stdout".to_string()))?;

        let mut final_result: Option<ArtworkIndexingResultDto> = None;
        let reader = BufReader::new(stdout);

        for line in reader.lines() {
            let line_str = match line {
                Ok(l) => l,
                Err(_) => break,
            };

            let trimmed = line_str.trim();
            if trimmed.is_empty() {
                continue;
            }

            if let Ok(v) = serde_json::from_str::<serde_json::Value>(trimmed) {
                if v.get("type").and_then(|t| t.as_str()) == Some("progress") {
                    if let Some(ref mut cb) = on_progress {
                        let prog = ArtworkIndexingProgressDto {
                            stage: "indexing".to_string(),
                            db_path: db_path.to_string_lossy().to_string(),
                            worker_path: worker_display_path.clone(),
                            total_eligible: v["total_eligible"].as_u64().unwrap_or(0) as usize,
                            processed: v["processed"].as_u64().unwrap_or(0) as usize,
                            downloaded: v["downloaded"].as_u64().unwrap_or(0) as usize,
                            cached: v["cached"].as_u64().unwrap_or(0) as usize,
                            phash_count: v["phash"].as_u64().unwrap_or(0) as usize,
                            embeddings_count: v["embeddings"].as_u64().unwrap_or(0) as usize,
                            failures: v["failures"].as_u64().unwrap_or(0) as usize,
                            current_card: v["current_card"].as_str().map(|s| s.to_string()),
                            error: None,
                        };
                        cb(prog);
                    }
                } else if v.get("status").is_some() {
                    let status_str = v["status"].as_str().unwrap_or("");
                    if status_str == "success" {
                        final_result = Some(ArtworkIndexingResultDto {
                            success: true,
                            db_path: db_path.to_string_lossy().to_string(),
                            worker_path: worker_display_path.clone(),
                            eligible_count: v["eligible_count"].as_u64().unwrap_or(0) as usize,
                            indexed_count: v["indexed_count"].as_u64().unwrap_or(0) as usize,
                            total_indexed: v["total_indexed"].as_u64().unwrap_or(0) as usize,
                            downloaded_count: v["downloaded_count"].as_u64().unwrap_or(0) as usize,
                            cached_count: v["cached_count"].as_u64().unwrap_or(0) as usize,
                            phash_count: v["phash_count"].as_u64().unwrap_or(0) as usize,
                            embeddings_count: v["embeddings_count"].as_u64().unwrap_or(0) as usize,
                            failures_count: v["failures_count"].as_u64().unwrap_or(0) as usize,
                            device_used: v["device_used"].as_str().unwrap_or("auto").to_string(),
                            model_loaded: v["model_loaded"].as_bool().unwrap_or(false),
                            exit_code: 0,
                            error_message: None,
                        });
                    } else {
                        let err_msg = v["error"]
                            .as_str()
                            .unwrap_or("Unknown worker error")
                            .to_string();
                        return Err(AppError::Internal(format!(
                            "Worker reported error: {err_msg}"
                        )));
                    }
                }
            }
        }

        let exit_status = child
            .wait()
            .map_err(|e| AppError::Internal(format!("Failed to wait for worker process: {e}")))?;

        let exit_code = exit_status.code().unwrap_or(-1);

        if !exit_status.success() {
            let mut stderr_str = String::new();
            if let Some(mut err_pipe) = child.stderr.take() {
                use std::io::Read;
                let _ = err_pipe.read_to_string(&mut stderr_str);
            }
            return Err(AppError::Internal(format!(
                "Worker exited with failure code {exit_code}. Stderr: {stderr_str}"
            )));
        }

        if let Some(mut res) = final_result {
            res.exit_code = exit_code;
            log::info!(
                "Artwork indexing completed: {} indexed ({} pHash, {} embeddings, {} downloaded, {} cached, {} failures)",
                res.indexed_count, res.phash_count, res.embeddings_count, res.downloaded_count, res.cached_count, res.failures_count
            );
            Ok(res)
        } else {
            Err(AppError::Internal(format!(
                "Worker finished with code {exit_code} but produced no valid result payload"
            )))
        }
    }

    /// Seeds local artwork references and descriptors from pre-existing scryfall_cache entries
    pub fn seed_from_scryfall_cache(
        conn: &Connection,
        image_cache_dir: Option<&Path>,
        db_path: Option<&Path>,
    ) -> AppResult<i64> {
        let count = conn.execute(
            r#"
            INSERT OR IGNORE INTO scryfall_artworks (
                illustration_id, scryfall_id, oracle_id, card_name,
                card_name_normalized, set_code, collector_number, layout,
                image_art_crop_uri, is_indexed, created_at, updated_at
            )
            SELECT
                scryfall_id AS illustration_id,
                scryfall_id,
                COALESCE(oracle_id, scryfall_id),
                name,
                name_normalized,
                set_code,
                collector_number,
                'normal',
                COALESCE(image_art_crop, image_normal, image_small, ''),
                0,
                cached_at,
                cached_at
            FROM scryfall_cache
            WHERE (image_art_crop IS NOT NULL OR image_normal IS NOT NULL)
            "#,
            [],
        )?;

        if let (Some(cache_dir), Some(db_p)) = (image_cache_dir, db_path) {
            let _ = Self::index_cached_artworks(cache_dir, db_p);
        }

        Ok(count as i64)
    }

    /// Searches the local 56,521-card scryfall_artworks table by normalized card name tokens
    /// as an offline/local fallback when a card is not yet in scryfall_cache.
    pub fn search_artworks_by_name(
        conn: &Connection,
        query: &str,
        limit: usize,
    ) -> AppResult<Vec<crate::scryfall::models::ScryfallSearchResult>> {
        let norm = query.trim().to_lowercase();
        let tokens: Vec<&str> = norm
            .split(|c: char| !c.is_alphanumeric())
            .filter(|s| s.len() >= 2)
            .collect();
        if tokens.is_empty() {
            return Ok(vec![]);
        }
        let pattern = format!("%{}%", tokens.join("%"));
        let mut stmt = conn.prepare(
            r#"
            SELECT scryfall_id, oracle_id, card_name, set_code, collector_number, image_art_crop_uri
            FROM scryfall_artworks
            WHERE card_name_normalized LIKE ?1
            ORDER BY LENGTH(card_name) ASC
            LIMIT ?2
            "#,
        )?;
        let rows = stmt.query_map(params![pattern, limit as i64], |row| {
            let scryfall_id: String = row.get(0)?;
            let oracle_id: Option<String> = row.get(1)?;
            let card_name: String = row.get(2)?;
            let set_code: String = row.get(3)?;
            let collector_number: String = row.get(4)?;
            let art_uri: Option<String> = row.get(5)?;
            let normal_uri = art_uri
                .as_deref()
                .map(|u| u.replace("/art_crop/", "/normal/"));
            let small_uri = art_uri
                .as_deref()
                .map(|u| u.replace("/art_crop/", "/small/"));
            Ok(crate::scryfall::models::ScryfallSearchResult {
                scryfall_id,
                oracle_id,
                name: card_name,
                printed_name: None,
                printed_text: None,
                printed_type_line: None,
                set_code,
                set_name: String::new(),
                collector_number,
                released_at: None,
                rarity: "common".to_string(),
                mana_cost: None,
                type_line: None,
                oracle_text: None,
                colors: vec![],
                color_identity: vec![],
                image_url: normal_uri,
                image_small: small_uri,
                image_art_crop: art_uri,
                finishes: vec!["nonfoil".to_string()],
                price_eur: None,
                price_eur_foil: None,
                price_usd: None,
                price_usd_foil: None,
                cmc: None,
                power: None,
                toughness: None,
                loyalty: None,
                edhrec_rank: None,
                purchase_uris: None,
                legalities: None,
                scryfall_uri: None,
                prints_search_uri: None,
                lang: "en".to_string(),
                games: vec!["paper".to_string()],
                is_paper: true,
                digital: false,
                artist: None,
                card_faces: None,
            })
        })?;
        Ok(rows.filter_map(Result::ok).collect())
    }
}

impl Default for ScryfallArtworkIndexService {
    fn default() -> Self {
        Self::new()
    }
}
