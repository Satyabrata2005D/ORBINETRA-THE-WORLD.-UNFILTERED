import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import app, { csrfOriginGuard, safePathFromUrl } from '../src/app.js';
import { env } from '../src/config/env.js';
import { sessionCookieOptions, verifySessionToken } from '../src/utils/jwt.js';

let server;
let baseUrl;

before(async () => {
  await new Promise((resolve) => {
    server = app.listen(0, () => {
      baseUrl = `http://127.0.0.1:${server.address().port}`;
      resolve();
    });
  });
});

after(async () => {
  await new Promise((resolve) => server.close(resolve));
});

test('Task 5: CSP hardens img-src, connect-src, and frame-ancestors; 404 omits query strings', async () => {
  const res = await fetch(`${baseUrl}/health`);
  const csp = res.headers.get('content-security-policy') || '';
  assert.match(csp, /frame-ancestors 'none'/);
  const imgSrc = csp.match(/img-src ([^;]+)/)?.[1] || '';
  assert.doesNotMatch(imgSrc, /\bhttp:/);
  const connectSrc = csp.match(/connect-src ([^;]+)/)?.[1] || '';
  assert.doesNotMatch(connectSrc, /\bhttps:|\bws:|\bwss:/);
  assert.ok(res.headers.get('permissions-policy'));

  const nf = await fetch(`${baseUrl}/api/nonexistent?email=private@example.com&token=supersecret`);
  assert.equal(nf.status, 404);
  const nfText = await nf.text();
  assert.equal(nfText.includes('private@example.com'), false);
  assert.equal(nfText.includes('supersecret'), false);

  assert.equal(safePathFromUrl('/api/newsletter/unsubscribe?email=a@b.com&token=xyz'), '/api/newsletter/unsubscribe');
});

test('Task 5: CSRF guard rejects missing, malformed, or untrusted Origin/Referer in production', () => {
  const prevEnv = env.nodeEnv;
  const prevClient = env.clientUrl;
  try {
    env.nodeEnv = 'production';
    env.clientUrl = 'https://orbinetra.example';

    const makeRes = () => ({
      statusCode: 200,
      body: null,
      status(code) { this.statusCode = code; return this; },
      json(obj) { this.body = obj; return this; }
    });

    const invoke = (headers) => {
      let calledNext = false;
      const res = makeRes();
      csrfOriginGuard({ method: 'POST', cookies: { session: 'tok' }, headers }, res, () => { calledNext = true; });
      return { calledNext, statusCode: res.statusCode };
    };

    assert.deepEqual(invoke({}), { calledNext: false, statusCode: 403 });
    assert.deepEqual(invoke({ origin: 'https://evil.example' }), { calledNext: false, statusCode: 403 });
    assert.deepEqual(invoke({ referer: 'not-a-valid-url' }), { calledNext: false, statusCode: 403 });
    assert.deepEqual(invoke({ referer: 'https://evil.example/page' }), { calledNext: false, statusCode: 403 });
    assert.deepEqual(invoke({ origin: 'https://orbinetra.example' }), { calledNext: true, statusCode: 200 });
    assert.deepEqual(invoke({ referer: 'https://orbinetra.example/profile' }), { calledNext: true, statusCode: 200 });
  } finally {
    env.nodeEnv = prevEnv;
    env.clientUrl = prevClient;
  }
});

test('Task 5: session cookie defaults to SameSite=Lax and JWT rejects alg=none forgery', () => {
  const prevEnv = env.nodeEnv;
  const prevSameSite = env.cookieSameSite;
  try {
    env.nodeEnv = 'production';
    env.cookieSameSite = 'lax';
    const opts = sessionCookieOptions();
    assert.equal(opts.sameSite, 'lax');
    assert.equal(opts.httpOnly, true);
    assert.equal(opts.secure, true);
  } finally {
    env.nodeEnv = prevEnv;
    env.cookieSameSite = prevSameSite;
  }

  const header = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url');
  const payload = Buffer.from(JSON.stringify({ sub: 'admin', tv: 0 })).toString('base64url');
  assert.throws(() => verifySessionToken(`${header}.${payload}.`));
});
