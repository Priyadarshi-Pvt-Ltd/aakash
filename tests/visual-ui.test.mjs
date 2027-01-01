// Browser tests for the journey timeline, quote stack and architecture demonstrations (development server).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import crypto from 'node:crypto';
import { startMocks, startServer, build } from './helpers.mjs';

let srv, browser;
const ADMIN_SECRET = 'ui-auth-secret-0123456789abcdefghijklmnopq';
before(async () => { build(); srv = await startServer({ ADMIN_EMAILS: 'author@aakashpriyadarshi.com', AUTH_SECRET: ADMIN_SECRET }); browser = await chromium.launch(); });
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

const quoteHas = (page, text) => page.waitForFunction(t => document.querySelector('.qs-quote').textContent.includes(t), text, { timeout: 5000 });
const dragStage = async (page, dx, steps = 20) => {
  const box = await page.locator('.qs-quote').boundingBox(); const cx = box.x + box.width / 2, cy = box.y + box.height / 2;
  await page.mouse.move(cx, cy); await page.mouse.down();
  for (let i = 1; i <= steps; i++) { await page.mouse.move(cx + (dx * i) / steps, cy); await page.waitForTimeout(16); }
  await page.mouse.up();
};

test('quotes stage: swipe moves both ways, a short drag springs back, arrows, rail and filters work', async () => {
  const { page, ctx, errors } = await open('/quotes');
  await page.waitForFunction(() => window.Motion, null, { timeout: 8000 });
  const pos = () => page.locator('.qs-pos').textContent();
  assert.equal(await pos(), '1 / 9');
  await dragStage(page, -240); await posIs(page, '2 / 9'); await quoteHas(page, 'last day of my life');
  await dragStage(page, 240); await posIs(page, '1 / 9'); await quoteHas(page, 'every race');
  await dragStage(page, 30, 6);
  await page.waitForFunction(() => document.querySelector('.qs-quote').style.transform === '');
  assert.equal(await pos(), '1 / 9');
  await page.locator('.qs-stage').focus(); await page.keyboard.press('ArrowRight'); await posIs(page, '2 / 9');
  await page.keyboard.press('End'); await posIs(page, '9 / 9');
  assert.equal(await page.locator('.qs-year').textContent(), '2023');
  await page.click('.qs-dot[data-i="5"]'); await posIs(page, '6 / 9'); await quoteHas(page, 'Whenever a person falls');
  assert.equal(await page.locator('.qs-dot[aria-current="true"]').getAttribute('data-i'), '5');
  assert.equal(await page.locator('.qs-link').getAttribute('href'), '/quotes/2020-03-06-rise-up-in-a-good-way');
  await page.click('.qs-chips button:has-text("2019")');
  assert.match(await page.locator('.qs-count').textContent(), /^3 thoughts$/);
  assert.equal(await page.locator('.qs-dot').count(), 3);
  assert.equal(await page.locator('.qline > li:not([hidden])').count(), 3);
  await page.selectOption('[data-filter="theme"]', 'Purpose');
  assert.equal(await page.locator('.qline > li:not([hidden])').count(), 1);
  assert.deepEqual(errors, []); await ctx.close();
});

for (const [w, h] of [[1280, 860], [390, 844]]) {
  test(`quotes stage @${w}px: the stage never changes size and every thought fits without scrolling`, async () => {
    const { page, ctx, errors } = await open('/quotes', { width: w, height: h, reduce: true });
    const size0 = await page.locator('.qs-stage').evaluate(e => e.offsetWidth + 'x' + e.offsetHeight);
    for (let i = 1; i <= 9; i++) {
      await posIs(page, `${i} / 9`);
      const m = await page.evaluate(() => { const s = document.querySelector('.qs-stage'), q = document.querySelector('.qs-quote'); return { size: s.offsetWidth + 'x' + s.offsetHeight, over: q.scrollHeight - q.clientHeight }; });
      assert.equal(m.size, size0, `thought ${i}`);
      assert.ok(m.over <= 1, `thought ${i} overflows by ${m.over}px`);
      if (i < 9) await page.click('[data-next]');
    }
    assert.deepEqual(errors, []); await ctx.close();
  });
}

test('quotes stage: the new thought is always visible after the change animation (desktop and phone)', async () => {
  for (const [w, h] of [[1280, 860], [390, 844]]) {
    const { page, ctx, errors } = await open('/quotes', { width: w, height: h });
    await page.waitForFunction(() => window.Motion, null, { timeout: 8000 });
    for (const i of [3, 7, 1]) {
      await page.click(`.qs-dot[data-i="${i}"]`);
      await posIs(page, `${i + 1} / 9`);
      await page.waitForFunction(() => { const q = document.querySelector('.qs-quote'), ws = [...q.querySelectorAll('.w')]; return getComputedStyle(q).opacity === '1' && ws.length > 0 && ws.every(x => getComputedStyle(x).opacity === '1'); }, null, { timeout: 6000 });
    }
    assert.deepEqual(errors, []); await ctx.close();
  }
});

test('quotes stage: changing a filter during the slide-out never leaves the text hidden', async () => {
  const { page, ctx, errors } = await open('/quotes');
  await page.waitForFunction(() => window.Motion, null, { timeout: 8000 });
  await page.evaluate(() => { document.querySelector('[data-next]').click(); [...document.querySelectorAll('.qs-chips button')].find(b => b.textContent === '2021').click(); });
  await page.waitForFunction(() => document.getAnimations().filter(a => a.effect && a.effect.target === document.querySelector('.qs-quote')).every(a => a.playState !== 'running'));
  await posIs(page, '1 / 2');
  assert.equal(await page.locator('.qs-quote').evaluate(q => getComputedStyle(q).opacity), '1');
  await quoteHas(page, 'I know I');
  assert.deepEqual(errors, []); await ctx.close();
});

test('quotes stage: the text still changes if animations never finish (non-rendering view)', async () => {
  const { page, ctx, errors } = await open('/quotes', { init: () => { const orig = Element.prototype.animate; Element.prototype.animate = function () { const a = orig.apply(this, arguments); a.pause(); return a; }; } });
  await page.waitForFunction(() => window.Motion, null, { timeout: 8000 });
  await page.click('[data-next]');
  await quoteHas(page, 'last day of my life');
  assert.deepEqual(errors, []); await ctx.close();
});

test('quotes stage: with reduced motion, Motion is never loaded and the stage still works', async () => {
  const { page, ctx, errors } = await open('/quotes', { reduce: true });
  await page.waitForLoadState('networkidle');
  assert.equal(await page.evaluate(() => !!window.Motion || !!document.querySelector('script[src*="motion-14"]')), false);
  await page.click('[data-next]');
  await posIs(page, '2 / 9'); await quoteHas(page, 'last day of my life');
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

test('quotes stage: a cancelled pointer gesture (e.g. a touch that becomes a scroll) never changes the thought', async () => {
  const { page, ctx, errors } = await open('/quotes');
  await page.evaluate(() => {
    const el = document.querySelector('.qs-quote'), r = el.getBoundingClientRect(), x = r.x + r.width / 2, y = r.y + r.height / 2;
    const ev = (type, dx) => el.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId: 7, pointerType: 'touch', isPrimary: true, clientX: x + dx, clientY: y }));
    ev('pointerdown', 0); ev('pointermove', -200); ev('pointercancel', -200);
  });
  assert.equal(await page.locator('.qs-pos').textContent(), '1 / 9');
  assert.equal(await page.locator('.qs-quote').evaluate(c => c.style.transform), '');
  assert.deepEqual(errors, []); await ctx.close();
});

test('quotes stage: Share sends the thought on the stage, even while the text is still animating', async () => {
  const { page, ctx, errors } = await open('/quotes', { init: () => { window.__shared = []; Object.defineProperty(navigator, 'share', { value: undefined, configurable: true }); Object.defineProperty(navigator, 'clipboard', { value: { writeText: u => { window.__shared.push(u); return Promise.resolve(); } }, configurable: true }); } });
  await page.waitForFunction(() => window.Motion, null, { timeout: 8000 });
  await page.evaluate(() => { document.querySelector('[data-next]').click(); document.querySelector('[data-next]').click(); document.querySelector('[data-qs-share]').click(); });
  await page.waitForFunction(() => window.__shared.length === 1);
  assert.ok((await page.evaluate(() => window.__shared[0])).endsWith(await page.locator('.qs-link').getAttribute('href')));
  await posIs(page, '3 / 9'); await quoteHas(page, 'god singing'); // rapid clicks settle on the latest thought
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

test('motion pass: the book swings from its spine to the cover, gets one light sweep, and tips back on scroll', async () => {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 } });
  const page = await ctx.newPage(); const errors = []; page.on('pageerror', e => errors.push(String(e)));
  await page.route(/challenges\.cloudflare\.com|cloudflareinsights\.com/, r => r.abort());
  // Record the first angle the script paints, so the check does not depend on how long the page takes to load.
  await ctx.addInitScript(() => { const set = CSSStyleDeclaration.prototype.setProperty; CSSStyleDeclaration.prototype.setProperty = function (k, v) { if (k === '--ry' && window.__firstRy === undefined) window.__firstRy = parseFloat(v); return set.apply(this, arguments); }; });
  await page.goto(srv.url + '/');
  await page.waitForFunction(() => window.__firstRy !== undefined);
  assert.ok(await page.evaluate(() => window.__firstRy) > 60, 'starts turned towards the spine');
  await page.waitForFunction(() => Math.abs(parseFloat(getComputedStyle(document.querySelector('[data-book3d] .b3')).getPropertyValue('--ry')) + 18) < 2, null, { timeout: 4000 });
  await page.waitForFunction(() => document.querySelector('[data-book3d]').classList.contains('opened'));
  assert.equal(await page.locator('.b3-sweep').count(), 1);
  await page.waitForTimeout(6000); // past the one-time peek
  const rx = () => page.evaluate(() => parseFloat(getComputedStyle(document.querySelector('[data-book3d] .b3')).getPropertyValue('--rx')) || 0);
  const before = await rx();
  await page.mouse.wheel(0, 300);
  await page.waitForFunction(b => (parseFloat(getComputedStyle(document.querySelector('[data-book3d] .b3')).getPropertyValue('--rx')) || 0) > b + 4, before, { timeout: 4000 });
  assert.deepEqual(errors, []); await ctx.close();
});

test('motion pass: reduced motion gets no opening spin, no sweep, no page transition rule, and full content', async () => {
  const { page, ctx, errors } = await open('/', { reduce: true });
  // No angle is painted (the stylesheet's resting -18deg applies) or, if one is, it is the resting angle.
  const rest = await page.evaluate(() => getComputedStyle(document.querySelector('[data-book3d] .b3')).getPropertyValue('--ry').trim());
  assert.ok(rest === '' || (Number.isFinite(parseFloat(rest)) && Math.abs(parseFloat(rest) + 18) < 1), `resting angle, got "${rest}"`);
  assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('[data-book3d] .b3')).opacity), '1');
  assert.equal(await page.evaluate(() => document.querySelector('[data-book3d]').classList.contains('opened')), false);
  await page.goto(srv.url + '/journey');
  assert.equal(await page.evaluate(() => [...document.querySelectorAll('.tl-when .rc')].every(e => getComputedStyle(e).opacity === '1')), true);
  assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('.tl-tip')).display), 'none');
  assert.deepEqual(errors, []); await ctx.close();
});

test('motion pass: journey years stay readable to assistive tech and the pen tip follows the line', async () => {
  const { page, ctx, errors } = await open('/journey');
  const first = page.locator('.tl-when').first();
  assert.ok((await first.locator('.sr-only').textContent()).length > 3);
  assert.equal(await first.locator('[aria-hidden="true"]').first().textContent(), await first.locator('.sr-only').textContent());
  await page.waitForFunction(() => document.querySelector('.tl-line').classList.contains('has-tip'), null, { timeout: 8000 });
  await scrollThrough(page);
  assert.ok(await page.evaluate(() => parseFloat(document.querySelector('.tl-line').style.getPropertyValue('--p'))) > 0.5);
  assert.equal(await page.evaluate(() => [...document.querySelectorAll('.tl-ch.is-on .tl-when .rc')].slice(0, 4).every(e => getComputedStyle(e).opacity === '1')), true);
  assert.deepEqual(errors, []); await ctx.close();
});

test('motion pass: only the year digits that change are replaced on the thoughts stage; project cards trace in teal', async () => {
  const { page, ctx, errors } = await open('/quotes');
  await page.waitForFunction(() => window.Motion, null, { timeout: 8000 });
  await page.locator('.qs-stage').focus(); await page.keyboard.press('End'); await posIs(page, '9 / 9');
  assert.equal(await page.locator('.qs-year').textContent(), '2023');
  assert.equal(await page.locator('.qs-year .yd').count(), 4);
  await page.goto(srv.url + '/developer');
  const card = page.locator('a.card').first(); await card.scrollIntoViewIfNeeded(); await card.hover();
  await page.waitForFunction(() => getComputedStyle(document.querySelector('a.card'), '::before').getPropertyValue('--trace').trim() === '360deg', null, { timeout: 4000 });
  assert.deepEqual(errors, []); await ctx.close();
});

test('motion pass: book page tagline is large, complete and visible; mode switch still wipes', async () => {
  const { page, ctx, errors } = await open('/book');
  const t = page.locator('.tagline-moment');
  assert.equal((await t.textContent()).replace(/\s+/g, ' ').trim(), "Some men spend a lifetime learning it's okay to feel.");
  await page.waitForFunction(() => [...document.querySelectorAll('.tagline-moment .w')].every(e => getComputedStyle(e).opacity === '1'), null, { timeout: 6000 });
  assert.ok(parseFloat(await t.evaluate(e => getComputedStyle(e).fontSize)) >= 25);
  assert.deepEqual(errors, []); await ctx.close();
});

test('motion pass: a slow site script never blocks the page from painting, and the book still appears', async () => {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 } });
  const page = await ctx.newPage();
  await page.route(/challenges\.cloudflare\.com|cloudflareinsights\.com/, r => r.abort());
  let release; const held = new Promise(r => { release = r; });
  await page.route(/\/assets\/site\.js/, async r => { await held; await r.continue(); });
  await page.goto(srv.url + '/', { waitUntil: 'commit' });
  assert.equal(await page.locator('script[blocking]').count(), 0);
  await page.locator('h1').waitFor({ state: 'visible', timeout: 4000 });
  await page.waitForFunction(() => [...document.querySelectorAll('h1 .w')].every(e => getComputedStyle(e).opacity === '1'), null, { timeout: 5000 });
  assert.equal(await page.evaluate(() => document.querySelector('[data-book3d]').classList.contains('live')), false);
  await page.waitForFunction(() => getComputedStyle(document.querySelector('[data-book3d] .b3')).opacity === '1', null, { timeout: 5000 });
  release();
  await page.waitForFunction(() => document.querySelector('[data-book3d]').classList.contains('live'), null, { timeout: 5000 });
  await page.waitForFunction(() => getComputedStyle(document.querySelector('[data-book3d] .b3')).opacity === '1', null, { timeout: 5000 });
  await ctx.close();
});

test('motion pass: the opening turn plays after a reload and when arriving from a page without a book, not when the book glides in', async () => {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 } });
  await ctx.addInitScript(() => { window.__firstRy = undefined; const set = CSSStyleDeclaration.prototype.setProperty; CSSStyleDeclaration.prototype.setProperty = function (k, v) { if (k === '--ry' && window.__firstRy === undefined) window.__firstRy = parseFloat(v); return set.apply(this, arguments); }; });
  const page = await ctx.newPage(); const errors = [];
  // Chromium sometimes aborts a cross-page view transition on quick clicks, even with site.js blocked entirely; the page
  // still changes, just without the glide. That browser message is not a site error, so only it is ignored here.
  page.on('pageerror', e => { if (!/Transition was aborted because of invalid state/.test(String(e))) errors.push(String(e)); });
  await page.route(/challenges\.cloudflare\.com|cloudflareinsights\.com/, r => r.abort());
  const firstRy = async () => { await page.waitForFunction(() => window.__firstRy !== undefined, null, { timeout: 5000 }); return page.evaluate(() => window.__firstRy); };
  // from a page without a book (same-origin referrer): plays
  await page.goto(srv.url + '/about');
  await Promise.all([page.waitForURL(u => new URL(u).pathname === '/'), page.click('header a.brand')]);
  assert.ok(await firstRy() > 60, 'plays when arriving from /about');
  // from the book page: the book glides across, so the turn is skipped
  await page.goto(srv.url + '/book'); await page.waitForTimeout(500);
  await Promise.all([page.waitForURL(u => new URL(u).pathname === '/'), page.click('header a.brand')]);
  assert.ok(Math.abs(await firstRy() + 18) < 3, 'skipped when the book glides in from /book');
  // book -> a page without a book -> home, all within a few seconds: the marker from /book must not carry over
  await page.goto(srv.url + '/book'); await page.waitForTimeout(500);
  await page.locator('.nav-explore summary').click();
  await Promise.all([page.waitForURL(u => new URL(u).pathname === '/about'), page.click('header a[href="/about"]')]);
  await Promise.all([page.waitForURL(u => new URL(u).pathname === '/'), page.click('header a.brand')]);
  assert.ok(await firstRy() > 60, 'plays after /book -> /about -> /');
  // a reload of that page (referrer still same-origin): plays
  await page.reload();
  assert.ok(await firstRy() > 60, 'plays after a reload');
  assert.deepEqual(errors, []); await ctx.close();
});

test('hero: scrolling opens the 3D book to the tagline page, scrolling back closes it and it turns again', async () => {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage(); const errors = []; page.on('pageerror', e => errors.push(String(e)));
  await page.route(/challenges\.cloudflare\.com|cloudflareinsights\.com/, r => r.abort());
  await page.goto(srv.url + '/'); await page.waitForTimeout(2600);
  const state = () => page.evaluate(() => { const el = document.querySelector('[data-book3d]'), b = el.querySelector('.b3');
    return { open: parseFloat(b.style.getPropertyValue('--open')) || 0, cls: el.classList.contains('is-open'), pw: parseFloat(el.style.getPropertyValue('--pw')) || 0,
      pinned: getComputedStyle(document.querySelector('[data-hero-pin]')).getPropertyValue('--pinned').trim(), top: Math.round(document.querySelector('#home').getBoundingClientRect().top) }; });
  let s = await state(); assert.equal(s.pinned, '1'); assert.equal(s.open, 0); assert.equal(s.cls, false);
  await page.evaluate(() => scrollTo(0, 700));
  await page.waitForFunction(() => parseFloat(document.querySelector('.b3').style.getPropertyValue('--open')) > 160, null, { timeout: 4000 });
  s = await state(); assert.equal(s.cls, true); assert.ok(s.pw > 0.98); assert.equal(s.top, 0, 'the hero stays in place while the book opens');
  // the tagline is on the open page, every word shown
  assert.equal((await page.locator('.b3-pg').textContent()).replace(/\s+/g, ' ').trim(), "Some men spend a lifetime learning it's okay to feel.");
  await page.waitForFunction(() => [...document.querySelectorAll('.b3-pg span')].every(e => getComputedStyle(e).opacity === '1'), null, { timeout: 4000 });
  assert.ok(await page.evaluate(() => [...document.querySelectorAll('.b3-pg span')].every(e => getComputedStyle(e).opacity === '1')));
  // while open, assistive tech is told turning is unavailable, even after the pointer leaves the hero
  assert.equal(await page.locator('.b3').getAttribute('aria-disabled'), 'true');
  await page.mouse.move(700, 450); await page.mouse.move(700, 5);
  assert.match(await page.locator('.b3').getAttribute('aria-label'), /open/);
  // an open book is not turned by a tap
  const pressed = await page.locator('.b3').getAttribute('aria-pressed'); await page.locator('.b3').click({ force: true }); await page.waitForTimeout(300);
  assert.equal(await page.locator('.b3').getAttribute('aria-pressed'), pressed);
  // scrolling past the hero releases it; the page carries on
  await page.evaluate(() => scrollTo(0, 2200)); await page.waitForTimeout(300);
  assert.ok((await state()).top < -100);
  // back to the top: the book closes and turns on tap again
  await page.evaluate(() => scrollTo(0, 0));
  await page.waitForFunction(() => !document.querySelector('[data-book3d]').classList.contains('is-open'), null, { timeout: 4000 });
  assert.equal((await state()).open, 0);
  assert.equal(await page.locator('.b3').getAttribute('aria-disabled'), null);
  assert.equal(await page.locator('.b3').getAttribute('aria-label'), 'Turn the book over to see the back cover');
  await page.locator('.b3').click({ force: true }); await page.waitForFunction(() => document.querySelector('.b3').getAttribute('aria-pressed') === 'true');
  assert.deepEqual(errors, []); await ctx.close();
});

test('hero: with reduced motion nothing is pinned or opened, and the hero is a normal section', async () => {
  const { page, ctx, errors } = await open('/', { reduce: true, width: 1440, height: 900 });
  const r = await page.evaluate(() => ({ pinned: getComputedStyle(document.querySelector('[data-hero-pin]')).getPropertyValue('--pinned').trim(), pos: getComputedStyle(document.querySelector('#home')).position }));
  assert.deepEqual(r, { pinned: '0', pos: 'static' });
  await page.evaluate(() => scrollTo(0, 500)); await page.waitForTimeout(300);
  assert.equal(await page.evaluate(() => document.querySelector('[data-book3d]').classList.contains('is-open')), false);
  assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('.b3-motes')).display), 'none');
  assert.deepEqual(errors, []); await ctx.close();
});

test('footer: author footer has its columns and the cover; the cover comes down from the sign-up card; developer footer has no book', async () => {
  const { page, ctx, errors } = await open('/', { width: 1440, height: 900 });
  const f = page.locator('footer.site-footer');
  for (const h of ['Read', 'About me', 'Connect']) assert.equal(await f.locator('.foot-h', { hasText: h }).count(), 1);
  assert.equal(await f.locator('a.foot-book[href="/book"] img[alt]').count(), 1);
  const ty = () => page.evaluate(() => new DOMMatrix(getComputedStyle(document.querySelector('.foot-book')).transform).m42);
  if (await page.evaluate(() => CSS.supports('animation-timeline: view()'))) {
    await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight - innerHeight - 450)); await page.waitForTimeout(400);
    assert.ok(await ty() < -100, 'starts up over the sign-up card');
    await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight)); await page.waitForTimeout(400);
    assert.ok(Math.abs(await ty()) < 1, 'rests in the footer');
  }
  await page.goto(srv.url + '/developer');
  assert.equal(await page.locator('footer .foot-book').count(), 0);
  assert.equal(await page.locator('footer .foot-h', { hasText: 'Work' }).count(), 1);
  assert.deepEqual(errors, []); await ctx.close();
});

test('footer: on a phone the name, columns and cover stack without overlapping', async () => {
  const { page, ctx, errors } = await open('/', { width: 390, height: 844 });
  const boxes = await page.evaluate(() => ['.foot-sign', '.foot-cols', '.foot-book', '.foot-base'].map(s => { const r = document.querySelector(s).getBoundingClientRect(); return { top: r.top, bottom: r.bottom, right: r.right }; }));
  for (let i = 1; i < boxes.length; i++) assert.ok(boxes[i].top >= boxes[i - 1].bottom - 1, `block ${i} starts below block ${i - 1}`);
  assert.ok(boxes.every(b => b.right <= 390), 'nothing runs off the screen');
  assert.deepEqual(errors, []); await ctx.close();
});

test('hero: a drag that is still going when the book opens ends, and the open book shows its front', async () => {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage(); const errors = []; page.on('pageerror', e => errors.push(String(e)));
  await page.route(/challenges\.cloudflare\.com|cloudflareinsights\.com/, r => r.abort());
  await page.goto(srv.url + '/');
  await page.waitForFunction(() => document.querySelector('[data-book3d]').classList.contains('opened') && Math.abs(parseFloat(document.querySelector('.b3').style.getPropertyValue('--ry')) + 18) < 1, null, { timeout: 6000 });
  const box = await page.locator('.b3').boundingBox(), y = box.y + box.height / 2;
  await page.mouse.move(box.x + box.width * 0.8, y); await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.8 - 200, y, { steps: 8 }); // turned well past the middle
  await page.evaluate(() => scrollTo(0, 700));
  await page.waitForFunction(() => parseFloat(document.querySelector('.b3').style.getPropertyValue('--open')) > 160, null, { timeout: 4000 });
  await page.mouse.move(box.x + box.width * 0.8 - 260, y, { steps: 3 }); await page.mouse.up();
  await page.waitForFunction(() => { const r = ((parseFloat(document.querySelector('.b3').style.getPropertyValue('--ry')) % 360) + 360) % 360; return r < 3 || r > 357; }, null, { timeout: 4000 }).catch(() => {});
  assert.equal(await page.locator('.b3').getAttribute('aria-pressed'), 'false', 'front cover, not the back');
  const ry = await page.evaluate(() => parseFloat(document.querySelector('.b3').style.getPropertyValue('--ry')));
  assert.ok(Math.abs(((ry % 360) + 360) % 360) < 3 || Math.abs(((ry % 360) + 360) % 360 - 360) < 3, `faces the reader, got ${ry}`);
  assert.deepEqual(errors, []); await ctx.close();
});

test('footer: the cover waits in the vertical middle of the sign-up card with a dark caption, then rests in the footer', async () => {
  const { page, ctx, errors } = await open('/', { width: 1440, height: 900 });
  if (await page.evaluate(() => CSS.supports('animation-timeline: view()'))) {
    await page.waitForFunction(() => document.querySelector('.foot-book').style.getPropertyValue('--hy') !== '');
    await page.evaluate(() => document.querySelector('#newsletter .cta-band').scrollIntoView({ block: 'center' }));
    await page.waitForFunction(() => { const c = document.querySelector('#newsletter .cta-band').getBoundingClientRect(), b = document.querySelector('.foot-book').getBoundingClientRect();
      return Math.abs((c.top + c.height / 2) - (b.top + b.height / 2)) < 24 && b.right < c.right && b.top > c.top && b.bottom < c.bottom; }, null, { timeout: 4000 });
    const ink = await page.evaluate(() => { const probe = document.createElement('i'); probe.style.color = 'var(--accent-ink)'; document.querySelector('.cta-band').append(probe); const v = getComputedStyle(probe).color; probe.remove(); return v; });
    assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('.foot-book-cap')).color), ink, 'caption is dark on the gold card');
    assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('.foot-more')).color), ink);
    await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
    await page.waitForFunction(() => Math.abs(new DOMMatrix(getComputedStyle(document.querySelector('.foot-book')).transform).m42) < 1, null, { timeout: 4000 });
    assert.notEqual(await page.evaluate(() => getComputedStyle(document.querySelector('.foot-book-cap')).color), ink);
  }
  assert.deepEqual(errors, []); await ctx.close();
});

test('footer: the lamp is lit and fog drifts behind the links; reduced motion holds it still; developer footer has no scene', async () => {
  const { page, ctx, errors } = await open('/', { width: 1440, height: 900 });
  assert.equal(await page.locator('.foot-scene[aria-hidden="true"] .fl-light').count(), 1);
  const s = await page.evaluate(() => ({ fog: getComputedStyle(document.querySelector('.foot-fog i')).animationName, pe: getComputedStyle(document.querySelector('.foot-scene')).pointerEvents }));
  await page.locator('.foot-cols a').first().scrollIntoViewIfNeeded();
  await page.waitForFunction(() => { const a = document.querySelector('.foot-cols a').getBoundingClientRect(), e = document.elementFromPoint(a.left + 3, a.top + 3); return e && e.tagName === 'A'; }, null, { timeout: 4000 });
  s.over = 'A';
  assert.match(s.fog, /fogdrift/); assert.equal(s.pe, 'none'); assert.equal(s.over, 'A', 'links stay clickable above the scene');
  await ctx.close();
  const r = await open('/', { reduce: true, width: 1440, height: 900 });
  assert.equal(await r.page.evaluate(() => getComputedStyle(document.querySelector('.foot-fog i')).animationName), 'none');
  await r.page.goto(srv.url + '/developer');
  assert.equal(await r.page.locator('.foot-scene').count(), 0);
  assert.deepEqual(errors.concat(r.errors), []); await r.ctx.close();
});

test('performance: looping animations pause while off-screen and resume in view; the light specks exist only while the book is open', async () => {
  const { page, ctx, errors } = await open('/', { width: 1440, height: 900 });
  const loops = () => page.evaluate(() => { const vis = e => { const r = e.getBoundingClientRect(); return r.bottom > 0 && r.top < innerHeight; };
    const as = document.getAnimations().filter(a => a.playState === 'running' && a.effect.getComputedTiming().iterations === Infinity && a.timeline === document.timeline);
    return { on: as.filter(a => vis(a.effect.target)).length, off: as.filter(a => !vis(a.effect.target)).map(a => a.animationName) }; });
  await page.waitForFunction(() => document.querySelector('.foot-scene').classList.contains('idle'));
  let l = await loops(); assert.deepEqual(l.off, [], 'nothing loops off-screen at the top'); assert.ok(l.on >= 1, 'the book still floats');
  assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('.b3-motes')).display), 'none');
  await page.evaluate(() => scrollTo(0, 700));
  await page.waitForFunction(() => getComputedStyle(document.querySelector('.b3-motes')).display !== 'none', null, { timeout: 4000 });
  await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
  await page.waitForFunction(() => !document.querySelector('.foot-scene').classList.contains('idle') && document.querySelector('[data-book3d]').classList.contains('idle'), null, { timeout: 4000 });
  l = await loops(); assert.deepEqual(l.off, [], 'nothing loops off-screen at the bottom'); assert.ok(l.on >= 5, 'fog and lamp run in view');
  assert.equal(await page.evaluate(() => { const c = getComputedStyle(document.querySelector('.foot-fog')); return c.maskImage || c.webkitMaskImage || 'none'; }), 'none', 'no mask on the fog container');
  assert.deepEqual(errors, []); await ctx.close();
});

test('journey: the once-a-second fallback check stops when every chapter is revealed', async () => {
  const { page, ctx, errors } = await open('/journey', { init: () => {
    window.IntersectionObserver = function () { return { observe() {}, unobserve() {}, disconnect() {}, takeRecords() { return []; } }; };
    const live = window.__everySecond = new Set(), si = window.setInterval, ci = window.clearInterval;
    window.setInterval = function (fn, ms) { const id = si.apply(this, arguments); if (ms === 1000) live.add(id); return id; };
    window.clearInterval = function (id) { live.delete(id); return ci.apply(this, arguments); };
  } });
  await page.waitForFunction(() => window.Motion, null, { timeout: 8000 });
  assert.equal(await page.evaluate(() => window.__everySecond.size), 1, 'running while chapters are pending');
  const n = await page.locator('.tl-body, .tl-media').count();
  for (let i = 0; i < n; i++) {
    await page.evaluate(k => document.querySelectorAll('.tl-body, .tl-media')[k].scrollIntoView({ block: 'center' }), i);
    await page.waitForFunction(k => parseFloat(getComputedStyle(document.querySelectorAll('.tl-body, .tl-media')[k]).opacity) > 0.95, i, { timeout: 5000 });
  }
  await page.waitForFunction(() => window.__everySecond.size === 0, null, { timeout: 5000 });
  assert.deepEqual(errors, []); await ctx.close();
});


async function signInAdmin(ctx) {
  const key = crypto.createHmac('sha256', ADMIN_SECRET).update('admin-session-v1').digest();
  const body = Buffer.from(JSON.stringify({ e: 'author@aakashpriyadarshi.com', x: Date.now() + 3600e3, k: 's' })).toString('base64url');
  await ctx.addCookies([{ name: 'ap_admin', value: body + '.' + crypto.createHmac('sha256', key).update(body).digest('base64url'), url: srv.url }]);
}

test('apps navigation, product details, and FAQs work at mobile, tablet and desktop widths', async () => {
  for (const width of [390, 768, 1440]) {
    const { page, ctx, errors } = await open('/', { width, reduce: true });
    try {
      const menu = page.getByRole('button', { name: 'Open menu' });
      if (await menu.isVisible()) await menu.click();
      await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Apps', exact: true }).click();
      await page.waitForURL('**/apps');
      await page.evaluate(() => document.querySelector('.app-product-visual').scrollIntoView({ block: 'center' }));
      await page.waitForFunction(() => {
        const image = document.querySelector('.app-product-image');
        return image?.complete && image.naturalWidth > 0;
      });
      const productImage = await page.locator('.app-product-image').evaluate(image => {
        const rect = image.getBoundingClientRect();
        const frame = image.parentElement.getBoundingClientRect();
        return {
          fit: getComputedStyle(image).objectFit,
          width: rect.width,
          height: rect.height,
          frameWidth: frame.width,
          frameHeight: frame.height,
          ratio: rect.width / rect.height,
          sourceRatio: image.naturalWidth / image.naturalHeight
        };
      });
      assert.equal(productImage.fit, 'contain');
      assert.equal(await page.locator('.app-product-caption').innerText(), 'A real screen from the DearYou Android app.');
      assert.ok(productImage.width <= productImage.frameWidth + 1 && productImage.height <= productImage.frameHeight + 1, `the complete screenshot fits inside its frame (image ${productImage.width}x${productImage.height}, frame ${productImage.frameWidth}x${productImage.frameHeight})`);
      assert.ok(Math.abs(productImage.ratio - productImage.sourceRatio) < 0.08, 'the catalogue preserves the screenshot proportions');
      await page.getByRole('link', { name: 'Explore DearYou' }).click();
      await page.waitForURL('**/apps/dearyou');
      const faq = page.getByText('Will it work on my Android lock screen?', { exact: true });
      await faq.focus();
      await page.keyboard.press('Enter');
      assert.equal(await faq.locator('..').getAttribute('open'), '');
      assert.equal(await page.locator('.app-wallpaper-grid figure').count(), 4);
      assert.deepEqual(await page.locator('.app-wallpaper-grid .app-screen-image').evaluateAll(images => images.map(image => new URL(image.src).pathname)), [
        '/assets/img/apps/dearyou-screen-today.png',
        '/assets/img/apps/dearyou-screen-wallpapers.png',
        '/assets/img/apps/dearyou-screen-journey.png',
        '/assets/img/apps/dearyou-screen-circle.png'
      ]);
      assert.ok(await page.locator('.app-back, .app-resource-links a').evaluateAll(links => links.every(link => link.getBoundingClientRect().height >= 24)));
      assert.equal(await page.locator('.app-device').first().evaluate(el => getComputedStyle(el).animationName), 'none');
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      const storeLinks = page.getByRole('link', { name: 'View on Google Play' });
      assert.equal(await storeLinks.count(), 2);
      assert.ok(await storeLinks.evaluateAll(links => links.every(link => link.getAttribute('href') === 'https://play.google.com/store/apps/details?id=com.fiftycentapps.dearyou')));
      assert.deepEqual(errors, []);
    } finally { await ctx.close(); }
  }
});

test('DearYou Google Play link remains available in light and dark colour schemes', async () => {
  const mocks = await startMocks();
  let app;
  try {
    app = await startServer({ DATA_DIR: '', KIT_API_KEY: 'test-kit', KIT_API_BASE: mocks.base + '/kit',
      KIT_DEARYOU_FORM_ID: '80001', KIT_TAGS: JSON.stringify({ dearyou_release: 80002 }),
      RESEND_API_KEY: 'test-resend', RESEND_API_BASE: mocks.base + '/resend' });
    for (const colorScheme of ['light', 'dark']) {
      const page = await browser.newPage({ colorScheme, reducedMotion: 'reduce' });
      try {
        await page.route('https://challenges.cloudflare.com/**', r => r.abort());
        await page.route('https://static.cloudflareinsights.com/**', r => r.abort());
        await page.goto(app.url + '/apps/dearyou');
        const links = page.getByRole('link', { name: 'View on Google Play' });
        assert.equal(await links.count(), 2);
        assert.ok(await links.evaluateAll(items => items.every(link => link.getAttribute('href') === 'https://play.google.com/store/apps/details?id=com.fiftycentapps.dearyou')));
        assert.equal(await page.locator('[data-signup="dearyou"]').count(), 0);
        assert.equal(await page.getByRole('heading', { name: 'DearYou is available' }).count(), 1);
      } finally { await page.close(); }
    }
  } finally { await app?.stop(); await mocks.close(); }
});

test('public navigation reflects the admin session after returning to the page', async () => {
  const { page, ctx, errors } = await open('/', { width: 1301, reduce: true });
  try {
    const link = page.locator('.nav-signin');
    assert.equal(await link.getAttribute('href'), '/login');
    await signInAdmin(ctx);
    await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })));
    await page.getByRole('link', { name: 'Admin dashboard' }).waitFor();
    assert.equal(await link.getAttribute('href'), '/admin');
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    assert.ok(await page.locator('.nav').evaluate(nav => nav.scrollWidth <= nav.clientWidth));
    await page.setViewportSize({ width: 1024, height: 760 });
    assert.ok(await page.locator('.nav').evaluate(nav => nav.scrollWidth <= nav.clientWidth));
    await link.click();
    await page.waitForURL(srv.url + '/admin');
    await page.getByText(/Signed in as/).waitFor();
    await page.goto(srv.url + '/book');
    await page.getByRole('link', { name: 'Admin dashboard' }).waitFor();
    await ctx.clearCookies();
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await page.getByRole('link', { name: 'Sign in' }).waitFor();
    assert.equal(await link.getAttribute('href'), '/login');
    assert.deepEqual(errors, []);
  } finally { await ctx.close(); }
});

test('admin signature maker: live preview, presets, safe output, and copying a signature Gmail can paste', async () => {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, permissions: ['clipboard-read', 'clipboard-write'] });
  await signInAdmin(ctx);
  const page = await ctx.newPage(); const errors = []; page.on('pageerror', e => errors.push(String(e)));
  await page.goto(srv.url + '/admin/signature');
  const pv = page.locator('[data-sig-preview]');
  await pv.locator('table').waitFor();
  assert.match(await pv.innerText(), /Aakash Priyadarshi[\s\S]*Author of A Happy Man Who Didn't Cry[\s\S]*Instagram/);
  const photo = await pv.locator('img').getAttribute('src');
  assert.match(photo, /^https:\/\/aakashpriyadarshi\.com\/assets\/img\/email-signature\.jpg\?v=mail-[a-f0-9]{8}$/);
  await page.click('[data-copy=rich]');
  await page.waitForFunction(() => /Copied/.test(document.querySelector('[data-sig-status]').textContent));
  const copiedPhoto = await page.evaluate(async () => {
    const [item] = await navigator.clipboard.read();
    const html = await (await item.getType('text/html')).text();
    return new DOMParser().parseFromString(html, 'text/html').querySelector('img').getAttribute('src');
  });
  assert.equal(copiedPhoto, photo);
  await page.fill('input[name=name]', 'Aakash <img src=x onerror=alert(1)>');
  assert.equal(await pv.locator('img').count(), 1, 'typed HTML is shown as text, never run');
  assert.match(await pv.innerText(), /Aakash <img src=x onerror=alert\(1\)>/);
  await page.click('[data-preset=developer]');
  assert.match(await pv.innerText(), /AI engineer[\s\S]*GitHub/); assert.doesNotMatch(await pv.innerText(), /Instagram/);
  await page.check('input[name=photo][value=none]'); assert.equal(await pv.locator('img').count(), 0);
  await page.click('[data-copy=rich]');
  await page.waitForFunction(() => /Copied/.test(document.querySelector('[data-sig-status]').textContent));
  const html = await page.evaluate(async () => { const items = await navigator.clipboard.read(); return items[0].types.includes('text/html') ? (await items[0].getType('text/html')).text() : ''; });
  assert.match(html, /^<table[^>]*role="presentation"/); assert.match(html, /AI engineer/);
  await page.reload(); await pv.locator('table').waitFor();
  assert.match(await pv.innerText(), /AI engineer/, 'the last signature is remembered on this device');
  assert.deepEqual(errors, []); await ctx.close();
});

test('partner sign-in: the portrait and application link are visible, the layout fits, and all form states work', async () => {
  for (const viewport of [{ width: 1280, height: 860 }, { width: 375, height: 740 }]) {
    const ctx = await browser.newContext({ viewport });
    const page = await ctx.newPage(); const errors = []; page.on('pageerror', e => errors.push(String(e)));
    await page.route(/challenges\.cloudflare\.com|cloudflareinsights\.com/, r => r.abort()); // no third-party calls in tests
    await page.goto(srv.url + '/login');
    const shell = page.locator('.auth-shell');
    await shell.waitFor();
    await page.locator('.auth-brand img').evaluate(image => image.decode());
    assert.match(await page.locator('.auth-brand img').getAttribute('src'), /author-portrait-seal\.webp/);
    assert.equal(await page.getByRole('link', { name: 'Apply to join' }).getAttribute('href'), '/partners');
    const box = await shell.boundingBox();
    assert.ok(Math.abs(box.x + box.width / 2 - viewport.width / 2) < 3, 'sign-in is centred');
    assert.ok(box.y >= 0 && box.y + box.height <= viewport.height, 'the default form fits on screen');
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, 'no sideways scroll');
    assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('.auth-title')).fontFamily.split(',')[0].replace(/"/g, '')), 'Fraunces');
    assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('.auth-btn')).backgroundColor), 'rgb(242, 179, 91)');
    const shots = process.env.AUTH_SHOTS || '/tmp';
    await page.screenshot({ path: `${shots}/login-${viewport.width}.png` });
    await page.fill('#adm-email', 'not an email'); await page.click('[data-adm-login] .auth-btn');
    await page.waitForFunction(() => document.querySelector('[data-adm-login] .form-status').dataset.state === 'error');
    await page.fill('#adm-email', 'someone@example.com'); await page.fill('#adm-pw', 'a wrong password');
    await page.getByRole('button', { name: 'Show password' }).click();
    assert.equal(await page.locator('#adm-pw').getAttribute('type'), 'text');
    await page.getByRole('button', { name: 'Hide password' }).click();
    assert.equal(await page.locator('#adm-pw').getAttribute('type'), 'password');
    await page.click('[data-adm-login] .auth-btn');
    await page.waitForFunction(() => /match|set up|right now|attempts/i.test(document.querySelector('[data-adm-login] .form-status').textContent), null, { timeout: 8000 });
    assert.equal(await page.locator('[data-adm-login] .auth-btn').textContent(), 'Sign in', 'button label restored');
    // Getting a code uses the same email across the setup steps.
    await page.getByRole('button', { name: 'Set or reset your password' }).click();
    assert.equal(await page.locator('[data-adm-code]').isVisible(), true); assert.equal(await page.locator('[data-adm-login]').isVisible(), false);
    assert.equal(await page.inputValue('#adm-code-email'), 'someone@example.com');
    assert.equal(await page.locator('[data-auth-title]').innerText(), 'Get a code');
    await page.click('[data-adm-code] [data-auth-go="have-code"]');
    assert.equal(await page.locator('[data-adm-setpw]').isVisible(), true); assert.equal(await page.inputValue('#adm-set-email'), 'someone@example.com');
    assert.match(await page.locator('[data-auth-title]').innerText(), /Set your password/);
    if (process.env.AUTH_SHOTS) await page.screenshot({ path: `${shots}/login-setup-${viewport.width}.png`, fullPage: true });
    await page.fill('#adm-set-code', '12'); await page.click('[data-adm-setpw] .auth-btn');
    assert.match(await page.locator('[data-adm-setpw] .form-status').innerText(), /6-digit code/);
    await page.click('[data-adm-setpw] [data-auth-go="login"]');
    assert.equal(await page.locator('[data-adm-login]').isVisible(), true);
    assert.deepEqual(errors, []); await ctx.close();
  }
});
