/**
 * Two-factor authentication primitives (TOTP + recovery codes).
 *
 * Route handlers own the HTTP and persistence concerns; this module owns the
 * crypto-adjacent decisions so they can be tested in isolation.
 */

const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const OTPAuth = require('otpauth');
const QRCode = require('qrcode');
const { constantTimeEquals } = require('./secretCrypto');

const ISSUER = 'Artifex';
const PERIOD_SECONDS = 30;
// ±1 step of drift, per RFC 6238 §5.2. Wider windows multiply the guess space.
const DRIFT_STEPS = 1;

const RECOVERY_CODE_COUNT = 10;
const RECOVERY_GROUP_LEN = 5;
const RECOVERY_PREFIX_LEN = RECOVERY_GROUP_LEN;
// Crockford base32 — no I, L, O or U, so codes read back over the phone cleanly.
const RECOVERY_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

/** A fresh base32 TOTP secret. */
function generateSecret() {
  return new OTPAuth.Secret({ size: 20 }).base32;
}

function buildTotp(base32Secret, username) {
  return new OTPAuth.TOTP({
    issuer: ISSUER,
    label: username,
    algorithm: 'SHA1',
    digits: 6,
    period: PERIOD_SECONDS,
    secret: OTPAuth.Secret.fromBase32(base32Secret),
  });
}

/** The otpauth:// URI an authenticator app scans. */
function buildUri(base32Secret, username) {
  return buildTotp(base32Secret, username).toString();
}

/** Render a URI as a PNG data URI, so no QR dependency is needed client-side. */
async function buildQrDataUri(uri) {
  return QRCode.toDataURL(uri, { errorCorrectionLevel: 'M', margin: 1, width: 240 });
}

/** The TOTP time step a timestamp falls in. */
function stepFor(timestampMs) {
  return Math.floor(timestampMs / 1000 / PERIOD_SECONDS);
}

/**
 * Check a submitted code against the secret.
 *
 * Rather than delegating to otpauth's validate(), generate each acceptable
 * code and compare with a constant-time equality. Every candidate is compared
 * on every call — no early return — so neither the code's value nor which
 * step matched is observable through timing.
 *
 * Returns { valid, step }, where step lets the caller reject replays.
 */
function verifyTotp(base32Secret, username, code, now = Date.now()) {
  if (typeof code !== 'string' || !/^\d{6}$/.test(code.trim())) {
    return { valid: false, step: null };
  }
  const submitted = code.trim();
  const totp = buildTotp(base32Secret, username);

  let matchedStep = null;
  for (let delta = -DRIFT_STEPS; delta <= DRIFT_STEPS; delta++) {
    const timestamp = now + delta * PERIOD_SECONDS * 1000;
    const expected = totp.generate({ timestamp });
    if (constantTimeEquals(expected, submitted)) {
      matchedStep = stepFor(timestamp);
    }
  }

  return { valid: matchedStep !== null, step: matchedStep };
}

/** Uniform random index into the recovery alphabet, without modulo bias. */
function randomAlphabetChar() {
  return RECOVERY_ALPHABET[crypto.randomInt(0, RECOVERY_ALPHABET.length)];
}

/** Strip formatting so 'abcde-fghij' and 'ABCDEFGHIJ' compare equal. */
function normalizeRecoveryCode(code) {
  return String(code || '').toUpperCase().replace(/[^0-9A-Z]/g, '');
}

/** The non-secret lookup handle for a code. */
function recoveryPrefix(code) {
  return normalizeRecoveryCode(code).slice(0, RECOVERY_PREFIX_LEN);
}

/**
 * Generate a fresh set of recovery codes.
 *
 * Prefixes are unique within the set so a login attempt selects exactly one
 * row and performs exactly one bcrypt comparison.
 */
function generateRecoveryCodes(count = RECOVERY_CODE_COUNT) {
  const codes = [];
  const seenPrefixes = new Set();

  while (codes.length < count) {
    let raw = '';
    for (let i = 0; i < RECOVERY_GROUP_LEN * 2; i++) raw += randomAlphabetChar();

    const prefix = raw.slice(0, RECOVERY_PREFIX_LEN);
    if (seenPrefixes.has(prefix)) continue;

    seenPrefixes.add(prefix);
    codes.push(`${raw.slice(0, RECOVERY_GROUP_LEN)}-${raw.slice(RECOVERY_GROUP_LEN)}`);
  }
  return codes;
}

/** Hash a set of plaintext codes for storage. */
async function hashRecoveryCodes(codes) {
  return Promise.all(
    codes.map(async (code) => ({
      prefix: recoveryPrefix(code),
      hash: await bcrypt.hash(normalizeRecoveryCode(code), 10),
    }))
  );
}

module.exports = {
  ISSUER,
  PERIOD_SECONDS,
  RECOVERY_CODE_COUNT,
  generateSecret,
  buildUri,
  buildQrDataUri,
  verifyTotp,
  stepFor,
  generateRecoveryCodes,
  hashRecoveryCodes,
  normalizeRecoveryCode,
  recoveryPrefix,
};
