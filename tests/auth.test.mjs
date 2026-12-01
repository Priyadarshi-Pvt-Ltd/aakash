// Sign-in: email and password, with an emailed 6-digit code only to set a password the first time or to reset it.
// The real server in production mode, a real Postgres schema, mocked Resend and Turnstile.
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import pg from 'pg';
import { startMocks, startServer, build, dbName, dropSchema, TEST_DB } from './helpers.mjs';

const AUTH_SECRET = 'test-auth-secret-0123456789abcdefghijklmnop', ORIGIN = 'https://aakashpriyadarshi.com', ADMIN = 'author@aakashpriyadarshi.com';
const SETA = 'set@aakashpriyadarshi.com', RESETA = 'reset@aakashpriyadarshi.com', LIMA = 'limits@aakashpriyadarshi.com';
const PW = 'correct horse battery', PW2 = 'a different long password';
let mocks, srv, tmp, ipn = 0;
const nextIp = () => `198.18.${Math.floor(ipn / 250) % 250}.${(ipn++ % 250) + 1}`;
before(async () => {
  build(); mocks = await startMocks();
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ap-auth-'));
  srv = await startServer({
    NODE_ENV: 'production', TRUST_PROXY: 'railway', EXTRA_HOSTS: '127.0.0.1:{PORT}', ALLOWED_ORIGINS: ORIGIN,
    RESEND_API_KEY: 'test-resend', RESEND_API_BASE: mocks.base + '/resend',
    TURNSTILE_SECRET: 'test-secret', TURNSTILE_VERIFY_URL: mocks.base + '/turnstile', TURNSTILE_HOSTNAMES: '127.0.0.1',
    ADMIN_EMAILS: ['Author@AakashPriyadarshi.com', ...['set', 'replace', 'tries4', 'tries5', 'expire', 'restore', 'reset', 'limits'].map(x => x + '@aakashpriyadarshi.com')].join(','), AUTH_SECRET, DATA_DIR: tmp, PASS_REFRESH_MS: '150'
  });
});
after(async () => { await srv?.stop(); await mocks?.close(); await dropSchema(dbName(tmp)); fs.rmSync(tmp, { recursive: true, force: true }); });
beforeEach(() => mocks.reset());

const sealAs = (purpose, data) => {
  const key = crypto.createHmac('sha256', AUTH_SECRET).update('admin-' + purpose + '-v1').digest();
  const body = Buffer.from(JSON.stringify(data)).toString('base64url');
  return body + '.' + crypto.createHmac('sha256', key).update(body).digest('base64url');
};
const page = (p, cookie) => fetch(srv.url + p, { headers: cookie ? { Cookie: cookie } : {}, redirect: 'manual' });
async function post(p, body, { origin = ORIGIN, ip = nextIp(), cookie } = {}) {
  const h = { 'Content-Type': 'application/json', 'X-Real-IP': ip }; if (origin) h.Origin = origin; if (cookie) h.Cookie = cookie;
  const r = await fetch(srv.url + p, { method: 'POST', headers: h, body: JSON.stringify(body), redirect: 'manual' });
  let j = null; try { j = await r.json(); } catch {}
  return { status: r.status, j, cookie: (r.headers.get('set-cookie') || '').split(';')[0], setCookie: r.headers.get('set-cookie') };
}
const askCode = (email, o) => post('/api/auth/code', { email, turnstile: 'reset:tok' }, o);
const codeIn = m => m && (m.body.text.match(/\b(\d{6})\b/) || [])[1];
const lastCode = email => codeIn(mocks.state.resend.sent.filter(m => m.body.to[0] === email).at(-1));
const setPw = (email, code, password, o) => post('/api/auth/password', { email, code, password }, o);
const login = (email, password, o) => post('/api/auth/login', { email, password, turnstile: 'login:tok' }, o);
const sql = async (q, p) => { const c = new pg.Client({ connectionString: TEST_DB, options: `-c search_path=${dbName(tmp)}` }); await c.connect(); try { return (await c.query(q, p)).rows; } finally { await c.end(); } };
const signedIn = async cookie => /Signed in as/.test(await (await page('/admin', cookie)).text());

test('sign-in page: email and password, a Turnstile check, private and not indexed; the old link pages just lead to /login', async () => {
  for (const p of ['/admin', '/admin/signature']) {
    const a = await page(p);
    assert.equal(a.status, 303, p); assert.equal(a.headers.get('location'), '/login'); assert.equal(a.headers.get('cache-control'), 'no-store');
  }
  const r = await page('/login'), h = await r.text();
  assert.equal(r.status, 200);
  assert.equal((h.match(/<main\b/g) || []).length, 1, 'one main landmark');
  assert.match(h, /type="password" autocomplete="current-password"/); assert.match(h, /autocomplete="one-time-code"/); assert.match(h, /autocomplete="new-password"/);
  assert.match(h, /<div class="ts-slot" data-action="login">/); assert.match(h, /<div class="ts-slot" data-action="reset">/);
  assert.doesNotMatch(h, /sign-in link/i, 'no more emailed sign-in links');
  assert.equal(r.headers.get('cache-control'), 'no-store'); assert.match(r.headers.get('x-robots-tag'), /noindex/);
  for (const p of ['/login/verify?t=abc', '/admin/auth?t=abc']) { const x = await page(p); assert.equal(x.status, 303, p); assert.equal(x.headers.get('location'), '/login'); }
  for (const p of ['/.admin/index.html', '/.admin/confirm.html']) assert.equal((await page(p)).status, 404, p);
  assert.equal((await post('/api/auth/request', { email: ADMIN })).status, 404, 'the link endpoint is gone');
  const session = await page('/api/auth/session');
  assert.equal(session.status, 200);
  assert.equal(session.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await session.json(), { home: null });
});

test('codes: emailed only to an address that can sign in, with the same answer for anyone else; Turnstile is required', async () => {
  const other = await askCode('someone@example.com');
  assert.equal(other.status, 200); assert.equal(mocks.state.resend.sent.length, 0, 'no email for unknown addresses');
  const mine = await askCode(ADMIN.toUpperCase());
  assert.equal(mine.status, 200); assert.equal(mine.j.message, other.j.message);
  const mail = mocks.state.resend.sent.at(-1);
  assert.deepEqual(mail.body.to, [ADMIN]); assert.equal(mail.body.subject, 'Your code to set your password');
  assert.match(codeIn(mail), /^\d{6}$/); assert.match(mail.body.html, /book-cover\.jpg/, 'the site’s email layout'); assert.match(mail.body.text, /— Aakash Priyadarshi\nAuthor of/);
  assert.doesNotMatch(mail.body.text + mail.body.html, /https?:\/\/\S*\/login\/verify/, 'a code, never a sign-in link');
  for (const turnstile of ['', 'login:tok']) assert.equal((await post('/api/auth/code', { email: ADMIN, turnstile })).status, 403, 'a token made for another form is refused');
  assert.equal((await askCode('not-an-email')).status, 400);
});

test('password: set with the emailed code (checked, counted, single-use), then sign in with it; a safe session cookie', async () => {
  await askCode(SETA); const code = lastCode(SETA);
  assert.equal((await setPw(SETA, code, 'short')).status, 400, 'at least 10 characters');
  assert.equal((await setPw(SETA, code === '000000' ? '111111' : '000000', PW)).status, 400, 'a wrong code');
  const ok = await setPw(SETA, code, PW);
  assert.equal(ok.status, 200, JSON.stringify(ok.j)); assert.equal(ok.j.home, '/admin');
  assert.match(ok.setCookie, /^__Host-ap_admin=[^;]+; Path=\/; HttpOnly; SameSite=Lax; Max-Age=1209600; Secure$/);
  assert.equal(await signedIn(ok.cookie), true);
  const session = await page('/api/auth/session', ok.cookie);
  assert.equal(session.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await session.json(), { home: '/admin' });
  assert.equal((await setPw(SETA, code, PW2)).status, 400, 'a code works once');
  assert.equal((await page('/login', ok.cookie)).headers.get('location'), '/admin', 'already signed in: straight to the tools');
  // sign in
  assert.equal((await login(SETA, PW2)).status, 401);
  const bad = await login(SETA, 'wrong password!!'), nobody = await login('someone@example.com', PW);
  assert.equal(bad.status, 401); assert.equal(nobody.status, 401); assert.equal(bad.j.error, nobody.j.error, 'the same answer whether or not the address has an account');
  assert.equal(bad.cookie, '', 'no session on failure');
  const good = await login(SETA.toUpperCase(), PW);
  assert.equal(good.status, 200); assert.equal(good.j.home, '/admin'); assert.equal(await signedIn(good.cookie), true);
  assert.equal(mocks.state.resend.sent.filter(m => /password/.test(m.body.subject)).length, 1, 'signing in sends no email');
  for (const turnstile of ['', 'reset:tok']) assert.equal((await post('/api/auth/login', { email: SETA, password: PW, turnstile })).status, 403);
  assert.equal((await login(SETA, PW, { origin: 'https://evil.example' })).status, 403, 'cross-site');
});

test('codes: the newest code replaces the last', async () => {
  const email = 'replace@aakashpriyadarshi.com';
  await askCode(email); const first = lastCode(email);
  let second = first;
  for (let n = 0; n < 2 && second === first; n++) { await askCode(email); second = lastCode(email); } // two fresh codes (rarely the same digits)
  if (first !== second) assert.equal((await setPw(email, first, PW)).status, 400, 'the older code no longer works');
  assert.equal((await setPw(email, second, PW)).status, 200, 'the newest one does');
});

test('codes: four wrong tries still leave the code usable; a fifth uses it up', async () => {
  const a = 'tries4@aakashpriyadarshi.com', b = 'tries5@aakashpriyadarshi.com';
  await askCode(a); const ca = lastCode(a), wa = ca === '123456' ? '654321' : '123456';
  for (let i = 0; i < 4; i++) assert.equal((await setPw(a, wa, PW)).status, 400);
  assert.equal((await setPw(a, ca, PW)).status, 200, 'the fifth try, with the right code, works');
  await askCode(b); const cb = lastCode(b), wb = cb === '123456' ? '654321' : '123456';
  for (let i = 0; i < 5; i++) assert.equal((await setPw(b, wb, PW)).status, 400);
  assert.equal((await setPw(b, cb, PW)).status, 400, 'after five wrong tries even the right code is refused');
});

test('codes: an expired code is refused even with tries left', async () => {
  const email = 'expire@aakashpriyadarshi.com';
  await askCode(email); const code = lastCode(email);
  await sql('UPDATE auth_codes SET expires_at = $2 WHERE email = $1', [email, Date.now() - 1000]); // ten minutes later, without waiting
  assert.equal((await setPw(email, code, PW)).status, 400);
  assert.equal((await sql('SELECT attempts FROM auth_codes WHERE email = $1', [email]))[0].attempts, 0, 'not even counted as a try');
});

test('codes: when the email for a new code is refused, the code already sent keeps working', async () => {
  const email = 'restore@aakashpriyadarshi.com';
  await askCode(email); const first = lastCode(email);
  mocks.state.resend.failTimes = 1; mocks.state.resend.failStatus = 422; // Resend refuses the second email outright
  assert.equal((await askCode(email)).status, 502);
  assert.equal((await setPw(email, first, PW)).status, 200, 'the first code still works');
});
test('reset: a new password signs out every other session, and only the new password works', async () => {
  await askCode(RESETA); const a = await setPw(RESETA, lastCode(RESETA), PW);
  const elsewhere = (await login(RESETA, PW)).cookie;
  assert.equal(await signedIn(elsewhere), true);
  await new Promise(r => setTimeout(r, 5));
  await askCode(RESETA); const b = await setPw(RESETA, lastCode(RESETA), PW2);
  assert.equal(b.status, 200);
  assert.equal(await signedIn(elsewhere), false, 'the older session is ended'); assert.equal(await signedIn(a.cookie), false);
  assert.equal(await signedIn(b.cookie), true, 'the session made by the reset works');
  assert.equal((await login(RESETA, PW)).status, 401); assert.equal((await login(RESETA, PW2)).status, 200);
  // a forged-but-valid session from before the change is refused too; one made after it works
  const v = (await sql('SELECT pass_changed_at FROM accounts WHERE email = $1', [RESETA]))[0].pass_changed_at;
  assert.equal(await signedIn('__Host-ap_admin=' + sealAs('session', { e: RESETA, p: v - 1, x: Date.now() + 60e3, k: 's' })), false, 'made from the older password');
  assert.equal(await signedIn('__Host-ap_admin=' + sealAs('session', { e: RESETA, p: v, x: Date.now() + 60e3, k: 's' })), true, 'made from the current password');
  // A refresh that read the table before the reset (simulated: the stored time moves back) can't bring old sessions back.
  await sql('UPDATE accounts SET pass_changed_at = $2 WHERE email = $1', [RESETA, v - 600e3]);
  await new Promise(r => setTimeout(r, 500)); // several refreshes (every 150 ms here)
  assert.equal(await signedIn('__Host-ap_admin=' + sealAs('session', { e: RESETA, p: v - 1, x: Date.now() + 60e3, k: 's' })), false, 'versions only move forward');
});

test('sessions: expired, tampered and wrong-kind tokens are refused; signing out clears the cookie', async () => {
  const now = Date.now(), forged = d => signedIn('__Host-ap_admin=' + sealAs('session', d));
  assert.equal(await forged({ e: ADMIN, x: now + 60e3, k: 's' }), true, 'a valid session works');
  assert.equal(await forged({ e: ADMIN, x: now - 1, k: 's' }), false, 'expired');
  assert.equal(await forged({ e: ADMIN, x: now + 60e3, k: 'l' }), false, 'not a session');
  assert.equal(await forged({ e: 'someone@example.com', x: now + 60e3, k: 's' }), false, 'not an admin');
  const s = sealAs('session', { e: ADMIN, x: now + 60e3, k: 's' }), i = s.lastIndexOf('.') + 1;
  assert.equal(await signedIn('__Host-ap_admin=' + s.slice(0, i) + (s[i] === 'A' ? 'B' : 'A') + s.slice(i + 1)), false, 'tampered');
  const out = await fetch(srv.url + '/api/auth/logout', { method: 'POST', redirect: 'manual', headers: { 'Content-Type': 'application/x-www-form-urlencoded', Origin: ORIGIN, 'X-Real-IP': nextIp() } });
  assert.equal(out.status, 303); assert.match(out.headers.get('set-cookie'), /^__Host-ap_admin=; Path=\/; HttpOnly; SameSite=Lax; Max-Age=0; Secure$/);
});

test('limits: login attempts per address and per IP, code emails per address; a failed email does not use up the limit', async () => {
  const target = 'limit-me@example.com';
  let last; for (let i = 0; i < 9; i++) last = await login(target, 'nope nope nope');
  assert.equal(last.status, 429, 'eight tries per address in 15 minutes, from any IP');
  const ip = nextIp(); for (let i = 0; i < 11; i++) last = await login('ip' + i + '@example.com', 'nope nope nope', { ip });
  assert.equal(last.status, 429, 'ten tries per IP');
  // the admin's email fails: an honest 502, and those failures don't count towards three codes an hour
  mocks.state.resend.failTimes = 100;
  const failed = await askCode(LIMA); assert.equal(failed.status, 502);
  await askCode(LIMA); await askCode(LIMA);
  mocks.state.resend.failTimes = 0;
  for (let i = 0; i < 3; i++) assert.equal((await askCode(LIMA)).status, 200);
  const sent = () => mocks.state.resend.sent.filter(m => m.body.to[0] === LIMA).length;
  assert.equal(sent(), 3);
  await askCode(LIMA); assert.equal(sent(), 3, 'a fourth code within the hour is not sent');
});

test('fail closed: if the password versions can’t be read at start-up, no session is trusted, and public pages still work', async () => {
  // A schema whose "accounts" can't be read (reading it fails), as if the database broke right after connecting.
  const key = tmp + '-broken', schema = dbName(key);
  const c = new pg.Client({ connectionString: TEST_DB }); await c.connect();
  try { await c.query(`CREATE SCHEMA IF NOT EXISTS ${schema}`); await c.query(`CREATE OR REPLACE VIEW ${schema}.accounts AS SELECT 'x'::text AS email, ''::text AS pass_hash, (1 / 0)::bigint AS pass_changed_at, 0::bigint AS created_at`); }
  finally { await c.end(); }
  let s = null;
  try {
    s = await startServer({ NODE_ENV: 'production', EXTRA_HOSTS: '127.0.0.1:{PORT}', ALLOWED_ORIGINS: ORIGIN, ADMIN_EMAILS: ADMIN, AUTH_SECRET, DATA_DIR: key });
    assert.ok(s.logs.some(l => JSON.stringify(l).includes('auth_versions_unavailable')), 'logged');
    const valid = '__Host-ap_admin=' + sealAs('session', { e: ADMIN, x: Date.now() + 60e3, k: 's' });
    const a = await fetch(s.url + '/admin', { headers: { Cookie: valid }, redirect: 'manual' });
    assert.equal(a.status, 303); assert.equal(a.headers.get('location'), '/login', 'a valid-looking session is not trusted');
    assert.equal((await fetch(s.url + '/', { redirect: 'manual' })).status, 200, 'public pages are unaffected');
  } finally { await s?.stop(); await dropSchema(schema); }
});
