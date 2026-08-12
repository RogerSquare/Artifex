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

// A login challenge is a short-lived credential — long enough to fetch a code
// from a phone, short enough that a stolen one is near-useless.
const CHALLENGE_TTL_SECONDS = 300;
// Failed code attempts allowed against one challenge before it is destroyed.
const MAX_CHALLENGE_ATTEMPTS = 5;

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

/** Does this look like a recovery code rather than a 6-digit TOTP code? */
function looksLikeRecoveryCode(code) {
  return normalizeRecoveryCode(code).length === RECOVERY_GROUP_LEN * 2;
}

/**
 * Check a recovery code and consume it.
 *
 * The indexed prefix narrows the lookup to a single unused row, so exactly one
 * bcrypt comparison runs per attempt rather than one per outstanding code.
 * Returns true only if a code matched and was marked used.
 */
async function consumeRecoveryCode(db, userId, code) {
  const normalized = normalizeRecoveryCode(code);
  const row = db
    .prepare('SELECT * FROM recovery_codes WHERE user_id = ? AND code_prefix = ? AND used_at IS NULL')
    .get(userId, recoveryPrefix(normalized));

  if (!row) return false;
  if (!(await bcrypt.compare(normalized, row.code_hash))) return false;

  // Guard the update on used_at so two concurrent logins cannot both spend
  // the same code.
  const result = db
    .prepare("UPDATE recovery_codes SET used_at = datetime('now') WHERE id = ? AND used_at IS NULL")
    .run(row.id);

  return result.changes === 1;
}

/**
 * Swap in a pre-hashed recovery set. Synchronous so callers can run it inside
 * their own transaction — better-sqlite3 transactions cannot await.
 */
function storeRecoveryCodes(db, userId, hashed) {
  db.prepare('DELETE FROM recovery_codes WHERE user_id = ?').run(userId);
  const insert = db.prepare('INSERT INTO recovery_codes (user_id, code_prefix, code_hash) VALUES (?, ?, ?)');
  for (const { prefix, hash } of hashed) insert.run(userId, prefix, hash);
}

/** Replace a user's recovery codes, returning the new plaintext set. */
async function replaceRecoveryCodes(db, userId) {
  const codes = generateRecoveryCodes();
  const hashed = await hashRecoveryCodes(codes);

  db.transaction(() => storeRecoveryCodes(db, userId, hashed))();

  return codes;
}

/**
 * Hash a challenge token for storage. The token is a high-entropy random
 * bearer credential, not a password, so a plain SHA-256 is the right tool —
 * a KDF would buy nothing and cost latency on every login.
 */
function hashChallengeToken(token) {
  return crypto.createHash('sha256').update(String(token)).digest('hex');
}

/**
 * Issue a login challenge and return the plaintext token.
 *
 * Deliberately opaque rather than a JWT: jwt.verify cannot succeed on it, so
 * requireAuth and optionalAuth reject it without either function needing to
 * learn about token types.
 */
function createChallenge(db, userId) {
  const token = crypto.randomBytes(32).toString('hex');

  db.prepare('DELETE FROM totp_challenges WHERE user_id = ?').run(userId);
  db.prepare(
    `INSERT INTO totp_challenges (token_hash, user_id, expires_at)
     VALUES (?, ?, datetime('now', ?))`
  ).run(hashChallengeToken(token), userId, `+${CHALLENGE_TTL_SECONDS} seconds`);

  return token;
}

/** Remove challenges that are past their expiry. Cheap; run opportunistically. */
function pruneExpiredChallenges(db) {
  db.prepare("DELETE FROM totp_challenges WHERE expires_at <= datetime('now')").run();
}

module.exports = {
  ISSUER,
  PERIOD_SECONDS,
  CHALLENGE_TTL_SECONDS,
  MAX_CHALLENGE_ATTEMPTS,
  hashChallengeToken,
  createChallenge,
  pruneExpiredChallenges,
  looksLikeRecoveryCode,
  consumeRecoveryCode,
  storeRecoveryCodes,
  replaceRecoveryCodes,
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
