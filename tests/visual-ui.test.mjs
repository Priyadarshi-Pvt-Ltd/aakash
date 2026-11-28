// Browser tests for the journey timeline, quote stack and architecture demonstrations (development server).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { startServer, build } from './helpers.mjs';

let srv, browser;
before(async () => { build(); srv = await startServer({}); browser = await chromium.launch(); });
after(async () => { await browser?.close(); await srv?.stop(); });

async function open(pathname, { width = 1280, height = 860, reduce = false } = {}) {
  const ctx = await browser.newContext({ viewport: { width, height }, reducedMotion: reduce ? 'reduce' : 'no-preference' });
  const page = await ctx.newPage(); const errors = [];
  page.on('pageerror', e => errors.push(String(e)));
  await page.route(/challenges\.cloudflare\.com|cloudflareinsights\.com/, r => r.abort());
  await page.goto(srv.url + pathname);
  await page.waitForTimeout(400);
  return { page, ctx, errors };
}
const scrollThrough = async page => { const H = await page.evaluate(() => document.body.scrollHeight); for (let y = 0; y < H; y += 400) { await page.evaluate(v => scrollTo(0, v), y); await page.waitForTimeout(40); } await page.waitForTimeout(1200); };

test('quotes: drag far flings the top card to the back; a short drag springs back; arrows and filters work', async () => {
  const { page, ctx, errors } = await open('/quotes');
  await page.waitForFunction(() => window.Motion, null, { timeout: 8000 });
  const pos = () => page.locator('.qs-pos').textContent();
  assert.equal(await pos(), '1 / 9');
  const box = await page.locator('.qs-card[data-top]').boundingBox();
  const cx = box.x + box.width / 2, cy = box.y + box.height / 2;
  await page.mouse.move(cx, cy); await page.mouse.down();
  for (let i = 1; i <= 20; i++) { await page.mouse.move(cx + i * 12, cy); await page.waitForTimeout(16); }
  await page.mouse.up(); await page.waitForTimeout(900);
  assert.equal(await pos(), '2 / 9');
  await page.mouse.move(cx, cy); await page.mouse.down();
  for (let i = 1; i <= 6; i++) { await page.mouse.move(cx + i * 5, cy); await page.waitForTimeout(30); }
  await page.mouse.up(); await page.waitForTimeout(900);
  assert.equal(await pos(), '2 / 9');
  assert.equal(await page.locator('.qs-card[data-top]').evaluate(c => c.style.transform), '');
  await page.locator('.qs-deck').focus(); await page.keyboard.press('ArrowRight'); await page.waitForTimeout(700);
  assert.equal(await pos(), '3 / 9');
  await page.keyboard.press('ArrowLeft'); await page.waitForTimeout(300);
  assert.equal(await pos(), '2 / 9');
  await page.click('.qs-chips button:has-text("2019")'); await page.waitForTimeout(300);
  assert.match(await page.locator('.qs-count').textContent(), /^3 thoughts$/);
  assert.equal(await page.locator('.qline > li:not([hidden])').count(), 3);
  await page.selectOption('[data-filter="theme"]', 'Purpose'); await page.waitForTimeout(300);
  assert.equal(await page.locator('.qline > li:not([hidden])').count(), 1);
  assert.deepEqual(errors, []); await ctx.close();
});

test('quotes: reading view opens with Enter, steps between thoughts, links to the permanent page, returns focus', async () => {
  const { page, ctx, errors } = await open('/quotes');
  await page.locator('.qs-deck').focus(); await page.keyboard.press('Enter'); await page.waitForTimeout(500);
  assert.equal(await page.evaluate(() => document.querySelector('.qs-dialog').open), true);
  assert.match(await page.locator('.qs-d-date').textContent(), /3 February 2018/);
  assert.equal(await page.locator('.qs-d-link').getAttribute('href'), '/quotes/2018-02-03-every-race');
  await page.click('[data-d-next]'); await page.waitForTimeout(600);
  assert.match(await page.locator('.qs-d-date').textContent(), /20 May 2018/);
  await page.keyboard.press('Escape'); await page.waitForTimeout(300);
  assert.equal(await page.evaluate(() => document.activeElement.classList.contains('qs-deck')), true);
  assert.deepEqual(errors, []); await ctx.close();
});

test('quotes: with reduced motion, Motion is never loaded and the stack still works', async () => {
  const { page, ctx, errors } = await open('/quotes', { reduce: true });
  await page.waitForTimeout(800);
  assert.equal(await page.evaluate(() => !!window.Motion || !!document.querySelector('script[src*="motion-14"]')), false);
  await page.click('[data-next]'); await page.waitForTimeout(200);
  assert.equal(await page.locator('.qs-pos').textContent(), '2 / 9');
  assert.deepEqual(errors, []); await ctx.close();
});

test('journey: every chapter ends up visible while scrolling, and the golden line draws', async () => {
  const { page, ctx, errors } = await open('/journey');
  await scrollThrough(page);
  const hidden = await page.evaluate(() => [...document.querySelectorAll('.tl-body, .tl-media')].filter(e => getComputedStyle(e).opacity < 0.95).length);
  assert.equal(hidden, 0);
  assert.equal(await page.locator('.tl-ch.is-on').count(), 9);
  assert.notEqual(await page.locator('.tl-line span').evaluate(e => e.style.transform), 'scaleY(0)');
  assert.deepEqual(errors, []); await ctx.close();
});

test('journey: reduced motion shows everything at once, with no Motion and no hidden content', async () => {
  const { page, ctx, errors } = await open('/journey', { reduce: true });
  assert.equal(await page.evaluate(() => [...document.querySelectorAll('.tl-body, .tl-media')].every(e => getComputedStyle(e).opacity === '1')), true);
  assert.equal(await page.locator('.tl-ch.tl-static').count(), 9);
  assert.equal(await page.evaluate(() => !!document.querySelector('script[src*="motion-14"]')), false);
  assert.deepEqual(errors, []); await ctx.close();
});

test('architecture: Browser Studio nodes are selectable by click and keyboard; the failure path can be shown', async () => {
  const { page, ctx, errors } = await open('/developer/projects/browser-studio');
  await page.locator('.arch').scrollIntoViewIfNeeded();
  assert.match(await page.locator('.ar-d-title').textContent(), /Compile once, execute many/);
  await page.click('.node[data-id="plan"]');
  assert.equal(await page.locator('.ar-d-title').textContent(), 'Planning');
  await page.locator('.node[data-id="plan"]').focus(); await page.keyboard.press('ArrowRight');
  assert.equal(await page.evaluate(() => document.activeElement.getAttribute('data-id')), 'approve');
  assert.equal(await page.locator('.ar-d-title').textContent(), 'Human approval');
  assert.equal(await page.locator('.node[data-id="repair"]').evaluate(n => n.classList.contains('dim')), true);
  await page.click('.ar-extra button:has-text("failure path")');
  assert.equal(await page.locator('.node[data-id="repair"]').evaluate(n => n.classList.contains('dim')), false);
  assert.equal(await page.locator('.ar-d-title').textContent(), 'Repair proposal');
  await page.click('[data-play]'); await page.waitForTimeout(400);
  assert.equal(await page.locator('[data-play]').getAttribute('aria-pressed'), 'true');
  assert.deepEqual(errors, []); await ctx.close();
});

test('architecture: Wevory "view as" shows only the spaces an assistant may read', async () => {
  const { page, ctx, errors } = await open('/developer/projects/wevory');
  await page.click('.ar-roles button:has-text("Job assistant")');
  const dim = id => page.locator(`.node[data-id="${id}"]`).evaluate(n => n.classList.contains('dim'));
  assert.equal(await dim('sp_work'), false);
  assert.equal(await dim('sp_code'), true);
  assert.equal(await dim('sp_personal'), true);
  assert.equal(await dim('r_coding_assistant'), true);
  assert.match(await page.locator('.ar-d-src').textContent(), /illustrative example/);
  await page.click('.ar-roles button:has-text("All")');
  assert.equal(await dim('sp_personal'), false);
  assert.deepEqual(errors, []); await ctx.close();
});

test('architecture: phone layout and reduced motion (no particles), component list available', async () => {
  const { page, ctx, errors } = await open('/developer/projects/wevory', { width: 390, height: 844, reduce: true });
  assert.equal(await page.locator('.ar-svg').getAttribute('viewBox').then(v => v.split(' ')[2]), '360');
  assert.equal(await page.locator('.ar-svg circle').count(), 0);
  await page.click('.ar-list summary');
  assert.ok(await page.locator('.ar-list li strong').count() >= 15);
  assert.deepEqual(errors, []); await ctx.close();
});
