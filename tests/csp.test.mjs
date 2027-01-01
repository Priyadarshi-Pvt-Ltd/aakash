// Production-like browser test: the real server runs with NODE_ENV=production, so it sends the full
// Content-Security-Policy (including upgrade-insecure-requests), HSTS and canonical-host redirects.
// The browser loads https://aakashpriyadarshi.com/ and every request to that origin is forwarded,
// unchanged, to the local server. CSP is NOT bypassed: any violation fails the test.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { once } from 'node:events';
import { chromium } from 'playwright';
import { startMocks, startServer, build, ROOT } from './helpers.mjs';
import { ga4IdOf } from '../src/analytics.mjs';

const ORIGIN = 'https://aakashpriyadarshi.com';
const GA_ID = ga4IdOf(JSON.parse(fs.readFileSync(path.join(ROOT, 'content/site.json'), 'utf8')).analytics);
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
  const violations = [], errors = [], headers = {}, analyticsRequests = [];
  await ctx.addInitScript(() => {
    window.__csp = [];
    document.addEventListener('securitypolicyviolation', e => window.__csp.push(`${e.violatedDirective} ${e.blockedURI}`));
  });
  // Third parties (Turnstile, Cloudflare beacon) are allowed by the CSP; abort them so the test is hermetic.
  await ctx.route(url => !url.href.startsWith(ORIGIN), r => {
    if (r.request().url().startsWith('https://www.googletagmanager.com/gtag/js?')) analyticsRequests.push(r.request().url());
    return r.abort();
  });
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
  return { page, ctx, resp, headers, errors, analyticsRequests, violations: async () => [...violations, ...await page.evaluate(() => window.__csp)] };
}

test('GA4 loads after opt-in only, scopes events to the book funnel, and respects withdrawal', { skip: !GA_ID }, async () => {
  const { page, ctx, analyticsRequests, violations } = await open('/book', { width: 390, height: 800 });
  try {
    assert.deepEqual(analyticsRequests, []);
    await page.getByRole('button', { name: 'Decline analytics' }).click();
    await page.evaluate(() => window.apGaEvent('video_start', { film: 'on-the-bench' }));
    assert.equal(await page.evaluate(() => window.dataLayer?.length || 0), 0);
    assert.ok(await page.locator('[data-ga-choice]').isHidden());
    await page.reload();
    assert.ok(await page.locator('[data-ga-choice]').isHidden());
    assert.deepEqual(analyticsRequests, []);

    await page.goto(ORIGIN + '/privacy#analytics-settings');
    await page.getByRole('button', { name: 'Allow analytics' }).click();
    assert.equal(await page.locator('[data-ga-status]').textContent(), 'Google Analytics is allowed.');
    assert.deepEqual(analyticsRequests, [], 'the settings page never loads the Google tag');

    await page.goto(ORIGIN + '/read?utm_source=kit&utm_medium=email&utm_campaign=chapter_one&token=private&extra=reader@example.com');
    assert.deepEqual(analyticsRequests, ['https://www.googletagmanager.com/gtag/js?id=' + GA_ID]);
    const events = await page.evaluate(() => {
      apGaEvent('signup_success', { email: 'reader@example.com', state: 'pending' });
      apGaEvent('retailer_click', { label: 'Amazon', href: 'https://example.com/?token=private' });
      apGaEvent('retailer_click', { label: 'Amazon Paperback' });
      apGaEvent('retailer_click', { label: 'Amazon Hardcover' });
      apGaEvent('retailer_click', { label: 'Ziffybees' });
      apGaEvent('excerpt_progress', { percent: 50 });
      apGaEvent('excerpt_progress', { percent: 'reader@example.com' });
      apGaEvent('reader_letter_sent', { email: 'reader@example.com' });
      apGaEvent('card_download', { kind: 'letter', shape: 'post', snippet: 'private words' });
      apGaEvent('share', { kind: 'private words', shape: 'reader@example.com' });
      apGaEvent('review_click');
      apGaEvent('copy_link');
      apGaEvent('retailer_click', { label: 'Ziffybees Hardcover' });
      apGaEvent('contact_success', { email: 'reader@example.com' });
      apGaEvent('video_start', { film: 'on-the-bench', caption: 'private words' });
      apGaEvent('video_start', { film: 'unknown-film' });
      apGaEvent('video_complete', { film: 'for-someone' });
      apGaEvent('video_copy_message', { film: 'papa-ko-kaun', message: 'private words' });
      apGaEvent('retailer_click', { label: 'Flipkart Hardcover' });
      return dataLayer.map(args => Array.from(args)).filter(args => args[0] === 'event');
    });
    const names = events.map(e => e[1]);
    assert.deepEqual(names, ['page_view', 'excerpt_open', 'generate_lead', 'retailer_click', 'retailer_click', 'retailer_click', 'retailer_click', 'excerpt_progress', 'reader_letter_sent', 'card_download', 'share', 'review_click', 'copy_link', 'retailer_click', 'video_start', 'video_complete', 'video_copy_message', 'retailer_click']);
    assert.deepEqual(events.slice(-4), [
      ['event', 'video_start', { film: 'on-the-bench' }],
      ['event', 'video_complete', { film: 'for-someone' }],
      ['event', 'video_copy_message', { film: 'papa-ko-kaun' }],
      ['event', 'retailer_click', { retailer: 'flipkart', placement: 'chapter_end', format: 'hardcover' }],
    ]);
    assert.equal(events[0][2].page_location, ORIGIN + '/read?utm_source=kit&utm_medium=email&utm_campaign=chapter_one');
    assert.deepEqual(events[2][2], { lead_type: 'newsletter' });
    assert.deepEqual(events[3][2], { retailer: 'amazon', placement: 'chapter_end' });
    assert.deepEqual(events[4][2], { retailer: 'amazon', placement: 'chapter_end', format: 'paperback' });
    assert.deepEqual(events[5][2], { retailer: 'amazon', placement: 'chapter_end', format: 'hardcover' });
    assert.deepEqual(events[6][2], { retailer: 'ziffybees', placement: 'chapter_end' });
    assert.deepEqual(events[7][2], { percent: 50 });
    assert.deepEqual(events[9][2], { card_type: 'letter', shape: 'post' });
    assert.deepEqual(events[10][2], {});
    assert.deepEqual(events[13][2], { retailer: 'ziffybees', placement: 'chapter_end', format: 'hardcover' });
    assert.doesNotMatch(JSON.stringify(events), /private words|reader@example\.com|token=private/);
    assert.deepEqual(await violations(), []);

    await page.goto(ORIGIN + '/preferences?token=private');
    assert.equal(await page.locator('[data-ga-id]').count(), 0);
    await page.goto(ORIGIN + '/privacy#analytics-settings');
    await page.getByRole('button', { name: 'Decline analytics' }).click();
    await page.goto(ORIGIN + '/read');
    assert.equal(analyticsRequests.length, 1);
    assert.equal(await page.evaluate(() => typeof window.gtag), 'undefined');
  } finally { await ctx.close(); }
});

test('CSP: repeated public and sign-in HTML responses each get a fresh script nonce', async () => {
  const seen = new Set();
  for (const path of ['/', '/', '/login', '/login']) {
    const response = await fetch(srv.url + path, { redirect: 'manual' });
    assert.equal(response.status, 200);
    await response.arrayBuffer();
    const policy = response.headers.get('content-security-policy');
    const nonce = policy?.match(/script-src [^;]*'nonce-([^']+)'/)?.[1];
    assert.ok(nonce, 'missing nonce on ' + path);
    assert.ok(!seen.has(nonce), 'reused nonce on ' + path);
    seen.add(nonce);
  }
});

test('CSP: production headers are sent and enforced (not bypassed)', async () => {
  const { ctx, headers, violations } = await open('/');
  assert.match(headers['content-security-policy'], /default-src 'self'/);
  assert.doesNotMatch(headers['content-security-policy'], /script-src [^;]*'unsafe-inline'/);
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
  assert.equal(await book.locator('.b3-back img').count(), 0);
  assert.equal(await page.evaluate(() => performance.getEntriesByType('resource').some(e => e.name.includes('/book-back.'))), false);
  await book.click({ force: true }); await page.waitForTimeout(300);
  assert.equal(await book.getAttribute('aria-pressed'), 'true');
  await book.locator('.b3-back img').evaluate(img => img.decode());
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

test('CSP permits lazy share artwork on the printed QR page without third-party requests', async () => {
  const { page, ctx, errors, analyticsRequests, violations } = await open('/book/a-happy-man-who-didnt-cry/thank-you');
  try {
    await page.click('#finished');
    await page.waitForSelector('#save:enabled', { timeout: 8000 });
    assert.deepEqual(analyticsRequests, []);
    assert.deepEqual(await violations(), []);
    assert.deepEqual(errors, []);
  } finally { await ctx.close(); }
});
