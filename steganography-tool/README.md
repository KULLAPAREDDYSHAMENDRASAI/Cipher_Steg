# CipherSteg — LSB Image Steganography Tool

CipherSteg is a cybersecurity utility for hiding encrypted text messages inside lossless images (`PNG` and `BMP`) using Least Significant Bit (LSB) embedding paired with **AES-256-GCM** authenticated encryption and **PBKDF2-HMAC-SHA256** key derivation.

## Features

- **Encode & Encrypt**: Embed UTF-8 secret messages inside PNG or BMP carrier images and export a lossless PNG output.
- **Decode & Verify**: Extract hidden payloads and verify password authenticity via AES-GCM authentication tags.
- **Real-Time Capacity Analysis**: Computes exact pixel channel capacity minus the 53-byte binary header/crypto overhead before encoding.
- **Visual Comparison & Metrics**: Side-by-side comparison plus PSNR, MSE, and modified-bit percentage telemetry.
- **Ephemeral Security**: Random 16-byte salt and 12-byte nonce per run, UUID temporary filenames, immediate upload cleanup, and zero password/message logging.

## Technology Stack

- **Backend**: Python 3.11+, Flask, Werkzeug
- **Image Processing**: Pillow (PIL), NumPy
- **Cryptography**: `cryptography` (`AESGCM`, `PBKDF2HMAC` with SHA-256, 200,000 iterations)
- **Frontend**: HTML5, CSS3, Vanilla JavaScript

## How LSB Steganography Works

Each pixel in an RGB image has three 8-bit channels (Red, Green, Blue), providing 3 least significant bits per pixel. Flipping a channel's LSB alters its brightness by at most `±1` out of `255`, making the change visually indistinguishable.

Payload bits are serialized **MSB-first** across sequential `R -> G -> B` channels using this binary frame:

```text
[ MAGIC HEADER: "STEG" (4B) | VERSION: 1 (1B) | PAYLOAD LENGTH (4B) | SALT (16B) | NONCE (12B) | AES-256-GCM CIPHERTEXT + 16B TAG ]
```

## How AES-256-GCM Encryption Works

1. A fresh 16-byte random salt and 12-byte random nonce are generated using `os.urandom`.
2. PBKDF2-HMAC-SHA256 (200,000 iterations) derives a 256-bit key from the user's password and salt.
3. AES-256-GCM encrypts the plaintext and appends a 16-byte authentication tag.
4. During decoding, an incorrect password or altered pixel bit fails GCM tag verification cleanly.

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

## Limitations

- Lossy recompression (such as converting the encoded PNG to JPEG or sharing through platforms that resize/recompress photos) destroys LSB bits.
- Maximum capacity is strictly bounded by `(width * height * 3) // 8 - 53` bytes.

## Future Enhancements

- Optional randomized pixel traversal seeded by a key-derived PRNG.
- Multi-bit LSB mode (2-LSB) with adaptive edge-region masking.
- Support for embedding arbitrary encrypted binary files in addition to UTF-8 text.
