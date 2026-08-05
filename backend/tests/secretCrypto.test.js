/**
 * Unit tests for the secret encryption helpers backing 2FA (feat-2fa-totp-implement-001).
 *
 * These exercise the module's public surface only — no reaching into cipher
 * internals — so the tests survive a change of cipher or blob format.
 */

const KEY_ENV = 'ARTIFEX_ENCRYPTION_KEY';

// A deterministic 32-byte key, base64-encoded, for tests only.
const TEST_KEY = Buffer.alloc(32, 7).toString('base64');

describe('secretCrypto', () => {
  let originalKey;

  beforeAll(() => {
    originalKey = process.env[KEY_ENV];
    process.env[KEY_ENV] = TEST_KEY;
  });

  afterAll(() => {
    if (originalKey === undefined) delete process.env[KEY_ENV];
    else process.env[KEY_ENV] = originalKey;
  });

  describe('encryptSecret / decryptSecret', () => {
    it('round-trips a secret back to the original plaintext', () => {
      const { encryptSecret, decryptSecret } = require('../lib/secretCrypto');

      const plaintext = 'JBSWY3DPEHPK3PXP';
      const blob = encryptSecret(plaintext);

      expect(decryptSecret(blob)).toBe(plaintext);
    });

    it('does not leak the plaintext into the stored blob', () => {
      const { encryptSecret } = require('../lib/secretCrypto');

      const plaintext = 'JBSWY3DPEHPK3PXP';
      expect(encryptSecret(plaintext)).not.toContain(plaintext);
    });

    it('produces a different blob each time so repeats are not correlatable', () => {
      const { encryptSecret } = require('../lib/secretCrypto');

      const plaintext = 'JBSWY3DPEHPK3PXP';
      expect(encryptSecret(plaintext)).not.toBe(encryptSecret(plaintext));
    });

    it('refuses a tampered ciphertext instead of returning garbage', () => {
      const { encryptSecret, decryptSecret } = require('../lib/secretCrypto');

      const parts = encryptSecret('JBSWY3DPEHPK3PXP').split(':');
      const body = Buffer.from(parts[3], 'base64');
      body[0] ^= 0xff;
      parts[3] = body.toString('base64');

      expect(() => decryptSecret(parts.join(':'))).toThrow();
    });

    it('refuses a malformed blob', () => {
      const { decryptSecret } = require('../lib/secretCrypto');
      expect(() => decryptSecret('not-a-blob')).toThrow(/Malformed/);
    });
  });

  describe('getEncryptionKey', () => {
    it('throws a typed error when the key is unset, so callers can refuse cleanly', () => {
      const { getEncryptionKey, EncryptionKeyMissingError } = require('../lib/secretCrypto');

      const saved = process.env[KEY_ENV];
      delete process.env[KEY_ENV];
      try {
        expect(() => getEncryptionKey()).toThrow(EncryptionKeyMissingError);
      } finally {
        process.env[KEY_ENV] = saved;
      }
    });

    it('throws when the key decodes to the wrong length', () => {
      const { getEncryptionKey, EncryptionKeyMissingError } = require('../lib/secretCrypto');

      const saved = process.env[KEY_ENV];
      process.env[KEY_ENV] = Buffer.alloc(16, 1).toString('base64');
      try {
        expect(() => getEncryptionKey()).toThrow(EncryptionKeyMissingError);
      } finally {
        process.env[KEY_ENV] = saved;
      }
    });

    it('accepts a hex-encoded key as well as base64', () => {
      const { getEncryptionKey } = require('../lib/secretCrypto');

      const saved = process.env[KEY_ENV];
      process.env[KEY_ENV] = Buffer.alloc(32, 9).toString('hex');
      try {
        expect(getEncryptionKey()).toHaveLength(32);
      } finally {
        process.env[KEY_ENV] = saved;
      }
    });
  });

  describe('constantTimeEquals', () => {
    it('reports equal strings as equal', () => {
      const { constantTimeEquals } = require('../lib/secretCrypto');
      expect(constantTimeEquals('123456', '123456')).toBe(true);
    });

    it('reports differing strings of the same length as unequal', () => {
      const { constantTimeEquals } = require('../lib/secretCrypto');
      expect(constantTimeEquals('123456', '123457')).toBe(false);
    });

    it('reports strings of differing length as unequal without throwing', () => {
      const { constantTimeEquals } = require('../lib/secretCrypto');
      // crypto.timingSafeEqual throws on length mismatch — the wrapper must not.
      expect(constantTimeEquals('123456', '1234567')).toBe(false);
      expect(constantTimeEquals('', '123456')).toBe(false);
    });

    it('treats null and undefined as unequal rather than throwing', () => {
      const { constantTimeEquals } = require('../lib/secretCrypto');
      expect(constantTimeEquals(null, '123456')).toBe(false);
      expect(constantTimeEquals('123456', undefined)).toBe(false);
    });
  });
});
