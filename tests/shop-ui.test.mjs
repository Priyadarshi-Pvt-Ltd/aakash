// Browser tests for the shop: choosing an edition, paying (Razorpay's window replaced by a stand-in that answers like it),
// writing the collector's letter, and the partner and admin screens. Development server, in-memory database.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startServer, startMocks, build, ROOT } from './helpers.mjs';

const SECRET = 'ui-auth-secret-0123456789abcdefghijklmnopq', KEY_SECRET = 'rzp_ui_secret', ADMIN = 'author@aakashpriyadarshi.com';
const SHOTS = process.env.SHOP_SHOTS || '';
let srv, browser, mocks, tmp;
before(async () => {
  build({ BUILD_DATE: '2027-01-02' });
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ap-shopui-'));
  const c = JSON.parse(fs.readFileSync(path.join(ROOT, 'content/shop.json'), 'utf8'));
  c.enabled = true; c.shipDays = 3; c.returnDays = 7;
  const cb = c.products.find(p => p.id === 'collector'); cb.price = 2499; cb.shipping = 0; cb.contentsConfirmed = true;
  fs.writeFileSync(path.join(tmp, 'shop.json'), JSON.stringify(c));
  mocks = await startMocks();
  srv = await startServer({ ADMIN_EMAILS: ADMIN, AUTH_SECRET: SECRET, PARTNER_PAYOUT_KEY: crypto.randomBytes(32).toString('hex'), SHOP_CONFIG: path.join(tmp, 'shop.json'), RAZORPAY_KEY_ID: 'rzp_test_ui', RAZORPAY_KEY_SECRET: KEY_SECRET, RAZORPAY_WEBHOOK_SECRET: 'ui_hook', RAZORPAY_API_BASE: mocks.base + '/razorpay' });
  browser = await chromium.launch();
});
after(async () => { await browser?.close(); await srv?.stop(); await mocks?.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

const session = email => { const key = crypto.createHmac('sha256', SECRET).update('admin-session-v1').digest(); const body = Buffer.from(JSON.stringify({ e: email, x: Date.now() + 3600e3, k: 's' })).toString('base64url'); return body + '.' + crypto.createHmac('sha256', key).update(body).digest('base64url'); };
async function open(p, { width = 1280, height = 900, cookieFor, server = srv } = {}) {
  const ctx = await browser.newContext({ viewport: { width, height } });
  if (cookieFor) await ctx.addCookies([{ name: 'ap_admin', value: session(cookieFor), url: server.url }]);
  const page = await ctx.newPage(); const errors = [];
  page.on('pageerror', e => { if (!/Transition was aborted because of invalid state/.test(String(e))) errors.push(String(e)); }); // Chromium noise on cross-document view transitions
  await page.route(/challenges\.cloudflare\.com|cloudflareinsights\.com/, r => r.abort());
  // Stand-in for Razorpay Checkout: records the options; the test completes the payment like Razorpay would.
  await page.route('https://checkout.razorpay.com/v1/checkout.js', r => r.fulfill({ contentType: 'text/javascript', body: 'window.Razorpay=function(o){this.o=o;window.__rzp=o;};Razorpay.prototype.on=function(){};Razorpay.prototype.open=function(){window.__rzpOpen=true;};' }));
  await page.goto(server.url + p);
  return { ctx, page, errors };
}
let seq = 0;
const uniq = () => `${Date.now().toString(36)}${++seq}`;
async function api(method, p, body, cookieFor) {
  const r = await fetch(srv.url + p, { method, headers: { 'Content-Type': 'application/json', ...(cookieFor ? { Cookie: 'ap_admin=' + session(cookieFor) } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, j: await r.json().catch(() => null) };
}
// A paid order made through the real API, as a browser would; returns its private order link.
async function seedOrder(o = {}) {
  const c = await api('POST', '/api/shop/checkout', { product: 'collector', qty: 1, name: 'Seed Reader', email: `seed${uniq()}@example.com`, phone: '9876543210', addr1: '7 Seed Lane', city: 'Gaya', state: 'Bihar', pincode: '823001', country: 'India', consent: true, ...o }, ADMIN);
  assert.equal(c.status, 200, JSON.stringify(c.j));
  const pay = 'pay_' + uniq();
  mocks.state.razorpay.payments.set(pay, { order_id: c.j.rzp.order_id, amount: c.j.rzp.amount, status: 'captured' });
  const v = await api('POST', '/api/shop/confirm', { order: c.j.order, access: c.j.access, razorpay_order_id: c.j.rzp.order_id, razorpay_payment_id: pay, razorpay_signature: crypto.createHmac('sha256', KEY_SECRET).update(`${c.j.rzp.order_id}|${pay}`).digest('hex') });
  assert.equal(v.status, 200);
  return { id: c.j.order, access: c.j.access, url: `/book/order?o=${c.j.order}&k=${c.j.access}` };
}
const shot = (page, name, fullPage = true) => SHOTS ? page.screenshot({ path: path.join(SHOTS, name + '.png'), fullPage }) : null;

test('marketplace editor publishes a verified link and the mobile selector remembers a manual choice', async () => {
  const editor = await open('/admin/settings', { cookieFor: ADMIN });
  const shopper = await browser.newContext({ viewport: { width: 360, height: 780 }, isMobile: true, hasTouch: true });
  const url = 'https://www.amazon.co.uk/dp/B0TEST003A';
  try {
    const form = editor.page.locator('[data-market-admin]');
    await form.waitFor({ state: 'visible' });
    await form.getByLabel('Marketplace', { exact: true }).selectOption('GB');
    await form.getByLabel('Format', { exact: true }).selectOption('paperback');
    await form.getByLabel('Amazon ASIN').fill('B0TEST003A');
    assert.equal(await form.getByRole('link', { name: 'Preview Amazon product page' }).getAttribute('href'), url);
    await form.getByLabel('Verified local price', { exact: false }).fill('14.99');
    await form.getByLabel('I verified the title', { exact: false }).check();
    await form.getByRole('button', { name: 'Save marketplace listing' }).click();
    await form.getByText('Saved.', { exact: true }).waitFor();
    await editor.page.reload();
    await form.waitFor({ state: 'visible' });
    await form.getByLabel('Marketplace', { exact: true }).selectOption('GB');
    await form.getByLabel('Format', { exact: true }).selectOption('paperback');
    assert.ok(await form.getByLabel('I verified the title', { exact: false }).isChecked());
    assert.equal(await editor.page.getByRole('link', { name: 'Preview the public buying guide' }).getAttribute('href'), '/book/worldwide?region=GB');

    const page = await shopper.newPage();
    await page.route('**/api/book/market', r => r.fulfill({ json: { region: 'GB' } }));
    await page.goto(srv.url + '/book/worldwide');
    const recommendation = page.locator('[data-market-recommended]');
    await recommendation.getByRole('link', { name: 'Amazon United Kingdom · Paperback' }).waitFor();
    assert.equal(await recommendation.getByRole('link', { name: 'Amazon United Kingdom · Paperback' }).getAttribute('href'), url);
    assert.equal(await page.getByLabel('Shopping region').inputValue(), 'GB');
    await page.getByLabel('Shopping region').selectOption('IN');
    await recommendation.getByRole('link', { name: 'Amazon India · Paperback' }).waitFor();
    await page.reload();
    assert.equal(await page.getByLabel('Shopping region').inputValue(), 'IN');
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    await page.getByLabel('Shopping region').selectOption('');
    assert.equal(await recommendation.isHidden(), true);
    await page.reload();
    assert.equal(await page.getByLabel('Shopping region').inputValue(), '');
    await page.goto(srv.url + '/book/worldwide?region=GB');
    await recommendation.getByRole('link', { name: 'Amazon United Kingdom · Paperback' }).waitFor();
    assert.equal(await page.evaluate(() => localStorage.getItem('ap-book-market')), 'all');
    assert.deepEqual(editor.errors, []);
  } finally {
    await shopper.close();
    await editor.ctx.close();
  }
});

const fill = async (page, o = {}) => {
  const v = { name: 'Ria Sen', email: 'ria@example.com', phone: '9876543210', addr1: '12 Lake Road', city: 'Patna', state: 'Bihar', pincode: '800001', ...o };
  for (const [k, val] of Object.entries(v)) await page.fill(`[data-co-form] [name=${k}]`, val);
};
async function pay(page) {
  await page.waitForFunction(() => window.__rzpOpen === true);
  const o = await page.evaluate(() => ({ order_id: window.__rzp.order_id, amount: window.__rzp.amount }));
  const payment = 'pay_' + crypto.randomBytes(4).toString('hex');
  mocks.state.razorpay.payments.set(payment, { order_id: o.order_id, amount: o.amount, status: 'captured' });
  const signature = crypto.createHmac('sha256', KEY_SECRET).update(`${o.order_id}|${payment}`).digest('hex');
  await page.evaluate(r => window.__rzp.handler(r), { razorpay_order_id: o.order_id, razorpay_payment_id: payment, razorpay_signature: signature });
  await page.waitForURL(/\/book\/order\?o=AP-/);
  return o;
}

test('buy page: four editions, retail ones link out, choosing one opens checkout with a live total', async () => {
  for (const width of [1280, 375]) {
    const { ctx, page, errors } = await open('/book/buy', { width, height: 860 });
    await page.locator('.shop-card[data-format=collector] .btn-primary').waitFor();
    assert.deepEqual(await page.$$eval('.shop-card', c => c.map(x => x.dataset.format)), ['paperback', 'kindle', 'hardcover', 'collector']);
    const paperback = page.locator('.shop-card[data-format=paperback]');
    assert.equal(await paperback.locator('a[data-retailer]').count(), 3, 'the paperback card shows all live listings');
    assert.equal(await paperback.locator('a[data-retailer="Flipkart Paperback"]').getAttribute('href'), 'https://www.flipkart.com/happy-man-didn-t-cry/p/itm1e7ed10296da6?pid=9788166213984');
    assert.equal(await paperback.locator('a[data-retailer="Amazon Paperback"]').getAttribute('href'), 'https://amzn.in/d/07DaddF5');
    assert.equal(await paperback.locator('a[data-retailer="Ziffybees Paperback"]').getAttribute('href'), 'https://ziffybees.com/products/a-happy-man-who-didnt-cry-8627911618?variant=Paperback');
    assert.equal(await paperback.locator('[data-price]').textContent(), '₹499 India launch price', 'Indian print prices identify their market');
    assert.equal(await page.locator('.shop-card[data-format=kindle] a[href="/book/worldwide"]').textContent(), 'Check availability by region', 'the Kindle card links to the managed, country-specific catalogue');
    const hardcover = page.locator('.shop-card[data-format=hardcover]');
    assert.equal(await hardcover.locator('a[data-retailer]').count(), 3, 'the hardcover card shows all live listings');
    assert.equal(await hardcover.locator('a[data-retailer="Flipkart Hardcover"]').getAttribute('href'), 'https://www.flipkart.com/happy-man-didn-t-cry/p/itm1e7ed10296da6?pid=9788166214264');
    assert.equal(await hardcover.locator('a[data-retailer="Amazon Hardcover"]').getAttribute('href'), 'https://amzn.in/d/02dZoap4');
    assert.equal(await hardcover.locator('a[data-retailer="Ziffybees Hardcover"]').getAttribute('href'), 'https://ziffybees.com/products/a-happy-man-who-didnt-cry-8627911618?variant=Hardback');
    assert.equal(await hardcover.locator('[data-price]').textContent(), '₹799 India launch price', 'Indian print prices identify their market');
    assert.equal(await page.locator('.shop-card button.btn-primary').count(), 1, 'only the Collector’s Box can be bought here');
    assert.match(await page.locator('.shop-card[data-format=collector]').innerText(), /100 of 100 left[\s\S]*|Candle/);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, 'no sideways scroll');
    await shot(page, 'buy-' + width);
    await page.click('.shop-card[data-format=collector] .btn-primary');
    await page.locator('[data-checkout]').waitFor({ state: 'visible' });
    await page.waitForFunction(() => /₹2,499/.test(document.querySelector('[data-lines]').textContent));
    assert.equal(await page.locator('[data-qty-row]').isVisible(), false, 'the box is limited to one per order');
    assert.match(await page.locator('[data-pay]').innerText(), /Pay ₹2,499 securely/);
    await page.fill('#co-code', 'NOPE'); await page.click('[data-coupon] button');
    await page.waitForFunction(() => /isn’t valid/.test(document.querySelector('[data-coupon-msg]').textContent));
    if (width === 1280) await shot(page, 'checkout');
    assert.deepEqual(errors, []); await ctx.close();
  }
});

test('market selector keeps full India format availability after repeated selections', async t => {
  const server = await startServer({ DATA_DIR: '', AP_TEST_NOW: '2027-01-02T12:00:00.000Z' });
  t.after(() => server.stop());
  const { ctx, page } = await open('/book', { server });
  try {
    const buy = page.locator('.marketplaces[data-marketplaces="buy"]');
    const select = buy.locator('[data-market-select]');
    const status = buy.locator('[data-market-status]');
    await page.evaluate(() => {
      window.marketEvents = [];
      window.apGaEvent = (name, props) => window.marketEvents.push({ name, ...props });
    });
    await select.selectOption('IN');
    await select.selectOption('US');
    await select.selectOption('IN');
    assert.equal(await status.textContent(), '', 'Indian print links and the Kindle link are all present on a repeated selection');
    assert.equal(await buy.locator('[data-market-recommended] [data-market-group]').count(), 0, 'the recommendation clone cannot shadow the source availability group');
    const events = await page.evaluate(() => window.marketEvents.filter(event => event.market === 'IN').map(event => event.name));
    assert.deepEqual(events, ['marketplace_selected', 'marketplace_selected'], 'India selections do not report a format as unavailable');
  } finally { await ctx.close(); }
});

test('checkout → payment → order page → letter: personal letter saved, generic when unticked', async () => {
  const { ctx, page, errors } = await open('/book/buy');
  await page.click('.shop-card[data-format=collector] .btn-primary');
  assert.equal(await page.locator('[data-letter-note]').isVisible(), true);
  await page.click('[data-pay]');
  assert.equal(await page.locator('[data-co-form] [name=name]:invalid').count(), 1, 'the browser asks for missing details first');
  await fill(page);
  await page.click('[data-pay]');
  assert.match(await page.locator('[data-co-form] .form-status').innerText(), /agree to the shop terms/);
  await page.check('[name=consent]'); await page.click('[data-pay]');
  const o = await pay(page);
  assert.equal(o.amount, 249900);
  await page.locator('[data-letter]').waitFor({ state: 'visible' });
  assert.match(await page.locator('[data-o-title]').innerText(), /Thank you, Ria\./);
  assert.match(await page.locator('[data-o-sub]').innerText(), /Box \d+ of 100/);
  assert.equal(await page.locator('[data-letter-jump] a').getAttribute('href'), '#collector-letter');
  assert.match(await page.locator('[data-letter]').innerText(), /personal reply to seal in your box/);
  assert.equal(await page.locator('[data-letter-body]').isVisible(), false, 'the letter starts unticked');
  assert.equal(await page.locator('[data-legacy-generic]').isVisible(), false);
  await page.click('[data-letter-form] button[type=submit]');
  await page.waitForFunction(() => /letter from Aakash/.test(document.querySelector('[data-letter-form] .form-status').textContent));
  await page.check('[name=personal]');
  await page.fill('#letter-text', 'Maa, I never said thank you for the tiffins. Thank you.');
  assert.equal(await page.locator('[data-count]').innerText(), '55');
  await page.check('[name=sendCopy]');
  await shot(page, 'letter');
  await page.click('[data-letter-form] button[type=submit]');
  await page.waitForFunction(() => /Your letter is saved/.test(document.querySelector('[data-letter-form] .form-status').textContent));
  await page.reload(); await page.locator('[data-letter]').waitFor({ state: 'visible' });
  assert.equal(await page.inputValue('#letter-text'), 'Maa, I never said thank you for the tiffins. Thank you.');
  assert.equal(await page.isChecked('[name=personal]'), true);
  assert.match(await page.locator('[data-help]').innerText(), /Tele-MANAS 14416/);
  assert.deepEqual(errors, []); await ctx.close();
});

test('letter page keeps a legacy letter until the buyer explicitly replaces it', async () => {
  const order = await seedOrder();
  const text = 'My original letter for the box.';
  const saved = await api('POST', '/api/shop/letter', { order: order.id, access: order.access, mode: 'personal', body: text });
  assert.equal(saved.status, 200);

  const { ctx, page } = await open(order.url);
  await page.locator('[data-legacy-letter]').waitFor({ state: 'visible' });
  await page.getByRole('button', { name: 'Save my choice' }).click();
  await page.getByRole('status').filter({ hasText: 'Your original letter is still saved' }).waitFor();
  const readLetter = async () => (await api('GET', '/api/shop/order?' + order.url.split('?')[1])).j.letter;
  const original = await readLetter();
  assert.equal(original.mode, 'personal');
  assert.equal(original.body, text);

  await page.getByRole('button', { name: 'Replace with Aakash’s letter to readers' }).click();
  await page.getByRole('status').filter({ hasText: 'your box will carry a letter from Aakash' }).waitFor();
  const generic = await readLetter();
  assert.equal(generic.mode, 'generic');
  assert.equal(generic.body, '');
  await ctx.close();
});

test('admin: orders list, order detail with address and letter, printing the personal reply, marking packed; partners screen adds a partner', async () => {
  const o = await seedOrder({ addr1: '21 Admin Street' });
  assert.equal((await api('POST', '/api/shop/letter', { order: o.id, access: o.access, mode: 'reply', body: 'Dear Aakash, <thank you>.' })).status, 200);
  const { ctx, page, errors } = await open('/admin/orders', { cookieFor: ADMIN });
  const row = page.locator(`[data-orders] tr[data-id="${o.id}"]`);
  await row.waitFor();
  assert.match(await page.locator('[data-summary]').innerText(), /\d+ \/ 100/);
  await row.click();
  await page.locator('[data-order-dialog][open]').waitFor();
  assert.match(await page.locator('[data-order-detail]').innerText(), /21 Admin Street[\s\S]*Dear Aakash, <thank you>\.[\s\S]*Emails[\s\S]*paid buyer/);
  await page.evaluate(() => { window.__printed = null; window.open = function () { var html = ''; return { opener: 1, document: { write: function (h) { html += h; }, close: function () {} }, focus: function () {}, print: function () { window.__printed = html; } }; }; });
  await page.fill('[name=reply]', 'Dear reader, <keep writing>.');
  await page.click('[data-print-reply] button');
  const printed = await page.evaluate(() => window.__printed);
  assert.match(printed, /Dear reader, &lt;keep writing&gt;\.[\s\S]*Aakash Priyadarshi/);
  assert.doesNotMatch(printed, /Dear Aakash|thank you/, 'only the reply is printed');
  // "Send now" (no email service in development, so it stays unsent) must not wipe unsaved edits
  await page.fill('[data-status-form] [name=note]', 'Wrap in tissue');
  await page.locator('[data-retry-mail]').first().click();
  await page.waitForFunction(() => !document.querySelector('[data-retry-mail][disabled]'));
  assert.equal(await page.inputValue('[data-status-form] [name=note]'), 'Wrap in tissue');
  await shot(page, 'admin-order');
  await page.selectOption('[data-status-form] [name=status]', 'packed');
  await page.click('[data-status-form] button[type=submit]');
  await page.waitForFunction(() => /included your personal reply/.test(document.querySelector('[data-status-form] .form-status').textContent));
  await page.check('[name=replyIncluded]');
  await page.click('[data-status-form] button[type=submit]');
  await page.waitForFunction(() => /packed \(now\)/.test(document.querySelector('[data-status-form] select').textContent), null, { timeout: 5000 });
  await page.click('[data-close]');
  await page.goto(srv.url + '/admin/partners');
  const code = 'ADM' + uniq().toUpperCase().slice(-8);
  await page.fill('[data-partner-form] [name=name]', 'Admin Added'); await page.fill('[data-partner-form] [name=email]', `added${uniq()}@example.com`); await page.fill('[data-partner-form] [name=code]', code.toLowerCase());
  await page.uncheck('[data-partner-form] [name=invite]');
  await page.click('[data-partner-form] button[type=submit]');
  await page.waitForFunction(() => /Admin Added/.test(document.querySelector('[data-partners]').textContent));
  assert.ok((await page.locator('[data-coupons]').innerText()).includes(code));
  await shot(page, 'admin-partners');
  assert.match(await page.locator('[data-capacity]').innerText(), /of 10/);
  await page.getByText('Reconcile retailer sales', { exact: true }).click();
  await page.getByLabel('Verified report rows').fill(`flipkart,${code},publisher-50,1,50.00,verified`);
  await page.locator('[data-retail-import] input[name=confirmed]').check();
  await page.locator('[data-retail-import] button').click();
  await page.locator('[data-retail-import] .form-status').filter({ hasText: '1 verified' }).waitFor();
  await page.locator('[data-retail-summary]').filter({ hasText: '₹5 retail balance' }).waitFor();
  assert.deepEqual(errors, []); await ctx.close();
});

test('partner dashboard: stats, referral codes and saving payout details; the admin can look them up', async () => {
  const email = `meera${uniq()}@example.com`, code = 'MEERA' + uniq().toUpperCase().slice(-6);
  assert.equal((await api('POST', '/api/admin/partner', { name: 'Meera Reads', email, code, invite: false }, ADMIN)).status, 200);
  const { ctx, page, errors } = await open('/partner', { cookieFor: email, width: 390, height: 860 });
  await page.locator('.adm-code').first().waitFor();
  assert.match(await page.locator('[data-p-hello]').innerText(), /Hello, Meera\./);
  assert.equal(await page.locator('[data-partner] a[download][href$=".mp4"]').count(), 6);
  for (const lang of ['en', 'hi']) {
    const caption = await page.locator(`.adm-code [lang="${lang}"][data-copy-text]`).first().getAttribute('data-copy-text');
    assert.ok(caption.includes('/r/' + code));
    assert.match(caption, lang === 'hi' ? /कमीशन/ : /commission/);
  }
  assert.ok((await page.locator('.adm-code').first().innerText()).includes('/r/' + code));
  await page.fill('#p-code', 'B' + code.toLowerCase()); await page.click('[data-p-newcode] button');
  await page.waitForFunction(() => document.querySelectorAll('.adm-code').length === 2);
  await page.getByText('Payout details', { exact: true }).click();
  await page.getByLabel('Payment method').selectOption('bank');
  await page.getByLabel('Account holder').fill('Meera Reads');
  await page.getByLabel('Account number').fill('001234567891');
  await page.getByLabel('IFSC').fill('TEST0123456');
  await page.getByRole('button', { name: 'Save payout details' }).click();
  await page.getByText('Bank account ending in 7891').waitFor();
  await page.getByLabel('Payment method').selectOption('upi_id');
  assert.equal(await page.getByLabel('Account number').isVisible(), false);
  await page.getByLabel('UPI ID', { exact: true }).fill('meera.private@bank');
  await page.getByRole('button', { name: 'Save payout details' }).click();
  await page.getByText('UPI ID ••••@bank').waitFor();
  assert.ok(!(await page.locator('[data-p-destination]').innerText()).includes('meera.private'));
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, 'fits a phone');
  await shot(page, 'partner');
  assert.equal(await page.locator('[data-retail-stats]').count(), 1);
  assert.ok(await page.locator('[data-partner] a[href="/films"]').isVisible());
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
  assert.deepEqual(errors, []); await ctx.close();

  const admin = await open('/admin/partners', { cookieFor: ADMIN });
  await admin.page.getByText('Record a payout', { exact: true }).click();
  await admin.page.getByRole('option', { name: /Meera Reads/ }).waitFor({ state: 'attached' });
  await admin.page.getByLabel('Partner', { exact: true }).selectOption({ label: await admin.page.getByRole('option', { name: /Meera Reads/ }).textContent() });
  assert.equal(await admin.page.getByText('UPI ID: meera.private@bank').count(), 0);
  await admin.page.getByRole('button', { name: 'View payment details' }).click();
  await admin.page.getByText('UPI ID: meera.private@bank').waitFor();
  await admin.page.getByRole('button', { name: 'Close', exact: true }).click();
  await admin.page.getByText('UPI ID: meera.private@bank').waitFor({ state: 'detached' });
  assert.deepEqual(admin.errors, []); await admin.ctx.close();
});

test('letter page: a discarded long draft does not block the generic letter; typing during a slow save is kept', async () => {
  const o = await seedOrder();
  const { ctx, page, errors } = await open(o.url);
  await page.locator('[data-letter]').waitFor({ state: 'visible' });
  await page.check('[name=personal]');
  await page.fill('#letter-text', 'x'.repeat(1600));
  await page.uncheck('[name=personal]');
  await page.click('[data-letter-form] button[type=submit]');
  await page.waitForFunction(() => /letter from Aakash/.test(document.querySelector('[data-letter-form] .form-status').textContent));
  // a slow save: keep typing while it is in flight
  // hold the save explicitly: release it only after the extra typing is done
  let release, seen; const gate = new Promise(r => { release = r; }), intercepted = new Promise(r => { seen = r; });
  await page.route('**/api/shop/letter', async r => { seen(); await gate; await r.continue(); });
  await page.check('[name=personal]');
  await page.fill('#letter-text', 'First thought.');
  await page.click('[data-letter-form] button[type=submit]');
  await intercepted;
  await page.locator('#letter-text').pressSequentially(' And another.');
  release();
  await page.waitForFunction(() => /Your letter is saved/.test(document.querySelector('[data-letter-form] .form-status').textContent));
  assert.equal(await page.inputValue('#letter-text'), 'First thought. And another.', 'newer typing survives the save');
  assert.deepEqual(errors, []); await ctx.close();
});

test('order page: recovers when a status request fails', async () => {
  const o = await seedOrder();
  const ctx = await browser.newContext(); const page = await ctx.newPage(); let failed = 0;
  await page.route(/challenges\.cloudflare\.com|cloudflareinsights\.com/, r => r.abort());
  await page.route('**/api/shop/order?*', r => failed++ < 1 ? r.abort() : r.continue());
  await page.goto(srv.url + o.url);
  await page.waitForFunction(() => /Thank you/.test(document.querySelector('[data-o-title]').textContent), null, { timeout: 8000 });
  assert.equal(failed, 2);
  await ctx.close();
});

test('motion: the box opens when it comes into view, counts land on the true number, a paid order celebrates once', async () => {
  const { ctx, page, errors } = await open('/book/buy');
  await page.locator('.shop-cell-hero').scrollIntoViewIfNeeded();
  await page.waitForFunction(() => document.querySelector('[data-box]').classList.contains('open'));
  assert.ok(await page.locator('.stg-unbox .ub-closed img').count(), 'the author’s closed-box photo opens into the open-box photo');
  // the inside-the-box photos reveal as they scroll in
  await page.locator('.un-banner').scrollIntoViewIfNeeded();
  await page.waitForFunction(() => getComputedStyle(document.querySelector('.un-banner')).clipPath !== 'inset(100% 0px 0px round 16px)');
  await page.locator('[data-format=hardcover]').scrollIntoViewIfNeeded();
  await page.waitForFunction(() => document.querySelector('.shop-card[data-format=hardcover]').classList.contains('seen'));
  const cfg = await (await page.request.get(srv.url + '/api/shop/config')).json();
  const cb = cfg.products.find(p => p.id === 'collector');
  // wait for the exact final text: the count-up must end on the real number
  await page.waitForFunction(want => (document.querySelector('.shop-left') || {}).textContent.trim() === want, `${cb.left} of ${cb.limit} left`);
  assert.equal(await page.locator('[data-boxno]').textContent(), String(cb.limit - cb.left + 1));
  assert.deepEqual(errors, []); await ctx.close();
  const o = await seedOrder();
  const a = await open(o.url);
  await a.page.waitForFunction(() => document.querySelector('[data-o-yay-btn]').classList.contains('go'));
  await a.page.reload(); await a.page.locator('[data-letter]').waitFor({ state: 'visible' });
  assert.equal(await a.page.locator('[data-o-yay]').isHidden(), true, 'only the first visit celebrates');
  await a.ctx.close();
});

test('motion: with reduced motion the box is shown open and numbers appear at once', async () => {
  const ctx = await browser.newContext({ reducedMotion: 'reduce' }); const page = await ctx.newPage();
  await page.route(/challenges\.cloudflare\.com|cloudflareinsights\.com/, r => r.abort());
  await page.goto(srv.url + '/book/buy');
  await page.locator('.shop-cell-hero').scrollIntoViewIfNeeded();
  await page.waitForFunction(() => document.querySelector('[data-box]').classList.contains('open'));
  const state = await page.evaluate(() => ({ closed: getComputedStyle(document.querySelector('.ub-closed')).display, open: getComputedStyle(document.querySelector('.ub-open')).clipPath }));
  assert.equal(state.closed, 'none'); assert.doesNotMatch(state.open, /inset\(100%/, 'the open box is shown straight away');
  await page.waitForFunction(() => /\d+ of \d+ left/.test((document.querySelector('.shop-left') || {}).textContent || ''));
  await ctx.close();
});

test('Collector’s Edition page: the packed tray and final flat lay follow the reference, with room for captions', async () => {
  for (const viewport of [{ width: 1280, height: 800 }, { width: 390, height: 844 }, { width: 360, height: 640 }]) {
    const ctx = await browser.newContext({ viewport }); const page = await ctx.newPage(); const errors = [];
    page.on('pageerror', e => { if (!/Transition was aborted/.test(String(e))) errors.push(String(e)); });
    await page.goto(srv.url + '/book/collectors-edition');
    await page.waitForFunction(() => document.querySelector('[data-ce]').classList.contains('ce-live'));
    const at = async f => { await page.evaluate(v => { const c = document.querySelector('.ce'); scrollTo(0, c.getBoundingClientRect().top + scrollY + (c.offsetHeight - innerHeight) * v); }, f); await page.waitForFunction(v => Math.abs(Number(getComputedStyle(document.querySelector('.ce')).getPropertyValue('--p')) - v) < 0.002, f); };
    await at(0);
    assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('.ce-lid')).opacity), '1', 'closed at the top');
    assert.ok(await page.evaluate(() => [...document.querySelectorAll('.ce-item')].every(i => Number(i.style.opacity) === 0)), 'nothing out yet');
    await at(0.33);
    const trayItems = () => page.evaluate(() => {
      const tray = document.querySelector('.ce-tray').getBoundingClientRect();
      return [...document.querySelectorAll('.ce-item')].map(i => {
        const r = i.querySelector('img').getBoundingClientRect();
        return { name: i.dataset.ceItem, x: (r.left + r.width / 2 - tray.left) / tray.width, y: (r.top + r.height / 2 - tray.top) / tray.height,
          opacity: Number(i.style.opacity) };
      });
    });
    const packed = await trayItems();
    for (const item of packed) {
      assert.ok(item.x > 0.15 && item.x < 0.9 && item.y > 0.15 && item.y < 0.81, 'the item sits in the tray');
      assert.equal(item.opacity, 1, 'visible before lifting');
    }
    const slots = Object.fromEntries(packed.map(i => [i.name, i]));
    assert.equal(new Set(packed.map(i => `${i.x.toFixed(2)},${i.y.toFixed(2)}`)).size, 9, 'each item starts in a different slot');
    assert.ok(slots.book.x < slots.diary.x && slots.diary.x < slots.pen.x && slots.pen.x < slots.tea.x && slots.tea.x < slots.candle.x);
    assert.ok(slots.handkerchief.y > slots.diary.y && slots.bookmark.y > slots.pen.y);
    assert.ok(slots.letter.x > slots.bookmark.x && Math.abs(slots.letter.x - slots.certificate.x) < 0.04);
    assert.ok(slots.letter.y < slots.certificate.y, 'the sealed envelope sits directly above the certificate');
    await shot(page, 'collectors-packed-' + viewport.width, false);
    await at(0.391);
    const lifting = (await trayItems()).filter((item, i) => Math.hypot(item.x - packed[i].x, item.y - packed[i].y) > 0.005).map(item => item.name);
    assert.deepEqual(lifting, ['book'], 'the book starts moving while the other pieces remain packed');
    await at(1);
    const end = await page.evaluate(() => ({ lid: getComputedStyle(document.querySelector('.ce-lid')).opacity, done: document.querySelector('.ce').classList.contains('ce-done'),
      items: [...document.querySelectorAll('.ce-item')].map(i => {
        const r = i.querySelector('img').getBoundingClientRect(), cap = i.querySelector('.ce-cap'), c = cap.getBoundingClientRect();
        return { n: i.dataset.ceItem, o: Number(i.style.opacity), x: (r.left + r.right) / 2, y: (r.top + r.bottom) / 2,
          in: r.left >= -2 && r.right <= innerWidth + 2 && r.top >= 0 && r.bottom <= innerHeight + 2,
          capIn: c.left >= -2 && c.right <= innerWidth + 2 && c.top >= 0 && c.bottom <= innerHeight + 2,
          capLevel: Math.abs(c.height - cap.offsetHeight) < 2, caption: c.toJSON(), picture: r.toJSON() };
      }) }));
    assert.equal(end.lid, '0'); assert.equal(end.done, true); assert.equal(end.items.length, 9);
    for (const [i, it] of end.items.entries()) {
      assert.equal(it.o, 1, it.n + ' is out'); assert.ok(it.in, it.n + ' is on screen');
      assert.ok(it.capIn && it.capLevel, it.n + ' caption is level and on screen');
      for (const other of end.items.slice(i + 1)) {
        const a = it.caption, b = other.caption;
        assert.ok(Math.min(a.right, b.right) - Math.max(a.left, b.left) <= 2 || Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) <= 2,
          `${viewport.width}px: ${it.n} and ${other.n} captions do not overlap`);
      }
    }
    const spread = Object.fromEntries(end.items.map(i => [i.n, i]));
    assert.ok(spread.book.x < spread.diary.x && spread.handkerchief.y > spread.book.y);
    assert.ok(spread.letter.x > spread.bookmark.x && Math.abs(spread.letter.x - spread.certificate.x) < 6 && spread.letter.y < spread.certificate.y);
    assert.ok(spread.letter.caption.bottom <= spread.certificate.picture.top + 2, 'the certificate leaves the letter description readable');
    await shot(page, 'collectors-spread-' + viewport.width, false);
    if (viewport.width < 700) {
      const details = page.locator('.ce-keepsake-details');
      await details.locator('summary').click();
      assert.equal(await details.locator('dd:visible').count(), 9, 'compact layout offers all descriptions below the scene');
    }
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    assert.deepEqual(errors, []); await ctx.close();
  }
  // reduced motion: no pinning; the items are simply listed
  const ctx = await browser.newContext({ reducedMotion: 'reduce' }); const page = await ctx.newPage();
  await page.goto(srv.url + '/book/collectors-edition');
  assert.equal(await page.evaluate(() => document.querySelector('.ce').classList.contains('ce-live')), false);
  assert.equal(await page.locator('.ce-item img').count(), 9); assert.ok(await page.locator('.ce-item').first().isVisible());
  await ctx.close();
});

test('admin settings page: with storage connected the notice stays hidden; without it, or when the request fails, it names DATABASE_URL and locks the switches', async () => {
  const ok = await open('/admin/settings', { cookieFor: ADMIN });
  await ok.page.waitForFunction(() => document.querySelector('[data-state=visible]').textContent.length > 0);
  assert.equal(await ok.page.isHidden('[data-set-storage]'), true, 'nothing to warn about while storage works');
  assert.equal(await ok.page.isDisabled('[data-set=join]'), false);
  await ok.ctx.close();
  const locked = async (page, why) => {
    await page.waitForFunction(() => !document.querySelector('[data-set-storage]').hidden);
    const note = await page.textContent('[data-set-storage]');
    assert.match(note, /DATABASE_URL/, why); assert.doesNotMatch(note, /DATA_DIR/, why);
    for (const k of ['visible', 'join', 'checkout']) assert.equal(await page.isDisabled(`[data-set=${k}]`), true, `${why}: ${k} cannot be switched`);
  };
  // no database connected at all
  const off = await startServer({ ADMIN_EMAILS: ADMIN, AUTH_SECRET: SECRET, DATA_DIR: '' });
  try {
    const ctx = await browser.newContext(); await ctx.addCookies([{ name: 'ap_admin', value: session(ADMIN), url: off.url }]);
    const page = await ctx.newPage(); await page.goto(off.url + '/admin/settings');
    await locked(page, 'storage off'); await ctx.close();
  } finally { await off.stop(); }
  // the settings request itself fails
  const c2 = await browser.newContext(); await c2.addCookies([{ name: 'ap_admin', value: session(ADMIN), url: srv.url }]);
  const p2 = await c2.newPage(); await p2.route('**/api/admin/settings', r => r.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"x"}' }));
  await p2.goto(srv.url + '/admin/settings'); await locked(p2, 'request failed'); await c2.close();
});

test('admin settings page: a switch saves at once and shows what checkout still needs', async () => {
  const { ctx, page, errors } = await open('/admin/settings', { cookieFor: ADMIN });
  await page.waitForFunction(() => document.querySelector('[data-state=visible]').textContent.length > 0);
  const before = await page.isChecked('[data-set=join]');
  await page.locator('.adm-switch', { has: page.locator('[data-set=join]') }).click();
  await page.waitForFunction(() => /Saved/.test(document.querySelector('[data-set-status]').textContent));
  assert.equal((await api('GET', '/api/admin/settings', null, ADMIN)).j.join, !before);
  await page.locator('.adm-switch', { has: page.locator('[data-set=join]') }).click();
  // wait until the restore has really been saved (the server says so), not just until the box looks restored
  for (let i = 0; i < 100 && (await api('GET', '/api/admin/settings', null, ADMIN)).j.join !== before; i++) await new Promise(r => setTimeout(r, 50));
  assert.equal((await api('GET', '/api/admin/settings', null, ADMIN)).j.join, before);
  await page.waitForFunction(() => /Saved/.test(document.querySelector('[data-set-status]').textContent));
  await page.fill('[name=shipDays]', '5'); await page.click('[data-set-prices] button[type=submit]');
  await page.waitForFunction(() => /Saved/.test(document.querySelector('[data-set-prices] .form-status').textContent));
  assert.equal((await api('GET', '/api/admin/settings', null, ADMIN)).j.shipDays, 5);
  assert.deepEqual(errors, []); await ctx.close();
});

test('stripe: pay goes to Stripe’s hosted page; the way back confirms the order; cancelling says nothing was charged', async () => {
  const s2 = await startServer({ ADMIN_EMAILS: ADMIN, AUTH_SECRET: SECRET, SHOP_CONFIG: path.join(tmp, 'shop.json'), STRIPE_SECRET_KEY: 'sk_test_ui', STRIPE_WEBHOOK_SECRET: 'whsec_ui', STRIPE_API_BASE: mocks.base + '/stripe' });
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  try {
    await ctx.addCookies([{ name: 'ap_admin', value: session(ADMIN), url: s2.url }]);
    const page = await ctx.newPage(), errors = [];
    page.on('pageerror', e => { if (!/Transition was aborted because of invalid state/.test(String(e))) errors.push(String(e)); });
    await page.route(/challenges\.cloudflare\.com|cloudflareinsights\.com/, r => r.abort());
    let rzpScript = false; await page.route('https://checkout.razorpay.com/**', r => { rzpScript = true; r.abort(); });
    await page.route('https://checkout.stripe.com/**', r => r.fulfill({ contentType: 'text/html', body: '<!doctype html><title>Stripe Checkout (stand-in)</title><p>Pay here</p>' }));
    await page.goto(s2.url + '/book/buy');
    await page.click('.shop-card[data-format=collector] .btn-primary');
    await fill(page); await page.check('[name=consent]'); await page.click('[data-pay]');
    await page.waitForURL(/^https:\/\/checkout\.stripe\.com\//);
    assert.equal(rzpScript, false, 'the Razorpay script is not loaded when Stripe takes the payment');
    const sess = mocks.state.stripe.sessions.get(new URL(page.url()).pathname.split('/').pop());
    assert.ok(sess, 'a Checkout Session was created');
    // Stripe takes the payment and sends the buyer back to the success address (on this test server's origin).
    Object.assign(sess, { status: 'complete', payment_status: 'paid', payment_intent: 'pi_ui' });
    const back = new URL(sess.success_url.replace('{CHECKOUT_SESSION_ID}', sess.id));
    await page.goto(s2.url + back.pathname + back.search);
    await page.waitForFunction(() => /Thank you/.test(document.querySelector('[data-o-title]').textContent));
    assert.match(page.url(), /\/book\/order\?o=AP-[A-Z0-9]+&k=[\w-]+$/, 'the address becomes the private order link, without the session id');
    assert.match(await page.locator('[data-o-lines]').innerText(), /Paid/);
    // Back without paying
    await page.goto(s2.url + '/book/buy?payment=cancelled');
    assert.match(await page.locator('[data-cancelled]').innerText(), /Nothing was charged/);
    assert.equal(new URL(page.url()).search, '', 'the marker is removed from the address');
    // Returning in another browser (no saved key): a calm message, the email has the link
    const p2 = await ctx.browser().newPage();
    await p2.goto(s2.url + back.pathname + back.search);
    await p2.waitForFunction(() => /confirmation email/.test(document.querySelector('[data-o-sub]').textContent));
    assert.equal(await p2.locator('[data-o-title]').textContent(), 'Thank you');
    await p2.close();
    assert.deepEqual(errors, []);
  } finally { await ctx.close(); await s2.stop(); }
});

test('admin settings: the setup checklist shows each step, which Railway variables are set, and opens the ones still to do', async () => {
  const { ctx, page, errors } = await open('/admin/settings', { cookieFor: ADMIN });
  await page.locator('[data-setup] details').first().waitFor();
  const steps = await page.$$eval('[data-setup] details', d => d.map(x => ({ id: x.dataset.step, st: x.dataset.st, open: x.open })));
  assert.deepEqual(steps.map(x => x.id), ['storage', 'stripe', 'razorpay', 'prices', 'contents', 'terms', 'test', 'live']);
  const by = id => steps.find(x => x.id === id);
  assert.equal(by('razorpay').st, 'done', 'this server has Razorpay keys');
  assert.equal(by('stripe').st, 'optional', 'Stripe is optional while Razorpay is in use');
  assert.match(await page.locator('[data-step=razorpay] .adm-setup-vars').textContent(), /RAZORPAY_KEY_ID set/);
  assert.match(await page.locator('[data-step=stripe] .adm-setup-vars').textContent(), /STRIPE_SECRET_KEY not set/);
  assert.match(await page.locator('[data-step=stripe]').textContent(), /api\/shop\/stripe-webhook/);
  assert.equal(by('live').open, true, 'a step still to do starts open'); assert.equal(by('storage').open, false);
  assert.equal((await page.content()).includes(KEY_SECRET), false, 'no secret value on the page');
  assert.match(await page.locator('[data-setup-left]').innerText(), /1 step left|All set/);
  assert.deepEqual(errors, []); await ctx.close();
});

test('admin settings: the payment smoke test runs from its button and lists each step with a tick or a cross', async () => {
  const { ctx, page, errors } = await open('/admin/settings', { cookieFor: ADMIN });
  const btn = page.locator('[data-smoke-run=razorpay]');
  await btn.waitFor();
  assert.match(await btn.textContent(), /Test Razorpay test/);
  assert.equal(await page.locator('[data-smoke-none]').isHidden(), true);
  await btn.click();
  await page.locator('[data-smoke-ok]').waitFor({ timeout: 15000 });
  assert.equal(await page.locator('[data-smoke-ok]').getAttribute('data-smoke-ok'), '1');
  const items = await page.$$eval('[data-smoke-out] li', l => l.map(x => x.dataset.ok + ' ' + x.textContent));
  assert.ok(items.length >= 3 && items.every(x => x.startsWith('1 ✓')), items.join(' | '));
  assert.match(await page.locator('[data-smoke-out]').innerText(), /Everything works/);
  assert.equal(await btn.isDisabled(), false, 'the button is usable again afterwards');
  // While a run is in progress, a settings save that re-renders the page must not re-enable the button.
  let release; const held = new Promise(r => { release = r; });
  await page.route('**/api/admin/payments/smoke', async route => { await held; await route.continue(); });
  await btn.click();
  await page.locator('[data-smoke-out] [role=status]').waitFor();
  // Mark the current button, save a setting, wait for that save, and wait until the buttons have been re-rendered (the mark is gone).
  await page.$eval('[data-smoke-run=razorpay]', el => { el.dataset.before = '1'; });
  const sw = page.locator('label.adm-switch', { has: page.locator('[data-set="join"]') });
  const saveSettings = () => Promise.all([page.waitForResponse(r => r.url().endsWith('/api/admin/settings') && r.request().method() === 'POST'), sw.click()]);
  await saveSettings();
  await page.waitForFunction(() => { const b = document.querySelector('[data-smoke-run=razorpay]'); return b && !b.dataset.before; });
  assert.equal(await page.locator('[data-smoke-run=razorpay]').isDisabled(), true, 'the re-rendered button is still disabled');
  release(); await page.locator('[data-smoke-ok]').waitFor({ timeout: 15000 });
  assert.equal(await page.locator('[data-smoke-run=razorpay]').isDisabled(), false);
  await saveSettings(); // put the switch back, and wait for that save
  assert.equal((await page.content()).includes(KEY_SECRET), false);
  assert.deepEqual(errors, []); await ctx.close();
});

test('sign-in: set a password with the emailed code, then sign in with it, in a real browser', async () => {
  const email = 'browser-admin@example.com', PW = 'a browser long password';
  const s2 = await startServer({ ADMIN_EMAILS: email, AUTH_SECRET: SECRET, RESEND_API_KEY: 'r', RESEND_API_BASE: mocks.base + '/resend' });
  let ctx = null; const errors = [];
  try {
    ctx = await browser.newContext(); const page = await ctx.newPage(); // cleanup below covers a failure here too
    page.on('pageerror', e => { if (!/Transition was aborted because of invalid state/.test(String(e))) errors.push(String(e)); }); // a page transition cut short by navigating away
    await page.route(/challenges\.cloudflare\.com|cloudflareinsights\.com/, r => r.abort());
    await page.goto(s2.url + '/login');
    await page.fill('#adm-email', email);
    await page.click('[data-auth-go="code"]');
    assert.equal(await page.inputValue('#adm-code-email'), email, 'the address carries over');
    await page.click('[data-adm-code] .auth-btn');
    await page.locator('[data-adm-setpw]').waitFor({ state: 'visible' });
    const mail = mocks.state.resend.sent.filter(m => m.body.to[0] === email).at(-1);
    assert.ok(mail, 'a code was emailed');
    await page.fill('#adm-set-code', mail.body.text.match(/\b(\d{6})\b/)[1]);
    await page.fill('#adm-set-pw', PW);
    await Promise.all([page.waitForURL(/\/admin$/), page.click('[data-adm-setpw] .auth-btn')]);
    // sign out, then back in with the password: no email this time
    await ctx.clearCookies();
    const before = mocks.state.resend.sent.length;
    await page.goto(s2.url + '/login');
    await page.fill('#adm-email', email); await page.fill('#adm-pw', PW);
    await Promise.all([page.waitForURL(/\/admin$/), page.click('[data-adm-login] .auth-btn')]);
    assert.equal(mocks.state.resend.sent.length, before, 'signing in sends no email');
    assert.deepEqual(errors, []);
  } finally { await ctx?.close(); await s2.stop(); }
});

test('sign-in: editing the address while a code is being sent does not carry the edited address into the code step', async () => {
  const email = 'bound-admin@example.com';
  const s2 = await startServer({ ADMIN_EMAILS: email, AUTH_SECRET: SECRET, RESEND_API_KEY: 'r', RESEND_API_BASE: mocks.base + '/resend' });
  let ctx = null; const errors = [];
  try {
    ctx = await browser.newContext(); const page = await ctx.newPage();
    page.on('pageerror', e => { if (!/Transition was aborted because of invalid state/.test(String(e))) errors.push(String(e)); });
    await page.route(/challenges\.cloudflare\.com|cloudflareinsights\.com/, r => r.abort());
    let release; const held = new Promise(r => { release = r; }); let seen; const reached = new Promise(r => { seen = r; });
    await page.route('**/api/auth/code', async route => { seen(); await held; await route.continue(); });
    await page.goto(s2.url + '/login');
    await page.fill('#adm-email', email);
    await page.click('[data-auth-go="code"]');
    await page.click('[data-adm-code] .auth-btn');
    let timer; try { await Promise.race([reached, new Promise((_, no) => { timer = setTimeout(() => no(new Error('no request to /api/auth/code within 15 s')), 15e3); })]); } finally { clearTimeout(timer); }
    await page.fill('#adm-code-email', 'someone-else@example.com'); // changed while the code was on its way
    release();
    await page.waitForFunction(() => !document.querySelector('[data-adm-code] .auth-btn').disabled);
    assert.equal(await page.locator('[data-adm-setpw]').isVisible(), false, 'stays on the code form');
    assert.notEqual(await page.inputValue('#adm-set-email'), 'someone-else@example.com');
    assert.match(await page.textContent('[data-adm-code] .form-status'), /new address/, 'no stale "code sent" message beside the new address');
    assert.deepEqual(errors, []);
  } finally { await ctx?.close(); await s2.stop(); }
});

test('sign-in: leaving the code form while a code is being sent leaves no "sent" message for the next address', async () => {
  const email = 'reopen-admin@example.com';
  const s2 = await startServer({ ADMIN_EMAILS: email, AUTH_SECRET: SECRET, RESEND_API_KEY: 'r', RESEND_API_BASE: mocks.base + '/resend' });
  let ctx = null; const errors = [];
  try {
    ctx = await browser.newContext(); const page = await ctx.newPage();
    page.on('pageerror', e => { if (!/Transition was aborted because of invalid state/.test(String(e))) errors.push(String(e)); });
    await page.route(/challenges\.cloudflare\.com|cloudflareinsights\.com/, r => r.abort());
    let release; const held = new Promise(r => { release = r; }); let seen; const reached = new Promise(r => { seen = r; });
    let done; const finished = new Promise(r => { done = r; });
    await page.route('**/api/auth/code', async route => { seen(); await held; await route.continue(); done(); });
    await page.goto(s2.url + '/login');
    await page.fill('#adm-email', email);
    await page.click('[data-auth-go="code"]');
    await page.click('[data-adm-code] .auth-btn');
    let timer; try { await Promise.race([reached, new Promise((_, no) => { timer = setTimeout(() => no(new Error('no request to /api/auth/code within 15 s')), 15e3); })]); } finally { clearTimeout(timer); }
    await page.click('[data-adm-code] [data-auth-go="login"]'); // back to sign-in before the reply
    release(); await finished;
    await page.waitForFunction(() => !document.querySelector('[data-adm-code] .auth-btn').disabled);
    await page.fill('#adm-email', 'other@example.com');
    await page.click('[data-auth-go="code"]');
    assert.equal(await page.inputValue('#adm-code-email'), 'other@example.com');
    assert.equal((await page.textContent('[data-adm-code] .form-status')).trim(), '', 'no message from the earlier request');
    assert.deepEqual(errors, []);
  } finally { await ctx?.close(); await s2.stop(); }
});

test('admin settings: Keys in Railway lists what is set and, on Check keys, what each service answered', async () => {
  mocks.state.keys.good.add('rzp_test_ui:' + KEY_SECRET);
  const { page, errors, ctx } = await open('/admin/settings', { cookieFor: ADMIN });
  const item = id => page.locator(`[data-keys-out] li[data-key="${id}"]`);
  await item('razorpay').waitFor();
  assert.equal(await item('razorpay').getAttribute('data-key-state'), 'set', 'before checking: set, not yet tested');
  assert.equal(await item('kit').getAttribute('data-key-state'), 'not_set');
  await page.click('[data-keys-run]');
  await page.waitForFunction(() => document.querySelector('[data-keys-out] li[data-key="razorpay"]')?.dataset.keyState === 'ok');
  assert.match(await item('razorpay').innerText(), /Works · HTTP 200/);
  assert.equal(await item('database').getAttribute('data-key-state'), 'ok');
  assert.equal(await page.locator('[data-keys-run]').isDisabled(), false);
  // A failed request clears the earlier results, says so, and leaves the button usable.
  await page.route('**/api/admin/keys/check', r => r.abort());
  await page.click('[data-keys-run]');
  await page.locator('[data-keys-error]').waitFor();
  assert.equal(await page.locator('[data-keys-out] li').count(), 0, 'no earlier "Works" left on screen');
  assert.equal(await page.locator('[data-keys-run]').isDisabled(), false);
  await page.unroute('**/api/admin/keys/check');
  assert.equal((await page.content()).includes(KEY_SECRET), false, 'no key value on the page');
  assert.deepEqual(errors, []); await ctx.close();
});
