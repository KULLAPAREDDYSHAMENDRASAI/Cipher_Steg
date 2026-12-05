import {
  FLAG_ENCRYPTED,
  FLAG_PLAIN,
  FORMAT_VERSION_V1,
  FORMAT_VERSION_V2,
  HEADER_SIZE_V1,
  HEADER_SIZE_V2,
  MAGIC_HEADER,
  MIN_ENCRYPTED_PAYLOAD_LENGTH,
  OVERHEAD_PLAIN_BYTES,
  decryptPayload,
  encodePayloadPacket,
} from './encryption.ts';
import { decodeImageBuffer, encodeLosslessPng } from './imageCodec.ts';
import type { SupportedFormat } from './imageCodec.ts';
import {
  tryExtractBmpTrailing,
  tryExtractJpegHiddenText,
  tryExtractPngMetadataOrTrailing,
  tryUniversalLsbDecode,
} from './universalDecoder.ts';

export interface ImageCapacityInfo {
  width: number;
  height: number;
  format: SupportedFormat;
  totalPixels: number;
  totalChannels: number;
  totalCapacityBytes: number;
  overheadBytes: number;
  maxMessageBytes: number;
}

export interface EncodeResult {
  encodedPng: Buffer;
  originalPng: Buffer;
  width: number;
  height: number;
  inputFormat: SupportedFormat;
  totalCapacityBytes: number;
  maxMessageBytes: number;
  messageBytes: number;
  packetBytes: number;
  bitsEmbedded: number;
  bitsModified: number;
  totalChannels: number;
  modificationRatePercent: number;
  mse: number;
  psnrDb: number;
  passwordProtected: boolean;
}

export interface DecodeResult {
  message: string;
  width: number;
  height: number;
  inputFormat: string;
  payloadBytes: number;
  messageBytes: number;
  passwordProtected: boolean;
  detectedFormat: string;
}

export class PasswordRequiredError extends Error {
  code = 'PASSWORD_REQUIRED';
  constructor(message: string) {
    super(message);
    this.name = 'PasswordRequiredError';
  }
}

export function computeCapacity(width: number, height: number): {
  totalPixels: number;
  totalChannels: number;
  totalCapacityBytes: number;
  maxMessageBytes: number;
} {
  const totalPixels = width * height;
  const totalChannels = totalPixels * 3;
  const totalCapacityBytes = Math.floor(totalChannels / 8);
  const maxMessageBytes = Math.max(0, totalCapacityBytes - OVERHEAD_PLAIN_BYTES);
  return { totalPixels, totalChannels, totalCapacityBytes, maxMessageBytes };
}

export function inspectImage(imageBuffer: Buffer): ImageCapacityInfo {
  const decoded = decodeImageBuffer(imageBuffer);
  const cap = computeCapacity(decoded.width, decoded.height);
  return {
    width: decoded.width,
    height: decoded.height,
    format: decoded.format,
    totalPixels: cap.totalPixels,
    totalChannels: cap.totalChannels,
    totalCapacityBytes: cap.totalCapacityBytes,
    overheadBytes: OVERHEAD_PLAIN_BYTES,
    maxMessageBytes: cap.maxMessageBytes,
  };
}

function readBitFromRgba(rgba: Uint8Array, channelIndex: number): number {
  const pixelIndex = Math.floor(channelIndex / 3);
  const rgbOffset = channelIndex % 3;
  const rgbaIndex = pixelIndex * 4 + rgbOffset;
  return rgba[rgbaIndex] & 1;
}

function writeBitToRgba(rgba: Uint8Array, channelIndex: number, bit: number): boolean {
  const pixelIndex = Math.floor(channelIndex / 3);
  const rgbOffset = channelIndex % 3;
  const rgbaIndex = pixelIndex * 4 + rgbOffset;
  const oldVal = rgba[rgbaIndex];
  const newVal = (oldVal & 0xfe) | (bit & 1);
  rgba[rgbaIndex] = newVal;
  return oldVal !== newVal;
}

function extractBytesFromLsb(
  rgba: Uint8Array,
  startByteOffset: number,
  byteCount: number,
): Buffer {
  const out = Buffer.alloc(byteCount);
  const startBit = startByteOffset * 8;
  for (let b = 0; b < byteCount; b++) {
    let val = 0;
    const baseBit = startBit + b * 8;
    for (let bit = 0; bit < 8; bit++) {
      val = (val << 1) | readBitFromRgba(rgba, baseBit + bit);
    }
    out[b] = val;
  }
  return out;
}

export async function encodeStegoImage(
  imageBuffer: Buffer,
  message: string,
  password = '',
): Promise<EncodeResult> {
  const decoded = decodeImageBuffer(imageBuffer);
  const cap = computeCapacity(decoded.width, decoded.height);

  if (!message || message.length === 0) {
    throw new Error('Please enter a secret message to embed.');
  }

  const { packet, messageBytes, encrypted } = await encodePayloadPacket(message, password);
  if (packet.length > cap.totalCapacityBytes) {
    const overhead = packet.length - messageBytes;
    const availableForMessage = Math.max(0, cap.totalCapacityBytes - overhead);
    throw new Error(
      `Message exceeds image capacity: requires ${messageBytes} message bytes (+${overhead}B header), but this ${decoded.width}x${decoded.height} image holds at most ${availableForMessage} message bytes.`,
    );
  }

  const originalRgba = decoded.rgba;
  const stegoRgba = new Uint8Array(originalRgba);

  let bitsModified = 0;
  let channelIndex = 0;
  for (let byteIdx = 0; byteIdx < packet.length; byteIdx++) {
    const byteVal = packet[byteIdx];
    for (let bitShift = 7; bitShift >= 0; bitShift--) {
      const bit = (byteVal >> bitShift) & 1;
      if (writeBitToRgba(stegoRgba, channelIndex, bit)) {
        bitsModified++;
      }
      channelIndex++;
    }
  }

  const mse = bitsModified / cap.totalChannels;
  const psnrDb =
    mse === 0 ? 99.99 : Number((10 * Math.log10((255 * 255) / mse)).toFixed(2));
  const modificationRatePercent = Number(
    ((bitsModified / cap.totalChannels) * 100).toFixed(3),
  );

  const encodedPng = encodeLosslessPng(decoded.width, decoded.height, stegoRgba);
  const originalPng = encodeLosslessPng(decoded.width, decoded.height, originalRgba);

  return {
    encodedPng,
    originalPng,
    width: decoded.width,
    height: decoded.height,
    inputFormat: decoded.format,
    totalCapacityBytes: cap.totalCapacityBytes,
    maxMessageBytes: Math.max(0, cap.totalCapacityBytes - (packet.length - messageBytes)),
    messageBytes,
    packetBytes: packet.length,
    bitsEmbedded: packet.length * 8,
    bitsModified,
    totalChannels: cap.totalChannels,
    modificationRatePercent,
    mse: Number(mse.toFixed(6)),
    psnrDb,
    passwordProtected: encrypted,
  };
}

export async function decodeStegoImage(
  imageBuffer: Buffer,
  password = '',
): Promise<DecodeResult> {
  // Handle JPEG metadata / comment / trailing payloads
  if (
    Buffer.isBuffer(imageBuffer) &&
    imageBuffer.length >= 4 &&
    imageBuffer[0] === 0xff &&
    imageBuffer[1] === 0xd8
  ) {
    const jpegMatch = tryExtractJpegHiddenText(imageBuffer);
    if (jpegMatch) {
      const msgBytes = Buffer.byteLength(jpegMatch.message, 'utf8');
      return {
        message: jpegMatch.message,
        width: 0,
        height: 0,
        inputFormat: 'JPEG',
        payloadBytes: msgBytes,
        messageBytes: msgBytes,
        passwordProtected: false,
        detectedFormat: jpegMatch.detectedFormat,
      };
    }
    throw new Error('No hidden message detected in this JPEG image.');
  }

  let decoded;
  try {
    decoded = decodeImageBuffer(imageBuffer);
  } catch (err) {
    const trailingPngMatch = tryExtractPngMetadataOrTrailing(imageBuffer);
    if (trailingPngMatch) {
      const msgBytes = Buffer.byteLength(trailingPngMatch.message, 'utf8');
      return {
        message: trailingPngMatch.message,
        width: 0,
        height: 0,
        inputFormat: 'PNG',
        payloadBytes: msgBytes,
        messageBytes: msgBytes,
        passwordProtected: false,
        detectedFormat: trailingPngMatch.detectedFormat,
      };
    }
    throw err;
  }
  const cap = computeCapacity(decoded.width, decoded.height);

  // 1. Check native CipherSteg STEG header first
  if (cap.totalCapacityBytes >= HEADER_SIZE_V2) {
    const prefix = extractBytesFromLsb(decoded.rgba, 0, HEADER_SIZE_V2);
    const magic = prefix.subarray(0, 4);

    if (magic.equals(MAGIC_HEADER)) {
      const version = prefix.readUInt8(4);

      if (version === FORMAT_VERSION_V1) {
        const payloadLength = prefix.readUInt32BE(5);
        if (
          payloadLength >= MIN_ENCRYPTED_PAYLOAD_LENGTH &&
          HEADER_SIZE_V1 + payloadLength <= cap.totalCapacityBytes
        ) {
          if (!password) {
            throw new PasswordRequiredError(
              'This image is protected with a password. Enter the password to decode it.',
            );
          }
          const payload = extractBytesFromLsb(decoded.rgba, HEADER_SIZE_V1, payloadLength);
          const message = await decryptPayload(payload, password);
          return {
            message,
            width: decoded.width,
            height: decoded.height,
            inputFormat: decoded.format,
            payloadBytes: payloadLength,
            messageBytes: Buffer.byteLength(message, 'utf8'),
            passwordProtected: true,
            detectedFormat: 'CipherSteg (password-protected)',
          };
        }
      }

      if (version === FORMAT_VERSION_V2) {
        const flags = prefix.readUInt8(5);
        const payloadLength = prefix.readUInt32BE(6);

        if (
          flags === FLAG_PLAIN &&
          payloadLength > 0 &&
          HEADER_SIZE_V2 + payloadLength <= cap.totalCapacityBytes
        ) {
          const payload = extractBytesFromLsb(decoded.rgba, HEADER_SIZE_V2, payloadLength);
          const message = payload.toString('utf8');
          return {
            message,
            width: decoded.width,
            height: decoded.height,
            inputFormat: decoded.format,
            payloadBytes: payloadLength,
            messageBytes: payload.length,
            passwordProtected: false,
            detectedFormat: 'CipherSteg',
          };
        }

        if (
          flags === FLAG_ENCRYPTED &&
          payloadLength >= MIN_ENCRYPTED_PAYLOAD_LENGTH &&
          HEADER_SIZE_V2 + payloadLength <= cap.totalCapacityBytes
        ) {
          if (!password) {
            throw new PasswordRequiredError(
              'This image is protected with a password. Enter the password to decode it.',
            );
          }
          const payload = extractBytesFromLsb(decoded.rgba, HEADER_SIZE_V2, payloadLength);
          const message = await decryptPayload(payload, password);
          return {
            message,
            width: decoded.width,
            height: decoded.height,
            inputFormat: decoded.format,
            payloadBytes: payloadLength,
            messageBytes: Buffer.byteLength(message, 'utf8'),
            passwordProtected: true,
            detectedFormat: 'CipherSteg (password-protected)',
          };
        }
      }
    }
  }

  // 2. Universal LSB fallback (supports external tools: stegano, delimiters, null-terminated, 32-bit length, RGB/RGBA, MSB/LSB bit order)
  const universalLsbMatch = tryUniversalLsbDecode(decoded.rgba);
  if (universalLsbMatch) {
    const msgBytes = Buffer.byteLength(universalLsbMatch.message, 'utf8');
    return {
      message: universalLsbMatch.message,
      width: decoded.width,
      height: decoded.height,
      inputFormat: decoded.format,
      payloadBytes: msgBytes,
      messageBytes: msgBytes,
      passwordProtected: false,
      detectedFormat: universalLsbMatch.detectedFormat,
    };
  }

  // 3. PNG metadata text chunks or post-IEND/BMP trailing bytes
  const containerMatch =
    decoded.format === 'PNG'
      ? tryExtractPngMetadataOrTrailing(imageBuffer)
      : tryExtractBmpTrailing(imageBuffer);
  if (containerMatch) {
    const msgBytes = Buffer.byteLength(containerMatch.message, 'utf8');
    return {
      message: containerMatch.message,
      width: decoded.width,
      height: decoded.height,
      inputFormat: decoded.format,
      payloadBytes: msgBytes,
      messageBytes: msgBytes,
      passwordProtected: false,
      detectedFormat: containerMatch.detectedFormat,
    };
  }

  throw new Error('No hidden message detected in this image.');
}
