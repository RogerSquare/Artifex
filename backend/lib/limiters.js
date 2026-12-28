/**
 * Rate limiters, extracted from server.js so tests can mount the real ones
 * rather than assert their configuration by inspection.
 *
 * Limiters are skipped under NODE_ENV=test by default — most suites would
 * otherwise trip them and turn into flaky noise. A suite that is specifically
 * testing a limit sets ARTIFEX_TEST_RATE_LIMITS=1 to switch them back on.
 */

const rateLimit = require('express-rate-limit');

function skipInTests() {
  return process.env.NODE_ENV === 'test' && process.env.ARTIFEX_TEST_RATE_LIMITS !== '1';
}

// Auth routes: strict — 10 attempts per 15 minutes per IP
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many attempts. Please try again in 15 minutes.' },
  // /api/auth/login is a prefix mount, so it also matches /login/2fa. Exclude
  // that subpath: code retries must not drain the password-attempt budget,
  // and it has its own stricter limiter below.
  skip: (req) => skipInTests() || req.path === '/2fa',
});

/**
 * The 2FA code step: 5 attempts per challenge per 5 minutes.
 *
 * Keyed on the challenge token rather than the IP. The IP-keyed authLimiter
 * cannot express "attempts against this login", and sharing its bucket would
 * let a couple of password typos eat the code budget. The per-challenge
 * attempts counter in the database is the authoritative guard; this limiter
 * stops the request before it reaches a bcrypt call.
 */
const twoFactorLimiter = rateLimit({
  windowMs: 5 * 60 * 1000,
  max: 5,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many verification attempts. Start the login again.' },
  keyGenerator: (req) => {
    const challenge = req.body?.challenge_token;
    // Fall back to the IP when there is no challenge to key on. Uses the
    // library helper so IPv6 addresses are normalised to a subnet rather than
    // treated as unlimited distinct keys.
    return challenge ? `challenge:${challenge}` : rateLimit.ipKeyGenerator(req.ip);
  },
  skip: skipInTests,
});

// Upload routes: 20 uploads per minute per IP
const uploadLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Upload rate limit exceeded. Please wait a moment.' },
  skip: skipInTests,
});

// General API: 200 requests per minute per IP. Federation routes are exempt
// here — they carry direct-load media traffic and have their own limiter.
const apiLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 200,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Rate limit exceeded. Please slow down.' },
  skip: (req) => skipInTests() || req.path.startsWith('/federation'),
});

// Federation: 300 requests per minute per IP. Under the direct-load model a
// browser legitimately fetches dozens of remote thumbnails/previews per page
// plus the 10s peer-health poll — the old 30/min starved the admin UI and
// peers into 429s.
const federationLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 300,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Federation rate limit exceeded.' },
  skip: skipInTests,
});

/** Mount every limiter on an app, in the order server.js expects. */
function applyRateLimits(app) {
  app.use('/api/auth/login/2fa', twoFactorLimiter);
  app.use('/api/auth/login', authLimiter);
  app.use('/api/auth/register', authLimiter);
  app.use('/api/images/upload', uploadLimiter);
  app.use('/api/federation', federationLimiter);
  app.use('/api/', apiLimiter);
}

module.exports = {
  applyRateLimits,
  authLimiter,
  twoFactorLimiter,
  uploadLimiter,
  apiLimiter,
  federationLimiter,
};
