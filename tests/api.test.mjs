// API and server behaviour, run against the real server in production mode with mocked Kit, Resend and Turnstile.
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import crypto from 'node:crypto';
import { startMocks, startServer, build } from './helpers.mjs';

let mocks, srv, ipn = 0, en = 0;
const AUTH_SECRET = 'test-auth-secret-0123456789abcdefghijklmnop';
const nextIp = () => `203.0.113.${(ipn++ % 250) + 1}`; // each request gets its own client IP so rate limits don't interfere
before(async () => {
  build();
  mocks = await startMocks();
  srv = await startServer({
    NODE_ENV: 'production', TRUST_PROXY: 'railway',
    EXTRA_HOSTS: '127.0.0.1:{PORT}', ALLOWED_ORIGINS: 'https://aakashpriyadarshi.com',
    KIT_API_KEY: 'test-kit', KIT_API_BASE: mocks.base + '/kit',
    RESEND_API_KEY: 'test-resend', RESEND_API_BASE: mocks.base + '/resend',
    TURNSTILE_SECRET: 'test-secret', TURNSTILE_VERIFY_URL: mocks.base + '/turnstile', TURNSTILE_HOSTNAMES: '127.0.0.1',
    ADMIN_EMAILS: 'Author@AakashPriyadarshi.com', AUTH_SECRET: AUTH_SECRET
  });
});
after(async () => { await srv?.stop(); await mocks?.close(); });
beforeEach(() => mocks.reset());

const ORIGIN = 'https://aakashpriyadarshi.com';
async function post(path, body, { origin = ORIGIN, ip = nextIp(), type = 'application/json', raw, headers = {} } = {}) {
  const h = { 'Content-Type': type, 'X-Real-IP': ip, ...headers };
  if (origin) h.Origin = origin;
  const r = await fetch(srv.url + path, { method: 'POST', headers: h, body: raw ?? JSON.stringify(body) });
  let j = null; try { j = await r.json(); } catch {}
  return { status: r.status, j };
}
const sub = (o = {}) => ({ email: `reader${++en}@example.com`, consent: true, interests: ['book_launch'], turnstile: 'subscribe:tok', form: 'home', page: '/', landing: 'https://aakashpriyadarshi.com/?utm_source=test&secret=1', ...o });
const msg = (o = {}) => ({ name: 'Ria Sen', email: 'ria@example.com', topic: 'reader', message: 'Loved the first chapter, thank you.', elapsed: 9000, turnstile: 'contact:tok', page: '/contact', ...o });
const kitCalls = () => mocks.state.calls.filter(c => c.svc === 'kit').map(c => `${c.method} ${c.path.split('?')[0]}`);

/* ---------- static serving ---------- */
test('pages return 200, unknown pages a real 404 with the 404 page', async () => {
  for (const p of ['/', '/book', '/developer', '/quotes', '/privacy']) assert.equal((await fetch(srv.url + p)).status, 200, p);
  const r = await fetch(srv.url + '/no-such-page');
  assert.equal(r.status, 404);
  assert.match(await r.text(), /<title>Page not found/);
});
test('files outside the public folder and dotfiles cannot be served', async () => {
  for (const p of ['/../content/site.json', '/..%2fcontent%2fsite.json', '/%2e%2e/src/server.mjs', '/.build/routes.json', '/.routes.json', '/.schedule.json', '/assets/../../package.json', '/%00', '/assets/..%5c..%5cpackage.json'])
    assert.equal((await fetch(srv.url + p)).status, 404, p);
});
test('security headers and CSP are set, with no third-party font hosts', async () => {
  const r = await fetch(srv.url + '/');
  const csp = r.headers.get('content-security-policy');
  assert.match(csp, /frame-ancestors 'none'/); assert.match(csp, /challenges\.cloudflare\.com/); assert.doesNotMatch(csp, /fonts\.googleapis/);
  assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
  assert.match(r.headers.get('strict-transport-security'), /max-age=31536000/);
});
test('unknown hosts (e.g. the raw Railway address) redirect to the canonical domain', async () => {
  const r = await new Promise((ok, no) => http.get({ host: '127.0.0.1', port: srv.port, path: '/book', headers: { Host: 'riyffici.up.railway.app' } }, ok).on('error', no));
  assert.equal(r.statusCode, 301); assert.equal(r.headers.location, 'https://aakashpriyadarshi.com/book'); r.resume();
});
test('API methods and unknown endpoints', async () => {
  assert.equal((await fetch(srv.url + '/api/subscribe')).status, 405);
  assert.equal((await post('/api/nope', {})).status, 404);
});

/* ---------- origin + body validation ---------- */
test('foreign or missing origins are rejected in production', async () => {
  assert.equal((await post('/api/subscribe', sub(), { origin: 'https://evil.example' })).status, 403);
  assert.equal((await post('/api/subscribe', sub(), { origin: 'https://aakashpriyadarshi.com.evil.example' })).status, 403);
  assert.equal((await post('/api/subscribe', sub(), { origin: 'http://localhost:3000' })).status, 403);
  assert.equal((await post('/api/subscribe', sub(), { origin: null })).status, 403);
  assert.equal((await post('/api/contact', msg(), { origin: 'https://evil.example' })).status, 403);
  assert.equal(mocks.state.calls.length, 0);
});
test('malformed bodies, wrong types and wrong content types are rejected', async () => {
  assert.equal((await post('/api/subscribe', null, { raw: '{"email":' })).status, 400);
  assert.equal((await post('/api/subscribe', null, { raw: 'null' })).status, 400);
  assert.equal((await post('/api/subscribe', null, { raw: '[1,2]' })).status, 400);
  assert.equal((await post('/api/subscribe', sub(), { type: 'text/plain' })).status, 415);
  assert.equal((await post('/api/subscribe', sub({ email: 42 }))).status, 400);
  assert.equal((await post('/api/subscribe', sub({ consent: 'yes' }))).status, 400);
  assert.equal((await post('/api/subscribe', sub({ interests: 'book_launch' }))).j.code, 'invalid_interests');
  assert.equal((await post('/api/subscribe', sub({ interests: ['book_launch', 'free_money'] }))).j.code, 'invalid_interests');
  assert.equal((await post('/api/subscribe', sub({ interests: [{}] }))).status, 400);
  assert.equal((await post('/api/contact', msg({ message: ['x'] }))).status, 400);
  assert.equal((await post('/api/contact', msg({ elapsed: '9000' }))).status, 400);
  assert.equal((await post('/api/subscribe', null, { raw: JSON.stringify({ ...sub(), pad: 'x'.repeat(10000) }) })).status, 413);
  assert.equal(mocks.state.calls.filter(c => c.svc === 'kit').length, 0);
});
test('newsletter field validation', async () => {
  assert.equal((await post('/api/subscribe', sub({ email: 'not-an-email' }))).j.code, 'invalid_email');
  assert.equal((await post('/api/subscribe', sub({ consent: false }))).j.code, 'no_consent');
});

/* ---------- Turnstile ---------- */
test('Turnstile: missing token, failed check, wrong action, wrong hostname and outage all fail closed', async () => {
  assert.equal((await post('/api/subscribe', sub({ turnstile: '' }))).j.code, 'turnstile');
  mocks.state.turnstile.success = false;
  assert.equal((await post('/api/subscribe', sub())).j.code, 'turnstile');
  mocks.state.turnstile.success = true;
  assert.equal((await post('/api/subscribe', sub({ turnstile: 'contact:tok' }))).j.code, 'turnstile'); // action mismatch
  mocks.state.turnstile.hostname = 'evil.example';
  assert.equal((await post('/api/contact', msg())).j.code, 'turnstile');
  mocks.state.turnstile.hostname = '127.0.0.1'; mocks.state.turnstile.status = 500;
  assert.equal((await post('/api/contact', msg())).j.code, 'turnstile');
  assert.equal(mocks.state.calls.filter(c => c.svc === 'kit').length, 0);
  assert.equal(mocks.state.resend.sent.length, 0);
});
test('Turnstile fails closed in production when the secret is missing', async () => {
  const s2 = await startServer({ NODE_ENV: 'production', EXTRA_HOSTS: '127.0.0.1:{PORT}', KIT_API_KEY: 'k', KIT_API_BASE: mocks.base + '/kit', RESEND_API_KEY: 'r', RESEND_API_BASE: mocks.base + '/resend' });
  try {
    const r = await fetch(s2.url + '/api/subscribe', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: ORIGIN }, body: JSON.stringify(sub()) });
    assert.equal(r.status, 403);
    assert.ok(s2.logs.some(l => l.type === 'turnstile_blocked_config'));
  } finally { await s2.stop(); }
});

/* ---------- newsletter journey (mock Kit) ---------- */
test('new subscriber: created inactive, interests stored, added to form (confirmation email), tagged', async () => {
  const r = await post('/api/subscribe', sub({ interests: ['events', 'book_launch'], first_name: 'RIA' }));
  assert.equal(r.status, 200); assert.equal(r.j.state, 'pending'); assert.equal(r.j.partial, false);
  assert.deepEqual(kitCalls(), ['GET /subscribers', 'POST /subscribers', 'PUT /subscribers/1000', 'POST /forms/10250837/subscribers', 'POST /tags/26496484/subscribers', 'POST /tags/26496487/subscribers', 'PUT /subscribers/1000']);
  const create = mocks.state.calls.find(c => c.path === '/subscribers' && c.method === 'POST');
  assert.equal(create.body.state, 'inactive'); assert.equal(create.body.first_name, undefined, 'the upsert carries no name');
  assert.equal(create.body.fields, undefined, 'the upsert carries no preferences');
  assert.equal(mocks.state.calls.find(c => c.method === 'PUT').body.first_name, 'Ria', 'the name is set only once the record is known to be new');
  const puts = mocks.state.calls.filter(c => c.method === 'PUT').map(c => c.body.fields.interests);
  assert.deepEqual(puts, ['book_launch,events;pending:book_launch,events', 'book_launch,events'], 'durable marker first, cleared once every tag exists');
  const form = mocks.state.calls.find(c => c.path.startsWith('/forms/'));
  assert.equal(form.body.referrer, 'https://aakashpriyadarshi.com/?utm_source=test'); // non-utm query dropped
  assert.equal([...mocks.state.kit.subscribers.values()][0].fields.interests, 'book_launch,events');
});
test('[review #1] existing subscriber: nothing changes until the owner confirms by email; same answer as for a new address', async () => {
  mocks.state.kit.subscribers.set('owner@example.com', { id: 7, email_address: 'owner@example.com', state: 'active', fields: { interests: 'book_launch' }, tags: [{ id: 26496484 }] });
  const r = await post('/api/subscribe', sub({ email: 'owner@example.com', interests: ['events'] }));
  const fresh = await post('/api/subscribe', sub({ email: 'brand-new@example.com', interests: ['events'] }));
  assert.deepEqual(r.j, fresh.j, 'no way to tell whether an address is subscribed');
  const ownerCalls = mocks.state.calls.filter(c => c.svc === 'kit' && JSON.stringify(c.body || '').includes('owner@') || (c.path || '').includes('owner%40'));
  assert.ok(!ownerCalls.some(c => /^\/tags\//.test(c.path) || c.method === 'PUT' || c.path.startsWith('/forms/')), 'no tags, fields or form re-add before confirmation');
  assert.equal(mocks.state.kit.subscribers.get('owner@example.com').fields.interests, 'book_launch');
  const mail = mocks.state.resend.sent.find(m => (m.body.to || []).includes('owner@example.com'));
  assert.ok(mail, 'a confirmation email goes to the address itself'); assert.match(mail.body.text, /Events/);
  assert.match(mail.body.html, /href="https:\/\/aakashpriyadarshi\.com\/preferences#t=[^"]+"[^>]*>Review email preferences</);
  assert.match(mail.body.html, /email-signature\.jpg/);
  // the owner opens the link (a read-only page), then presses Confirm (POST)
  const t = decodeURIComponent(mail.body.text.match(/https:\/\/aakashpriyadarshi\.com\/preferences#t=(\S+)/)[1]);
  const page = await fetch(srv.url + '/preferences'); assert.equal(page.status, 200);
  const st = await (await fetch(srv.url + '/api/preferences/status?t=' + encodeURIComponent(t))).json();
  assert.deepEqual(st.topics, ['Events']); assert.equal(st.email, 'o***r@example.com');
  assert.equal(mocks.state.kit.subscribers.get('owner@example.com').fields.interests, 'book_launch', 'opening the link changes nothing');
  const confirm = await post('/api/preferences', { t });
  assert.equal(confirm.status, 200); assert.equal(confirm.j.state, 'updated');
  assert.equal(mocks.state.kit.subscribers.get('owner@example.com').fields.interests, 'book_launch,events');
  assert.ok(mocks.state.calls.some(c => c.path === '/tags/26496487/subscribers' && c.body.email_address === 'owner@example.com'));
  assert.equal(mocks.state.kit.subscribers.get('owner@example.com').state, 'active');
});
test('[review #1] tampered, foreign or expired preference links are rejected', async () => {
  mocks.state.kit.subscribers.set('victim@example.com', { id: 8, email_address: 'victim@example.com', state: 'active', fields: { interests: 'book_launch' }, tags: [{ id: 26496484 }] });
  await post('/api/subscribe', sub({ email: 'victim@example.com', interests: ['technical_articles'] }));
  const tok = decodeURIComponent(mocks.state.resend.sent.at(-1).body.text.match(/\/preferences#t=(\S+)/)[1]);
  const [body, sig] = tok.split('.');
  const forged = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(body, 'base64url')), i: ['signed_copies', 'events'] })).toString('base64url') + '.' + sig;
  for (const t of [forged, 'garbage', '', body + '.AAAA']) {
    const r = await post('/api/preferences', { t });
    assert.equal(r.j.state, 'expired', t.slice(0, 20));
    assert.equal((await (await fetch(srv.url + '/api/preferences/status?t=' + encodeURIComponent(t))).json()).state, 'expired');
  }
  assert.equal(mocks.state.kit.subscribers.get('victim@example.com').fields.interests, 'book_launch');
});
test('[review #1] a pending (unconfirmed) address only gets Kit\'s confirmation email again', async () => {
  mocks.state.kit.subscribers.set('pending@example.com', { id: 12, email_address: 'pending@example.com', state: 'inactive', fields: { interests: 'author_updates' }, tags: [{ id: 26496485 }] });
  const r = await post('/api/subscribe', sub({ email: 'pending@example.com', interests: ['author_updates'] }));
  assert.equal(r.j.state, 'pending');
  assert.deepEqual(kitCalls(), ['GET /subscribers', 'POST /forms/10250837/subscribers']);
  assert.equal(mocks.state.resend.sent.length, 0, 'no preference email when topics are unchanged');
});
test('[review #2] concurrent requests for the same address run one after another and lose nothing', async () => {
  mocks.state.kit.delayMs = 0;
  const [a, b] = await Promise.all([
    post('/api/subscribe', sub({ email: 'race@example.com', interests: ['book_launch'] })),
    post('/api/subscribe', sub({ email: 'race@example.com', interests: ['events'] }))
  ]);
  assert.equal(a.status, 200); assert.equal(b.status, 200);
  const seq = mocks.state.calls.filter(c => c.svc === 'kit').map(c => `${c.method} ${c.path.split('?')[0]}`);
  const firstLookups = seq.map((c, i) => c === 'GET /subscribers' ? i : -1).filter(i => i >= 0);
  const firstTag = seq.findIndex(c => c.startsWith('POST /tags/'));
  assert.ok(firstLookups[1] > firstTag, 'second request starts after the first finished');
  const s = mocks.state.kit.subscribers.get('race@example.com');
  const prefsMail = mocks.state.resend.sent.find(m => (m.body.to || []).includes('race@example.com'));
  assert.ok(s.fields.interests.includes(seq.includes('POST /tags/26496484/subscribers') ? 'book_launch' : 'events'));
  assert.ok(prefsMail, 'the second topic is not dropped: its owner is asked to confirm it');
});
test('bounced or complained addresses are respected: nothing is created or emailed', async () => {
  for (const st of ['bounced', 'complained']) {
    mocks.reset();
    mocks.state.kit.subscribers.set(st + '@example.com', { id: 9, email_address: st + '@example.com', state: st, fields: {} });
    const r = await post('/api/subscribe', sub({ email: st + '@example.com' }));
    assert.equal(r.status, 409); assert.equal(r.j.code, 'suppressed');
    assert.deepEqual(kitCalls(), ['GET /subscribers']);
  }
});
test('previously unsubscribed: only returns through a fresh double opt-in', async () => {
  mocks.state.kit.subscribers.set('reader@example.com', { id: 11, email_address: 'reader@example.com', state: 'cancelled', fields: {} });
  const r = await post('/api/subscribe', sub({ email: 'reader@example.com', interests: ['author_updates'] }));
  assert.equal(r.j.state, 'pending');
  assert.equal(mocks.state.calls.find(c => c.path === '/subscribers' && c.method === 'POST').body.state, 'inactive');
  assert.ok(kitCalls().some(c => c.startsWith('POST /forms/')));
});
test('transient Kit failures and rate limits are retried with backoff', async () => {
  mocks.state.kit.failNext = [429, 503];
  const r = await post('/api/subscribe', sub());
  assert.equal(r.status, 200);
  assert.equal(kitCalls().filter(c => c === 'GET /subscribers').length, 3);
  assert.ok(srv.logs.some(l => l.type === 'retry' && l.api === 'kit'));
});
test('persistent Kit outage gives up after bounded retries with a friendly error', async () => {
  mocks.state.kit.lookupFail = true;
  const r = await post('/api/subscribe', sub());
  assert.equal(r.status, 502); assert.equal(r.j.code, 'kit_error');
  assert.equal(kitCalls().length, 3);
});
test('Kit authentication problems are not retried and are reported as unavailable', async () => {
  mocks.state.kit.authFail = true;
  const r = await post('/api/subscribe', sub());
  assert.equal(r.status, 503); assert.equal(r.j.code, 'kit_auth'); assert.equal(kitCalls().length, 1);
});
test('failed tags give an honest partial response and stay durably marked pending in Kit', async () => {
  mocks.state.kit.tagFail = true;
  const r = await post('/api/subscribe', sub({ email: 'tagfail@example.com', interests: ['book_launch'] }));
  assert.equal(r.status, 200); assert.equal(r.j.partial, true); assert.match(r.j.message, /saved shortly/);
  assert.equal(mocks.state.kit.subscribers.get('tagfail@example.com').fields.interests, 'book_launch;pending:book_launch');
  assert.ok(srv.logs.some(l => l.type === 'signup_partial'));
});
test('repeat submissions within 10 minutes are idempotent (no extra Kit calls, no duplicate emails)', async () => {
  const ip = nextIp();
  const a = await post('/api/subscribe', sub({ email: 'twice@example.com' }), { ip });
  const n = kitCalls().length;
  const b = await post('/api/subscribe', sub({ email: 'twice@example.com' }), { ip });
  assert.deepEqual(a.j, b.j); assert.equal(kitCalls().length, n);
});
test('honeypot submissions look successful but never reach Kit', async () => {
  const r = await post('/api/subscribe', sub({ website: 'http://spam' }));
  assert.equal(r.status, 200); assert.equal(mocks.state.calls.length, 0);
});

test('[review #4] if Kit cannot store the subscriber with its interests, the visitor gets an honest error and nothing is half-done', async () => {
  mocks.state.kit.fieldFail = true;
  const r = await post('/api/subscribe', sub({ interests: ['events'] }));
  assert.equal(r.status, 502); assert.equal(r.j.code, 'kit_error');
  assert.ok(!kitCalls().some(c => c.startsWith('POST /forms/') || c.startsWith('POST /tags/')), 'no confirmation email or tags without the durable record');
});

/* ---------- final review fixes ---------- */
test('[final #2] opening a preference link (GET or HEAD, by a person or an email scanner) never changes anything', async () => {
  mocks.state.kit.subscribers.set('scan@example.com', { id: 21, email_address: 'scan@example.com', state: 'active', fields: { interests: 'book_launch' }, tags: [{ id: 26496484 }] });
  await post('/api/subscribe', sub({ email: 'scan@example.com', interests: ['events'] }));
  const mailText = mocks.state.resend.sent.at(-1).body.text;
  assert.match(mailText, /https:\/\/aakashpriyadarshi\.com\/preferences#t=/, 'the emailed link points at the read-only page, with the token in the fragment');
  const t = decodeURIComponent(mailText.match(/#t=(\S+)/)[1]);
  mocks.state.calls.length = 0;
  for (const method of ['GET', 'HEAD']) {
    const legacy = await fetch(srv.url + '/api/preferences?t=' + encodeURIComponent(t), { method, redirect: 'manual' });
    assert.equal(legacy.status, 303); assert.equal(legacy.headers.get('location'), '/preferences#t=' + encodeURIComponent(t));
    assert.equal((await fetch(srv.url + '/api/preferences/status?t=' + encodeURIComponent(t), { method })).status, 200);
    assert.equal((await fetch(srv.url + '/preferences', { method })).status, 200);
  }
  assert.equal(mocks.state.calls.filter(c => c.svc === 'kit').length, 0, 'no Kit calls at all from opening the link');
  assert.equal(mocks.state.kit.subscribers.get('scan@example.com').fields.interests, 'book_launch');
  const noOrigin = await post('/api/preferences', { t }, { origin: null });
  assert.equal(noOrigin.status, 403, 'confirmation needs a same-site POST');
  const foreign = await post('/api/preferences', { t }, { origin: 'https://evil.example' });
  assert.equal(foreign.status, 403);
  assert.equal(mocks.state.kit.subscribers.get('scan@example.com').fields.interests, 'book_launch');
  const page = await (await fetch(srv.url + '/preferences')).text();
  assert.match(page, /noindex/); assert.match(page, /data-prefs-confirm/);
});
test('[final #3] confirming new topics never restores an interest that was removed in Kit', async () => {
  // field still lists events, but the events tag was removed in Kit (e.g. the reader unsubscribed from that topic)
  mocks.state.kit.subscribers.set('removed@example.com', { id: 22, email_address: 'removed@example.com', state: 'active', fields: { interests: 'book_launch,events' }, tags: [{ id: 26496484 }] });
  await post('/api/subscribe', sub({ email: 'removed@example.com', interests: ['technical_articles'] }));
  const t = decodeURIComponent(mocks.state.resend.sent.at(-1).body.text.match(/#t=(\S+)/)[1]);
  assert.deepEqual(JSON.parse(Buffer.from(t.split('.')[0], 'base64url')).i, ['technical_articles'], 'the link carries only the added topics');
  const r = await post('/api/preferences', { t });
  assert.equal(r.j.state, 'updated');
  const s = mocks.state.kit.subscribers.get('removed@example.com');
  assert.equal(s.fields.interests, 'book_launch,technical_articles');
  assert.ok(!mocks.state.calls.some(c => c.path === '/tags/26496487/subscribers'), 'events tag not re-added');
});
test('[final #3] a confirmation for an address that has since unsubscribed changes nothing', async () => {
  mocks.state.kit.subscribers.set('left@example.com', { id: 23, email_address: 'left@example.com', state: 'active', fields: { interests: 'book_launch' }, tags: [{ id: 26496484 }] });
  await post('/api/subscribe', sub({ email: 'left@example.com', interests: ['events'] }));
  const t = decodeURIComponent(mocks.state.resend.sent.at(-1).body.text.match(/#t=(\S+)/)[1]);
  mocks.state.kit.subscribers.get('left@example.com').state = 'cancelled';
  const r = await post('/api/preferences', { t });
  assert.equal(r.j.state, 'gone');
  assert.ok(!mocks.state.calls.some(c => c.method === 'PUT' || (c.path || '').startsWith('/tags/')));
});

/* ---------- contact form (mock Resend) ---------- */
test('contact: validation errors are field-specific', async () => {
  const r = await post('/api/contact', msg({ name: 'R', email: 'bad', message: 'short' }));
  assert.equal(r.status, 400); assert.deepEqual(Object.keys(r.j.fields).sort(), ['email', 'message', 'name']);
});
test('contact: success sends one email with reply-to and an idempotency key', async () => {
  const r = await post('/api/contact', msg());
  assert.equal(r.status, 200);
  assert.equal(mocks.state.resend.sent.length, 1);
  const e = mocks.state.resend.sent[0];
  assert.equal(e.body.reply_to, 'Ria Sen <ria@example.com>'); assert.ok(e.idem && e.idem.length >= 32);
  assert.match(e.body.subject, /A message from a reader from Ria Sen/);
});
test('contact: transient Resend failure is retried with the same idempotency key', async () => {
  mocks.state.resend.failTimes = 1;
  const r = await post('/api/contact', msg());
  assert.equal(r.status, 200);
  const keys = mocks.state.calls.filter(c => c.svc === 'resend' && c.path === '/emails').map(c => c.headers['idempotency-key']);
  assert.equal(keys.length, 2); assert.equal(keys[0], keys[1]);
});
test('contact: Resend outage returns a helpful error', async () => {
  mocks.state.resend.failTimes = 10;
  const r = await post('/api/contact', msg());
  assert.equal(r.status, 502); assert.equal(r.j.code, 'send_failed'); assert.match(r.j.error, /author@aakashpriyadarshi\.com/);
});
test('contact: bots filling the honeypot are silently dropped', async () => {
  assert.equal((await post('/api/contact', msg({ website: 'x' }))).status, 200);
  assert.equal(mocks.state.resend.sent.length, 0);
});
test('[review #7] a fast but human submission (passed Turnstile) is delivered, not silently discarded', async () => {
  const r = await post('/api/contact', msg({ elapsed: 900, message: 'Pasted message from a fast typist, still a person.' }));
  assert.equal(r.status, 200); assert.equal(mocks.state.resend.sent.length, 1);
});

/* ---------- forwarded IPs ---------- */
test('CF-Connecting-IP is only trusted when the request came from a Cloudflare edge', async () => {
  // Not from Cloudflare: spoofed CF-Connecting-IP is ignored, so the limit (3 per 10 min) applies to the real edge IP.
  const spoof = [];
  for (let i = 0; i < 4; i++) spoof.push((await post('/api/contact', msg({ website: 'x' }), { ip: '198.51.100.7', headers: { 'CF-Connecting-IP': `192.0.2.${i + 1}` } })).status);
  assert.deepEqual(spoof, [200, 200, 200, 429]);
  // From a Cloudflare edge: each visitor is counted separately.
  const viaCf = [];
  for (let i = 0; i < 4; i++) viaCf.push((await post('/api/contact', msg({ website: 'x' }), { ip: '172.70.1.1', headers: { 'CF-Connecting-IP': `192.0.2.${50 + i}` } })).status);
  assert.deepEqual(viaCf, [200, 200, 200, 200]);
});

/* ---------- analytics events ---------- */
test('events: allowlisted names logged with clean props; unknown events, personal data and query strings dropped', async () => {
  const before = srv.logs.length;
  await post('/api/event', { name: 'book_turn', path: '/', props: { how: 'drag', email: 'x@y.com', label: 'me@example.com' }, utm: { utm_source: 'insta', evil: 'x' }, ref: 'https://www.google.com/search?q=private' });
  await post('/api/event', { name: 'retailer_click', path: '/book', props: { label: 'Amazon', href: 'https://amazon.in/dp/123?tag=abc&email=a@b.co' } });
  await post('/api/event', { name: 'totally_made_up', path: '/' });
  await new Promise(r => setTimeout(r, 100));
  const ev = srv.logs.slice(before).filter(l => l.type === 'event');
  assert.equal(ev.length, 2);
  assert.deepEqual(ev[0].props, { how: 'drag', label: '[email]' });
  assert.deepEqual(ev[0].utm, { utm_source: 'insta' }); assert.equal(ev[0].ref, 'www.google.com');
  assert.equal(ev[1].props.href, 'https://amazon.in/dp/123');
});

/* ---------- logs never contain personal data or keys ---------- */
test('server logs contain no email addresses, names, messages or API keys', () => {
  const all = JSON.stringify(srv.logs);
  for (const bad of ['reader@example.com', 'reader1@example.com', 'bounced@example.com', 'ria@example.com', 'twice@example.com', 'Ria Sen', 'Loved the first chapter', 'test-kit', 'test-resend', 'test-secret']) assert.ok(!all.includes(bad), bad);
});

/* ---------- reconciliation (separate server so the sweep runs quickly) ---------- */
test('[review #3, #5] reconciliation walks every page, fixes missing tags and never overlaps itself', async () => {
  mocks.reset();
  const mk = (id, email, interests, tags = [], state = 'active') => ({ id, email_address: email, state, fields: { interests }, tags: tags.map(t => ({ id: t })) });
  mocks.state.kit.listPages = [
    [mk(1, 'p1@example.com', 'book_launch;pending', [26496484]), mk(4, 'p4@example.com', 'events', [])], // p4: events removed in Kit, not pending
    [mk(2, 'p2@example.com', 'events;pending', [])],                                                   // page 2: missing tag (left by a restart)
    [mk(3, 'p3@example.com', 'events,book_launch;pending', [26496487]), mk(5, 'p5@example.com', 'events;pending', [], 'cancelled')]
  ];
  mocks.state.kit.delayMs = 150; // slow list calls: a second sweep would overlap if not guarded
  const s2 = await startServer({ KIT_API_KEY: 'k', KIT_API_BASE: mocks.base + '/kit', KIT_RECONCILE: 'on', KIT_RECONCILE_DELAY_MS: '50', KIT_RECONCILE_INTERVAL_MS: '60' });
  try {
    for (let i = 0; i < 60 && !s2.logs.some(l => l.type === 'reconcile'); i++) await new Promise(r => setTimeout(r, 100));
    const done = s2.logs.find(l => l.type === 'reconcile');
    assert.ok(done, 'sweep finished'); assert.equal(done.pages, 3); assert.equal(done.fixed, 3); assert.equal(done.failed, 0);
    const tagged = mocks.state.calls.filter(c => c.method === 'POST' && /^\/tags\//.test(c.path)).map(c => c.body.email_address + c.path);
    assert.ok(tagged.includes('p2@example.com/tags/26496487/subscribers')); assert.ok(tagged.includes('p3@example.com/tags/26496484/subscribers'));
    assert.ok(!tagged.some(x => x.startsWith('p4@')), 'an interest removed in Kit (not pending) is never restored');
    assert.ok(!tagged.some(x => x.startsWith('p5@')), 'unsubscribed addresses are skipped');
    const all = mocks.state.kit.listPages.flat();
    for (const [e, v] of [['p1@example.com', 'book_launch'], ['p2@example.com', 'events'], ['p3@example.com', 'book_launch,events']]) assert.equal(all.find(s => s.email_address === e).fields.interests, v, e + ' settled');
    assert.equal(all.find(s => s.email_address === 'p5@example.com').fields.interests, 'events;pending');
    assert.equal(mocks.state.kit.maxInflightList, 1, 'sweeps never run concurrently');
  } finally { await s2.stop(); mocks.reset(); }
});

test('[final #3] queued retries re-check the subscriber first: unsubscribed or edited-in-Kit records are left alone', async () => {
  mocks.reset();
  let release; mocks.state.kit.byIdGate = new Promise(r => { release = r; }); // retries read by ID: hold them until the test is ready
  const s3 = await startServer({ KIT_API_KEY: 'k', KIT_API_BASE: mocks.base + '/kit', KIT_RECONCILE: 'off', KIT_RETRY_BASE_MS: '50', KIT_RETRY_TICK_MS: '50' });
  const go = async (email, interests) => {
    const r = await fetch(s3.url + '/api/subscribe', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'http://localhost:8080' }, body: JSON.stringify({ email, interests, consent: true, form: 'home' }) });
    return r.json();
  };
  try {
    mocks.state.kit.tagFail = true;
    assert.equal((await go('gone@example.com', ['events'])).partial, true);
    assert.equal((await go('edited@example.com', ['events'])).partial, true);
    assert.equal((await go('ok@example.com', ['events'])).partial, true);
    mocks.state.kit.subscribers.get('gone@example.com').state = 'cancelled';               // unsubscribed meanwhile
    mocks.state.kit.subscribers.get('edited@example.com').fields.interests = 'book_launch'; // author edited the record in Kit
    mocks.state.calls.length = 0; mocks.state.kit.tagFail = false;
    release(); mocks.state.kit.byIdGate = null;
    for (let i = 0; i < 100 && s3.logs.filter(l => l.type === 'kit_write_recovered' || l.type === 'kit_retry_dropped').length < 3; i++) await new Promise(r => setTimeout(r, 100));
    const tagged = mocks.state.calls.filter(c => (c.path || '').startsWith('/tags/')).map(c => c.body.email_address);
    assert.deepEqual(tagged, ['ok@example.com'], 'only the still-pending, still-subscribed record is retried');
    assert.equal(mocks.state.kit.subscribers.get('ok@example.com').fields.interests, 'events');
    assert.equal(mocks.state.kit.subscribers.get('edited@example.com').fields.interests, 'book_launch', 'no stale field write');
    const reasons = s3.logs.filter(l => l.type === 'kit_retry_dropped').map(l => l.reason).sort();
    assert.deepEqual(reasons, ['not_pending', 'unsubscribed']);
  } finally { await s3.stop(); mocks.reset(); }
});

test('[final #3] a restart loses nothing: pending work left in Kit is finished by the sweep after start-up', async () => {
  mocks.reset();
  // state as left by a server that crashed between writing the pending marker and applying the tags
  mocks.state.kit.subscribers.set('crash@example.com', { id: 31, email_address: 'crash@example.com', state: 'inactive', fields: { interests: 'author_updates,events;pending' }, tags: [{ id: 26496485 }] });
  const s4 = await startServer({ KIT_API_KEY: 'k', KIT_API_BASE: mocks.base + '/kit', KIT_RECONCILE: 'on', KIT_RECONCILE_DELAY_MS: '50' });
  try {
    for (let i = 0; i < 50 && !s4.logs.some(l => l.type === 'reconcile'); i++) await new Promise(r => setTimeout(r, 100));
    const s = mocks.state.kit.subscribers.get('crash@example.com');
    assert.deepEqual(s.tags.map(t => t.id).sort(), [26496485, 26496487]);
    assert.equal(s.fields.interests, 'author_updates,events');
    assert.equal(mocks.state.calls.filter(c => c.path === '/tags/26496485/subscribers').length, 0, 'tags already held are not re-posted');
  } finally { await s4.stop(); mocks.reset(); }
});

test('[final #3, review] a lagging list read cannot drop an outstanding addition (authoritative read by ID)', async () => {
  mocks.state.kit.subscribers.set('lag@example.com', { id: 41, email_address: 'lag@example.com', state: 'active', fields: { interests: 'book_launch' }, tags: [{ id: 26496484 }] });
  const tokenFor = async interests => { await post('/api/subscribe', sub({ email: 'lag@example.com', interests })); return decodeURIComponent(mocks.state.resend.sent.at(-1).body.text.match(/#t=(\S+)/)[1]); };
  const tEvents = await tokenFor(['events']);
  const tTech = await tokenFor(['technical_articles']);
  mocks.state.kit.tagFail = [26496487]; // the events tag fails: events stays outstanding
  assert.equal((await post('/api/preferences', { t: tEvents })).j.state, 'pending', 'honest result: saved, not yet applied');
  assert.equal(mocks.state.kit.subscribers.get('lag@example.com').fields.interests, 'book_launch,events;pending:events');
  // the list endpoint now lags behind: it still shows the record before the write above
  mocks.state.kit.staleList.set('lag@example.com', { id: 41, email_address: 'lag@example.com', state: 'active', fields: { interests: 'book_launch' }, tags: [{ id: 26496484 }] });
  assert.equal((await post('/api/preferences', { t: tTech })).j.state, 'pending');
  assert.equal(mocks.state.kit.subscribers.get('lag@example.com').fields.interests, 'book_launch,events,technical_articles;pending:events', 'events is still owed');
});
test('[final #3, review] partial progress is recorded: only additions that failed stay outstanding', async () => {
  mocks.state.kit.tagFail = [26496487];
  const r = await post('/api/subscribe', sub({ email: 'partial@example.com', interests: ['book_launch', 'events'] }));
  assert.equal(r.j.partial, true);
  assert.equal(mocks.state.kit.subscribers.get('partial@example.com').fields.interests, 'book_launch,events;pending:events');
});
test('[final #3, review] a settled field value does not hide a fresh request for a topic removed in Kit', async () => {
  // the field still lists events, but the reader removed the events tag in Kit; asking again must send a confirmation link
  mocks.state.kit.subscribers.set('again@example.com', { id: 42, email_address: 'again@example.com', state: 'active', fields: { interests: 'book_launch,events' }, tags: [{ id: 26496484 }] });
  await post('/api/subscribe', sub({ email: 'again@example.com', interests: ['events'] }));
  const mail = mocks.state.resend.sent.find(m => (m.body.to || []).includes('again@example.com'));
  assert.ok(mail, 'confirmation link sent'); assert.match(mail.body.text, /Events/);
  assert.equal(mocks.state.kit.subscribers.get('again@example.com').fields.interests, 'book_launch,events', 'nothing changes before confirmation');
});
test('[final #3, review] recovery never replays a membership the reader removed while an addition was outstanding', async () => {
  mocks.reset();
  // book_launch was held, events was outstanding; then the reader removed book_launch in Kit
  mocks.state.kit.subscribers.set('replay@example.com', { id: 43, email_address: 'replay@example.com', state: 'active', fields: { interests: 'book_launch,events;pending:events' }, tags: [] });
  const s5 = await startServer({ KIT_API_KEY: 'k', KIT_API_BASE: mocks.base + '/kit', KIT_RECONCILE: 'on', KIT_RECONCILE_DELAY_MS: '50' });
  try {
    for (let i = 0; i < 50 && !s5.logs.some(l => l.type === 'reconcile'); i++) await new Promise(r => setTimeout(r, 100));
    const posted = mocks.state.calls.filter(c => (c.path || '').startsWith('/tags/') && c.method === 'POST').map(c => c.path);
    assert.deepEqual(posted, ['/tags/26496487/subscribers'], 'only the outstanding addition is applied');
    assert.equal(mocks.state.kit.subscribers.get('replay@example.com').fields.interests, 'book_launch,events');
  } finally { await s5.stop(); mocks.reset(); }
});

test('[review, security] an active subscriber missed by a lagging list lookup is not changed without email confirmation', async () => {
  mocks.state.kit.subscribers.set('hidden@example.com', { id: 61, email_address: 'hidden@example.com', state: 'active', fields: { interests: 'book_launch' }, tags: [{ id: 26496484 }] });
  mocks.state.kit.staleList.set('hidden@example.com', null); // the list has not caught up: lookup finds nobody
  const r = await post('/api/subscribe', sub({ email: 'hidden@example.com', interests: ['events'] }));
  assert.equal(r.status, 200); assert.equal(r.j.state, 'pending');
  assert.ok(!mocks.state.calls.some(c => c.method === 'PUT' || (c.path || '').startsWith('/tags/') || (c.path || '').startsWith('/forms/')), 'no field, tag or form change');
  assert.equal(mocks.state.kit.subscribers.get('hidden@example.com').fields.interests, 'book_launch');
  assert.equal(mocks.state.kit.subscribers.get('hidden@example.com').state, 'active');
  assert.ok(mocks.state.resend.sent.some(m => (m.body.to || []).includes('hidden@example.com')), 'the owner is asked to confirm instead');
});
test('[review] reads every page of a subscriber\'s tags before replacing interests', async () => {
  mocks.state.kit.subscribers.set('many@example.com', { id: 62, email_address: 'many@example.com', state: 'active', fields: { interests: '' }, tags: [{ id: 1 }], tagPages: [[{ id: 1 }, { id: 2 }], [{ id: 26496484 }]] });
  await post('/api/subscribe', sub({ email: 'many@example.com', interests: ['events'] }));
  const t2 = decodeURIComponent(mocks.state.resend.sent.at(-1).body.text.match(/#t=(\S+)/)[1]);
  mocks.state.kit.subscribers.get('many@example.com').tagPages[1].push({ id: 26496487 }); // the events tag lands on page two once applied
  assert.equal((await post('/api/preferences', { t: t2 })).j.state, 'updated');
  assert.equal(mocks.state.kit.subscribers.get('many@example.com').fields.interests, 'book_launch,events', 'book_launch from page two is kept');
});
test('[review] a failed progress write keeps the work queued and is completed without replaying tags', async () => {
  mocks.reset();
  mocks.state.kit.subscribers.set('prog@example.com', { id: 63, email_address: 'prog@example.com', state: 'active', fields: { interests: 'book_launch' }, tags: [{ id: 26496484 }] });
  const s6 = await startServer({ KIT_API_KEY: 'k', KIT_API_BASE: mocks.base + '/kit', RESEND_API_KEY: 'r', RESEND_API_BASE: mocks.base + '/resend', KIT_RECONCILE: 'off', KIT_RETRY_BASE_MS: '50', KIT_RETRY_TICK_MS: '50' });
  const call = (p, body) => fetch(s6.url + p, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'http://localhost:8080' }, body: JSON.stringify(body) }).then(r => r.json());
  try {
    await call('/api/subscribe', { email: 'prog@example.com', interests: ['events'], consent: true, form: 'home' });
    for (let i = 0; i < 30 && !mocks.state.resend.sent.length; i++) await new Promise(r => setTimeout(r, 100));
    const tk = decodeURIComponent(mocks.state.resend.sent.at(-1).body.text.match(/#t=(\S+)/)[1]);
    mocks.state.kit.putFail = [false, true, true]; // marker write ok; both attempts at the progress write fail
    let release; mocks.state.kit.byIdGate = new Promise(r => { release = r; }); mocks.state.kit.byIdGateSkip = 1; // the confirmation's own read passes; retries wait
    const r = await call('/api/preferences', { t: tk });
    assert.equal(r.state, 'updated', 'the tag itself was applied');
    assert.equal(mocks.state.kit.subscribers.get('prog@example.com').fields.interests, 'book_launch,events;pending:events');
    release(); mocks.state.kit.byIdGate = null;
    for (let i = 0; i < 60 && !s6.logs.some(l => l.type === 'kit_write_recovered'); i++) await new Promise(r => setTimeout(r, 100));
    assert.equal(mocks.state.kit.subscribers.get('prog@example.com').fields.interests, 'book_launch,events', 'progress recorded on retry');
    assert.equal(mocks.state.calls.filter(c => c.path === '/tags/26496487/subscribers').length, 1, 'the tag is not posted again');
  } finally { await s6.stop(); mocks.reset(); }
});

test('[review, security] an anonymous signup cannot overwrite an existing subscriber\'s name', async () => {
  for (const st of ['cancelled', 'bounced']) {
    mocks.reset();
    mocks.state.kit.subscribers.set('named@example.com', { id: 71, email_address: 'named@example.com', first_name: 'Original', state: st, fields: {}, tags: [] });
    await post('/api/subscribe', sub({ email: 'named@example.com', first_name: 'Intruder' }));
    assert.equal(mocks.state.kit.subscribers.get('named@example.com').first_name, 'Original', st);
  }
});
test('[review] an existing subscriber\'s preference link that fails to send is retried and never answered from cache', async () => {
  mocks.state.kit.subscribers.set('nomail@example.com', { id: 72, email_address: 'nomail@example.com', state: 'active', fields: { interests: 'book_launch' }, tags: [{ id: 26496484 }] });
  mocks.state.resend.failTimes = 3; // every attempt of this send fails (sendMail retries internally)
  const ip = nextIp();
  const a = await post('/api/subscribe', sub({ email: 'nomail@example.com', interests: ['events'] }), { ip });
  const fresh = await post('/api/subscribe', sub({ email: 'brand-new-2@example.com', interests: ['events'] }));
  assert.deepEqual(a.j, fresh.j, 'same answer as for a new address');
  assert.ok(srv.logs.some(l => l.type === 'prefs_mail_failed'));
  mocks.state.resend.failTimes = 0;
  const lookupsBefore = kitCalls().filter(c => c === 'GET /subscribers').length;
  await post('/api/subscribe', sub({ email: 'nomail@example.com', interests: ['events'] }), { ip });
  assert.ok(kitCalls().filter(c => c === 'GET /subscribers').length > lookupsBefore, 'resubmission is processed, not served from cache');
  assert.ok(mocks.state.resend.sent.some(m => (m.body.to || []).includes('nomail@example.com')), 'the link is sent on resubmission');
});
test('[review] without Resend configured, an existing subscriber gets the same answer and nothing is cached', async () => {
  mocks.reset();
  mocks.state.kit.subscribers.set('noresend@example.com', { id: 73, email_address: 'noresend@example.com', state: 'active', fields: { interests: 'book_launch' }, tags: [{ id: 26496484 }] });
  const s7 = await startServer({ KIT_API_KEY: 'k', KIT_API_BASE: mocks.base + '/kit', KIT_RECONCILE: 'off' });
  const go = email => fetch(s7.url + '/api/subscribe', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'http://localhost:8080' }, body: JSON.stringify({ email, interests: ['events'], consent: true, form: 'home' }) }).then(r => r.json());
  try {
    const a = await go('noresend@example.com'), b = await go('someone-new@example.com');
    assert.deepEqual(a, b, 'same answer as for a new address');
    const lookups = () => mocks.state.calls.filter(c => c.method === 'GET' && c.path === '/subscribers').length;
    const n = lookups();
    await go('noresend@example.com');
    assert.equal(lookups(), n + 1, 'processed again, not cached');
    assert.ok(s7.logs.some(l => l.type === 'prefs_unavailable'));
  } finally { await s7.stop(); mocks.reset(); }
});


/* ---------- private admin area: one-time email links, signed session ---------- */
const ADMIN = 'author@aakashpriyadarshi.com';
const sealAs = (purpose, data) => { // mirrors the server's token format, to test expiry and tampering
  const key = crypto.createHmac('sha256', AUTH_SECRET).update('admin-' + purpose + '-v1').digest();
  const body = Buffer.from(JSON.stringify(data)).toString('base64url');
  return body + '.' + crypto.createHmac('sha256', key).update(body).digest('base64url');
};
const page = (p, cookie) => fetch(srv.url + p, { headers: cookie ? { Cookie: cookie } : {}, redirect: 'manual' });
const verify = (t, { origin = ORIGIN, ip = nextIp(), headers = {} } = {}) => fetch(srv.url + '/api/auth/verify', { method: 'POST', redirect: 'manual', headers: { 'Content-Type': 'application/x-www-form-urlencoded', ...(origin ? { Origin: origin } : {}), 'X-Real-IP': ip, ...headers }, body: new URLSearchParams({ t }).toString() });
const askLink = (email, o) => post('/api/auth/request', { email, turnstile: 'login:tok' }, o);
async function requestLink(email = ADMIN) {
  const r = await askLink(email);
  const sent = mocks.state.resend.sent.filter(m => m.body.subject === 'Your sign-in link');
  const m = sent.at(-1);
  return { r, sent, token: m && new URL(m.body.text.match(/https:\/\/\S+\/login\/verify\?t=\S+/)[0]).searchParams.get('t'), mail: m };
}

test('admin: signed-out visitors are sent to /login, never the tools; sign-in pages are private and not indexed', async () => {
  for (const p of ['/admin', '/admin/signature']) {
    const a = await page(p);
    assert.equal(a.status, 303, p); assert.equal(a.headers.get('location'), '/login'); assert.equal(a.headers.get('cache-control'), 'no-store');
    assert.doesNotMatch(await a.text(), /data-sig-form|Signed in as/);
  }
  const r = await page('/login');
  assert.equal(r.status, 200);
  const h = await r.text();
  assert.equal((h.match(/<main\b/g) || []).length, 1, 'one main landmark');
  assert.match(h, /Email me a sign-in link/); assert.doesNotMatch(h, /Signed in as/);
  assert.match(h, /<div class="ts-slot" data-action="login">/, 'the request form carries a Turnstile widget');
  assert.equal(r.headers.get('cache-control'), 'no-store'); assert.match(r.headers.get('x-robots-tag'), /noindex/);
  assert.equal(r.headers.get('referrer-policy'), 'same-origin');
  assert.equal((await page('/login/nope')).status, 404);
  assert.match(await (await page('/robots.txt')).text(), /Disallow: \/login/);
  for (const p of ['/.admin/index.html', '/.admin/signature.html', '/.admin/confirm.html']) assert.equal((await page(p)).status, 404, p);
});

test('admin: a link is emailed only to an admin address, and the answer is the same for anyone else', async () => {
  const other = await requestLink('someone@example.com');
  assert.equal(other.r.status, 200); assert.equal(other.sent.length, 0, 'no email for unknown addresses');
  const mine = await requestLink(ADMIN.toUpperCase());
  assert.equal(mine.r.status, 200); assert.equal(mine.r.j.message, other.r.j.message);
  assert.equal(mine.sent.length, 1); assert.deepEqual(mine.mail.body.to, [ADMIN]);
  assert.match(mine.mail.body.html, /href="https:\/\/aakashpriyadarshi\.com\/login\/verify\?t=/);
  assert.match(mine.mail.body.html, /book-cover\.jpg/);
  assert.match(mine.mail.body.text, /— Aakash Priyadarshi\nAuthor of/);
  assert.ok(mine.token);
  assert.equal((await askLink('not-an-email')).status, 400);
});

test('admin: asking for a link needs a valid Turnstile token for the login action', async () => {
  const before = mocks.state.resend.sent.length;
  for (const turnstile of ['', 'subscribe:tok']) { // missing, and a token made for another form
    const r = await post('/api/auth/request', { email: ADMIN, turnstile });
    assert.equal(r.status, 403); assert.equal(r.j.code, 'turnstile');
  }
  mocks.state.turnstile.success = false;
  assert.equal((await askLink(ADMIN)).status, 403);
  mocks.state.turnstile.success = true;
  assert.equal(mocks.state.resend.sent.length, before, 'no email without a passed check');
});

test('admin: opening the link only shows a confirm button; confirming signs in once, sets a safe cookie, and the link cannot be reused', async () => {
  const { token } = await requestLink();
  for (let i = 0; i < 2; i++) { // mail scanners may open the link first: that must not use it up
    const c = await page('/login/verify?t=' + encodeURIComponent(token));
    assert.equal(c.status, 200); assert.equal(c.headers.get('referrer-policy'), 'same-origin', 'so the confirm POST carries a real Origin');
    assert.ok((await c.text()).includes(`name="t" value="${token}"`));
  }
  const v = await verify(token);
  assert.equal(v.status, 303); assert.equal(v.headers.get('location'), '/admin');
  const set = v.headers.get('set-cookie');
  assert.match(set, /^__Host-ap_admin=[^;]+; Path=\/; HttpOnly; SameSite=Lax; Max-Age=1209600; Secure$/);
  const cookie = set.split(';')[0];
  const home = await page('/admin', cookie);
  assert.match(await home.text(), new RegExp(`Signed in as <strong>${ADMIN}</strong>`));
  const tool = await page('/admin/signature', cookie);
  assert.equal(tool.status, 200); assert.match(await tool.text(), /data-sig-form/);
  const again = await verify(token);
  assert.equal(again.status, 400, 'a link works once'); assert.doesNotMatch(String(again.headers.get('set-cookie')), /ap_admin=/);
  assert.equal((await page('/login/verify?t=' + encodeURIComponent(token))).status, 400);
  const signedIn = await page('/login', cookie);
  assert.equal(signedIn.status, 303); assert.equal(signedIn.headers.get('location'), '/admin', 'already signed in: straight to the tools');
});

test('admin: confirming works when the browser sends "Origin: null" from this site, and refusals get a readable page', async () => {
  const { token } = await requestLink();
  const nul = await verify(token, { origin: 'null', headers: { 'Sec-Fetch-Site': 'same-origin' } });
  assert.equal(nul.status, 303); assert.match(String(nul.headers.get('set-cookie')), /__Host-ap_admin=/);
  const t2 = sealAs('link', { e: ADMIN, n: 'null-origin-2', x: Date.now() + 60e3, k: 'l' }); // stays under the hourly email limit
  for (const o of [{ origin: 'null' }, { origin: 'null', headers: { 'Sec-Fetch-Site': 'cross-site' } }, { origin: 'https://evil.example' }]) {
    const r = await verify(t2, o);
    assert.equal(r.status, 403); assert.doesNotMatch(String(r.headers.get('set-cookie')), /ap_admin=/);
    assert.match(r.headers.get('content-type'), /text\/html/); assert.match(await r.text(), /Get a new sign-in link/);
  }
  const legacy = await page('/admin/auth?t=' + encodeURIComponent(t2)); // links emailed before the move
  assert.equal(legacy.status, 303); assert.equal(legacy.headers.get('location'), '/login/verify?t=' + encodeURIComponent(t2));
});

test('admin: tampered, expired, wrong-purpose and cross-site attempts are refused', async () => {
  const { token } = await requestLink();
  const [body, sig] = token.split('.');
  assert.equal((await verify(body + '.' + (sig[0] === 'A' ? 'B' : 'A') + sig.slice(1))).status, 400, 'tampered signature');
  assert.equal((await verify(sealAs('link', { e: ADMIN, n: 'x1', x: Date.now() - 1000, k: 'l' }))).status, 400, 'expired link');
  assert.equal((await verify(sealAs('link', { e: 'someone@example.com', n: 'x2', x: Date.now() + 60e3, k: 'l' }))).status, 400, 'not an admin');
  assert.equal((await verify(sealAs('session', { e: ADMIN, x: Date.now() + 60e3, k: 's' }))).status, 400, 'a session token is not a link');
  assert.equal((await verify(token, { origin: 'https://evil.example' })).status, 403, 'cross-site form post');
  const forged = (d) => page('/admin', '__Host-ap_admin=' + sealAs('session', d)).then(r => r.text());
  assert.match(await forged({ e: ADMIN, x: Date.now() + 60e3, k: 's' }), /Signed in as/, 'a valid session works');
  assert.doesNotMatch(await forged({ e: ADMIN, x: Date.now() - 1, k: 's' }), /Signed in as/, 'expired session');
  assert.doesNotMatch(await forged({ e: ADMIN, n: 'x', x: Date.now() + 60e3, k: 'l' }), /Signed in as/, 'a link token is not a session');
  const session = sealAs('session', { e: ADMIN, x: Date.now() + 60e3, k: 's' }), i = session.lastIndexOf('.') + 1; // the first signature character is all signature bits
  assert.doesNotMatch(await page('/admin', '__Host-ap_admin=' + session.slice(0, i) + (session[i] === 'A' ? 'B' : 'A') + session.slice(i + 1)).then(r => r.text()), /Signed in as/, 'tampered session');
});

test('admin: signing out clears the cookie; requests are rate limited', async () => {
  const out = await fetch(srv.url + '/api/auth/logout', { method: 'POST', redirect: 'manual', headers: { 'Content-Type': 'application/x-www-form-urlencoded', Origin: ORIGIN, 'X-Real-IP': nextIp() } });
  assert.equal(out.status, 303); assert.equal(out.headers.get('location'), '/login'); assert.match(out.headers.get('set-cookie'), /^__Host-ap_admin=; Path=\/; HttpOnly; SameSite=Lax; Max-Age=0; Secure$/);
  const ip = nextIp(); let last;
  for (let i = 0; i < 6; i++) last = await askLink('someone@example.com', { ip });
  assert.equal(last.status, 429);
});

test('admin: when the sign-in email fails, the answer says so and the failed attempts do not use up the hourly limit', async () => {
  mocks.state.resend.failTimes = 100;
  const failed = await askLink(ADMIN);
  assert.equal(failed.status, 502); assert.match(failed.j.error, /couldn't be sent/);
  for (let i = 0; i < 5; i++) await askLink(ADMIN);
  mocks.state.resend.failTimes = 0;
  const ok = await requestLink();
  assert.equal(ok.r.status, 200); assert.equal(ok.sent.length, 1, 'still allowed after failed attempts');
});
