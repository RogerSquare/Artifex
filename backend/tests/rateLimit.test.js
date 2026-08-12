/**
 * Rate limiting — feat-2fa-totp-implement-001, decision 7.
 *
 * The limiters are skipped under NODE_ENV=test so ordinary suites don't trip
 * them. This suite opts back in, so "the 2FA verify endpoint is rate limited"
 * is a tested claim rather than an inspected one.
 */

process.env.ARTIFEX_TEST_RATE_LIMITS = '1';
process.env.ARTIFEX_ENCRYPTION_KEY = Buffer.alloc(32, 3).toString('base64');

const request = require('supertest');
const { createApp } = require('./setup');

const app = createApp({ rateLimits: true });

const PASSWORD = 'TestPass123';

describe('2FA verify endpoint rate limiting', () => {
  it('stops runaway guessing against a single challenge', async () => {
    const challenge = 'b'.repeat(64);

    // The limiter allows 5 attempts per challenge; the 6th must be refused
    // before any verification work happens.
    const statuses = [];
    for (let i = 0; i < 6; i++) {
      const res = await request(app)
        .post('/api/auth/login/2fa')
        .send({ challenge_token: challenge, code: '000000' });
      statuses.push(res.status);
    }

    expect(statuses.slice(0, 5)).toEqual([401, 401, 401, 401, 401]);
    expect(statuses[5]).toBe(429);
  });

  it('keys on the challenge, so one user cannot lock out another', async () => {
    const mine = 'c'.repeat(64);
    for (let i = 0; i < 6; i++) {
      await request(app).post('/api/auth/login/2fa').send({ challenge_token: mine, code: '000000' });
    }

    // A different challenge still gets its own budget.
    const theirs = await request(app)
      .post('/api/auth/login/2fa')
      .send({ challenge_token: 'd'.repeat(64), code: '000000' });

    expect(theirs.status).toBe(401);
  });

  it('does not let code attempts drain the password-attempt budget', async () => {
    const challenge = 'e'.repeat(64);
    for (let i = 0; i < 6; i++) {
      await request(app).post('/api/auth/login/2fa').send({ challenge_token: challenge, code: '000000' });
    }

    // /api/auth/login is a prefix mount that also matches /login/2fa. If the
    // subpath were not excluded, the calls above would have eaten the
    // password limiter's allowance too.
    const res = await request(app)
      .post('/api/auth/login')
      .send({ username: 'nobody', password: PASSWORD });

    expect(res.status).not.toBe(429);
  });
});
