use std::collections::HashSet;

use rusqlite::{params, Connection, OptionalExtension};
use serde::Deserialize;
use serde_json::{json, Value};

use super::CaptureOptions;
use crate::error::AppResult;
use crate::models::AddScryfallCardInput;
use crate::recognition::{
    extract_set_and_collector_from_bottom_info, has_informative_ocr_title, string_similarity,
    DetectedCardCropDto, RawCardDetection,
};
use crate::scryfall::{
    ArtworkMatchCandidateDto, ScryfallArtworkIndexService as Index, ScryfallCache,
    ScryfallSearchResult,
};

pub(super) struct Decision {
    pub crop: DetectedCardCropDto,
    pub needs_ocr: bool,
    pub save: Option<AddScryfallCardInput>,
}

fn distinct_margin(matches: &[ArtworkMatchCandidateDto]) -> Option<f64> {
    let first = matches.first()?;
    let other = matches
        .iter()
        .find(|row| row.oracle_id != first.oracle_id)?;
    Some(first.visual_similarity - other.visual_similarity)
}

#[derive(Deserialize)]
struct LiveArtwork {
    phash: String,
    horizontal: String,
    vertical: String,
    embedding: Option<Vec<f32>>,
}

pub(super) fn live_identity(
    conn: &Connection,
    descriptors: Value,
    threshold: f64,
) -> AppResult<Value> {
    let descriptors: Vec<LiveArtwork> =
        serde_json::from_value(descriptors).map_err(super::data_error)?;
    let mut matches = Vec::new();
    for art in descriptors {
        let Ok(phash) = art.phash.parse() else {
            continue;
        };
        matches.extend(Index::find_turbo_artwork_matches(
            conn,
            phash,
            art.horizontal.parse().ok(),
            art.vertical.parse().ok(),
            art.embedding.as_deref(),
        )?);
    }
    matches.sort_by(|a, b| b.visual_similarity.total_cmp(&a.visual_similarity));
    let threshold = threshold.clamp(0.65, 0.95);
    let Some(top) = matches.first().filter(|row| {
        !row.oracle_id.is_empty()
            && row.visual_similarity >= threshold
            && distinct_margin(&matches).is_some_and(|gap| gap >= 0.05)
    }) else {
        return Ok(Value::Null);
    };
    Ok(json!({"oracle_id": top.oracle_id, "name": top.card_name, "score": top.visual_similarity}))
}

fn name_key(name: &str) -> String {
    name.to_lowercase()
        .split(|c: char| !c.is_alphanumeric())
        .filter(|word| !word.is_empty())
        .collect::<Vec<_>>()
        .join(" ")
}

fn insert_candidate(list: &mut Vec<ScryfallSearchResult>, card: ScryfallSearchResult) {
    if card.is_paper && !list.iter().any(|row| row.scryfall_id == card.scryfall_id) {
        list.push(card);
    }
}

fn ocr_review_candidate(
    conn: &Connection,
    title: &str,
    footer: &str,
) -> AppResult<Option<(ScryfallSearchResult, f64)>> {
    let title = name_key(title);
    if title.chars().count() < 12 || title.split_whitespace().count() < 2 {
        return Ok(None);
    }
    let words: Vec<_> = footer
        .split(|c: char| !c.is_ascii_alphanumeric())
        .filter(|word| !word.is_empty())
        .map(str::to_ascii_lowercase)
        .collect();
    let Some(hint) = words.windows(2).find(|pair| {
        (3..=5).contains(&pair[0].len())
            && pair[0].chars().any(|c| c.is_ascii_alphabetic())
            && matches!(
                pair[1].as_str(),
                "en" | "it" | "fr" | "de" | "es" | "pt" | "ja" | "ko" | "zhs" | "zht" | "ru"
            )
    }) else {
        return Ok(None);
    };
    let mut query = conn.prepare(
        "SELECT raw_json FROM scryfall_cache WHERE LOWER(set_code) = ?1 AND lang = ?2 LIMIT 1500",
    )?;
    let rows = query.query_map(params![hint[0], hint[1]], |row| row.get::<_, String>(0))?;
    let mut candidates = Vec::new();
    for row in rows {
        let Ok(card) = serde_json::from_str::<crate::scryfall::ScryfallCard>(&row?) else {
            continue;
        };
        let card = card.to_search_result();
        if !card.is_paper {
            continue;
        }
        let name = card.printed_name.as_deref().unwrap_or(&card.name);
        let score = string_similarity(&title, &name_key(name));
        candidates.push((card, score));
    }
    candidates.sort_by(|a, b| b.1.total_cmp(&a.1));
    let Some((first, score)) = candidates.first() else {
        return Ok(None);
    };
    let runner = candidates
        .iter()
        .find(|(card, _)| card.name != first.name)
        .map_or(0.0, |(_, score)| *score);
    if *score >= 0.77 && score - runner >= 0.09 {
        Ok(Some((first.clone(), *score)))
    } else {
        Ok(None)
    }
}

fn artwork_title_review_candidate(
    conn: &Connection,
    title: &str,
    matches: &[ArtworkMatchCandidateDto],
) -> AppResult<Option<(ScryfallSearchResult, f64)>> {
    let title = name_key(title);
    if title.chars().count() < 12 || title.split_whitespace().count() < 2 {
        return Ok(None);
    }
    let mut seen = HashSet::new();
    let mut candidates = Vec::new();
    let mut query = conn.prepare(
        "SELECT raw_json FROM scryfall_cache WHERE oracle_id = ?1 ORDER BY released_at DESC LIMIT 175",
    )?;
    for artwork in matches
        .iter()
        .filter(|row| row.visual_similarity >= 0.58 && !row.oracle_id.is_empty())
        .filter(|row| seen.insert(row.oracle_id.as_str()))
        .take(4)
    {
        let rows = query.query_map([&artwork.oracle_id], |row| row.get::<_, String>(0))?;
        let mut best: Option<(ScryfallSearchResult, f64)> = None;
        for row in rows {
            let Ok(card) = serde_json::from_str::<crate::scryfall::ScryfallCard>(&row?) else {
                continue;
            };
            let card = card.to_search_result();
            if !card.is_paper {
                continue;
            }
            let name = card.printed_name.as_deref().unwrap_or(&card.name);
            let score = string_similarity(&title, &name_key(name));
            if best.as_ref().is_none_or(|(_, current)| score > *current) {
                best = Some((card, score));
            }
        }
        candidates.extend(best);
    }
    candidates.sort_by(|a, b| b.1.total_cmp(&a.1));
    let second_score = candidates.get(1).map_or(0.0, |(_, score)| *score);
    Ok(candidates
        .into_iter()
        .next()
        .filter(|(_, score)| *score >= 0.79 && *score - second_score >= 0.09))
}

fn verified_printing(
    conn: &Connection,
    footer: &str,
    oracle: &str,
    title: &str,
) -> AppResult<Option<ScryfallSearchResult>> {
    let Some((set, number)) = extract_set_and_collector_from_bottom_info(footer) else {
        return Ok(None);
    };
    // Require the explicit set + language pair, even if the legacy parser
    // would guess a set from an unrelated three-letter word.
    let tokens: Vec<_> = footer
        .split(|c: char| !c.is_ascii_alphanumeric())
        .filter(|word| !word.is_empty())
        .collect();
    let Some(language) = tokens
        .windows(2)
        .find(|w| {
            w[0].eq_ignore_ascii_case(&set)
                && [
                    "EN", "IT", "FR", "DE", "ES", "PT", "JA", "KO", "ZHS", "ZHT", "RU",
                ]
                .iter()
                .any(|lang| w[1].eq_ignore_ascii_case(lang))
        })
        .map(|pair| pair[1].to_ascii_lowercase())
    else {
        return Ok(None);
    };
    // Printing metadata remains useful offline after the normal HTTP-cache TTL.
    let cached = conn.query_row(
        "SELECT raw_json FROM scryfall_cache WHERE LOWER(set_code) = ?1 AND collector_number = ?2 AND lang = ?3 LIMIT 1",
        params![set, number, language], |row| row.get::<_, String>(0),
    ).optional()?;
    let Some(card) =
        cached.and_then(|row| serde_json::from_str::<crate::scryfall::ScryfallCard>(&row).ok())
    else {
        return Ok(None);
    };
    let card = card.to_search_result();
    if card.oracle_id.as_deref() != Some(oracle)
        || !card.is_paper
        || has_informative_ocr_title(title)
            && string_similarity(title, &card.name).max(
                card.printed_name
                    .as_ref()
                    .map_or(0.0, |name| string_similarity(title, name)),
            ) < 0.60
    {
        return Ok(None);
    }
    Ok(Some(card))
}

pub(super) fn resolve(
    conn: &Connection,
    id: &str,
    raw: RawCardDetection,
    options: &CaptureOptions,
    did_ocr: bool,
) -> AppResult<Decision> {
    let hash = |v: &Option<String>| v.as_ref().and_then(|s| s.parse::<u64>().ok());
    let matches = if let Some(phash) = hash(&raw.phash_64) {
        Index::find_turbo_artwork_matches(
            conn,
            phash,
            hash(&raw.dhash_h_64),
            hash(&raw.dhash_v_64),
            raw.neural_embedding.as_deref(),
        )?
    } else {
        vec![]
    };
    let top = matches.first();
    let score = top.map_or(0.0, |row| row.visual_similarity);
    let margin = distinct_margin(&matches);
    let title = raw.ocr_cleaned_title.as_deref().unwrap_or_default();
    let sharp = raw.sharpness_score.unwrap_or(0.0) >= 8.0;
    let clipped = raw.clipped_artwork_fraction.unwrap_or(0.0) >= 0.12;
    let strict_artwork = sharp
        && !clipped
        && top.is_some_and(|row| row.confidence_category == "high" && !row.oracle_id.is_empty())
        && score
            >= options
                .settings
                .confidence_threshold
                .unwrap_or(0.84)
                .max(0.84)
        && margin.is_some_and(|gap| gap >= 0.06);
    // A voted preview identity also needs to win on the independent native crop.
    let voted_artwork = sharp
        && !clipped
        && top.is_some_and(|row| {
            options.live_oracle.as_deref() == Some(row.oracle_id.as_str())
                && !row.oracle_id.is_empty()
                && score >= (options.settings.confidence_threshold.unwrap_or(0.70) - 0.06).max(0.61)
                && margin.is_some_and(|gap| gap >= 0.025)
        });
    let strong = strict_artwork || voted_artwork;
    let mut cards = Vec::new();
    let mut seen = HashSet::new();
    for art in matches
        .iter()
        .filter(|row| {
            row.visual_similarity >= 0.65
                || voted_artwork && options.live_oracle.as_deref() == Some(row.oracle_id.as_str())
        })
        .filter(|row| seen.insert(&row.oracle_id))
        .take(6)
    {
        if let Some(card) = ScryfallCache::get_by_scryfall_id(conn, &art.scryfall_id)? {
            insert_candidate(&mut cards, card.to_search_result());
        }
        for card in Index::search_artworks_by_name(conn, &art.card_name, 8)? {
            if card.oracle_id.as_deref() == Some(art.oracle_id.as_str()) {
                insert_candidate(&mut cards, card);
            }
        }
    }
    if has_informative_ocr_title(title) {
        for card in ScryfallCache::search_by_name(conn, title, None)? {
            let row = card.to_search_result();
            if name_key(&row.name) == name_key(title)
                || row
                    .printed_name
                    .as_ref()
                    .is_some_and(|name| name_key(name) == name_key(title))
            {
                insert_candidate(&mut cards, row);
            }
        }
        for row in Index::search_artworks_by_name(conn, title, 8)? {
            if name_key(&row.name) == name_key(title) {
                insert_candidate(&mut cards, row);
            }
        }
    }

    let identity = top.filter(|_| strong).and_then(|art| {
        cards
            .iter()
            .find(|card| card.oracle_id.as_deref() == Some(art.oracle_id.as_str()))
    });
    let exact = match identity {
        Some(card) if did_ocr => verified_printing(
            conn,
            raw.ocr_bottom_info.as_deref().unwrap_or_default(),
            card.oracle_id.as_deref().unwrap_or_default(),
            title,
        )?,
        _ => None,
    };
    let save = exact
        .as_ref()
        .zip(options.auto_save.as_ref())
        .and_then(|(card, defaults)| {
            if !strict_artwork
                || !has_informative_ocr_title(title)
                || (name_key(title) != name_key(&card.name)
                    && card
                        .printed_name
                        .as_ref()
                        .is_none_or(|name| name_key(title) != name_key(name)))
                || defaults.language != card.lang
                || !card.finishes.contains(&defaults.finish)
                || !matches!(defaults.finish.as_str(), "foil" | "nonfoil" | "etched")
                || !matches!(
                    defaults.condition.as_str(),
                    "NM" | "LP" | "MP" | "HP" | "DMG"
                )
                || options
                    .settings
                    .set_lock
                    .as_ref()
                    .is_some_and(|lock| !lock.eq_ignore_ascii_case(&card.set_code))
                || matches.len() < 32
            {
                return None;
            }
            Some(AddScryfallCardInput {
                scryfall_id: card.scryfall_id.clone(),
                oracle_id: card.oracle_id.clone(),
                card_name: card.name.clone(),
                printed_name: card.printed_name.clone(),
                set_code: card.set_code.clone(),
                collector_number: card.collector_number.clone(),
                set_name: card.set_name.clone(),
                release_date: card.released_at.clone(),
                rarity: Some(card.rarity.clone()),
                layout: None,
                mana_cost: card.mana_cost.clone(),
                type_line: card.type_line.clone(),
                image_url: card.image_url.clone(),
                image_small: card.image_small.clone(),
                image_art_crop: card.image_art_crop.clone(),
                card_faces: card
                    .card_faces
                    .as_ref()
                    .and_then(|faces| serde_json::to_value(faces).ok()),
                quantity: 1,
                language: defaults.language.clone(),
                finish: defaults.finish.clone(),
                condition: defaults.condition.clone(),
                purchase_price: None,
                currency: None,
                location_id: None,
                notes: None,
                collection_ids: vec![],
            })
        });
    let visual_suggestion = identity.cloned();
    let visual_identity = visual_suggestion.is_some();
    let (ocr_review, artwork_title_agree) = if did_ocr && sharp && !clipped && !visual_identity {
        let footer_match = ocr_review_candidate(
            conn,
            title,
            raw.ocr_bottom_info.as_deref().unwrap_or_default(),
        )?;
        if footer_match.is_some() {
            (footer_match, false)
        } else {
            let review = artwork_title_review_candidate(conn, title, &matches)?;
            let agreement = review.is_some();
            (review, agreement)
        }
    } else {
        (None, false)
    };
    if let Some((card, _)) = &ocr_review {
        cards.retain(|row| row.scryfall_id != card.scryfall_id);
        cards.insert(0, card.clone());
    }
    let suggested = visual_suggestion.or_else(|| ocr_review.as_ref().map(|(card, _)| card.clone()));
    let needs_ocr = !did_ocr
        && (sharp || !clipped)
        && (suggested.is_none()
            || options.auto_save.is_some()
            || !voted_artwork && options.settings.scan_mode.as_deref() == Some("normal"));
    if let Some(card) = exact.clone() {
        insert_candidate(&mut cards, card);
    }
    let diagnostic = crate::recognition::PipelineDiagnosticDto {
        enabled: true,
        workspace_mode: "single_card".into(),
        segmentation_performed: true,
        artwork_calls_count: 1,
        ocr_calls_count: u32::from(did_ocr),
        stage_produced_identity: if visual_identity {
            "artwork_locale"
        } else if artwork_title_agree {
            "artwork_e_ocr_revisione"
        } else if ocr_review.is_some() {
            "ocr_locale_revisione"
        } else {
            "revisione_locale"
        }
        .into(),
        artwork_confidence: score,
        ocr_confidence: ocr_review.as_ref().map(|(_, score)| *score),
        is_accepted: exact.is_some(),
        card_crop_width: raw.card_width.unwrap_or_default(),
        card_crop_height: raw.card_height.unwrap_or_default(),
        artwork_crop_width: raw.artwork_width.unwrap_or_default(),
        artwork_crop_height: raw.artwork_height.unwrap_or_default(),
        diagnostic_image_paths: vec![],
        model_name: None,
        neural_embedding_used: raw.neural_embedding.is_some(),
        corners: raw.corners,
        card_aspect_ratio: raw.card_aspect_ratio,
        detection_confidence: raw.detection_confidence,
        perspective_corrected: raw.perspective_corrected,
        artwork_indexed_count: conn.query_row(
            "SELECT COUNT(*) FROM scryfall_artworks WHERE is_indexed = 1 AND phash_64 IS NOT NULL",
            [],
            |r| r.get(0),
        )?,
        candidate_rejection_reason: if !sharp {
            Some("Ritaglio poco nitido".into())
        } else if clipped {
            Some("Area dell'illustrazione sovraesposta".into())
        } else if artwork_title_agree {
            Some("Titolo e illustrazione compatibili. Verifica la carta e la stampa".into())
        } else if ocr_review.is_some() {
            Some(
                "Titolo parziale compatibile con una carta del set rilevato. Verifica la stampa"
                    .into(),
            )
        } else if matches.is_empty() {
            Some("Indice artwork locale vuoto o non disponibile".into())
        } else if !strong {
            Some(format!(
                "Identità incerta. Margine artwork: {:.1}%",
                margin.unwrap_or(0.0) * 100.0
            ))
        } else if exact.is_none() {
            Some("Identità trovata, stampa da verificare".into())
        } else {
            None
        },
        top_artwork_candidate: top.map(|art| art.card_name.clone()),
        top_artwork_score: top.map(|_| score),
        frame_width: raw.frame_width,
        frame_height: raw.frame_height,
        sharpness_score: raw.sharpness_score,
    };
    Ok(Decision {
        needs_ocr,
        save,
        crop: DetectedCardCropDto {
            id: id.into(),
            source_image_path: None,
            crop_image_path: Some(raw.crop_path),
            crop_image_url: raw.crop_image_url,
            bounding_box: raw.bounding_box,
            orientation_degrees: raw.orientation_degrees,
            ocr_raw_text: raw.ocr_raw_text,
            ocr_cleaned_title: raw.ocr_cleaned_title,
            ocr_bottom_info: raw.ocr_bottom_info,
            phash_64: raw.phash_64,
            dhash_h_64: raw.dhash_h_64,
            dhash_v_64: raw.dhash_v_64,
            visual_similarity_score: Some(score),
            best_artwork_match: top.cloned(),
            detected_language: exact.as_ref().map(|card| card.lang.clone()),
            confidence_score: score,
            confidence_status: if visual_identity {
                "high"
            } else if cards.is_empty() {
                "no_match"
            } else {
                "candidates"
            }
            .into(),
            scan_mode: options
                .settings
                .scan_mode
                .clone()
                .unwrap_or_else(|| "quick".into()),
            is_auto_selected: false,
            suggested_card: suggested,
            candidate_cards: cards,
            language: exact
                .as_ref()
                .map(|card| card.lang.clone())
                .unwrap_or_else(|| {
                    options
                        .settings
                        .preferred_language
                        .clone()
                        .unwrap_or_else(|| "en".into())
                }),
            selected_printing: exact,
            quantity: 1,
            finish: "nonfoil".into(),
            condition: "NM".into(),
            location_id: None,
            collection_ids: vec![],
            diagnostic: Some(diagnostic),
        },
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::Database;
    use serde_json::json;

    #[test]
    fn partial_italian_ocr_with_set_and_language_is_a_review_suggestion() {
        let db = Database::init_memory().unwrap();
        let connection = db.get_conn();
        let conn = connection.lock().unwrap();
        let printing = serde_json::from_value(json!({
            "id":"tla-156-it", "oracle_id":"treetop", "name":"Treetop Freedom Fighters",
            "printed_name":"Combattenti per la Libertà sugli Alberi", "set":"tla",
            "set_name":"Avatar", "collector_number":"156", "rarity":"common",
            "lang":"it", "games":["paper"], "finishes":["nonfoil"]
        }))
        .unwrap();
        ScryfallCache::save_card(&conn, &printing, 7).unwrap();
        let mut detection = raw(51.5, 0.0);
        detection.ocr_cleaned_title = Some("Cambatterui per la Libertà sugli Albe".into());
        detection.ocr_bottom_info = Some("TLA • IT".into());
        let result = resolve(&conn, "capture", detection, &options(), true).unwrap();
        assert_eq!(result.crop.confidence_status, "candidates");
        assert_eq!(
            result.crop.suggested_card.unwrap().name,
            "Treetop Freedom Fighters"
        );
        assert!(result.crop.selected_printing.is_none() && result.save.is_none());

        add_art(
            &conn,
            "tla-156-it",
            "treetop",
            "Treetop Freedom Fighters",
            0,
        );
        add_art(&conn, "other", "other", "Different artwork", 0);
        let mut detection = raw(51.5, 0.0);
        detection.ocr_cleaned_title = Some("Combattenti per la LUbertà sagli Afberi".into());
        let result = resolve(&conn, "capture", detection, &options(), true).unwrap();
        assert_eq!(result.crop.confidence_status, "candidates");
        assert_eq!(
            result.crop.suggested_card.unwrap().name,
            "Treetop Freedom Fighters"
        );
        assert!(result.crop.selected_printing.is_none() && result.save.is_none());
    }

    fn add_art(conn: &Connection, id: &str, oracle: &str, name: &str, hash: i64) {
        conn.execute(
            "INSERT INTO scryfall_artworks (illustration_id,scryfall_id,oracle_id,card_name,card_name_normalized,
              set_code,collector_number,image_art_crop_uri,phash_64,is_indexed,created_at,updated_at)
             VALUES (?1,?1,?2,?3,lower(?3),'tst',?1,'local-image',?4,1,'test','test')",
            params![id, oracle, name, hash],
        ).unwrap();
    }

    fn raw(sharpness: f64, clipped: f64) -> RawCardDetection {
        serde_json::from_value(json!({
            "crop_index":1, "crop_filename":"card.png", "crop_path":"card.png", "crop_image_url":"",
            "bounding_box":{"x":0,"y":0,"width":600,"height":840}, "orientation_degrees":0,
            "phash_64":"0", "sharpness_score":sharpness, "clipped_artwork_fraction":clipped,
            "ocr_cleaned_title":"Gea"
        }))
        .unwrap()
    }

    fn options() -> CaptureOptions {
        CaptureOptions {
            corners: None,
            quality: json!({}),
            settings: Default::default(),
            auto_save: None,
            rotation: None,
            live_oracle: None,
        }
    }

    #[test]
    fn live_matching_requires_a_separate_identity_and_respects_the_threshold() {
        let db = Database::init_memory().unwrap();
        let connection = db.get_conn();
        let conn = connection.lock().unwrap();
        let descriptors = json!([{"phash":"0","horizontal":"0","vertical":"0"}]);
        add_art(&conn, "1", "oracle-1", "Card Alpha", 0);
        add_art(&conn, "2", "oracle-2", "Card Beta", -1);
        assert_eq!(
            live_identity(&conn, descriptors.clone(), 0.70).unwrap()["oracle_id"],
            "oracle-1"
        );
        add_art(&conn, "3", "oracle-3", "Card Gamma", 0);
        assert!(live_identity(&conn, descriptors, 0.70).unwrap().is_null());
    }

    #[test]
    fn similar_art_across_oracles_and_short_ocr_require_review() {
        let db = Database::init_memory().unwrap();
        let connection = db.get_conn();
        let conn = connection.lock().unwrap();
        add_art(&conn, "1", "oracle-1", "Gearbane Orangutan", 0);
        add_art(&conn, "2", "oracle-2", "Corsiera di Gea", 0);
        let decision = resolve(&conn, "capture", raw(40.0, 0.0), &options(), true).unwrap();
        assert_eq!(decision.crop.confidence_status, "candidates");
        assert_eq!(decision.crop.candidate_cards.len(), 2);
        assert!(decision.crop.selected_printing.is_none() && decision.save.is_none());
    }

    #[test]
    fn strong_identity_can_skip_ocr_without_inventing_printing_or_foil() {
        let db = Database::init_memory().unwrap();
        let connection = db.get_conn();
        let conn = connection.lock().unwrap();
        add_art(&conn, "1", "oracle-1", "Card Alpha", 0);
        add_art(&conn, "2", "oracle-1", "Card Alpha", 0);
        add_art(&conn, "3", "oracle-2", "Card Beta", -1);
        let strong = resolve(&conn, "capture", raw(40.0, 0.0), &options(), false).unwrap();
        assert_eq!(strong.crop.confidence_status, "high");
        assert!(!strong.needs_ocr);
        assert!(strong.crop.selected_printing.is_none() && strong.save.is_none());
        for input in [raw(1.0, 0.0), raw(40.0, 0.18)] {
            let weak = resolve(&conn, "capture", input, &options(), false).unwrap();
            assert_ne!(weak.crop.confidence_status, "high");
            assert!(weak.save.is_none());
        }
    }

    #[test]
    fn empty_local_index_keeps_result_for_review_without_network() {
        let db = Database::init_memory().unwrap();
        let connection = db.get_conn();
        let conn = connection.lock().unwrap();
        let result = resolve(&conn, "capture", raw(25.0, 0.0), &options(), true).unwrap();
        assert_eq!(result.crop.confidence_status, "no_match");
        assert!(result
            .crop
            .diagnostic
            .unwrap()
            .candidate_rejection_reason
            .unwrap()
            .contains("Indice"));
    }

    #[test]
    fn soft_card_gets_an_ocr_attempt_without_lowering_visual_acceptance() {
        let db = Database::init_memory().unwrap();
        let connection = db.get_conn();
        let conn = connection.lock().unwrap();
        let first = resolve(&conn, "soft-card", raw(5.0, 0.0), &options(), false).unwrap();
        assert!(first.needs_ocr);
        assert_eq!(first.crop.confidence_status, "no_match");
        assert!(first.save.is_none());
        let read = resolve(&conn, "soft-card", raw(5.0, 0.0), &options(), true).unwrap();
        assert!(!read.needs_ocr);
        assert!(read.save.is_none());
        let clipped = resolve(&conn, "glare", raw(5.0, 0.18), &options(), false).unwrap();
        assert!(!clipped.needs_ocr);
        assert!(clipped.save.is_none());
        let previously_readable =
            resolve(&conn, "sharp-glare", raw(40.0, 0.18), &options(), false).unwrap();
        assert!(previously_readable.needs_ocr);
    }

    #[test]
    fn autosave_requires_agreeing_artwork_title_footer_and_declared_metadata() {
        let db = Database::init_memory().unwrap();
        let connection = db.get_conn();
        let conn = connection.lock().unwrap();
        add_art(&conn, "7", "oracle-1", "Card Alpha", 0);
        for id in 100..132 {
            add_art(&conn, &id.to_string(), "oracle-2", "Card Beta", -1);
        }
        let printing = serde_json::from_value(json!({
            "id":"7", "oracle_id":"oracle-1", "name":"Card Alpha", "set":"tst",
            "set_name":"Test", "collector_number":"7", "rarity":"common",
            "lang":"en", "games":["paper"], "finishes":["nonfoil"]
        }))
        .unwrap();
        ScryfallCache::save_card(&conn, &printing, 7).unwrap();
        let mut config = options();
        config.auto_save = Some(super::super::AutoSave {
            language: "en".into(),
            finish: "nonfoil".into(),
            condition: "LP".into(),
        });
        let mut detection = raw(42.0, 0.0);
        detection.ocr_cleaned_title = Some("Card Alpha".into());
        detection.ocr_bottom_info = Some("7/100 TST EN".into());
        let verified = resolve(&conn, "capture", detection.clone(), &config, true).unwrap();
        let input = verified
            .save
            .expect("complete independent evidence should permit save");
        assert_eq!(input.collector_number, "7");
        assert_eq!(input.condition, "LP");
        detection.ocr_cleaned_title = Some("Gea".into());
        assert!(resolve(&conn, "capture", detection, &config, true)
            .unwrap()
            .save
            .is_none());
    }
}
