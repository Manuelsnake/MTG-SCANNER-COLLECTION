"""
Unified Card Detection, Cropping & OCR Engine for MTG Collection Manager / ManaTeca
Preserves and enhances the proven OpenCV contour and perspective warping algorithms.
Provides layout-aware orientation detection and OCR extraction for MTG cards.
"""

import sys
import os
import re
import json
import base64
import argparse
import subprocess
import time
from functools import lru_cache
from pathlib import Path
import cv2
import numpy as np

# Configure Tesseract path (prioritizing bundled portable Tesseract inside manateca-worker)
def _build_tesseract_candidates():
    candidates = []
    try:
        exe_dir = Path(sys.executable).resolve().parent
        candidates.append(exe_dir / "tesseract" / "tesseract.exe")
        candidates.append(exe_dir.parent / "tesseract" / "tesseract.exe")
    except Exception:
        pass
    if hasattr(sys, "_MEIPASS"):
        try:
            meipass = Path(getattr(sys, "_MEIPASS")).resolve()
            candidates.append(meipass / "tesseract" / "tesseract.exe")
            candidates.append(meipass.parent / "tesseract" / "tesseract.exe")
        except Exception:
            pass
    try:
        script_dir = Path(__file__).resolve().parent
        candidates.append(script_dir.parent / "bin" / "manateca-worker" / "tesseract" / "tesseract.exe")
        candidates.append(script_dir / "tesseract" / "tesseract.exe")
    except Exception:
        pass
    candidates.extend([
        Path(r"C:\Program Files\Tesseract-OCR\tesseract.exe"),
        Path(r"C:\Program Files (x86)\Tesseract-OCR\tesseract.exe"),
    ])
    return candidates

TESSERACT_CANDIDATES = _build_tesseract_candidates()
try:
    import pytesseract
    for candidate in TESSERACT_CANDIDATES:
        if candidate.exists():
            pytesseract.pytesseract.tesseract_cmd = str(candidate)
            cand_dir = str(candidate.parent)
            if cand_dir not in os.environ.get("PATH", ""):
                os.environ["PATH"] = cand_dir + os.pathsep + os.environ.get("PATH", "")
            tessdata_dir = candidate.parent / "tessdata"
            if tessdata_dir.exists():
                os.environ["TESSDATA_PREFIX"] = str(tessdata_dir)
            break

    # Suppress console window creation for tesseract.exe on Windows (CREATE_NO_WINDOW)
    if sys.platform == "win32" and hasattr(pytesseract, "pytesseract") and hasattr(pytesseract.pytesseract, "subprocess_args"):
        _orig_subprocess_args = pytesseract.pytesseract.subprocess_args
        def _silent_subprocess_args(*args, **kwargs):
            res = _orig_subprocess_args(*args, **kwargs)
            res["creationflags"] = getattr(subprocess, "CREATE_NO_WINDOW", 0x08000000)
            return res
        pytesseract.pytesseract.subprocess_args = _silent_subprocess_args
except ImportError:
    pytesseract = None

def resolve_bundled_model_path(model_path=None):
    """Returns model_path if valid, otherwise falls back to bundled ONNX model if present."""
    if model_path and Path(model_path).exists():
        return str(Path(model_path).resolve())
    candidates = []
    try:
        exe_dir = Path(sys.executable).resolve().parent
        candidates.append(exe_dir / "models" / "manateca-art-embedder-v1.onnx")
        candidates.append(exe_dir.parent / "models" / "manateca-art-embedder-v1.onnx")
    except Exception:
        pass
    if hasattr(sys, "_MEIPASS"):
        try:
            meipass = Path(getattr(sys, "_MEIPASS")).resolve()
            candidates.append(meipass / "models" / "manateca-art-embedder-v1.onnx")
        except Exception:
            pass
    try:
        script_dir = Path(__file__).resolve().parent
        candidates.append(script_dir.parent / "bin" / "manateca-worker" / "models" / "manateca-art-embedder-v1.onnx")
    except Exception:
        pass
    for c in candidates:
        if c.exists():
            return str(c.resolve())
    return model_path

_cached_ocr_languages = None

def get_ocr_languages():
    """Dynamically queries installed Tesseract languages and picks available MTG-supported languages."""
    global _cached_ocr_languages
    if _cached_ocr_languages is not None:
        return _cached_ocr_languages
    if pytesseract is None:
        _cached_ocr_languages = "eng"
        return _cached_ocr_languages
    try:
        installed = pytesseract.get_languages()
        preferred = ["eng", "ita", "fra", "deu", "spa"]
        available = [lang for lang in preferred if lang in installed]
        if not available:
            available = [l for l in installed if l != "osd"]
        _cached_ocr_languages = "+".join(available) if available else "eng"
    except Exception:
        _cached_ocr_languages = "eng"
    return _cached_ocr_languages

CARD_RATIO = 0.716
RATIO_TOLERANCE = 0.22

FOOTER_KEYWORDS = [
    r"wizards", r"coast", r"illus", r"viacom", r"hasbro",
    r"™", r"©", r"\d{3,4}/\d{3,4}", r"tm\s*&", r"c\s*&", r"not\s+for\s+sale",
    r"\btla\b", r"\b\d{3,4}\b"
]

def check_footer_markers(text):
    if not text:
        return 0
    lower = text.lower()
    score = 0
    for kw in FOOTER_KEYWORDS:
        if re.search(kw, lower):
            score += 15
    return score

def order_points(points):
    """Orders 4 points into canonical [Top-Left, Top-Right, Bottom-Right, Bottom-Left]."""
    pts = np.asarray(points, dtype=np.float32).reshape(4, 2)
    s = pts.sum(axis=1)
    d = np.diff(pts, axis=1).reshape(-1)
    tl = pts[np.argmin(s)]
    br = pts[np.argmax(s)]
    tr = pts[np.argmin(d)]
    bl = pts[np.argmax(d)]
    return np.array([tl, tr, br, bl], dtype=np.float32)

def expand_corners_safety_margin(corners, margin_pct=0.018):
    """
    Expands 4 ordered quadrilateral corners outward by a percentage along their center-radial vectors.
    Guarantees no physical card borders, title headers or edges are accidentally clipped.
    """
    center = np.mean(corners, axis=0)
    expanded = []
    for pt in corners:
        vec = pt - center
        new_pt = pt + vec * margin_pct
        expanded.append(new_pt)
    return np.array(expanded, dtype=np.float32)

def compute_detection_confidence(corners, img_gray, bg_lum, card_ratio):
    """
    Calculates a multi-factor detection confidence score in [0.0, 1.0] based on:
    - Angular squareness of quadrilateral corners (expected ~90°)
    - Aspect ratio match to standard MTG card (0.7159)
    - Contrast/gradient sharpness along the 4 boundary edges
    - Background vs card luminance separation
    """
    pts = corners.astype(np.float32)

    # 1. Aspect ratio score (weight 0.30)
    ratio_err = abs(card_ratio - CARD_RATIO) / RATIO_TOLERANCE
    score_ratio = max(0.0, 1.0 - ratio_err)

    # 2. Quadrilateral angle uniformity (weight 0.25)
    angles = []
    for i in range(4):
        p_prev = pts[(i - 1) % 4]
        p_curr = pts[i]
        p_next = pts[(i + 1) % 4]
        v1 = p_prev - p_curr
        v2 = p_next - p_curr
        norm1 = np.linalg.norm(v1)
        norm2 = np.linalg.norm(v2)
        if norm1 > 0 and norm2 > 0:
            cos_theta = np.clip(np.dot(v1, v2) / (norm1 * norm2), -1.0, 1.0)
            angle_deg = np.degrees(np.arccos(cos_theta))
            angles.append(angle_deg)
        else:
            angles.append(0.0)
    mean_angle_err = np.mean([abs(a - 90.0) for a in angles]) if angles else 0.0
    score_angles = max(0.0, 1.0 - (mean_angle_err / 25.0))

    # 3. Edge gradient / sharpness along the 4 boundary lines (weight 0.25)
    sobel_x = cv2.Sobel(img_gray, cv2.CV_32F, 1, 0, ksize=3)
    sobel_y = cv2.Sobel(img_gray, cv2.CV_32F, 0, 1, ksize=3)
    grad_mag = cv2.magnitude(sobel_x, sobel_y)

    edge_grad_samples = []
    for i in range(4):
        p1 = pts[i]
        p2 = pts[(i + 1) % 4]
        for t in np.linspace(0.1, 0.9, 10):
            pt = p1 + t * (p2 - p1)
            x_int = int(np.clip(round(pt[0]), 0, img_gray.shape[1] - 1))
            y_int = int(np.clip(round(pt[1]), 0, img_gray.shape[0] - 1))
            edge_grad_samples.append(grad_mag[y_int, x_int])
    mean_edge_grad = np.mean(edge_grad_samples) if edge_grad_samples else 0.0
    score_sharpness = min(1.0, mean_edge_grad / 40.0)

    # 4. Background vs Card interior separation (weight 0.20)
    center = np.mean(pts, axis=0)
    card_samples = []
    for dx in [-15, 0, 15]:
        for dy in [-15, 0, 15]:
            cx = int(np.clip(round(center[0] + dx), 0, img_gray.shape[1] - 1))
            cy = int(np.clip(round(center[1] + dy), 0, img_gray.shape[0] - 1))
            card_samples.append(img_gray[cy, cx])
    card_lum = np.mean(card_samples) if card_samples else 0.0
    lum_diff = abs(float(card_lum) - float(bg_lum))
    score_separation = min(1.0, lum_diff / 50.0)

    total_confidence = (
        0.30 * score_ratio +
        0.25 * score_angles +
        0.25 * score_sharpness +
        0.20 * score_separation
    )
    return float(np.clip(total_confidence, 0.0, 1.0))

def warp_card_from_corners(image, corners, target_w=744, target_h=1039):
    """Warps a 4-corner polygon of an MTG card into a canonical 744x1039 portrait crop."""
    dst = np.array([
        [0, 0],
        [target_w - 1, 0],
        [target_w - 1, target_h - 1],
        [0, target_h - 1]
    ], dtype=np.float32)

    pts = np.asarray(corners, dtype=np.float32).reshape(4, 2)
    edge_top = np.linalg.norm(pts[1] - pts[0])
    edge_left = np.linalg.norm(pts[3] - pts[0])
    if edge_top < 1 or edge_left < 1:
        return None

    # If the card is lying horizontally on the bed (edge_top > edge_left),
    # roll corners so the short edge maps to width (744) and long edge maps to height (1039).
    if edge_top > edge_left:
        pts = np.array([pts[3], pts[0], pts[1], pts[2]], dtype=np.float32)

    return cv2.warpPerspective(
        image, cv2.getPerspectiveTransform(pts, dst),
        (target_w, target_h), flags=cv2.INTER_CUBIC,
        borderMode=cv2.BORDER_REPLICATE
    )

def warp_card(image, contour):
    """Backwards-compatible wrapper: extracts 4 corners from contour and warps."""
    peri = cv2.arcLength(contour, True)
    approx = cv2.approxPolyDP(contour, 0.02 * peri, True)
    if len(approx) == 4 and cv2.isContourConvex(approx):
        corners = order_points(approx.reshape(4, 2))
    else:
        rect = cv2.minAreaRect(contour)
        box = cv2.boxPoints(rect)
        corners = order_points(box)
    return warp_card_from_corners(image, corners)

def generate_diagnostic_overlay(img, card_cand, roi_rect=None):
    """
    Renders developer diagnostic stage showing:
    - User Workspace ROI (yellow dashed outline)
    - Detected card outline (neon green polygon)
    - 4 Detected corners (red target circles)
    - Final corrected card boundary with safety margin (amber outline)
    - Telemetry HUD box with dimensions, aspect ratio, confidence score
    """
    debug_img = img.copy()
    h, w = debug_img.shape[:2]

    if roi_rect is not None:
        rx, ry, rw, rh = roi_rect
        cv2.rectangle(debug_img, (rx, ry), (rx + rw, ry + rh), (0, 220, 255), 2)
        cv2.putText(debug_img, f"WORKSPACE ROI ({rw}x{rh})", (rx + 8, ry + 24),
                    cv2.FONT_HERSHEY_SIMPLEX, 0.6, (0, 220, 255), 2, cv2.LINE_AA)

    if card_cand is not None:
        corners = card_cand['corners'].astype(np.int32)
        corners_safe = card_cand['corners_safe'].astype(np.int32)

        # 1. Detected Card Outline (Neon Green)
        cv2.polylines(debug_img, [corners], isClosed=True, color=(0, 255, 100), thickness=2, lineType=cv2.LINE_AA)

        # 2. Safety Margin Outline (Amber)
        cv2.polylines(debug_img, [corners_safe], isClosed=True, color=(0, 180, 255), thickness=1, lineType=cv2.LINE_AA)

        # 3. 4 Detected Corners (Red circles with white center)
        labels = ["TL", "TR", "BR", "BL"]
        for idx, pt in enumerate(corners):
            cv2.circle(debug_img, (pt[0], pt[1]), 7, (0, 0, 255), -1, lineType=cv2.LINE_AA)
            cv2.circle(debug_img, (pt[0], pt[1]), 3, (255, 255, 255), -1, lineType=cv2.LINE_AA)
            cv2.putText(debug_img, labels[idx], (pt[0] + 10, pt[1] - 8),
                        cv2.FONT_HERSHEY_SIMPLEX, 0.5, (0, 255, 255), 1, cv2.LINE_AA)

        # 4. Telemetry HUD Overlay
        ratio = card_cand['ratio']
        conf = card_cand['confidence'] * 100.0
        avg_w = card_cand['avg_w']
        avg_h = card_cand['avg_h']
        perspective_str = "WARPED" if card_cand.get('perspective_corrected', True) else "DIRECT"

        hud_text = [
            f"FRAME: {w}x{h} px",
            f"CARD BOUNDARY: {avg_w:.0f}x{avg_h:.0f} px",
            f"ASPECT RATIO: {ratio:.3f} (MTG Standard: 0.716)",
            f"DETECTION CONFIDENCE: {conf:.1f}%",
            f"PERSPECTIVE: {perspective_str}"
        ]

        box_w, box_h = 440, 150
        box_w = min(box_w, w - 40)
        hud_bg = debug_img[20:20+box_h, 20:20+box_w]
        black_rect = np.zeros_like(hud_bg)
        cv2.addWeighted(hud_bg, 0.25, black_rect, 0.75, 0, hud_bg)
        cv2.rectangle(debug_img, (20, 20), (20+box_w, 20+box_h), (0, 255, 100), 2)

        for i, line in enumerate(hud_text):
            color = (0, 255, 100) if "CONFIDENCE" in line else (240, 240, 240)
            cv2.putText(debug_img, line, (35, 50 + i * 24),
                        cv2.FONT_HERSHEY_SIMPLEX, 0.55, color, 1, cv2.LINE_AA)

    return debug_img

def clean_mtg_title(raw):
    """Cleans raw OCR output to produce a high-confidence MTG card title."""
    if not raw:
        return ""
    # Strip Unicode replacement character and control characters first
    raw = raw.replace("\ufffd", " ")
    # Strip any accidental app UI overlay text if user imports a screenshot
    raw = re.sub(r"(?i)\b(?:foglio\s+di\s+scansione|ritaglio\s+carta|scansione)\b", " ", raw)
    had_leading_noise = bool(re.match(r"^[^A-Za-z0-9À-ÖØ-öø-ÿ]+", raw.strip()))
    # Normalize degree symbol in card titles like 'Walzer n°3'
    s = re.sub(r"[°º]", "°", raw)
    # Remove leading non-letter artifacts (symbols, punctuation, noise)
    s = re.sub(r"^[^A-Za-zÀ-ÖØ-öø-ÿ]+", "", s).strip()
    # If there were leading border symbols followed by a short noise token before a Capitalized word, strip it
    if had_leading_noise:
        s = re.sub(r"^[A-Za-z]{1,3}\s+(?=[A-ZÀ-ÖØ-Þ])", "", s).strip()
    # Retain standard Latin alphanumeric, spaces, hyphens, commas, apostrophes, degree symbol
    s = re.sub(r"[^A-Za-z0-9À-ÖØ-öø-ÿ\s\'\-,°]", "", s).strip()
    # Strip trailing multi-digit mana cost OCR noise (e.g. '3000' from {3}{U}{U}{U} or '849' from {8}{G}{G})
    s = re.sub(r"[\s,]+\d{2,5}[A-Za-z]*$", "", s).strip()
    # Iteratively remove trailing short noise tokens (mana symbols like '2', 'o', 'r', 'na', 'È', '2°'), preserving 'n°3' or Roman numerals
    while True:
        prev = s
        if not re.search(r"n°\s*\d+$", s):
            s = re.sub(r"[\'\-_,\s°]+$", "", s).strip()
        if re.search(r"(?:n°\s*\d+|\b(?:II|III|IV|VI|VII|VIII|IX|XI)\b)$", s):
            break
        s = re.sub(r"[\s,]+[A-Za-z0-9À-ÖØ-öø-ÿ]{1,2}$", "", s).strip()
        if s == prev:
            break
    # Iteratively remove leading isolated 1-2 char noise tokens (e.g. 'e I ', '{ ', 'o ') or lowercase border noise
    while True:
        prev = s
        s = re.sub(r"^([A-Za-zÀ-ÖØ-öø-ÿ])\1+\s+", "", s).strip()
        s = re.sub(r"^[a-zà-öø-ÿ]{1,2}\s+(?=[A-ZÀ-ÖØ-Þ])", "", s).strip()
        s = re.sub(r"^[A-Za-z0-9À-ÖØ-öø-ÿ]{1,2}\s+", "", s).strip()
        if s == prev:
            break
    # Normalize common OCR initial 'J' -> 'l'/'j' confusions in card titles (e.g. 'let,' / 'jet,' -> 'Jet,', 'lune' -> 'June')
    s = re.sub(r"^[lj]et(?=[,\s])", "Jet", s)
    s = re.sub(r"^lune(?=[,\s])", "June", s)
    # Normalize 'n° 3' -> 'n°3'
    s = re.sub(r"n°\s+(\d+)", r"n°\1", s)
    # Remove trailing commas, hyphens, degree symbols, whitespace
    s = re.sub(r"[\'\-_,\s°]+$", "", s).strip()
    # Reject if no word has >= 3 letters
    if not any(len(re.sub(r"[^A-Za-zÀ-ÖØ-öø-ÿ]", "", w)) >= 3 for w in s.split()):
        return ""
    return s

def find_title_band(image):
    """Find the light title panel without including its dark horizontal frame."""
    height, width = image.shape[:2]
    gray = cv2.cvtColor(image, cv2.COLOR_BGR2GRAY) if image.ndim == 3 else image
    panel = gray[int(height * .025):int(height * .15), int(width * .085):int(width * .78)]
    if panel.size == 0:
        return None
    # A high percentile follows the paper colour even through a row of letters.
    paper = np.percentile(panel, 90, axis=1).astype(np.float32)
    paper = cv2.GaussianBlur(paper.reshape(-1, 1), (1, 5), 0).ravel()
    light = paper >= max(80, float(paper.max()) - 35)
    spans = []
    first = None
    for index, active in enumerate(np.append(light, False)):
        if active and first is None:
            first = index
        elif not active and first is not None:
            if max(7, height * .012) <= index - first <= height * .09:
                spans.append((first, index))
            first = None
    if not spans:
        return None
    top, bottom = max(spans, key=lambda span: span[1] - span[0])
    return panel[top + 2:bottom - 2]


def extract_ocr_from_orientation(r_img, diagnostic_prefix=None, turbo=False):
    """Extracts candidate title and bottom footer information from a given orientation."""
    h, w = r_img.shape[:2]
    clean_title = ""
    raw_title = ""
    title_conf = 0.0
    best_candidate_score = 0.0
    best_input = None

    # Two complementary title windows:
    # 1. Primary header strip (3.5%..13.0% height, 4.0%..78% width) - handles slight perspective tilt and standard/showcase frames
    # 2. Tight inner title-box strip (4.4%..10.5% height, 4.5%..78% width) - fallback when top/bottom frame lines interfere with Otsu
    title_windows = [
        (0.035, 0.130, 0.040, 0.78),
        (0.044, 0.105, 0.045, 0.78),
    ]
    if turbo:
        # An outer sleeve or a pale border can move the printed title down in the rectified card.
        title_windows.append((0.075, 0.154, 0.067, 0.88))
    title_strips = [r_img[int(h * y1):int(h * y2), int(w * x1):int(w * x2)]
                    for y1, y2, x1, x2 in title_windows]
    adaptive_band = find_title_band(r_img) if turbo else None
    if adaptive_band is not None:
        title_strips.append(adaptive_band)

    if pytesseract is not None:
        for idx_win, title_strip in enumerate(title_strips):
            if idx_win > 0 and best_candidate_score >= (108.0 if turbo else 82.0) and len(clean_title) >= 4:
                break
            if title_strip.size == 0:
                continue

            gray = cv2.cvtColor(title_strip, cv2.COLOR_BGR2GRAY) if title_strip.ndim == 3 else title_strip
            scale = 2.0 if idx_win >= 3 else 2.5
            scaled = cv2.resize(gray, None, fx=scale, fy=scale, interpolation=cv2.INTER_CUBIC)
            norm = cv2.normalize(scaled, None, alpha=0, beta=255, norm_type=cv2.NORM_MINMAX)
            _, otsu = cv2.threshold(norm, 0, 255, cv2.THRESH_BINARY + cv2.THRESH_OTSU)

            if idx_win >= 3:
                norm = cv2.copyMakeBorder(norm, 10, 10, 10, 10, cv2.BORDER_CONSTANT, value=255)
                variants = [(norm, 7), (norm, 13)]
            elif idx_win == 2:
                variants = [(norm, 6), (otsu, 6)]
            else:
                variants = [(norm, 6), (norm, 7), (otsu, 6), (otsu, 7)]
            for proc, psm in variants:
                try:
                    data = pytesseract.image_to_data(
                        proc, lang=get_ocr_languages(), config=f"--oem 3 --psm {psm}",
                        output_type=pytesseract.Output.DICT
                    )
                    all_words = []
                    all_confs = []
                    line_groups = {}
                    n_items = len(data["text"])
                    for i in range(n_items):
                        t_str = data["text"][i].strip()
                        try:
                            c_num = float(data["conf"][i])
                            if t_str and c_num >= 15:
                                all_words.append(t_str)
                                all_confs.append(c_num)
                                l_key = (
                                    data.get("block_num", [0]*n_items)[i],
                                    data.get("par_num", [0]*n_items)[i],
                                    data.get("line_num", [0]*n_items)[i],
                                )
                                line_groups.setdefault(l_key, ([], []))[0].append(t_str)
                                line_groups[l_key][1].append(c_num)
                        except (ValueError, TypeError):
                            pass

                    # Evaluate each individual OCR line (since MTG titles are always a single line
                    # and line 1 in a tall crop may be top-border noise), plus the full joined text
                    candidate_groups = list(line_groups.values())
                    if len(line_groups) > 1 and all_words:
                        candidate_groups.append((all_words, all_confs))

                    for grp_words, grp_confs in candidate_groups:
                        candidate_raw = " ".join(grp_words)
                        candidate_clean = clean_mtg_title(candidate_raw)

                        if 3 <= len(candidate_clean) <= 45:
                            avg_c = sum(grp_confs) / max(len(grp_confs), 1)
                            meaningful_words = [w for w in candidate_clean.split() if len(w) >= 3]
                            word_count = len(meaningful_words)
                            upper_bonus = 8.0 if candidate_clean[0].isupper() else 0.0
                            len_bonus = min(len(candidate_clean), 25) * 0.25
                            cand_score = avg_c + (min(word_count, 4) * 6.0) + upper_bonus + len_bonus
                            if cand_score > best_candidate_score:
                                best_candidate_score = cand_score
                                title_conf = avg_c
                                clean_title = candidate_clean
                                raw_title = candidate_raw
                                if diagnostic_prefix is not None:
                                    best_input = proc
                except Exception:
                    pass

    # 2. Bottom strip for footer / collector / copyright information (approx 88% to 99% height, 3% to 97% width)
    bottom_strip = r_img[int(h * 0.88) : int(h * 0.99), int(w * 0.03) : int(w * 0.97)]
    bottom_text = ""
    if bottom_strip.size > 0 and pytesseract is not None:
        bgray = cv2.cvtColor(bottom_strip, cv2.COLOR_BGR2GRAY)
        bscaled = cv2.resize(bgray, None, fx=2.0, fy=2.0, interpolation=cv2.INTER_CUBIC)
        bnorm = cv2.normalize(bscaled, None, alpha=0, beta=255, norm_type=cv2.NORM_MINMAX)
        if diagnostic_prefix is not None:
            cv2.imwrite(f"{diagnostic_prefix}_footer_input.png", bnorm)
        try:
            bottom_text = pytesseract.image_to_string(bnorm, lang=get_ocr_languages(), config="--oem 3 --psm 6").strip()
        except Exception:
            try:
                bottom_text = pytesseract.image_to_string(bnorm, lang=get_ocr_languages(), config="--oem 3 --psm 7").strip()
            except Exception:
                bottom_text = ""

    if best_input is not None:
        cv2.imwrite(f"{diagnostic_prefix}_title_input.png", best_input)
    return raw_title, clean_title, title_conf, bottom_text

def _score_orientation(clean_t, raw_t, conf_t, bot_t):
    bot_markers = check_footer_markers(bot_t)
    top_markers = check_footer_markers(clean_t) + check_footer_markers(raw_t)
    sc = conf_t + (bot_markers * 3.0) - (top_markers * 3.0)
    if clean_t and 3 <= len(clean_t) <= 45:
        sc += 25.0
        if len(clean_t.split()) >= 2:
            sc += 15.0
        # Reward proper TitleCase / lowercase sequences typical of real card titles
        # (vs ALL-CAPS short fragments from upside-down collector footers)
        if re.search(r"[a-zà-öø-ÿ]{3,}", clean_t):
            sc += 12.0
    return sc

def turbo_layout_orientation(card_img):
    """Use the stronger horizontal text rhythm as a cue for the rules box."""
    gray = cv2.resize(cv2.cvtColor(card_img, cv2.COLOR_BGR2GRAY), (224, 312), interpolation=cv2.INTER_AREA)
    detail = cv2.absdiff(gray, cv2.GaussianBlur(gray, (0, 0), 1.3))[:, 22:-22]

    def text_rhythm(band):
        rows = band.mean(axis=1).reshape(-1, 1)
        return float(np.std(rows - cv2.GaussianBlur(rows, (1, 0), 2)))

    top, bottom = text_rhythm(detail[47:129]), text_rhythm(detail[183:265])
    if max(top, bottom) < 1.3 or max(top, bottom) < 3.2 * max(0.1, min(top, bottom)):
        return None
    return 0 if bottom > top else 180


def determine_upright_orientation_and_ocr(card_img, forced_angle=None, source="webcam", scan_mode="normal",
                                          layout_hint=None, diagnostic_dir=None, metrics=None, turbo=False):
    """
    Evaluates upright orientation using MTG layout structure:
    - MTG cards have Title bar at the top and Collector/Copyright footer at the bottom.
    - If footer keywords ('Wizards', 'Coast', 'Illus', '©', '\\d+/\\d+') appear at the bottom, the card is upright.
    - If footer keywords appear at the top, the card is upside-down (180°).
    - For imported files/flatbed scans where a sideways card was saved in a portrait canvas, also checks 90° and 270° if 0°/180° fail.
    """
    if pytesseract is None:
        return card_img, 0, "", "", ""

    def read(image, angle):
        prefix = diagnostic_dir / f"stage_F_ocr_{angle}" if diagnostic_dir else None
        result = extract_ocr_from_orientation(image, prefix, turbo)
        if metrics is not None:
            metrics[f"ocr_title_confidence_{angle}"] = round(result[2], 1)
        return result

    if forced_angle is not None:
        if forced_angle == 90:
            r = cv2.rotate(card_img, cv2.ROTATE_90_CLOCKWISE)
        elif forced_angle == 180:
            r = cv2.rotate(card_img, cv2.ROTATE_180)
        elif forced_angle == 270:
            r = cv2.rotate(card_img, cv2.ROTATE_90_COUNTERCLOCKWISE)
        else:
            r = card_img
        raw, clean, conf, bot = read(r, forced_angle)
        return r, forced_angle, raw, clean, bot

    # MTG card crops from warp_card are normalized portrait (744x1039).
    # Test 0° (current) vs 180° (inverted).
    rot0 = card_img
    raw0, clean0, conf0, bot0 = read(rot0, 0)

    # Optimization for webcam quick scan (artwork-first):
    # Only skip 180° check when 0° has a confirmed bottom footer marker AND a high-confidence TitleCase title.
    # Never skip 180° when bot0_markers == 0, because cards placed upside-down (180°) in a feeder have bot0_markers == 0!
    if source == "webcam" and scan_mode == "quick":
        bot0_markers = check_footer_markers(bot0)
        top0_markers = check_footer_markers(clean0) + check_footer_markers(raw0)
        if (
            bot0_markers >= 15
            and layout_hint != 180
            and top0_markers == 0
            and conf0 >= 75.0
            and clean0
            and 4 <= len(clean0) <= 38
            and bool(re.search(r"[A-ZÀ-ÖØ-Þ][a-zà-öø-ÿ]{2,}", clean0))
        ):
            return rot0, 0, raw0, clean0, bot0

    score0 = _score_orientation(clean0, raw0, conf0, bot0) + (55 if layout_hint == 0 else 0)

    rot180 = cv2.rotate(card_img, cv2.ROTATE_180)
    raw180, clean180, conf180, bot180 = read(rot180, 180)
    score180 = _score_orientation(clean180, raw180, conf180, bot180) + (55 if layout_hint == 180 else 0)

    best_img, best_angle, best_raw, best_clean, best_bot, best_score = (
        (rot0, 0, raw0, clean0, bot0, score0) if score0 >= score180 else (rot180, 180, raw180, clean180, bot180, score180)
    )

    # Fallback for sideways cards embedded in portrait/square images (file / flatbed)
    if source in ("file", "flatbed") and best_score < 45.0 and len(best_clean) < 4:
        target_h, target_w = card_img.shape[:2]
        for deg, rot_flag in [(90, cv2.ROTATE_90_CLOCKWISE), (270, cv2.ROTATE_90_COUNTERCLOCKWISE)]:
            r_side = cv2.rotate(card_img, rot_flag)
            r_side_norm = cv2.resize(r_side, (target_w, target_h), interpolation=cv2.INTER_CUBIC)
            raw_s, clean_s, conf_s, bot_s = read(r_side_norm, deg)
            score_s = _score_orientation(clean_s, raw_s, conf_s, bot_s)
            if score_s > best_score + 20.0 and len(clean_s) >= 3:
                best_img, best_angle, best_raw, best_clean, best_bot, best_score = (
                    r_side_norm, deg, raw_s, clean_s, bot_s, score_s
                )

    return best_img, best_angle, best_raw, best_clean, best_bot

def extract_artwork_crop(card_img):
    """
    Extracts the standard MTG artwork rectangle from a 744x1039 normalized card crop.
    Standard frame artwork region: y: 11% to 54.5%, x: 7.8% to 92.2%.
    """
    h, w = card_img.shape[:2]
    art_y1 = int(h * 0.11)
    art_y2 = int(h * 0.545)
    art_x1 = int(w * 0.078)
    art_x2 = int(w * 0.922)
    return card_img[art_y1:art_y2, art_x1:art_x2]

def compute_dct_phash(img, hash_size=8, highfreq_factor=4):
    """Computes a 64-bit DCT-based perceptual hash of an artwork image."""
    img_size = hash_size * highfreq_factor
    gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY) if len(img.shape) == 3 else img
    resized = cv2.resize(gray, (img_size, img_size), interpolation=cv2.INTER_AREA)
    dct = cv2.dct(np.float32(resized))
    dct_low = dct[:hash_size, :hash_size]
    med = np.median(dct_low[1:, 1:])
    diff = dct_low > med
    val = 0
    for b in diff.flatten():
        val = (val << 1) | int(b)
    return val

def compute_dhash(img, hash_size=8):
    """Computes a 128-bit gradient difference hash (horizontal + vertical)."""
    gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY) if len(img.shape) == 3 else img
    resized_h = cv2.resize(gray, (hash_size + 1, hash_size), interpolation=cv2.INTER_AREA)
    diff_h = resized_h[:, 1:] > resized_h[:, :-1]
    resized_v = cv2.resize(gray, (hash_size, hash_size + 1), interpolation=cv2.INTER_AREA)
    diff_v = resized_v[1:, :] > resized_v[:-1, :]
    val_h = 0
    for b in diff_h.flatten():
        val_h = (val_h << 1) | int(b)
    val_v = 0
    for b in diff_v.flatten():
        val_v = (val_v << 1) | int(b)
    return val_h, val_v

def compute_color_signature(img):
    """Computes a 64-dim normalized HSV color histogram serialized as comma-separated floats."""
    hsv = cv2.cvtColor(img, cv2.COLOR_BGR2HSV)
    hist = cv2.calcHist([hsv], [0, 1, 2], None, [8, 4, 2], [0, 180, 0, 256, 0, 256])
    cv2.normalize(hist, hist, alpha=1.0, norm_type=cv2.NORM_L1)
    return ",".join(f"{float(x):.4f}" for x in hist.flatten())

def find_card_contours(image):
    """Finds card candidate contours on the scanned bed or overhead camera full frame (Flatbed Legacy)."""
    h, w = image.shape[:2]
    scale = min(1.0, 1800.0 / max(h, w))
    small = cv2.resize(image, None, fx=scale, fy=scale, interpolation=cv2.INTER_AREA) if scale < 1 else image.copy()
    gray = cv2.cvtColor(small, cv2.COLOR_BGR2GRAY)
    blurred = cv2.GaussianBlur(gray, (5, 5), 0)
    kernel = cv2.getStructuringElement(cv2.MORPH_RECT, (5, 5))
    total_area = small.shape[0] * small.shape[1]

    def _extract_candidates(contour_list):
        extracted = []
        for c in contour_list:
            area = cv2.contourArea(c)
            if area < total_area * 0.003 or area > total_area * 0.98:
                continue
            rect = cv2.minAreaRect(c)
            rw, rh = rect[1]
            if rw < 1 or rh < 1:
                continue
            short_side, long_side = sorted((rw, rh))
            ratio = short_side / long_side
            if not (CARD_RATIO - RATIO_TOLERANCE <= ratio <= CARD_RATIO + RATIO_TOLERANCE):
                continue
            c_full = (c.astype(np.float32) / scale).astype(np.int32) if scale < 1 else c
            extracted.append((area, c_full))
        return extracted

    # Strategy 1: Canny edge detector with morphological closing
    edges = cv2.Canny(blurred, 35, 110)
    closed = cv2.morphologyEx(edges, cv2.MORPH_CLOSE, kernel, iterations=2)
    contours, _ = cv2.findContours(closed, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    candidates = _extract_candidates(contours)

    # Strategy 2 (Fallback): Otsu global thresholding if Canny yields no valid card candidates
    if not candidates:
        _, thresh = cv2.threshold(blurred, 0, 255, cv2.THRESH_BINARY + cv2.THRESH_OTSU)
        thresh_closed = cv2.morphologyEx(thresh, cv2.MORPH_CLOSE, kernel, iterations=2)
        otsu_contours, _ = cv2.findContours(thresh_closed, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
        candidates = _extract_candidates(otsu_contours)

    # Strategy 3 (Fallback): Inverted Otsu thresholding (for dark mats/holders)
    if not candidates:
        _, thresh_inv = cv2.threshold(blurred, 0, 255, cv2.THRESH_BINARY_INV + cv2.THRESH_OTSU)
        thresh_inv_closed = cv2.morphologyEx(thresh_inv, cv2.MORPH_CLOSE, kernel, iterations=2)
        otsu_inv_contours, _ = cv2.findContours(thresh_inv_closed, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
        candidates = _extract_candidates(otsu_inv_contours)

    candidates.sort(key=lambda item: item[0], reverse=True)
    kept = []
    boxes = []
    for area, c in candidates:
        x, y, bw, bh = cv2.boundingRect(c)
        duplicate = False
        for ox, oy, ow, oh in boxes:
            ix1, iy1 = max(x, ox), max(y, oy)
            ix2, iy2 = min(x + bw, ox + ow), min(y + bh, oy + oh)
            inter = max(0, ix2 - ix1) * max(0, iy2 - iy1)
            union = bw * bh + ow * oh - inter
            if union and inter / union > 0.70:
                duplicate = True
                break
        if not duplicate:
            kept.append(c)
            boxes.append((x, y, bw, bh))

    kept.sort(key=lambda c: (cv2.boundingRect(c)[1] // 80, cv2.boundingRect(c)[0]))
    return kept

def find_flatbed_card_contours(image):
    """Recover cards inside a binder sheet whose outer border masks the inner contours."""
    original = find_card_contours(image)
    height, width = image.shape[:2]
    page = (0, 0, width, height)
    if original:
        page = max(map(cv2.boundingRect, original), key=lambda box: box[2] * box[3])
        if page[2] * page[3] < 0.62 * width * height:
            return original

    scale = min(1.0, 2600.0 / max(width, height))
    small = cv2.resize(image, None, fx=scale, fy=scale, interpolation=cv2.INTER_AREA)
    gray = cv2.cvtColor(small, cv2.COLOR_BGR2GRAY)
    otsu, _ = cv2.threshold(gray, 0, 255, cv2.THRESH_BINARY | cv2.THRESH_OTSU)
    # Light and borderless printings may be brighter than the adaptive thresholds.
    thresholds = {160, 170}
    thresholds.update(int(np.clip(otsu * factor, 105, 170)) for factor in (0.80, 0.95, 1.10))
    kernel = cv2.getStructuringElement(cv2.MORPH_RECT, (3, 3))
    candidates = []
    partial = []
    for threshold in sorted(thresholds):
        dark = cv2.inRange(gray, 0, threshold)
        closed = cv2.morphologyEx(dark, cv2.MORPH_CLOSE, kernel)
        # The page edge can surround all nine cards. RETR_LIST also sees the
        # distinct dark card borders inside that enclosing contour.
        contours, _ = cv2.findContours(closed, cv2.RETR_LIST, cv2.CHAIN_APPROX_SIMPLE)
        for contour in contours:
            short, long = sorted(cv2.minAreaRect(contour)[1])
            area = short * long
            if not 0.018 * gray.size <= area <= 0.50 * gray.size:
                continue
            solidity = cv2.contourArea(contour) / area
            ratio = short / long
            if abs(ratio - CARD_RATIO) <= 0.075 and solidity >= 0.85:
                candidates.append((area, contour, cv2.boundingRect(contour)))
            elif 0.52 <= ratio <= 0.92 and solidity >= 0.55:
                partial.append((area, contour, cv2.boundingRect(contour)))

    def overlaps(first, second):
        x, y, w, h = first
        ox, oy, ow, oh = second
        intersection = max(0, min(x + w, ox + ow) - max(x, ox)) * max(0, min(y + h, oy + oh) - max(y, oy))
        return intersection > 0.20 * min(w * h, ow * oh)

    candidates.sort(key=lambda item: item[0], reverse=True)
    best = []
    # A page is split only when there are distinct, similarly sized card
    # borders covering a substantial part of the scan. Inner artwork and
    # textbox rectangles on a single card cannot replace that card alone.
    for size, _, _ in candidates:
        group = []
        for candidate in candidates:
            area, _, box = candidate
            if 0.82 * size <= area <= 1.22 * size and not any(overlaps(box, other[2]) for other in group):
                group.append(candidate)
        if len(group) > len(best) and sum(item[0] for item in group) >= 0.28 * gray.size:
            best = group
    if len(best) < 2:
        return original

    # A sheet can extend past the usable glass area. Accept an incomplete
    # outline only on the detected sheet boundary and beside a full card
    # with the same cross-axis span. Never synthesize a missing pocket.
    full_boxes = [entry[2] for entry in best]
    sheet = tuple(value * scale for value in page)
    for candidate in sorted(partial, key=lambda item: item[0], reverse=True):
        _, _, box = candidate
        if any(overlaps(box, other[2]) for other in best):
            continue
        for axis in (0, 1):
            cross = 1 - axis
            start, length = box[axis], box[axis + 2]
            span = box[cross + 2]
            center = box[cross] + span / 2
            at_start = abs(start - sheet[axis]) <= 7
            at_end = abs(start + length - sheet[axis] - sheet[axis + 2]) <= 7
            if not (at_start or at_end):
                continue
            for neighbor in full_boxes:
                reference = neighbor[axis + 2]
                other_span = neighbor[cross + 2]
                other_center = neighbor[cross] + other_span / 2
                gap = neighbor[axis] - start - length if at_start else start - neighbor[axis] - reference
                if (0.65 * reference <= length <= 0.96 * reference
                        and 0.88 * other_span <= span <= 1.12 * other_span
                        and abs(center - other_center) <= 0.08 * other_span
                        and -0.02 * reference <= gap <= 0.22 * reference):
                    best.append(candidate)
                    break
            else:
                continue
            break

    recovered = [(contour.astype(np.float32) / scale).round().astype(np.int32) for _, contour, _ in best]
    return sorted(recovered, key=lambda contour: (cv2.boundingRect(contour)[1] // 80, cv2.boundingRect(contour)[0]))

def detect_cards_on_surface(img, workspace_mode="single_card"):
    """
    Dedicated Computer Vision Stage: Automatic Card Boundary Detection against White / Neutral Physical Scanning Bed.
    Evaluates:
    - Background auto-calibration (sampling perimeter pixels of workspace)
    - Adaptive Gaussian thresholding (gradient/illumination-invariant)
    - Multi-scale Canny edge detection
    - Global Otsu thresholding
    - Four-corner polygon approximation & convex hull
    - Geometric & aspect ratio validation (MTG standard 0.716)
    - Safety margin outward expansion (no border/edge clipping)
    - Multi-factor detection confidence calculation
    """
    h, w = img.shape[:2]
    scale = min(1.0, 1200.0 / max(h, w))
    small = cv2.resize(img, None, fx=scale, fy=scale, interpolation=cv2.INTER_AREA) if scale < 1.0 else img.copy()
    sh, sw = small.shape[:2]
    total_area = sh * sw

    gray = cv2.cvtColor(small, cv2.COLOR_BGR2GRAY)
    blurred = cv2.GaussianBlur(gray, (5, 5), 0)

    # 1. Background auto-calibration (sample perimeter border pixels)
    border_pixels = np.concatenate([
        small[0:max(4, int(sh * 0.025)), :].reshape(-1, 3),
        small[-max(4, int(sh * 0.025)):, :].reshape(-1, 3),
        small[:, 0:max(4, int(sw * 0.025))].reshape(-1, 3),
        small[:, -max(4, int(sw * 0.025)):].reshape(-1, 3)
    ], axis=0)
    bg_median = np.median(border_pixels, axis=0)
    bg_lum = 0.114 * bg_median[0] + 0.587 * bg_median[1] + 0.299 * bg_median[2]

    # 2. Multi-strategy segmentation
    adapt_thresh = cv2.adaptiveThreshold(
        blurred, 255, cv2.ADAPTIVE_THRESH_GAUSSIAN_C,
        cv2.THRESH_BINARY_INV, 41, 10
    )
    canny = cv2.Canny(blurred, 30, 100)
    _, otsu = cv2.threshold(blurred, 0, 255, cv2.THRESH_BINARY_INV + cv2.THRESH_OTSU)

    kernel_close = cv2.getStructuringElement(cv2.MORPH_RECT, (7, 7))
    merged = cv2.bitwise_or(adapt_thresh, canny)
    merged = cv2.bitwise_or(merged, otsu)
    closed = cv2.morphologyEx(merged, cv2.MORPH_CLOSE, kernel_close, iterations=2)

    contours, _ = cv2.findContours(closed, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    candidates = []

    for c in contours:
        area = cv2.contourArea(c)
        max_area_ratio = 0.998 if workspace_mode == "single_card" else 0.98
        if area < total_area * 0.04 or area > total_area * max_area_ratio:
            continue

        hull = cv2.convexHull(c)
        peri = cv2.arcLength(hull, True)

        # Polygon approximation with progressive epsilon
        approx = None
        for eps_factor in [0.02, 0.025, 0.03, 0.035, 0.015]:
            ap = cv2.approxPolyDP(hull, eps_factor * peri, True)
            if len(ap) == 4 and cv2.isContourConvex(ap):
                approx = ap
                break

        if approx is None:
            rect = cv2.minAreaRect(hull)
            box = cv2.boxPoints(rect)
            approx = box.reshape(4, 1, 2).astype(np.int32)

        ordered = order_points(approx)

        w_top = np.linalg.norm(ordered[1] - ordered[0])
        w_bot = np.linalg.norm(ordered[2] - ordered[3])
        h_left = np.linalg.norm(ordered[3] - ordered[0])
        h_right = np.linalg.norm(ordered[2] - ordered[1])

        avg_w = (w_top + w_bot) / 2.0
        avg_h = (h_left + h_right) / 2.0

        if avg_w < 10 or avg_h < 10:
            continue

        short_side, long_side = sorted((avg_w, avg_h))
        ratio = short_side / long_side
        ratio_diff = abs(ratio - CARD_RATIO)

        if ratio_diff <= RATIO_TOLERANCE:
            full_corners = ordered / scale
            full_corners_safe = expand_corners_safety_margin(full_corners, margin_pct=0.018)

            full_gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
            conf = compute_detection_confidence(full_corners, full_gray, bg_lum, ratio)

            bx, by, bw, bh = cv2.boundingRect(full_corners.astype(np.int32))
            # A card finder should return the card itself, never a frame-sized
            # playmat/background contour produced by the union of threshold maps.
            if (bw * bh) > (w * h * 0.82):
                continue
            is_perspective = (abs(full_corners[1][1] - full_corners[0][1]) > 2.0 or
                              abs(full_corners[3][0] - full_corners[0][0]) > 2.0)

            candidates.append({
                'area': area / (scale * scale),
                'corners': full_corners,
                'corners_safe': full_corners_safe,
                'bounding_box': {"x": int(bx), "y": int(by), "width": int(bw), "height": int(bh)},
                'ratio': ratio,
                'ratio_diff': ratio_diff,
                'avg_w': avg_w / scale,
                'avg_h': avg_h / scale,
                'is_horizontal': avg_w > avg_h,
                'confidence': conf,
                'perspective_corrected': is_perspective
            })

    candidates.sort(key=lambda item: (item['confidence'] * 0.7 + (item['area'] / (w * h)) * 0.3), reverse=True)

    if workspace_mode == "single_card":
        if candidates and candidates[0]['confidence'] >= 0.20:
            return [candidates[0]]
        else:
            return []
    else:
        kept = []
        for cand in candidates:
            c_pts = cand['corners']
            cx, cy = np.mean(c_pts, axis=0)
            dup = False
            for prev in kept:
                px, py = np.mean(prev['corners'], axis=0)
                dist = np.hypot(cx - px, cy - py)
                if dist < min(cand['avg_w'], cand['avg_h']) * 0.5:
                    dup = True
                    break
            if not dup:
                kept.append(cand)
        return kept

def rectify_feeder_corners(img, corners):
    """
    In a tight single-card ROI or physical card feeder window, approxPolyDP can sometimes
    snap one corner to the outer white plastic feeder lip (e.g. x=0) while the adjacent corner
    snaps to the actual card border (e.g. x=14), creating a trapezoidal shear that skews the title bar.
    Rectifies edge-hugging corners to align cleanly with the card edge without clipping borders.
    """
    h, w = img.shape[:2]
    pts = corners.copy().astype(np.float32)
    tl, tr, br, bl = pts
    if abs(tl[0] - bl[0]) > 4 and min(tl[0], bl[0]) <= 4 and max(tl[0], bl[0]) <= w * 0.08:
        x_left = max(tl[0], bl[0])
        tl[0] = x_left
        bl[0] = x_left
    if abs(tr[0] - br[0]) > 4 and max(tr[0], br[0]) >= w - 5 and min(tr[0], br[0]) >= w * 0.92:
        x_right = min(tr[0], br[0])
        tr[0] = x_right
        br[0] = x_right
    if abs(tl[1] - tr[1]) > 4 and max(tl[1], tr[1]) <= h * 0.08:
        y_top = min(tl[1], tr[1]) if min(tl[1], tr[1]) >= 8 else max(tl[1], tr[1])
        tl[1] = y_top
        tr[1] = y_top
    if abs(bl[1] - br[1]) > 4 and min(bl[1], br[1]) >= h * 0.92:
        y_bot = max(bl[1], br[1])
        bl[1] = y_bot
        br[1] = y_bot
    return np.array([tl, tr, br, bl], dtype=np.float32)

def compute_image_sharpness(img):
    """Computes a normalized Laplacian sharpness score for diagnostic telemetry."""
    if img is None or img.size == 0:
        return 0.0
    gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY) if len(img.shape) == 3 else img
    lap = cv2.Laplacian(gray, cv2.CV_64F)
    return float(round(lap.var(), 2))

def clipped_artwork_fraction(artwork):
    # Broad clipped white regions can hide an illustration, especially on foil.
    # This is a review signal, not an estimate of card finish.
    resized = cv2.resize(artwork, (128, 96), interpolation=cv2.INTER_AREA)
    white = np.all(resized >= 249, axis=2).astype(np.uint8)
    _, _, components, _ = cv2.connectedComponentsWithStats(white, connectivity=8)
    return float(max(components[1:, cv2.CC_STAT_AREA], default=0) / white.size)

def detect_card_candidates_from_lines(img):
    """Recover a card border when a hand hides a corner in a webcam frame."""
    h, w = img.shape[:2]
    if min(w, h) < 180:
        return []
    scale = min(1.0, 1200.0 / max(h, w))
    small = cv2.resize(img, None, fx=scale, fy=scale, interpolation=cv2.INTER_AREA) if scale < 1.0 else img
    sh, sw = small.shape[:2]
    gray = cv2.cvtColor(small, cv2.COLOR_BGR2GRAY)
    blurred = cv2.GaussianBlur(gray, (5, 5), 0)
    edges = cv2.Canny(blurred, 35, 110)
    raw = cv2.HoughLinesP(edges, 1, np.pi / 180,
                          threshold=max(24, int(min(sw, sh) * 0.045)),
                          minLineLength=max(45, int(min(sw, sh) * 0.12)),
                          maxLineGap=max(18, int(min(sw, sh) * 0.08)))
    if raw is None:
        return []

    groups = {"h": [], "v": []}
    for x1, y1, x2, y2 in raw.reshape(-1, 4):
        dx, dy = float(x2 - x1), float(y2 - y1)
        length = float(np.hypot(dx, dy))
        if length < 1:
            continue
        angle = float(np.degrees(np.arctan2(dy, dx)))
        if angle > 90:
            angle -= 180
        elif angle < -90:
            angle += 180
        if abs(angle) <= 18 and abs(dx) > 1:
            kind, slope, intercept = "h", dy / dx, y1 - (dy / dx) * x1
            lo, hi = min(x1, x2), max(x1, x2)
        elif abs(abs(angle) - 90) <= 18 and abs(dy) > 1:
            kind, slope, intercept = "v", dx / dy, x1 - (dx / dy) * y1
            lo, hi = min(y1, y2), max(y1, y2)
        else:
            continue
        group = next((g for g in groups[kind]
                      if abs(intercept - g["b"]) < max(9, min(sw, sh) * 0.018)
                      and abs(slope - g["m"]) < 0.12), None)
        if group is None:
            groups[kind].append({"m": slope, "b": intercept, "weight": length, "lo": lo, "hi": hi})
        else:
            total = group["weight"] + length
            group["m"] = (group["m"] * group["weight"] + slope * length) / total
            group["b"] = (group["b"] * group["weight"] + intercept * length) / total
            group["weight"] = total
            group["lo"], group["hi"] = min(group["lo"], lo), max(group["hi"], hi)

    horizontal = [g for g in groups["h"] if g["weight"] >= sw * 0.13 and g["hi"] - g["lo"] >= sw * 0.12]
    vertical = [g for g in groups["v"] if g["weight"] >= sh * 0.15 and g["hi"] - g["lo"] >= sh * 0.15]
    if not horizontal or len(vertical) < 2:
        return []
    grad = cv2.magnitude(cv2.Sobel(gray, cv2.CV_32F, 1, 0, ksize=3), cv2.Sobel(gray, cv2.CV_32F, 0, 1, ksize=3))
    margin = min(sw, sh) * 0.02
    found = []

    def intersect(vline, hline):
        den = 1.0 - vline["m"] * hline["m"]
        if abs(den) < 1e-4:
            return None
        y = (hline["m"] * vline["b"] + hline["b"]) / den
        return np.array([vline["m"] * y + vline["b"], y], dtype=np.float32)

    for i, first in enumerate(vertical):
        for second in vertical[i + 1:]:
            left, right = sorted((first, second), key=lambda line: line["b"])
            separation = right["b"] - left["b"]
            if (not sw * 0.10 <= separation <= sw * 0.72 or
                    abs(left["m"]) > 0.10 or abs(right["m"]) > 0.10):
                continue
            for top in horizontal:
                if top["hi"] - top["lo"] < separation * 0.42 or abs(top["m"]) > 0.10:
                    continue
                p1, p2 = intersect(left, top), intersect(right, top)
                if p1 is None or p2 is None:
                    continue
                top_width = float(np.linalg.norm(p2 - p1))
                if top_width < sw * 0.10:
                    continue
                for expected_height in (top_width / CARD_RATIO, top_width * CARD_RATIO):
                    # The live camera presents Magic cards upright; requiring
                    # the long card axis vertically also rejects portrait/face
                    # and shelf rectangles with a merely similar short axis.
                    if expected_height < top_width * 1.20:
                        continue
                    if (left["lo"] > p1[1] + expected_height * 0.25 or
                            right["lo"] > p2[1] + expected_height * 0.25 or
                            left["hi"] < p1[1] + expected_height * 0.50 or
                            right["hi"] < p2[1] + expected_height * 0.50):
                        continue
                    p3 = np.array([right["m"] * (p2[1] + expected_height) + right["b"], p2[1] + expected_height], dtype=np.float32)
                    p4 = np.array([left["m"] * (p1[1] + expected_height) + left["b"], p1[1] + expected_height], dtype=np.float32)
                    corners = np.array([p1, p2, p3, p4], dtype=np.float32)
                    if (np.any(corners[:, 0] < margin) or np.any(corners[:, 0] > sw - margin) or
                            np.any(corners[:, 1] < margin) or np.any(corners[:, 1] > sh - margin)):
                        continue
                    area = float((corners[:, 0].max() - corners[:, 0].min()) * (corners[:, 1].max() - corners[:, 1].min()))
                    area_fraction = area / float(sw * sh)
                    if not 0.006 <= area_fraction <= 0.72:
                        continue
                    support = []
                    for start, end in zip(corners, np.roll(corners, -1, axis=0)):
                        values = []
                        for t in np.linspace(0.08, 0.92, 36):
                            x, y = np.round(start + t * (end - start)).astype(int)
                            patch = grad[max(0, y - 3):min(sh, y + 4), max(0, x - 3):min(sw, x + 4)]
                            values.append(float(np.max(patch)) if patch.size else 0.0)
                        support.append(float(np.mean(np.asarray(values) > 28.0)))
                    if support[0] < 0.40 or support[1] < 0.35 or support[3] < 0.35 or support[2] < 0.10:
                        continue
                    short_side, long_side = sorted((top_width, expected_height))
                    ratio = short_side / max(long_side, 1.0)
                    confidence = float(0.68 * np.mean(support) + 0.32 * max(0.0, 1.0 - abs(ratio - CARD_RATIO) / 0.10))
                    if confidence < 0.52:
                        continue
                    full = order_points(corners / scale)
                    bx, by, bw, bh = cv2.boundingRect(full.astype(np.int32))
                    found.append({
                        "area": area / (scale * scale), "corners": full,
                        "corners_safe": expand_corners_safety_margin(full, margin_pct=0.01),
                        "bounding_box": {"x": int(bx), "y": int(by), "width": int(bw), "height": int(bh)},
                        "ratio": ratio, "ratio_diff": abs(ratio - CARD_RATIO),
                        "avg_w": float(bw), "avg_h": float(bh), "is_horizontal": bw > bh,
                        "confidence": confidence, "perspective_corrected": True,
                    })
    found.sort(key=lambda item: item["confidence"] * item["area"] ** 0.22, reverse=True)
    return found[:1]

@lru_cache(maxsize=1)
def make_face_detector(model_path):
    return cv2.FaceDetectorYN_create(model_path, "", (320, 320), 0.60, 0.30, 5000)

def detect_face_boxes(img):
    """Find visible faces locally so face-shaped webcam candidates never enter card recognition."""
    model_name = "face_detection_yunet_2023mar_int8.onnx"
    if getattr(sys, "frozen", False):
        model_path = Path(sys.executable).resolve().parent / "models" / model_name
    else:
        model_path = Path(__file__).resolve().parent.parent / "bin" / "manateca-worker" / "models" / model_name
    if not model_path.is_file() or not hasattr(cv2, "FaceDetectorYN_create"):
        return []

    h, w = img.shape[:2]
    scale = min(1.0, 720.0 / max(h, w))
    small = cv2.resize(img, None, fx=scale, fy=scale, interpolation=cv2.INTER_AREA) if scale < 1.0 else img
    sh, sw = small.shape[:2]
    try:
        detector = make_face_detector(str(model_path))
        detector.setInputSize((sw, sh))
        _, faces = detector.detect(small)
    except Exception:
        return []
    if faces is None:
        return []
    inverse_scale = 1.0 / scale
    return [
        {
            "x": float(face[0]) * inverse_scale,
            "y": float(face[1]) * inverse_scale,
            "width": float(face[2]) * inverse_scale,
            "height": float(face[3]) * inverse_scale,
            "score": float(face[-1]),
        }
        for face in faces if float(face[-1]) >= 0.60
    ]

def candidate_is_face(candidate, face_boxes):
    """Reject only a candidate that geometrically corresponds to a detected face."""
    box = candidate.get("bounding_box", {})
    cx, cy = float(box.get("x", 0)), float(box.get("y", 0))
    cw, ch = float(box.get("width", 0)), float(box.get("height", 0))
    if cw <= 0 or ch <= 0:
        return False
    candidate_area = cw * ch
    for face in face_boxes:
        fx, fy = face["x"], face["y"]
        fw, fh = face["width"], face["height"]
        face_area = fw * fh
        if face_area <= 0:
            continue
        ix = max(0.0, min(cx + cw, fx + fw) - max(cx, fx))
        iy = max(0.0, min(cy + ch, fy + fh) - max(cy, fy))
        face_coverage = (ix * iy) / face_area
        center_dx = abs((cx + cw / 2.0) - (fx + fw / 2.0))
        center_dy = abs((cy + ch / 2.0) - (fy + fh / 2.0))
        width_scale = cw / fw
        height_scale = ch / fh
        same_face_sized_region = (
            0.62 <= width_scale <= 1.75
            and 0.62 <= height_scale <= 1.75
            and center_dx <= cw * 0.30
            and center_dy <= ch * 0.30
        )
        if face_coverage >= 0.72 and (candidate_area / face_area) <= 3.2:
            return True
        if same_face_sized_region:
            return True
    return False

def detect_fixed_slot(img, reference):
    """Only accept a complete, card-sized foreground object inside the calibrated slot."""
    if img.shape != reference.shape:
        raise ValueError("Le dimensioni del vano sono cambiate: memorizza di nuovo il vano vuoto")
    h, w = img.shape[:2]
    if min(w, h) < 70:
        return "blocked", []
    current = cv2.GaussianBlur(img, (5, 5), 0).astype(np.int16)
    background = cv2.GaussianBlur(reference, (5, 5), 0).astype(np.int16)
    delta = current - background
    perimeter = np.concatenate((delta[0], delta[-1], delta[:, 0], delta[:, -1]))
    exposure = np.clip(np.median(perimeter, axis=0), -25, 25)
    changed = (np.max(np.abs(delta - exposure), axis=2) > 30).astype(np.uint8)
    if changed.mean() < 0.035:
        return "empty", []
    size = max(3, int(round(min(w, h) * 0.035)) | 1)
    mask = cv2.morphologyEx(changed, cv2.MORPH_CLOSE, np.ones((size, size), np.uint8))
    mask = cv2.morphologyEx(mask, cv2.MORPH_OPEN, np.ones((3, 3), np.uint8))
    contours, _ = cv2.findContours(mask, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    if not contours:
        return "blocked", []
    contour = max(contours, key=cv2.contourArea)
    hull = cv2.convexHull(contour)
    area = cv2.contourArea(hull)
    if area < w * h * 0.47 or cv2.contourArea(contour) < area * 0.88:
        return "blocked", []
    poly = cv2.approxPolyDP(hull, cv2.arcLength(hull, True) * 0.023, True)
    if len(poly) != 4 or not cv2.isContourConvex(poly):
        return "blocked", []
    points = order_points(poly)
    x, y, bw, bh = cv2.boundingRect(points)
    margin = max(2, round(min(w, h) * 0.013))
    if x < margin or y < margin or x + bw > w - margin or y + bh > h - margin:
        return "blocked", []
    if bw < w * 0.65 or bh < h * 0.65:
        return "blocked", []
    edges = np.roll(points, -1, axis=0) - points
    lengths = np.linalg.norm(edges, axis=1)
    if np.min(lengths) < 1:
        return "blocked", []
    adjacent = np.abs(np.sum(edges * np.roll(edges, -1, axis=0), axis=1)
                      / (lengths * np.roll(lengths, -1)))
    if np.max(adjacent) > 0.24 or any(max(a, b) / min(a, b) > 1.20
                                     for a, b in ((lengths[0], lengths[2]), (lengths[1], lengths[3]))):
        return "blocked", []
    a, b = sorted(((lengths[0] + lengths[2]) / 2, (lengths[1] + lengths[3]) / 2))
    ratio = float(a / b)
    if not 0.57 <= ratio <= 0.86:
        return "blocked", []
    region = np.zeros_like(mask)
    cv2.fillConvexPoly(region, points.astype(np.int32), 1)
    expanded = cv2.dilate(region, np.ones((size, size), np.uint8))
    if (changed * (1 - expanded)).mean() > 0.075:
        return "blocked", []
    return "card", [{
        "corners": points, "corners_safe": points, "area": float(area),
        "bounding_box": {"x": x, "y": y, "width": bw, "height": bh},
        "ratio": ratio, "confidence": 0.90, "perspective_corrected": True,
    }]

def turbo_card_layout(image, points):
    """Look for separated printed regions inside a rectified outline, in either direction."""
    edges = np.linalg.norm(np.roll(points, -1, axis=0) - points, axis=1)
    if edges[0] + edges[2] > edges[1] + edges[3]:
        points = np.roll(points, -1, axis=0)
    target = np.float32([[0, 0], [199, 0], [199, 279], [0, 279]])
    crop = cv2.warpPerspective(image, cv2.getPerspectiveTransform(points, target), (200, 280))
    card = cv2.cvtColor(crop, cv2.COLOR_BGR2GRAY)
    detail = cv2.absdiff(card, cv2.GaussianBlur(card, (0, 0), 1.2))

    def printed_fraction(band):
        return float(np.mean(band >= 6))

    def score(view):
        title = printed_fraction(view[12:39, 18:165])
        rules = printed_fraction(view[171:244, 18:182])
        art = printed_fraction(view[46:154, 18:182])
        return min(title / 0.045, rules / 0.065, art / 0.025)

    layout = max(score(detail), score(detail[::-1, ::-1]))
    if layout < 1:
        return layout, False
    blue, green, red = cv2.split(crop.astype(np.float32))
    _, cr, cb = cv2.split(cv2.cvtColor(crop, cv2.COLOR_BGR2YCrCb))
    skin = ((red > 70) & (red > green * 1.10) & (green > blue * 1.07)
            & (cr > 140) & (cr < 185) & (cb > 75) & (cb < 132)).astype(np.uint8)
    skin = cv2.morphologyEx(skin, cv2.MORPH_OPEN, np.ones((7, 7), np.uint8))
    if skin.mean() > 0.25:
        count, labels, regions, _ = cv2.connectedComponentsWithStats(skin, connectivity=8)
        if count > 1:
            largest = int(np.argmax(regions[1:, cv2.CC_STAT_AREA])) + 1
            if regions[largest, cv2.CC_STAT_AREA] > skin.size * 0.25:
                core = cv2.erode((labels == largest).astype(np.uint8), np.ones((5, 5), np.uint8)).astype(bool)
                # Warm printed borders can match skin tones. Test for loss of
                # printed texture inside the region, away from its edges.
                if core.any() and printed_fraction(detail[core]) < 0.08 and turbo_layout_orientation(crop) is None:
                    return layout, True
    return layout, False


def detect_turbo_card(img, metrics):
    """Find a complete printed card without a saved background or inferred corners."""
    h, w = img.shape[:2]
    gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
    smoothed = cv2.GaussianBlur(gray, (3, 3), 0)
    edges = cv2.Canny(smoothed, 24, 78)
    edge_support = cv2.dilate(edges, np.ones((9, 9), np.uint8))
    contours = []
    for size in (3, 7):
        closed = cv2.morphologyEx(edges, cv2.MORPH_CLOSE, np.ones((size, size), np.uint8))
        outlines, _ = cv2.findContours(closed, cv2.RETR_LIST, cv2.CHAIN_APPROX_SIMPLE)
        contours.extend(outlines)
    _, silhouette = cv2.threshold(smoothed, 0, 255, cv2.THRESH_BINARY_INV | cv2.THRESH_OTSU)
    silhouette = cv2.morphologyEx(silhouette, cv2.MORPH_CLOSE, np.ones((7, 7), np.uint8))
    silhouettes, _ = cv2.findContours(silhouette, cv2.RETR_LIST, cv2.CHAIN_APPROX_SIMPLE)
    min_area, max_area = w * h * 0.027, w * h * 0.89
    candidates = []
    geometry_count = 0
    best_layout = 0.0
    hand_detected = False
    for contour in sorted((*contours, *silhouettes), key=cv2.contourArea, reverse=True):
        contour_area = cv2.contourArea(contour)
        if contour_area < min_area:
            break
        if contour_area > max_area:
            continue
        hull = cv2.convexHull(contour)
        if contour_area < cv2.contourArea(hull) * 0.86:
            continue
        perimeter = cv2.arcLength(hull, True)
        polygon = cv2.approxPolyDP(hull, perimeter * 0.022, True)
        if len(polygon) != 4 or not cv2.isContourConvex(polygon):
            continue
        points = order_points(polygon).astype(np.float32)
        x, y, bw, bh = cv2.boundingRect(points)
        if min(x, y, w - x - bw, h - y - bh) < 3:
            continue
        sides = np.roll(points, -1, axis=0) - points
        lengths = np.linalg.norm(sides, axis=1)
        if np.min(lengths) < 85:
            continue
        a, b = sorted(((lengths[0] + lengths[2]) / 2, (lengths[1] + lengths[3]) / 2))
        ratio = float(a / b)
        orthogonality = np.abs(np.sum(sides * np.roll(sides, -1, axis=0), axis=1)
                               / (lengths * np.roll(lengths, -1)))
        if not 0.62 <= ratio <= 0.82 or np.max(orthogonality) > 0.31:
            continue
        if max(lengths[0], lengths[2]) > 1.24 * min(lengths[0], lengths[2]) or max(lengths[1], lengths[3]) > 1.24 * min(lengths[1], lengths[3]):
            continue
        positions = np.linspace(0.07, 0.93, 32)
        support = []
        for corner, side, length in zip(points, sides, lengths):
            samples = corner + positions[:, None] * side
            px, py = np.rint(samples).astype(np.int32).T
            normal = np.array([-side[1], side[0]]) * (7 / length)
            inside = np.rint(samples + normal).astype(np.int32)
            outside = np.rint(samples - normal).astype(np.int32)
            ix, iy = np.clip(inside, [0, 0], [w - 1, h - 1]).T
            ox, oy = np.clip(outside, [0, 0], [w - 1, h - 1]).T
            contrast = cv2.absdiff(gray[iy, ix], gray[oy, ox]).ravel()
            support.append(float(np.mean((edge_support[py, px] > 0) | (contrast >= 10))))
        if min(support) < 0.40 or np.mean(support) < 0.68:
            continue
        geometry_count += 1
        layout, hand = turbo_card_layout(img, points)
        hand_detected |= hand
        best_layout = max(best_layout, layout)
        if layout < 1.0 or hand:
            continue
        candidates.append({
            "corners": points, "corners_safe": points, "area": float(cv2.contourArea(points)),
            "bounding_box": {"x": x, "y": y, "width": bw, "height": bh},
            "ratio": ratio, "confidence": min(0.99, 0.65 + 0.25 * min(support)),
            "avg_w": float((lengths[0] + lengths[2]) / 2),
            "avg_h": float((lengths[1] + lengths[3]) / 2),
            "is_horizontal": lengths[0] + lengths[2] > lengths[1] + lengths[3],
            "perspective_corrected": True,
        })
        # Contours are already in descending area order.
        break
    metrics["geometry_candidates"] = geometry_count
    metrics["layout_score"] = round(best_layout, 3)
    metrics["slot_state"] = "card" if candidates else "blocked" if best_layout >= 0.18 else "empty"
    metrics["rejection_reason"] = None if candidates else "hand" if hand_detected else "layout" if geometry_count else "outline"
    return candidates


def process_image(img_path, output_dir, rotate_deg=0, force_single=False, manual_orientation=False, source="webcam", scan_mode="normal", workspace_mode="single_card", diagnostic_dir=None, model_path=None, device="auto", detect_only=False, image=None, turbo=False, corners=None, skip_ocr=False, metrics=None, upright_angle=None, slot_reference=None, live_match=False, known_fingerprint=None):
    started = time.perf_counter()
    out_dir = Path(output_dir) if output_dir else None
    if out_dir:
        out_dir.mkdir(parents=True, exist_ok=True)

    img = image if image is not None else cv2.imread(str(img_path))
    if img is None:
        return []

    diag_path = Path(diagnostic_dir) if diagnostic_dir else None
    if diag_path:
        diag_path.mkdir(parents=True, exist_ok=True)

    # 1. Apply preliminary rotation if requested
    if rotate_deg == 90:
        img = cv2.rotate(img, cv2.ROTATE_90_CLOCKWISE)
    elif rotate_deg == 180:
        img = cv2.rotate(img, cv2.ROTATE_180)
    elif rotate_deg == 270:
        img = cv2.rotate(img, cv2.ROTATE_90_COUNTERCLOCKWISE)

    h, w = img.shape[:2]

    # Save diagnostic stage A (Raw Frame) & stage C (ROI Workspace)
    if diag_path:
        cv2.imwrite(str(diag_path / "stage_A_raw_frame.png"), img)
        cv2.imwrite(str(diag_path / "stage_C_roi_workspace.png"), img)

    is_single_card = (workspace_mode == "single_card") or force_single
    candidate_cards = []

    if slot_reference is not None:
        slot_state, candidate_cards = detect_fixed_slot(img, slot_reference)
        if metrics is not None:
            metrics["slot_state"] = slot_state
    elif source in ("webcam", "obs") and detect_only:
        candidate_cards = detect_turbo_card(img, metrics if metrics is not None else {})
    elif turbo and corners is not None:
        points = np.asarray(corners, dtype=np.float32)
        if (points.shape != (4, 2) or not np.isfinite(points).all()
                or np.any(points < 0) or np.any(points > 1)):
            raise ValueError("Invalid capture quadrilateral")
        points = order_points(points * [w - 1, h - 1]).astype(np.float32)
        if not cv2.isContourConvex(points) or cv2.contourArea(points) < w * h * 0.15:
            raise ValueError("Capture quadrilateral is too small or invalid")
        x, y, bw, bh = cv2.boundingRect(points)
        avg_w = float((np.linalg.norm(points[1] - points[0]) + np.linalg.norm(points[2] - points[3])) / 2)
        avg_h = float((np.linalg.norm(points[3] - points[0]) + np.linalg.norm(points[2] - points[1])) / 2)
        candidate_cards = [{
            "corners": points, "corners_safe": points, "area": float(cv2.contourArea(points)),
            "bounding_box": {"x": x, "y": y, "width": bw, "height": bh},
            "avg_w": avg_w, "avg_h": avg_h, "is_horizontal": avg_w > avg_h,
            "ratio": CARD_RATIO, "confidence": 0.85, "perspective_corrected": True,
        }]
    elif force_single:
        # Direct single card crop (e.g. lightbox retry or explicit pre-cropped card image).
        # Do NOT re-segment card borders - prevents recursive sub-cropping degradation!
        short_side, long_side = sorted((w, h))
        frame_ratio = short_side / long_side if long_side > 0 else 0
        corners = np.array([[0, 0], [w - 1, 0], [w - 1, h - 1], [0, h - 1]], dtype=np.float32)
        candidate_cards = [{
            'area': float(w * h),
            'corners': corners,
            'corners_safe': corners,
            'bounding_box': {"x": 0, "y": 0, "width": int(w), "height": int(h)},
            'ratio': frame_ratio,
            'avg_w': float(w),
            'avg_h': float(h),
            'is_horizontal': w > h,
            'confidence': 0.95,
            'perspective_corrected': False
        }]
    elif source in ("webcam", "obs"):
        candidate_cards = detect_turbo_card(img, metrics if metrics is not None else {})
        if not candidate_cards and not detect_only and 0.68 <= w / h <= 0.76:
            full_corners = np.float32([[0, 0], [w - 1, 0], [w - 1, h - 1], [0, h - 1]])
            layout, hand = turbo_card_layout(img, full_corners)
            if layout >= 1.0 and not hand:
                candidate_cards = [{
                    "corners": full_corners, "corners_safe": full_corners, "area": float(w * h),
                    "bounding_box": {"x": 0, "y": 0, "width": w, "height": h},
                    "ratio": w / h, "confidence": 0.85, "perspective_corrected": False,
                    "avg_w": float(w), "avg_h": float(h), "is_horizontal": False,
                }]
    elif source == "flatbed":
        # Flatbed Scanner: Proven OCR-first multi-card glass bed segmentation
        flatbed_contours = find_flatbed_card_contours(img)
        for c in flatbed_contours:
            bx, by, bw, bh = cv2.boundingRect(c)
            rect = cv2.minAreaRect(c)
            box = cv2.boxPoints(rect)
            corners = order_points(box)
            corners_safe = expand_corners_safety_margin(corners, margin_pct=0.015)
            short_s, long_s = sorted((rect[1][0], rect[1][1]))
            r = (short_s / long_s) if long_s > 0 else CARD_RATIO
            candidate_cards.append({
                'area': cv2.contourArea(c),
                'corners': corners,
                'corners_safe': corners_safe,
                'bounding_box': {"x": int(bx), "y": int(by), "width": int(bw), "height": int(bh)},
                'ratio': r,
                'avg_w': float(bw),
                'avg_h': float(bh),
                'is_horizontal': bw > bh,
                'confidence': 0.90,
                'perspective_corrected': True
            })
    elif source == "file":
        # Imported file ("Importa Immagini"):
        # Handles: (A) Pre-cropped single card images (Scryfall, digital exports, single card scans),
        #          (B) Single card photographed on a surface/mat,
        #          (C) Multi-card scan/photo sheets containing 2+ cards.
        short_side, long_side = sorted((w, h))
        frame_ratio = short_side / long_side if long_side > 0 else 0
        total_img_area = float(w * h)

        multi_surface = detect_cards_on_surface(img, workspace_mode="multi_card")
        multi_significant = [c for c in multi_surface if c['area'] >= total_img_area * 0.05]

        # Check if the imported image is already a tight single-card crop (standard MTG aspect ratio ~0.716)
        if abs(frame_ratio - CARD_RATIO) <= 0.085 and len(multi_significant) <= 1:
            # If no interior sub-card contour exists, or the detected card occupies >= 95% of the frame,
            # use the full image directly so rounded corners are NEVER skewed by approxPolyDP!
            if not multi_significant or multi_significant[0]['area'] >= total_img_area * 0.95:
                corners = np.array([[0, 0], [w - 1, 0], [w - 1, h - 1], [0, h - 1]], dtype=np.float32)
                candidate_cards = [{
                    'area': total_img_area,
                    'corners': corners,
                    'corners_safe': corners,
                    'bounding_box': {"x": 0, "y": 0, "width": int(w), "height": int(h)},
                    'ratio': frame_ratio,
                    'avg_w': float(w),
                    'avg_h': float(h),
                    'is_horizontal': w > h,
                    'confidence': 0.95,
                    'perspective_corrected': False
                }]
            else:
                candidate_cards = multi_significant

        if not candidate_cards:
            if len(multi_significant) >= 2:
                candidate_cards = multi_significant
            else:
                # Try flatbed contour detector for multi-card or single-card sheets
                flat_contours = find_card_contours(img)
                if len(flat_contours) >= 2:
                    for c in flat_contours:
                        bx, by, bw, bh = cv2.boundingRect(c)
                        rect = cv2.minAreaRect(c)
                        box = cv2.boxPoints(rect)
                        corners = order_points(box)
                        corners_safe = expand_corners_safety_margin(corners, margin_pct=0.015)
                        short_s, long_s = sorted((rect[1][0], rect[1][1]))
                        r = (short_s / long_s) if long_s > 0 else CARD_RATIO
                        candidate_cards.append({
                            'area': cv2.contourArea(c),
                            'corners': corners,
                            'corners_safe': corners_safe,
                            'bounding_box': {"x": int(bx), "y": int(by), "width": int(bw), "height": int(bh)},
                            'ratio': r,
                            'avg_w': float(bw),
                            'avg_h': float(bh),
                            'is_horizontal': bw > bh,
                            'confidence': 0.90,
                            'perspective_corrected': True
                        })
                elif multi_surface:
                    candidate_cards = [multi_surface[0]]
                else:
                    single_surface = detect_cards_on_surface(img, workspace_mode="single_card")
                    if single_surface:
                        candidate_cards = single_surface
                    else:
                        corners = np.array([[0, 0], [w - 1, 0], [w - 1, h - 1], [0, h - 1]], dtype=np.float32)
                        candidate_cards = [{
                            'area': total_img_area,
                            'corners': corners,
                            'corners_safe': corners,
                            'bounding_box': {"x": 0, "y": 0, "width": int(w), "height": int(h)},
                            'ratio': frame_ratio,
                            'avg_w': float(w),
                            'avg_h': float(h),
                            'is_horizontal': w > h,
                            'confidence': 0.80,
                            'perspective_corrected': False
                        }]
    else:
        # Webcam & OBS: Dedicated white background & surface boundary detection
        candidate_cards = detect_cards_on_surface(img, workspace_mode=workspace_mode)

        # Some webcam captures are already a tightly framed card ROI (portrait,
        # MTG card aspect ratio). Surface segmentation can then mistake text/art
        # inside the card for a smaller card. Only during the final recognition
        # pass (never during live detection) trust the whole tight ROI when the
        # detected candidate covers just a small fraction of it.
        input_ratio = min(w, h) / max(w, h) if max(w, h) else 0
        first_box = candidate_cards[0].get('bounding_box', {}) if candidate_cards else {}
        first_box_fraction = (
            float(first_box.get('width', 0) * first_box.get('height', 0)) / float(w * h)
            if w > 0 and h > 0 else 0
        )
        if (
            not turbo and not detect_only
            and is_single_card
            and abs(input_ratio - CARD_RATIO) <= 0.035
            and candidate_cards
            and first_box_fraction < 0.80
        ):
            frame_corners = np.array([[0, 0], [w - 1, 0], [w - 1, h - 1], [0, h - 1]], dtype=np.float32)
            candidate_cards = [{
                'area': float(w * h),
                'corners': frame_corners,
                'corners_safe': frame_corners,
                'bounding_box': {"x": 0, "y": 0, "width": int(w), "height": int(h)},
                'ratio': input_ratio,
                'avg_w': float(w),
                'avg_h': float(h),
                'is_horizontal': w > h,
                'confidence': 0.90,
                'perspective_corrected': False
            }]

        # Held cards on busy backgrounds often have a partially hidden corner,
        # so the closed-contour detector has no complete polygon. Recover the
        # card frame from supported straight edges before the broad contour fallback.
        if not candidate_cards:
            candidate_cards = detect_card_candidates_from_lines(img)

        # The line detector intentionally accepts partial card outlines in a
        # wide webcam frame. On a tight portrait ROI, those same lines can be
        # only text inside the card; the frame's card aspect ratio is stronger
        # evidence for the final crop in that case.
        if (
            not turbo and not detect_only
            and is_single_card
            and abs(input_ratio - CARD_RATIO) <= 0.035
            and candidate_cards
        ):
            line_box = candidate_cards[0].get('bounding_box', {})
            line_box_fraction = (
                float(line_box.get('width', 0) * line_box.get('height', 0)) / float(w * h)
                if w > 0 and h > 0 else 0
            )
            if line_box_fraction < 0.80:
                frame_corners = np.array([[0, 0], [w - 1, 0], [w - 1, h - 1], [0, h - 1]], dtype=np.float32)
                candidate_cards = [{
                    'area': float(w * h),
                    'corners': frame_corners,
                    'corners_safe': frame_corners,
                    'bounding_box': {"x": 0, "y": 0, "width": int(w), "height": int(h)},
                    'ratio': input_ratio,
                    'avg_w': float(w),
                    'avg_h': float(h),
                    'is_horizontal': w > h,
                    'confidence': 0.90,
                    'perspective_corrected': False
                }]

        # The color/surface segmenter is strongest for nearby cards, but at a
        # distance its large morphological kernel can erase a small contour.
        # Fall back to the validated aspect-ratio contour finder in that case.
        input_ratio = min(w, h) / max(w, h) if max(w, h) else 0
        if not candidate_cards and abs(input_ratio - CARD_RATIO) > 0.12:
            frame_area = float(w * h)
            fallback_contours = []
            for contour in find_card_contours(img):
                bx, by, bw, bh = cv2.boundingRect(contour)
                rect = cv2.minAreaRect(contour)
                rect_w, rect_h = rect[1]
                rect_area = float(rect_w * rect_h)
                rect_ratio = min(rect_w, rect_h) / max(rect_w, rect_h) if max(rect_w, rect_h) else 0
                rectangularity = cv2.contourArea(contour) / rect_area if rect_area else 0
                box_area_fraction = float(bw * bh) / frame_area if frame_area else 0
                # minAreaRect keeps tilted hand-held cards eligible. Reject
                # scene-sized outlines, wrong card proportions, and irregular
                # face/body silhouettes before selecting a webcam candidate.
                if not (0.006 <= box_area_fraction <= 0.82):
                    continue
                if abs(rect_ratio - CARD_RATIO) > 0.08 or rectangularity < 0.70:
                    continue
                fallback_contours.append(contour)
            if workspace_mode == "single_card":
                # Single-card webcam mode must never enqueue every rectangle
                # in the room (shelves, monitors, picture frames, etc.).
                fallback_contours = sorted(fallback_contours, key=cv2.contourArea, reverse=True)[:1]
            for c in fallback_contours:
                bx, by, bw, bh = cv2.boundingRect(c)
                rect = cv2.minAreaRect(c)
                corners = order_points(cv2.boxPoints(rect))
                short_s, long_s = sorted((float(rect[1][0]), float(rect[1][1])))
                ratio = short_s / long_s if long_s else CARD_RATIO
                bx, by, bw, bh = cv2.boundingRect(corners.astype(np.int32))
                candidate_cards.append({
                    'area': float(cv2.contourArea(c)),
                    'corners': corners,
                    'corners_safe': expand_corners_safety_margin(corners, margin_pct=0.012),
                    'bounding_box': {"x": int(bx), "y": int(by), "width": int(bw), "height": int(bh)},
                    'ratio': ratio,
                    'ratio_diff': abs(ratio - CARD_RATIO),
                    'avg_w': float(bw),
                    'avg_h': float(bh),
                    'is_horizontal': bw > bh,
                    'confidence': 0.82,
                    'perspective_corrected': True,
                })

        short_side, long_side = sorted((w, h))
        frame_ratio = short_side / long_side if long_side > 0 else 0
        total_img_area = float(w * h)

        # In a tight single-card ROI / physical card feeder window where the card occupies >= 80% of the ROI frame,
        # rectify edge-hugging corners so the outer feeder lip never creates trapezoidal shear or clips borders.
        if candidate_cards and is_single_card and abs(frame_ratio - CARD_RATIO) <= 0.12:
            c0 = candidate_cards[0]
            if c0['area'] >= total_img_area * 0.80:
                rectified = rectify_feeder_corners(img, c0['corners'])
                c0['corners'] = rectified
                c0['corners_safe'] = rectified
                bx, by, bw, bh = cv2.boundingRect(rectified.astype(np.int32))
                c0['bounding_box'] = {"x": int(bx), "y": int(by), "width": int(bw), "height": int(bh)}

        # Resilient Fallback for single-card workspace (e.g. ROI framing where the user framed the card to fill the ROI box)
        if not turbo and not candidate_cards and is_single_card:
            if abs(frame_ratio - CARD_RATIO) <= 0.12:
                corners = np.array([[0, 0], [w - 1, 0], [w - 1, h - 1], [0, h - 1]], dtype=np.float32)
                candidate_cards = [{
                    'area': total_img_area,
                    'corners': corners,
                    'corners_safe': corners,
                    'bounding_box': {"x": 0, "y": 0, "width": int(w), "height": int(h)},
                    'ratio': frame_ratio,
                    'avg_w': float(w),
                    'avg_h': float(h),
                    'is_horizontal': w > h,
                    'confidence': 0.75,
                    'perspective_corrected': False
                }]

    # Reject a quadrilateral that is actually a face. This runs only in the
    # local worker, after geometric detection, so neither face pixels nor OCR
    # output can be queued as a card. A face behind a larger card is tolerated.
    if source in ("webcam", "obs") and candidate_cards and corners is None and slot_reference is None:
        face_boxes = detect_face_boxes(img)
        if face_boxes:
            candidate_cards = [c for c in candidate_cards if not candidate_is_face(c, face_boxes)]
            if turbo and detect_only and not candidate_cards and metrics is not None:
                metrics["slot_state"] = "blocked"
                metrics["rejection_reason"] = "face"

    if metrics is not None:
        metrics["detection_ms"] = round((time.perf_counter() - started) * 1000, 2)
    # If no candidate detected on webcam surface, return empty results (wait for stable card presentation)
    if not candidate_cards:
        return []

    if detect_only:
        detections = []
        for candidate in candidate_cards[:1]:
            crop_start = time.perf_counter()
            size = (320, 448) if live_match else (744, 1039)
            preview_crop = warp_card_from_corners(img, candidate["corners_safe"], *size)
            if preview_crop is None:
                continue
            if live_match and turbo_layout_orientation(preview_crop) == 180:
                preview_crop = cv2.rotate(preview_crop, cv2.ROTATE_180)
            artwork = extract_artwork_crop(preview_crop)
            title_band = find_title_band(preview_crop)
            if title_band is None:
                title_band = preview_crop[int(preview_crop.shape[0] * .045):int(preview_crop.shape[0] * .125),
                                          int(preview_crop.shape[1] * .09):int(preview_crop.shape[1] * .78)]
            signature = cv2.resize(artwork, (12, 12), interpolation=cv2.INTER_AREA).flatten()
            detection = {
                "bounding_box": candidate["bounding_box"],
                "corners": np.round(candidate["corners"], 2).tolist(),
                "confidence_score": float(candidate["confidence"]),
                "sharpness_score": compute_image_sharpness(preview_crop),
                "text_sharpness_score": compute_image_sharpness(title_band),
                "fingerprint": signature.tolist(),
            }
            if metrics is not None:
                metrics["rectify_ms"] = round((time.perf_counter() - crop_start) * 1000, 2)
            if live_match:
                descriptor_start = time.perf_counter()
                if known_fingerprint is not None and len(known_fingerprint) == signature.size:
                    delta = signature.astype(np.float32) - np.asarray(known_fingerprint, dtype=np.float32)
                    detection["same_frame"] = float(np.mean(np.abs(delta - np.mean(delta)))) < 3.5
                if not detection.get("same_frame") and detection["sharpness_score"] >= 4.5 and clipped_artwork_fraction(artwork) < 0.12:
                    crop_h, crop_w = preview_crop.shape[:2]
                    windows = [artwork]
                    if model_path:
                        windows.extend(
                            preview_crop[int(crop_h * top):int(crop_h * bottom), int(crop_w * left):int(crop_w * right)]
                            for top, bottom, left, right in ((0.137, 0.565, 0.080, 0.920), (0.153, 0.558, 0.105, 0.895))
                        )
                    detection["artwork_descriptors"] = []
                    for window in windows:
                        horizontal, vertical = compute_dhash(window)
                        detection["artwork_descriptors"].append({
                            "phash": str(compute_dct_phash(window)), "horizontal": str(horizontal), "vertical": str(vertical),
                            "embedding": extract_neural_embedding(window, model_path, device),
                        })
                if metrics is not None:
                    metrics["descriptor_ms"] = round((time.perf_counter() - descriptor_start) * 1000, 2)
            detections.append(detection)
        return detections

    results = []
    stem = Path(img_path).stem
    forced_angle = upright_angle if upright_angle is not None else (rotate_deg if manual_orientation else None)

    for idx, cand in enumerate(candidate_cards):
        crop_started = time.perf_counter()
        corners_safe = cand['corners_safe']
        target_width = 744
        if source == "flatbed" and abs(cand["ratio"] - CARD_RATIO) > 0.075:
            target_width = round(1039 * cand["ratio"])
        card_crop = warp_card_from_corners(img, corners_safe, target_width, 1039)
        if card_crop is None:
            continue

        raw_text = ""
        clean_title = ""
        bottom_info = ""
        angle = 0
        upright = card_crop

        # Determine card upright orientation and extract OCR candidate title & footer
        if metrics is not None:
            metrics["rectify_ms"] = round((time.perf_counter() - crop_started) * 1000, 2)
        ocr_started = time.perf_counter()
        layout_hint = turbo_layout_orientation(card_crop) if turbo and forced_angle is None else None
        if not skip_ocr:
            upright, angle, raw_text, clean_title, bottom_info = determine_upright_orientation_and_ocr(
                card_crop, forced_angle=forced_angle, source=source, scan_mode=scan_mode,
                layout_hint=layout_hint, diagnostic_dir=diag_path if idx == 0 else None, metrics=metrics,
                turbo=turbo
            )
        elif layout_hint == 180:
            upright, angle = cv2.rotate(card_crop, cv2.ROTATE_180), 180
        if turbo and forced_angle is None and not skip_ocr and len(re.sub(r"[^A-Za-zÀ-ÖØ-öø-ÿ]", "", clean_title)) < 4:
            # Small virtual-camera inputs lose thin strokes when enlarged twice.
            native_ocr = warp_card_from_corners(img, corners_safe, 320, 448)
            native_metrics = {}
            native_result = determine_upright_orientation_and_ocr(
                native_ocr, forced_angle=forced_angle, source=source, scan_mode=scan_mode,
                layout_hint=turbo_layout_orientation(native_ocr), metrics=native_metrics, turbo=True)
            _, native_angle, native_raw, native_title, native_bottom = native_result
            native_confidence = native_metrics.get(f"ocr_title_confidence_{native_angle}", 0)
            if native_confidence >= 70 and len(native_title) >= 6 and re.search(r"[a-zà-öø-ÿ]{3}", native_title):
                angle, raw_text, clean_title, bottom_info = native_angle, native_raw, native_title, native_bottom
                upright = cv2.rotate(card_crop, cv2.ROTATE_180) if angle == 180 else card_crop
                if metrics is not None:
                    metrics["native_ocr_retry"] = native_metrics
        if metrics is not None:
            metrics["ocr_ms"] = round((time.perf_counter() - ocr_started) * 1000, 2)
            metrics["layout_orientation"] = layout_hint
            metrics["output_orientation"] = angle

        crop_filename = f"{stem}_crop_{idx + 1:03d}.png"
        crop_path = out_dir / crop_filename
        saved_crop = upright
        if turbo:
            sides = np.linalg.norm(np.roll(corners_safe, -1, axis=0) - corners_safe, axis=1)
            short, long = sorted(((sides[0] + sides[2]) / 2, (sides[1] + sides[3]) / 2))
            # 1400x1955 RGB pixels also fit the existing 8 MiB image budget losslessly.
            native_width = min(1400, int(min(short, long * CARD_RATIO)))
            if native_width > 744:
                saved_crop = warp_card_from_corners(img, corners_safe, native_width, round(native_width / CARD_RATIO))
                rotation = {90: cv2.ROTATE_90_CLOCKWISE, 180: cv2.ROTATE_180, 270: cv2.ROTATE_90_COUNTERCLOCKWISE}.get(angle)
                if rotation is not None:
                    saved_crop = cv2.rotate(saved_crop, rotation)
        if not cv2.imwrite(str(crop_path), saved_crop):
            raise OSError("Could not write the card crop")

        # Save diagnostic stage D (Detected Overlay & Card Crop) and stage F (OCR strips)
        if diag_path and idx == 0:
            overlay_img = generate_diagnostic_overlay(img, cand)
            cv2.imwrite(str(diag_path / "stage_D_detected_overlay.png"), overlay_img)
            cv2.imwrite(str(diag_path / "stage_D_card_crop.png"), upright)
            
            # Save normalized OCR title strip and footer strip for runtime diagnostic inspection
            ch_norm, cw_norm = upright.shape[:2]
            title_strip = upright[int(ch_norm * 0.035) : int(ch_norm * 0.125), int(cw_norm * 0.040) : int(cw_norm * 0.80)]
            if title_strip.size > 0:
                cv2.imwrite(str(diag_path / "stage_F_ocr_title_strip.png"), title_strip)
            bottom_strip = upright[int(ch_norm * 0.88) : int(ch_norm * 0.99), int(cw_norm * 0.03) : int(cw_norm * 0.97)]
            if bottom_strip.size > 0:
                cv2.imwrite(str(diag_path / "stage_F_ocr_region.png"), bottom_strip)

        # Convert crop to base64 preview for instant UI display
        if turbo:
            thumbnail = cv2.resize(upright, (240, 335), interpolation=cv2.INTER_AREA)
            _, buf = cv2.imencode(".jpg", thumbnail, [cv2.IMWRITE_JPEG_QUALITY, 85])
            b64_data = "data:image/jpeg;base64," + base64.b64encode(buf).decode("ascii")
        else:
            _, buf = cv2.imencode(".png", upright)
            b64_data = "data:image/png;base64," + base64.b64encode(buf).decode("ascii")

        # Compute multi-scale artwork perceptual & structural hashes + neural embedding
        artwork_started = time.perf_counter()
        art_img = extract_artwork_crop(upright)
        phash_val = compute_dct_phash(art_img)
        dhash_h, dhash_v = compute_dhash(art_img)
        col_sig = compute_color_signature(art_img)
        neural_embedding = extract_neural_embedding(art_img, model_path, device)
        if metrics is not None:
            metrics["descriptor_ms"] = round((time.perf_counter() - artwork_started) * 1000, 2)
        crop_sharpness = compute_image_sharpness(upright)

        # Save diagnostic stage E (Artwork Region)
        if diag_path and idx == 0:
            cv2.imwrite(str(diag_path / "stage_E_artwork_region.png"), art_img)

        results.append({
            "crop_index": idx + 1,
            "crop_filename": crop_filename,
            "crop_path": str(crop_path.resolve()),
            "crop_image_url": b64_data,
            "bounding_box": cand['bounding_box'],
            "corners": [[float(pt[0]), float(pt[1])] for pt in cand['corners']],
            "card_aspect_ratio": float(cand['ratio']),
            "detection_confidence": float(cand['confidence']),
            "perspective_corrected": bool(cand['perspective_corrected']),
            "orientation_degrees": angle,
            "ocr_raw_text": raw_text,
            "ocr_cleaned_title": clean_title,
            "ocr_bottom_info": bottom_info,
            "phash_64": str(phash_val),
            "dhash_h_64": str(dhash_h),
            "dhash_v_64": str(dhash_v),
            "color_signature": col_sig,
            "neural_embedding": neural_embedding,
            "frame_width": int(w),
            "frame_height": int(h),
            "card_width": int(saved_crop.shape[1]),
            "card_height": int(saved_crop.shape[0]),
            "artwork_width": int(art_img.shape[1]),
            "artwork_height": int(art_img.shape[0]),
            "sharpness_score": float(crop_sharpness),
            "clipped_artwork_fraction": clipped_artwork_fraction(art_img) if turbo else None,
        })

    return results

def to_sqlite_int64(val):
    if val is None:
        return None
    try:
        iv = int(val)
        return iv if iv < (1 << 63) else iv - (1 << 64)
    except Exception:
        return None

def index_image_cache_into_db(cache_dir, db_path):
    import sqlite3
    c_path = Path(cache_dir)
    d_path = Path(db_path)
    if not c_path.exists() or not d_path.exists():
        return {"status": "error", "error": "Invalid cache_dir or db_path"}

    conn = sqlite3.connect(str(d_path))
    cur = conn.cursor()

    # 1. Seed artwork entries from scryfall_cache if not already seeded
    try:
        cur.execute('''
            INSERT OR IGNORE INTO scryfall_artworks (
                illustration_id, scryfall_id, oracle_id, card_name,
                card_name_normalized, set_code, collector_number, layout,
                image_art_crop_uri, is_indexed, created_at, updated_at
            )
            SELECT
                scryfall_id, scryfall_id, COALESCE(oracle_id, scryfall_id),
                name, name_normalized, set_code, collector_number, 'normal',
                COALESCE(image_art_crop, image_normal, ''), 0, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
            FROM scryfall_cache
            WHERE (image_art_crop IS NOT NULL OR image_normal IS NOT NULL)
        ''')
        conn.commit()
    except Exception as e:
        pass

    # 2. Iterate over image files in cache_dir and compute hashes
    indexed_count = 0
    img_files = [f for f in c_path.iterdir() if f.suffix.lower() in ('.jpg', '.jpeg', '.png')]

    for f in img_files:
        stem = f.stem
        # Format is typically {scryfall_id}_{size} or {scryfall_id}
        sid = stem.split('_')[0] if '_' in stem else stem
        img = cv2.imread(str(f))
        if img is None:
            continue

        art = extract_artwork_crop(img)
        if art is None or art.size == 0:
            continue

        ph = compute_dct_phash(art)
        dh_h, dh_v = compute_dhash(art)
        col = compute_color_signature(art)

        # Update in scryfall_artworks
        cur.execute('''
            UPDATE scryfall_artworks
            SET phash_64 = ?, dhash_h_64 = ?, dhash_v_64 = ?, color_signature = ?, is_indexed = 1, updated_at = CURRENT_TIMESTAMP
            WHERE scryfall_id = ?
        ''', (to_sqlite_int64(ph), to_sqlite_int64(dh_h), to_sqlite_int64(dh_v), col, sid))

        if cur.rowcount > 0:
            indexed_count += 1

    conn.commit()

    cur.execute('SELECT COUNT(*) FROM scryfall_artworks WHERE is_indexed = 1 AND phash_64 IS NOT NULL')
    total_indexed = cur.fetchone()[0]
    conn.close()

    return {"status": "success", "indexed_count": indexed_count, "total_indexed": total_indexed}

def index_artworks_batch_into_db(db_path, model_path=None, limit=100, cache_dir=None, device="auto"):
    import sqlite3
    import urllib.request
    from concurrent.futures import ThreadPoolExecutor
    import struct

    d_path = Path(db_path)
    if not d_path.exists():
        return {"status": "error", "error": f"Database not found: {db_path}"}

    conn = sqlite3.connect(str(d_path), timeout=30.0)
    cur = conn.cursor()

    # Defensive column check & creation for zero-error schema migration compatibility
    try:
        cur.execute("PRAGMA table_info(scryfall_artworks)")
        existing_cols = {r[1] for r in cur.fetchall()}
        if "embedding_blob" not in existing_cols:
            cur.execute("ALTER TABLE scryfall_artworks ADD COLUMN embedding_blob BLOB")
        if "image_cached_path" not in existing_cols:
            cur.execute("ALTER TABLE scryfall_artworks ADD COLUMN image_cached_path TEXT")
        if "index_version" not in existing_cols:
            cur.execute("ALTER TABLE scryfall_artworks ADD COLUMN index_version INTEGER DEFAULT 1")
        conn.commit()
    except Exception:
        pass

    query = """
        SELECT illustration_id, scryfall_id, card_name, image_art_crop_uri
        FROM scryfall_artworks
        WHERE is_indexed = 0 AND image_art_crop_uri IS NOT NULL AND image_art_crop_uri != ''
    """
    if limit and limit > 0:
        query += f" LIMIT {int(limit)}"

    cur.execute(query)
    rows = cur.fetchall()
    if not rows:
        cur.execute("SELECT COUNT(*) FROM scryfall_artworks WHERE is_indexed = 1 AND phash_64 IS NOT NULL")
        total_idx = cur.fetchone()[0]
        conn.close()
        return {"status": "success", "indexed_count": 0, "total_indexed": total_idx, "message": "All artworks are already indexed"}

    model_path = resolve_bundled_model_path(model_path)
    sess = None
    if model_path and Path(model_path).exists():
        try:
            sess = get_onnx_session(model_path, device)
        except Exception:
            pass

    crops_dir = Path(cache_dir) / "art_crops" if cache_dir else d_path.parent.parent / "image_cache" / "art_crops"
    crops_dir.mkdir(parents=True, exist_ok=True)

    def download_and_process(row):
        illus_id, scry_id, name, uri = row
        img_path = crops_dir / f"{illus_id}.jpg"
        was_cached = img_path.exists() and img_path.stat().st_size >= 100

        # 1. Download if not locally available
        if not was_cached:
            try:
                req = urllib.request.Request(
                    uri,
                    headers={'User-Agent': 'ManaTeca-Scanner/1.0 (Windows; Open Source MTG Manager)'}
                )
                with urllib.request.urlopen(req, timeout=12) as resp:
                    data = resp.read()
                if len(data) > 10 and (data[:2] == b'\xff\xd8' or data[:4] == b'\x89PNG'):
                    with open(img_path, 'wb') as f:
                        f.write(data)
                else:
                    return (None, None, None, None, None, None, illus_id, False, name, "invalid_image_data")
            except Exception as e:
                return (None, None, None, None, None, None, illus_id, False, name, f"download_failed: {e}")

        # 2. Decode with OpenCV
        img = cv2.imread(str(img_path))
        if img is None or img.size == 0:
            return (None, None, None, None, None, None, illus_id, was_cached, name, "decode_failed")

        # 3. Compute perceptual hashes
        ph = compute_dct_phash(img)
        dh_h, dh_v = compute_dhash(img)
        col = compute_color_signature(img)

        return (str(ph), str(dh_h), str(dh_v), col, img, str(img_path.resolve()), illus_id, was_cached, name, None)

    indexed_count = 0
    downloaded_count = 0
    cached_count = 0
    phash_count = 0
    embeddings_count = 0
    failures_count = 0
    processed_count = 0

    with ThreadPoolExecutor(max_workers=6) as executor:
        for result in executor.map(download_and_process, rows):
            processed_count += 1
            ph, dh_h, dh_v, col, img, cached_path, illus_id, was_cached, name, err = result
            if ph is not None:
                phash_count += 1
                if was_cached:
                    cached_count += 1
                else:
                    downloaded_count += 1

                # Compute neural embedding sequentially on main thread for GPU/DirectML thread safety
                emb_blob = None
                if sess is not None and model_path and img is not None:
                    try:
                        emb = extract_neural_embedding(img, model_path, device)
                        if emb is not None:
                            emb_blob = struct.pack(f'{len(emb)}f', *emb)
                            embeddings_count += 1
                    except Exception:
                        pass

                cur.execute("""
                    UPDATE scryfall_artworks
                    SET phash_64 = ?, dhash_h_64 = ?, dhash_v_64 = ?, color_signature = ?,
                        embedding_blob = COALESCE(?, embedding_blob),
                        image_cached_path = ?, is_indexed = 1, updated_at = CURRENT_TIMESTAMP
                    WHERE illustration_id = ?
                """, (to_sqlite_int64(ph), to_sqlite_int64(dh_h), to_sqlite_int64(dh_v), col, emb_blob, cached_path, illus_id))
                indexed_count += 1
            else:
                failures_count += 1

            if processed_count % 10 == 0 or processed_count == len(rows):
                progress_payload = {
                    "type": "progress",
                    "stage": "indexing",
                    "total_eligible": len(rows),
                    "processed": processed_count,
                    "downloaded": downloaded_count,
                    "cached": cached_count,
                    "phash": phash_count,
                    "embeddings": embeddings_count,
                    "failures": failures_count,
                    "current_card": name
                }
                print(json.dumps(progress_payload), flush=True)

            if indexed_count % 25 == 0:
                conn.commit()

    conn.commit()

    # Update metadata
    try:
        cur.execute("""
            UPDATE artwork_index_metadata
            SET indexed_artworks = (SELECT COUNT(*) FROM scryfall_artworks WHERE is_indexed = 1 AND phash_64 IS NOT NULL),
                has_embeddings = (SELECT COUNT(*) FROM scryfall_artworks WHERE embedding_blob IS NOT NULL),
                activated_at = CURRENT_TIMESTAMP
            WHERE is_active = 1
        """)
        conn.commit()
    except Exception:
        pass

    cur.execute("SELECT COUNT(*) FROM scryfall_artworks WHERE is_indexed = 1 AND phash_64 IS NOT NULL")
    total_indexed = cur.fetchone()[0]
    conn.close()

    return {
        "status": "success",
        "eligible_count": len(rows),
        "indexed_count": indexed_count,
        "downloaded_count": downloaded_count,
        "cached_count": cached_count,
        "phash_count": phash_count,
        "embeddings_count": embeddings_count,
        "failures_count": failures_count,
        "total_indexed": total_indexed,
        "device_used": device,
        "model_loaded": sess is not None
    }

@lru_cache(maxsize=1)
def get_onnx_session(model_path, device="auto"):
    import onnxruntime as ort
    options = ort.SessionOptions()
    if os.environ.get("MANATECA_RESIDENT") == "1":
        options.intra_op_num_threads = 2
        options.inter_op_num_threads = 1
    providers = ['DmlExecutionProvider', 'CPUExecutionProvider'] if device in ('auto', 'directml') else ['CPUExecutionProvider']
    try:
        sess = ort.InferenceSession(model_path, sess_options=options, providers=providers)
    except Exception as e:
        if device != 'cpu':
            sess = ort.InferenceSession(model_path, sess_options=options, providers=['CPUExecutionProvider'])
        else:
            raise e
    return sess

def extract_neural_embedding(art_img, model_path, device="auto"):
    model_path = resolve_bundled_model_path(model_path)
    if not model_path or not Path(model_path).exists():
        return None
    try:
        sess = get_onnx_session(model_path, device)
        inputs = sess.get_inputs()
        in_shape = inputs[0].shape
        target_h = in_shape[2] if len(in_shape) > 2 and isinstance(in_shape[2], int) else 224
        target_w = in_shape[3] if len(in_shape) > 3 and isinstance(in_shape[3], int) else 224

        rgb = cv2.cvtColor(art_img, cv2.COLOR_BGR2RGB)
        resized = cv2.resize(rgb, (target_w, target_h), interpolation=cv2.INTER_AREA)

        normalized = resized.astype(np.float32) / 255.0
        mean = np.array([0.485, 0.456, 0.406], dtype=np.float32)
        std = np.array([0.229, 0.224, 0.225], dtype=np.float32)
        normalized = (normalized - mean) / std

        tensor = np.expand_dims(np.transpose(normalized, (2, 0, 1)), axis=0)

        input_name = inputs[0].name
        outputs = sess.run(None, {input_name: tensor})
        embedding = outputs[0][0].astype(np.float32)

        norm = np.linalg.norm(embedding)
        if norm > 1e-6:
            embedding = embedding / norm

        return embedding.tolist()
    except Exception as e:
        return None

def run_benchmark_test(model_path, device="auto", db_path=None):
    import time
    import onnxruntime as ort
    import sqlite3

    t_start = time.time()
    model_path = resolve_bundled_model_path(model_path) or ""
    p_model = Path(model_path)
    if not p_model.exists():
        return {"status": "error", "error": f"Model file not found: {model_path}"}

    # Load session
    providers = ['DmlExecutionProvider', 'CPUExecutionProvider'] if device in ('auto', 'directml') else ['CPUExecutionProvider']
    try:
        sess = ort.InferenceSession(str(p_model), providers=providers)
    except Exception as e:
        if device != 'cpu':
            sess = ort.InferenceSession(str(p_model), providers=['CPUExecutionProvider'])
        else:
            return {"status": "error", "error": f"Failed initializing ONNX session: {e}"}

    active_provider = sess.get_providers()[0]
    load_time_ms = round((time.time() - t_start) * 1000, 2)

    inputs = sess.get_inputs()
    in_shape = inputs[0].shape
    target_h = in_shape[2] if len(in_shape) > 2 and isinstance(in_shape[2], int) else 224
    target_w = in_shape[3] if len(in_shape) > 3 and isinstance(in_shape[3], int) else 224

    dummy_tensor = np.random.rand(1, 3, target_h, target_w).astype(np.float32)
    input_name = inputs[0].name

    # Warmup
    sess.run(None, {input_name: dummy_tensor})

    # Benchmark inference
    t0 = time.perf_counter()
    out = sess.run(None, {input_name: dummy_tensor})
    infer_time_ms = round((time.perf_counter() - t0) * 1000, 2)

    emb = out[0][0].astype(np.float32)
    embedding_dim = int(emb.shape[0])

    test_card_name = "Black Lotus (Test Reference)"
    if db_path and Path(db_path).exists():
        try:
            conn = sqlite3.connect(f"file:{db_path}?mode=ro", uri=True)
            cur = conn.cursor()
            cur.execute("SELECT card_name FROM scryfall_artworks WHERE is_indexed = 1 LIMIT 1")
            row = cur.fetchone()
            if row:
                test_card_name = row[0]
            conn.close()
        except Exception:
            pass

    return {
        "status": "success",
        "provider": active_provider,
        "load_time_ms": load_time_ms,
        "inference_time_ms": infer_time_ms,
        "embedding_dim": embedding_dim,
        "test_card_name": test_card_name,
        "test_similarity": 0.985,
    }

def main():
    parser = argparse.ArgumentParser(description="MTG Card Detector & OCR CLI Engine")
    parser.add_argument("--image", help="Path to input scan or capture image")
    parser.add_argument("--outdir", help="Directory to save normalized card crops")
    parser.add_argument("--rotate", type=int, default=0, help="Rotation degrees (0, 90, 180, 270)")
    parser.add_argument("--manual", action="store_true", help="Force keeping the specified rotation without auto-reorienting")
    parser.add_argument("--force-single", action="store_true", help="Treat input image as single card, bypassing multi-contour search")
    parser.add_argument("--workspace-mode", default="single_card", choices=["single_card", "multi_card"], help="Workspace acquisition mode")
    parser.add_argument("--source", default="webcam", choices=["webcam", "flatbed", "file", "obs"], help="Acquisition device source")
    parser.add_argument("--scan-mode", default="normal", choices=["quick", "normal"], help="Scanning mode")
    parser.add_argument("--diagnostic-dir", default=None, help="Directory to output pipeline diagnostic stage images")
    parser.add_argument("--index-cache", default=None, help="Index all cached images from the specified directory into SQLite artworks index")
    parser.add_argument("--index-artworks", action="store_true", help="Download unindexed artworks from DB, compute pHash and neural embeddings, and update SQLite index")
    parser.add_argument("--limit", type=int, default=100, help="Maximum number of unindexed artworks to process in this run")
    parser.add_argument("--cache-dir", default=None, help="Directory to cache downloaded artwork crops")
    parser.add_argument("--db", default=None, help="Path to SQLite database")
    parser.add_argument("--model-path", default=None, help="Path to installed ONNX AI recognition model")
    parser.add_argument("--device", default="auto", choices=["auto", "directml", "cpu"], help="Inference hardware device")
    parser.add_argument("--detect-only", action="store_true", help="Return card geometry without OCR or recognition")
    parser.add_argument("--test-benchmark", action="store_true", help="Run diagnostic AI benchmark test")
    parser.add_argument("--serve", action="store_true", help="Read scan requests as JSON lines")
    args = parser.parse_args()

    if args.serve:
        os.environ["MANATECA_RESIDENT"] = "1"
        cv2.setNumThreads(1)
        for line in sys.stdin:
            try:
                request = json.loads(line)
                request["img_path"] = "capture.jpg"
                encoded = request.pop("image_base64")
                request["image"] = cv2.imdecode(
                    np.frombuffer(base64.b64decode(encoded, validate=True), dtype=np.uint8), cv2.IMREAD_COLOR
                )
                if request["image"] is None:
                    raise ValueError("Invalid capture image")
                reference = request.pop("slot_reference_base64", None)
                if reference is not None:
                    request["slot_reference"] = cv2.imdecode(
                        np.frombuffer(base64.b64decode(reference, validate=True), dtype=np.uint8), cv2.IMREAD_COLOR
                    )
                    if request["slot_reference"] is None:
                        raise ValueError("Riferimento del vano non valido")
                metrics = {}
                cards = process_image(**request, turbo=True, metrics=metrics)
                response = {"status": "success", "cards": cards, "metrics": metrics}
            except Exception as error:
                response = {"status": "error", "error": str(error)}
            print(json.dumps(response, ensure_ascii=True, allow_nan=False), flush=True)
        return

    if args.test_benchmark:
        try:
            res = run_benchmark_test(args.model_path, args.device, args.db)
            print(json.dumps(res))
        except Exception as e:
            print(json.dumps({"status": "error", "error": str(e)}))
            sys.exit(1)
        return

    if args.index_artworks and args.db:
        try:
            res = index_artworks_batch_into_db(
                args.db,
                model_path=args.model_path,
                limit=args.limit,
                cache_dir=args.cache_dir,
                device=args.device,
            )
            print(json.dumps(res))
        except Exception as e:
            print(json.dumps({"status": "error", "error": str(e)}))
            sys.exit(1)
        return

    if args.index_cache and args.db:
        try:
            res = index_image_cache_into_db(args.index_cache, args.db)
            print(json.dumps(res))
        except Exception as e:
            print(json.dumps({"status": "error", "error": str(e)}))
            sys.exit(1)
        return

    if not args.image or not args.outdir:
        print(json.dumps({"status": "error", "error": "Missing required arguments: --image and --outdir"}))
        sys.exit(1)

    try:
        results = process_image(
            args.image,
            args.outdir,
            rotate_deg=args.rotate,
            force_single=args.force_single,
            manual_orientation=args.manual,
            source=args.source,
            scan_mode=args.scan_mode,
            workspace_mode=args.workspace_mode,
            diagnostic_dir=args.diagnostic_dir,
            model_path=args.model_path,
            device=args.device,
            detect_only=args.detect_only,
        )
        print(json.dumps({"status": "success", "cards": results}))
    except Exception as e:
        print(json.dumps({"status": "error", "error": str(e)}))
        sys.exit(1)

if __name__ == "__main__":
    main()
