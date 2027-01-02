// Test helpers: in-process mocks of Kit, Resend and Turnstile, and a launcher for the real server as a child process.
// Nothing here talks to the real services, so tests never send email or touch real subscribers.
import http from 'node:http';
import { spawn, execFileSync } from 'node:child_process';
import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const DIST = path.join(ROOT, 'dist');

export function build(env = {}) {
  const merged = { ...process.env, ...env };
  const out = path.resolve(merged.DIST_DIR || path.join(ROOT, 'dist')); // same rule as src/build.mjs
  const clock = merged.AP_TEST_NOW ? ['--require', path.join(ROOT, 'tests/fixed-clock.cjs')] : [];
  execFileSync(process.execPath, [...clock, path.join(ROOT, 'src/build.mjs')], { cwd: ROOT, env: merged, stdio: 'pipe' });
  return JSON.parse(fs.readFileSync(path.join(out, '.routes.json'), 'utf8'));
}

const readBody = req => new Promise(r => { let b = ''; req.on('data', c => b += c); req.on('end', () => r(b)); });

// One mock server that answers like Kit v4, Resend and Turnstile siteverify. Behaviour is driven by `state`.
export async function startMocks() {
  const state = {
    calls: [],                 // { svc, method, path, body, headers }
    kit: { subscribers: new Map(), staleList: new Map(), byIdGate: null, byIdGateSkip: 0, failNext: [], authFail: false, tagFail: false, lookupFail: false, fieldFail: false, listPages: null, delayMs: 0, inflightList: 0, maxInflightList: 0 },
    resend: { verified: true, failTimes: 0, sent: [], delayMs: 0, gate: null, started: 0, onStart: null },
    turnstile: { success: true, action: null, hostname: '127.0.0.1', status: 200, secret: null },
    keys: { good: new Set(), resendRestricted: false }, // key checks: keys the mocked services accept
    razorpay: { orders: [], fail: 0, payments: new Map() }, // payments: id → { order_id, amount, status }, registered by tests
    stripe: { sessions: new Map(), fail: 0, onExpire: null, garbleGet: false } // Checkout Sessions by id; tests set payment_status to 'paid'
  };
  let nextId = 1000;
  const server = http.createServer(async (req, res) => {
    const raw = await readBody(req); let body = null; try { body = raw ? JSON.parse(raw) : null; } catch { body = raw; }
    const url = new URL(req.url, 'http://x'), p = url.pathname;
    const send = (s, o, h = {}) => { res.writeHead(s, { 'Content-Type': 'application/json', ...h }); res.end(JSON.stringify(o)); };
    // Turnstile
    if (p === '/turnstile') {
      const form = new URLSearchParams(raw);
      state.calls.push({ svc: 'turnstile', method: req.method, path: p, body: Object.fromEntries(form) });
      if (state.turnstile.status !== 200) return send(state.turnstile.status, {});
      if (state.turnstile.secret && form.get('secret') !== state.turnstile.secret) return send(200, { success: false, 'error-codes': ['invalid-input-secret'] });
      if (form.get('response') === 'XXXX.DUMMY.TOKEN.XXXX') return send(200, { success: false, 'error-codes': ['invalid-input-response'] });
      if (!state.turnstile.success) return send(200, { success: false, 'error-codes': ['invalid-input-response'] });
      return send(200, { success: true, action: state.turnstile.action ?? form.get('response').split(':')[0], hostname: state.turnstile.hostname });
    }
    // Key checks: read-only list endpoints that answer 200 only for a key in state.keys.good
    const bearer = String(req.headers.authorization || '').replace(/^Bearer /, ''), basic = String(req.headers.authorization || '').startsWith('Basic ') ? Buffer.from(req.headers.authorization.slice(6), 'base64').toString() : '';
    if (p === '/stripe/v1/checkout/sessions' && req.method === 'GET') { state.calls.push({ svc: 'stripe', method: 'GET', path: p }); return state.keys.good.has(bearer) ? send(200, { object: 'list', data: [] }) : send(401, { error: { message: 'Invalid API Key provided: ' + bearer } }); }
    if (p === '/razorpay/v1/orders' && req.method === 'GET') { state.calls.push({ svc: 'razorpay', method: 'GET', path: p }); return state.keys.good.has(basic) ? send(200, { entity: 'collection', items: [] }) : send(401, { error: { description: 'Authentication failed' } }); }
    if (p === '/kit/account' && req.method === 'GET') { state.calls.push({ svc: 'kit', method: 'GET', path: '/account' }); return state.keys.good.has(req.headers['x-kit-api-key']) ? send(200, { user: {}, account: {} }) : send(401, { errors: ['The access token is invalid'] }); }
    if (p === '/resend/domains' && req.method === 'GET' && state.keys.good.size) { state.calls.push({ svc: 'resend', method: 'GET', path: '/domains' });
      if (!state.keys.good.has(bearer)) return send(401, { name: 'validation_error', message: 'API key is invalid' });
      if (state.keys.resendRestricted) return send(401, { name: 'restricted_api_key', message: 'This API key is restricted to only send emails' }); }
    // Razorpay orders API
    if (p === '/razorpay/v1/orders' && req.method === 'POST') {
      state.calls.push({ svc: 'razorpay', method: req.method, path: p, body, headers: req.headers });
      if (state.razorpay.fail > 0) { state.razorpay.fail--; return send(500, { error: { description: 'boom' } }); }
      const o = { id: 'order_' + (state.razorpay.orders.length + 1) + Date.now().toString(36), entity: 'order', amount: body.amount, currency: body.currency, receipt: body.receipt, status: 'created' };
      state.razorpay.orders.push(o); return send(200, o);
    }
    const ro = p.match(/^\/razorpay\/v1\/orders\/(order_[A-Za-z0-9]+)$/);
    if (ro && req.method === 'GET') {
      state.calls.push({ svc: 'razorpay', method: req.method, path: p, headers: req.headers });
      const o = state.razorpay.orders.find(x => x.id === ro[1]);
      return o ? send(200, o) : send(404, { error: { description: 'The id provided does not exist' } });
    }
    const rp = p.match(/^\/razorpay\/v1\/payments\/(pay_[A-Za-z0-9]+)(\/capture)?$/);
    if (rp) {
      state.calls.push({ svc: 'razorpay', method: req.method, path: p, body });
      const pay = state.razorpay.payments.get(rp[1]);
      if (!pay) return send(400, { error: { code: 'BAD_REQUEST_ERROR', description: 'The id provided does not exist' } });
      if (rp[2] && req.method === 'POST') { if (pay.status !== 'authorized' || body.amount !== pay.amount) return send(400, { error: {} }); pay.status = 'captured'; }
      return send(200, { id: rp[1], entity: 'payment', ...pay });
    }
    // Stripe Checkout Sessions (form-encoded bodies, like the real API)
    if (p === '/stripe/v1/checkout/sessions' && req.method === 'POST') {
      const form = Object.fromEntries(new URLSearchParams(raw));
      state.calls.push({ svc: 'stripe', method: req.method, path: p, body: form, headers: req.headers });
      if (state.stripe.fail > 0) { state.stripe.fail--; return send(500, { error: { message: 'boom' } }); }
      const idem = req.headers['idempotency-key'];
      const again = idem && [...state.stripe.sessions.values()].find(x => x._idem === idem);
      if (again) return send(200, again);
      const id = 'cs_test_' + crypto.randomBytes(8).toString('hex');
      const qty = Number(form['line_items[0][quantity]']), unit = Number(form['line_items[0][price_data][unit_amount]']);
      const sess = { id, object: 'checkout.session', _idem: idem, url: 'https://checkout.stripe.com/c/pay/' + id, status: 'open', payment_status: 'unpaid', payment_intent: null,
        amount_total: qty * unit, currency: form['line_items[0][price_data][currency]'], client_reference_id: form.client_reference_id, customer_email: form.customer_email,
        metadata: { order: form['metadata[order]'], product: form['metadata[product]'], smoke: form['metadata[smoke]'] }, success_url: form.success_url, cancel_url: form.cancel_url, expires_at: Number(form.expires_at) };
      state.stripe.sessions.set(id, sess); return send(200, sess);
    }
    const ex = p.match(/^\/stripe\/v1\/checkout\/sessions\/([A-Za-z0-9_]+)\/expire$/);
    if (ex && req.method === 'POST') {
      state.calls.push({ svc: 'stripe', method: req.method, path: p, headers: req.headers });
      const sess = state.stripe.sessions.get(ex[1]);
      if (!sess) return send(404, { error: { message: 'No such checkout.session' } });
      sess.status = 'expired';
      if (state.stripe.onExpire) setTimeout(() => state.stripe.onExpire(sess), 50); // like Stripe: the webhook follows shortly after
      return send(200, sess);
    }
    const sp = p.match(/^\/stripe\/v1\/checkout\/sessions\/([A-Za-z0-9_]+)$/);
    if (sp && req.method === 'GET') {
      state.calls.push({ svc: 'stripe', method: req.method, path: p, headers: req.headers });
      const sess = state.stripe.sessions.get(sp[1]);
      if (state.stripe.garbleGet) { res.writeHead(200, { 'Content-Type': 'application/json' }); return res.end('<html>not json'); }
      return sess ? send(200, sess) : send(404, { error: { type: 'invalid_request_error', message: 'No such checkout.session' } });
    }
    // Resend
    if (p.startsWith('/resend')) {
      const rp = p.slice('/resend'.length);
      state.calls.push({ svc: 'resend', method: req.method, path: rp, body, headers: req.headers });
      if (rp === '/domains' && req.method === 'GET') return send(200, { data: [{ id: 'dom1', name: 'aakashpriyadarshi.com', status: state.resend.verified ? 'verified' : 'pending' }] });
      if (rp === '/domains/dom1') return send(200, { id: 'dom1', name: 'aakashpriyadarshi.com', status: state.resend.verified ? 'verified' : 'pending', records: [] });
      if (rp === '/emails') {
        if (state.resend.delayMs) await new Promise(r => setTimeout(r, state.resend.delayMs));
        if (state.resend.gate) { state.resend.started++; if (state.resend.onStart) state.resend.onStart(); await state.resend.gate; } // tests hold deliveries open explicitly
        if (state.resend.failTimes > 0) { state.resend.failTimes--; return send(state.resend.failStatus || 500, { message: 'boom' }); }
        state.resend.sent.push({ body, idem: req.headers['idempotency-key'] });
        return send(200, { id: 'email_' + state.resend.sent.length });
      }
      return send(404, {});
    }
    // Kit
    if (p.startsWith('/kit')) {
      const kp = p.slice('/kit'.length), K = state.kit;
      const findSub = e => K.subscribers.get(e) || (K.listPages || []).flat().find(s => s.email_address === e);
      state.calls.push({ svc: 'kit', method: req.method, path: kp, body });
      if (K.authFail) return send(401, { errors: ['unauthorised'] });
      const f = K.failNext.shift(); if (f) return send(f, { errors: ['transient'] }, f === 429 ? { 'Retry-After': '0.05' } : {});
      if (kp === '/subscribers' && req.method === 'GET' && !url.searchParams.has('email_address')) {
        // paginated list for reconciliation
        K.inflightList++; K.maxInflightList = Math.max(K.maxInflightList, K.inflightList);
        if (K.delayMs) await new Promise(r => setTimeout(r, K.delayMs));
        K.inflightList--;
        const pages = K.listPages || [[...K.subscribers.values()]];
        const idx = url.searchParams.get('after') ? Number(url.searchParams.get('after')) : 0;
        return send(200, { subscribers: pages[idx] || [], pagination: { has_next_page: idx + 1 < pages.length, end_cursor: String(idx + 1) } });
      }
      if (kp === '/subscribers' && req.method === 'GET') {
        if (K.lookupFail) return send(500, {});
        const e = url.searchParams.get('email_address');
        const s = K.staleList.has(e) ? K.staleList.get(e) : findSub(e); // staleList simulates Kit's list lagging (null = not listed yet)
        return send(200, { subscribers: s ? [s] : [] });
      }
      if (kp === '/subscribers' && req.method === 'POST') {
        let s = K.subscribers.get(body.email_address);
        // Kit v4 upsert: a new record returns 201; an existing one keeps its state and returns 200
        if (!s) { s = { id: nextId++, email_address: body.email_address, state: body.state, fields: { ...(body.fields || {}) }, tags: [] }; K.subscribers.set(body.email_address, s); return send(201, { subscriber: s }); }
        Object.assign(s.fields, body.fields || {}); if (body.first_name) s.first_name = body.first_name; // Kit's upsert overwrites the name
        return send(200, { subscriber: s });
      }
      const byId = id => [...K.subscribers.values(), ...(K.listPages || []).flat()].find(s => s.id === Number(id));
      const one = kp.match(/^\/subscribers\/(\d+)(\/tags)?$/);
      if (one && req.method === 'GET') {
        if (K.byIdGate && !one[2]) { if (K.byIdGateSkip > 0) K.byIdGateSkip--; else await K.byIdGate; } // hold authoritative reads until a test is ready
        const s = byId(one[1]); if (!s) return send(404, { errors: ['Not Found'] });
        if (one[2] && s.tagPages) { const idx = Number(url.searchParams.get('after') || 0); return send(200, { tags: s.tagPages[idx] || [], pagination: { has_next_page: idx + 1 < s.tagPages.length, end_cursor: String(idx + 1) } }); }
        return one[2] ? send(200, { tags: s.tags || [] }) : send(200, { subscriber: { id: s.id, email_address: s.email_address, state: s.state, fields: s.fields } });
      }
      const put = kp.match(/^\/subscribers\/(\d+)$/);
      if (put && req.method === 'PUT') { if (K.fieldFail || (K.putFail || []).shift()) return send(500, {}); for (const s of [...K.subscribers.values(), ...(K.listPages || []).flat()]) if (s.id === Number(put[1])) { Object.assign(s.fields, body.fields || {}); if (body.first_name) s.first_name = body.first_name; } return send(200, {}); }
      if (/^\/forms\/\d+\/subscribers$/.test(kp)) { const s = K.subscribers.get(body.email_address); return send(201, { subscriber: s || { state: 'inactive' } }); }
      const tg = kp.match(/^\/tags\/(\d+)\/subscribers$/);
      if (tg && req.method === 'POST') {
        if (K.tagFail === true || (Array.isArray(K.tagFail) && K.tagFail.includes(Number(tg[1])))) return send(500, {});
        const s = findSub(body.email_address); if (s) { s.tags ||= []; if (!s.tags.some(t => t.id === Number(tg[1]))) s.tags.push({ id: Number(tg[1]) }); }
        return send(201, {});
      }
      if (/^\/tags\/\d+\/subscribers$/.test(kp) && req.method === 'GET') return send(200, { subscribers: [] });
      return send(404, {});
    }
    send(404, {});
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  return { state, base, close: () => new Promise(r => server.close(r)), reset() { state.calls.length = 0; state.kit.subscribers.clear(); state.kit.staleList.clear(); Object.assign(state.kit, { byIdGate: null, byIdGateSkip: 0, failNext: [], authFail: false, tagFail: false, lookupFail: false, fieldFail: false, listPages: null, delayMs: 0, inflightList: 0, maxInflightList: 0 }); Object.assign(state.resend, { verified: true, failTimes: 0, failStatus: 500, sent: [], delayMs: 0, gate: null, started: 0, onStart: null }); Object.assign(state.turnstile, { success: true, action: null, hostname: '127.0.0.1', status: 200, secret: null }); state.keys.good.clear(); state.keys.resendRestricted = false; state.razorpay.orders.length = 0; state.razorpay.fail = 0; state.razorpay.payments.clear(); state.stripe.sessions.clear(); state.stripe.fail = 0; state.stripe.onExpire = null; state.stripe.garbleGet = false; } };
}

// Start src/server.mjs on a free port. Returns { url, port, logs, stop }.
// Service settings a developer's shell might export: cleared unless a test passes them, so tests never depend on them.
const ISOLATE = { TURNSTILE_SECRET: '', RESEND_API_KEY: '', RESEND_API: '', KIT_API_KEY: '', KIT_API_BASE: '', RESEND_API_BASE: '', TURNSTILE_VERIFY_URL: '', PREFS_SECRET: '', NODE_ENV: '', ALLOWED_ORIGINS: '', TRUST_PROXY: '', TURNSTILE_HOSTNAMES: '',
  KIT_DEARYOU_FORM_ID: '', KIT_TAGS: '{}',
  RAZORPAY_KEY_ID: '', RAZORPAY_KEY_SECRET: '', RAZORPAY_WEBHOOK_SECRET: '', STRIPE_SECRET_KEY: '', STRIPE_WEBHOOK_SECRET: '',
  STRIPE_TEST_SECRET_KEY: '', STRIPE_TEST_WEBHOOK_SECRET: '', STRIPE_MODE: '', PAYMENT_PROVIDER: '' }; // a developer's shell can't change a test's outcome
// The shop's data lives in Postgres. Tests keep the old shape: DATA_DIR names a database that survives restarts (the same
// value gives the same schema, so "restart with the same DATA_DIR" still means "same data"); DATA_DIR: '' means no database;
// leaving DATA_DIR out gives a fresh, empty one (dropped when the server stops), except in production mode, which then has none.
// Set TEST_DATABASE_URL to a throwaway Postgres (CI runs one as a service container).
export const TEST_DB = process.env.TEST_DATABASE_URL || '';
export const dbName = key => 'apt_' + crypto.createHash('sha1').update(String(key)).digest('hex').slice(0, 20);
async function withDb(env) {
  const out = { ...env }; let fresh = null;
  const key = out.DATA_DIR; delete out.DATA_DIR;
  if (out.DATABASE_URL === undefined) {
    const wantsStore = key ? true : key === '' ? false : out.NODE_ENV !== 'production';
    if (wantsStore) {
      if (!TEST_DB) throw new Error('Set TEST_DATABASE_URL to a throwaway Postgres database to run these tests.');
      out.DATABASE_URL = TEST_DB;
      out.DATABASE_SCHEMA = key ? dbName(key) : (fresh = dbName(crypto.randomBytes(8).toString('hex')));
    } else out.DATABASE_URL = '';
  }
  return { env: out, fresh };
}
export async function dropSchema(name) {
  if (!TEST_DB || !/^apt_[a-f0-9]{20}$/.test(name)) return;
  const c = new pg.Client({ connectionString: TEST_DB }); await c.connect();
  try { await c.query(`DROP SCHEMA IF EXISTS ${name} CASCADE`); } finally { await c.end(); }
}
export async function startServer(rawEnv = {}, tries = 3) {
  const { env, fresh } = await withDb(rawEnv);
  const port = 20000 + Math.floor(Math.random() * 20000);
  const clock = env.AP_TEST_NOW ? ['--require', path.join(ROOT, 'tests/fixed-clock.cjs')] : [];
  const child = spawn(process.execPath, [...clock, path.join(ROOT, 'src/server.mjs')], { cwd: ROOT, env: { ...process.env, PORT: String(port), KIT_RECONCILE: 'off', ...ISOLATE, ...Object.fromEntries(Object.entries(env).map(([k, v]) => [k, String(v).replaceAll('{PORT}', port)])) }, stdio: ['ignore', 'pipe', 'pipe'] });
  const logs = [];
  child.stdout.on('data', d => String(d).split('\n').filter(Boolean).forEach(l => { try { logs.push(JSON.parse(l)); } catch { logs.push({ raw: l }); } }));
  child.stderr.on('data', d => logs.push({ stderr: String(d) }));
  const url = `http://127.0.0.1:${port}`;
  let exited = false; child.once('exit', () => { exited = true; });
  for (let i = 0; i < 100 && !exited; i++) { try { const r = await fetch(url + '/healthz'); if (r.ok) break; } catch {} await new Promise(r => setTimeout(r, 50)); }
  await new Promise(r => setTimeout(r, 150)); // let startup checks (Resend domain, Turnstile) finish
  // The random port can be taken by another process: the server then exits at once. Try another port (the same env and schema).
  if (exited) { if (fresh) await dropSchema(fresh).catch(() => {}); if (tries > 1) return startServer(rawEnv, tries - 1); throw new Error('server exited during start-up: ' + JSON.stringify(logs.slice(-5))); }
  // A server that has already exited has nothing to wait for: stop() must never hang the test run.
  const stop = async () => { if (child.exitCode === null && child.signalCode === null) await new Promise(r => { child.once('exit', r); child.kill('SIGTERM'); }); if (fresh) await dropSchema(fresh).catch(() => {}); };
  return { url, port, logs, stop };
}
