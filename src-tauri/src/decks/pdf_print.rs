use std::collections::{HashMap, HashSet};
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::Arc;

use base64::engine::general_purpose::STANDARD as BASE64_STANDARD;
use base64::Engine;
use chrono::Utc;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use tauri::{Manager, State};

use crate::error::{AppError, AppResult};
use crate::image_cache::ImageCacheManager;

pub const MM_TO_PT: f64 = 72.0 / 25.4;

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum PrintPageFormat {
    A4,
    Letter,
}

impl PrintPageFormat {
    pub fn dimensions_mm(self) -> (f64, f64) {
        match self {
            Self::A4 => (210.0, 297.0),
            Self::Letter => (215.9, 279.4),
        }
    }
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum PrintCardSizePreset {
    Standard63x88,
    Snug62x87,
}

impl PrintCardSizePreset {
    pub fn dimensions_mm(self) -> (f64, f64) {
        match self {
            Self::Standard63x88 => (63.0, 88.0),
            Self::Snug62x87 => (62.0, 87.0),
        }
    }
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "snake_case")]
pub enum PrintSlotRenderMode {
    #[default]
    CardImage,
    TextPlaytest,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DeckPrintPdfSlot {
    pub title: String,
    #[serde(default)]
    pub subtitle: Option<String>,
    #[serde(default)]
    pub mana_cost: Option<String>,
    #[serde(default)]
    pub type_line: Option<String>,
    #[serde(default)]
    pub oracle_text: Option<String>,
    #[serde(default)]
    pub power_toughness: Option<String>,
    #[serde(default)]
    pub face_label: Option<String>,
    #[serde(default)]
    pub quantity: u32,
    #[serde(default)]
    pub scryfall_id: Option<String>,
    #[serde(default)]
    pub image_url: Option<String>,
    #[serde(default)]
    pub jpeg_base64: Option<String>,
    #[serde(default)]
    pub render_mode: PrintSlotRenderMode,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DeckPrintPdfRequest {
    pub project_title: String,
    pub page_format: PrintPageFormat,
    pub card_size: PrintCardSizePreset,
    #[serde(default = "default_margin_mm")]
    pub margin_mm: f64,
    #[serde(default = "default_gap_mm")]
    pub gap_mm: f64,
    #[serde(default)]
    pub bleed_mm: f64,
    #[serde(default = "default_true")]
    pub crop_marks: bool,
    #[serde(default = "default_true")]
    pub show_page_numbers: bool,
    #[serde(default)]
    pub playtest_footer_text: Option<String>,
    #[serde(default)]
    pub output_filename: Option<String>,
    #[serde(default)]
    pub return_base64: bool,
    pub slots: Vec<DeckPrintPdfSlot>,
}

fn default_margin_mm() -> f64 {
    6.0
}
fn default_gap_mm() -> f64 {
    2.0
}
fn default_true() -> bool {
    true
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DeckPrintGridMetrics {
    pub page_width_mm: f64,
    pub page_height_mm: f64,
    pub card_width_mm: f64,
    pub card_height_mm: f64,
    pub cols: usize,
    pub rows: usize,
    pub cards_per_page: usize,
    pub total_cards: usize,
    pub total_pages: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DeckPrintPdfResponse {
    pub file_path: String,
    pub bytes_len: usize,
    pub unique_images_embedded: usize,
    pub text_fallback_slots: usize,
    pub grid: DeckPrintGridMetrics,
    #[serde(default)]
    pub pdf_base64: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct JpegInfo {
    pub width: u32,
    pub height: u32,
    pub components: u8,
}

/// Parse SOF0/SOF2/SOFn markers of a JPEG byte buffer without external dependencies.
pub fn parse_jpeg_info(bytes: &[u8]) -> Option<JpegInfo> {
    if bytes.len() < 4 || bytes[0] != 0xFF || bytes[1] != 0xD8 {
        return None;
    }
    let mut i = 2usize;
    while i + 1 < bytes.len() {
        while i < bytes.len() && bytes[i] != 0xFF {
            i += 1;
        }
        while i < bytes.len() && bytes[i] == 0xFF {
            i += 1;
        }
        if i >= bytes.len() {
            break;
        }
        let marker = bytes[i];
        i += 1;
        if marker == 0x00 || marker == 0x01 || (0xD0..=0xD7).contains(&marker) {
            continue;
        }
        if marker == 0xD9 || marker == 0xDA {
            break;
        }
        if i + 2 > bytes.len() {
            break;
        }
        let seg_len = u16::from_be_bytes([bytes[i], bytes[i + 1]]) as usize;
        if seg_len < 2 || i + seg_len > bytes.len() {
            break;
        }
        // Start of Frame markers containing dimensions (exclude DHT=0xC4, JPG=0xC8, DAC=0xCC)
        let is_sof = matches!(
            marker,
            0xC0..=0xC3 | 0xC5..=0xC7 | 0xC9..=0xCB | 0xCD..=0xCF
        );
        if is_sof && seg_len >= 8 {
            let height = u16::from_be_bytes([bytes[i + 3], bytes[i + 4]]) as u32;
            let width = u16::from_be_bytes([bytes[i + 5], bytes[i + 6]]) as u32;
            let components = bytes[i + 7];
            if width > 0 && height > 0 && (components == 1 || components == 3) {
                return Some(JpegInfo {
                    width,
                    height,
                    components,
                });
            }
            return None;
        }
        i += seg_len;
    }
    None
}

/// Convert UTF-8 string into CP1252 (WinAnsiEncoding) byte sequence escaped for PDF literal string `(...)`.
fn to_pdf_winansi_literal(text: &str) -> Vec<u8> {
    let mut out = Vec::with_capacity(text.len() + 2);
    out.push(b'(');
    for ch in text.chars() {
        let b = match ch {
            ' '..='~' => ch as u8,
            '\u{20AC}' => 0x80, // Euro €
            '\u{2018}' => 0x91,
            '\u{2019}' => 0x92,
            '\u{201C}' => 0x93,
            '\u{201D}' => 0x94,
            '\u{2022}' => 0x95, // Bullet •
            '\u{2013}' => 0x96, // En dash –
            '\u{2014}' => 0x97, // Em dash —
            '\u{00A0}'..='\u{00FF}' => ch as u8,
            _ => b'?',
        };
        if matches!(b, b'\\' | b'(' | b')') {
            out.push(b'\\');
        }
        out.push(b);
    }
    out.push(b')');
    out
}

fn wrap_text_lines(text: &str, max_chars: usize, max_lines: usize) -> Vec<String> {
    let mut out = Vec::new();
    for raw_line in text.lines() {
        let trimmed = raw_line.trim();
        if trimmed.is_empty() {
            continue;
        }
        let mut current = String::new();
        for word in trimmed.split_whitespace() {
            if current.is_empty() {
                current.push_str(word);
            } else if current.chars().count() + 1 + word.chars().count() <= max_chars {
                current.push(' ');
                current.push_str(word);
            } else {
                out.push(current);
                if out.len() >= max_lines {
                    return out;
                }
                current = word.to_string();
            }
        }
        if !current.is_empty() {
            out.push(current);
            if out.len() >= max_lines {
                return out;
            }
        }
    }
    out
}

/// Compute grid fitting at exact 1:1 physical scale without ever shrinking or distorting the card dimensions.
pub fn compute_grid_metrics(
    page_format: PrintPageFormat,
    card_size: PrintCardSizePreset,
    margin_mm: f64,
    gap_mm: f64,
    bleed_mm: f64,
    total_cards: usize,
) -> AppResult<DeckPrintGridMetrics> {
    let (page_w, page_h) = page_format.dimensions_mm();
    let (card_w, card_h) = card_size.dimensions_mm();
    let safe_margin = margin_mm.clamp(2.0, 35.0);
    let safe_gap = gap_mm.clamp(0.0, 20.0);
    let safe_bleed = bleed_mm.clamp(0.0, 5.0);

    let cell_w = card_w + 2.0 * safe_bleed;
    let cell_h = card_h + 2.0 * safe_bleed;
    let usable_w = page_w - 2.0 * safe_margin;
    let usable_h = page_h - 2.0 * safe_margin;

    let cols = (((usable_w + safe_gap) / (cell_w + safe_gap)).floor() as usize).clamp(0, 3);
    let rows = (((usable_h + safe_gap) / (cell_h + safe_gap)).floor() as usize).clamp(0, 3);

    if cols == 0 || rows == 0 {
        return Err(AppError::Validation(
            "Margini e abbondanza troppo grandi per contenere almeno 1 carta a scala reale 1:1 su questa pagina.".into(),
        ));
    }

    let cards_per_page = cols * rows;
    let total_pages = if total_cards == 0 {
        1
    } else {
        (total_cards + cards_per_page - 1) / cards_per_page
    };

    Ok(DeckPrintGridMetrics {
        page_width_mm: page_w,
        page_height_mm: page_h,
        card_width_mm: card_w,
        card_height_mm: card_h,
        cols,
        rows,
        cards_per_page,
        total_cards,
        total_pages,
    })
}

struct PreparedSlot<'a> {
    slot: &'a DeckPrintPdfSlot,
    image_key: Option<String>,
}

struct EmbeddedImage {
    name: String,
    bytes: Vec<u8>,
    info: JpegInfo,
}

/// Pure-Rust zero-dependency PDF 1.4 multipage builder.
pub fn build_deck_print_pdf_bytes(
    request: &DeckPrintPdfRequest,
    resolved_jpegs_by_slot_index: &[Option<Vec<u8>>],
) -> AppResult<(Vec<u8>, DeckPrintGridMetrics, usize, usize)> {
    // Expand slot quantities into concrete printable card slots
    let mut expanded: Vec<PreparedSlot<'_>> = Vec::new();
    let mut image_store: HashMap<String, EmbeddedImage> = HashMap::new();
    let mut image_order: Vec<String> = Vec::new();
    let mut text_fallback_slots = 0usize;

    for (idx, slot) in request.slots.iter().enumerate() {
        let qty = slot.quantity.clamp(0, 200) as usize;
        if qty == 0 {
            continue;
        }
        let img_key = if slot.render_mode == PrintSlotRenderMode::CardImage {
            if let Some(Some(jpeg_bytes)) = resolved_jpegs_by_slot_index.get(idx) {
                if let Some(info) = parse_jpeg_info(jpeg_bytes) {
                    let mut hasher = Sha256::new();
                    hasher.update(jpeg_bytes);
                    let hash_hex = hex_digest(&hasher.finalize());
                    if !image_store.contains_key(&hash_hex) {
                        let res_name = format!("Im{}", image_order.len() + 1);
                        image_store.insert(
                            hash_hex.clone(),
                            EmbeddedImage {
                                name: res_name,
                                bytes: jpeg_bytes.clone(),
                                info,
                            },
                        );
                        image_order.push(hash_hex.clone());
                    }
                    Some(hash_hex)
                } else {
                    None
                }
            } else {
                None
            }
        } else {
            None
        };

        if img_key.is_none() {
            text_fallback_slots += qty;
        }
        for _ in 0..qty {
            expanded.push(PreparedSlot {
                slot,
                image_key: img_key.clone(),
            });
        }
    }

    if expanded.is_empty() {
        return Err(AppError::Validation(
            "Nessuna carta selezionata per la stampa PDF.".into(),
        ));
    }

    let safe_margin = request.margin_mm.clamp(2.0, 35.0);
    let safe_gap = request.gap_mm.clamp(0.0, 20.0);
    let safe_bleed = request.bleed_mm.clamp(0.0, 5.0);
    let grid = compute_grid_metrics(
        request.page_format,
        request.card_size,
        safe_margin,
        safe_gap,
        safe_bleed,
        expanded.len(),
    )?;

    let page_w_pt = grid.page_width_mm * MM_TO_PT;
    let page_h_pt = grid.page_height_mm * MM_TO_PT;
    let card_w_pt = grid.card_width_mm * MM_TO_PT;
    let card_h_pt = grid.card_height_mm * MM_TO_PT;
    let bleed_pt = safe_bleed * MM_TO_PT;
    let gap_pt = safe_gap * MM_TO_PT;

    // Center the whole grid symmetrically on the physical page while honoring minimum margins
    let total_grid_w_pt =
        (grid.cols as f64) * (card_w_pt + 2.0 * bleed_pt) + ((grid.cols - 1) as f64) * gap_pt;
    let total_grid_h_pt =
        (grid.rows as f64) * (card_h_pt + 2.0 * bleed_pt) + ((grid.rows - 1) as f64) * gap_pt;
    let origin_x_pt = ((page_w_pt - total_grid_w_pt) / 2.0).max(safe_margin * MM_TO_PT);
    let top_y_pt = page_h_pt - ((page_h_pt - total_grid_h_pt) / 2.0).max(safe_margin * MM_TO_PT);

    let playtest_footer = request
        .playtest_footer_text
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("MANATECA PLAYTEST — NON PER TORNEO");

    // PDF object layout:
    // 1: Catalog
    // 2: Pages
    // 3: Font Regular (Helvetica WinAnsiEncoding)
    // 4: Font Bold (Helvetica-Bold WinAnsiEncoding)
    // 5..5+K-1: Image XObjects (deduplicated)
    // Next: alternating Page & Content Stream objects
    let first_img_obj = 5usize;
    let mut img_obj_id_by_key: HashMap<String, usize> = HashMap::new();
    for (i, key) in image_order.iter().enumerate() {
        img_obj_id_by_key.insert(key.clone(), first_img_obj + i);
    }

    let first_page_obj = first_img_obj + image_order.len();
    let page_count = grid.total_pages;

    let mut page_content_streams: Vec<(Vec<u8>, Vec<String>)> = Vec::with_capacity(page_count);
    for page_idx in 0..page_count {
        let start = page_idx * grid.cards_per_page;
        let end = (start + grid.cards_per_page).min(expanded.len());
        let slice = &expanded[start..end];

        let mut ops = Vec::<u8>::with_capacity(8192);
        let mut used_imgs_on_page: HashSet<String> = HashSet::new();

        for (slot_i, prep) in slice.iter().enumerate() {
            let col = slot_i % grid.cols;
            let row = slot_i / grid.cols;
            let cell_w = card_w_pt + 2.0 * bleed_pt;
            let cell_h = card_h_pt + 2.0 * bleed_pt;
            let cell_x = origin_x_pt + (col as f64) * (cell_w + gap_pt);
            let cell_top = top_y_pt - (row as f64) * (cell_h + gap_pt);
            let card_x = cell_x + bleed_pt;
            let card_y = cell_top - bleed_pt - card_h_pt;

            if let Some(ref key) = prep.image_key {
                if let Some(img) = image_store.get(key) {
                    used_imgs_on_page.insert(key.clone());
                    // Draw bleed frame slightly extended if bleed > 0, then draw card artwork inside exact 1:1 card rect
                    writeln!(
                        ops,
                        "q {w:.3} 0 0 {h:.3} {x:.3} {y:.3} cm /{name} Do Q",
                        w = card_w_pt + 2.0 * bleed_pt,
                        h = card_h_pt + 2.0 * bleed_pt,
                        x = cell_x,
                        y = card_y - bleed_pt,
                        name = img.name
                    )
                    .unwrap();
                }
            } else {
                // Playtest Text-Only Original ManaTeca Card Frame
                writeln!(
                    ops,
                    "q 0.96 0.96 0.95 rg 0.22 0.25 0.30 RG 0.9 w {x:.3} {y:.3} {w:.3} {h:.3} re B",
                    x = card_x,
                    y = card_y,
                    w = card_w_pt,
                    h = card_h_pt
                )
                .unwrap();
                // Header bar
                writeln!(
                    ops,
                    "0.15 0.17 0.22 rg {x:.3} {hy:.3} {w:.3} 22.0 re f",
                    x = card_x + 4.0,
                    hy = card_y + card_h_pt - 28.0,
                    w = card_w_pt - 8.0
                )
                .unwrap();
                // Title & Mana cost
                let title_str = prep.slot.title.chars().take(28).collect::<String>();
                ops.extend_from_slice(
                    format!(
                        "BT /F2 9.0 Tf 1 1 1 rg 1 0 0 1 {:.3} {:.3} Tm ",
                        card_x + 8.0,
                        card_y + card_h_pt - 20.5
                    )
                    .as_bytes(),
                );
                ops.extend_from_slice(&to_pdf_winansi_literal(&title_str));
                ops.extend_from_slice(b" Tj ET\n");

                if let Some(ref mc) = prep.slot.mana_cost {
                    let mc_clean = mc.trim();
                    if !mc_clean.is_empty() {
                        ops.extend_from_slice(
                            format!(
                                "BT /F2 8.0 Tf 0.96 0.84 0.45 rg 1 0 0 1 {:.3} {:.3} Tm ",
                                card_x + card_w_pt - 48.0,
                                card_y + card_h_pt - 20.0
                            )
                            .as_bytes(),
                        );
                        ops.extend_from_slice(&to_pdf_winansi_literal(mc_clean));
                        ops.extend_from_slice(b" Tj ET\n");
                    }
                }

                // Type line
                if let Some(ref tl) = prep.slot.type_line {
                    let tl_clean = tl.chars().take(34).collect::<String>();
                    ops.extend_from_slice(
                        format!(
                            "BT /F2 7.5 Tf 0.12 0.12 0.15 rg 1 0 0 1 {:.3} {:.3} Tm ",
                            card_x + 8.0,
                            card_y + card_h_pt - 42.0
                        )
                        .as_bytes(),
                    );
                    ops.extend_from_slice(&to_pdf_winansi_literal(&tl_clean));
                    ops.extend_from_slice(b" Tj ET\n");
                }

                // Rules text box
                if let Some(ref oracle) = prep.slot.oracle_text {
                    let lines = wrap_text_lines(oracle, 36, 15);
                    let mut text_y = card_y + card_h_pt - 60.0;
                    for line in lines {
                        ops.extend_from_slice(
                            format!(
                                "BT /F1 7.2 Tf 0.10 0.10 0.12 rg 1 0 0 1 {:.3} {:.3} Tm ",
                                card_x + 8.0,
                                text_y
                            )
                            .as_bytes(),
                        );
                        ops.extend_from_slice(&to_pdf_winansi_literal(&line));
                        ops.extend_from_slice(b" Tj ET\n");
                        text_y -= 9.5;
                    }
                }

                // Power / Toughness badge
                if let Some(ref pt) = prep.slot.power_toughness {
                    if !pt.trim().is_empty() {
                        ops.extend_from_slice(
                            format!(
                                "BT /F2 8.5 Tf 0.10 0.10 0.12 rg 1 0 0 1 {:.3} {:.3} Tm ",
                                card_x + card_w_pt - 34.0,
                                card_y + 18.0
                            )
                            .as_bytes(),
                        );
                        ops.extend_from_slice(&to_pdf_winansi_literal(pt.trim()));
                        ops.extend_from_slice(b" Tj ET\n");
                    }
                }
                writeln!(ops, "Q").unwrap();
            }

            // Visible playtest notice strip at bottom margin of every printed card slot
            writeln!(
                ops,
                "q 0.08 0.08 0.10 rg {x:.3} {y:.3} {w:.3} 8.5 re f",
                x = card_x + 3.0,
                y = card_y + 2.0,
                w = card_w_pt - 6.0
            )
            .unwrap();
            ops.extend_from_slice(
                format!(
                    "BT /F2 5.2 Tf 0.96 0.96 0.96 rg 1 0 0 1 {:.3} {:.3} Tm ",
                    card_x + 7.0,
                    card_y + 4.3
                )
                .as_bytes(),
            );
            ops.extend_from_slice(&to_pdf_winansi_literal(playtest_footer));
            ops.extend_from_slice(b" Tj ET Q\n");

            // Exact physical crop marks around trim line (card_x..card_x+card_w_pt, card_y..card_y+card_h_pt)
            if request.crop_marks {
                let tick = 5.5_f64;
                let x0 = card_x;
                let x1 = card_x + card_w_pt;
                let y0 = card_y;
                let y1 = card_y + card_h_pt;
                writeln!(
                    ops,
                    "q 0.35 0.35 0.35 RG 0.4 w \
                    {x0:.3} {ym:.3} m {x0:.3} {y0:.3} l {xm:.3} {y0:.3} l S \
                    {x1:.3} {ym:.3} m {x1:.3} {y0:.3} l {xp:.3} {y0:.3} l S \
                    {x0:.3} {yp:.3} m {x0:.3} {y1:.3} l {xm:.3} {y1:.3} l S \
                    {x1:.3} {yp:.3} m {x1:.3} {y1:.3} l {xp:.3} {y1:.3} l S Q",
                    x0 = x0,
                    x1 = x1,
                    y0 = y0,
                    y1 = y1,
                    xm = x0 - tick,
                    xp = x1 + tick,
                    ym = y0 - tick,
                    yp = y1 + tick
                )
                .unwrap();
            }
        }

        if request.show_page_numbers {
            let header = format!(
                "{} · Pagina {}/{} · {}×{} carte/foglio · {}x{} mm",
                request.project_title.chars().take(42).collect::<String>(),
                page_idx + 1,
                page_count,
                grid.cols,
                grid.rows,
                grid.card_width_mm as i32,
                grid.card_height_mm as i32
            );
            ops.extend_from_slice(
                format!(
                    "q BT /F1 7.0 Tf 0.35 0.35 0.38 rg 1 0 0 1 {:.3} 10.0 Tm ",
                    origin_x_pt
                )
                .as_bytes(),
            );
            ops.extend_from_slice(&to_pdf_winansi_literal(&header));
            ops.extend_from_slice(b" Tj ET Q\n");
        }

        let mut img_keys_sorted: Vec<String> = used_imgs_on_page.into_iter().collect();
        img_keys_sorted.sort();
        page_content_streams.push((ops, img_keys_sorted));
    }

    // Assemble PDF objects and cross-reference table
    let mut pdf = Vec::<u8>::with_capacity(256 * 1024);
    let mut offsets: Vec<usize> = vec![0]; // 1-based object table; index 0 is free head

    pdf.extend_from_slice(b"%PDF-1.4\n%\xE2\xE3\xCF\xD3\n");

    let write_obj = |pdf: &mut Vec<u8>, offsets: &mut Vec<usize>, id: usize, body: &[u8]| {
        offsets.push(pdf.len());
        writeln!(pdf, "{id} 0 obj").unwrap();
        pdf.extend_from_slice(body);
        if !body.ends_with(b"\n") {
            pdf.push(b'\n');
        }
        pdf.extend_from_slice(b"endobj\n");
    };

    // Obj 1: Catalog
    write_obj(
        &mut pdf,
        &mut offsets,
        1,
        b"<< /Type /Catalog /Pages 2 0 R >>",
    );

    // Obj 2: Pages
    let kids_refs: String = (0..page_count)
        .map(|i| format!("{} 0 R", first_page_obj + i * 2))
        .collect::<Vec<_>>()
        .join(" ");
    write_obj(
        &mut pdf,
        &mut offsets,
        2,
        format!("<< /Type /Pages /Count {page_count} /Kids [{kids_refs}] >>").as_bytes(),
    );

    // Obj 3 & 4: Standard Type1 Fonts with WinAnsiEncoding for Italian accents
    write_obj(
        &mut pdf,
        &mut offsets,
        3,
        b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>",
    );
    write_obj(
        &mut pdf,
        &mut offsets,
        4,
        b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>",
    );

    // Deduplicated JPEG Image XObjects
    for (i, key) in image_order.iter().enumerate() {
        let obj_id = first_img_obj + i;
        let img = &image_store[key];
        let cs = if img.info.components == 1 {
            "/DeviceGray"
        } else {
            "/DeviceRGB"
        };
        let header = format!(
            "<< /Type /XObject /Subtype /Image /Width {} /Height {} /ColorSpace {} /BitsPerComponent 8 /Filter /DCTDecode /Length {} >>\nstream\n",
            img.info.width,
            img.info.height,
            cs,
            img.bytes.len()
        );
        let mut obj_body = Vec::with_capacity(header.len() + img.bytes.len() + 16);
        obj_body.extend_from_slice(header.as_bytes());
        obj_body.extend_from_slice(&img.bytes);
        obj_body.extend_from_slice(b"\nendstream");
        write_obj(&mut pdf, &mut offsets, obj_id, &obj_body);
    }

    // Page + Content pairs
    for (p_idx, (ops, used_keys)) in page_content_streams.iter().enumerate() {
        let page_obj_id = first_page_obj + p_idx * 2;
        let content_obj_id = page_obj_id + 1;
        let xobj_dict = if used_keys.is_empty() {
            String::new()
        } else {
            let pairs = used_keys
                .iter()
                .map(|k| format!("/{} {} 0 R", image_store[k].name, img_obj_id_by_key[k]))
                .collect::<Vec<_>>()
                .join(" ");
            format!(" /XObject << {pairs} >>")
        };

        let page_dict = format!(
            "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 {w:.3} {h:.3}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >>{xobj_dict} >> /Contents {content_obj_id} 0 R >>",
            w = page_w_pt,
            h = page_h_pt
        );
        write_obj(&mut pdf, &mut offsets, page_obj_id, page_dict.as_bytes());

        let stream_hdr = format!("<< /Length {} >>\nstream\n", ops.len());
        let mut stream_body = Vec::with_capacity(stream_hdr.len() + ops.len() + 16);
        stream_body.extend_from_slice(stream_hdr.as_bytes());
        stream_body.extend_from_slice(ops);
        stream_body.extend_from_slice(b"\nendstream");
        write_obj(&mut pdf, &mut offsets, content_obj_id, &stream_body);
    }

    let xref_offset = pdf.len();
    writeln!(pdf, "xref").unwrap();
    writeln!(pdf, "0 {}", offsets.len()).unwrap();
    writeln!(pdf, "0000000000 65535 f ").unwrap();
    for &off in offsets.iter().skip(1) {
        writeln!(pdf, "{:010} 00000 n ", off).unwrap();
    }
    writeln!(
        pdf,
        "trailer\n<< /Size {} /Root 1 0 R >>\nstartxref\n{}\n%%EOF",
        offsets.len(),
        xref_offset
    )
    .unwrap();

    Ok((pdf, grid, image_order.len(), text_fallback_slots))
}

fn hex_digest(bytes: &[u8]) -> String {
    let mut out = String::with_capacity(bytes.len() * 2);
    for b in bytes {
        out.push_str(&format!("{b:02x}"));
    }
    out
}

fn sanitize_pdf_filename(raw: &str) -> String {
    let cleaned: String = raw
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | ' ') {
                c
            } else {
                '_'
            }
        })
        .collect::<String>()
        .trim()
        .replace(' ', "_");
    let base = if cleaned.is_empty() {
        format!("manateca_playtest_{}", Utc::now().format("%Y%m%d_%H%M%S"))
    } else {
        cleaned.chars().take(80).collect()
    };
    if base.to_lowercase().ends_with(".pdf") {
        base
    } else {
        format!("{base}.pdf")
    }
}

pub fn atomic_write_pdf_file(
    target_dir: &Path,
    filename: &str,
    bytes: &[u8],
) -> AppResult<PathBuf> {
    fs::create_dir_all(target_dir)
        .map_err(|e| AppError::Internal(format!("Impossibile creare cartella PDF: {e}")))?;
    let safe_name = sanitize_pdf_filename(filename);
    let final_path = target_dir.join(&safe_name);
    let tmp_path = target_dir.join(format!(
        ".{safe_name}.{}.tmp",
        Utc::now().timestamp_millis()
    ));
    fs::write(&tmp_path, bytes)
        .map_err(|e| AppError::Internal(format!("Scrittura PDF temporaneo fallita: {e}")))?;
    if let Err(e) = fs::rename(&tmp_path, &final_path) {
        let _ = fs::remove_file(&tmp_path);
        return Err(AppError::Internal(format!(
            "Finalizzazione file PDF fallita: {e}"
        )));
    }
    Ok(final_path)
}

#[tauri::command]
pub async fn deck_print_export_pdf(
    request: DeckPrintPdfRequest,
    app_handle: tauri::AppHandle,
    image_cache: State<'_, Arc<ImageCacheManager>>,
) -> AppResult<DeckPrintPdfResponse> {
    let mut resolved_jpegs: Vec<Option<Vec<u8>>> = Vec::with_capacity(request.slots.len());
    for slot in &request.slots {
        if slot.render_mode == PrintSlotRenderMode::TextPlaytest || slot.quantity == 0 {
            resolved_jpegs.push(None);
            continue;
        }
        let mut found: Option<Vec<u8>> = None;
        if let Some(ref b64) = slot.jpeg_base64 {
            let clean = b64
                .split_once("base64,")
                .map(|(_, rest)| rest)
                .unwrap_or(b64.as_str())
                .trim();
            if let Ok(decoded) = BASE64_STANDARD.decode(clean) {
                if parse_jpeg_info(&decoded).is_some() {
                    found = Some(decoded);
                }
            }
        }
        if found.is_none() {
            if let Some(ref sid) = slot.scryfall_id {
                if let Some((path, _)) = image_cache.find_cached_image(sid, "normal") {
                    if let Ok(bytes) = fs::read(&path) {
                        if parse_jpeg_info(&bytes).is_some() {
                            found = Some(bytes);
                        }
                    }
                }
            }
        }
        resolved_jpegs.push(found);
    }

    let (pdf_bytes, grid, unique_images_embedded, text_fallback_slots) =
        build_deck_print_pdf_bytes(&request, &resolved_jpegs)?;

    let export_dir = app_handle
        .path()
        .download_dir()
        .or_else(|_| app_handle.path().app_data_dir().map(|d| d.join("exports")))
        .map_err(|e| AppError::Internal(e.to_string()))?
        .join("ManaTeca_Stampa_Mazzi");

    let fname = request
        .output_filename
        .as_deref()
        .unwrap_or(&request.project_title);
    let saved_path = atomic_write_pdf_file(&export_dir, fname, &pdf_bytes)?;

    Ok(DeckPrintPdfResponse {
        file_path: saved_path.to_string_lossy().to_string(),
        bytes_len: pdf_bytes.len(),
        unique_images_embedded,
        text_fallback_slots,
        grid,
        pdf_base64: if request.return_base64 {
            Some(BASE64_STANDARD.encode(&pdf_bytes))
        } else {
            None
        },
    })
}
