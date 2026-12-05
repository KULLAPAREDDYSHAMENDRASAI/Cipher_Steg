"""LSB RGB image encoder using Pillow and NumPy."""

from __future__ import annotations

import math
from pathlib import Path
from typing import Any

import numpy as np
from PIL import Image, UnidentifiedImageError

from .encryption import OVERHEAD_PLAIN_BYTES, encrypt_message

SUPPORTED_FORMATS = {"PNG", "BMP"}
MAX_PIXELS = 40_000_000


def calculate_image_capacity(image_path: str | Path) -> dict[str, Any]:
    """Inspect a PNG or BMP image and compute RGB LSB storage capacity."""
    try:
        with Image.open(image_path) as img:
            img_format = (img.format or "").upper()
            if img_format not in SUPPORTED_FORMATS:
                raise ValueError("Unsupported image format. Please upload a PNG or BMP file.")
            width, height = img.size
            if width <= 0 or height <= 0 or width * height > MAX_PIXELS:
                raise ValueError("Image dimensions are invalid or exceed 40 megapixels.")
    except UnidentifiedImageError as exc:
        raise ValueError("Uploaded file is corrupted or not a valid image.") from exc

    total_pixels = width * height
    total_channels = total_pixels * 3
    total_capacity_bytes = total_channels // 8
    max_message_bytes = max(0, total_capacity_bytes - OVERHEAD_PLAIN_BYTES)

    return {
        "width": width,
        "height": height,
        "format": img_format,
        "total_pixels": total_pixels,
        "total_channels": total_channels,
        "total_capacity_bytes": total_capacity_bytes,
        "overhead_bytes": OVERHEAD_PLAIN_BYTES,
        "max_message_bytes": max_message_bytes,
    }


def encode_image_file(
    input_path: str | Path,
    output_path: str | Path,
    message: str,
    password: str = "",
) -> dict[str, Any]:
    """Embed message bits MSB-first into RGB pixel LSBs (optional password)."""
    if not message:
        raise ValueError("Secret message cannot be empty.")

    try:
        with Image.open(input_path) as img:
            img_format = (img.format or "").upper()
            if img_format not in SUPPORTED_FORMATS:
                raise ValueError("Unsupported image format. Please upload PNG or BMP.")
            rgb_img = img.convert("RGB")
            width, height = rgb_img.size
            if width * height > MAX_PIXELS:
                raise ValueError("Image resolution exceeds 40 megapixels.")
            original_arr = np.array(rgb_img, dtype=np.uint8)
    except UnidentifiedImageError as exc:
        raise ValueError("Uploaded file is corrupted or unreadable.") from exc

    total_channels = width * height * 3
    total_capacity_bytes = total_channels // 8

    packet = encrypt_message(message, password)
    message_bytes_len = len(message.encode("utf-8"))
    overhead = len(packet) - message_bytes_len
    max_message_bytes = max(0, total_capacity_bytes - overhead)

    if len(packet) > total_capacity_bytes:
        raise ValueError(
            f"Message exceeds capacity: requires {message_bytes_len} bytes "
            f"(+{overhead}B overhead), max supported is {max_message_bytes} bytes."
        )

    packet_bits = np.unpackbits(np.frombuffer(packet, dtype=np.uint8), bitorder="big")
    bits_count = len(packet_bits)

    flat_orig = original_arr.reshape(-1)
    flat_stego = flat_orig.copy()
    flat_stego[:bits_count] = (flat_stego[:bits_count] & 0xFE) | packet_bits

    bits_modified = int(np.count_nonzero(flat_stego[:bits_count] != flat_orig[:bits_count]))
    mse = bits_modified / total_channels
    psnr_db = 99.99 if mse == 0 else round(10.0 * math.log10((255.0 * 255.0) / mse), 2)

    stego_arr = flat_stego.reshape(original_arr.shape)
    stego_img = Image.fromarray(stego_arr, mode="RGB")
    stego_img.save(output_path, format="PNG", optimize=False)

    return {
        "width": width,
        "height": height,
        "input_format": img_format,
        "total_capacity_bytes": total_capacity_bytes,
        "max_message_bytes": max_message_bytes,
        "message_bytes": message_bytes_len,
        "packet_bytes": len(packet),
        "bits_embedded": bits_count,
        "bits_modified": bits_modified,
        "modification_rate_percent": round((bits_modified / total_channels) * 100.0, 3),
        "mse": round(mse, 6),
        "psnr_db": psnr_db,
        "password_protected": bool(password),
    }
