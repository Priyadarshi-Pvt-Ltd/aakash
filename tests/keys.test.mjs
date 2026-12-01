// Keys in Railway (/admin/settings): which keys are set and whether each service accepts its key. The real server in
// production mode against mocked services, plus a guard that every key the code reads is on the list.
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { startMocks, startServer, build, ROOT, dbName, dropSchema } from './helpers.mjs';
import { keyRegistry } from '../src/keys.mjs';

const AUTH_SECRET = 'test-auth-secret-0123456789abcdefghijklmnop', ORIGIN = 'https://aakashpriyadarshi.com', ADMIN = 'author@aakashpriyadarshi.com';
const K = { kit: 'kit_good_key', resend: 're_good_key', ts: 'ts_good_secret', stest: 'sk_test_good0123', slive: 'sk_live_revoked0123', hook: 'whsec_keys_hook', rzpId: 'rzp_test_keyid', rzpSecret: 'rzp_secret_value', payout: crypto.randomBytes(32).toString('hex') };
let mocks, tmp, ipn = 0;
const servers = [];
const env = extra => ({
  NODE_ENV: 'production', TRUST_PROXY: 'railway', EXTRA_HOSTS: '127.0.0.1:{PORT}', ALLOWED_ORIGINS: ORIGIN, ADMIN_EMAILS: ADMIN, AUTH_SECRET, DATA_DIR: tmp,
  KIT_API_KEY: K.kit, KIT_API_BASE: mocks.base + '/kit', RESEND_API_KEY: K.resend, RESEND_API_BASE: mocks.base + '/resend',
  TURNSTILE_SECRET: K.ts, TURNSTILE_VERIFY_URL: mocks.base + '/turnstile', TURNSTILE_HOSTNAMES: '127.0.0.1',
  STRIPE_TEST_SECRET_KEY: K.stest, STRIPE_TEST_WEBHOOK_SECRET: K.hook, STRIPE_SECRET_KEY: K.slive, STRIPE_API_BASE: mocks.base + '/stripe', PARTNER_PAYOUT_KEY: K.payout, ...extra });
const start = async extra => { const s = await startServer(env(extra)); servers.push(s); return s; };
before(async () => { build(); tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ap-keys-')); mocks = await startMocks(); });
after(async () => { for (const s of servers) await s.stop(); await mocks?.close(); await dropSchema(dbName(tmp)); fs.rmSync(tmp, { recursive: true, force: true }); });
beforeEach(() => { mocks.reset(); for (const k of [K.kit, K.resend, K.stest, K.rzpId + ':' + K.rzpSecret]) mocks.state.keys.good.add(k); mocks.state.turnstile.secret = K.ts; });

const seal = (purpose, data) => { const key = crypto.createHmac('sha256', AUTH_SECRET).update('admin-' + purpose + '-v1').digest(); const body = Buffer.from(JSON.stringify(data)).toString('base64url'); return body + '.' + crypto.createHmac('sha256', key).update(body).digest('base64url'); };
const COOKIE = () => '__Host-ap_admin=' + seal('session', { e: ADMIN, x: Date.now() + 3600e3, k: 's' });
async function call(s, method, p, body, cookie = COOKIE()) {
  const h = { 'X-Real-IP': `203.0.113.${(ipn++ % 250) + 1}`, Origin: ORIGIN, 'Content-Type': 'application/json' }; if (cookie) h.Cookie = cookie;
  const r = await fetch(s.url + p, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await r.text(); let j = null; try { j = JSON.parse(text); } catch {}
  return { status: r.status, j, text };
}
const byId = r => Object.fromEntries(r.j.keys.map(k => [k.id, k]));
const noSecrets = text => { for (const v of [...Object.values(K), AUTH_SECRET]) assert.ok(!text.includes(v), 'a key value leaked into the answer'); };

test('keys: the settings list which keys are set, without their values', async () => {
  const s = await start();
  const r = await call(s, 'GET', '/api/admin/settings');
  assert.equal(r.status, 200); noSecrets(r.text);
  const k = Object.fromEntries(r.j.keys.map(x => [x.id, x]));
  assert.equal(k['stripe-test'].set, true); assert.equal(k.razorpay.set, false); assert.deepEqual(k.razorpay.have, { RAZORPAY_KEY_ID: false, RAZORPAY_KEY_SECRET: false });
  assert.equal(k['stripe-test-hook'].checkable, false); assert.equal(k.kit.checkable, true);
});

test('keys: each set key is checked against its service: HTTP 200 for a working key, the real status for a rejected one', async () => {
  const s = await start();
  const r = await call(s, 'POST', '/api/admin/keys/check', {});
  assert.equal(r.status, 200, r.text); noSecrets(r.text);
  const k = byId(r);
  for (const id of ['kit', 'resend', 'turnstile', 'stripe-test']) { assert.equal(k[id].state, 'ok', id + ': ' + k[id].detail); assert.equal(k[id].http, 200, id); }
  assert.equal(k['stripe-live'].state, 'failed'); assert.equal(k['stripe-live'].http, 401, 'a revoked key shows Stripe’s answer');
  assert.equal(k.database.state, 'ok'); assert.equal(k.auth.state, 'ok');
  assert.equal(k['partner-payout'].state, 'ok'); assert.equal(k['partner-payout'].http, null);
  assert.equal(k.razorpay.state, 'not_set'); assert.equal(k['razorpay-hook'].state, 'not_set');
  assert.equal(k['stripe-test-hook'].state, 'set'); assert.equal(k['stripe-live-hook'].state, 'not_set');
  // read-only: no email, no payment page, no subscriber change
  assert.equal(mocks.state.resend.sent.length, 0);
  assert.ok(mocks.state.calls.every(c => c.method === 'GET' || c.svc === 'turnstile'), 'only reads (and the Turnstile check)');
  assert.ok(s.logs.some(l => l.type === 'keys_checked'), 'the result is logged'); noSecrets(JSON.stringify(s.logs));
});

test('keys: a rejected secret, a sending-only Resend key, and Razorpay keys once set', async () => {
  const s = await start({ RAZORPAY_KEY_ID: K.rzpId, RAZORPAY_KEY_SECRET: K.rzpSecret, RAZORPAY_API_BASE: mocks.base + '/razorpay', TURNSTILE_SECRET: 'ts_wrong' });
  mocks.state.keys.resendRestricted = true;
  const k = byId(await call(s, 'POST', '/api/admin/keys/check', {}));
  assert.equal(k.razorpay.state, 'ok'); assert.equal(k.razorpay.http, 200);
  assert.equal(k.turnstile.state, 'failed'); assert.match(k.turnstile.detail, /rejects the secret/);
  assert.equal(k.resend.state, 'ok', 'a sending-only key is a working key'); assert.equal(k.resend.http, 401); assert.match(k.resend.detail, /sending-only/);
  mocks.state.keys.good.delete(K.kit);
  assert.equal(byId(await call(s, 'POST', '/api/admin/keys/check', {})).kit.http, 401);
});

test('keys: a live key in the sandbox slot is flagged without being sent; only admins can check', async () => {
  const s = await start({ STRIPE_TEST_SECRET_KEY: 'sk_live_in_wrong_slot', STRIPE_SECRET_KEY: '' });
  const r = await call(s, 'POST', '/api/admin/keys/check', {});
  assert.equal(byId(r)['stripe-test'].state, 'failed'); assert.match(byId(r)['stripe-test'].detail, /live key/);
  assert.ok(!mocks.state.calls.some(c => c.svc === 'stripe'), 'the live key never went to Stripe from the sandbox check');
  assert.equal((await call(s, 'POST', '/api/admin/keys/check', {}, null)).status, 401);
  const s2 = await start({ STRIPE_TEST_SECRET_KEY: '', STRIPE_SECRET_KEY: 'sk_test_in_live_slot' });
  const live = byId(await call(s2, 'POST', '/api/admin/keys/check', {}))['stripe-live'];
  assert.equal(live.state, 'failed'); assert.match(live.detail, /sandbox key/);
  assert.ok(!mocks.state.calls.some(c => c.svc === 'stripe'), 'a sandbox key in the live slot is not reported as a working live key');
});

test('keys: every key or secret the code reads from Railway is on the Keys list (the rule in docs/OPERATIONS.md)', () => {
  const listed = new Set(keyRegistry({ env: () => '', storeReady: async () => false }).flatMap(k => [...k.vars, ...Object.values(k.alt || {})]));
  const src = fs.readdirSync(path.join(ROOT, 'src')).filter(f => f.endsWith('.mjs')).map(f => fs.readFileSync(path.join(ROOT, 'src', f), 'utf8')).join('\n');
  const read = new Set([...src.matchAll(/env\(\s*'([A-Z0-9_]+)'/g)].map(m => m[1]).concat(src.includes("env('DATABASE_URL')") ? ['DATABASE_URL'] : []));
  const secretLike = [...read].filter(n => /(_KEY|_SECRET|_TOKEN|_PASSWORD|^RESEND_API$|^DATABASE_URL$)/.test(n) && !/_KEY_ID$/.test(n) || /^RAZORPAY_KEY_ID$/.test(n));
  const missing = secretLike.filter(n => !listed.has(n));
  assert.deepEqual(missing, [], 'add these to src/keys.mjs with a read-only check: ' + missing.join(', '));
  assert.match(fs.readFileSync(path.join(ROOT, 'docs/OPERATIONS.md'), 'utf8'), /Keys in Railway/, 'the rule is documented');
});

test('keys: a redirect is never followed, so a key or secret is never sent on to another address', async () => {
  const seen = [];
  const sink = http.createServer((req, res) => { let b = ''; req.on('data', d => { b += d; }); req.on('end', () => { seen.push({ h: req.headers, b }); res.end('{}'); }); });
  await new Promise(r => sink.listen(0, '127.0.0.1', r));
  const to = `http://127.0.0.1:${sink.address().port}`;
  const hop = http.createServer((req, res) => { res.writeHead(307, { Location: to + req.url }); res.end(); });
  await new Promise(r => hop.listen(0, '127.0.0.1', r));
  const from = `http://127.0.0.1:${hop.address().port}`;
  try {
    const s = await start({ KIT_API_BASE: from, TURNSTILE_VERIFY_URL: from + '/siteverify', TURNSTILE_SECRET: '' });
    seen.length = 0; // start-up calls are not part of this check
    const s2env = await start({ KIT_API_BASE: mocks.base + '/kit', TURNSTILE_VERIFY_URL: from + '/siteverify' });
    seen.length = 0;
    const k = byId(await call(s, 'POST', '/api/admin/keys/check', {}));
    const k2 = byId(await call(s2env, 'POST', '/api/admin/keys/check', {}));
    assert.equal(k.kit.state, 'failed'); assert.equal(k2.turnstile.state, 'failed');
    assert.deepEqual(seen.filter(x => x.h['x-kit-api-key'] || x.b.includes(K.ts)), [], 'nothing with a key reached the other address');
  } finally { await new Promise(r => hop.close(r)); await new Promise(r => sink.close(r)); }
});
