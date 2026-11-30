// Stripe payments (hosted Checkout): the real server in production mode with only Stripe keys, a mocked Stripe API,
// Resend and Turnstile, and a real Postgres schema. Razorpay is covered by shop.test.mjs.
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startMocks, startServer, build, ROOT, dbName, dropSchema } from './helpers.mjs';

const AUTH_SECRET = 'test-auth-secret-0123456789abcdefghijklmnop', STRIPE_KEY = 'sk_test_unit0123456789', HOOK = 'whsec_unit_hook_secret';
const ORIGIN = 'https://aakashpriyadarshi.com', ADMIN = 'author@aakashpriyadarshi.com';
let mocks, srv, tmp, cfgFile, ipn = 0;
const nextIp = () => `203.0.113.${(ipn++ % 250) + 1}`;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const shopCfg = () => {
  const c = JSON.parse(fs.readFileSync(path.join(ROOT, 'content/shop.json'), 'utf8'));
  c.enabled = true; c.visible = true; c.shipDays = 3; c.returnDays = 7;
  const cb = c.products.find(p => p.id === 'collector'); cb.price = 2499; cb.shipping = 60; cb.contentsConfirmed = true;
  return c;
};
const env = extra => ({
  NODE_ENV: 'production', TRUST_PROXY: 'railway', EXTRA_HOSTS: '127.0.0.1:{PORT}', ALLOWED_ORIGINS: ORIGIN,
  RESEND_API_KEY: 'test-resend', RESEND_API_BASE: mocks.base + '/resend',
  TURNSTILE_SECRET: 'test-secret', TURNSTILE_VERIFY_URL: mocks.base + '/turnstile', TURNSTILE_HOSTNAMES: '127.0.0.1',
  ADMIN_EMAILS: ADMIN, AUTH_SECRET, DATA_DIR: tmp, SHOP_CONFIG: cfgFile,
  STRIPE_SECRET_KEY: STRIPE_KEY, STRIPE_WEBHOOK_SECRET: HOOK, STRIPE_API_BASE: mocks.base + '/stripe',
  OUTBOX_RETRY_MS: 100, OUTBOX_INTERVAL_MS: 250, SMOKE_WEBHOOK_WAIT_MS: 2500, ...extra
});
before(async () => {
  build();
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ap-stripe-'));
  cfgFile = path.join(tmp, 'shop.json'); fs.writeFileSync(cfgFile, JSON.stringify(shopCfg()));
  mocks = await startMocks();
  srv = await startServer(env());
});
after(async () => { await srv?.stop(); await mocks?.close(); await dropSchema(dbName(tmp)); fs.rmSync(tmp, { recursive: true, force: true }); });
beforeEach(() => mocks.reset());

const seal = (purpose, data) => { const key = crypto.createHmac('sha256', AUTH_SECRET).update('admin-' + purpose + '-v1').digest(); const body = Buffer.from(JSON.stringify(data)).toString('base64url'); return body + '.' + crypto.createHmac('sha256', key).update(body).digest('base64url'); };
const ADMIN_COOKIE = () => '__Host-ap_admin=' + seal('session', { e: ADMIN, x: Date.now() + 3600e3, k: 's' });
async function call(server, method, p, body, { cookie, origin = ORIGIN, headers = {}, raw } = {}) {
  const h = { 'X-Real-IP': nextIp(), ...headers }; if (origin) h.Origin = origin; if (cookie) h.Cookie = cookie; if (body !== undefined || raw !== undefined) h['Content-Type'] = 'application/json';
  const r = await fetch(server.url + p, { method, headers: h, body: raw !== undefined ? raw : body === undefined ? undefined : JSON.stringify(body), redirect: 'manual' });
  const text = await r.text(); let j = null; try { j = JSON.parse(text); } catch {}
  return { status: r.status, j, text };
}
const api = (...a) => call(srv, ...a);
const buyer = (o = {}) => ({ product: 'collector', qty: 1, name: 'Ria Sen', email: 'ria@example.com', phone: '98765 43210', addr1: '12 Lake Road', addr2: '', city: 'Patna', state: 'Bihar', pincode: '800001', country: 'India', consent: true, turnstile: 'checkout:tok', ...o });
const checkout = (o = {}, server = srv) => call(server, 'POST', '/api/shop/checkout', buyer(o), { cookie: ADMIN_COOKIE() });
const sessionOf = j => mocks.state.stripe.sessions.get(new URL(j.stripe.url).pathname.split('/').pop());
const markPaid = (s, pi = 'pi_' + crypto.randomBytes(5).toString('hex')) => Object.assign(s, { status: 'complete', payment_status: 'paid', payment_intent: pi });
const view = j => api('GET', `/api/shop/order?o=${j.order}&k=${j.access}`);
const signed = (obj, { secret = HOOK, t = Math.floor(Date.now() / 1000) } = {}) => { const raw = JSON.stringify(obj); return { raw, headers: { 'Stripe-Signature': `t=${t},v1=${crypto.createHmac('sha256', secret).update(`${t}.${raw}`).digest('hex')}` } }; };
const event = (type, s) => ({ id: 'evt_' + crypto.randomBytes(4).toString('hex'), type, data: { object: s } });
const mailsTo = to => mocks.state.resend.sent.filter(m => JSON.stringify(m.body.to).includes(to));
async function until(fn, what, ms = 5000) { const t0 = Date.now(); while (!(await fn())) { if (Date.now() - t0 > ms) assert.fail('timed out waiting for ' + what); await sleep(25); } }

test('stripe: the signed-in sandbox preview creates Checkout for the catalog product and server-computed total', async () => {
  const publicConfig = (await api('GET', '/api/shop/config')).j;
  assert.equal(publicConfig.on, false, 'the sandbox stays private even with checkout switched on');
  assert.equal((await api('POST', '/api/shop/checkout', buyer())).status, 404);
  const cfg = (await api('GET', '/api/shop/config', undefined, { cookie: ADMIN_COOKIE() })).j;
  assert.equal(cfg.preview, true); assert.equal(cfg.provider, 'stripe'); assert.equal(cfg.key, null, 'no Razorpay key is handed out');
  assert.deepEqual(cfg.products.filter(p => p.buyable).map(p => p.id), ['collector']);
  for (const product of ['paperback', 'kindle', 'hardcover']) assert.equal((await checkout({ product })).status, 404);
  const c = await checkout({ coupon: '', total: 1 });
  assert.equal(c.status, 200, JSON.stringify(c.j));
  assert.equal(c.j.provider, 'stripe'); assert.equal(c.j.rzp, undefined);
  assert.match(c.j.stripe.url, /^https:\/\/checkout\.stripe\.com\//);
  const sent = mocks.state.calls.find(x => x.svc === 'stripe' && x.method === 'POST');
  assert.equal(sent.headers.authorization, 'Bearer ' + STRIPE_KEY);
  assert.equal(sent.headers['idempotency-key'], 'checkout-' + c.j.order, 'a retried create cannot make a second session');
  assert.equal(sent.body.mode, 'payment'); assert.equal(sent.body.client_reference_id, c.j.order);
  assert.equal(sent.body['line_items[0][price_data][unit_amount]'], '255900'); assert.equal(sent.body['line_items[0][quantity]'], '1');
  assert.equal(sent.body['line_items[0][price_data][currency]'], 'inr');
  assert.equal(sent.body['line_items[0][price_data][product]'], 'prod_aakash_unspoken_edition');
  assert.equal(sent.body['line_items[0][price_data][product_data][name]'], undefined);
  assert.match(sent.body['custom_text[submit][message]'], /Includes shipping ₹60/);
  assert.equal(sent.body.success_url, `${ORIGIN}/book/order?o=${c.j.order}&session_id={CHECKOUT_SESSION_ID}`);
  assert.equal(sent.body.success_url.includes(c.j.access), false, 'the order key is never sent to Stripe');
  assert.equal(sent.body.cancel_url, `${ORIGIN}/book/buy?payment=cancelled`);
  const ttl = Number(sent.body.expires_at) - Date.now() / 1000; assert.ok(ttl >= 30 * 60 && ttl <= 24 * 3600, 'Stripe allows 30 minutes to 24 hours');
  assert.equal(JSON.stringify(c.j).includes(STRIPE_KEY), false);
  assert.equal(mocks.state.calls.some(x => x.svc === 'razorpay'), false);
  mocks.state.stripe.fail = 5;
  const down = await checkout();
  assert.equal(down.status, 502); assert.match(down.j.error, /Nothing was charged/);
});

test('stripe: the return confirms only this order’s paid session, for its amount, exactly once', async () => {
  const c = (await checkout({ email: 'ret@example.com' })).j, s = sessionOf(c);
  const confirm = body => api('POST', '/api/shop/confirm', { order: c.order, access: c.access, ...body });
  assert.equal((await confirm({ stripe_session: s.id })).status, 202, 'not paid yet');
  assert.equal((await view(c)).j.status, 'pending');
  const other = (await checkout({ email: 'other@example.com' })).j, os2 = markPaid(sessionOf(other));
  assert.equal((await confirm({ stripe_session: os2.id })).status, 400, 'another order’s paid session does not pay this one');
  assert.equal((await confirm({ razorpay_order_id: 'order_x', razorpay_payment_id: 'pay_x', razorpay_signature: 'f'.repeat(64) })).status, 400, 'a Razorpay-shaped answer is refused, not a crash');
  markPaid(s); s.amount_total += 1;
  assert.equal((await confirm({ stripe_session: s.id })).status, 202, 'the amount must match');
  s.amount_total -= 1;
  assert.equal((await api('POST', '/api/shop/confirm', { order: c.order, access: 'wrong', stripe_session: s.id })).status, 404);
  const ok = await confirm({ stripe_session: s.id });
  assert.equal(ok.status, 200); assert.equal(ok.j.status, 'paid');
  assert.equal((await confirm({ stripe_session: s.id })).j.status, 'paid');
  await until(() => mailsTo('ret@example.com').length >= 1, 'the confirmation');
  await sleep(300);
  assert.equal(mailsTo('ret@example.com').length, 1, 'one confirmation, however many times it is confirmed');
  assert.match(mailsTo('ret@example.com')[0].body.subject, /^\[TEST\] Order/, 'sk_test_ keys make test orders');
});

test('stripe: the signed webhook settles a paid session and refuses bad or stale signatures', async () => {
  const c = (await checkout({ email: 'hook@example.com' })).j, s = markPaid(sessionOf(c));
  const hook = (body, o) => { const x = signed(body, o); return api('POST', '/api/shop/stripe-webhook', undefined, { raw: x.raw, headers: x.headers, origin: null }); };
  assert.equal((await hook(event('checkout.session.completed', s), { secret: 'whsec_wrong' })).status, 400);
  assert.equal((await hook(event('checkout.session.completed', s), { t: Math.floor(Date.now() / 1000) - 600 })).status, 400, 'older than five minutes');
  assert.equal((await api('POST', '/api/shop/stripe-webhook', undefined, { raw: JSON.stringify(event('checkout.session.completed', s)), origin: null })).status, 400, 'no signature');
  assert.equal((await view(c)).j.status, 'pending');
  assert.equal((await hook(event('checkout.session.completed', { ...s, amount_total: 1 }))).status, 200);
  assert.equal((await view(c)).j.status, 'pending', 'a session for another amount is ignored');
  assert.equal((await hook(event('checkout.session.completed', { ...s, payment_status: 'unpaid' }))).status, 200);
  assert.equal((await view(c)).j.status, 'pending', 'completed but unpaid (a delayed method) waits for async_payment_succeeded');
  assert.equal((await hook(event('checkout.session.async_payment_succeeded', s))).status, 200);
  assert.equal((await view(c)).j.status, 'paid');
  assert.equal((await hook(event('checkout.session.completed', s))).status, 200);
  await until(() => mailsTo('hook@example.com').length >= 1, 'the confirmation'); await sleep(300);
  assert.equal(mailsTo('hook@example.com').length, 1, 'settled once');
  // An expiry arriving after the order was paid changes nothing.
  await hook(event('checkout.session.expired', s));
  assert.equal((await view(c)).j.status, 'paid');
});

test('stripe: the admin setup checklist says what is connected without showing any secret', async () => {
  const r = await api('GET', '/api/admin/settings', undefined, { cookie: ADMIN_COOKIE() });
  assert.equal(r.status, 200);
  assert.equal(r.j.provider, 'stripe'); assert.equal(r.j.mode, 'test');
  assert.deepEqual(r.j.products.map(p => p.id), ['collector']);
  assert.match(r.j.blockers.join('\n'), /Live Stripe credentials are required for public checkout/);
  const step = id => r.j.setup.find(x => x.id === id);
  assert.equal(step('storage').done, true);
  assert.equal(step('stripe').done, true); assert.deepEqual(step('stripe').have, { STRIPE_TEST_SECRET_KEY: false, STRIPE_TEST_WEBHOOK_SECRET: false, STRIPE_SECRET_KEY: true, STRIPE_WEBHOOK_SECRET: true, STRIPE_MODE: false });
  assert.ok(step('stripe').steps.some(x => x.includes(ORIGIN + '/api/shop/stripe-webhook')), 'the exact webhook address');
  assert.equal(step('razorpay').done, false); assert.equal(step('razorpay').optional, true, 'Razorpay is optional while Stripe is in use');
  assert.ok(step('razorpay').steps.some(x => x.includes(ORIGIN + '/api/shop/webhook')));
  assert.equal(r.text.includes(STRIPE_KEY) || r.text.includes(HOOK), false, 'never a secret value');
  assert.equal((await api('GET', '/api/admin/settings')).status, 401);
  const page = await call(srv, 'GET', '/admin/settings', undefined, { cookie: ADMIN_COOKIE() });
  assert.match(page.text, /id="setup"[\s\S]*data-setup/);
});

test('stripe: with no payment keys, or a provider chosen without its keys, checkout stays off and says why', async () => {
  const none = await startServer(env({ STRIPE_SECRET_KEY: '', STRIPE_WEBHOOK_SECRET: '', DATA_DIR: tmp + '-none' }));
  const pick = await startServer(env({ PAYMENT_PROVIDER: 'razorpay', DATA_DIR: tmp + '-pick' }));
  try {
    const a = await call(none, 'GET', '/api/admin/settings', undefined, { cookie: ADMIN_COOKIE() });
    assert.equal(a.j.provider, null); assert.equal(a.j.selling, false);
    assert.ok(a.j.blockers.some(b => /No payment provider is connected/.test(b)), JSON.stringify(a.j.blockers));
    assert.equal(a.j.setup.find(x => x.id === 'stripe').done, false); assert.equal(a.j.setup.find(x => x.id === 'stripe').optional, false);
    assert.equal((await call(none, 'GET', '/api/shop/config')).j.on, false);
    assert.equal((await call(none, 'POST', '/api/shop/checkout', buyer())).status, 404, 'nothing is sold');
    assert.equal((await call(none, 'POST', '/api/shop/stripe-webhook', undefined, { raw: '{}', origin: null })).status, 404, 'no webhook without its secret');
    const b = await call(pick, 'GET', '/api/admin/settings', undefined, { cookie: ADMIN_COOKIE() });
    assert.equal(b.j.provider, 'razorpay'); assert.equal(b.j.selling, false);
    assert.ok(b.j.blockers.some(x => /PAYMENT_PROVIDER is razorpay/.test(x)), JSON.stringify(b.j.blockers));
    assert.equal((await call(pick, 'POST', '/api/shop/checkout', buyer())).status, 404, 'Razorpay is not used until its keys are set');
    assert.equal(mocks.state.calls.some(x => x.svc === 'razorpay' || (x.svc === 'stripe' && x.method === 'POST')), false);
  } finally { await none.stop(); await pick.stop(); await dropSchema(dbName(tmp + '-none')); await dropSchema(dbName(tmp + '-pick')); }
});

test('stripe: live checkout offers only the Collector’s Box', async () => {
  const key = tmp + '-live', s = await startServer(env({ DATA_DIR: key, STRIPE_SECRET_KEY: 'rk_live_mock_fixture' }));
  try {
    const config = (await call(s, 'GET', '/api/shop/config')).j;
    assert.equal(config.on, true);
    assert.deepEqual(config.products.filter(p => p.buyable).map(p => p.id), ['collector']);
    for (const product of ['paperback', 'kindle', 'hardcover']) {
      assert.equal((await call(s, 'POST', '/api/shop/quote', { product })).status, 404);
      assert.equal((await call(s, 'POST', '/api/shop/checkout', buyer({ product }))).status, 404);
    }
    assert.equal((await call(s, 'POST', '/api/shop/checkout', buyer())).status, 200);
    assert.equal(mocks.state.calls.filter(c => c.svc === 'stripe' && c.method === 'POST').length, 1);
  } finally { await s.stop(); await dropSchema(dbName(key)); }
});

test('stripe: a box stays reserved until the Stripe page expires, then becomes available again', async () => {
  // holdMinutes is 0.01 (under a second); a Stripe page lasts at least 30 minutes, so the hold must follow the page.
  const file = path.join(tmp, 'shop-hold.json'), c = shopCfg(); c.holdMinutes = 0.01;
  c.products.find(p => p.id === 'collector').limit = 3;
  fs.writeFileSync(file, JSON.stringify(c));
  const key = tmp + '-hold', s = await startServer(env({ SHOP_CONFIG: file, DATA_DIR: key }));
  try {
    const boxes = [];
    for (let i = 0; i < 3; i++) { const r = await checkout({ email: `hold${i}@example.com` }, s); assert.equal(r.status, 200); boxes.push(r.j); }
    const created = Date.now();
    await sleep(1200); // well past the configured hold
    const late = await checkout({ email: 'hold-late@example.com' }, s);
    assert.equal(late.status, 409, 'the three open payment pages still hold all three boxes');
    const sess = sessionOf(boxes[0]);
    assert.ok(sess.expires_at * 1000 < created + 33 * 60e3 + 5000, 'the page closes before the reservation is released (31 min page, 33 min hold)');
    assert.match(late.j.error, /released after 33 minutes/);
    const expiry = signed(event('checkout.session.expired', { ...sess, status: 'expired' }));
    assert.equal((await call(s, 'POST', '/api/shop/stripe-webhook', undefined, { ...expiry, origin: null })).status, 200);
    const first = boxes[0];
    assert.equal((await call(s, 'GET', `/api/shop/order?o=${first.order}&k=${first.access}`)).j.status, 'cancelled');
    assert.equal((await checkout({ email: 'hold-late@example.com' }, s)).status, 200);
  } finally { await s.stop(); await dropSchema(dbName(key)); }
});

test('stripe: a Stripe API address that is not HTTPS is refused, so the key is never sent in clear text', async () => {
  const key = tmp + '-plain', s = await startServer(env({ STRIPE_API_BASE: 'http://api.example.com', DATA_DIR: key }));
  try {
    assert.ok(s.logs.some(l => l.msg === 'payments_refused' || l.event === 'payments_refused' || JSON.stringify(l).includes('payments_refused')), 'logged at start-up');
    const a = await call(s, 'GET', '/api/admin/settings', undefined, { cookie: ADMIN_COOKIE() });
    assert.equal(a.j.provider, null); assert.equal(a.j.selling, false);
    assert.ok(a.j.blockers.some(b => /STRIPE_API_BASE is not an https/.test(b)), JSON.stringify(a.j.blockers));
    assert.equal((await call(s, 'POST', '/api/shop/checkout', buyer())).status, 404, 'nothing is sold');
    assert.equal(mocks.state.calls.some(x => x.svc === 'stripe'), false);
  } finally { await s.stop(); await dropSchema(dbName(key)); }
});

test('stripe: a refused address for the unused provider does not stop the one in use', async () => {
  const key = tmp + '-other', s = await startServer(env({ RAZORPAY_KEY_ID: 'rzp_test_other', RAZORPAY_KEY_SECRET: 'other', RAZORPAY_API_BASE: 'http://api.example.com', DATA_DIR: key }));
  try {
    const a = await call(s, 'GET', '/api/admin/settings', undefined, { cookie: ADMIN_COOKIE() });
    assert.equal(a.j.provider, 'stripe'); assert.equal(a.j.previewPay, true);
    assert.equal((await checkout({}, s)).status, 200, 'Stripe checkout is still available to the admin');
    assert.equal(mocks.state.calls.some(x => x.svc === 'razorpay'), false);
  } finally { await s.stop(); await dropSchema(dbName(key)); }
});

// A refused address must stop confirmations of orders that already exist, too. 0.0.0.0 is not an allowed address, but it still reaches
// the local mock: if a guard were missing, the request (and the key) would arrive there and be recorded.
test('stripe and razorpay: after a restart with a non-HTTPS API address, an existing order is not confirmed and no request is sent', async () => {
  const plain = mocks.base.replace('127.0.0.1', '0.0.0.0');
  const sk = tmp + '-restart-s', rk = tmp + '-restart-r';
  const rzp = { STRIPE_SECRET_KEY: '', STRIPE_WEBHOOK_SECRET: '', RAZORPAY_KEY_ID: 'rzp_test_rs', RAZORPAY_KEY_SECRET: 'rs_secret', RAZORPAY_WEBHOOK_SECRET: 'rs_hook' };
  let s = null, r = null;
  try {
    // Stripe
    s = await startServer(env({ DATA_DIR: sk }));
    const c = (await checkout({ email: 'restart-s@example.com' }, s)).j, sess = markPaid(sessionOf(c));
    await s.stop(); s = null;
    s = await startServer(env({ DATA_DIR: sk, STRIPE_API_BASE: plain + '/stripe' }));
    mocks.state.calls.length = 0;
    const v = await call(s, 'POST', '/api/shop/confirm', { order: c.order, access: c.access, stripe_session: sess.id });
    assert.equal(v.status, 400);
    assert.equal((await call(s, 'GET', `/api/shop/order?o=${c.order}&k=${c.access}`)).j.status, 'pending');
    assert.equal(mocks.state.calls.some(x => x.svc === 'stripe'), false, 'the Stripe key was not sent');
    await s.stop(); s = null;
    // Razorpay
    r = await startServer(env({ ...rzp, DATA_DIR: rk, RAZORPAY_API_BASE: mocks.base + '/razorpay' }));
    const o = (await call(r, 'POST', '/api/shop/checkout', buyer({ email: 'restart-r@example.com' }))).j;
    assert.equal(o.provider, 'razorpay');
    await r.stop(); r = null;
    r = await startServer(env({ ...rzp, DATA_DIR: rk, RAZORPAY_API_BASE: plain + '/razorpay' }));
    mocks.state.calls.length = 0;
    const pay = 'pay_' + crypto.randomBytes(5).toString('hex');
    mocks.state.razorpay.payments.set(pay, { order_id: o.rzp.order_id, amount: o.rzp.amount, status: 'captured' });
    const sig = crypto.createHmac('sha256', 'rs_secret').update(`${o.rzp.order_id}|${pay}`).digest('hex');
    const w = await call(r, 'POST', '/api/shop/confirm', { order: o.order, access: o.access, razorpay_order_id: o.rzp.order_id, razorpay_payment_id: pay, razorpay_signature: sig });
    assert.equal(w.status, 202); assert.equal(w.j.status, 'pending');
    assert.equal(mocks.state.calls.some(x => x.svc === 'razorpay'), false, 'the Razorpay keys were not sent');
  } finally { await s?.stop(); await r?.stop(); await dropSchema(dbName(sk)); await dropSchema(dbName(rk)); }
});

test('stripe: sandbox and live credentials sit side by side; STRIPE_MODE picks one, and every order keeps using its own', async () => {
  const both = { STRIPE_SECRET_KEY: 'rk_live_side_by_side', STRIPE_WEBHOOK_SECRET: 'whsec_live_side', STRIPE_TEST_SECRET_KEY: 'sk_test_sandbox_side', STRIPE_TEST_WEBHOOK_SECRET: 'whsec_sandbox_side' };
  const key = tmp + '-both'; let s = null;
  const hook = (srv2, body, secret) => { const x = signed(body, { secret }); return call(srv2, 'POST', '/api/shop/stripe-webhook', undefined, { raw: x.raw, headers: x.headers, origin: null }); };
  try {
    // With a sandbox key present and no STRIPE_MODE, the sandbox takes payments (the live key is kept, unused).
    s = await startServer(env({ ...both, DATA_DIR: key }));
    let a = (await call(s, 'GET', '/api/admin/settings', undefined, { cookie: ADMIN_COOKIE() })).j;
    assert.equal(a.provider, 'stripe'); assert.equal(a.mode, 'test'); assert.equal(a.previewPay, true);
    const st = a.setup.find(x => x.id === 'stripe');
    assert.deepEqual(st.have, { STRIPE_TEST_SECRET_KEY: true, STRIPE_TEST_WEBHOOK_SECRET: true, STRIPE_SECRET_KEY: true, STRIPE_WEBHOOK_SECRET: true, STRIPE_MODE: false });
    assert.match(st.steps[0], /In use now: sandbox/);
    const c = (await checkout({ email: 'side@example.com' }, s)).j;
    const made = mocks.state.calls.find(x => x.svc === 'stripe' && x.method === 'POST');
    assert.equal(made.headers.authorization, 'Bearer sk_test_sandbox_side', 'the sandbox key creates the session');
    const sess = sessionOf(c);
    assert.equal((await hook(s, event('checkout.session.completed', markPaid(sess)), 'whsec_wrong')).status, 400);
    assert.equal((await hook(s, event('checkout.session.completed', sess), 'whsec_sandbox_side')).status, 200, 'the sandbox endpoint’s secret is accepted');
    assert.equal((await call(s, 'GET', `/api/shop/order?o=${c.order}&k=${c.access}`)).j.status, 'paid');
    const c2 = (await checkout({ email: 'side2@example.com' }, s)).j;
    await s.stop(); s = null;
    // Launch: STRIPE_MODE=live switches new payments to the live key; the sandbox order made before still confirms with the sandbox key.
    s = await startServer(env({ ...both, STRIPE_MODE: 'live', DATA_DIR: key }));
    a = (await call(s, 'GET', '/api/admin/settings', undefined, { cookie: ADMIN_COOKIE() })).j;
    assert.equal(a.mode, 'live'); assert.equal(a.previewPay, false); assert.deepEqual(a.blockers.filter(b => /secret|key/i.test(b)), []);
    mocks.state.calls.length = 0;
    const s2 = markPaid(sessionOf(c2));
    assert.equal((await call(s, 'POST', '/api/shop/confirm', { order: c2.order, access: c2.access, stripe_session: s2.id })).status, 200);
    const look = mocks.state.calls.find(x => x.svc === 'stripe' && x.method === 'GET');
    assert.equal(look.headers.authorization, 'Bearer sk_test_sandbox_side', 'a sandbox session is looked up with the sandbox key, never the live one');
    assert.equal((await hook(s, event('checkout.session.completed', s2), 'whsec_live_side')).status, 200, 'the live endpoint’s secret is accepted too');
    assert.equal(JSON.stringify(a).includes('sk_test_sandbox_side') || JSON.stringify(a).includes('rk_live_side_by_side'), false, 'no key value in admin');
  } finally { await s?.stop(); await dropSchema(dbName(key)); }
});

test('stripe: a live key put in the sandbox slot is refused, so a “test” can never charge real money', async () => {
  const key = tmp + '-slot'; let s = null;
  try {
    s = await startServer(env({ STRIPE_SECRET_KEY: '', STRIPE_WEBHOOK_SECRET: '', STRIPE_TEST_SECRET_KEY: 'sk_live_wrong_slot', STRIPE_TEST_WEBHOOK_SECRET: 'whsec_x', DATA_DIR: key }));
    const a = (await call(s, 'GET', '/api/admin/settings', undefined, { cookie: ADMIN_COOKIE() })).j;
    assert.equal(a.previewPay, false); assert.equal(a.selling, false);
    assert.ok(a.blockers.some(b => /STRIPE_TEST_SECRET_KEY holds a live key/.test(b)), JSON.stringify(a.blockers));
    assert.equal((await checkout({}, s)).status !== 200, true);
    assert.equal(mocks.state.calls.some(x => x.svc === 'stripe'), false, 'the live key was never used');
  } finally { await s?.stop(); await dropSchema(dbName(key)); }
});

// The admin smoke test: makes a ₹1 payment page, reads it back, closes it, and waits for Stripe's signed "expired" webhook.
const sendHook = (server, secret) => sess => { const x = signed(event('checkout.session.expired', sess), { secret }); call(server, 'POST', '/api/shop/stripe-webhook', undefined, { raw: x.raw, headers: x.headers, origin: null }).catch(() => {}); };
const runSmoke = (server, target, cookie = ADMIN_COOKIE()) => call(server, 'POST', '/api/admin/payments/smoke', { target }, { cookie });

test('smoke test: Stripe sandbox end to end, without an order, a charge or a secret in the answer', async () => {
  const targets = (await api('GET', '/api/admin/settings', undefined, { cookie: ADMIN_COOKIE() })).j.smokeTargets;
  assert.deepEqual(targets.map(x => x.id), ['stripe-test'], 'only what has keys can be tested');
  const before = (await api('GET', '/api/admin/orders', undefined, { cookie: ADMIN_COOKIE() })).j.orders.length;
  mocks.state.stripe.onExpire = sendHook(srv, HOOK);
  const r = await runSmoke(srv, 'stripe-test');
  assert.equal(r.status, 200, r.text); assert.equal(r.j.ok, true, JSON.stringify(r.j.steps));
  assert.deepEqual(r.j.steps.map(x => x.name), ['Sandbox key', 'Product in this Stripe account', 'Create a payment page', 'Read it back', 'Close it again', 'Webhook secret', 'Webhook comes back signed']);
  const made = mocks.state.calls.find(x => x.svc === 'stripe' && x.method === 'POST' && x.path.endsWith('/sessions'));
  assert.equal(made.body['line_items[0][price_data][unit_amount]'], '100', 'a ₹1 page');
  assert.equal(made.body['metadata[smoke]'], '1');
  const sess = [...mocks.state.stripe.sessions.values()][0];
  assert.equal(sess.status, 'expired', 'the page is closed again: nobody can pay on it');
  assert.equal(r.text.includes(STRIPE_KEY) || r.text.includes(HOOK), false, 'no key or secret in the result');
  assert.equal((await api('GET', '/api/admin/orders', undefined, { cookie: ADMIN_COOKIE() })).j.orders.length, before, 'no order is created');
  assert.equal((await runSmoke(srv, 'stripe-test', '')).status, 401, 'admins only');
  assert.equal((await runSmoke(srv, 'razorpay')).status, 400, 'a provider without keys can’t be tested');
});

test('smoke test: says what is wrong when the webhook never arrives, is signed with another secret, or Stripe refuses', async () => {
  let r = await runSmoke(srv, 'stripe-test'); // no webhook sent
  assert.equal(r.j.ok, false);
  const last = r.j.steps.at(-1);
  assert.equal(last.name, 'Webhook comes back signed'); assert.equal(last.ok, false);
  assert.match(last.detail, /No event arrived/); assert.match(last.detail, /checkout\.session\.expired/); assert.match(last.detail, /\/api\/shop\/stripe-webhook/);
  mocks.reset(); mocks.state.stripe.onExpire = sendHook(srv, 'whsec_some_other_endpoint');
  r = await runSmoke(srv, 'stripe-test');
  assert.equal(r.j.ok, false); assert.match(r.j.steps.at(-1).detail, /signature didn’t match.*STRIPE_WEBHOOK_SECRET/);
  mocks.reset(); mocks.state.stripe.fail = 2;
  r = await runSmoke(srv, 'stripe-test');
  assert.equal(r.j.ok, false);
  const made = r.j.steps.find(x => x.name === 'Create a payment page');
  assert.equal(made.ok, false); assert.match(made.detail, /Stripe refused \(500\)/); assert.match(made.detail, /Checkout Sessions: Write/);
  assert.equal(r.j.steps.some(x => x.name === 'Webhook comes back signed'), false, 'stops at the first failure');
  // Stripe answers 200 but with something unreadable: that is a failed read-back, and the whole test fails.
  mocks.reset(); mocks.state.stripe.garbleGet = true; mocks.state.stripe.onExpire = sendHook(srv, HOOK);
  r = await runSmoke(srv, 'stripe-test');
  const back = r.j.steps.find(x => x.name === 'Read it back');
  assert.equal(back.ok, false); assert.match(back.detail, /unreadable/);
  assert.equal(r.j.ok, false, 'an unreadable answer is never a pass');
  assert.ok(r.j.steps.every(x => typeof x.ok === 'boolean'));
});

test('smoke test: with sandbox and live keys, each test uses its own key and expects its own webhook secret', async () => {
  const both = { STRIPE_SECRET_KEY: 'rk_live_smoke_live', STRIPE_WEBHOOK_SECRET: 'whsec_smoke_live', STRIPE_TEST_SECRET_KEY: 'rk_test_smoke_test', STRIPE_TEST_WEBHOOK_SECRET: 'whsec_smoke_test' };
  const key = tmp + '-smoke2'; let s = null;
  try {
    s = await startServer(env({ ...both, DATA_DIR: key }));
    const t = (await call(s, 'GET', '/api/admin/settings', undefined, { cookie: ADMIN_COOKIE() })).j.smokeTargets.map(x => x.id);
    assert.deepEqual(t, ['stripe-test', 'stripe-live']);
    mocks.state.stripe.onExpire = sendHook(s, 'whsec_smoke_live');
    let r = await runSmoke(s, 'stripe-live');
    assert.equal(r.j.ok, true, JSON.stringify(r.j.steps));
    assert.ok(mocks.state.calls.filter(x => x.svc === 'stripe').every(x => x.headers.authorization === 'Bearer rk_live_smoke_live'), 'the live test uses only the live key');
    mocks.reset(); mocks.state.stripe.onExpire = sendHook(s, 'whsec_smoke_live');
    r = await runSmoke(s, 'stripe-test');
    assert.equal(r.j.ok, false, 'the sandbox test must come back with the sandbox secret');
    assert.match(r.j.steps.at(-1).detail, /signed with STRIPE_WEBHOOK_SECRET instead/);
    assert.ok(mocks.state.calls.filter(x => x.svc === 'stripe').every(x => x.headers.authorization === 'Bearer rk_test_smoke_test'));
  } finally { await s?.stop(); await dropSchema(dbName(key)); }
});

test('smoke test: Razorpay keys, a ₹1 order read back, and the webhook secret', async () => {
  const key = tmp + '-smoke-r'; let s = null;
  try {
    s = await startServer(env({ STRIPE_SECRET_KEY: '', STRIPE_WEBHOOK_SECRET: '', RAZORPAY_KEY_ID: 'rzp_test_smoke', RAZORPAY_KEY_SECRET: 'smoke_secret', RAZORPAY_WEBHOOK_SECRET: 'smoke_hook', RAZORPAY_API_BASE: mocks.base + '/razorpay', DATA_DIR: key }));
    const t = (await call(s, 'GET', '/api/admin/settings', undefined, { cookie: ADMIN_COOKIE() })).j.smokeTargets.map(x => x.id);
    assert.deepEqual(t, ['razorpay']);
    let r = await runSmoke(s, 'razorpay');
    assert.equal(r.j.ok, true, JSON.stringify(r.j.steps));
    assert.equal(mocks.state.razorpay.orders.length, 1); assert.equal(mocks.state.razorpay.orders[0].amount, 100);
    assert.equal(r.text.includes('smoke_secret') || r.text.includes('rzp_test_smoke'), false);
    mocks.reset(); mocks.state.razorpay.fail = 1;
    r = await runSmoke(s, 'razorpay');
    assert.equal(r.j.ok, false); assert.match(r.j.steps.find(x => x.name === 'Create a payment order').detail, /Razorpay refused \(500\)/);
  } finally { await s?.stop(); await dropSchema(dbName(key)); }
});
