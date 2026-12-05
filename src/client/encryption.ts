export const MAGIC_HEADER = new Uint8Array([0x53, 0x54, 0x45, 0x47]); // "STEG"
export const FORMAT_VERSION_V1 = 1;
export const FORMAT_VERSION_V2 = 2;
export const FLAG_PLAIN = 0x00;
export const FLAG_ENCRYPTED = 0x01;

export const SALT_LENGTH = 16;
export const NONCE_LENGTH = 12;
export const TAG_LENGTH = 16;
export const PBKDF2_ITERATIONS = 200_000;

export const HEADER_SIZE_V1 = 9; // 4B magic + 1B version(1) + 4B uint32 length
export const HEADER_SIZE_V2 = 10; // 4B magic + 1B version(2) + 1B flags + 4B uint32 length

export const MIN_ENCRYPTED_PAYLOAD_LENGTH = SALT_LENGTH + NONCE_LENGTH + TAG_LENGTH; // 44B
export const OVERHEAD_PLAIN_BYTES = HEADER_SIZE_V2; // 10B

export interface EncodedPacketResult {
  packet: Uint8Array;
  payloadLength: number;
  messageBytes: number;
  encrypted: boolean;
}

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder('utf-8', { fatal: true });

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

async function deriveAesGcmKey(
  password: string,
  salt: Uint8Array,
  usages: KeyUsage[],
): Promise<CryptoKey> {
  const baseKey = await crypto.subtle.importKey(
    'raw',
    toArrayBuffer(textEncoder.encode(password)),
    'PBKDF2',
    false,
    ['deriveKey'],
  );

  return crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: toArrayBuffer(salt),
      iterations: PBKDF2_ITERATIONS,
      hash: 'SHA-256',
    },
    baseKey,
    {
      name: 'AES-GCM',
      length: 256,
    },
    false,
    usages,
  );
}

export async function encodePayloadPacket(
  plaintext: string,
  password = '',
): Promise<EncodedPacketResult> {
  if (!plaintext) {
    throw new Error('Secret message cannot be empty.');
  }

  const plaintextBytes = textEncoder.encode(plaintext);

  if (!password) {
    const packet = new Uint8Array(HEADER_SIZE_V2 + plaintextBytes.length);
    packet.set(MAGIC_HEADER, 0);
    packet[4] = FORMAT_VERSION_V2;
    packet[5] = FLAG_PLAIN;
    new DataView(packet.buffer).setUint32(6, plaintextBytes.length, false);
    packet.set(plaintextBytes, HEADER_SIZE_V2);

    return {
      packet,
      payloadLength: plaintextBytes.length,
      messageBytes: plaintextBytes.length,
      encrypted: false,
    };
  }

  const salt = crypto.getRandomValues(new Uint8Array(SALT_LENGTH));
  const nonce = crypto.getRandomValues(new Uint8Array(NONCE_LENGTH));
  const key = await deriveAesGcmKey(password, salt, ['encrypt']);

  const cipherBuffer = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: toArrayBuffer(nonce) },
    key,
    toArrayBuffer(plaintextBytes),
  );
  const cipherBytes = new Uint8Array(cipherBuffer);

  const payloadLength = SALT_LENGTH + NONCE_LENGTH + cipherBytes.length;
  const packet = new Uint8Array(HEADER_SIZE_V2 + payloadLength);
  packet.set(MAGIC_HEADER, 0);
  packet[4] = FORMAT_VERSION_V2;
  packet[5] = FLAG_ENCRYPTED;
  new DataView(packet.buffer).setUint32(6, payloadLength, false);

  packet.set(salt, HEADER_SIZE_V2);
  packet.set(nonce, HEADER_SIZE_V2 + SALT_LENGTH);
  packet.set(cipherBytes, HEADER_SIZE_V2 + SALT_LENGTH + NONCE_LENGTH);

  return {
    packet,
    payloadLength,
    messageBytes: plaintextBytes.length,
    encrypted: true,
  };
}

export async function decryptPayload(
  payload: Uint8Array,
  password: string,
): Promise<string> {
  if (!password) {
    throw new Error(
      'This image is protected with a password. Please enter the password to unlock it.',
    );
  }
  if (payload.length < MIN_ENCRYPTED_PAYLOAD_LENGTH) {
    throw new Error('Hidden payload is corrupted or incomplete.');
  }

  const salt = payload.subarray(0, SALT_LENGTH);
  const nonce = payload.subarray(SALT_LENGTH, SALT_LENGTH + NONCE_LENGTH);
  const ciphertextWithTag = payload.subarray(SALT_LENGTH + NONCE_LENGTH);

  const key = await deriveAesGcmKey(password, salt, ['decrypt']);

  try {
    const decryptedBuffer = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: toArrayBuffer(nonce) },
      key,
      toArrayBuffer(ciphertextWithTag),
    );
    return textDecoder.decode(new Uint8Array(decryptedBuffer));
  } catch {
    throw new Error('Incorrect password or tampered hidden payload.');
  }
}
