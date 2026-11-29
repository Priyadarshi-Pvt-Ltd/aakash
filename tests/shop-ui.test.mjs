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
  build();
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ap-shopui-'));
  const c = JSON.parse(fs.readFileSync(path.join(ROOT, 'content/shop.json'), 'utf8'));
  c.enabled = true; const hc = c.products.find(p => p.id === 'hardcover'); hc.price = 699; hc.shipping = 60;
  const cb = c.products.find(p => p.id === 'collector'); cb.price = 2499; cb.contentsConfirmed = true;
  fs.writeFileSync(path.join(tmp, 'shop.json'), JSON.stringify(c));
  mocks = await startMocks();
  srv = await startServer({ ADMIN_EMAILS: ADMIN, AUTH_SECRET: SECRET, SHOP_CONFIG: path.join(tmp, 'shop.json'), RAZORPAY_KEY_ID: 'rzp_test_ui', RAZORPAY_KEY_SECRET: KEY_SECRET, RAZORPAY_API_BASE: mocks.base + '/razorpay' });
  browser = await chromium.launch();
});
after(async () => { await browser?.close(); await srv?.stop(); await mocks?.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

const session = email => { const key = crypto.createHmac('sha256', SECRET).update('admin-session-v1').digest(); const body = Buffer.from(JSON.stringify({ e: email, x: Date.now() + 3600e3, k: 's' })).toString('base64url'); return body + '.' + crypto.createHmac('sha256', key).update(body).digest('base64url'); };
async function open(p, { width = 1280, height = 900, cookieFor } = {}) {
  const ctx = await browser.newContext({ viewport: { width, height } });
  if (cookieFor) await ctx.addCookies([{ name: 'ap_admin', value: session(cookieFor), url: srv.url }]);
  const page = await ctx.newPage(); const errors = [];
  page.on('pageerror', e => { if (!/Transition was aborted because of invalid state/.test(String(e))) errors.push(String(e)); }); // Chromium noise on cross-document view transitions
  await page.route(/challenges\.cloudflare\.com|cloudflareinsights\.com/, r => r.abort());
  // Stand-in for Razorpay Checkout: records the options; the test completes the payment like Razorpay would.
  await page.route('https://checkout.razorpay.com/v1/checkout.js', r => r.fulfill({ contentType: 'text/javascript', body: 'window.Razorpay=function(o){this.o=o;window.__rzp=o;};Razorpay.prototype.on=function(){};Razorpay.prototype.open=function(){window.__rzpOpen=true;};' }));
  await page.goto(srv.url + p);
  return { ctx, page, errors };
}
const shot = (page, name) => SHOTS ? page.screenshot({ path: path.join(SHOTS, name + '.png'), fullPage: true }) : null;
const fill = async (page, o = {}) => {
  const v = { name: 'Ria Sen', email: 'ria@example.com', phone: '9876543210', addr1: '12 Lake Road', city: 'Patna', state: 'Bihar', pincode: '800001', ...o };
  for (const [k, val] of Object.entries(v)) await page.fill(`[data-co-form] [name=${k}]`, val);
};
async function pay(page) {
  await page.waitForFunction(() => window.__rzpOpen === true);
  const o = await page.evaluate(() => ({ order_id: window.__rzp.order_id, amount: window.__rzp.amount }));
  const payment = 'pay_' + crypto.randomBytes(4).toString('hex'), signature = crypto.createHmac('sha256', KEY_SECRET).update(`${o.order_id}|${payment}`).digest('hex');
  await page.evaluate(r => window.__rzp.handler(r), { razorpay_order_id: o.order_id, razorpay_payment_id: payment, razorpay_signature: signature });
  await page.waitForURL(/\/book\/order\?o=AP-/);
  return o;
}

test('buy page: four editions, retail ones link out, choosing one opens checkout with a live total', async () => {
  for (const width of [1280, 375]) {
    const { ctx, page, errors } = await open('/book/buy', { width, height: 860 });
    await page.locator('.shop-card[data-format=hardcover] .btn-primary').waitFor();
    assert.deepEqual(await page.$$eval('.shop-card', c => c.map(x => x.dataset.format)), ['paperback', 'kindle', 'hardcover', 'collector']);
    assert.match(await page.locator('.shop-card[data-format=kindle] [data-price]').textContent(), /Coming soon/, 'no retailer link yet');
    assert.match(await page.locator('.shop-card[data-format=collector]').innerText(), /100 of 100 left[\s\S]*|Candle/);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, 'no sideways scroll');
    await shot(page, 'buy-' + width);
    await page.click('.shop-card[data-format=hardcover] .btn-primary');
    await page.locator('[data-checkout]').waitFor({ state: 'visible' });
    await page.waitForFunction(() => /₹699/.test(document.querySelector('[data-lines]').textContent));
    await page.selectOption('[name=qty]', '2');
    await page.waitForFunction(() => /₹1,458/.test(document.querySelector('.shop-total').textContent));
    assert.match(await page.locator('[data-pay]').innerText(), /Pay ₹1,458 securely/);
    await page.fill('#co-code', 'NOPE'); await page.click('[data-coupon] button');
    await page.waitForFunction(() => /isn’t valid/.test(document.querySelector('[data-coupon-msg]').textContent));
    if (width === 1280) await shot(page, 'checkout');
    assert.deepEqual(errors, []); await ctx.close();
  }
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
  assert.match(await page.locator('[data-o-sub]').innerText(), /Box 1 of 100/);
  assert.equal(await page.locator('[data-letter-body]').isVisible(), false, 'the letter starts unticked');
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

test('admin: orders list, order detail with address and letter, marking shipped; partners screen adds a partner', async () => {
  const { ctx, page, errors } = await open('/admin/orders', { cookieFor: ADMIN });
  await page.locator('[data-orders] tr[data-id]').first().waitFor();
  assert.match(await page.locator('[data-summary]').innerText(), /1 \/ 100/);
  await page.locator('[data-orders] tr[data-id]').first().click();
  await page.locator('[data-order-dialog][open]').waitFor();
  assert.match(await page.locator('[data-order-detail]').innerText(), /12 Lake Road[\s\S]*Maa, I never said thank you/);
  await shot(page, 'admin-order');
  await page.selectOption('[data-status-form] [name=status]', 'packed');
  await page.click('[data-status-form] button[type=submit]');
  await page.waitForFunction(() => /packed \(now\)/.test(document.querySelector('[data-status-form] select').textContent), null, { timeout: 5000 });
  await page.click('[data-close]');
  await page.goto(srv.url + '/admin/partners');
  await page.fill('[data-partner-form] [name=name]', 'Meera Reads'); await page.fill('[data-partner-form] [name=email]', 'meera@example.com'); await page.fill('[data-partner-form] [name=code]', 'meera10');
  await page.uncheck('[data-partner-form] [name=invite]');
  await page.click('[data-partner-form] button[type=submit]');
  await page.waitForFunction(() => /Meera Reads/.test(document.querySelector('[data-partners]').textContent));
  assert.match(await page.locator('[data-coupons]').innerText(), /MEERA10/);
  await shot(page, 'admin-partners');
  assert.deepEqual(errors, []); await ctx.close();
});

test('partner dashboard: stats, code cards with copyable links, creating a code', async () => {
  const { ctx, page, errors } = await open('/partner', { cookieFor: 'meera@example.com', width: 390, height: 860 });
  await page.locator('.adm-code').first().waitFor();
  assert.match(await page.locator('[data-p-hello]').innerText(), /Hello, Meera\./);
  assert.match(await page.locator('.adm-code').first().innerText(), /MEERA10[\s\S]*\/r\/MEERA10/);
  await page.fill('#p-code', 'meerabooks'); await page.click('[data-p-newcode] button');
  await page.waitForFunction(() => document.querySelectorAll('.adm-code').length === 2);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, 'fits a phone');
  await shot(page, 'partner');
  assert.deepEqual(errors, []); await ctx.close();
});
