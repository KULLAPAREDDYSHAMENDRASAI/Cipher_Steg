# CipherSteg — Image Steganography Tool

CipherSteg is a full-stack image steganography web application for hiding text messages inside lossless images (`PNG`, `BMP`) and extracting hidden messages from encoded images (`PNG`, `BMP`, `JPEG` metadata/trailing). It supports passwordless encoding and decoding out of the box, optional password-based encryption, real-time capacity calculation, original-vs-encoded visual comparison, and lossless PNG downloads up to **50 MB**.

---

## How It Works

### 1. Encoding Workflow

1. **Image Inspection & Validation**: Uploaded files (`PNG` or `BMP`, up to 50 MB) are validated by their binary file signatures (`89 50 4E 47` for PNG, `42 4D` for uncompressed 24-bit/32-bit BMP).
2. **Capacity Calculation**: Each RGB pixel provides 3 color channels (`R`, `G`, `B`) capable of storing 1 bit per channel (`floor((width * height * 3) / 8)` total bytes), minus the binary frame overhead (`10` bytes passwordless, `54` bytes with optional password).
3. **Payload Framing & Optional Encryption**:
   - **Without Password (`FLAG_PLAIN = 0x00`)**: Packs `[ "STEG" (4B) | Version 2 (1B) | 0x00 (1B) | Length (4B uint32 BE) | UTF-8 Message ]`.
   - **With Optional Password (`FLAG_ENCRYPTED = 0x01`)**: Generates a fresh 16-byte random salt and 12-byte random nonce, derives a 256-bit key via **PBKDF2-HMAC-SHA256** (200,000 iterations), and encrypts the message with **AES-256-GCM** (16-byte authentication tag).
4. **LSB Embedding & PNG Output**: Serializes the packet **MSB-first** into the least significant bits of sequential `R -> G -> B` pixel channels (preserving any alpha channel untouched) and writes a lossless PNG.
5. **Visual Comparison**: Computes Peak Signal-to-Noise Ratio (**PSNR**), Mean Squared Error (**MSE**), and modified-bit percentage, rendered in side-by-side and interactive split-slider views.

### 2. Universal Decoding Workflow

When an image is uploaded to **Decode Image** (no password required unless the sender locked it), the decoder checks multiple strategies in sequence:

1. **Native CipherSteg Frame (`STEG` v1 & v2)**: Detects the `"STEG"` magic header and extracts passwordless messages immediately, or prompts for/verifies the password via AES-256-GCM when encrypted.
2. **Universal External LSB Formats**: Scans `RGB` and `RGBA` channels in both `MSB-first` and `LSB-first` bit orders for:
   - Length-prefixed `stegano.lsb` strings (`<length>:<message>`)
   - 32-bit big-endian / little-endian length-prefixed UTF-8 strings
   - Delimiter-terminated payloads (`$t3g0`, `#####`, `=====`, `###END###`, `$$END$$`, `<END>`, `[END]`, `[EOF]`)
   - Null-terminated (`\0`) printable UTF-8 strings
3. **Container Metadata & Trailing Payloads**: Inspects PNG text chunks (`tEXt`, `zTXt`, `iTXt`), bytes appended after PNG `IEND` or BMP pixel data, and JPEG comment markers (`FF FE`) or trailing data after `EOI` (`FF D9`).

### 3. Security & Privacy Controls

- **Ephemeral Uploads**: Uploaded images are assigned random `UUID` temporary filenames inside `uploads/` and deleted immediately after each request completes.
- **Zero Credential Persistence**: Passwords and plaintext messages are never logged or stored on disk.
- **Strict Input Bounds**: Validates binary image headers, pixel dimensions, compressed BMP restrictions, and message capacity before processing.

---

## Technologies Used

### Live Web Application (Node.js + React)

- **Frontend**: React 19, TypeScript, Vite, Tailwind CSS v4, Lucide React icons
- **Backend**: Node.js 22+, Express 4, Multer (multipart uploads up to 50 MB)
- **Image Processing**: `pngjs` (lossless PNG encoding/decoding) + custom binary BMP 24-bit/32-bit parser and PNG/JPEG chunk inspector
- **Cryptography**: Node.js built-in `node:crypto` (`AES-256-GCM`, `PBKDF2-HMAC-SHA256`, CSPRNG `randomBytes`)

### Standalone Local Package (`steganography-tool/`)

- **Backend**: Python 3.11+, Flask 3, Werkzeug
- **Image Processing**: Pillow (`PIL`), NumPy
- **Cryptography**: `cryptography` (`AESGCM`, `PBKDF2HMAC`)
- **Frontend**: HTML5, CSS3, Vanilla JavaScript, Jinja2 templates

---

## Running Locally

### Web Application (Node.js)

```bash
npm install
npm run dev
```

Open `http://localhost:3000`.

### Python + Flask Package (Windows 11)

```powershell
cd steganography-tool
python -m venv venv
venv\Scripts\activate
pip install -r requirements.txt
python app.py
```

Open `http://127.0.0.1:5000`.
