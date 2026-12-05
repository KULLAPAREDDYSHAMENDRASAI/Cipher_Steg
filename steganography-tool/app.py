"""Flask web server for CipherSteg LSB Image Steganography Tool."""

from __future__ import annotations

import base64
import os
import uuid
from pathlib import Path

from flask import Flask, jsonify, render_template, request

from steganography.encryption import OVERHEAD_PLAIN_BYTES
from steganography import (
    calculate_image_capacity,
    decode_image_file,
    encode_image_file,
)

BASE_DIR = Path(__file__).resolve().parent
UPLOAD_FOLDER = BASE_DIR / "uploads"
ALLOWED_EXTENSIONS = {".png", ".bmp"}
MAX_UPLOAD_MB = 50

app = Flask(__name__)
app.config["MAX_CONTENT_LENGTH"] = MAX_UPLOAD_MB * 1024 * 1024
UPLOAD_FOLDER.mkdir(parents=True, exist_ok=True)

STATS = {
    "total_encoded": 0,
    "total_decoded": 0,
    "max_capacity_observed_bytes": 0,
    "supported_formats": ["PNG", "BMP"],
    "max_upload_mb": MAX_UPLOAD_MB,
    "overhead_bytes": OVERHEAD_PLAIN_BYTES,
}


def _cleanup_stale_uploads() -> None:
    """Remove leftover temporary files in uploads/ except .gitkeep."""
    for item in UPLOAD_FOLDER.iterdir():
        if item.is_file() and item.name != ".gitkeep":
            item.unlink(missing_ok=True)


DECODE_ALLOWED_EXTENSIONS = {".png", ".bmp", ".jpg", ".jpeg"}


def _safe_temp_path(suffix: str) -> Path:
    """Generate a confined UUID temporary path inside uploads/."""
    clean_suffix = suffix.lower() if suffix.lower() in DECODE_ALLOWED_EXTENSIONS else ".png"
    candidate = (UPLOAD_FOLDER / f"{uuid.uuid4().hex}{clean_suffix}").resolve()
    if candidate.parent != UPLOAD_FOLDER.resolve():
        raise ValueError("Invalid temporary upload path.")
    return candidate


def _save_uploaded_image(allow_jpeg: bool = False) -> Path:
    """Validate and save uploaded image to a unique temporary file."""
    uploaded = request.files.get("image")
    if uploaded is None or not uploaded.filename:
        raise ValueError("Please upload an image file.")

    suffix = Path(uploaded.filename).suffix.lower()
    allowed = DECODE_ALLOWED_EXTENSIONS if allow_jpeg else ALLOWED_EXTENSIONS
    if suffix not in allowed:
        raise ValueError("Unsupported file type.")

    temp_path = _safe_temp_path(suffix)
    uploaded.save(temp_path)
    return temp_path


@app.errorhandler(413)
def file_too_large(_error: Exception):
    return jsonify({"error": f"Uploaded file exceeds the {MAX_UPLOAD_MB} MB size limit."}), 413


@app.get("/")
def index_page():
    return render_template("index.html", active_page="home", stats=STATS)


@app.get("/encode")
def encode_page():
    return render_template("encode.html", active_page="encode", stats=STATS)


@app.get("/decode")
def decode_page():
    return render_template("decode.html", active_page="decode", stats=STATS)


@app.get("/api/stats")
def api_stats():
    return jsonify(STATS)


@app.post("/api/inspect")
def api_inspect():
    temp_input: Path | None = None
    try:
        temp_input = _save_uploaded_image()
        info = calculate_image_capacity(temp_input)
        info["file_size_bytes"] = temp_input.stat().st_size
        if info["max_message_bytes"] > STATS["max_capacity_observed_bytes"]:
            STATS["max_capacity_observed_bytes"] = info["max_message_bytes"]
        return jsonify(info)
    except ValueError as exc:
        return jsonify({"error": str(exc)}), 400
    except Exception:
        return jsonify({"error": "Failed to inspect image file."}), 400
    finally:
        if temp_input is not None:
            temp_input.unlink(missing_ok=True)


@app.post("/api/encode")
def api_encode():
    temp_input: Path | None = None
    temp_output: Path | None = None
    try:
        temp_input = _save_uploaded_image()
        temp_output = _safe_temp_path(".png")

        message = request.form.get("message", "")
        password = request.form.get("password", "")

        metrics = encode_image_file(temp_input, temp_output, message, password)
        encoded_bytes = temp_output.read_bytes()
        original_bytes = temp_input.read_bytes()
        orig_mime = "image/bmp" if temp_input.suffix.lower() == ".bmp" else "image/png"

        STATS["total_encoded"] += 1
        if metrics["max_message_bytes"] > STATS["max_capacity_observed_bytes"]:
            STATS["max_capacity_observed_bytes"] = metrics["max_message_bytes"]

        metrics["encoded_png_bytes"] = len(encoded_bytes)

        return jsonify(
            {
                "encoded_image_data_url": "data:image/png;base64,"
                + base64.b64encode(encoded_bytes).decode("ascii"),
                "original_image_data_url": f"data:{orig_mime};base64,"
                + base64.b64encode(original_bytes).decode("ascii"),
                "metrics": metrics,
                "stats": STATS,
            }
        )
    except ValueError as exc:
        return jsonify({"error": str(exc)}), 400
    except Exception:
        return jsonify({"error": "Encoding failed due to malformed image data."}), 400
    finally:
        if temp_input is not None:
            temp_input.unlink(missing_ok=True)
        if temp_output is not None:
            temp_output.unlink(missing_ok=True)


@app.post("/api/decode")
def api_decode():
    temp_input: Path | None = None
    try:
        temp_input = _save_uploaded_image(allow_jpeg=True)
        password = request.form.get("password", "")

        result = decode_image_file(temp_input, password)
        STATS["total_decoded"] += 1

        return jsonify({"result": result, "stats": STATS})
    except ValueError as exc:
        return jsonify({"error": str(exc)}), 400
    except Exception:
        return jsonify({"error": "Decoding failed due to malformed image data."}), 400
    finally:
        if temp_input is not None:
            temp_input.unlink(missing_ok=True)


if __name__ == "__main__":
    _cleanup_stale_uploads()
    port = int(os.environ.get("PORT", "5000"))
    app.run(host="127.0.0.1", port=port, debug=False)
