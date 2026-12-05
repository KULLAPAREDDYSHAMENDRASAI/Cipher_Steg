import type {
  DecodeApiResponse,
  EncodeApiResponse,
  InspectImageResponse,
} from '../types/steganography';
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
} from './encryption';
import { decodeImageBytes, encodeLosslessPngBytes } from './imageCodec';
import {
  tryExtractBmpTrailing,
  tryExtractJpegHiddenText,
  tryExtractPngMetadataOrTrailing,
  tryUniversalLsbDecode,
} from './universalDecoder';

const textEncoder = new TextEncoder();
const utf8Decoder = new TextDecoder('utf-8', { fatal: true });

export class PasswordRequiredError extends Error {
  passwordRequired = true;
  constructor(message: string) {
    super(message);
    this.name = 'PasswordRequiredError';
  }
}

function computeCapacity(width: number, height: number) {
  const totalPixels = width * height;
  const totalChannels = totalPixels * 3;
  const totalCapacityBytes = Math.floor(totalChannels / 8);
  const maxMessageBytes = Math.max(0, totalCapacityBytes - OVERHEAD_PLAIN_BYTES);
  return { totalPixels, totalChannels, totalCapacityBytes, maxMessageBytes };
}

function readBitFromRgba(rgba: Uint8Array, channelIndex: number): number {
  const pixelIndex = Math.floor(channelIndex / 3);
  const rgbOffset = channelIndex % 3;
  return rgba[pixelIndex * 4 + rgbOffset] & 1;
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
): Uint8Array {
  const out = new Uint8Array(byteCount);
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

function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

export async function inspectImageInBrowser(file: File): Promise<InspectImageResponse> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const decoded = decodeImageBytes(bytes);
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
    fileSizeBytes: file.size,
  };
}

export async function encodeImageInBrowser(
  file: File,
  message: string,
  password = '',
): Promise<Omit<EncodeApiResponse, 'dashboardStats'> & { encodedBlob: Blob }> {
  if (!message) {
    throw new Error('Please enter a secret message to embed.');
  }

  const inputBytes = new Uint8Array(await file.arrayBuffer());
  const decoded = decodeImageBytes(inputBytes);
  const cap = computeCapacity(decoded.width, decoded.height);

  const { packet, messageBytes } = await encodePayloadPacket(message, password);
  if (packet.length > cap.totalCapacityBytes) {
    const overhead = packet.length - messageBytes;
    const availableForMessage = Math.max(0, cap.totalCapacityBytes - overhead);
    throw new Error(
      `Message exceeds image capacity: requires ${messageBytes} message bytes (+${overhead}B header), but this ${decoded.width}x${decoded.height} image holds at most ${availableForMessage} message bytes.`,
    );
  }

  const stegoRgba = new Uint8Array(decoded.rgba);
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

  const encodedPngBytes = encodeLosslessPngBytes(decoded.width, decoded.height, stegoRgba);
  const pngCopy = new Uint8Array(encodedPngBytes.byteLength);
  pngCopy.set(encodedPngBytes);
  const encodedBlob = new Blob([pngCopy.buffer], { type: 'image/png' });
  const encodedImageUrl = URL.createObjectURL(encodedBlob);

  return {
    encodedImageUrl,
    encodedImageId: crypto.randomUUID(),
    encodedBlob,
    metrics: {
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
      encodedPngBytes: encodedPngBytes.length,
    },
  };
}

export async function decodeImageInBrowser(
  file: File,
  password = '',
): Promise<Omit<DecodeApiResponse, 'dashboardStats'>> {
  const imageBytes = new Uint8Array(await file.arrayBuffer());

  if (imageBytes.length >= 4 && imageBytes[0] === 0xff && imageBytes[1] === 0xd8) {
    const jpegMatch = tryExtractJpegHiddenText(imageBytes);
    if (jpegMatch) {
      const msgBytes = textEncoder.encode(jpegMatch.message).length;
      return {
        message: jpegMatch.message,
        metrics: {
          width: 0,
          height: 0,
          inputFormat: 'JPEG',
          payloadBytes: msgBytes,
          messageBytes: msgBytes,
          detectedFormat: jpegMatch.detectedFormat,
        },
      };
    }
    throw new Error('No hidden message detected in this JPEG image.');
  }

  let decoded;
  try {
    decoded = decodeImageBytes(imageBytes);
  } catch (err) {
    const trailingPngMatch = tryExtractPngMetadataOrTrailing(imageBytes);
    if (trailingPngMatch) {
      const msgBytes = textEncoder.encode(trailingPngMatch.message).length;
      return {
        message: trailingPngMatch.message,
        metrics: {
          width: 0,
          height: 0,
          inputFormat: 'PNG',
          payloadBytes: msgBytes,
          messageBytes: msgBytes,
          detectedFormat: trailingPngMatch.detectedFormat,
        },
      };
    }
    throw err;
  }

  const cap = computeCapacity(decoded.width, decoded.height);

  // 1. Native CipherSteg STEG frame
  if (cap.totalCapacityBytes >= HEADER_SIZE_V2) {
    const prefix = extractBytesFromLsb(decoded.rgba, 0, HEADER_SIZE_V2);
    const prefixView = new DataView(prefix.buffer, prefix.byteOffset, prefix.byteLength);

    if (bytesEqual(prefix.subarray(0, 4), MAGIC_HEADER)) {
      const version = prefix[4];

      if (version === FORMAT_VERSION_V1) {
        const payloadLength = prefixView.getUint32(5, false);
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
            metrics: {
              width: decoded.width,
              height: decoded.height,
              inputFormat: decoded.format,
              payloadBytes: payloadLength,
              messageBytes: textEncoder.encode(message).length,
              detectedFormat: 'CipherSteg (password-protected)',
            },
          };
        }
      }

      if (version === FORMAT_VERSION_V2) {
        const flags = prefix[5];
        const payloadLength = prefixView.getUint32(6, false);

        if (
          flags === FLAG_PLAIN &&
          payloadLength > 0 &&
          HEADER_SIZE_V2 + payloadLength <= cap.totalCapacityBytes
        ) {
          const payload = extractBytesFromLsb(decoded.rgba, HEADER_SIZE_V2, payloadLength);
          const message = utf8Decoder.decode(payload);
          return {
            message,
            metrics: {
              width: decoded.width,
              height: decoded.height,
              inputFormat: decoded.format,
              payloadBytes: payloadLength,
              messageBytes: payload.length,
              detectedFormat: 'CipherSteg',
            },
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
            metrics: {
              width: decoded.width,
              height: decoded.height,
              inputFormat: decoded.format,
              payloadBytes: payloadLength,
              messageBytes: textEncoder.encode(message).length,
              detectedFormat: 'CipherSteg (password-protected)',
            },
          };
        }
      }
    }
  }

  // 2. Universal LSB fallback (external tools)
  const universalLsbMatch = tryUniversalLsbDecode(decoded.rgba);
  if (universalLsbMatch) {
    const msgBytes = textEncoder.encode(universalLsbMatch.message).length;
    return {
      message: universalLsbMatch.message,
      metrics: {
        width: decoded.width,
        height: decoded.height,
        inputFormat: decoded.format,
        payloadBytes: msgBytes,
        messageBytes: msgBytes,
        detectedFormat: universalLsbMatch.detectedFormat,
      },
    };
  }

  // 3. PNG metadata text chunks or trailing data
  const containerMatch =
    decoded.format === 'PNG'
      ? tryExtractPngMetadataOrTrailing(imageBytes)
      : tryExtractBmpTrailing(imageBytes);
  if (containerMatch) {
    const msgBytes = textEncoder.encode(containerMatch.message).length;
    return {
      message: containerMatch.message,
      metrics: {
        width: decoded.width,
        height: decoded.height,
        inputFormat: decoded.format,
        payloadBytes: msgBytes,
        messageBytes: msgBytes,
        detectedFormat: containerMatch.detectedFormat,
      },
    };
  }

  throw new Error('No hidden message detected in this image.');
}
