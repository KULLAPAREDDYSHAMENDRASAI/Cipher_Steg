"""Payload framing with optional AES-256-GCM encryption and PBKDF2 key derivation."""

from __future__ import annotations

import os
import struct
from cryptography.exceptions import InvalidTag
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.kdf.pbkdf2 import PBKDF2HMAC

MAGIC_HEADER = b"STEG"
FORMAT_VERSION_V1 = 1
FORMAT_VERSION_V2 = 2
FLAG_PLAIN = 0x00
FLAG_ENCRYPTED = 0x01

SALT_LENGTH = 16
NONCE_LENGTH = 12
TAG_LENGTH = 16
KEY_LENGTH = 32
PBKDF2_ITERATIONS = 200_000

HEADER_V1_STRUCT = struct.Struct(">4sBI")
HEADER_V2_STRUCT = struct.Struct(">4sBBI")
HEADER_SIZE_V1 = HEADER_V1_STRUCT.size  # 9 bytes
HEADER_SIZE_V2 = HEADER_V2_STRUCT.size  # 10 bytes

MIN_PAYLOAD_LENGTH = SALT_LENGTH + NONCE_LENGTH + TAG_LENGTH  # 44 bytes
OVERHEAD_PLAIN_BYTES = HEADER_SIZE_V2  # 10 bytes
TOTAL_OVERHEAD_BYTES = HEADER_SIZE_V2 + MIN_PAYLOAD_LENGTH  # 54 bytes


def derive_key(password: str, salt: bytes) -> bytes:
    """Derive a 256-bit AES key from a user password and random salt."""
    if not password:
        raise ValueError("Password cannot be empty.")
    kdf = PBKDF2HMAC(
        algorithm=hashes.SHA256(),
        length=KEY_LENGTH,
        salt=salt,
        iterations=PBKDF2_ITERATIONS,
    )
    return kdf.derive(password.encode("utf-8"))


def encrypt_message(plaintext: str, password: str = "") -> bytes:
    """
    Wrap plaintext in the v2 STEG binary frame.
    If password is empty, uses FLAG_PLAIN (no password needed on decode).
    If password is provided, encrypts with AES-256-GCM + PBKDF2 (FLAG_ENCRYPTED).
    """
    if not plaintext:
        raise ValueError("Secret message cannot be empty.")

    plaintext_bytes = plaintext.encode("utf-8")
    if not password:
        header = HEADER_V2_STRUCT.pack(
            MAGIC_HEADER, FORMAT_VERSION_V2, FLAG_PLAIN, len(plaintext_bytes)
        )
        return header + plaintext_bytes

    salt = os.urandom(SALT_LENGTH)
    nonce = os.urandom(NONCE_LENGTH)
    key = derive_key(password, salt)

    aesgcm = AESGCM(key)
    ciphertext_with_tag = aesgcm.encrypt(nonce, plaintext_bytes, None)
    payload = salt + nonce + ciphertext_with_tag
    header = HEADER_V2_STRUCT.pack(
        MAGIC_HEADER, FORMAT_VERSION_V2, FLAG_ENCRYPTED, len(payload)
    )
    return header + payload


def decrypt_payload(payload: bytes, password: str) -> str:
    """Decrypt a payload slice [SALT | NONCE | CIPHERTEXT + TAG] using password."""
    if not password:
        raise ValueError("This image is protected with a password. Enter the password to unlock it.")
    if len(payload) < MIN_PAYLOAD_LENGTH:
        raise ValueError("Hidden payload is corrupted or incomplete.")

    salt = payload[:SALT_LENGTH]
    nonce = payload[SALT_LENGTH : SALT_LENGTH + NONCE_LENGTH]
    ciphertext_with_tag = payload[SALT_LENGTH + NONCE_LENGTH :]

    key = derive_key(password, salt)
    aesgcm = AESGCM(key)

    try:
        plaintext_bytes = aesgcm.decrypt(nonce, ciphertext_with_tag, None)
    except InvalidTag as exc:
        raise ValueError("Incorrect password or tampered hidden payload.") from exc

    return plaintext_bytes.decode("utf-8")
