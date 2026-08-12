/**
 * Test setup — creates an Express app using the real modules but with
 * a test database created via environment variable override.
 */

const path = require('path');
const os = require('os');
const fs = require('fs');
const crypto = require('crypto');

// Set test DB path BEFORE any module loads.
// Date.now() alone collides: Jest runs suites in parallel workers, and two
// starting in the same millisecond would share one database and corrupt each
// other's fixtures. Adding the worker pid and random bytes makes the path
// unique per suite.
const TEST_DB = path.join(
  os.tmpdir(),
  `artifex-test-${Date.now()}-${process.pid}-${crypto.randomBytes(4).toString('hex')}.db`
);
process.env.ARTIFEX_DB_PATH = TEST_DB;
process.env.NODE_ENV = 'test';

// Now require the app modules
const express = require('express');
const cors = require('cors');

/**
 * Build a test app.
 *
 * Rate limiters are off by default: mounting them everywhere would make
 * unrelated suites trip limits and fail intermittently. Pass
 * { rateLimits: true } — together with ARTIFEX_TEST_RATE_LIMITS=1 — to
 * exercise a limiter for real.
 */
function createApp({ rateLimits = false } = {}) {
  const app = express();
  app.use(cors({ origin: '*' }));
  app.use(express.json());

  if (rateLimits) require('../lib/limiters').applyRateLimits(app);

  app.use('/api/auth', require('../routes/auth'));
  app.use('/api/images', require('../routes/images'));
  app.use('/api/admin', require('../routes/admin'));
  app.use('/api/collections', require('../routes/collections'));
  app.use('/api/tags', require('../routes/tags'));

  return app;
}

// Cleanup
afterAll(() => {
  try {
    const { getDb } = require('../db');
    getDb().close();
  } catch (e) {}
  try { fs.unlinkSync(TEST_DB); } catch (e) {}
  try { fs.unlinkSync(TEST_DB + '-wal'); } catch (e) {}
  try { fs.unlinkSync(TEST_DB + '-shm'); } catch (e) {}
});

module.exports = { createApp, TEST_DB };
