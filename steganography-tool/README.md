# CipherSteg — Python + Flask Image Steganography Tool

CipherSteg is a steganography application for hiding UTF-8 messages inside lossless images (`PNG` and `BMP`) and extracting hidden messages from images created in CipherSteg or external steganography tools. It supports passwordless encoding/decoding out of the box, optional **AES-256-GCM** encryption with **PBKDF2-HMAC-SHA256** key derivation, real-time capacity checks, and uploads up to **50 MB**.

## How It Works

1. **Capacity Inspection**: Validates uploaded `PNG`/`BMP` images and calculates capacity as `(width * height * 3) // 8` bytes minus header overhead (`10` bytes passwordless, `54` bytes with optional password).
2. **Encoding**:
   - Without a password, frames the UTF-8 message with `["STEG" | version=2 | flags=0x00 | length]`.
   - With an optional password, derives a 256-bit key via PBKDF2-HMAC-SHA256 (200,000 iterations, random 16B salt) and encrypts using AES-256-GCM (random 12B nonce + 16B tag).
   - Embeds bits **MSB-first** into sequential `R -> G -> B` LSB channels and saves a lossless PNG.
3. **Universal Decoding**:
   - Automatically detects native `STEG` frames (v1 & v2).
   - Falls back to universal `RGB`/`RGBA` (`MSB-first` & `LSB-first`) extraction for length-prefixed (`<len>:<msg>`, 32-bit BE/LE), delimiter-terminated (`$t3g0`, `#####`, `=====`, `<END>`), and null-terminated payloads, plus PNG text chunks / trailing data and JPEG comments / trailing payloads.

## Technologies Used

- **Backend**: Python 3.11+, Flask, Werkzeug
- **Image Processing**: Pillow (`PIL`), NumPy
- **Cryptography**: `cryptography` (`AESGCM`, `PBKDF2HMAC` with SHA-256)
- **Frontend**: HTML5, CSS3, Vanilla JavaScript, Jinja2

## Installation & Running on Windows 11

```powershell
cd steganography-tool
python -m venv venv
venv\Scripts\activate
pip install -r requirements.txt
python app.py
```

Open `http://127.0.0.1:5000` in your browser.

## Running Unit Tests

```powershell
python -m unittest discover -s tests -v
```
