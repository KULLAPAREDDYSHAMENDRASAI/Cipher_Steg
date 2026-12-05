import { inflate } from 'pako';

export interface UniversalExtractionMatch {
  message: string;
  detectedFormat: string;
}

const DELIMITERS = [
  '$t3g0',
  '#####',
  '=====',
  '###END###',
  '$$END$$',
  '<END>',
  '[END]',
  '[EOF]',
];

const IGNORED_PNG_TEXT_KEYS = new Set([
  'software',
  'creation time',
  'source',
  'dpi',
  'xml:com.adobe.xmp',
]);

const utf8Decoder = new TextDecoder('utf-8', { fatal: true });
const latinDecoder = new TextDecoder('latin1');

function isCleanPrintableText(
  text: string,
  minLength: number,
  requireHighAsciiRatio: boolean,
): boolean {
  if (text.length < minLength) return false;
  if (text.includes('\uFFFD')) return false;

  let asciiPrintableCount = 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code < 0x20 && code !== 9 && code !== 10 && code !== 13) {
      return false;
    }
    if (code === 0x7f || (code >= 0x80 && code <= 0x9f)) {
      return false;
    }
    if ((code >= 0x20 && code <= 0x7e) || code === 9 || code === 10 || code === 13) {
      asciiPrintableCount++;
    }
  }

  if (requireHighAsciiRatio) {
    if (asciiPrintableCount / text.length < 0.8) return false;
  }

  return text.trim().length > 0;
}

function decodeUtf8Strict(bytes: Uint8Array): string | null {
  try {
    return utf8Decoder.decode(bytes);
  } catch {
    return null;
  }
}

function trimNullPadding(bytes: Uint8Array): Uint8Array {
  let start = 0;
  let end = bytes.length;
  while (
    start < end &&
    (bytes[start] === 0 || bytes[start] === 0x0a || bytes[start] === 0x0d)
  ) {
    start++;
  }
  while (
    end > start &&
    (bytes[end - 1] === 0 || bytes[end - 1] === 0x0a || bytes[end - 1] === 0x0d)
  ) {
    end--;
  }
  return bytes.subarray(start, end);
}

function extractByteStream(
  rgba: Uint8Array,
  includeAlpha: boolean,
  lsbFirst: boolean,
  maxBytes: number,
): Uint8Array {
  const totalChannels = includeAlpha ? rgba.length : (rgba.length / 4) * 3;
  const availableBytes = Math.min(maxBytes, Math.floor(totalChannels / 8));
  const out = new Uint8Array(availableBytes);

  let channelCursor = 0;
  const nextBit = (): number => {
    if (includeAlpha) {
      return rgba[channelCursor++] & 1;
    }
    const pixelIdx = Math.floor(channelCursor / 3);
    const rgbOffset = channelCursor % 3;
    channelCursor++;
    return rgba[pixelIdx * 4 + rgbOffset] & 1;
  };

  for (let b = 0; b < availableBytes; b++) {
    let value = 0;
    if (lsbFirst) {
      for (let bit = 0; bit < 8; bit++) {
        value |= nextBit() << bit;
      }
    } else {
      for (let bit = 0; bit < 8; bit++) {
        value = (value << 1) | nextBit();
      }
    }
    out[b] = value;
  }

  return out;
}

function tryParseByteStream(
  bytes: Uint8Array,
  channelLabel: string,
): UniversalExtractionMatch | null {
  if (bytes.length < 4) return null;

  // 1. Check stegano.lsb length-prefixed format: "<length>:<message>"
  const headerPreview = latinDecoder.decode(bytes.subarray(0, Math.min(16, bytes.length)));
  const steganoMatch = /^(\d{1,6}):/.exec(headerPreview);
  if (steganoMatch) {
    const declaredLen = Number.parseInt(steganoMatch[1], 10);
    const prefixLen = steganoMatch[0].length;
    if (declaredLen >= 1 && prefixLen + declaredLen <= bytes.length) {
      const slice = bytes.subarray(prefixLen, prefixLen + declaredLen);
      const decoded = decodeUtf8Strict(slice);
      if (decoded && isCleanPrintableText(decoded, 1, true)) {
        return {
          message: decoded,
          detectedFormat: `${channelLabel} (length-prefixed)`,
        };
      }
    }
  }

  // 2. Check 32-bit big-endian or little-endian length prefix
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (const littleEndian of [false, true]) {
    const len32 = view.getUint32(0, littleEndian);
    if (len32 >= 4 && len32 <= bytes.length - 4 && len32 <= 100_000) {
      const slice = bytes.subarray(4, 4 + len32);
      const decoded = decodeUtf8Strict(slice);
      if (decoded && isCleanPrintableText(decoded, 4, true)) {
        return {
          message: decoded,
          detectedFormat: `${channelLabel} (${littleEndian ? '32-bit LE' : '32-bit BE'} length)`,
        };
      }
    }
  }

  // 3. Check common steganography delimiters before null scan
  const scanLimit = Math.min(bytes.length, 32_768);
  const latinPreview = latinDecoder.decode(bytes.subarray(0, scanLimit));
  for (const delim of DELIMITERS) {
    const idx = latinPreview.indexOf(delim);
    if (idx >= 1 && idx <= 32_000) {
      const slice = bytes.subarray(0, idx);
      const decoded = decodeUtf8Strict(slice);
      if (decoded && isCleanPrintableText(decoded, 1, true)) {
        return {
          message: decoded,
          detectedFormat: `${channelLabel} (${delim} delimiter)`,
        };
      }
    }
  }

  // 4. Check null-terminated ASCII/UTF-8 string
  const nullIndex = bytes.indexOf(0);
  if (nullIndex >= 4) {
    const slice = bytes.subarray(0, nullIndex);
    const decoded = decodeUtf8Strict(slice);
    if (decoded && isCleanPrintableText(decoded, 4, true)) {
      return {
        message: decoded,
        detectedFormat: `${channelLabel} (null-terminated)`,
      };
    }
  }

  return null;
}

export function tryUniversalLsbDecode(rgba: Uint8Array): UniversalExtractionMatch | null {
  const maxBytesToScan = 65_536;
  const profiles: { includeAlpha: boolean; lsbFirst: boolean; label: string }[] = [
    { includeAlpha: false, lsbFirst: false, label: 'RGB LSB' },
    { includeAlpha: true, lsbFirst: false, label: 'RGBA LSB' },
    { includeAlpha: false, lsbFirst: true, label: 'RGB LSB (bit-reversed)' },
    { includeAlpha: true, lsbFirst: true, label: 'RGBA LSB (bit-reversed)' },
  ];

  for (const profile of profiles) {
    const bytes = extractByteStream(
      rgba,
      profile.includeAlpha,
      profile.lsbFirst,
      maxBytesToScan,
    );
    const match = tryParseByteStream(bytes, profile.label);
    if (match) {
      return match;
    }
  }

  return null;
}

export function tryExtractPngMetadataOrTrailing(
  buf: Uint8Array,
): UniversalExtractionMatch | null {
  if (buf.length < 16) return null;
  const isPng =
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a;
  if (!isPng) return null;

  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const textEntries: string[] = [];
  let offset = 8;
  let iendEndOffset = -1;

  while (offset + 12 <= buf.length) {
    const length = view.getUint32(offset, false);
    const type = latinDecoder.decode(buf.subarray(offset + 4, offset + 8));
    const dataStart = offset + 8;
    const dataEnd = dataStart + length;
    if (dataEnd + 4 > buf.length) break;

    const chunkData = buf.subarray(dataStart, dataEnd);
    if (type === 'tEXt') {
      const sep = chunkData.indexOf(0);
      if (sep > 0) {
        const key = latinDecoder.decode(chunkData.subarray(0, sep)).trim();
        const value = decodeUtf8Strict(chunkData.subarray(sep + 1))?.trim() ?? '';
        if (
          value &&
          !IGNORED_PNG_TEXT_KEYS.has(key.toLowerCase()) &&
          isCleanPrintableText(value, 1, false)
        ) {
          textEntries.push(`${key}: ${value}`);
        }
      }
    } else if (type === 'zTXt') {
      const sep = chunkData.indexOf(0);
      if (sep > 0 && sep + 2 < chunkData.length) {
        const key = latinDecoder.decode(chunkData.subarray(0, sep)).trim();
        try {
          const inflatedBytes = inflate(chunkData.subarray(sep + 2));
          const inflated = (decodeUtf8Strict(inflatedBytes) ?? '').trim();
          if (
            inflated &&
            !IGNORED_PNG_TEXT_KEYS.has(key.toLowerCase()) &&
            isCleanPrintableText(inflated, 1, false)
          ) {
            textEntries.push(`${key}: ${inflated}`);
          }
        } catch {
          // Ignore malformed compressed chunk
        }
      }
    } else if (type === 'iTXt') {
      const sep = chunkData.indexOf(0);
      if (sep > 0 && sep + 5 < chunkData.length) {
        const key = latinDecoder.decode(chunkData.subarray(0, sep)).trim();
        const compressedFlag = chunkData[sep + 1];
        const cursor = sep + 3;
        const langEnd = chunkData.indexOf(0, cursor);
        if (langEnd !== -1) {
          const transEnd = chunkData.indexOf(0, langEnd + 1);
          if (transEnd !== -1) {
            const rawText = chunkData.subarray(transEnd + 1);
            try {
              const textBytes =
                compressedFlag === 1 ? inflate(rawText) : rawText;
              const textVal = (decodeUtf8Strict(textBytes) ?? '').trim();
              if (
                textVal &&
                !IGNORED_PNG_TEXT_KEYS.has(key.toLowerCase()) &&
                isCleanPrintableText(textVal, 1, false)
              ) {
                textEntries.push(`${key}: ${textVal}`);
              }
            } catch {
              // Ignore malformed iTXt
            }
          }
        }
      }
    } else if (type === 'IEND') {
      iendEndOffset = dataEnd + 4;
      break;
    }

    offset = dataEnd + 4;
  }

  if (iendEndOffset > 0 && iendEndOffset < buf.length) {
    const trailing = trimNullPadding(buf.subarray(iendEndOffset));
    const decoded = decodeUtf8Strict(trailing);
    if (decoded && isCleanPrintableText(decoded, 2, true)) {
      return {
        message: decoded,
        detectedFormat: 'PNG trailing payload (after IEND)',
      };
    }
  }

  if (textEntries.length > 0) {
    return {
      message: textEntries.join('\n'),
      detectedFormat: 'PNG metadata text chunk',
    };
  }

  return null;
}

export function tryExtractBmpTrailing(buf: Uint8Array): UniversalExtractionMatch | null {
  if (buf.length < 54 || buf[0] !== 0x42 || buf[1] !== 0x4d) return null;
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const pixelOffset = view.getUint32(10, true);
  const width = view.getInt32(18, true);
  const rawHeight = view.getInt32(22, true);
  const bpp = view.getUint16(28, true);
  const absHeight = Math.abs(rawHeight);
  const rowStride = Math.floor((width * bpp + 31) / 32) * 4;
  const expectedEnd = pixelOffset + rowStride * absHeight;
  if (expectedEnd > 54 && expectedEnd < buf.length) {
    const trailing = trimNullPadding(buf.subarray(expectedEnd));
    const decoded = decodeUtf8Strict(trailing);
    if (decoded && isCleanPrintableText(decoded, 2, true)) {
      return {
        message: decoded,
        detectedFormat: 'BMP trailing payload',
      };
    }
  }
  return null;
}

export function tryExtractJpegHiddenText(buf: Uint8Array): UniversalExtractionMatch | null {
  if (buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) return null;

  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  let offset = 2;
  const comments: string[] = [];
  let eoiEnd = -1;

  while (offset + 4 <= buf.length) {
    if (buf[offset] !== 0xff) break;
    while (offset < buf.length && buf[offset] === 0xff) offset++;
    if (offset >= buf.length) break;
    const marker = buf[offset++];

    if (marker === 0xd9) {
      eoiEnd = offset;
      break;
    }
    if (marker === 0xda) {
      for (let i = offset; i < buf.length - 1; i++) {
        if (buf[i] === 0xff && buf[i + 1] === 0xd9) {
          eoiEnd = i + 2;
          break;
        }
      }
      break;
    }
    if (marker === 0x00 || (marker >= 0xd0 && marker <= 0xd7)) {
      continue;
    }
    if (offset + 2 > buf.length) break;
    const segLen = view.getUint16(offset, false);
    if (segLen < 2 || offset + segLen > buf.length) break;

    if (marker === 0xfe) {
      const commentBytes = trimNullPadding(buf.subarray(offset + 2, offset + segLen));
      const decoded = decodeUtf8Strict(commentBytes);
      if (decoded && isCleanPrintableText(decoded, 1, false)) {
        comments.push(decoded);
      }
    }

    offset += segLen;
  }

  if (eoiEnd > 0 && eoiEnd < buf.length) {
    const trailing = trimNullPadding(buf.subarray(eoiEnd));
    const decoded = decodeUtf8Strict(trailing);
    if (decoded && isCleanPrintableText(decoded, 2, true)) {
      return {
        message: decoded,
        detectedFormat: 'JPEG trailing payload (after EOI)',
      };
    }
  }

  if (comments.length > 0) {
    return {
      message: comments.join('\n'),
      detectedFormat: 'JPEG comment marker',
    };
  }

  return null;
}
