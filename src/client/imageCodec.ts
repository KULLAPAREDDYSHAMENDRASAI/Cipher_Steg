import {
  convertIndexedToRgb,
  decode as decodePng,
  encode as encodePng,
} from 'fast-png';

export type SupportedFormat = 'PNG' | 'BMP';

export interface DecodedImage {
  width: number;
  height: number;
  rgba: Uint8Array;
  format: SupportedFormat;
}

const MAX_DIMENSION = 20_000;
const MAX_PIXELS = 100_000_000;

function isPngSignature(buf: Uint8Array): boolean {
  return (
    buf.length >= 8 &&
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

function isBmpSignature(buf: Uint8Array): boolean {
  return buf.length >= 26 && buf[0] === 0x42 && buf[1] === 0x4d;
}

function decodeBmp(buf: Uint8Array): DecodedImage {
  if (buf.length < 54) {
    throw new Error('Malformed BMP file: header is truncated.');
  }

  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const pixelOffset = view.getUint32(10, true);
  const dibHeaderSize = view.getUint32(14, true);
  if (dibHeaderSize < 40) {
    throw new Error(
      'Unsupported BMP header version. Use standard 24-bit or 32-bit Windows BMP.',
    );
  }

  const width = view.getInt32(18, true);
  const rawHeight = view.getInt32(22, true);
  const planes = view.getUint16(26, true);
  const bitsPerPixel = view.getUint16(28, true);
  const compression = view.getUint32(30, true);

  if (planes !== 1) {
    throw new Error('Malformed BMP file: invalid color plane count.');
  }
  if (compression !== 0 && compression !== 3) {
    throw new Error(
      'Compressed BMP files are not supported. Save as uncompressed 24-bit or 32-bit BMP.',
    );
  }
  if (bitsPerPixel !== 24 && bitsPerPixel !== 32) {
    throw new Error(
      `Unsupported BMP bit depth (${bitsPerPixel}-bit). Use 24-bit or 32-bit BMP.`,
    );
  }

  const absHeight = Math.abs(rawHeight);
  if (width <= 0 || absHeight <= 0 || width > MAX_DIMENSION || absHeight > MAX_DIMENSION) {
    throw new Error('Image dimensions are invalid or exceed processing limits.');
  }
  if (width * absHeight > MAX_PIXELS) {
    throw new Error('Image resolution exceeds 100 megapixels.');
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
      rgba[dstIdx] = buf[srcIdx + 2];
      rgba[dstIdx + 1] = buf[srcIdx + 1];
      rgba[dstIdx + 2] = buf[srcIdx];
      rgba[dstIdx + 3] = bytesPerPixel === 4 ? buf[srcIdx + 3] : 255;
    }
  }

  return { width, height: absHeight, rgba, format: 'BMP' };
}

function normalizePngToRgba(buf: Uint8Array): DecodedImage {
  let parsed;
  try {
    parsed = decodePng(buf);
  } catch {
    throw new Error('Corrupted or unreadable PNG image.');
  }

  const { width, height, depth } = parsed;
  if (
    width <= 0 ||
    height <= 0 ||
    width > MAX_DIMENSION ||
    height > MAX_DIMENSION ||
    width * height > MAX_PIXELS
  ) {
    throw new Error('PNG dimensions are invalid or exceed processing limits.');
  }

  const totalPixels = width * height;

  if (parsed.palette) {
    const rgb = convertIndexedToRgb(parsed);
    const rgba = new Uint8Array(totalPixels * 4);
    const trns = parsed.transparency;
    for (let i = 0; i < totalPixels; i++) {
      rgba[i * 4] = rgb[i * 3];
      rgba[i * 4 + 1] = rgb[i * 3 + 1];
      rgba[i * 4 + 2] = rgb[i * 3 + 2];
      if (trns && parsed.data[i] < trns.length) {
        rgba[i * 4 + 3] = trns[parsed.data[i]];
      } else {
        rgba[i * 4 + 3] = 255;
      }
    }
    return { width, height, rgba, format: 'PNG' };
  }

  const channels = parsed.channels;
  const src = parsed.data;
  const shift = depth === 16 ? 8 : 0;
  const scale = depth < 8 ? 255 / ((1 << depth) - 1) : 1;
  const readVal = (idx: number): number => {
    const raw = src[idx];
    if (shift > 0) return raw >> shift;
    if (scale !== 1) return Math.round(raw * scale);
    return raw;
  };

  if (channels === 4 && depth === 8 && src instanceof Uint8Array) {
    return { width, height, rgba: new Uint8Array(src), format: 'PNG' };
  }

  const rgba = new Uint8Array(totalPixels * 4);
  for (let i = 0; i < totalPixels; i++) {
    const s = i * channels;
    const d = i * 4;
    if (channels === 1) {
      const g = readVal(s);
      rgba[d] = g;
      rgba[d + 1] = g;
      rgba[d + 2] = g;
      rgba[d + 3] = 255;
    } else if (channels === 2) {
      const g = readVal(s);
      rgba[d] = g;
      rgba[d + 1] = g;
      rgba[d + 2] = g;
      rgba[d + 3] = readVal(s + 1);
    } else if (channels === 3) {
      rgba[d] = readVal(s);
      rgba[d + 1] = readVal(s + 1);
      rgba[d + 2] = readVal(s + 2);
      rgba[d + 3] = 255;
    } else {
      rgba[d] = readVal(s);
      rgba[d + 1] = readVal(s + 1);
      rgba[d + 2] = readVal(s + 2);
      rgba[d + 3] = readVal(s + 3);
    }
  }

  return { width, height, rgba, format: 'PNG' };
}

export function decodeImageBytes(buf: Uint8Array): DecodedImage {
  if (!buf || buf.length < 16) {
    throw new Error('Selected file is empty or too small to be a valid image.');
  }

  if (isPngSignature(buf)) {
    return normalizePngToRgba(buf);
  }

  if (isBmpSignature(buf)) {
    return decodeBmp(buf);
  }

  throw new Error(
    'Unsupported image format. Please select a lossless PNG or uncompressed BMP file.',
  );
}

export function encodeLosslessPngBytes(
  width: number,
  height: number,
  rgba: Uint8Array,
): Uint8Array {
  return encodePng({
    width,
    height,
    data: rgba,
    depth: 8,
    channels: 4,
  });
}
