// API and server behaviour, run against the real server in production mode with mocked Kit, Resend and Turnstile.
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { startMocks, startServer, build } from './helpers.mjs';

let mocks, srv, ipn = 0, en = 0;
const nextIp = () => `203.0.113.${(ipn++ % 250) + 1}`; // each request gets its own client IP so rate limits don't interfere
before(async () => {
  build();
  mocks = await startMocks();
  srv = await startServer({
    NODE_ENV: 'production', TRUST_PROXY: 'railway',
    EXTRA_HOSTS: '127.0.0.1:{PORT}', ALLOWED_ORIGINS: 'https://aakashpriyadarshi.com',
    KIT_API_KEY: 'test-kit', KIT_API_BASE: mocks.base + '/kit',
    RESEND_API_KEY: 'test-resend', RESEND_API_BASE: mocks.base + '/resend',
    TURNSTILE_SECRET: 'test-secret', TURNSTILE_VERIFY_URL: mocks.base + '/turnstile', TURNSTILE_HOSTNAMES: '127.0.0.1'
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
  for (const p of ['/../content/site.json', '/..%2fcontent%2fsite.json', '/%2e%2e/src/server.mjs', '/.build/routes.json', '/assets/../../package.json', '/%00', '/assets/..%5c..%5cpackage.json'])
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
  assert.deepEqual(kitCalls(), ['GET /subscribers', 'POST /subscribers', 'PUT /subscribers/1000', 'POST /forms/10250837/subscribers', 'POST /tags/26496484/subscribers', 'POST /tags/26496487/subscribers']);
  const create = mocks.state.calls.find(c => c.path === '/subscribers' && c.method === 'POST');
  assert.equal(create.body.state, 'inactive'); assert.equal(create.body.first_name, 'Ria');
  const form = mocks.state.calls.find(c => c.path.startsWith('/forms/'));
  assert.equal(form.body.referrer, 'https://aakashpriyadarshi.com/?utm_source=test'); // non-utm query dropped
  assert.equal([...mocks.state.kit.subscribers.values()][0].fields.interests, 'book_launch,events');
});
test('[review #1] existing subscriber: nothing changes until the owner confirms by email; same answer as for a new address', async () => {
  mocks.state.kit.subscribers.set('owner@example.com', { id: 7, email_address: 'owner@example.com', state: 'active', fields: { interests: 'book_launch' } });
  const r = await post('/api/subscribe', sub({ email: 'owner@example.com', interests: ['events'] }));
  const fresh = await post('/api/subscribe', sub({ email: 'brand-new@example.com', interests: ['events'] }));
  assert.deepEqual(r.j, fresh.j, 'no way to tell whether an address is subscribed');
  const ownerCalls = mocks.state.calls.filter(c => c.svc === 'kit' && JSON.stringify(c.body || '').includes('owner@') || (c.path || '').includes('owner%40'));
  assert.ok(!ownerCalls.some(c => /^\/tags\//.test(c.path) || c.method === 'PUT' || c.path.startsWith('/forms/')), 'no tags, fields or form re-add before confirmation');
  assert.equal(mocks.state.kit.subscribers.get('owner@example.com').fields.interests, 'book_launch');
  const mail = mocks.state.resend.sent.find(m => (m.body.to || []).includes('owner@example.com'));
  assert.ok(mail, 'a confirmation email goes to the address itself'); assert.match(mail.body.text, /Events/);
  // the owner clicks the link
  const link = mail.body.text.match(/https:\/\/aakashpriyadarshi\.com(\/api\/preferences\?t=\S+)/)[1];
  const click = await fetch(srv.url + link, { redirect: 'manual' });
  assert.equal(click.status, 303); assert.equal(click.headers.get('location'), '/subscribed?prefs=updated');
  assert.equal(mocks.state.kit.subscribers.get('owner@example.com').fields.interests, 'book_launch,events');
  assert.ok(mocks.state.calls.some(c => c.path === '/tags/26496487/subscribers' && c.body.email_address === 'owner@example.com'));
  assert.equal(mocks.state.kit.subscribers.get('owner@example.com').state, 'active');
});
test('[review #1] tampered, foreign or expired preference links are rejected', async () => {
  mocks.state.kit.subscribers.set('victim@example.com', { id: 8, email_address: 'victim@example.com', state: 'active', fields: { interests: 'book_launch' } });
  await post('/api/subscribe', sub({ email: 'victim@example.com', interests: ['technical_articles'] }));
  const link = mocks.state.resend.sent.at(-1).body.text.match(/(\/api\/preferences\?t=\S+)/)[1];
  const [body, sig] = decodeURIComponent(link.split('t=')[1]).split('.');
  const forged = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(body, 'base64url')), i: ['signed_copies', 'events'] })).toString('base64url') + '.' + sig;
  for (const t of [forged, 'garbage', '', body + '.AAAA']) {
    const r = await fetch(srv.url + '/api/preferences?t=' + encodeURIComponent(t), { redirect: 'manual' });
    assert.equal(r.headers.get('location'), '/subscribed?prefs=expired', t.slice(0, 20));
  }
  assert.equal(mocks.state.kit.subscribers.get('victim@example.com').fields.interests, 'book_launch');
});
test('[review #1] a pending (unconfirmed) address only gets Kit\'s confirmation email again', async () => {
  mocks.state.kit.subscribers.set('pending@example.com', { id: 12, email_address: 'pending@example.com', state: 'inactive', fields: { interests: 'author_updates' } });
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
test('failed tags give an honest partial response and are queued for recovery', async () => {
  mocks.state.kit.tagFail = true;
  const r = await post('/api/subscribe', sub({ interests: ['book_launch'] }));
  assert.equal(r.status, 200); assert.equal(r.j.partial, true); assert.match(r.j.message, /saved shortly/);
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

test('[review #4] a failed interests-field write is queued for retry, not just logged', async () => {
  mocks.state.kit.fieldFail = true;
  const r = await post('/api/subscribe', sub({ interests: ['events'] }));
  assert.equal(r.status, 200);
  assert.ok(srv.logs.some(l => l.type === 'kit_write_queued' && l.write === 'field' && l.status === 500));
  assert.ok(srv.logs.some(l => l.type === 'signup_ok' && l.fieldSaved === false));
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
  const mk = (id, email, interests, tags = []) => ({ id, email_address: email, state: 'active', fields: { interests }, tags: tags.map(t => ({ id: t })) });
  mocks.state.kit.listPages = [
    [mk(1, 'p1@example.com', 'book_launch', [26496484])],
    [mk(2, 'p2@example.com', 'events', [])],                     // page 2: missing tag
    [mk(3, 'p3@example.com', 'events,book_launch', [26496487])]  // page 3: one tag missing
  ];
  mocks.state.kit.delayMs = 150; // slow list calls: a second sweep would overlap if not guarded
  const s2 = await startServer({ KIT_API_KEY: 'k', KIT_API_BASE: mocks.base + '/kit', KIT_RECONCILE: 'on', KIT_RECONCILE_DELAY_MS: '50', KIT_RECONCILE_INTERVAL_MS: '60' });
  try {
    for (let i = 0; i < 60 && !s2.logs.some(l => l.type === 'reconcile'); i++) await new Promise(r => setTimeout(r, 100));
    const done = s2.logs.find(l => l.type === 'reconcile');
    assert.ok(done, 'sweep finished'); assert.equal(done.pages, 3); assert.equal(done.fixed, 2);
    const tagged = mocks.state.calls.filter(c => c.method === 'POST' && /^\/tags\//.test(c.path)).map(c => c.body.email_address + c.path);
    assert.ok(tagged.includes('p2@example.com/tags/26496487/subscribers')); assert.ok(tagged.includes('p3@example.com/tags/26496484/subscribers'));
    assert.equal(mocks.state.kit.maxInflightList, 1, 'sweeps never run concurrently');
  } finally { await s2.stop(); mocks.reset(); }
});
