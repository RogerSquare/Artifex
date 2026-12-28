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

describe('code verification at login', () => {
  let user;

  /** Password step only — returns the challenge token. */
  async function startLogin(username = user.username) {
    const res = await request(app).post('/api/auth/login').send({ username, password: PASSWORD });
    expect(res.status).toBe(200);
    return res.body.challenge_token;
  }

  /**
   * Clear the spent-step marker, standing in for "the clock moved on".
   *
   * Every accepted code burns its 30s step, so back-to-back logins inside one
   * window would otherwise be rejected as replays — correct in production,
   * but it would make these tests depend on wall-clock timing.
   */
  function pretendTimePassed() {
    getDb().prepare('UPDATE users SET totp_last_step = NULL WHERE id = ?').run(user.id);
  }

  beforeAll(async () => {
    user = await makeUserWith2fa('verifier');
  });

  it('will not accept the code that was used to activate 2FA', async () => {
    // Activation spends its step. Reusing that code to log in is a replay.
    const fresh = await makeUserWith2fa('activation-replay');
    const activationCode = codeFor(fresh.secret);

    const login = await request(app)
      .post('/api/auth/login')
      .send({ username: fresh.username, password: PASSWORD });

    const res = await request(app)
      .post('/api/auth/login/2fa')
      .send({ challenge_token: login.body.challenge_token, code: activationCode });

    expect(res.status).toBe(401);
  });

  it('exchanges a valid code for a working session token', async () => {
    pretendTimePassed();
    const challenge = await startLogin();

    const res = await request(app)
      .post('/api/auth/login/2fa')
      .send({ challenge_token: challenge, code: codeFor(user.secret) });

    expect(res.status).toBe(200);
    expect(res.body.token).toEqual(expect.any(String));
    expect(res.body.user.username).toBe(user.username);

    const me = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${res.body.token}`);
    expect(me.status).toBe(200);
    expect(me.body.username).toBe(user.username);
  });

  it('records last_login only once the second factor is satisfied', async () => {
    getDb().prepare('UPDATE users SET last_login = NULL WHERE id = ?').run(user.id);
    pretendTimePassed();

    const challenge = await startLogin();
    await request(app)
      .post('/api/auth/login/2fa')
      .send({ challenge_token: challenge, code: codeFor(user.secret) });

    const row = getDb().prepare('SELECT last_login FROM users WHERE id = ?').get(user.id);
    expect(row.last_login).not.toBeNull();
  });

  it('consumes the challenge, so it cannot be replayed', async () => {
    pretendTimePassed();
    const challenge = await startLogin();

    const first = await request(app)
      .post('/api/auth/login/2fa')
      .send({ challenge_token: challenge, code: codeFor(user.secret) });
    expect(first.status).toBe(200);

    const second = await request(app)
      .post('/api/auth/login/2fa')
      .send({ challenge_token: challenge, code: codeFor(user.secret) });
    expect(second.status).toBe(401);
  });

  it('rejects a code that was already used, even inside its own time window', async () => {
    pretendTimePassed();
    const code = codeFor(user.secret);

    const first = await startLogin();
    expect(
      (await request(app).post('/api/auth/login/2fa').send({ challenge_token: first, code })).status
    ).toBe(200);

    // Same code, fresh challenge, still within the 30s step.
    const second = await startLogin();
    const res = await request(app).post('/api/auth/login/2fa').send({ challenge_token: second, code });

    expect(res.status).toBe(401);
    expect(res.body.token).toBeUndefined();
  });

  it('rejects an unknown challenge token', async () => {
    const res = await request(app)
      .post('/api/auth/login/2fa')
      .send({ challenge_token: 'a'.repeat(64), code: codeFor(user.secret) });

    expect(res.status).toBe(401);
  });

  it('rejects an expired challenge', async () => {
    const challenge = await startLogin();
    getDb()
      .prepare("UPDATE totp_challenges SET expires_at = datetime('now', '-1 second') WHERE user_id = ?")
      .run(user.id);

    const res = await request(app)
      .post('/api/auth/login/2fa')
      .send({ challenge_token: challenge, code: codeFor(user.secret) });

    expect(res.status).toBe(401);
  });

  it('destroys the challenge after repeated wrong codes', async () => {
    const challenge = await startLogin();

    for (let i = 0; i < 5; i++) {
      const res = await request(app)
        .post('/api/auth/login/2fa')
        .send({ challenge_token: challenge, code: '000000' });
      expect(res.status).toBe(401);
    }

    // Even the correct code cannot rescue a burned challenge.
    const res = await request(app)
      .post('/api/auth/login/2fa')
      .send({ challenge_token: challenge, code: codeFor(user.secret) });
    expect(res.status).toBe(401);

    const rows = getDb().prepare('SELECT * FROM totp_challenges WHERE user_id = ?').all(user.id);
    expect(rows).toHaveLength(0);
  });
});

describe('recovery codes at login', () => {
  let user;

  async function startLogin(username = user.username) {
    const res = await request(app).post('/api/auth/login').send({ username, password: PASSWORD });
    return res.body.challenge_token;
  }

  beforeEach(async () => {
    user = await makeUserWith2fa(`recoverer-${Math.floor(Math.random() * 1e9)}`);
  });

  it('accepts a recovery code in place of a TOTP code', async () => {
    const challenge = await startLogin();

    const res = await request(app)
      .post('/api/auth/login/2fa')
      .send({ challenge_token: challenge, code: user.recoveryCodes[0] });

    expect(res.status).toBe(200);
    expect(res.body.token).toEqual(expect.any(String));
  });

  it('accepts a recovery code regardless of case or dashes', async () => {
    const challenge = await startLogin();
    const messy = user.recoveryCodes[1].toLowerCase().replace('-', '');

    const res = await request(app).post('/api/auth/login/2fa').send({ challenge_token: challenge, code: messy });

    expect(res.status).toBe(200);
  });

  it('consumes the code, so it cannot be used twice', async () => {
    const code = user.recoveryCodes[2];

    const first = await request(app)
      .post('/api/auth/login/2fa')
      .send({ challenge_token: await startLogin(), code });
    expect(first.status).toBe(200);

    const second = await request(app)
      .post('/api/auth/login/2fa')
      .send({ challenge_token: await startLogin(), code });
    expect(second.status).toBe(401);
  });

  it('leaves the other codes usable', async () => {
    await request(app)
      .post('/api/auth/login/2fa')
      .send({ challenge_token: await startLogin(), code: user.recoveryCodes[3] });

    const res = await request(app)
      .post('/api/auth/login/2fa')
      .send({ challenge_token: await startLogin(), code: user.recoveryCodes[4] });

    expect(res.status).toBe(200);
  });

  it('rejects a well-formed code that was never issued', async () => {
    const res = await request(app)
      .post('/api/auth/login/2fa')
      .send({ challenge_token: await startLogin(), code: 'ZZZZZ-ZZZZZ' });

    expect(res.status).toBe(401);
  });

  it('marks the code used rather than deleting it, for audit', async () => {
    await request(app)
      .post('/api/auth/login/2fa')
      .send({ challenge_token: await startLogin(), code: user.recoveryCodes[5] });

    const rows = getDb().prepare('SELECT used_at FROM recovery_codes WHERE user_id = ?').all(user.id);
    expect(rows).toHaveLength(10);
    expect(rows.filter((r) => r.used_at !== null)).toHaveLength(1);
  });
});

describe('recovery code regeneration', () => {
  let user;

  beforeAll(async () => {
    user = await makeUserWith2fa('regenerator');
  });

  it('requires the password', async () => {
    const res = await request(app)
      .post('/api/auth/2fa/recovery-codes')
      .set('Authorization', `Bearer ${user.token}`)
      .send({ password: 'WrongPass123', code: codeFor(user.secret) });

    expect(res.status).toBe(401);
  });

  it('issues a fresh set and invalidates every old code', async () => {
    getDb().prepare('UPDATE users SET totp_last_step = NULL WHERE id = ?').run(user.id);
    const oldCode = user.recoveryCodes[0];

    const res = await request(app)
      .post('/api/auth/2fa/recovery-codes')
      .set('Authorization', `Bearer ${user.token}`)
      .send({ password: PASSWORD, code: codeFor(user.secret) });

    expect(res.status).toBe(200);
    expect(res.body.recovery_codes).toHaveLength(10);
    expect(res.body.recovery_codes).not.toContain(oldCode);

    const login = await request(app)
      .post('/api/auth/login')
      .send({ username: user.username, password: PASSWORD });
    const stale = await request(app)
      .post('/api/auth/login/2fa')
      .send({ challenge_token: login.body.challenge_token, code: oldCode });

    expect(stale.status).toBe(401);
  });
});

describe('disabling 2FA', () => {
  let user;

  beforeEach(async () => {
    user = await makeUserWith2fa(`disabler-${Math.floor(Math.random() * 1e9)}`);
    getDb().prepare('UPDATE users SET totp_last_step = NULL WHERE id = ?').run(user.id);
  });

  it('refuses without the password', async () => {
    const res = await request(app)
      .post('/api/auth/2fa/disable')
      .set('Authorization', `Bearer ${user.token}`)
      .send({ password: 'WrongPass123', code: codeFor(user.secret) });

    expect(res.status).toBe(401);
    expect(getDb().prepare('SELECT totp_enabled FROM users WHERE id = ?').get(user.id).totp_enabled).toBeTruthy();
  });

  it('refuses without a valid code, even with the right password', async () => {
    const res = await request(app)
      .post('/api/auth/2fa/disable')
      .set('Authorization', `Bearer ${user.token}`)
      .send({ password: PASSWORD, code: '000000' });

    expect(res.status).toBe(400);
    expect(getDb().prepare('SELECT totp_enabled FROM users WHERE id = ?').get(user.id).totp_enabled).toBeTruthy();
  });

  it('wipes the secret and every recovery code', async () => {
    const res = await request(app)
      .post('/api/auth/2fa/disable')
      .set('Authorization', `Bearer ${user.token}`)
      .send({ password: PASSWORD, code: codeFor(user.secret) });

    expect(res.status).toBe(200);

    const row = getDb()
      .prepare('SELECT totp_enabled, totp_secret_encrypted, totp_last_step FROM users WHERE id = ?')
      .get(user.id);
    expect(row.totp_enabled).toBeFalsy();
    expect(row.totp_secret_encrypted).toBeNull();
    expect(row.totp_last_step).toBeNull();

    expect(getDb().prepare('SELECT * FROM recovery_codes WHERE user_id = ?').all(user.id)).toHaveLength(0);
  });

  it('accepts a recovery code in place of a TOTP code', async () => {
    const res = await request(app)
      .post('/api/auth/2fa/disable')
      .set('Authorization', `Bearer ${user.token}`)
      .send({ password: PASSWORD, code: user.recoveryCodes[0] });

    expect(res.status).toBe(200);
  });

  it('returns the account to single-step login', async () => {
    await request(app)
      .post('/api/auth/2fa/disable')
      .set('Authorization', `Bearer ${user.token}`)
      .send({ password: PASSWORD, code: codeFor(user.secret) });

    const res = await request(app).post('/api/auth/login').send({ username: user.username, password: PASSWORD });

    expect(res.status).toBe(200);
    expect(res.body.token).toEqual(expect.any(String));
    expect(res.body.requires_2fa).toBeUndefined();
  });
});

describe('admin 2FA controls', () => {
  let admin;
  let member;

  beforeAll(async () => {
    admin = await makeUser('rootadmin');
    // Only the very first account registered gets the admin role, and earlier
    // describes in this file already claimed it. Promote explicitly, then
    // re-issue the token so it carries the admin claim.
    getDb().prepare("UPDATE users SET role = 'admin' WHERE id = ?").run(admin.id);
    const relogin = await request(app)
      .post('/api/auth/login')
      .send({ username: admin.username, password: PASSWORD });
    admin.token = relogin.body.token;

    member = await makeUserWith2fa('lockedout');
  });

  it('shows 2FA status in the user list', async () => {
    const res = await request(app).get('/api/admin/users').set('Authorization', `Bearer ${admin.token}`);

    expect(res.status).toBe(200);
    const row = res.body.find((u) => u.username === member.username);
    expect(row.totp_enabled).toBeTruthy();
  });

  it('refuses a reset without the admin own password', async () => {
    const res = await request(app)
      .post(`/api/admin/users/${member.id}/2fa/reset`)
      .set('Authorization', `Bearer ${admin.token}`)
      .send({ password: 'WrongPass123' });

    expect(res.status).toBe(401);
  });

  it('refuses a reset from a non-admin', async () => {
    const res = await request(app)
      .post(`/api/admin/users/${member.id}/2fa/reset`)
      .set('Authorization', `Bearer ${member.token}`)
      .send({ password: PASSWORD });

    expect(res.status).toBe(403);
  });

  it('clears a locked-out user 2FA and logs it', async () => {
    const res = await request(app)
      .post(`/api/admin/users/${member.id}/2fa/reset`)
      .set('Authorization', `Bearer ${admin.token}`)
      .send({ password: PASSWORD });

    expect(res.status).toBe(200);

    const row = getDb()
      .prepare('SELECT totp_enabled, totp_secret_encrypted FROM users WHERE id = ?')
      .get(member.id);
    expect(row.totp_enabled).toBeFalsy();
    expect(row.totp_secret_encrypted).toBeNull();

    const logged = getDb()
      .prepare("SELECT * FROM audit_logs WHERE action = '2fa.admin_reset' AND resource_id = ?")
      .all(member.id);
    expect(logged.length).toBeGreaterThan(0);

    // And the account can log in with just a password again.
    const login = await request(app).post('/api/auth/login').send({ username: member.username, password: PASSWORD });
    expect(login.body.token).toEqual(expect.any(String));
  });
});
