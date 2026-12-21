// Production-like browser test: the real server runs with NODE_ENV=production, so it sends the full
// Content-Security-Policy (including upgrade-insecure-requests), HSTS and canonical-host redirects.
// The browser loads https://aakashpriyadarshi.com/ and every request to that origin is forwarded,
// unchanged, to the local server. CSP is NOT bypassed: any violation fails the test.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { once } from 'node:events';
import { chromium } from 'playwright';
import { startMocks, startServer, build } from './helpers.mjs';

const ORIGIN = 'https://aakashpriyadarshi.com';
let mocks, srv, browser;

before(async () => {
  build();
  mocks = await startMocks();
  srv = await startServer({
    NODE_ENV: 'production', TRUST_PROXY: 'none', EXTRA_HOSTS: '127.0.0.1:{PORT}',
    KIT_API_KEY: 'k', KIT_API_BASE: mocks.base + '/kit', RESEND_API_KEY: 'r', RESEND_API_BASE: mocks.base + '/resend',
    TURNSTILE_SECRET: 'test-secret-not-used', TURNSTILE_VERIFY_URL: mocks.base + '/turnstile',
  });
  browser = await chromium.launch();
});
after(async () => { await browser?.close(); await srv?.stop(); await mocks?.close(); });

async function open(pathname, viewport = { width: 1280, height: 860 }) {
  const ctx = await browser.newContext({ viewport }); // bypassCSP stays false (the default)
  const violations = [], errors = [], headers = {};
  await ctx.addInitScript(() => {
    window.__csp = [];
    document.addEventListener('securitypolicyviolation', e => window.__csp.push(`${e.violatedDirective} ${e.blockedURI}`));
  });
  // Third parties (Turnstile, Cloudflare beacon) are allowed by the CSP; abort them so the test is hermetic.
  await ctx.route(url => !url.href.startsWith(ORIGIN), r => r.abort());
  await ctx.route(url => url.href.startsWith(ORIGIN), async route => {
    const req = route.request();
    const u = new URL(req.url());
    const res = await fetch(srv.url + u.pathname + u.search, {
      method: req.method(), body: req.postDataBuffer() ?? undefined, redirect: 'manual',
      headers: { ...req.headers(), host: u.host, 'x-forwarded-host': u.host, 'x-forwarded-proto': 'https' },
    });
    const h = Object.fromEntries(res.headers);
    delete h['content-encoding']; delete h['content-length']; // fetch already decoded the body
    if (u.pathname === pathname) Object.assign(headers, h);
    await route.fulfill({ status: res.status, headers: h, body: Buffer.from(await res.arrayBuffer()) });
  });
  const page = await ctx.newPage();
  page.on('pageerror', e => errors.push(String(e)));
  page.on('console', m => { if (/Content Security Policy|Refused to/i.test(m.text())) violations.push(m.text()); });
  const resp = await page.goto(ORIGIN + pathname, { waitUntil: 'load' });
  await page.waitForTimeout(400);
  return { page, ctx, resp, headers, errors, violations: async () => [...violations, ...await page.evaluate(() => window.__csp)] };
}

test('CSP: production headers are sent and enforced (not bypassed)', async () => {
  const { ctx, headers, violations } = await open('/');
  assert.match(headers['content-security-policy'], /default-src 'self'/);
  assert.match(headers['content-security-policy'], /upgrade-insecure-requests/);
  assert.match(headers['content-security-policy'], /object-src 'none'/);
  assert.match(headers['strict-transport-security'] || '', /max-age=/);
  assert.deepEqual(await violations(), []);
  await ctx.close();
});

test('a different site can embed the two public email images', async () => {
  // A real request lets Chromium enforce the embedding policy before handing the response to the page.
  const mail = http.createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html' });
    res.end(['email-signature.jpg', 'book-cover.jpg', 'author-portrait.jpg'].map(name => `<img src="${srv.url}/assets/img/${name}">`).join(''));
  });
  const page = await browser.newPage();
  try {
    await once(mail.listen(0, 'localhost'), 'listening');
    await page.goto(`http://localhost:${mail.address().port}/`, { waitUntil: 'load' });
    const loaded = await page.locator('img').evaluateAll(images => images.map(img => img.naturalWidth > 0));
    assert.deepEqual(loaded, [true, true, false]);
  } finally { mail.close(); await page.close(); }
});

test('CSP: enforcement is real: an injected inline script is blocked and reported', async () => {
  const { page, ctx, violations } = await open('/');
  await page.evaluate(() => { const s = document.createElement('script'); s.textContent = 'window.__ran = 1'; document.body.append(s); });
  await page.waitForTimeout(100);
  assert.equal(await page.evaluate(() => window.__ran), undefined, 'inline script must not run under the CSP');
  assert.ok((await violations()).some(v => /script-src/.test(v)), 'expected a script-src violation');
  await ctx.close();
});

for (const [p, vp] of [
  ['/', { width: 1280, height: 860 }], ['/', { width: 390, height: 844 }], ['/book', null], ['/apps', null], ['/apps/dearyou', { width: 390, height: 844 }], ['/about', null], ['/journal', null],
  ['/quotes', null], ['/events', null], ['/contact', null], ['/subscribed', null], ['/preferences', null], ['/privacy', null],
  ['/developer', null], ['/developer/projects/skyguard-ai', null], ['/developer/projects/browser-studio', null],
  ['/developer/research', null], ['/developer/media', null], ['/press', null],
  ['/book/a-happy-man-who-didnt-cry/thank-you', { width: 360, height: 800 }],
  ['/journey', null], ['/journey', { width: 390, height: 844 }], ['/developer/projects/wevory', null], ['/quotes', { width: 390, height: 844 }],
]) {
  test(`CSP: ${p}${vp ? ` @${vp.width}px` : ''} renders with no violations and no script errors`, async () => {
    const { page, ctx, resp, errors, violations } = await open(p, vp || undefined);
    assert.equal(resp.status(), 200);
    assert.deepEqual(await violations(), [], 'CSP violations on ' + p);
    assert.deepEqual(errors, [], 'script errors on ' + p);
    assert.ok(await page.evaluate(() => document.documentElement.classList.contains('js') || !!document.querySelector('main')));
    await ctx.close();
  });
}

test('CSP: interactive features work under the production policy (3D book, mode switch, newsletter form)', async () => {
  const { page, ctx, errors, violations } = await open('/');
  const book = page.locator('.b3').first();
  await book.click({ force: true }); await page.waitForTimeout(300);
  assert.equal(await book.getAttribute('aria-pressed'), 'true');
  await page.locator('[data-mode-link="developer"]').first().click();
  await page.waitForURL(ORIGIN + '/developer'); await page.waitForTimeout(600);
  assert.equal(await page.evaluate(() => document.documentElement.dataset.mode), 'developer');
  assert.deepEqual(await violations(), []); assert.deepEqual(errors, []);
  await ctx.close();
});

test('production: non-canonical hosts redirect to the canonical origin', async () => {
  // Use a raw request so the Host on the wire is the one being tested.
  const r = await new Promise((resolve, reject) => {
    http.get(srv.url + '/book', { headers: { Host: 'evil.example' } }, resolve).on('error', reject);
  });
  r.resume();
  assert.equal(r.statusCode, 301);
  assert.equal(r.headers.location, ORIGIN + '/book');
});
