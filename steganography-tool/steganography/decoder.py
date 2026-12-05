"""Universal LSB & metadata image decoder using Pillow and NumPy."""

from __future__ import annotations

import re
import struct
from pathlib import Path
from typing import Any

import numpy as np
from PIL import Image, UnidentifiedImageError

from .encryption import (
    FLAG_ENCRYPTED,
    FLAG_PLAIN,
    FORMAT_VERSION_V1,
    FORMAT_VERSION_V2,
    HEADER_SIZE_V1,
    HEADER_SIZE_V2,
    HEADER_V1_STRUCT,
    HEADER_V2_STRUCT,
    MAGIC_HEADER,
    MIN_PAYLOAD_LENGTH,
    decrypt_payload,
)

SUPPORTED_FORMATS = {"PNG", "BMP", "JPEG"}
DELIMITERS = (
    "$t3g0",
    "#####",
    "=====",
    "###END###",
    "$$END$$",
    "<END>",
    "[END]",
    "[EOF]",
)
STEGANO_RE = re.compile(r"^(\d{1,6}):")
IGNORED_PNG_KEYS = {"software", "creation time", "source", "dpi", "xml:com.adobe.xmp"}


def _is_clean_printable(text: str, min_len: int, high_ascii: bool) -> bool:
    if len(text) < min_len or "\ufffd" in text:
        return False
    ascii_ok = 0
    for ch in text:
        code = ord(ch)
        if code < 0x20 and code not in (9, 10, 13):
            return False
        if code == 0x7F or 0x80 <= code <= 0x9F:
            return False
        if 0x20 <= code <= 0x7E or code in (9, 10, 13):
            ascii_ok += 1
    if high_ascii and (ascii_ok / len(text)) < 0.8:
        return False
    return bool(text.strip())


def _try_parse_stream(raw_bytes: bytes, label: str) -> tuple[str, str] | None:
    if len(raw_bytes) < 4:
        return None

    preview = raw_bytes[:16].decode("latin1")
    m = STEGANO_RE.match(preview)
    if m:
        declared = int(m.group(1))
        prefix_len = len(m.group(0))
        if declared >= 1 and prefix_len + declared <= len(raw_bytes):
            try:
                text = raw_bytes[prefix_len : prefix_len + declared].decode("utf-8")
                if _is_clean_printable(text, 1, True):
                    return text, f"{label} (length-prefixed)"
            except UnicodeDecodeError:
                pass

    for endian in (">I", "<I"):
        (length32,) = struct.unpack(endian, raw_bytes[:4])
        if 4 <= length32 <= min(len(raw_bytes) - 4, 100_000):
            try:
                text = raw_bytes[4 : 4 + length32].decode("utf-8")
                if _is_clean_printable(text, 4, True):
                    tag = "32-bit BE" if endian == ">I" else "32-bit LE"
                    return text, f"{label} ({tag} length)"
            except UnicodeDecodeError:
                pass

    latin = raw_bytes[:32_768].decode("latin1")
    for delim in DELIMITERS:
        idx = latin.find(delim)
        if 1 <= idx <= 32_000:
            try:
                text = raw_bytes[:idx].decode("utf-8")
                if _is_clean_printable(text, 1, True):
                    return text, f"{label} ({delim} delimiter)"
            except UnicodeDecodeError:
                pass

    null_idx = raw_bytes.find(b"\x00")
    if null_idx >= 4:
        try:
            text = raw_bytes[:null_idx].decode("utf-8")
            if _is_clean_printable(text, 4, True):
                return text, f"{label} (null-terminated)"
        except UnicodeDecodeError:
            pass

    return None


def _try_universal_lsb(img: Image.Image) -> tuple[str, str] | None:
    max_bits = 65_536 * 8
    rgb_arr = np.array(img.convert("RGB"), dtype=np.uint8).reshape(-1)
    rgba_arr = np.array(img.convert("RGBA"), dtype=np.uint8).reshape(-1)

    profiles = [
        (rgb_arr, "big", "RGB LSB"),
        (rgba_arr, "big", "RGBA LSB"),
        (rgb_arr, "little", "RGB LSB (bit-reversed)"),
        (rgba_arr, "little", "RGBA LSB (bit-reversed)"),
    ]
    for flat, bitorder, label in profiles:
        usable = (min(len(flat), max_bits) // 8) * 8
        if usable < 32:
            continue
        raw_bytes = np.packbits(flat[:usable] & 1, bitorder=bitorder).tobytes()
        match = _try_parse_stream(raw_bytes, label)
        if match:
            return match
    return None


def decode_image_file(image_path: str | Path, password: str = "") -> dict[str, Any]:
    """Extract hidden messages from native CipherSteg images or external steganography tools."""
    raw_file = Path(image_path).read_bytes()

    try:
        with Image.open(image_path) as img:
            img_format = (img.format or "").upper()
            if img_format not in SUPPORTED_FORMATS:
                raise ValueError("Unsupported image format. Upload a PNG, BMP, or JPEG file.")
            width, height = img.size

            if img_format == "JPEG":
                comments = []
                if hasattr(img, "info") and isinstance(img.info.get("comment"), (bytes, str)):
                    c = img.info["comment"]
                    c_str = c.decode("utf-8", errors="ignore") if isinstance(c, bytes) else c
                    if _is_clean_printable(c_str.strip(), 1, False):
                        comments.append(c_str.strip())
                eoi_idx = raw_file.rfind(b"\xff\xd9")
                if eoi_idx != -1 and eoi_idx + 2 < len(raw_file):
                    trailing = raw_file[eoi_idx + 2 :].strip(b"\x00\r\n")
                    try:
                        t_str = trailing.decode("utf-8")
                        if _is_clean_printable(t_str, 2, True):
                            return {
                                "message": t_str,
                                "width": width,
                                "height": height,
                                "input_format": "JPEG",
                                "payload_bytes": len(trailing),
                                "message_bytes": len(trailing),
                                "password_protected": False,
                                "detected_format": "JPEG trailing payload",
                            }
                    except UnicodeDecodeError:
                        pass
                if comments:
                    joined = "\n".join(comments)
                    return {
                        "message": joined,
                        "width": width,
                        "height": height,
                        "input_format": "JPEG",
                        "payload_bytes": len(joined.encode("utf-8")),
                        "message_bytes": len(joined.encode("utf-8")),
                        "password_protected": False,
                        "detected_format": "JPEG comment marker",
                    }
                raise ValueError("No hidden message detected in this JPEG image.")

            rgb_img = img.convert("RGB")
            flat = np.array(rgb_img, dtype=np.uint8).reshape(-1)
            total_capacity_bytes = len(flat) // 8

            # 1. Native CipherSteg STEG frame
            if total_capacity_bytes >= HEADER_SIZE_V2:
                prefix_bytes = np.packbits(flat[: HEADER_SIZE_V2 * 8] & 1, bitorder="big").tobytes()
                if prefix_bytes[:4] == MAGIC_HEADER:
                    version = prefix_bytes[4]
                    if version == FORMAT_VERSION_V1:
                        _, _, payload_length = HEADER_V1_STRUCT.unpack(prefix_bytes[:HEADER_SIZE_V1])
                        if MIN_PAYLOAD_LENGTH <= payload_length <= total_capacity_bytes - HEADER_SIZE_V1:
                            start_bit = HEADER_SIZE_V1 * 8
                            end_bit = (HEADER_SIZE_V1 + payload_length) * 8
                            payload_bytes = np.packbits(flat[start_bit:end_bit] & 1, bitorder="big").tobytes()
                            plaintext = decrypt_payload(payload_bytes, password)
                            return {
                                "message": plaintext,
                                "width": width,
                                "height": height,
                                "input_format": img_format,
                                "payload_bytes": payload_length,
                                "message_bytes": len(plaintext.encode("utf-8")),
                                "password_protected": True,
                                "detected_format": "CipherSteg (password-protected)",
                            }
                    elif version == FORMAT_VERSION_V2:
                        _, _, flags, payload_length = HEADER_V2_STRUCT.unpack(prefix_bytes)
                        if flags == FLAG_PLAIN and 0 < payload_length <= total_capacity_bytes - HEADER_SIZE_V2:
                            start_bit = HEADER_SIZE_V2 * 8
                            end_bit = (HEADER_SIZE_V2 + payload_length) * 8
                            payload_bytes = np.packbits(flat[start_bit:end_bit] & 1, bitorder="big").tobytes()
                            plaintext = payload_bytes.decode("utf-8")
                            return {
                                "message": plaintext,
                                "width": width,
                                "height": height,
                                "input_format": img_format,
                                "payload_bytes": payload_length,
                                "message_bytes": len(payload_bytes),
                                "password_protected": False,
                                "detected_format": "CipherSteg",
                            }
                        if flags == FLAG_ENCRYPTED and MIN_PAYLOAD_LENGTH <= payload_length <= total_capacity_bytes - HEADER_SIZE_V2:
                            start_bit = HEADER_SIZE_V2 * 8
                            end_bit = (HEADER_SIZE_V2 + payload_length) * 8
                            payload_bytes = np.packbits(flat[start_bit:end_bit] & 1, bitorder="big").tobytes()
                            plaintext = decrypt_payload(payload_bytes, password)
                            return {
                                "message": plaintext,
                                "width": width,
                                "height": height,
                                "input_format": img_format,
                                "payload_bytes": payload_length,
                                "message_bytes": len(plaintext.encode("utf-8")),
                                "password_protected": True,
                                "detected_format": "CipherSteg (password-protected)",
                            }

            # 2. Universal LSB fallback (RGB/RGBA, MSB/LSB bit order, stegano/delimiters/null/length)
            universal = _try_universal_lsb(img)
            if universal:
                msg, fmt = universal
                msg_bytes = len(msg.encode("utf-8"))
                return {
                    "message": msg,
                    "width": width,
                    "height": height,
                    "input_format": img_format,
                    "payload_bytes": msg_bytes,
                    "message_bytes": msg_bytes,
                    "password_protected": False,
                    "detected_format": fmt,
                }

            # 3. PNG metadata text chunks or trailing data
            if img_format == "PNG":
                iend_idx = raw_file.rfind(b"IEND\xaeB`\x82")
                if iend_idx != -1 and iend_idx + 8 < len(raw_file):
                    trailing = raw_file[iend_idx + 8 :].strip(b"\x00\r\n")
                    try:
                        t_str = trailing.decode("utf-8")
                        if _is_clean_printable(t_str, 2, True):
                            return {
                                "message": t_str,
                                "width": width,
                                "height": height,
                                "input_format": "PNG",
                                "payload_bytes": len(trailing),
                                "message_bytes": len(trailing),
                                "password_protected": False,
                                "detected_format": "PNG trailing payload",
                            }
                    except UnicodeDecodeError:
                        pass

                text_entries = [
                    f"{k}: {v}"
                    for k, v in getattr(img, "text", {}).items()
                    if k.lower() not in IGNORED_PNG_KEYS and _is_clean_printable(str(v), 1, False)
                ]
                if text_entries:
                    joined = "\n".join(text_entries)
                    return {
                        "message": joined,
                        "width": width,
                        "height": height,
                        "input_format": "PNG",
                        "payload_bytes": len(joined.encode("utf-8")),
                        "message_bytes": len(joined.encode("utf-8")),
                        "password_protected": False,
                        "detected_format": "PNG metadata text chunk",
                    }
    except UnidentifiedImageError as exc:
        raise ValueError("Uploaded file is corrupted or unreadable.") from exc

    raise ValueError("No valid hidden message detected in this image.")
