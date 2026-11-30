import base64
import json
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch
from pathlib import Path

import cv2
import numpy as np

from detect_cards import CARD_RATIO, clipped_artwork_fraction, compute_image_sharpness, detect_fixed_slot, detect_turbo_card, extract_ocr_from_orientation, process_image, warp_card_from_corners


class TurboWorkerTest(unittest.TestCase):
    def test_small_real_virtual_camera_crop_recovers_readable_title(self):
        fixtures = Path(__file__).resolve().parents[1] / "tests/fixtures"
        image = cv2.imread(str(fixtures / "ocr_small_ramen_capture.png"))
        corners = json.loads((fixtures / "ocr_small_ramen_corners.json").read_text())
        metrics = {}
        with tempfile.TemporaryDirectory() as tmp:
            result, = process_image("small.png", tmp, image=image, turbo=True, corners=corners,
                                    source="webcam", scan_mode="normal", metrics=metrics)
        self.assertEqual(result["ocr_cleaned_title"], "Ramen Istantaneo")
        self.assertEqual(result["orientation_degrees"], 180)

    def test_high_resolution_crop_preserves_source_detail_and_manual_rotation(self):
        frame = np.random.default_rng(7).integers(0, 255, (1900, 1400, 3), dtype=np.uint8)
        corners = [[0.03, 0.03], [0.97, 0.03], [0.97, 0.97], [0.03, 0.97]]
        points = np.float32(corners) * [1399, 1899]
        sides = np.linalg.norm(np.roll(points, -1, axis=0) - points, axis=1)
        short, long = sorted(((sides[0] + sides[2]) / 2, (sides[1] + sides[3]) / 2))
        width = min(1400, int(min(short, long * CARD_RATIO)))
        expected = warp_card_from_corners(frame, points, width, round(width / CARD_RATIO))
        for angle, rotation in [(0, None), (90, cv2.ROTATE_90_CLOCKWISE), (180, cv2.ROTATE_180), (270, cv2.ROTATE_90_COUNTERCLOCKWISE)]:
            def orient(card, **_):
                return (cv2.rotate(card, rotation) if rotation is not None else card), angle, "", "", ""
            with tempfile.TemporaryDirectory() as tmp, patch("detect_cards.determine_upright_orientation_and_ocr", side_effect=orient):
                result, = process_image("native.png", tmp, image=frame, turbo=True, corners=corners, upright_angle=angle)
                saved = cv2.imread(result["crop_path"])
                target = cv2.rotate(expected, rotation) if rotation is not None else expected
                self.assertEqual(saved.shape, target.shape)
                self.assertGreater(min(saved.shape[:2]), 744)
                np.testing.assert_array_equal(saved, target)

    def test_soft_title_with_dark_frame_is_read_as_a_single_line(self):
        fixture = Path(__file__).resolve().parents[1] / "tests/fixtures/ocr_detonazione_header.png"
        header = cv2.imread(str(fixture))
        card = np.full((1039, 744, 3), 180, dtype=np.uint8)
        card[:header.shape[0]] = header
        _, title, _, _ = extract_ocr_from_orientation(card, turbo=True)
        self.assertEqual(title, "Detonazione Sospetta")

    def test_automatic_gate_requires_a_complete_printed_card(self):
        card_path = Path(__file__).resolve().parents[1] / "tests/fixtures/zhao_ruthless_admiral_crop.jpg"
        printed = cv2.resize(cv2.imread(str(card_path)), (205, 287), interpolation=cv2.INTER_AREA)
        empty = np.full((430, 560, 3), 205, dtype=np.uint8)
        frame = empty.copy()
        frame[71:358, 175:380] = printed
        self.assertEqual(len(detect_turbo_card(frame, {})), 1)
        first, = process_image("frame.jpg", None, image=frame, turbo=True, detect_only=True, live_match=True)
        self.assertEqual(len(first["artwork_descriptors"]), 1)
        again, = process_image("frame.jpg", None, image=frame, turbo=True, detect_only=True, live_match=True,
                               known_fingerprint=first["fingerprint"])
        self.assertTrue(again["same_frame"])
        self.assertNotIn("artwork_descriptors", again)
        blank_rectangle = empty.copy()
        cv2.rectangle(blank_rectangle, (175, 71), (379, 357), (35, 35, 35), -1)
        partial = empty.copy()
        partial[71:358, :150] = printed[:, 55:]
        hand = empty.copy()
        cv2.ellipse(hand, (260, 210), (110, 45), -30, 0, 360, (80, 125, 172), -1)
        for negative in (empty, blank_rectangle, partial, hand):
            self.assertEqual(detect_turbo_card(negative, {}), [])
            self.assertEqual(process_image("frame.jpg", None, image=negative, detect_only=True, source="webcam"), [])

        hand_rectangle = empty.copy()
        cv2.rectangle(hand_rectangle, (175, 71), (379, 357), (45, 40, 30), -1)
        cv2.ellipse(hand_rectangle, (247, 181), (60, 110), 6, 0, 360, (96, 138, 185), -1)
        for x in range(195, 370, 15):
            cv2.line(hand_rectangle, (x, 290), (x + 10, 322), (220, 100, 55), 1)
        self.assertEqual(detect_turbo_card(hand_rectangle, {}), [])

    def test_fixed_slot_rejects_hand_partial_card_and_support(self):
        empty = np.full((460, 340, 3), 204, dtype=np.uint8)
        cv2.line(empty, (13, 0), (13, 459), (180, 180, 180), 12)
        self.assertEqual(detect_fixed_slot(empty + 10, empty)[0], "empty")
        card = empty.copy()
        corners = np.array([[34, 35], [302, 29], [308, 419], [39, 426]])
        cv2.fillConvexPoly(card, corners, (18, 18, 18))
        cv2.rectangle(card, (50, 51), (289, 252), (55, 105, 133), -1)
        state, candidates = detect_fixed_slot(card, empty)
        self.assertEqual(state, "card")
        self.assertLess(np.max(np.abs(candidates[0]["corners"] - corners)), 8)
        hand = card.copy()
        cv2.ellipse(hand, (250, 350), (120, 90), 20, 0, 360, (82, 130, 181), -1)
        self.assertEqual(detect_fixed_slot(hand, empty), ("blocked", []))
        self.assertEqual(detect_fixed_slot(np.roll(card, -45, axis=1), empty), ("blocked", []))

    def test_perspective_and_clipping(self):
        frame = np.full((420, 410, 3), 22, dtype=np.uint8)
        corners = np.float32([[80, 45], [315, 60], [345, 390], [48, 362]])
        cv2.fillConvexPoly(frame, corners.astype(int), (28, 60, 110))
        cv2.circle(frame, (205, 210), 75, (255, 255, 255), -1)
        crop = warp_card_from_corners(frame, corners)
        self.assertEqual(crop.shape[:2], (1039, 744))
        self.assertGreater(clipped_artwork_fraction(crop), 0.12)
        noise = np.random.default_rng(1).integers(0, 255, (100, 100, 3), dtype=np.uint8)
        self.assertLess(compute_image_sharpness(cv2.GaussianBlur(noise, (31, 31), 12)), 8)

    def test_resident_recovers_after_invalid_input_and_rectifies(self):
        worker = Path(__file__).with_name("detect_cards.py")
        image = np.full((360, 260, 3), (45, 95, 160), dtype=np.uint8)
        cv2.putText(image, "ART", (50, 150), cv2.FONT_HERSHEY_SIMPLEX, 1.2, (15, 15, 15), 4)
        encoded = base64.b64encode(cv2.imencode(".png", image)[1]).decode()
        with tempfile.TemporaryDirectory() as tmp:
            request = {
                "image_base64": encoded, "output_dir": tmp, "skip_ocr": True,
                "diagnostic_dir": str(Path(tmp) / "diagnostic"),
                "corners": [[0.03, 0.02], [0.97, 0.04], [0.98, 0.98], [0.04, 0.96]],
            }
            payload = "\n".join([json.dumps({**request, "image_base64": "bad"}), json.dumps(request), json.dumps(request)])
            result = subprocess.run([sys.executable, str(worker), "--serve"], input=payload + "\n",
                                    text=True, capture_output=True, check=True, timeout=45)
            bad, first, second = map(json.loads, result.stdout.splitlines())
            self.assertEqual(bad["status"], "error")
            self.assertEqual(first["status"], "success", first)
            self.assertEqual(second["status"], "success")
            self.assertTrue((Path(tmp) / "diagnostic" / "stage_F_ocr_title_strip.png").is_file())
            self.assertEqual(first["cards"][0]["phash_64"], second["cards"][0]["phash_64"])
            self.assertEqual(first["cards"][0]["ocr_cleaned_title"], "")


if __name__ == "__main__":
    unittest.main()
