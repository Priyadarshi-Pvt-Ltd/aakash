// Shop, collector's letters and partner programme, run against the real server in production mode with mocked
// Razorpay, Resend and Turnstile, and a real Postgres schema (TEST_DATABASE_URL; DATA_DIR names a schema that outlives restarts).
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import pg from 'pg';
import { startMocks, startServer, build, ROOT, TEST_DB, dbName, dropSchema } from './helpers.mjs';
import { openStore } from '../src/store.mjs';
import { createShop, loadShopConfig } from '../src/shop.mjs';
import { catalogFor, publicListings, validateListing } from '../src/marketplaces.mjs';

const sleep = ms => new Promise(r => setTimeout(r, ms));
// State-based waiting for the race tests: how many database sessions are waiting on the session `pid`, and a bounded poll for a condition.
const blockedBy = async (mon, pid) => { await mon.query('SELECT pg_stat_clear_snapshot()'); // a connection inside a transaction would otherwise keep reading its first snapshot
  // waiting on `pid` directly, or queued behind something that is (a second waiter for the same row waits for the first)
  return Number((await mon.query(`WITH RECURSIVE w(pid) AS (SELECT pid FROM pg_stat_activity WHERE $1 = ANY(pg_blocking_pids(pid))
    UNION SELECT a.pid FROM pg_stat_activity a JOIN w ON w.pid = ANY(pg_blocking_pids(a.pid))) SELECT count(*) AS n FROM w`, [pid])).rows[0].n); };
async function until(fn, what, ms = 8000) { const t0 = Date.now(); while (!(await fn())) { if (Date.now() - t0 > ms) assert.fail('timed out waiting for ' + what); await sleep(25); } }

const AUTH_SECRET = 'test-auth-secret-0123456789abcdefghijklmnop', KEY_SECRET = 'rzp_test_secret', HOOK_SECRET = 'rzp_hook_secret';
const PAYOUT_KEY = crypto.randomBytes(32).toString('hex');
const ORIGIN = 'https://aakashpriyadarshi.com', ADMIN = 'author@aakashpriyadarshi.com';
let mocks, srv, ipn = 0, tmp, cfgFile, heldBox;
const nextIp = () => `198.51.100.${(ipn++ % 250) + 1}`;
const shopCfg = () => {
  const c = JSON.parse(fs.readFileSync(path.join(ROOT, 'content/shop.json'), 'utf8'));
  c.enabled = true; c.partners.applicationsOpen = true; c.partners.open = false; c.shipDays = 3; c.returnDays = 7;
  // Keep the older multi-copy edition as a fixture for unnumbered orders and existing Razorpay behaviour.
  Object.assign(c.products.find(p => p.id === 'hardcover'), { kind: 'direct', price: 699, shipping: 60, maxPerOrder: 3 });
  const cb = c.products.find(p => p.id === 'collector'); cb.price = 2499; cb.shipping = 0; cb.limit = 3; cb.contentsConfirmed = true;
  return c;
};
const env = extra => ({
  NODE_ENV: 'production', TRUST_PROXY: 'railway', EXTRA_HOSTS: '127.0.0.1:{PORT}', ALLOWED_ORIGINS: ORIGIN,
  RESEND_API_KEY: 'test-resend', RESEND_API_BASE: mocks.base + '/resend',
  TURNSTILE_SECRET: 'test-secret', TURNSTILE_VERIFY_URL: mocks.base + '/turnstile', TURNSTILE_HOSTNAMES: '127.0.0.1',
  ADMIN_EMAILS: ADMIN, AUTH_SECRET, PARTNER_PAYOUT_KEY: PAYOUT_KEY, DATA_DIR: tmp, SHOP_CONFIG: cfgFile,
  RAZORPAY_KEY_ID: 'rzp_test_key', RAZORPAY_KEY_SECRET: KEY_SECRET, RAZORPAY_WEBHOOK_SECRET: HOOK_SECRET, RAZORPAY_API_BASE: mocks.base + '/razorpay',
  OUTBOX_RETRY_MS: 100, OUTBOX_INTERVAL_MS: 250, ...extra
});
before(async () => {
  build({ BUILD_DATE: '2027-01-02' });
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ap-shop-'));
  cfgFile = path.join(tmp, 'shop.json'); fs.writeFileSync(cfgFile, JSON.stringify(shopCfg()));
  mocks = await startMocks();
  srv = await startServer(env());
});
after(async () => { await srv?.stop(); await mocks?.close(); fs.rmSync(tmp, { recursive: true, force: true }); });
beforeEach(() => mocks.reset());

const seal = (purpose, data) => { const key = crypto.createHmac('sha256', AUTH_SECRET).update('admin-' + purpose + '-v1').digest(); const body = Buffer.from(JSON.stringify(data)).toString('base64url'); return body + '.' + crypto.createHmac('sha256', key).update(body).digest('base64url'); };
const sessionFor = (email, now = Date.now()) => '__Host-ap_admin=' + seal('session', { e: email, x: now + 3600e3, k: 's' });
const ADMIN_COOKIE = () => sessionFor(ADMIN);
const codeOf = email => ((mocks.state.resend.sent.filter(m => m.body.to[0] === email).at(-1) || { body: { text: '' } }).body.text.match(/\b(\d{6})\b/) || [])[1];
const cookieOf = r => (r.headers.get('set-cookie') || '').split(';')[0];
async function call(method, p, body, { cookie, origin = ORIGIN, ip = nextIp(), headers = {}, server = srv } = {}) {
  const h = { 'X-Real-IP': ip, ...headers }; if (origin) h.Origin = origin; if (cookie) h.Cookie = cookie; if (body !== undefined) h['Content-Type'] = 'application/json';
  const r = await fetch(server.url + p, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body), redirect: 'manual' });
  const text = await r.text(); let j = null; try { j = JSON.parse(text); } catch {}
  return { status: r.status, j, text, headers: r.headers };
}
async function startMarketplaceServer(t, instant) {
  const dataDir = path.join(tmp, instant);
  let server;
  t.after(async () => {
    try { await server?.stop(); }
    finally { await dropSchema(dbName(dataDir)); }
  });
  server = await startServer(env({ DATA_DIR: dataDir, AP_TEST_NOW: instant }));
  return server;
}
const buyer = (o = {}) => ({ product: 'hardcover', qty: 1, name: 'Ria Sen', email: 'ria@example.com', phone: '98765 43210', addr1: '12 Lake Road', addr2: '', city: 'Patna', state: 'Bihar', pincode: '800001', country: 'India', consent: true, turnstile: 'checkout:tok', ...o });
const sign = (rzpOrder, payment) => crypto.createHmac('sha256', KEY_SECRET).update(`${rzpOrder}|${payment}`).digest('hex');
async function buy(o = {}, opts = {}) {
  const c = await call('POST', '/api/shop/checkout', buyer(o), opts);
  assert.equal(c.status, 200, JSON.stringify(c.j));
  const pay = 'pay' + '_' + crypto.randomBytes(5).toString('hex');
  mocks.state.razorpay.payments.set(pay, { order_id: c.j.rzp.order_id, amount: c.j.rzp.amount, status: 'captured' });
  const v = await call('POST', '/api/shop/confirm', { order: c.j.order, access: c.j.access, razorpay_order_id: c.j.rzp.order_id, razorpay_payment_id: pay, razorpay_signature: sign(c.j.rzp.order_id, pay) });
  assert.equal(v.status, 200, JSON.stringify(v.j));
  return { ...c.j, view: v.j, pay };
}

test('shop: the buy page, terms and config are public when switched on; the price comes only from the server', async () => {
  const page = await call('GET', '/book/buy');
  assert.equal(page.status, 200); assert.match(page.text, /<h1 class="h1">[\s\S]*Choose[\s\S]*edition\.[\s\S]*<\/h1>/); assert.match(page.text, /data-book3d/, "the 3D book leads the buy page"); assert.match(page.text, /shop-unspoken-closed[\s\S]*id="inside"[\s\S]*shop-unspoken-flatlay/, 'the collector photos are used'); assert.equal(page.headers.get('x-robots-tag'), null);
  assert.equal((await call('GET', '/shop/terms')).status, 200);
  const c = (await call('GET', '/api/shop/config')).j;
  assert.equal(c.on, true); assert.deepEqual(c.products.map(p => p.id), ['paperback', 'kindle', 'hardcover', 'collector']);
  const hc = c.products.find(p => p.id === 'hardcover'), cb = c.products.find(p => p.id === 'collector');
  assert.equal(hc.price, 69900); assert.equal(hc.buyable, true); assert.equal(cb.left, 3); assert.equal(cb.letter, true);
  assert.equal(c.products.find(p => p.id === 'kindle').buyable, undefined, 'retail editions link out, they are not sold here');
  const q = await call('POST', '/api/shop/quote', { product: 'hardcover', qty: 2, price: 1 });
  assert.deepEqual([q.j.subtotal, q.j.shipping, q.j.total], [139800, 6000, 145800]);
  assert.equal((await call('POST', '/api/shop/quote', { product: 'hardcover', qty: 4 })).status, 400);
  assert.equal((await call('POST', '/api/shop/quote', { product: 'paperback', qty: 1 })).status, 404);
});

test('marketplaces: admin publishes each edition independently and every public format uses the approved catalogue', async t => {
  const instant = '2027-01-02T12:00:00.000Z';
  const server = await startMarketplaceServer(t, instant);
  const marketCall = (method, route, body, options) => call(method, route, body, { ...options, server });
  const endpoint = '/api/admin/marketplaces';
  const cookie = sessionFor(ADMIN, Date.parse(instant));
  const siteBook = JSON.parse(fs.readFileSync(path.join(ROOT, 'content/site.json'), 'utf8')).book;
  const staticListings = catalogFor(siteBook, [], '2027-01-02').kdp;
  const staticKindleUrls = staticListings.filter(row => row.format === 'kindle').map(row => row.url);
  const initialDirectory = await marketCall('GET', '/book/worldwide');
  for (const url of staticKindleUrls) assert.ok(initialDirectory.text.includes(`href="${url}"`), `server-rendered Kindle link: ${url}`);
  const gb = { market: 'GB', format: 'paperback', asin: 'B0TEST001A', price: '12.99', review: true, published: false };
  const us = { market: 'US', format: 'kindle', asin: 'B0TEST002A', price: 2.99, indiaKindle: true, published: true };
  const gbUrl = 'https://www.amazon.co.uk/dp/B0TEST001A';
  const usUrl = 'https://www.amazon.com/dp/B0TEST002A';
  assert.equal((await marketCall('GET', endpoint)).status, 401);
  const initialAdmin = await marketCall('GET', endpoint, undefined, { cookie });
  assert.equal(initialAdmin.status, 200);
  for (const format of ['kindle', 'paperback', 'hardcover']) {
    assert.ok(initialAdmin.j.listings.some(row => row.market === 'US' && row.format === format && row.published), `static US ${format} is editable before a saved override`);
  }
  assert.equal((await marketCall('POST', endpoint, gb)).status, 401);
  assert.equal((await marketCall('POST', endpoint, gb, { cookie, origin: 'https://example.org' })).status, 403);
  assert.equal((await marketCall('POST', endpoint, { ...gb, asin: 'https://example.org' }, { cookie })).status, 400);
  assert.equal((await marketCall('POST', endpoint, { ...gb, market: 'IN' }, { cookie })).status, 400);
  assert.equal((await marketCall('POST', endpoint, { market: 'US', format: 'hardcover', asin: 'B0HYDKVRXS', published: true }, { cookie })).status, 409, 'a static paperback ASIN cannot also be assigned to hardcover');
  assert.equal((await marketCall('POST', endpoint, gb, { cookie })).status, 200);
  assert.ok(!(await marketCall('GET', '/book/worldwide')).text.includes(gbUrl));
  const [ukSave, usSave] = await Promise.all([
    marketCall('POST', endpoint, { ...gb, published: true }, { cookie }),
    marketCall('POST', endpoint, us, { cookie })
  ]);
  assert.deepEqual([ukSave.status, usSave.status], [200, 200]);
  assert.equal((await marketCall('POST', endpoint, { ...gb, format: 'hardcover', published: true }, { cookie })).status, 409);
  for (const page of ['/book', '/book/worldwide', '/', '/read', '/book/buy']) {
    const response = await marketCall('GET', page);
    assert.equal(response.status, 200);
    assert.ok(response.text.includes(`href="${gbUrl}"`) && response.text.includes(`href="${usUrl}"`), page);
    assert.ok(response.text.includes('https://amzn.in/d/07DaddF5'), page);
    assert.ok(response.text.includes('href="https://www.amazon.in/dp/B0HYS8CPD5"'), page);
    assert.ok(response.text.includes('ISBN 9788166213991'), page);
    for (const row of staticListings.filter(row => !(row.market === 'US' && row.format === 'kindle') && !(row.market === 'GB' && row.format === 'paperback'))) {
      assert.ok(response.text.includes(`href="${row.url}"`), `${page}: ${row.market} ${row.format}`);
    }
    assert.ok(!response.text.includes('/dp/B0TEST001A?'));
  }
  const directory = await marketCall('GET', '/book/worldwide');
  assert.equal(directory.headers.get('cache-control'), 'no-store');
  assert.match(directory.text, /<link rel="canonical" href="https:\/\/aakashpriyadarshi\.com\/book\/worldwide"/);
  assert.match(directory.text, /"price":12\.99,"priceCurrency":"GBP","eligibleRegion":"GB"/);
  assert.ok((await marketCall('GET', '/book/a-happy-man-who-didnt-cry/thank-you')).text.includes('https://www.amazon.co.uk/review/create-review?asin=B0TEST001A'));
  for (const page of ['/llms.txt', '/llms.md', '/book.md', '/book/worldwide.md', '/book/worldwide']) {
    const response = await marketCall('GET', page, undefined, { headers: { Accept: 'text/markdown' } });
    assert.ok(response.text.includes(gbUrl) && response.text.includes(usUrl), page);
    for (const row of staticListings.filter(row => !(row.market === 'US' && row.format === 'kindle') && !(row.market === 'GB' && row.format === 'paperback'))) {
      assert.ok(response.text.includes(row.url), `${page}: ${row.market} ${row.format}`);
    }
    assert.doesNotMatch(response.text, /<!--\/?market:/);
  }
  const sitemap = (await marketCall('GET', '/sitemap.xml')).text;
  assert.match(sitemap, /<loc>https:\/\/aakashpriyadarshi\.com\/book\/worldwide<\/loc><lastmod>\d{4}-\d{2}-\d{2}<\/lastmod>/);
  assert.doesNotMatch(sitemap, /amazon\.(com|co\.uk)/);
  assert.equal((await marketCall('POST', endpoint, gb, { cookie })).status, 200);
  const hidden = await marketCall('GET', '/book/worldwide');
  assert.ok(!hidden.text.includes(gbUrl) && hidden.text.includes(usUrl));

  const india = staticListings.find(row => row.market === 'IN' && row.format === 'kindle');
  const withdrawn = await marketCall('POST', endpoint, { ...india, published: false }, { cookie });
  assert.equal(withdrawn.status, 200);
  assert.ok(withdrawn.j.listings.some(row => row.market === 'IN' && row.format === 'kindle' && !row.published), 'the editor keeps the withdrawn static row and its ASIN');
  assert.ok(!(await marketCall('GET', endpoint, undefined, { cookie })).j.listings.some(row => row.market === 'IN' && row.format === 'kindle' && row.published));
  assert.doesNotMatch((await marketCall('GET', '/book')).text, /href="https:\/\/www\.amazon\.in\/dp\/B0HYS8CPD5"/);
  assert.equal((await marketCall('POST', endpoint, { ...india, published: true }, { cookie })).status, 200, 'the static listing can be restored from the editor');
});

test('marketplaces: proxy country detection never changes the shared HTML', async () => {
  const headers = { 'CF-IPCountry': 'GB', 'CF-Connecting-IP': '192.0.2.2' };
  const detected = await call('GET', '/api/book/market', undefined, { ip: '173.245.48.1', headers });
  assert.deepEqual(detected.j, { region: 'GB' });
  assert.equal(detected.headers.get('cache-control'), 'no-store');
  assert.deepEqual((await call('GET', '/api/book/market', undefined, { headers })).j, { region: null });
  for (const code of ['XX', 'T1', 'GB, IN', 'ZZ']) {
    assert.deepEqual((await call('GET', '/api/book/market', undefined, { ip: '173.245.48.1', headers: { 'CF-IPCountry': code } })).j, { region: null });
  }
  const uk = await call('GET', '/book/worldwide', undefined, { ip: '173.245.48.1', headers });
  const india = await call('GET', '/book/worldwide', undefined, { ip: '173.245.48.1', headers: { 'CF-IPCountry': 'IN', 'User-Agent': 'Googlebot' } });
  assert.equal(uk.text, india.text);
});

test('marketplaces: a deployment built before the India Kindle cutoff retires the static link and updates the sitemap', async t => {
  const afterCutoff = await startMarketplaceServer(t, '2027-02-26T18:30:00.000Z'); // 27 February at midnight in India
  for (const page of ['/book', '/book/worldwide', '/', '/read', '/book/buy', '/book.md', '/book/worldwide.md', '/llms.txt']) {
    const response = await fetch(afterCutoff.url + page);
    assert.equal(response.status, 200, page);
    assert.doesNotMatch(await response.text(), /https:\/\/www\.amazon\.in\/dp\/B0HYS8CPD5/, page);
  }
  const sitemap = await fetch(afterCutoff.url + '/sitemap.xml');
  assert.match(await sitemap.text(), /<loc>https:\/\/aakashpriyadarshi\.com\/book\/worldwide<\/loc><lastmod>2027-02-27<\/lastmod>/);
});

test('marketplaces: rescheduling an expired listing preserves the sitemap modification date', async t => {
  const instant = '2027-01-15T12:00:00.000Z';
  const dataDir = path.join(tmp, instant);
  const schema = dbName(dataDir);
  let server;
  t.after(async () => {
    try { await server?.stop(); }
    finally { await dropSchema(schema); }
  });
  const listing = { market: 'GB', format: 'paperback', asin: 'B0TEST001A', published: true, ends: '2027-01-10' };
  const store = await openStore({ url: TEST_DB, schema, retryDelays: [0] });
  try {
    await store.setSetting('marketplace.GB.paperback', { ...listing, verifiedOn: '2027-01-02', publicModifiedOn: '2027-01-02' });
  } finally { await store.close(); }
  server = await startServer(env({ DATA_DIR: dataDir, AP_TEST_NOW: instant }));
  const lastmod = /<loc>https:\/\/aakashpriyadarshi\.com\/book\/worldwide<\/loc><lastmod>2027-01-10<\/lastmod>/;
  assert.match((await call('GET', '/sitemap.xml', undefined, { server })).text, lastmod);
  const save = await call('POST', '/api/admin/marketplaces', { ...listing, starts: '2027-02-01', ends: '2027-02-02' },
    { server, cookie: sessionFor(ADMIN, Date.parse(instant)) });
  assert.equal(save.status, 200);
  assert.match((await call('GET', '/sitemap.xml', undefined, { server })).text, lastmod);
});

test('marketplaces: dated offers, India Kindle fallback and input validation', () => {
  const row = (market, asin, other = {}) => ({ market, asin, format: 'kindle', published: true, verifiedOn: '2027-01-02', ...other });
  const india = row('IN', 'B0TEST001A');
  const us = row('US', 'B0TEST002A', { indiaKindle: true });
  assert.equal(publicListings([india, us], '2027-02-26').find(r => r.region === 'IN').market, 'IN');
  assert.equal(publicListings([india, us], '2027-02-27').find(r => r.region === 'IN').market, 'US');
  assert.equal(publicListings([india, { ...us, indiaKindle: false }], '2027-02-27').some(r => r.region === 'IN'), false);
  const book = JSON.parse(fs.readFileSync(path.join(ROOT, 'content/site.json'), 'utf8')).book;
  const combined = catalogFor(book, [row('US', 'B0TEST004A', { indiaKindle: true })], '2027-02-26');
  assert.equal(combined.kdp.filter(r => r.region === 'IN' && r.format === 'kindle').length, 1, 'India fallback selection sees static and saved listings together');
  const gb = row('GB', 'B0TEST003A', { starts: '2027-01-20', ends: '2027-03-01' });
  assert.equal(publicListings([gb], '2027-01-19').length, 0);
  assert.equal(publicListings([gb], '2027-01-20').length, 1);
  assert.equal(publicListings([gb], '2027-03-01').length, 0);
  assert.equal(publicListings([{ ...gb, verifiedOn: '' }], '2027-01-20').length, 0);
  for (const bad of [{ market: ['GB'] }, { asin: '../BAD-ASIN' }, { isbn: '9788166213983' }, { price: true },
    { price: -1 }, { starts: '2027-02-29' }, { ends: '2027-01-10' }, { indiaKindle: true }]) {
    assert.throws(() => validateListing({ ...gb, ...bad }));
  }
});

test('marketplaces: all supplied Amazon formats are static, country-specific links and India Kindle retires on schedule', () => {
  const book = JSON.parse(fs.readFileSync(path.join(ROOT, 'content/site.json'), 'utf8')).book;
  const before = catalogFor(book, [], '2027-02-26');
  const indiaKindle = before.all.find(row => row.region === 'IN' && row.format === 'kindle');
  assert.deepEqual({ asin: indiaKindle.asin, url: indiaKindle.url, isbn: indiaKindle.isbn }, {
    asin: 'B0HYS8CPD5', url: 'https://www.amazon.in/dp/B0HYS8CPD5', isbn: '9788166213991'
  });
  assert.ok(before.all.some(row => row.url === 'https://amzn.in/d/07DaddF5'));
  assert.ok(before.all.some(row => row.url === 'https://amzn.in/d/02dZoap4'));
  assert.deepEqual(before.all.filter(row => row.format === 'kindle').map(row => row.region).sort(), ['AU', 'BR', 'CA', 'DE', 'ES', 'FR', 'GB', 'IN', 'IT', 'JP', 'MX', 'NL', 'US']);
  const domains = { US: 'com', GB: 'co.uk', DE: 'de', FR: 'fr', ES: 'es', IT: 'it', NL: 'nl', JP: 'co.jp', BR: 'com.br', CA: 'ca', MX: 'com.mx', AU: 'com.au' };
  for (const [format, asin, isbn] of [
    ['kindle', 'B0HYS8CPD5', '9788166213991'],
    ['paperback', 'B0HYDKVRXS', '9788166213984'],
    ['hardcover', 'B0HYDDS7LS', '9788166214264']
  ]) {
    const rows = before.kdp.filter(row => row.format === format);
    const expectedMarkets = format === 'kindle' ? ['AU', 'BR', 'CA', 'DE', 'ES', 'FR', 'GB', 'IN', 'IT', 'JP', 'MX', 'NL', 'US'] : ['AU', 'BR', 'CA', 'DE', 'ES', 'FR', 'GB', 'IT', 'JP', 'MX', 'NL', 'US'];
    assert.deepEqual(rows.map(row => row.market).sort(), expectedMarkets);
    for (const row of rows) {
      const host = row.market === 'IN' ? 'in' : domains[row.market];
      assert.equal(row.url, `https://www.amazon.${host}/dp/${asin}`);
      assert.equal(row.isbn, isbn);
    }
  }
  assert.equal(catalogFor(book, [], '2027-02-27').all.some(row => row.region === 'IN' && row.format === 'kindle'), false);
  assert.equal(catalogFor(book, [{ market: 'IN', format: 'kindle', asin: 'B0TEST001A', published: false }], '2027-02-26').all.some(row => row.region === 'IN' && row.format === 'kindle'), false);
  for (const row of before.all.filter(row => row.format === 'kindle')) assert.equal(row.url, `https://www.amazon.${{ IN: 'in', US: 'com', GB: 'co.uk', DE: 'de', FR: 'fr', ES: 'es', IT: 'it', NL: 'nl', JP: 'co.jp', BR: 'com.br', CA: 'ca', MX: 'com.mx', AU: 'com.au' }[row.region]}/dp/B0HYS8CPD5`);
});

test('shop: checkout validates details, needs Turnstile, and creates a Razorpay order for the server-computed amount', async () => {
  const bad = await call('POST', '/api/shop/checkout', buyer({ phone: '12345', pincode: '0123', consent: false }));
  assert.equal(bad.status, 400); assert.ok(bad.j.fields.phone && bad.j.fields.pincode && bad.j.fields.consent);
  assert.equal((await call('POST', '/api/shop/checkout', buyer({ turnstile: '' }))).status, 403);
  assert.equal((await call('POST', '/api/shop/checkout', buyer({ turnstile: 'subscribe:tok' }))).status, 403, 'a token for another form');
  assert.equal((await call('POST', '/api/shop/checkout', buyer(), { origin: 'https://evil.example' })).status, 403);
  const ok = await call('POST', '/api/shop/checkout', buyer({ qty: 2, total: 1 }));
  assert.equal(ok.status, 200); assert.match(ok.j.order, /^AP-[A-Z2-9]{6}$/);
  const sent = mocks.state.calls.find(c => c.svc === 'razorpay');
  assert.equal(sent.body.amount, 145800); assert.equal(sent.body.receipt, ok.j.order);
  assert.equal(sent.headers.authorization, 'Basic ' + Buffer.from('rzp_test_key:' + KEY_SECRET).toString('base64'));
  assert.equal(ok.j.rzp.key, 'rzp_test_key'); assert.equal(JSON.stringify(ok.j).includes(KEY_SECRET), false, 'the secret never reaches the browser');
  assert.equal(ok.j.rzp.prefill.contact, '+919876543210');
  mocks.state.razorpay.fail = 5;
  const down = await call('POST', '/api/shop/checkout', buyer());
  assert.equal(down.status, 502); assert.match(down.j.error, /Nothing was charged/);
});

test('shop: a payment counts only with a valid signature, exactly once, and both emails go out', async () => {
  const c = await call('POST', '/api/shop/checkout', buyer({ email: 'once@example.com' }));
  const pending = await call('GET', `/api/shop/order?o=${c.j.order}&k=${c.j.access}`);
  assert.equal(pending.j.status, 'pending');
  assert.equal((await call('GET', `/api/shop/order?o=${c.j.order}&k=wrong`)).status, 404, 'the order link needs its secret');
  const forged = await call('POST', '/api/shop/confirm', { order: c.j.order, access: c.j.access, razorpay_order_id: c.j.rzp.order_id, razorpay_payment_id: 'pay_x', razorpay_signature: 'f'.repeat(64) });
  assert.equal(forged.status, 400);
  assert.equal((await call('GET', `/api/shop/order?o=${c.j.order}&k=${c.j.access}`)).j.status, 'pending');
  const good = { order: c.j.order, access: c.j.access, razorpay_order_id: c.j.rzp.order_id, razorpay_payment_id: 'pay_good', razorpay_signature: sign(c.j.rzp.order_id, 'pay_good') };
  // a valid signature alone is not enough: Razorpay must report the payment captured
  const unknown = await call('POST', '/api/shop/confirm', good);
  assert.equal(unknown.status, 202); assert.equal(unknown.j.status, 'pending');
  mocks.state.razorpay.payments.set('pay_good', { order_id: c.j.rzp.order_id, amount: c.j.rzp.amount + 1, status: 'captured' });
  assert.equal((await call('POST', '/api/shop/confirm', good)).status, 202, 'amount must match');
  mocks.state.razorpay.payments.set('pay_good', { order_id: c.j.rzp.order_id, amount: c.j.rzp.amount, status: 'failed' });
  assert.equal((await call('POST', '/api/shop/confirm', good)).status, 202, 'a failed payment never settles');
  mocks.state.razorpay.payments.set('pay_good', { order_id: c.j.rzp.order_id, amount: c.j.rzp.amount, status: 'captured' });
  const v = await call('POST', '/api/shop/confirm', good);
  assert.equal(v.status, 200); assert.equal(v.j.status, 'paid');
  await call('POST', '/api/shop/confirm', good);
  const mails = mocks.state.resend.sent;
  assert.equal(mails.filter(m => m.body.subject === `[TEST] Order ${c.j.order} confirmed`).length, 1, 'one confirmation, however often it is confirmed');
  assert.deepEqual(mails.find(m => m.body.subject.startsWith('[TEST] Order ')).body.to, ['once@example.com']);
  assert.ok(mails.find(m => m.body.subject.startsWith(`[TEST] New order ${c.j.order}`)), 'the author is told');
  assert.match(mails[0].body.text, new RegExp(`/book/order\\?o=${c.j.order}&k=`));
});

test('shop: the Razorpay webhook settles payments the browser missed, and refuses bad signatures and wrong amounts', async () => {
  const c = await call('POST', '/api/shop/checkout', buyer({ email: 'hook@example.com' }));
  const evt = (amount, id = 'pay_hook') => JSON.stringify({ event: 'payment.captured', payload: { payment: { entity: { id, order_id: c.j.rzp.order_id, amount, status: 'captured' } } } });
  const hook = (body, sig) => fetch(srv.url + '/api/shop/webhook', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Razorpay-Signature': sig }, body });
  assert.equal((await hook(evt(c.j.rzp.amount), 'bad')).status, 400);
  const wrong = evt(100); assert.equal((await hook(wrong, crypto.createHmac('sha256', HOOK_SECRET).update(wrong).digest('hex'))).status, 200);
  assert.equal((await call('GET', `/api/shop/order?o=${c.j.order}&k=${c.j.access}`)).j.status, 'pending', 'an amount that does not match is ignored');
  const auth = JSON.stringify({ event: 'payment.authorized', payload: { payment: { entity: { id: 'pay_a', order_id: c.j.rzp.order_id, amount: c.j.rzp.amount, status: 'authorized' } } } });
  await hook(auth, crypto.createHmac('sha256', HOOK_SECRET).update(auth).digest('hex'));
  assert.equal((await call('GET', `/api/shop/order?o=${c.j.order}&k=${c.j.access}`)).j.status, 'pending', 'authorised is not paid');
  const right = evt(c.j.rzp.amount); assert.equal((await hook(right, crypto.createHmac('sha256', HOOK_SECRET).update(right).digest('hex'))).status, 200);
  assert.equal((await call('GET', `/api/shop/order?o=${c.j.order}&k=${c.j.access}`)).j.status, 'paid');
});

test('shop: limited boxes are numbered in payment order and cannot be oversold, counting checkouts on hold', async () => {
  const a = await buy({ product: 'collector', email: 'c1@example.com' });
  const b = await buy({ product: 'collector', email: 'c2@example.com' });
  assert.equal(a.view.edition, 1); assert.equal(b.view.edition, 2); assert.equal(a.view.limit, 3);
  assert.equal((await call('POST', '/api/shop/checkout', buyer({ product: 'collector', qty: 2 }))).status, 400, 'one box per order');
  const held = await call('POST', '/api/shop/checkout', buyer({ product: 'collector', email: 'c3@example.com' }));
  assert.equal(held.status, 200); heldBox = held.j;
  const late = await call('POST', '/api/shop/checkout', buyer({ product: 'collector', email: 'c4@example.com' }));
  assert.equal(late.status, 409); assert.equal(late.j.code, 'sold_out');
  const cb = (await call('GET', '/api/shop/config')).j.products.find(p => p.id === 'collector');
  assert.equal(cb.left, 0);
});

test('letters: optional reply, generic when skipped, private copy on request, and current reply required at packing', async () => {
  // a fresh, roomier config is not needed: one box is still free after the hold test? use the admin to cancel the held one instead
  const orders = (await call('GET', '/api/admin/orders?product=collector', undefined, { cookie: ADMIN_COOKIE() })).j.orders;
  const held = orders.find(o => o.status === 'pending');
  if (held) await call('POST', '/api/admin/order', { id: held.id, status: 'cancelled' }, { cookie: ADMIN_COOKIE() });
  const o = await buy({ product: 'collector', email: 'letter@example.com' });
  assert.equal(o.view.letter.open, true); assert.equal(o.view.letter.mode, null);
  const receipt = mocks.state.resend.sent.find(m => m.body.subject === `[TEST] Order ${o.order} confirmed`);
  assert.match(receipt.body.text, /write a personal reply and seal it in your box/);
  assert.match(receipt.body.html, /email-signature\.jpg[\s\S]*book-cover\.jpg/);
  const save = b => call('POST', '/api/shop/letter', { order: o.order, access: o.access, ...b });
  const before = mocks.state.resend.sent.length;
  const gen = await save({ mode: 'reply', body: '   ', sendCopy: true });
  assert.equal(gen.j.mode, 'generic', 'an empty letter means the generic one'); assert.equal(gen.j.copy, 'none');
  assert.equal(gen.j.order.letter.readerLetter, undefined, 'the printable letter is private to the author');
  const generic = await call('GET', '/api/admin/order?id=' + o.order, undefined, { cookie: ADMIN_COOKIE() });
  assert.match(generic.j.readerLetter, /^Dear reader,/);
  assert.equal((await save({ mode: 'generic', body: 'ignored', sendCopy: true })).j.mode, 'generic', 'unticked means generic, whatever was typed');
  assert.equal(mocks.state.resend.sent.length, before, 'no copy for a generic letter');
  const text = 'Dear Aakash,\nI wanted to tell my father how proud of him I am. <b>I still do.</b>';
  const legacy = await save({ mode: 'personal', body: 'My earlier letter' });
  assert.equal(legacy.j.mode, 'personal', 'a submission from an earlier client is kept in its original mode');
  const mine = await save({ mode: 'reply', body: text, sendCopy: false });
  assert.equal(mine.j.mode, 'reply'); assert.equal(mine.j.copy, 'none'); assert.equal(mine.j.order.letter.body, text);
  assert.equal(mocks.state.resend.sent.length, before, 'no copy unless asked');
  const withCopy = await save({ mode: 'reply', body: text, sendCopy: true });
  assert.equal(withCopy.j.copy, 'sent');
  const copy = mocks.state.resend.sent.at(-1);
  assert.deepEqual(copy.body.to, ['letter@example.com']); assert.equal(copy.body.subject, 'Your letter, as you wrote it');
  assert.ok(copy.body.text.includes(text)); assert.ok(copy.body.html.includes('&lt;b&gt;I still do.&lt;/b&gt;'), 'escaped in the email');
  assert.match(copy.body.text, /— Aakash Priyadarshi\nAuthor of/);
  assert.equal((await save({ mode: 'reply', body: 'x'.repeat(1501) })).status, 400);
  const emoji = '🌙'.repeat(1000); // 1,000 characters, 2,000 UTF-16 units: fits, and is kept whole
  assert.equal((await save({ mode: 'reply', body: emoji })).j.order.letter.body, emoji);
  await save({ mode: 'reply', body: text });
  assert.equal((await call('POST', '/api/shop/letter', { order: o.order, access: 'nope', mode: 'generic' })).status, 404);
  const hc = await buy({ email: 'hc@example.com' });
  assert.equal(hc.view.letter, null); assert.equal((await call('POST', '/api/shop/letter', { order: hc.order, access: hc.access, mode: 'generic' })).status, 400);
  const opts = { cookie: ADMIN_COOKIE() };
  const read = () => call('GET', '/api/admin/order?id=' + o.order, undefined, opts);
  const pack = fields => call('POST', '/api/admin/order', { id: o.order, status: 'packed', ...fields }, opts);
  const d = await read();
  assert.equal(d.j.letter.body, text); assert.equal(d.j.letter.mode, 'reply');
  assert.ok(d.j.replyVersion);
  assert.equal((await pack({ replyVersion: d.j.replyVersion })).status, 409, 'Aakash confirms packing the reply');
  await save({ mode: 'reply', body: text + '\nOne more thought.' });
  assert.equal((await pack({ replyVersion: d.j.replyVersion, replyIncluded: true })).status, 409, 'packing a reply to an outdated letter is refused');
  const current = (await read()).j.replyVersion;
  const [packing, editing] = await Promise.all([
    pack({ replyVersion: current, replyIncluded: true }),
    save({ mode: 'reply', body: text + '\nA final thought.' })
  ]);
  assert.deepEqual([packing.status, editing.status].sort(), [200, 409], 'a letter edit and packing on the old letter cannot both succeed');
  if (editing.status === 200) assert.equal((await pack({ replyVersion: (await read()).j.replyVersion, replyIncluded: true })).status, 200);
  assert.equal((await save({ mode: 'generic' })).status, 409);
  assert.equal((await call('GET', `/api/shop/order?o=${o.order}&k=${o.access}`)).j.letter.open, false);
});

test('admin: order status moves forward only, shipping needs tracking and emails the customer; CSV is safe; non-admins are refused', async () => {
  const o = await buy({ email: 'ship@example.com', name: '=HYPERLINK("x")' });
  const as = (b, cookie = ADMIN_COOKIE()) => call('POST', '/api/admin/order', b, { cookie });
  assert.equal((await as({ id: o.order, status: 'delivered' })).status, 400, 'no skipping steps');
  assert.equal((await as({ id: o.order, status: 'packed' })).status, 200);
  assert.equal((await as({ id: o.order, status: 'shipped' })).status, 400, 'tracking first');
  assert.equal((await as({ id: o.order, status: 'shipped', tracking: 123 })).status, 400, 'a non-text tracking value is not a tracking number');
  const s = await as({ id: o.order, status: 'shipped', courier: 'India Post', tracking: 'EE123456789IN' });
  assert.equal(s.status, 200); assert.equal(s.j.order.status, 'shipped');
  const mail = mocks.state.resend.sent.find(m => m.body.subject === `[TEST] Your order ${o.order} is on its way`);
  assert.ok(mail && mail.body.text.includes('EE123456789IN'));
  assert.equal((await call('GET', `/api/shop/order?o=${o.order}&k=${o.access}`)).j.tracking, 'EE123456789IN');
  const csv = await call('GET', '/api/admin/orders.csv', undefined, { cookie: ADMIN_COOKIE() });
  assert.match(csv.headers.get('content-type'), /text\/csv/); assert.ok(csv.text.includes(`"'=HYPERLINK(""x"")"`), 'formula cells are neutralised');
  for (const cookie of [undefined, sessionFor('someone@example.com')]) assert.equal((await call('GET', '/api/admin/orders', undefined, { cookie })).status, 401);
  assert.equal((await as({ id: o.order, status: 'delivered' }, null)).status, 401);
});

test('partners: added by the admin, sign in at /login, get codes and links, and see their numbers but never customer details', async () => {
  const add = await call('POST', '/api/admin/partner', { name: 'Meera Reads', email: 'Meera@Example.com', handle: '@meerareads', code: 'MEERA10', discount_pct: 10, commission_pct: 15 }, { cookie: ADMIN_COOKIE() });
  assert.equal(add.status, 200);
  assert.ok(mocks.state.resend.sent.find(m => m.body.to[0] === 'meera@example.com' && /partner/.test(m.body.subject)), 'invitation sent');
  assert.equal((await call('POST', '/api/admin/partner', { name: 'Dup', email: 'meera@example.com' }, { cookie: ADMIN_COOKIE() })).status, 409);
  assert.match(mocks.state.resend.sent.find(m => m.body.to[0] === 'meera@example.com').body.text, /set a password/i, 'the invitation explains the first sign-in');
  // the same /login flow accepts partners: a code by email the first time, then a password
  const req = await call('POST', '/api/auth/code', { email: 'meera@example.com', turnstile: 'reset:tok' });
  assert.equal(req.status, 200);
  const cm = mocks.state.resend.sent.find(m => m.body.subject === 'Your code to set your password');
  assert.ok(cm, 'partners get codes'); assert.doesNotMatch(cm.body.text, /admin area/);
  const v = await call('POST', '/api/auth/password', { email: 'meera@example.com', code: codeOf('meera@example.com'), password: 'meera has a long password' });
  assert.equal(v.status, 200); assert.equal(v.j.home, '/partner');
  const cookie = cookieOf(v);
  const again = await call('POST', '/api/auth/login', { email: 'meera@example.com', password: 'meera has a long password', turnstile: 'login:tok' });
  assert.equal(again.status, 200); assert.equal(again.j.home, '/partner');
  assert.equal((await call('GET', '/partner', undefined, { cookie })).status, 200);
  assert.equal((await call('GET', '/admin', undefined, { cookie })).headers.get('location'), '/login', 'partners never reach admin pages');
  assert.equal((await call('GET', '/api/admin/orders', undefined, { cookie })).status, 401);
  assert.equal((await call('GET', '/login', undefined, { cookie })).headers.get('location'), '/partner');
  assert.deepEqual((await call('GET', '/api/auth/session', undefined, { cookie })).j, { home: '/partner' });
  // codes: own codes within the limit, unique, partner's discount
  const mk = code => call('POST', '/api/partner/code', { code }, { cookie });
  assert.equal((await mk('bad code')).status, 400); assert.equal((await mk('MEERA10')).status, 409);
  const two = await mk('meerabooks'); assert.equal(two.status, 200);
  assert.deepEqual(two.j.codes.map(c => [c.code, c.pct]), [['MEERA10', 10], ['MEERABOOKS', 10]]);
  assert.equal(two.j.codes[0].link, 'https://aakashpriyadarshi.com/r/MEERA10');
  // a referral click, then a purchase from the same browser without typing the code
  const r = await fetch(srv.url + '/r/meera10', { redirect: 'manual', headers: { 'X-Real-IP': '198.51.100.250', 'User-Agent': 'ua1' } });
  assert.equal(r.status, 302); assert.equal(r.headers.get('location'), '/book/buy?code=MEERA10');
  const ref = r.headers.get('set-cookie').split(';')[0]; assert.equal(ref, 'ap_ref=MEERA10');
  await fetch(srv.url + '/r/MEERA10', { redirect: 'manual', headers: { 'X-Real-IP': '198.51.100.250', 'User-Agent': 'ua1' } });
  const q = await call('POST', '/api/shop/quote', { product: 'hardcover', qty: 1 }, { cookie: ref });
  assert.equal(q.j.coupon, 'MEERA10'); assert.equal(q.j.discount, 6990);
  const sale = await buy({ email: 'fan@example.com', name: 'Secret Fan', city: 'Ranchi' }, { cookie: ref });
  assert.equal(sale.view.price.discount, 6990);
  const typed = await buy({ email: 'fan2@example.com', coupon: 'meerabooks' });
  assert.equal(typed.view.price.coupon, 'MEERABOOKS');
  assert.equal((await call('POST', '/api/shop/quote', { product: 'hardcover', coupon: 'NOPE99' })).j.couponError, 'That code isn’t valid.');
  const me = (await call('GET', '/api/partner/me', undefined, { cookie })).j;
  assert.equal(me.stats.clicks, 1, 'repeat clicks from one visitor on one day count once');
  assert.equal(me.stats.orders, 2); assert.equal(me.stats.sales, 2 * (69900 - 6990));
  assert.equal(me.stats.commission, 2 * Math.floor((69900 - 6990) * 0.15)); assert.equal(me.stats.balance, 0, 'payable after delivery');
  const dump = JSON.stringify(me);
  for (const secret of ['Secret Fan', 'fan@example.com', 'Ranchi', '98765']) assert.equal(dump.includes(secret), false, 'no customer details for partners: ' + secret);
  // delivery makes commission payable; payouts reduce the balance; pausing a partner stops their codes and sign-in
  for (const s of ['packed', 'shipped', 'delivered']) await call('POST', '/api/admin/order', { id: sale.order, status: s, tracking: 'T1' }, { cookie: ADMIN_COOKIE() });
  const owed = Math.floor((69900 - 6990) * 0.15);
  assert.equal((await call('GET', '/api/partner/me', undefined, { cookie })).j.stats.balance, owed);
  const pid = (await call('GET', '/api/admin/partners', undefined, { cookie: ADMIN_COOKIE() })).j.partners.find(p => p.email === 'meera@example.com').id;
  await call('POST', '/api/admin/payout', { partner_id: pid, amount: owed / 100, note: 'UPI' }, { cookie: ADMIN_COOKIE() });
  assert.equal((await call('GET', '/api/partner/me', undefined, { cookie })).j.stats.balance, 0);
  await call('POST', '/api/admin/partner/update', { id: pid, active: false }, { cookie: ADMIN_COOKIE() });
  assert.equal((await call('GET', '/api/partner/me', undefined, { cookie })).status, 401, 'a paused partner is signed out');
  assert.deepEqual((await call('GET', '/api/auth/session', undefined, { cookie })).j, { home: null });
  assert.match((await call('POST', '/api/shop/quote', { product: 'hardcover', coupon: 'MEERA10' })).j.couponError, /isn’t valid/);
});

test('partner payout details are validated, encrypted, and revealed only to an admin', async () => {
  const emails = ['bank-partner@example.com', 'upi-partner@example.com'];
  for (const email of emails) assert.equal((await call('POST', '/api/admin/partner', { name: 'Payout Partner', email, invite: false }, { cookie: ADMIN_COOKIE() })).status, 200);
  const payPath = '/api/partner/payout-details', adminCookie = ADMIN_COOKIE();
  const owner = sessionFor(emails[0]), other = sessionFor(emails[1]);
  const list = '/api/admin/partners';
  const ids = (await call('GET', list, undefined, { cookie: adminCookie })).j.partners;
  const [id, otherId] = emails.map(email => ids.find(p => p.email === email).id);
  const reveal = `/api/admin/partner/payout-details?id=${id}`;
  const bank = { method: 'bank', holder: 'Test Recipient', account: '001234567891', ifsc: 'TEST0123456' };
  assert.equal((await call('POST', payPath, bank)).status, 401);
  assert.equal((await call('POST', payPath, bank, { cookie: owner, origin: 'https://example.com' })).status, 403);
  assert.equal((await call('POST', payPath, { ...bank, ifsc: 'bad' }, { cookie: owner })).status, 400);
  assert.equal((await call('POST', payPath, { method: 'upi_number', upi: '1234' }, { cookie: owner })).status, 400);
  assert.equal((await call('POST', payPath, { method: 'upi_id', upi: 'no-handle' }, { cookie: owner })).status, 400);
  assert.equal((await call('GET', reveal, undefined, { cookie: adminCookie })).j.details, null);
  const saved = await call('POST', payPath, { ...bank, ifsc: bank.ifsc.toLowerCase(), partner_id: otherId }, { cookie: owner });
  assert.equal(saved.status, 200);
  assert.deepEqual(saved.j, { payoutLabel: 'Bank account ending in 7891' });
  for (const response of [saved, await call('GET', '/api/partner/me', undefined, { cookie: owner }), await call('GET', list, undefined, { cookie: adminCookie })]) {
    for (const field of ['holder', 'account', 'ifsc']) assert.ok(!response.text.includes(bank[field]));
  }
  assert.equal((await call('GET', reveal, undefined, { cookie: other })).status, 401);
  assert.equal((await call('GET', '/api/partner/me', undefined, { cookie: other })).j.payoutLabel, null);
  const read = await call('GET', reveal, undefined, { cookie: adminCookie });
  assert.deepEqual(read.j.details, bank);
  assert.equal(read.headers.get('cache-control'), 'no-store');
  const db = new pg.Client({ connectionString: TEST_DB, options: `-c search_path=${dbName(tmp)}` });
  await db.connect();
  try {
    const row = (await db.query('SELECT encrypted_details FROM partner_payout_details WHERE partner_id = $1', [id])).rows[0];
    const raw = Buffer.from(row.encrypted_details, 'base64url').toString('utf8');
    for (const field of ['holder', 'account', 'ifsc']) assert.ok(!raw.includes(bank[field]));
    await db.query('INSERT INTO partner_payout_details VALUES ($1, $2)', [otherId, row.encrypted_details]);
    assert.equal((await call('GET', `/api/admin/partner/payout-details?id=${otherId}`, undefined, { cookie: adminCookie })).status, 409, 'ciphertext is bound to its partner');
  } finally { await db.end(); }
  for (const details of [{ method: 'upi_id', upi: 'partner.private@bank' }, { method: 'upi_number', upi: '9876543210' }]) {
    const updated = await call('POST', payPath, details, { cookie: owner });
    assert.equal(updated.status, 200);
    assert.ok(!updated.text.includes(details.upi));
    assert.deepEqual((await call('GET', reveal, undefined, { cookie: adminCookie })).j.details, details);
  }
  assert.deepEqual((await call('GET', '/api/partner/me', undefined, { cookie: owner })).j.payouts, [], 'saving a destination does not record a payout');
  assert.equal(mocks.state.resend.sent.length, 0);
});

test('partners: applications need Turnstile, reach the author, and can be declined', async () => {
  const page = await call('GET', '/partners'); assert.equal(page.status, 200);
  assert.equal((await call('POST', '/api/partners/apply', { name: 'Kabir', email: 'kabir@example.com', handles: 'instagram.com/kabir', turnstile: '' })).status, 403);
  const ok = await call('POST', '/api/partners/apply', { name: 'Kabir', email: 'kabir@example.com', handles: 'instagram.com/kabir', audience: '8k', message: 'Love it', turnstile: 'partner:tok' });
  assert.equal(ok.status, 200);
  assert.ok(mocks.state.resend.sent.find(m => m.body.subject === 'Partner application: Kabir' && m.body.reply_to === 'kabir@example.com'));
  const apps = (await call('GET', '/api/admin/partners', undefined, { cookie: ADMIN_COOKIE() })).j.applications;
  const a = apps.find(x => x.email === 'kabir@example.com'); assert.equal(a.status, 'new');
  await call('POST', '/api/admin/application', { id: a.id, status: 'declined' }, { cookie: ADMIN_COOKIE() });
  assert.equal((await call('GET', '/api/admin/partners', undefined, { cookie: ADMIN_COOKIE() })).j.applications.find(x => x.id === a.id).status, 'declined');
});

test('shop: orders survive a restart (they are in the database, not in the server)', async () => {
  const o = await buy({ email: 'durable@example.com' });
  await srv.stop(); srv = await startServer(env());
  const v = await call('GET', `/api/shop/order?o=${o.order}&k=${o.access}`);
  assert.equal(v.status, 200); assert.equal(v.j.status, 'paid');
});

test('shop: switched off, the public sees nothing; a signed-in admin can preview', async () => {
  const offDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ap-shop-off-')), offCfg = path.join(offDir, 'shop.json');
  const oc = shopCfg(); oc.enabled = false; oc.visible = false; oc.partners.applicationsOpen = true; fs.writeFileSync(offCfg, JSON.stringify(oc)); // applications "open", shop off
  const off = await startServer(env({ SHOP_CONFIG: offCfg, DATA_DIR: offDir }));
  try {
    for (const [p, to] of [['/book/buy', '/book'], ['/book/collectors-edition', '/book'], ['/partners', '/']]) { const r = await fetch(off.url + p, { redirect: 'manual' }); assert.equal(r.status, 302, p); assert.equal(r.headers.get('location'), to); }
    assert.equal((await fetch(off.url + '/shop/terms')).status, 404);
    const c = await (await fetch(off.url + '/api/shop/config')).json();
    assert.equal(c.on, false); assert.deepEqual(c.products, [], 'no staged prices or links while off'); assert.equal(c.key, undefined);
    const pv = await fetch(off.url + '/book/buy', { headers: { Cookie: sessionFor(ADMIN) } });
    assert.equal(pv.status, 200); assert.match(pv.headers.get('x-robots-tag'), /noindex/); assert.doesNotMatch(await pv.text(), /data-ga-id=/);
    const pc = await (await fetch(off.url + '/api/shop/config', { headers: { Cookie: sessionFor(ADMIN) } })).json();
    assert.equal(pc.preview, true); assert.ok(pc.products.find(p => p.id === 'collector').contents.length > 0);
    assert.equal(pc.products.find(p => p.id === 'hardcover').buyable, true, 'test keys: the admin can rehearse');
    const ap = await fetch(off.url + '/api/partners/apply', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: ORIGIN, 'X-Real-IP': nextIp() }, body: JSON.stringify({ name: 'X', email: 'x@example.com', handles: 'abc', turnstile: 'partner:tok' }) });
    assert.equal(ap.status, 404, 'no applications collected before the shop is enabled');
  } finally { await off.stop(); }
  const noStore = await startServer(env({ DATA_DIR: '' }));
  try {
    // without storage the shop pages can still be shown (visible), but nothing can be bought and nobody can join
    assert.equal((await fetch(noStore.url + '/book/buy')).status, 200);
    const nc = await (await fetch(noStore.url + '/api/shop/config')).json();
    assert.equal(nc.on, false); assert.equal(nc.join, false); assert.ok(nc.products.length === 4 && nc.products.every(p => !p.buyable));
    assert.equal((await fetch(noStore.url + '/api/shop/checkout', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: ORIGIN }, body: '{}' })).status, 503);
    assert.ok(noStore.logs.some(l => l.type === 'store' && l.state === 'off'));
  } finally { await noStore.stop(); }
});

test('shop: a box paid after the edition filled is kept, left unnumbered, and flagged to the author', async () => {
  // by now boxes 1-3 are numbered; the held checkout was cancelled. Its payment still arrives, via the webhook.
  const body = JSON.stringify({ event: 'payment.captured', payload: { payment: { entity: { id: 'pay_late', order_id: heldBox.rzp.order_id, amount: heldBox.rzp.amount, status: 'captured' } } } });
  await fetch(srv.url + '/api/shop/webhook', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Razorpay-Signature': crypto.createHmac('sha256', HOOK_SECRET).update(body).digest('hex') }, body });
  const v = (await call('GET', `/api/shop/order?o=${heldBox.order}&k=${heldBox.access}`)).j;
  assert.equal(v.status, 'paid'); assert.equal(v.edition, null, 'never "number 4 of 3"');
  const isAlert = m => m.body.subject.includes(heldBox.order) && m.body.subject.includes('New order');
  for (let i = 0; i < 50 && !mocks.state.resend.sent.some(isAlert); i++) await new Promise(r => setTimeout(r, 100)); // bounded wait for the outbox
  const alert = mocks.state.resend.sent.find(isAlert);
  assert.match(alert.body.text, /EDITION FILLED/);
  assert.doesNotMatch(mocks.state.resend.sent.find(m => m.body.subject.endsWith(`${heldBox.order} confirmed`)).body.text, /number \d+ of/);
});

test('shop: authorised payments are captured for the exact amount before the order counts', async () => {
  const c = await call('POST', '/api/shop/checkout', buyer({ email: 'auth@example.com' }));
  mocks.state.razorpay.payments.set('pay_auth', { order_id: c.j.rzp.order_id, amount: c.j.rzp.amount, status: 'authorized' });
  const v = await call('POST', '/api/shop/confirm', { order: c.j.order, access: c.j.access, razorpay_order_id: c.j.rzp.order_id, razorpay_payment_id: 'pay_auth', razorpay_signature: sign(c.j.rzp.order_id, 'pay_auth') });
  assert.equal(v.status, 200); assert.equal(v.j.status, 'paid');
  const cap = mocks.state.calls.find(x => x.svc === 'razorpay' && x.path.endsWith('/capture'));
  assert.equal(cap.body.amount, c.j.rzp.amount);
});

test('shop: emails that fail are retried from the outbox, once each, with the same idempotency key', async () => {
  mocks.state.resend.failTimes = 4;
  const o = await buy({ email: 'retry@example.com' });
  assert.equal(o.view.status, 'paid', 'a mail outage never undoes a payment');
  for (let i = 0; i < 40 && !mocks.state.resend.sent.some(m => m.body.subject === `[TEST] Order ${o.order} confirmed`); i++) await new Promise(r => setTimeout(r, 100));
  const conf = mocks.state.resend.sent.filter(m => m.body.subject === `[TEST] Order ${o.order} confirmed`);
  assert.equal(conf.length, 1, 'delivered after the outage, once'); assert.ok(conf[0].idem);
  // Resend has the email; the server records sent_at once Resend's answer is back, a moment later: wait for that (bounded).
  let sentAt = null;
  for (let i = 0; i < 50 && !sentAt; i++) {
    const d = await call('GET', '/api/admin/order?id=' + o.order, undefined, { cookie: ADMIN_COOKIE() });
    sentAt = (d.j.outbox.find(x => x.kind === 'paid_buyer') || {}).sent_at;
    if (!sentAt) await new Promise(r => setTimeout(r, 100));
  }
  assert.ok(sentAt, 'the outbox records the delivery');
});

test('shop: one-use codes are held during checkout; codes that would make an order free are refused', async () => {
  await call('POST', '/api/admin/coupon', { code: 'ONCE', pct: 10, max_uses: 1 }, { cookie: ADMIN_COOKIE() });
  assert.equal((await call('POST', '/api/shop/checkout', buyer({ coupon: 'ONCE', email: 'o1@example.com' }))).status, 200);
  const second = await call('POST', '/api/shop/checkout', buyer({ coupon: 'ONCE', email: 'o2@example.com' }));
  assert.equal(second.status, 400); assert.match(second.j.error, /fully used/);
  await call('POST', '/api/admin/coupon', { code: 'FREEBIE', pct: 100 }, { cookie: ADMIN_COOKIE() });
  const q = (await call('POST', '/api/shop/quote', { product: 'collector', coupon: 'FREEBIE' })).j;
  assert.match(q.couponError, /can’t be used/); assert.equal(q.discount, 0);
});

test('shop: a partner whose code email fails gets the same answer as anyone else', async () => {
  await call('POST', '/api/admin/partner', { name: 'Quiet One', email: 'quiet@example.com', invite: false }, { cookie: ADMIN_COOKIE() });
  mocks.state.resend.failTimes = 100;
  const r = await call('POST', '/api/auth/code', { email: 'quiet@example.com', turnstile: 'reset:tok' });
  const other = await call('POST', '/api/auth/code', { email: 'nobody@example.com', turnstile: 'reset:tok' });
  assert.equal(r.status, 200); assert.equal(r.j.message, other.j.message);
});

test('shop: live keys make the admin preview read-only; no webhook secret keeps the shop off', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ap-shop-live-'));
  const offCfg = path.join(dir, 'shop.json'); const c = shopCfg(); c.enabled = false; fs.writeFileSync(offCfg, JSON.stringify(c));
  const live = await startServer(env({ SHOP_CONFIG: offCfg, DATA_DIR: dir, RAZORPAY_KEY_ID: 'rzp_live_key' }));
  try {
    const pc = await (await fetch(live.url + '/api/shop/config', { headers: { Cookie: sessionFor(ADMIN) } })).json();
    assert.equal(pc.preview, true); assert.equal(pc.mode, 'live'); assert.equal(pc.products.find(p => p.id === 'hardcover').buyable, false); assert.equal(pc.key, null);
    const r = await fetch(live.url + '/api/shop/checkout', { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: sessionFor(ADMIN), Origin: ORIGIN, 'X-Real-IP': nextIp() }, body: JSON.stringify(buyer()) });
    assert.equal(r.status, 404, 'no live payment from the preview');
  } finally { await live.stop(); }
  const noHook = await startServer(env({ DATA_DIR: fs.mkdtempSync(path.join(os.tmpdir(), 'ap-shop-nohook-')), RAZORPAY_WEBHOOK_SECRET: '' }));
  try {
    const hc = await (await fetch(noHook.url + '/api/shop/config')).json();
    assert.equal(hc.on, false); assert.ok(hc.products.every(p => !p.buyable), 'visible, but nothing can be bought without the webhook');
    const r = await fetch(noHook.url + '/api/shop/checkout', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: ORIGIN, 'X-Real-IP': nextIp() }, body: JSON.stringify(buyer()) });
    assert.equal(r.status, 404);
  } finally { await noHook.stop(); }
  // payouts recorded during a test-key rehearsal never reduce live balances
  const testPaid = (await call('GET', '/api/admin/partners', undefined, { cookie: ADMIN_COOKIE() })).j.partners.find(p => p.email === 'meera@example.com').stats.paid_out;
  assert.ok(testPaid > 0);
  const liveSame = await startServer(env({ RAZORPAY_KEY_ID: 'rzp_live_key' }));
  try {
    const lp = await (await fetch(liveSame.url + '/api/admin/partners', { headers: { Cookie: sessionFor(ADMIN) } })).json();
    const m = lp.partners.find(p => p.email === 'meera@example.com');
    assert.equal(m.stats.paid_out, 0); assert.equal(m.stats.orders, 0, 'test orders are not live sales');
  } finally { await liveSame.stop(); }
});

test('shop: an unreachable database never takes the site down, and its password is never logged', async () => {
  const bad = await startServer(env({ DATABASE_URL: 'postgres://shopuser:s3cr3t-pw-9@127.0.0.1:1/none', DATABASE_CONNECT_DELAYS_MS: '0,50', DATA_DIR: undefined }));
  try {
    assert.equal((await fetch(bad.url + '/')).status, 200);
    assert.equal((await (await fetch(bad.url + '/api/shop/config')).json()).on, false);
    assert.equal(bad.logs.filter(l => l.type === 'store_connect_retry').length, 2, 'it tried again before giving up');
    assert.ok(bad.logs.some(l => l.type === 'store_unavailable' && l.reason === 'connect_failed'));
    assert.doesNotMatch(JSON.stringify(bad.logs), /s3cr3t-pw-9/);
    assert.equal((await fetch(bad.url + '/api/shop/checkout', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: ORIGIN }, body: '{}' })).status, 503);
  } finally { await bad.stop(); }
});

test('shop: cancelling a numbered box gives its number back; the next paid box takes the lowest free number', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ap-shop-num-'));
  const c = shopCfg(); c.products.find(p => p.id === 'collector').limit = 2; const f = path.join(dir, 'shop.json'); fs.writeFileSync(f, JSON.stringify(c));
  const s2 = await startServer(env({ SHOP_CONFIG: f, DATA_DIR: dir })), prev = srv; srv = s2;
  try {
    const a = await buy({ product: 'collector', email: 'n1@example.com' }), b = await buy({ product: 'collector', email: 'n2@example.com' });
    assert.deepEqual([a.view.edition, b.view.edition], [1, 2]);
    assert.equal((await call('POST', '/api/shop/checkout', buyer({ product: 'collector' }))).status, 409);
    await call('POST', '/api/admin/order', { id: a.order, status: 'cancelled' }, { cookie: ADMIN_COOKIE() });
    const n = await buy({ product: 'collector', email: 'n3@example.com' });
    assert.equal(n.view.edition, 1, 'number 1 is reused, never 3 of 2');
  } finally { srv = prev; await s2.stop(); }
});

test('shop: an unsent email can be retried at once from the admin', async () => {
  mocks.state.resend.failTimes = 1000;
  const o = await buy({ email: 'later@example.com' });
  const d1 = await call('GET', '/api/admin/order?id=' + o.order, undefined, { cookie: ADMIN_COOKIE() });
  assert.equal(d1.j.outbox.find(x => x.kind === 'paid_buyer').sent_at, null);
  mocks.state.resend.failTimes = 0;
  const r = await call('POST', '/api/admin/outbox/retry', { id: o.order, kind: 'paid_buyer' }, { cookie: ADMIN_COOKIE() });
  assert.equal(r.status, 200); assert.ok(r.j.outbox.find(x => x.kind === 'paid_buyer').sent_at);
  assert.equal((await call('POST', '/api/admin/outbox/retry', { id: o.order, kind: 'paid_buyer' }, { cookie: ADMIN_COOKIE() })).status, 404, 'nothing left to send');
});

test('shop: "Send now" is attempted even while another delivery is in flight', async () => {
  mocks.state.resend.failTimes = 1000;
  const stuck = await buy({ email: 'stuck@example.com' });
  mocks.state.resend.failTimes = 0;
  // hold the next delivery open, and know when it has started
  let release; mocks.state.resend.gate = new Promise(r => { release = r; });
  const started = new Promise(r => { mocks.state.resend.onStart = r; });
  let busy, retry;
  try {
    busy = buy({ email: 'busy@example.com' });
    await started;
    retry = call('POST', '/api/admin/outbox/retry', { id: stuck.order, kind: 'paid_buyer' }, { cookie: ADMIN_COOKIE() });
    // the retry has reached the server once its attempts are reset; it is now waiting behind the active pass
    const outboxOf = async () => (await call('GET', '/api/admin/order?id=' + stuck.order, undefined, { cookie: ADMIN_COOKIE() })).j.outbox.find(x => x.kind === 'paid_buyer');
    for (let i = 0; i < 100 && (await outboxOf()).attempts !== 0; i++) await new Promise(r => setTimeout(r, 20));
    assert.equal((await outboxOf()).attempts, 0); assert.equal((await outboxOf()).sent_at, null, 'not sent while the other pass holds the line');
  } finally { mocks.state.resend.gate = null; mocks.state.resend.onStart = null; release(); } // never leave a delivery suspended
  const r = await retry; await busy;
  assert.equal(r.status, 200); assert.ok(r.j.outbox.find(x => x.kind === 'paid_buyer').sent_at, 'sent, not skipped');
});

test('store: two servers starting together on one database both come up, and starting again changes nothing', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ap-shop-twin-'));
  const [a, b] = await Promise.all([startServer(env({ DATA_DIR: dir })), startServer(env({ DATA_DIR: dir }))]);
  try {
    for (const x of [a, b]) assert.ok(x.logs.some(l => l.type === 'store' && l.state === 'ready'), 'ready');
    const pa = await (await fetch(a.url + '/api/admin/settings', { headers: { Cookie: sessionFor(ADMIN) } })).json();
    assert.equal(pa.storage, true);
  } finally { await Promise.all([a.stop(), b.stop()]); }
  const again = await startServer(env({ DATA_DIR: dir })); // the tables already exist
  try { assert.ok(again.logs.some(l => l.type === 'store' && l.state === 'ready')); } finally { await again.stop(); }
});

test('shop: checkouts that arrive at the same moment cannot take more boxes than exist', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ap-shop-race-')), f = path.join(dir, 'shop.json');
  const c = shopCfg(); c.products.find(p => p.id === 'collector').limit = 2; fs.writeFileSync(f, JSON.stringify(c));
  const s2 = await startServer(env({ SHOP_CONFIG: f, DATA_DIR: dir })), prev = srv; srv = s2;
  try {
    const rs = await Promise.all(Array.from({ length: 8 }, (_, i) => call('POST', '/api/shop/checkout', buyer({ product: 'collector', email: `race${i}@example.com` }))));
    assert.equal(rs.filter(r => r.status === 200).length, 2, JSON.stringify(rs.map(r => r.status)));
    assert.ok(rs.filter(r => r.status !== 200).every(r => r.status === 409 && r.j.code === 'sold_out'));
  } finally { srv = prev; await s2.stop(); }
});

test('shop: payments that arrive together get different box numbers; one order paid twice at once is paid once', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ap-shop-pay-')), f = path.join(dir, 'shop.json');
  const c = shopCfg(); c.products.find(p => p.id === 'collector').limit = 3; fs.writeFileSync(f, JSON.stringify(c));
  const s2 = await startServer(env({ SHOP_CONFIG: f, DATA_DIR: dir })), prev = srv; srv = s2;
  try {
    const orders = [];
    for (let i = 0; i < 3; i++) { const o = (await call('POST', '/api/shop/checkout', buyer({ product: 'collector', email: `pay${i}@example.com` }))).j; assert.ok(o.order); orders.push(o); }
    const confirm = o => { const pay = 'pay_' + crypto.randomBytes(5).toString('hex'); mocks.state.razorpay.payments.set(pay, { order_id: o.rzp.order_id, amount: o.rzp.amount, status: 'captured' });
      return call('POST', '/api/shop/confirm', { order: o.order, access: o.access, razorpay_order_id: o.rzp.order_id, razorpay_payment_id: pay, razorpay_signature: sign(o.rzp.order_id, pay) }); };
    const done = await Promise.all(orders.map(confirm));
    assert.ok(done.every(r => r.status === 200), JSON.stringify(done.map(r => r.status)));
    assert.deepEqual(done.map(r => r.j.edition).sort(), [1, 2, 3], 'no two boxes share a number');
    // the browser and the webhook report the same payment at the same moment
    const x = (await call('POST', '/api/shop/checkout', buyer({ email: 'twice@example.com' }))).j;
    const pay = 'pay_' + crypto.randomBytes(5).toString('hex'); mocks.state.razorpay.payments.set(pay, { order_id: x.rzp.order_id, amount: x.rzp.amount, status: 'captured' });
    const evt = JSON.stringify({ event: 'payment.captured', payload: { payment: { entity: { id: pay, order_id: x.rzp.order_id, amount: x.rzp.amount, status: 'captured' } } } });
    const hook = () => fetch(srv.url + '/api/shop/webhook', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Razorpay-Signature': crypto.createHmac('sha256', HOOK_SECRET).update(evt).digest('hex') }, body: evt });
    const rs = await Promise.all([call('POST', '/api/shop/confirm', { order: x.order, access: x.access, razorpay_order_id: x.rzp.order_id, razorpay_payment_id: pay, razorpay_signature: sign(x.rzp.order_id, pay) }), hook(), hook()]);
    assert.ok(rs.every(r => r.status === 200 || r.status === 202));
    const d = (await call('GET', `/api/admin/order?id=${x.order}`, undefined, { cookie: ADMIN_COOKIE() })).j;
    assert.equal(d.log.filter(l => l.kind === 'paid').length, 1, 'paid once'); assert.equal(d.outbox.length, 2, 'one buyer email and one alert, not two of each');
  } finally { srv = prev; await s2.stop(); }
});

test('showcase: the shop pages are public while checkout is off; the Collector’s Edition page lists every keepsake', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ap-shop-show-')), f = path.join(dir, 'shop.json');
  fs.writeFileSync(f, fs.readFileSync(path.join(ROOT, 'content/shop.json'))); // the real defaults: visible, no prices
  const s2 = await startServer(env({ SHOP_CONFIG: f, DATA_DIR: dir }));
  try {
    const buy = await fetch(s2.url + '/book/buy'); assert.equal(buy.status, 200); assert.equal(buy.headers.get('x-robots-tag'), null);
    const bh = await buy.text(); assert.match(bh, /<meta name="robots" content="index, follow/); assert.doesNotMatch(bh, /content="noindex/);
    assert.match(await (await fetch(s2.url + '/book/buy', { headers: { Cookie: ADMIN_COOKIE() } })).text(), /content="index, follow/);
    const ce = await fetch(s2.url + '/book/collectors-edition'); assert.equal(ce.status, 200);
    const h = await ce.text();
    for (const n of ['book', 'diary', 'tea', 'letter', 'candle', 'bookmark', 'pen', 'handkerchief', 'certificate']) {
      const image = n === 'letter' ? 'envelope-closed' : n;
      assert.match(h, new RegExp(`data-ce-item="${n}"[^>]*><span[^>]*><img src="/assets/img/box/${image}\\.webp`), n);
    }
    assert.match(h, /class="ce-lid"/); assert.equal((await fetch(s2.url + '/assets/img/box/lid.webp')).status, 200);
    const c = await (await fetch(s2.url + '/api/shop/config')).json();
    assert.equal(c.on, false); assert.equal(c.showcase, true); assert.equal(c.key, null); assert.ok(c.products.every(p => !p.buyable));
    const home = await (await fetch(s2.url + '/')).text();
    assert.match(home, /href="\/book\/buy">Shop<\/a>/); assert.match(home, /class="nav-signin" href="\/login"/);
  } finally { await s2.stop(); }
});

test('partner programme: anyone can join, but only after confirming their email with a code; own orders earn no commission', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ap-shop-join-')), f = path.join(dir, 'shop.json');
  const c = shopCfg(); c.partners.open = true; fs.writeFileSync(f, JSON.stringify(c));
  const s2 = await startServer(env({ SHOP_CONFIG: f, DATA_DIR: dir })), prev = srv; srv = s2;
  const PW = 'tara has a long password';
  try {
    { const ph = (await call('GET', '/partners')).text; assert.match(ph, /data-join/); assert.match(ph, /data-join-code/); assert.match(ph, /data-apply/, 'both forms are built; the page shows the one that is open now'); }
    assert.equal((await call('GET', '/api/shop/config')).j.join, true); assert.equal((await call('GET', '/api/shop/config')).j.apply, false);
    assert.match((await call('GET', '/login')).text, /data-auth-join aria-labelledby="auth-join-title"[\s\S]*href="\/partners">Join as a partner/);
    // a long name in another script is kept with the code and used when the account is made
    const longName = '愛'.repeat(80);
    assert.equal((await call('POST', '/api/auth/join', { name: longName, email: 'cjk@example.com', handle: '読'.repeat(80), agree: true, turnstile: 'join:tok' })).status, 200);
    const cj = await call('POST', '/api/auth/password', { email: 'cjk@example.com', code: codeOf('cjk@example.com'), password: PW });
    assert.equal(cj.status, 200); assert.equal((await call('GET', '/api/partner/me', undefined, { cookie: cookieOf(cj) })).j.name, longName);
    mocks.reset();
    const j = b => call('POST', '/api/auth/join', { name: 'Tara Joshi', email: 'tara@example.com', handle: '@tarareads', agree: true, turnstile: 'join:tok', ...b });
    assert.equal((await j({ turnstile: 'login:tok' })).status, 403); assert.equal((await j({ agree: false })).status, 400); assert.equal((await j({ name: '' })).status, 400);
    assert.equal((await j()).status, 200);
    // nothing exists until the emailed code is entered
    assert.equal((await call('GET', '/api/admin/partners', undefined, { cookie: ADMIN_COOKIE() })).j.partners.filter(p => p.email === 'tara@example.com').length, 0);
    const mail = mocks.state.resend.sent.find(m => m.body.subject === 'Your code to join'); assert.deepEqual(mail.body.to, ['tara@example.com']);
    assert.equal((await call('POST', '/api/auth/password', { email: 'tara@example.com', code: codeOf('tara@example.com'), password: 'short' })).status, 400, 'a real password');
    const v = await call('POST', '/api/auth/password', { email: 'tara@example.com', code: codeOf('tara@example.com'), password: PW });
    assert.equal(v.status, 200); assert.equal(v.j.home, '/partner');
    const cookie = cookieOf(v);
    const me = (await call('GET', '/api/partner/me', undefined, { cookie })).j;
    assert.equal(me.name, 'Tara Joshi'); assert.equal(me.discountPct, 10); assert.equal(me.commissionPct, 10);
    assert.equal((await call('POST', '/api/partner/code', { code: 'tara10' }, { cookie })).status, 200);
    assert.equal((await call('GET', '/api/admin/orders', undefined, { cookie })).status, 401, 'a partner is never an admin');
    // joining again with the same address sends a code to set a new password, nothing more
    mocks.reset(); await j();
    assert.ok(mocks.state.resend.sent.find(m => m.body.subject === 'Your code to set your password'));
    // her own order: discount yes, commission no; someone else's order: commission yes
    const own = await buy({ email: 'tara@example.com', coupon: 'TARA10' }); assert.equal(own.view.price.discount, 6990);
    assert.equal((await call('GET', '/api/partner/me', undefined, { cookie })).j.stats.commission, 0);
    await buy({ email: 'Tara+shop@example.com', coupon: 'TARA10' }); // the same mailbox under a +tag
    assert.equal((await call('GET', '/api/partner/me', undefined, { cookie })).j.stats.commission, 0);
    await buy({ email: 'reader@example.com', coupon: 'TARA10' });
    assert.equal((await call('GET', '/api/partner/me', undefined, { cookie })).j.stats.commission, Math.floor((69900 - 6990) * 0.10));
    // switched off from the admin: nobody new can join, and an unused code can't make an account
    await j({ email: 'late@example.com' }); const lateCode = codeOf('late@example.com');
    assert.equal((await call('POST', '/api/admin/settings', { join: false }, { cookie: ADMIN_COOKIE() })).j.join, false);
    const applicationLogin = (await call('GET', '/login')).text;
    assert.match(applicationLogin, /data-auth-join aria-labelledby="auth-join-title"[\s\S]*href="\/partners">Apply to join/);
    await call('POST', '/api/admin/settings', { visible: false }, { cookie: ADMIN_COOKIE() });
    assert.match((await call('GET', '/login')).text, /data-auth-join hidden/, 'closed signup has no visible link');
    await call('POST', '/api/admin/settings', { visible: true }, { cookie: ADMIN_COOKIE() });
    assert.equal((await j({ email: 'new@example.com' })).status, 503);
    assert.equal((await call('POST', '/api/auth/password', { email: 'late@example.com', code: lateCode, password: PW })).status, 503);
    assert.equal((await call('GET', '/api/partner/me', undefined, { cookie })).status, 200, 'existing partners keep working');
    // the refused code was not used up: once joining is open again it still works, once
    assert.equal((await call('POST', '/api/admin/settings', { join: true }, { cookie: ADMIN_COOKIE() })).j.join, true);
    assert.equal((await call('POST', '/api/auth/password', { email: 'late@example.com', code: lateCode, password: PW })).status, 200);
    assert.equal((await call('POST', '/api/auth/password', { email: 'late@example.com', code: lateCode, password: PW })).status, 400);
    // requests arriving together cannot get past the three-an-hour limit for one address
    mocks.reset(); await Promise.all(Array.from({ length: 9 }, () => j({ email: 'burst@example.com' })));
    assert.equal(mocks.state.resend.sent.filter(m => m.body.to[0] === 'burst@example.com').length, 3);
  } finally { srv = prev; await s2.stop(); }
});
test('sign-ups and password resets have separate daily email budgets: joins can never use up resets', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ap-shop-budget-')), f = path.join(dir, 'shop.json');
  const c = shopCfg(); c.partners.open = true; fs.writeFileSync(f, JSON.stringify(c));
  const s2 = await startServer(env({ SHOP_CONFIG: f, DATA_DIR: dir, AUTH_CODE_MAIL_PER_DAY: '1' })), prev = srv; srv = s2;
  try {
    await call('POST', '/api/admin/partner', { name: 'Has Account', email: 'has-account@example.com', invite: false }, { cookie: ADMIN_COOKIE() });
    const join = email => call('POST', '/api/auth/join', { name: 'New Person', email, agree: true, turnstile: 'join:tok' });
    assert.equal((await join('first-joiner@example.com')).status, 200);
    assert.equal((await join('second-joiner@example.com')).status, 200);
    const to = e => mocks.state.resend.sent.filter(m => m.body.to[0] === e).length;
    assert.equal(to('first-joiner@example.com'), 1); assert.equal(to('second-joiner@example.com'), 0, 'the join budget (1 a day here) is used up');
    assert.equal((await call('POST', '/api/auth/code', { email: 'has-account@example.com', turnstile: 'reset:tok' })).status, 200);
    assert.equal(to('has-account@example.com'), 1, 'a partner can still reset a password');
  } finally { srv = prev; await s2.stop(); }
});

test('admin settings: switches, prices and terms apply at once, survive a restart, and checkout waits for every blocker', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ap-shop-set-')), f = path.join(dir, 'shop.json');
  fs.writeFileSync(f, fs.readFileSync(path.join(ROOT, 'content/shop.json')));
  let s2 = await startServer(env({ SHOP_CONFIG: f, DATA_DIR: dir })); const prev = srv; srv = s2;
  try {
    const set = b => call('POST', '/api/admin/settings', b, { cookie: ADMIN_COOKIE() });
    assert.equal((await call('GET', '/api/admin/settings')).status, 401); assert.equal((await call('POST', '/api/admin/settings', { visible: false })).status, 401);
    assert.equal((await call('GET', '/admin/settings', undefined, { cookie: ADMIN_COOKIE() })).status, 200);
    let v = (await set({ checkout: true })).j;
    assert.equal(v.checkout, true); assert.equal(v.selling, false, 'on, but waiting');
    assert.ok(v.blockers.some(b => /Collector's Box has no price/.test(b)) && v.blockers.some(b => /days to dispatch/.test(b)) && v.blockers.some(b => /contents are not confirmed/.test(b)));
    assert.equal((await call('GET', '/api/shop/config')).j.on, false);
    assert.equal((await fetch(s2.url + '/shop/terms')).status, 404, 'terms stay private until their numbers are set');
    assert.equal((await set({ products: { collector: { price: 0 } } })).status, 400); assert.equal((await set({ shipDays: 0 })).status, 400);
    // a rejected request changes nothing, now or after a restart
    assert.equal((await set({ visible: false, join: false, shipDays: 0 })).status, 400);
    v = (await call('GET', '/api/admin/settings', undefined, { cookie: ADMIN_COOKIE() })).j; assert.equal(v.visible, true); assert.equal(v.join, true);
    await s2.stop(); s2 = await startServer(env({ SHOP_CONFIG: f, DATA_DIR: dir })); srv = s2;
    v = (await call('GET', '/api/admin/settings', undefined, { cookie: ADMIN_COOKIE() })).j; assert.equal(v.visible, true); assert.equal(v.join, true);
    v = (await set({ products: { collector: { price: 2999, shipping: 100, contentsConfirmed: true } }, shipDays: 4, returnDays: 7 })).j;
    assert.deepEqual(v.blockers, []); assert.equal(v.selling, true);
    assert.deepEqual(v.products.map(p => p.id), ['collector']);
    const cfg = (await call('GET', '/api/shop/config')).j;
    assert.equal(cfg.on, true); assert.deepEqual(cfg.products.filter(p => p.buyable).map(p => p.id), ['collector']);
    assert.equal((await call('POST', '/api/shop/quote', { product: 'collector', qty: 1 })).j.total, 309900);
    const terms = await (await fetch(s2.url + '/shop/terms')).text();
    assert.match(terms, /within 4 working days/); assert.match(terms, /within 7 days of delivery/); assert.doesNotMatch(terms, /__|CONFIRM/);
    await s2.stop(); s2 = await startServer(env({ SHOP_CONFIG: f, DATA_DIR: dir })); srv = s2;
    assert.equal((await call('GET', '/api/shop/config')).j.products.find(p => p.id === 'collector').price, 299900, 'kept across restarts');
    // each switch on its own
    await set({ checkout: false });
    assert.equal((await call('GET', '/api/shop/config')).j.on, false); assert.equal((await fetch(s2.url + '/book/buy')).status, 200, 'still a showcase');
    await set({ visible: false });
    assert.equal((await fetch(s2.url + '/book/buy', { redirect: 'manual' })).status, 302);
    assert.deepEqual((await call('GET', '/api/shop/config')).j.products, []);
    assert.equal((await fetch(s2.url + '/book/buy', { headers: { Cookie: ADMIN_COOKIE() } })).status, 200, 'the author can still preview');
    // Shop pages off hides the shop even when checkout is switched on and ready, and nothing can be bought
    v = (await set({ checkout: true })).j; assert.equal(v.selling, false); assert.ok(v.blockers.some(b => /Shop pages are switched off/.test(b)));
    for (const u of ['/book/buy', '/book/collectors-edition']) assert.equal((await fetch(s2.url + u, { redirect: 'manual' })).status, 302, u);
    assert.deepEqual((await call('GET', '/api/shop/config')).j.products, []); assert.equal((await call('GET', '/api/shop/config')).j.on, false);
    v = (await set({ visible: true })).j; assert.equal(v.selling, true);
  } finally { srv = prev; await s2.stop(); }
});

test('partners: codes requested at the same moment cannot go past the partner’s limit; odd input never causes a server error', async () => {
  assert.equal((await call('POST', '/api/admin/partner', { name: 'Racer', email: 'racer@example.com', discount_pct: 10, commission_pct: 10, invite: false }, { cookie: ADMIN_COOKIE() })).status, 200);
  const cookie = sessionFor('racer@example.com');
  const rs = await Promise.all(['RACEONE', 'RACETWO', 'RACETHREE', 'RACEFOUR', 'RACEFIVE'].map(code => call('POST', '/api/partner/code', { code }, { cookie })));
  assert.equal(rs.filter(r => r.status === 200).length, 3, JSON.stringify(rs.map(r => r.status)));
  assert.ok(rs.filter(r => r.status !== 200).every(r => r.status === 400));
  assert.equal((await call('GET', '/api/partner/me', undefined, { cookie })).j.codes.length, 3);
  // values the database cannot hold are answered like any other bad input, not with a crash
  const nul = await call('GET', '/api/shop/order?o=AP-%00X&k=abc'); assert.equal(nul.status, 404);
  assert.equal((await call('POST', '/api/shop/confirm', { order: 'AP-\u0000X', access: 'a' })).status, 404);
  const odd = await call('POST', '/api/admin/partner/update', { id: 'abc', active: false }, { cookie: ADMIN_COOKIE() }); assert.equal(odd.status, 404);
  assert.equal((await call('POST', '/api/admin/payout', { partner_id: 'x', amount: 5 }, { cookie: ADMIN_COOKIE() })).status, 400);
  const co = await call('POST', '/api/shop/checkout', buyer({ name: 'Nul\u0000Name', email: 'nul@example.com' }));
  assert.ok(co.status === 200 || co.status === 400, 'a NUL character in a field is dropped or refused, never a 500: ' + co.status);
});

test('sign-in: one code used several times at the same moment sets one password and starts one session', async () => {
  const email = 'twin-link@example.com';
  assert.equal((await call('POST', '/api/admin/partner', { name: 'Twin Link', email, invite: false }, { cookie: ADMIN_COOKIE() })).status, 200);
  assert.equal((await call('POST', '/api/auth/code', { email, turnstile: 'reset:tok' })).status, 200);
  const code = codeOf(email);
  const verify = n => call('POST', '/api/auth/password', { email, code, password: 'twin password number ' + n });
  // Hold the partners table so every request is parked at the "may this address sign in?" lookup, all having already checked the code.
  const db = new pg.Client({ connectionString: TEST_DB, options: `-c search_path=${dbName(tmp)}` }); await db.connect();
  let rs, all;
  try {
    const pid = (await db.query('SELECT pg_backend_pid() AS pid')).rows[0].pid;
    await db.query('BEGIN'); await db.query('LOCK TABLE partners IN ACCESS EXCLUSIVE MODE');
    all = Promise.all([verify(1), verify(2), verify(3)]);
    await until(async () => await blockedBy(db, pid) >= 3, 'all three confirmations to reach the sign-in lookup'); // none is released before all are parked
    await db.query('COMMIT');
    rs = await all;
  } finally { await db.query('ROLLBACK').catch(() => {}); await all?.catch(() => {}); await db.end(); }
  assert.deepEqual(rs.map(r => r.status).sort(), [200, 400, 400], 'exactly one of them sets a password and gets a session');
});

test('admin: two status changes sent at the same moment cannot both apply', async () => {
  const o = await buy({ email: 'flip@example.com' });
  const as = b => call('POST', '/api/admin/order', { id: o.order, ...b }, { cookie: ADMIN_COOKIE() });
  assert.equal((await as({ status: 'packed' })).status, 200);
  // Hold the order row: both requests read the order as "packed" (a plain read is not blocked), then both wait at their write.
  const db = new pg.Client({ connectionString: TEST_DB, options: `-c search_path=${dbName(tmp)}` }); await db.connect();
  let rs, both;
  try {
    const pid = (await db.query('SELECT pg_backend_pid() AS pid')).rows[0].pid;
    await db.query('BEGIN'); await db.query('SELECT 1 FROM orders WHERE id = $1 FOR UPDATE', [o.order]);
    both = Promise.all([as({ status: 'shipped', tracking: 'TRK1' }), as({ status: 'paid' })]);
    await until(async () => await blockedBy(db, pid) >= 2, 'both requests to reach their write');
    await db.query('COMMIT');
    rs = await both;
  } finally { await db.query('ROLLBACK').catch(() => {}); await both?.catch(() => {}); await db.end(); }
  assert.equal(rs.filter(r => r.status === 200).length, 1, JSON.stringify(rs.map(r => r.status)));
  assert.ok(rs.filter(r => r.status !== 200).every(r => r.status === 409), 'the other is told the order changed');
  const d = (await call('GET', '/api/admin/order?id=' + o.order, undefined, { cookie: ADMIN_COOKIE() })).j;
  assert.equal(!!d.outbox.find(x => x.kind === 'shipped'), d.order.status === 'shipped', 'a shipping email is queued only for an order that did ship');
});

test('store: a letter is saved only while the order is paid, even while the order is being packed at that moment', async () => {
  const schema = dbName('letter-lock-' + Date.now() + Math.random());
  const store = await openStore({ url: TEST_DB, schema, retryDelays: [0] });
  const mon = new pg.Client({ connectionString: TEST_DB }); await mon.connect();
  let release, packing, saving;
  const go = new Promise(r => release = r);
  try {
    const mk = async id => { await store.insertOrder({ id, access: 'a', now: Date.now(), product: 'collector', qty: 1, unit: 1, subtotal: 1, discount: 0, shipping: 0, total: 1, commission: 0, name: 'N', email: 'n@example.com', phone: '1', addr1: 'a', city: 'c', state: 's', pincode: '1', country: 'India' });
      await store.q("UPDATE orders SET status = 'paid' WHERE id = $1", [id]); };
    await mk('AP-LOCKAA'); await mk('AP-LOCKBB');
    assert.equal(await store.saveLetter('AP-LOCKBB', 'personal', 'Dear reader', false), true, 'saved while paid');
    // the author's change to "packed" is under way: it holds the order until it commits
    let pid; const held = new Promise(r => { packing = store.tx(async t => { pid = (await t.q('SELECT pg_backend_pid() AS pid')).rows[0].pid; await t.q('SELECT 1 FROM orders WHERE id = $1 FOR UPDATE', ['AP-LOCKAA']); r(); await go; await t.q("UPDATE orders SET status = 'packed' WHERE id = $1", ['AP-LOCKAA']); }); });
    await held;
    let done = false; saving = store.saveLetter('AP-LOCKAA', 'personal', 'Too late', false).then(r => { done = true; return r; });
    await until(async () => await blockedBy(mon, pid) >= 1, 'the save to be waiting on the packing change');
    assert.equal(done, false, 'the save waits for the status change instead of slipping past it');
    release(); await packing;
    assert.equal(await saving, false, 'the order is packed by the time the save looks, so nothing is written');
    assert.equal(await store.letter('AP-LOCKAA'), undefined);
  } finally { release(); await Promise.allSettled([packing, saving]); await mon.end(); await store.close(); await dropSchema(schema); }
});

test('store: a connection that stops answering after it is established cannot hold up start-up either', { timeout: 40000 }, async () => {
  // A stand-in for the database that behaves normally for the first connection (schema preparation) and then, on every later
  // connection, forwards the login and goes silent as soon as the first query arrives.
  const real = new URL(TEST_DB); let conns = 0; const socks = new Set();
  const proxy = net.createServer(client => {
    const n = ++conns, up = net.connect(Number(real.port || 5432), real.hostname); let dead = false;
    socks.add(client); socks.add(up);
    client.on('data', d => { if (n > 1 && !dead && (d[0] === 0x51 || d[0] === 0x50)) dead = true; if (!dead) up.write(d); }); // 'Q' simple query, 'P' parse
    up.on('data', d => { if (!dead) client.write(d); });
    for (const x of [client, up]) x.on('error', () => {});
    client.on('close', () => up.destroy()); up.on('close', () => client.destroy());
  });
  await new Promise(r => proxy.listen(0, '127.0.0.1', r));
  const viaProxy = new URL(TEST_DB); viaProxy.hostname = '127.0.0.1'; viaProxy.port = String(proxy.address().port);
  const schema = dbName('silent-' + Date.now() + Math.random()), logs = [], t0 = Date.now();
  try {
    const store = await openStore({ url: viaProxy.toString(), schema, retryDelays: [0], queryMs: 600, log: (type, o) => logs.push({ type, ...o }) });
    assert.equal(store, null, 'gives up (the shop stays off)'); assert.ok(Date.now() - t0 < 15000, 'in seconds, not never');
    assert.ok(logs.some(l => l.type === 'store_unavailable' && l.reason === 'connect_failed'));
  } finally { for (const x of socks) x.destroy(); await new Promise(r => proxy.close(r)); await dropSchema(schema).catch(() => {}); }
});

test('store: a database that holds the schema lock cannot hold up start-up for ever', async () => {
  const schema = dbName('prep-lock-' + Date.now() + Math.random());
  const blocker = new pg.Client({ connectionString: TEST_DB }); await blocker.connect();
  await blocker.query('SELECT pg_advisory_lock(hashtext($1))', ['ap-schema|' + schema]);
  const logs = [], t0 = Date.now();
  try {
    const store = await openStore({ url: TEST_DB, schema, retryDelays: [0], prepareMs: 400, log: (type, o) => logs.push({ type, ...o }) });
    assert.equal(store, null, 'gives up (the shop stays off)'); assert.ok(Date.now() - t0 < 10000, 'in a few seconds, not never');
    assert.ok(logs.some(l => l.type === 'store_unavailable' && l.reason === 'connect_failed'));
  } finally { await blocker.end(); await dropSchema(schema).catch(() => {}); }
});

test('shop: if the first read of the saved settings fails, the shop starts off and the site still starts', async () => {
  const logs = []; let closed = false;
  const store = { settings: async () => { const e = new Error('connection terminated'); e.code = '57P01'; throw e; }, close: async () => { closed = true; }, setMode() {} };
  const shop = await createShop({ cfg: loadShopConfig(ROOT), store, site: { book: {} }, IS_PROD: true, CANONICAL: { origin: ORIGIN }, SECURITY: {}, log: (type, o) => logs.push({ type, ...o }), env: (k, d = '') => d, ADMIN_EMAILS: new Set([ADMIN]) });
  assert.equal(shop.state().store, false); assert.equal(shop.state().on, false); assert.equal(closed, true, 'the dead pool is closed');
  assert.ok(logs.some(l => l.type === 'store_unavailable' && l.reason === 'settings_read_failed'));
});

test('shop: a change saved by another server process reaches this one within the refresh interval', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ap-shop-refresh-'));
  const s2 = await startServer(env({ DATA_DIR: dir, SETTINGS_REFRESH_MS: 200 })), prev = srv; srv = s2;
  const db = new pg.Client({ connectionString: TEST_DB, options: `-c search_path=${dbName(dir)}` });
  try {
    assert.equal((await call('GET', '/api/shop/config')).j.join, false);
    await db.connect(); await db.query("INSERT INTO settings (key, value, updated_at) VALUES ('join', 'true', $1) ON CONFLICT (key) DO UPDATE SET value = 'true'", [Date.now()]);
    assert.equal((await call('GET', '/api/shop/config')).j.apply, true);
    await db.query("INSERT INTO settings (key, value, updated_at) VALUES ('applications', 'false', $1)", [Date.now()]);
    await until(async () => !(await call('GET', '/api/shop/config')).j.apply, 'application switch refresh');
    assert.equal((await call('GET', '/api/shop/config')).j.join, false, 'a stale join override cannot enable self-registration');
  } finally { await db.end(); srv = prev; await s2.stop(); }
});

test('shop: an email whose send may already have been accepted is not sent again by itself after 20 hours; "Send now" releases it', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ap-shop-hold-'));
  const s2 = await startServer(env({ DATA_DIR: dir, OUTBOX_RETRY_MS: 3600e3 })), prev = srv; srv = s2;
  const db = new pg.Client({ connectionString: TEST_DB, options: `-c search_path=${dbName(dir)}` });
  try {
    mocks.state.resend.failTimes = 1000;
    const o = await buy({ email: 'held@example.com' }); await sleep(700); // the first attempts fail and are pushed an hour out
    await db.connect();
    // as if the provider had accepted this one 21 hours ago and the record of it was lost
    await db.query("UPDATE outbox SET last_status = -1, next_at = $1 WHERE order_id = $2 AND kind = 'paid_buyer'", [Date.now() - 21 * 3600e3 + 15 * 60e3, o.order]);
    mocks.state.resend.failTimes = 0; await sleep(1200); // several passes (every 250 ms)
    assert.equal(mocks.state.resend.sent.filter(m => m.body.to[0] === 'held@example.com').length, 0, 'not sent again by itself');
    assert.equal(s2.logs.filter(l => l.type === 'outbox_needs_review' && l.order === o.order).length, 1, 'reported once');
    const r = await call('POST', '/api/admin/outbox/retry', { id: o.order, kind: 'paid_buyer' }, { cookie: ADMIN_COOKIE() });
    assert.equal(r.status, 200); assert.equal(mocks.state.resend.sent.filter(m => m.body.to[0] === 'held@example.com').length, 1, 'sent once the author asks');
  } finally { await db.end(); srv = prev; await s2.stop(); }
});

test('approval only, waiting list and atomic cap across invites, approvals and resumes', async () => {
  const dir = fs.mkdtempSync(path.join(tmp, 'intake-')), prev = srv;
  srv = await startServer(env({ SHOP_CONFIG: path.join(ROOT, 'content/shop.json'), DATA_DIR: dir }));
  const post = (path, data) => call('POST', '/api/admin/' + path, data, { cookie: ADMIN_COOKIE() });
  const config = async () => (await call('GET', '/api/shop/config')).j;
  const applications = async () => (await call('GET', '/api/admin/partners', undefined, { cookie: ADMIN_COOKIE() })).j;
  const add = i => post('partner', { name: 'Reader ' + i, email: 'reader' + i + '@example.com', invite: false });
  try {
    assert.equal((await config()).apply, true);
    await post('settings', { join: false });
    assert.equal((await config()).apply, false);
    assert.doesNotMatch((await call('GET', '/sitemap.xml')).text, /\/partners<\/loc>/);
    await post('settings', { join: true });
    assert.equal((await config()).join, false);
    assert.equal((await config()).apply, true);
    assert.equal((await call('POST', '/api/auth/join', { email: 'blocked@example.com', name: 'Reader', agree: true, turnstile: 'join:tok' })).status, 503);
    for (let i = 0; i < 9; i++) assert.equal((await add(i)).status, 200);
    const final = await Promise.all([add(9), add(10)]);
    assert.deepEqual(final.map(r => r.status).sort(), [200, 409]);
    const applicant = { name: 'Waiting', email: 'waiting@example.com', handles: '@waiting', turnstile: 'partner:tok' };
    assert.equal((await call('POST', '/api/partners/apply', applicant)).status, 200);
    const a = (await applications()).applications[0];
    const approval = { application: a.id, name: applicant.name, email: applicant.email, invite: false };
    assert.equal((await post('partner', approval)).status, 409);
    assert.equal((await applications()).applications[0].status, 'new');
    const id = final.find(r => r.status === 200).j.id;
    assert.equal((await post('partner/update', { id, active: false })).status, 200);
    assert.equal((await post('partner', { ...approval, email: 'other@example.com' })).status, 409);
    assert.equal((await post('partner', approval)).status, 200);
    assert.equal((await post('partner/update', { id, active: true })).status, 409);
    assert.equal((await applications()).partners.filter(p => p.active).length, 10);
    assert.equal((await applications()).applications[0].status, 'approved');
  } finally { await srv.stop(); srv = prev; }
});

test('partner events never pay. Verified retail rows reconcile once, reverse and respect the payout balance', async () => {
  const post = (path, data) => call('POST', '/api/admin/' + path, data, { cookie: ADMIN_COOKIE() });
  const email = 'verified@example.com', code = 'PR50READ';
  const pid = (await post('partner', { email, code, name: 'Retail Reader', commission_pct: 20, invite: false })).j.id;
  const cookie = sessionFor(email);
  const me = async () => (await call('GET', '/api/partner/me', undefined, { cookie })).j;
  const ref = cookieOf(await call('GET', '/r/' + code));
  for (const [name, label] of [['excerpt_open'], ['video_start'], ['retailer_click', 'Flipkart Paperback'], ['retailer_click', 'Unknown']]) {
    assert.equal((await call('POST', '/api/event', { name, props: { label } }, { cookie: ref })).status, 204);
  }
  assert.deepEqual((await me()).engagement, { chapter: 1, film: 1, flipkart: 1 });
  const kindle = { label: 'Kindle', market: 'US', format: 'kindle', href: 'https://www.amazon.com/dp/B0HYS8CPD5' };
  const click = props => call('POST', '/api/event', { name: 'retailer_click', props }, { cookie: ref });
  assert.equal((await click(kindle)).status, 204);
  assert.equal((await me()).engagement.amazon, 1);
  for (const mismatch of [{ market: 'GB' }, { href: 'https://www.amazon.com/dp/B0TEST001A' }, { label: 'Unknown' }]) {
    assert.equal((await click({ ...kindle, ...mismatch })).status, 204);
  }
  assert.equal((await me()).engagement.amazon, 1);
  assert.equal((await me()).retail.balance, 0);
  const row = 'flipkart,PR50READ,statement-001,2,110.50,verified';
  const record = rows => post('retail', { rows, confirmed: true });
  assert.equal((await call('POST', '/api/admin/retail', { rows: row, confirmed: true }, { cookie })).status, 401);
  assert.equal((await post('retail', { rows: row })).status, 400);
  assert.equal((await record(row + '\nnot,a,sale')).status, 400);
  assert.equal((await me()).retail.units, 0);
  await Promise.all([record(row), record(row)]);
  assert.equal((await me()).retail.balance, 2210);
  assert.equal((await me()).retail.units, 2);
  assert.ok(!JSON.stringify(await me()).includes('statement-001'));
  assert.equal((await record(row.replace('110.50', '110.52'))).status, 400);
  const pay = () => post('payout', { ledger: 'retail', partner_id: pid, amount: 22.1 });
  assert.deepEqual((await Promise.all([pay(), pay()])).map(r => r.status).sort(), [200, 409]);
  assert.equal((await me()).retail.balance, 0);
  assert.equal((await record(row.replace('verified', 'refunded'))).status, 200);
  await record(row);
  assert.equal((await me()).retail.balance, -2210);
  assert.equal((await me()).stats.balance, 0);
});
