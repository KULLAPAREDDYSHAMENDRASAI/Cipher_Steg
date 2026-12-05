import crypto from 'node:crypto';

export const MAGIC_HEADER = Buffer.from('STEG', 'ascii');
export const FORMAT_VERSION_V1 = 1;
export const FORMAT_VERSION_V2 = 2;
export const FLAG_PLAIN = 0x00;
export const FLAG_ENCRYPTED = 0x01;

export const SALT_LENGTH = 16;
export const NONCE_LENGTH = 12;
export const TAG_LENGTH = 16;
export const KEY_LENGTH = 32;
export const PBKDF2_ITERATIONS = 200_000;

export const HEADER_SIZE_V1 = 9; // 4B magic + 1B version(1) + 4B uint32 length
export const HEADER_SIZE_V2 = 10; // 4B magic + 1B version(2) + 1B flags + 4B uint32 length

export const MIN_ENCRYPTED_PAYLOAD_LENGTH = SALT_LENGTH + NONCE_LENGTH + TAG_LENGTH; // 44B
export const OVERHEAD_PLAIN_BYTES = HEADER_SIZE_V2; // 10B
export const OVERHEAD_ENCRYPTED_BYTES = HEADER_SIZE_V2 + MIN_ENCRYPTED_PAYLOAD_LENGTH; // 54B

export interface EncodedPacketResult {
  packet: Buffer;
  payloadLength: number;
  messageBytes: number;
  encrypted: boolean;
}

function deriveKey(password: string, salt: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    crypto.pbkdf2(
      password,
      salt,
      PBKDF2_ITERATIONS,
      KEY_LENGTH,
      'sha256',
      (err, derivedKey) => {
        if (err) {
          reject(err);
          return;
        }
        resolve(derivedKey);
      },
    );
  });
}

export async function encodePayloadPacket(
  plaintext: string,
  password?: string,
): Promise<EncodedPacketResult> {
  if (typeof plaintext !== 'string' || plaintext.length === 0) {
    throw new Error('Secret message cannot be empty.');
  }

  const plaintextBuffer = Buffer.from(plaintext, 'utf8');
  const trimmedPassword = typeof password === 'string' ? password : '';

  if (trimmedPassword.length === 0) {
    const header = Buffer.alloc(HEADER_SIZE_V2);
    MAGIC_HEADER.copy(header, 0);
    header.writeUInt8(FORMAT_VERSION_V2, 4);
    header.writeUInt8(FLAG_PLAIN, 5);
    header.writeUInt32BE(plaintextBuffer.length, 6);

    const packet = Buffer.concat([header, plaintextBuffer]);
    return {
      packet,
      payloadLength: plaintextBuffer.length,
      messageBytes: plaintextBuffer.length,
      encrypted: false,
    };
  }

  const salt = crypto.randomBytes(SALT_LENGTH);
  const nonce = crypto.randomBytes(NONCE_LENGTH);
  const key = await deriveKey(trimmedPassword, salt);

  try {
    const cipher = crypto.createCipheriv('aes-256-gcm', key, nonce);
    const ciphertext = Buffer.concat([cipher.update(plaintextBuffer), cipher.final()]);
    const authTag = cipher.getAuthTag();

    const payload = Buffer.concat([salt, nonce, ciphertext, authTag]);
    const header = Buffer.alloc(HEADER_SIZE_V2);
    MAGIC_HEADER.copy(header, 0);
    header.writeUInt8(FORMAT_VERSION_V2, 4);
    header.writeUInt8(FLAG_ENCRYPTED, 5);
    header.writeUInt32BE(payload.length, 6);

    const packet = Buffer.concat([header, payload]);

    return {
      packet,
      payloadLength: payload.length,
      messageBytes: plaintextBuffer.length,
      encrypted: true,
    };
  } finally {
    key.fill(0);
  }
}

export async function decryptPayload(payload: Buffer, password: string): Promise<string> {
  if (typeof password !== 'string' || password.length === 0) {
    throw new Error('This image is protected with a password. Please enter the password to unlock it.');
  }
  if (payload.length < MIN_ENCRYPTED_PAYLOAD_LENGTH) {
    throw new Error('Hidden payload is corrupted or incomplete.');
  }

  const salt = payload.subarray(0, SALT_LENGTH);
  const nonce = payload.subarray(SALT_LENGTH, SALT_LENGTH + NONCE_LENGTH);
  const ciphertext = payload.subarray(
    SALT_LENGTH + NONCE_LENGTH,
    payload.length - TAG_LENGTH,
  );
  const authTag = payload.subarray(payload.length - TAG_LENGTH);

  const key = await deriveKey(password, salt);

  try {
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, nonce);
    decipher.setAuthTag(authTag);
    const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    return decrypted.toString('utf8');
  } catch {
    throw new Error('Incorrect password or tampered hidden payload.');
  } finally {
    key.fill(0);
  }
}
