import { PNG } from 'pngjs';

export type SupportedFormat = 'PNG' | 'BMP';

export interface DecodedImage {
  width: number;
  height: number;
  rgba: Uint8Array;
  format: SupportedFormat;
}

const MAX_DIMENSION = 20_000;
const MAX_PIXELS = 100_000_000;

function isPngSignature(buf: Buffer): boolean {
  if (buf.length < 8) return false;
  return (
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  );
}

function isBmpSignature(buf: Buffer): boolean {
  return buf.length >= 26 && buf[0] === 0x42 && buf[1] === 0x4d;
}

function decodeBmp(buf: Buffer): DecodedImage {
  if (buf.length < 54) {
    throw new Error('Malformed BMP file: header is truncated.');
  }

  const pixelOffset = buf.readUInt32LE(10);
  const dibHeaderSize = buf.readUInt32LE(14);
  if (dibHeaderSize < 40) {
    throw new Error('Unsupported BMP header version. Use standard 24-bit or 32-bit Windows BMP.');
  }

  const width = buf.readInt32LE(18);
  const rawHeight = buf.readInt32LE(22);
  const planes = buf.readUInt16LE(26);
  const bitsPerPixel = buf.readUInt16LE(28);
  const compression = buf.readUInt32LE(30);

  if (planes !== 1) {
    throw new Error('Malformed BMP file: invalid color plane count.');
  }
  if (compression !== 0 && compression !== 3) {
    throw new Error('Compressed BMP files are not supported. Save as uncompressed 24-bit or 32-bit BMP.');
  }
  if (bitsPerPixel !== 24 && bitsPerPixel !== 32) {
    throw new Error(`Unsupported BMP bit depth (${bitsPerPixel}-bit). Use 24-bit or 32-bit BMP.`);
  }

  const absHeight = Math.abs(rawHeight);
  if (width <= 0 || absHeight <= 0 || width > MAX_DIMENSION || absHeight > MAX_DIMENSION) {
    throw new Error('Image dimensions are invalid or exceed processing limits.');
  }
  if (width * absHeight > MAX_PIXELS) {
    throw new Error('Image resolution exceeds 40 megapixels.');
  }

  const bytesPerPixel = bitsPerPixel / 8;
  const rowStride = Math.floor((width * bitsPerPixel + 31) / 32) * 4;
  const requiredDataEnd = pixelOffset + rowStride * absHeight;
  if (pixelOffset < 14 + dibHeaderSize || requiredDataEnd > buf.length) {
    throw new Error('Malformed BMP file: pixel buffer is truncated.');
  }

  const rgba = new Uint8Array(width * absHeight * 4);
  const topDown = rawHeight < 0;

  for (let y = 0; y < absHeight; y++) {
    const srcRow = topDown ? y : absHeight - 1 - y;
    const rowStart = pixelOffset + srcRow * rowStride;
    for (let x = 0; x < width; x++) {
      const srcIdx = rowStart + x * bytesPerPixel;
      const dstIdx = (y * width + x) * 4;
      rgba[dstIdx] = buf[srcIdx + 2]; // R
      rgba[dstIdx + 1] = buf[srcIdx + 1]; // G
      rgba[dstIdx + 2] = buf[srcIdx]; // B
      rgba[dstIdx + 3] = bytesPerPixel === 4 ? buf[srcIdx + 3] : 255; // A
    }
  }

  return { width, height: absHeight, rgba, format: 'BMP' };
}

export function decodeImageBuffer(buf: Buffer): DecodedImage {
  if (!Buffer.isBuffer(buf) || buf.length < 16) {
    throw new Error('Uploaded file is empty or too small to be a valid image.');
  }

  if (isPngSignature(buf)) {
    let parsed: PNG;
    try {
      parsed = PNG.sync.read(buf);
    } catch {
      throw new Error('Corrupted or unreadable PNG image.');
    }

    if (
      parsed.width <= 0 ||
      parsed.height <= 0 ||
      parsed.width > MAX_DIMENSION ||
      parsed.height > MAX_DIMENSION ||
      parsed.width * parsed.height > MAX_PIXELS
    ) {
      throw new Error('PNG dimensions are invalid or exceed processing limits.');
    }

    return {
      width: parsed.width,
      height: parsed.height,
      rgba: new Uint8Array(parsed.data),
      format: 'PNG',
    };
  }

  if (isBmpSignature(buf)) {
    return decodeBmp(buf);
  }

  throw new Error('Unsupported image format. Please upload a lossless PNG or uncompressed BMP file.');
}

export function encodeLosslessPng(width: number, height: number, rgba: Uint8Array): Buffer {
  const png = new PNG({
    width,
    height,
    colorType: 6,
    inputColorType: 6,
    bitDepth: 8,
  });
  png.data = Buffer.from(rgba);
  return PNG.sync.write(png, { colorType: 6 });
}
