/**
 * Symmetric encryption for secrets held at rest (currently TOTP secrets).
 *
 * The key comes from ARTIFEX_ENCRYPTION_KEY only. Unlike resolveJwtSecret in
 * authMiddleware.js, there is deliberately no file fallback and no
 * auto-generation: a key generated on boot and written next to the database
 * would make "encrypted at rest" true on paper and useless in practice. When
 * the key is absent the caller is expected to refuse the operation.
 */

const crypto = require('crypto');

const KEY_ENV = 'ARTIFEX_ENCRYPTION_KEY';
const KEY_BYTES = 32;
const IV_BYTES = 12;
const VERSION = 'v1';

/** Thrown when ARTIFEX_ENCRYPTION_KEY is unset or malformed. */
class EncryptionKeyMissingError extends Error {
  constructor(message) {
    super(message);
    this.name = 'EncryptionKeyMissingError';
  }
}

/**
 * Decode the configured key. Accepts 64 hex chars or base64; either way it
 * must decode to exactly 32 bytes.
 */
function getEncryptionKey() {
  // Read the env var by literal name — a computed lookup trips the security
  // linter's object-injection rule for no benefit.
  const raw = (process.env.ARTIFEX_ENCRYPTION_KEY || '').trim();
  if (!raw) {
    throw new EncryptionKeyMissingError(
      `${KEY_ENV} is not set. Generate one with: openssl rand -base64 32`
    );
  }

  const key = /^[0-9a-f]{64}$/i.test(raw)
    ? Buffer.from(raw, 'hex')
    : Buffer.from(raw, 'base64');

  if (key.length !== KEY_BYTES) {
    throw new EncryptionKeyMissingError(
      `${KEY_ENV} must decode to ${KEY_BYTES} bytes (got ${key.length}). Generate one with: openssl rand -base64 32`
    );
  }
  return key;
}

/**
 * Encrypt to `v1:<iv>:<tag>:<ciphertext>`, all base64. The version prefix
 * keeps future key rotation a parsing concern rather than a migration.
 */
function encryptSecret(plaintext) {
  const iv = crypto.randomBytes(IV_BYTES);
  const cipher = crypto.createCipheriv('aes-256-gcm', getEncryptionKey(), iv);
  const ciphertext = Buffer.concat([cipher.update(String(plaintext), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();

  return [VERSION, iv.toString('base64'), tag.toString('base64'), ciphertext.toString('base64')].join(':');
}

/** Reverse encryptSecret. Throws if the blob was tampered with. */
function decryptSecret(blob) {
  const parts = String(blob).split(':');
  if (parts.length !== 4 || parts[0] !== VERSION) {
    throw new Error('Malformed encrypted secret');
  }

  const [, iv, tag, ciphertext] = parts;
  const decipher = crypto.createDecipheriv('aes-256-gcm', getEncryptionKey(), Buffer.from(iv, 'base64'));
  decipher.setAuthTag(Buffer.from(tag, 'base64'));

  return Buffer.concat([decipher.update(Buffer.from(ciphertext, 'base64')), decipher.final()]).toString('utf8');
}

/**
 * Compare two strings without leaking their contents through timing.
 *
 * crypto.timingSafeEqual throws when the buffers differ in length, which would
 * turn a length mismatch into an observable difference. Comparing against a
 * same-length dummy keeps the work uniform, and the length check is folded into
 * the result rather than short-circuiting before the compare.
 */
function constantTimeEquals(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;

  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  const sameLength = bufA.length === bufB.length;

  // Always compare something of equal length so the timing profile is flat.
  const target = sameLength ? bufB : bufA;
  const equal = crypto.timingSafeEqual(bufA, target);

  return sameLength && equal;
}

module.exports = {
  getEncryptionKey,
  encryptSecret,
  decryptSecret,
  constantTimeEquals,
  EncryptionKeyMissingError,
  KEY_ENV,
};
