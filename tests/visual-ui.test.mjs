// Browser tests for the journey timeline, quote stack and architecture demonstrations (development server).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { startServer, build } from './helpers.mjs';

let srv, browser;
before(async () => { build(); srv = await startServer({}); browser = await chromium.launch(); });
after(async () => { await browser?.close(); await srv?.stop(); });

async function open(pathname, { width = 1280, height = 860, reduce = false, init } = {}) {
  const ctx = await browser.newContext({ viewport: { width, height }, reducedMotion: reduce ? 'reduce' : 'no-preference' });
  if (init) await ctx.addInitScript(init);
  const page = await ctx.newPage(); const errors = [];
  page.on('pageerror', e => errors.push(String(e)));
  await page.route(/challenges\.cloudflare\.com|cloudflareinsights\.com/, r => r.abort());
  await page.goto(srv.url + pathname);
  await page.waitForTimeout(400);
  return { page, ctx, errors };
}
// Scroll chapter by chapter, waiting for each chapter's revealed state rather than a fixed delay.
const scrollThrough = async page => {
  const n = await page.locator('.tl-ch').count();
  for (let i = 1; i <= n; i++) {
    await page.locator(`#ch-${i}`).scrollIntoViewIfNeeded();
    await page.waitForFunction(id => { const c = document.getElementById(id); return c.classList.contains('is-on') && [...c.querySelectorAll('.tl-body, .tl-media')].every(e => getComputedStyle(e).opacity === '1'); }, `ch-${i}`, { timeout: 8000 });
  }
};
const posIs = (page, text) => page.waitForFunction(t => document.querySelector('.qs-pos').textContent === t, text, { timeout: 5000 });

test('quotes: drag far flings the top card to the back; a short drag springs back; arrows and filters work', async () => {
  const { page, ctx, errors } = await open('/quotes');
  await page.waitForFunction(() => window.Motion, null, { timeout: 8000 });
  const pos = () => page.locator('.qs-pos').textContent();
  assert.equal(await pos(), '1 / 9');
  const box = await page.locator('.qs-card[data-top]').boundingBox();
  const cx = box.x + box.width / 2, cy = box.y + box.height / 2;
  await page.mouse.move(cx, cy); await page.mouse.down();
  for (let i = 1; i <= 20; i++) { await page.mouse.move(cx + i * 12, cy); await page.waitForTimeout(16); }
  await page.mouse.up();
  await posIs(page, '2 / 9');
  await page.waitForFunction(() => !document.querySelector('.qs-card.dragging'));
  await page.mouse.move(cx, cy); await page.mouse.down();
  for (let i = 1; i <= 6; i++) { await page.mouse.move(cx + i * 5, cy); await page.waitForTimeout(30); }
  await page.mouse.up();
  await page.waitForFunction(() => { const c = document.querySelector('.qs-card[data-top]'); return c.style.transform === '' && !c.classList.contains('dragging'); });
  assert.equal(await pos(), '2 / 9');
  await page.locator('.qs-deck').focus(); await page.keyboard.press('ArrowRight');
  await posIs(page, '3 / 9');
  await page.keyboard.press('ArrowLeft');
  await posIs(page, '2 / 9');
  await page.click('.qs-chips button:has-text("2019")');
  assert.match(await page.locator('.qs-count').textContent(), /^3 thoughts$/);
  assert.equal(await page.locator('.qline > li:not([hidden])').count(), 3);
  await page.selectOption('[data-filter="theme"]', 'Purpose');
  assert.equal(await page.locator('.qline > li:not([hidden])').count(), 1);
  assert.deepEqual(errors, []); await ctx.close();
});

test('quotes: reading view opens with Enter, steps between thoughts, links to the permanent page, returns focus', async () => {
  const { page, ctx, errors } = await open('/quotes');
  await page.locator('.qs-deck').focus(); await page.keyboard.press('Enter');
  await page.waitForFunction(() => document.querySelector('.qs-dialog').open);
  assert.match(await page.locator('.qs-d-date').textContent(), /3 February 2018/);
  assert.equal(await page.locator('.qs-d-link').getAttribute('href'), '/quotes/2018-02-03-every-race');
  await page.click('[data-d-next]');
  await page.waitForFunction(() => /20 May 2018/.test(document.querySelector('.qs-d-date').textContent));
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => document.activeElement.classList.contains('qs-deck'));
  assert.deepEqual(errors, []); await ctx.close();
});

test('quotes: with reduced motion, Motion is never loaded and the stack still works', async () => {
  const { page, ctx, errors } = await open('/quotes', { reduce: true });
  await page.waitForLoadState('networkidle');
  assert.equal(await page.evaluate(() => !!window.Motion || !!document.querySelector('script[src*="motion-14"]')), false);
  await page.click('[data-next]');
  await posIs(page, '2 / 9');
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
  await page.click('[data-play]');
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

test('quotes: a cancelled pointer gesture (e.g. a touch that becomes a scroll) neither opens nor advances', async () => {
  const { page, ctx, errors } = await open('/quotes');
  await page.evaluate(() => {
    const card = document.querySelector('.qs-card[data-top]'), r = card.getBoundingClientRect(), x = r.x + r.width / 2, y = r.y + r.height / 2;
    const ev = (type, dx) => card.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId: 7, pointerType: 'touch', isPrimary: true, clientX: x + dx, clientY: y }));
    ev('pointerdown', 0); ev('pointermove', 3); ev('pointercancel', 3);
  });
  assert.equal(await page.evaluate(() => document.querySelector('.qs-dialog').open), false);
  assert.equal(await page.locator('.qs-pos').textContent(), '1 / 9');
  assert.equal(await page.locator('.qs-card[data-top]').evaluate(c => c.style.transform + '|' + c.classList.contains('dragging')), '|false');
  assert.deepEqual(errors, []); await ctx.close();
});

test('quotes: Share always sends the thought the reading view shows, even if opened mid-fling', async () => {
  const { page, ctx, errors } = await open('/quotes', { init: () => { window.__shared = []; Object.defineProperty(navigator, 'share', { value: undefined, configurable: true }); Object.defineProperty(navigator, 'clipboard', { value: { writeText: u => { window.__shared.push(u); return Promise.resolve(); } }, configurable: true }); } });
  await page.waitForFunction(() => window.Motion, null, { timeout: 8000 });
  await page.locator('.qs-deck').focus();
  await page.keyboard.press('ArrowRight'); await page.keyboard.press('Enter'); // opens while the fling is still running
  await page.waitForFunction(() => document.querySelector('.qs-dialog').open);
  await posIs(page, '2 / 9'); // the stack has moved on underneath
  const shownHref = await page.locator('.qs-d-link').getAttribute('href');
  await page.click('[data-qs-share]');
  await page.waitForFunction(() => window.__shared.length === 1);
  assert.ok((await page.evaluate(() => window.__shared[0])).endsWith(shownHref), 'shared link matches the dialog');
  assert.deepEqual(errors, []); await ctx.close();
});

test('architecture: playback follows the selected assistant; selection survives a layout change', async () => {
  const { page, ctx, errors } = await open('/developer/projects/wevory');
  await page.click('.ar-roles button:has-text("Coding assistant")');
  for (let i = 0; i < 12; i++) await page.click('[data-step="1"]');
  const visited = await page.evaluate(() => document.querySelector('.ar-d-title').textContent);
  assert.ok(['Coding assistant', 'Code', 'Work', 'Past memories', 'Secret screening', 'Smart routing', 'Safety policy', 'Your approval', 'Access check', 'Relevant context'].includes(visited), visited);
  let titles = [];
  await page.click('.ar-roles button:has-text("Coding assistant")');
  for (let i = 0; i < 9; i++) { await page.click('[data-step="1"]'); titles.push(await page.locator('.ar-d-title').textContent()); }
  assert.ok(!titles.includes('Job assistant'), titles.join(', '));
  assert.ok(titles.includes('Coding assistant'), titles.join(', '));
  // Select a component outside the sequence, then cross the layout breakpoint.
  await page.click('.ar-roles button:has-text("All")');
  await page.click('.node[data-id="s_rules"]');
  await page.setViewportSize({ width: 560, height: 900 });
  await page.waitForFunction(() => document.querySelector('.ar-svg').getAttribute('viewBox').split(' ')[2] === '360');
  assert.equal(await page.locator('.node.active').getAttribute('data-id'), 's_rules');
  assert.equal(await page.locator('.ar-d-title').textContent(), 'Rule files');
  assert.deepEqual(errors, []); await ctx.close();
});

test('journey: content is still revealed if IntersectionObserver never fires (hidden or non-rendering view)', async () => {
  const { page, ctx, errors } = await open('/journey', { init: () => { window.IntersectionObserver = function () { return { observe() {}, unobserve() {}, disconnect() {}, takeRecords() { return []; } }; }; } });
  await page.waitForFunction(() => window.Motion, null, { timeout: 8000 });
  const n = await page.locator('.tl-body, .tl-media').count();
  for (let i = 0; i < n; i++) {
    await page.evaluate(k => document.querySelectorAll('.tl-body, .tl-media')[k].scrollIntoView({ block: 'center' }), i);
    await page.waitForFunction(k => parseFloat(getComputedStyle(document.querySelectorAll('.tl-body, .tl-media')[k]).opacity) > 0.95, i, { timeout: 5000 });
  }
  assert.deepEqual(errors, []); await ctx.close();
});
