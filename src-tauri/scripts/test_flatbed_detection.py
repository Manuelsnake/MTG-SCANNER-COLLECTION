import unittest

import cv2
import numpy as np

from detect_cards import find_card_contours, find_flatbed_card_contours


class FlatbedDetectionTests(unittest.TestCase):
    def test_enclosing_binder_border_does_not_hide_nine_cards(self):
        sheet = np.full((1050, 750, 3), 245, dtype=np.uint8)
        cv2.rectangle(sheet, (12, 14), (737, 1036), (34, 34, 34), 3)
        for row in range(3):
            for column in range(3):
                x, y = 40 + 225 * column, 42 + 324 * row
                cv2.rectangle(sheet, (x, y), (x + 216, y + 302), (28, 28, 28), -1)
                cv2.rectangle(sheet, (x + 10, y + 10), (x + 206, y + 292), (201, 201, 201), -1)
        self.assertEqual(len(find_card_contours(sheet)), 1)
        boxes = [cv2.boundingRect(contour) for contour in find_flatbed_card_contours(sheet)]
        self.assertEqual(len(boxes), 9)
        self.assertTrue(all(210 <= width <= 225 and 295 <= height <= 312 for _, _, width, height in boxes))

    def test_single_card_on_scanner_is_preserved(self):
        sheet = np.full((900, 640, 3), 245, dtype=np.uint8)
        cv2.rectangle(sheet, (105, 147), (533, 745), (22, 22, 22), -1)
        cv2.rectangle(sheet, (119, 162), (519, 730), (218, 218, 218), -1)
        self.assertEqual(len(find_flatbed_card_contours(sheet)), 1)

    def test_light_borders_on_a_full_binder_page(self):
        sheet = np.full((1050, 750, 3), 245, dtype=np.uint8)
        cv2.rectangle(sheet, (12, 14), (737, 1036), (34, 34, 34), 3)
        for row in range(3):
            for column in range(3):
                x, y = 40 + 225 * column, 42 + 324 * row
                border = 154 if (row, column) in {(1, 0), (2, 2)} else 28
                cv2.rectangle(sheet, (x, y), (x + 216, y + 302), (border,) * 3, -1)
                cv2.rectangle(sheet, (x + 10, y + 10), (x + 206, y + 292), (201,) * 3, -1)
        boxes = [cv2.boundingRect(contour) for contour in find_flatbed_card_contours(sheet)]
        self.assertEqual(len(boxes), 9)
        self.assertTrue(all(210 <= width <= 225 and 295 <= height <= 312 for _, _, width, height in boxes))

    def test_clipped_column_recovers_only_visible_cards(self):
        sheet = np.full((1050, 690, 3), 245, dtype=np.uint8)
        cv2.rectangle(sheet, (12, 14), (678, 1036), (195, 195, 195), 3)
        for row in range(3):
            for column in range(3 if row < 2 else 2):
                x, y = 40 + 225 * column, 42 + 324 * row
                right = min(x + 216, 673)
                cv2.rectangle(sheet, (x, y), (right, y + 302), (28, 28, 28), -1)
                cv2.rectangle(sheet, (x + 10, y + 10), (right - 10, y + 292), (201, 201, 201), -1)
        boxes = [cv2.boundingRect(contour) for contour in find_flatbed_card_contours(sheet)]
        self.assertEqual(len(boxes), 8)
        self.assertEqual(sum(x > 480 and width < 195 for x, _, width, _ in boxes), 2)


if __name__ == "__main__":
    unittest.main()
