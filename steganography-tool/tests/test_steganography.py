"""Comprehensive unit tests for CipherSteg Python steganography package."""

from __future__ import annotations

import tempfile
import unittest
from pathlib import Path

from PIL import Image

from steganography import calculate_image_capacity, decode_image_file, encode_image_file


class TestSteganography(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp_dir = tempfile.TemporaryDirectory()
        self.base = Path(self.tmp_dir.name)

    def tearDown(self) -> None:
        self.tmp_dir.cleanup()

    def _create_image(self, name: str, size: tuple[int, int], fmt: str = "PNG") -> Path:
        path = self.base / name
        img = Image.new("RGB", size, color=(42, 118, 195))
        img.save(path, format=fmt)
        return path

    def test_passwordless_roundtrip_png(self) -> None:
        src = self._create_image("plain_carrier.png", (80, 80))
        out = self.base / "plain_stego.png"
        encode_image_file(src, out, "No password needed!")
        decoded = decode_image_file(out)
        self.assertEqual(decoded["message"], "No password needed!")
        self.assertFalse(decoded["password_protected"])

    def test_roundtrip_small_and_large_png(self) -> None:
        for size, msg in [
            ((40, 40), "Short secret"),
            ((240, 180), "Multi-line Unicode secret: Alpha-01 🔒\nLine 2 payload!" * 12),
        ]:
            src = self._create_image(f"carrier_{size[0]}.png", size)
            out = self.base / f"stego_{size[0]}.png"
            encode_image_file(src, out, msg, "StrongPass#2026")
            decoded = decode_image_file(out, "StrongPass#2026")
            self.assertEqual(decoded["message"], msg)

    def test_bmp_to_png_roundtrip(self) -> None:
        src = self._create_image("carrier.bmp", (80, 80), fmt="BMP")
        out = self.base / "stego_from_bmp.png"
        encode_image_file(src, out, "BMP carrier payload", "BmpKey!99")
        decoded = decode_image_file(out, "BmpKey!99")
        self.assertEqual(decoded["message"], "BMP carrier payload")

    def test_wrong_password_fails(self) -> None:
        src = self._create_image("carrier.png", (64, 64))
        out = self.base / "stego.png"
        encode_image_file(src, out, "Confidential", "RightPassword")
        with self.assertRaises(ValueError):
            decode_image_file(out, "WrongPassword")

    def test_clean_image_without_payload_fails(self) -> None:
        src = self._create_image("clean.png", (64, 64))
        with self.assertRaises(ValueError):
            decode_image_file(src, "AnyPassword")

    def test_empty_message_rejected(self) -> None:
        src = self._create_image("carrier.png", (64, 64))
        out = self.base / "stego.png"
        with self.assertRaises(ValueError):
            encode_image_file(src, out, "", "SomePassword")

    def test_oversized_message_rejected(self) -> None:
        src = self._create_image("tiny.png", (16, 16))
        cap = calculate_image_capacity(src)
        out = self.base / "stego.png"
        too_big = "A" * (cap["max_message_bytes"] + 1)
        with self.assertRaises(ValueError):
            encode_image_file(src, out, too_big, "SomePassword")

    def test_unsupported_or_corrupted_rejected(self) -> None:
        bad = self.base / "corrupt.png"
        bad.write_bytes(b"NOT_A_PNG_FILE")
        with self.assertRaises(ValueError):
            decode_image_file(bad, "Pass")


if __name__ == "__main__":
    unittest.main()
