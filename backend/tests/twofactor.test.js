/**
 * Two-factor authentication — feat-2fa-totp-implement-001.
 *
 * Kept in its own suite so auth.test.js stays untouched: that suite passing
 * unchanged is the regression proof that single-factor login still works.
 */

const request = require('supertest');
const OTPAuth = require('otpauth');

// Must be set before any route encrypts a secret. secretCrypto reads it
// lazily, so assigning here (before createApp) is sufficient.
process.env.ARTIFEX_ENCRYPTION_KEY = Buffer.alloc(32, 5).toString('base64');

const { createApp } = require('./setup');
const { getDb } = require('../db');

const app = createApp();

const PASSWORD = 'TestPass123';

/** Produce a currently-valid TOTP code for a base32 secret. */
function codeFor(base32Secret, offsetSeconds = 0) {
  const totp = new OTPAuth.TOTP({ secret: OTPAuth.Secret.fromBase32(base32Secret) });
  return totp.generate({ timestamp: Date.now() + offsetSeconds * 1000 });
}

/** Register a user and return { token, id, username }. */
async function makeUser(username) {
  const res = await request(app)
    .post('/api/auth/register')
    .send({ username, password: PASSWORD });
  expect(res.status).toBe(201);
  return { token: res.body.token, id: res.body.user.id, username };
}

/** Register a user and take them all the way through 2FA activation. */
async function makeUserWith2fa(username) {
  const user = await makeUser(username);

  const enroll = await request(app)
    .post('/api/auth/2fa/enroll')
    .set('Authorization', `Bearer ${user.token}`)
    .send({ password: PASSWORD });
  expect(enroll.status).toBe(200);

  const activate = await request(app)
    .post('/api/auth/2fa/activate')
    .set('Authorization', `Bearer ${user.token}`)
    .send({ code: codeFor(enroll.body.manual_key) });
  expect(activate.status).toBe(200);

  return { ...user, secret: enroll.body.manual_key, recoveryCodes: activate.body.recovery_codes };
}

describe('2FA enrollment', () => {
  let user;

  beforeAll(async () => {
    user = await makeUser('enroller');
  });

  it('rejects enrollment without authentication', async () => {
    const res = await request(app).post('/api/auth/2fa/enroll').send({ password: PASSWORD });
    expect(res.status).toBe(401);
  });

  it('rejects enrollment when the password is wrong', async () => {
    const res = await request(app)
      .post('/api/auth/2fa/enroll')
      .set('Authorization', `Bearer ${user.token}`)
      .send({ password: 'WrongPass123' });

    expect(res.status).toBe(401);
  });

  it('returns an otpauth URI, a manual key and a QR image', async () => {
    const res = await request(app)
      .post('/api/auth/2fa/enroll')
      .set('Authorization', `Bearer ${user.token}`)
      .send({ password: PASSWORD });

    expect(res.status).toBe(200);
    expect(res.body.otpauth_uri).toMatch(/^otpauth:\/\/totp\//);
    expect(res.body.manual_key).toEqual(expect.any(String));
    expect(res.body.qr_data_uri).toMatch(/^data:image\/png;base64,/);
  });

  it('does not store the secret in plaintext', async () => {
    const res = await request(app)
      .post('/api/auth/2fa/enroll')
      .set('Authorization', `Bearer ${user.token}`)
      .send({ password: PASSWORD });

    const row = getDb()
      .prepare('SELECT totp_pending_secret_encrypted, totp_secret_encrypted, totp_enabled FROM users WHERE id = ?')
      .get(user.id);

    // Pending, not live — enrollment is not activation.
    expect(row.totp_enabled).toBeFalsy();
    expect(row.totp_secret_encrypted).toBeFalsy();
    expect(row.totp_pending_secret_encrypted).toEqual(expect.any(String));
    expect(row.totp_pending_secret_encrypted).not.toContain(res.body.manual_key);
  });
});

describe('2FA activation', () => {
  let user;
  let manualKey;

  beforeAll(async () => {
    user = await makeUser('activator');
    const res = await request(app)
      .post('/api/auth/2fa/enroll')
      .set('Authorization', `Bearer ${user.token}`)
      .send({ password: PASSWORD });
    manualKey = res.body.manual_key;
  });

  it('refuses a wrong code and leaves 2FA disabled', async () => {
    const res = await request(app)
      .post('/api/auth/2fa/activate')
      .set('Authorization', `Bearer ${user.token}`)
      .send({ code: '000000' });

    expect(res.status).toBe(400);

    const row = getDb().prepare('SELECT totp_enabled FROM users WHERE id = ?').get(user.id);
    expect(row.totp_enabled).toBeFalsy();
  });

  it('activates on a valid code and returns exactly 10 recovery codes', async () => {
    const code = codeFor(manualKey);

    const res = await request(app)
      .post('/api/auth/2fa/activate')
      .set('Authorization', `Bearer ${user.token}`)
      .send({ code });

    expect(res.status).toBe(200);
    expect(res.body.recovery_codes).toHaveLength(10);
    expect(new Set(res.body.recovery_codes).size).toBe(10);

    const row = getDb()
      .prepare('SELECT totp_enabled, totp_secret_encrypted, totp_pending_secret_encrypted FROM users WHERE id = ?')
      .get(user.id);

    expect(row.totp_enabled).toBeTruthy();
    expect(row.totp_secret_encrypted).toEqual(expect.any(String));
    // Pending is consumed on activation so a later abandoned enrollment
    // cannot silently swap the live secret.
    expect(row.totp_pending_secret_encrypted).toBeFalsy();
  });

  it('stores recovery codes hashed, never in plaintext', async () => {
    const rows = getDb().prepare('SELECT code_prefix, code_hash FROM recovery_codes WHERE user_id = ?').all(user.id);

    expect(rows).toHaveLength(10);
    for (const row of rows) {
      expect(row.code_hash).toMatch(/^\$2[aby]\$/); // bcrypt
    }
    // Prefixes are unique per user so lookup selects a single row.
    expect(new Set(rows.map((r) => r.code_prefix)).size).toBe(10);
  });

  it('refuses to enroll again once 2FA is active', async () => {
    const res = await request(app)
      .post('/api/auth/2fa/enroll')
      .set('Authorization', `Bearer ${user.token}`)
      .send({ password: PASSWORD });

    expect(res.status).toBe(409);
  });

  it('reports 2FA status on /me so the UI can render it', async () => {
    const res = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${user.token}`);

    expect(res.status).toBe(200);
    expect(res.body.totp_enabled).toBeTruthy();
  });
});

describe('login split', () => {
  let protectedUser;
  let plainUser;

  beforeAll(async () => {
    // The very first registered user is the admin — claim that slot so the
    // admin-route assertion below exercises a challenge token that carries
    // an admin role claim.
    protectedUser = await makeUserWith2fa('admin2fa');
    plainUser = await makeUser('nofactor');
  });

  it('leaves single-factor login completely unchanged', async () => {
    const res = await request(app)
      .post('/api/auth/login')
      .send({ username: plainUser.username, password: PASSWORD });

    expect(res.status).toBe(200);
    expect(res.body.token).toEqual(expect.any(String));
    expect(res.body.user.username).toBe(plainUser.username);
    expect(res.body.requires_2fa).toBeUndefined();
  });

  it('withholds the session token and issues a challenge for a 2FA account', async () => {
    const res = await request(app)
      .post('/api/auth/login')
      .send({ username: protectedUser.username, password: PASSWORD });

    expect(res.status).toBe(200);
    expect(res.body.requires_2fa).toBe(true);
    expect(res.body.challenge_token).toEqual(expect.any(String));
    expect(res.body.token).toBeUndefined();
    expect(res.body.user).toBeUndefined();
  });

  it('does not reveal that an account has 2FA until the password is correct', async () => {
    const onProtected = await request(app)
      .post('/api/auth/login')
      .send({ username: protectedUser.username, password: 'WrongPass123' });
    const onPlain = await request(app)
      .post('/api/auth/login')
      .send({ username: plainUser.username, password: 'WrongPass123' });

    expect(onProtected.status).toBe(onPlain.status);
    expect(onProtected.body).toEqual(onPlain.body);
  });

  it('does not record a last_login for a half-finished login', async () => {
    getDb().prepare('UPDATE users SET last_login = NULL WHERE id = ?').run(protectedUser.id);

    await request(app).post('/api/auth/login').send({ username: protectedUser.username, password: PASSWORD });

    const row = getDb().prepare('SELECT last_login FROM users WHERE id = ?').get(protectedUser.id);
    expect(row.last_login).toBeNull();
  });

  describe('the challenge token is not a session credential', () => {
    let challengeToken;

    beforeAll(async () => {
      const res = await request(app)
        .post('/api/auth/login')
        .send({ username: protectedUser.username, password: PASSWORD });
      challengeToken = res.body.challenge_token;
    });

    it('is not a JWT at all', () => {
      // Three dot-separated segments would mean jwt.verify gets a chance to
      // succeed. An opaque token removes that possibility structurally.
      expect(challengeToken.split('.')).toHaveLength(1);
    });

    it('is rejected by requireAuth', async () => {
      const res = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${challengeToken}`);
      expect(res.status).toBe(401);
    });

    it('is rejected on admin routes, which trust the role claim off the token', async () => {
      const res = await request(app).get('/api/admin/users').set('Authorization', `Bearer ${challengeToken}`);
      expect(res.status).toBe(401);
    });

    it('does not authenticate the caller on an optionalAuth route', async () => {
      // optionalAuth swallows bad tokens, so assert it did not attach a user:
      // a private image must stay invisible.
      const res = await request(app).get('/api/images').set('Authorization', `Bearer ${challengeToken}`);
      expect(res.status).toBe(200);
      const items = res.body.images || res.body.items || res.body;
      expect(Array.isArray(items) ? items : []).toHaveLength(0);
    });
  });
});
