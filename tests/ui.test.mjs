// Browser tests with Playwright against the real server (development mode, mocked Kit and Resend).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
import { startMocks, startServer, build, ROOT } from './helpers.mjs';

let mocks, srv, browser;
const allow = new Set(JSON.parse('[' + fs.readFileSync(path.join(ROOT, 'src/server.mjs'), 'utf8').match(/const EVENTS = new Set\(\[([\s\S]*?)\]\)/)[1].replace(/'/g, '"') + ']'));
before(async () => {
  build();
  mocks = await startMocks();
  srv = await startServer({ KIT_API_KEY: 'k', KIT_API_BASE: mocks.base + '/kit', RESEND_API_KEY: 'r', RESEND_API_BASE: mocks.base + '/resend' });
  browser = await chromium.launch();
});
after(async () => { await browser?.close(); await srv?.stop(); await mocks?.close(); });

// Analytics are sent with navigator.sendBeacon, which is asynchronous: wait for the request rather than assuming it has landed.
async function sawEvents(events, ...names) {
  for (let i = 0; i < 50 && !names.every(n => events.includes(n)); i++) await new Promise(r => setTimeout(r, 100));
  return names.every(n => events.includes(n));
}
async function open(pathname, opts = {}) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 }, ...opts });
  const page = await ctx.newPage();
  const events = [], errors = [];
  page.on('pageerror', e => errors.push(String(e)));
  page.on('request', r => { if (r.url().endsWith('/api/event')) { try { events.push(JSON.parse(r.postData()).name); } catch {} } });
  await page.route(/challenges\.cloudflare\.com|cloudflareinsights\.com/, r => r.abort()); // no third-party calls in tests
  await page.goto(srv.url + pathname);
  return { page, ctx, events, errors };
}

test('the New Year page turns on phones, can be skipped and can be replayed', async () => {
  const ctx = await browser.newContext({ viewport: { width: 360, height: 800 }, hasTouch: true, isMobile: true, timezoneId: 'Asia/Kolkata' });
  const page = await ctx.newPage();
  try {
    await page.route(/challenges\.cloudflare\.com|cloudflareinsights\.com/, r => r.abort());
    await page.clock.install({ time: new Date('2026-12-31T15:59:00Z') });
    await page.clock.pauseAt(new Date('2026-12-31T16:00:00Z'));
    await page.goto(srv.url);
    const announcement = page.locator('[data-new-year]');
    if (BOOK.releaseDateISO !== '2027-01-05') {
      assert.equal(await announcement.count(), 0);
      return;
    }
    if (BOOK.launchConfirmed) {
      assert.ok(await announcement.isHidden());
      return;
    }
    assert.ok(await announcement.isVisible());
    assert.match(await announcement.locator('time').innerText(), /5 January 2027/);
    assert.ok(await announcement.evaluate(el => el.classList.contains('new-year-turning')));
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 360);
    const animations = await announcement.evaluate(el => el.getAnimations({ subtree: true }).map(a => a.animationName));
    for (const name of ['new-year-page', 'new-year-digit', 'new-year-comet', 'new-year-spark']) assert.ok(animations.includes(name), name);
    await announcement.getByRole('button', { name: 'Skip animation' }).tap();
    assert.ok(await announcement.locator('.new-year-greeting').isVisible());
    assert.equal(await announcement.evaluate(el => el.getAnimations({ subtree: true }).length), 0);
    await page.reload();
    const replay = announcement.getByRole('button', { name: 'Replay animation' });
    assert.ok(await replay.isVisible());
    await replay.focus();
    await page.keyboard.press('Enter');
    const skip = announcement.getByRole('button', { name: 'Skip animation' });
    assert.ok(await skip.evaluate(el => el === document.activeElement));
    assert.ok(await announcement.evaluate(el => el.classList.contains('new-year-playing') && el.classList.contains('new-year-turning')));
    await page.keyboard.press('Enter');
    assert.ok(await replay.evaluate(el => el === document.activeElement));
    await page.keyboard.press('Enter');
    await page.clock.fastForward(4500);
    assert.ok(await replay.isVisible());
    assert.equal(await announcement.evaluate(el => el.getAnimations({ subtree: true }).length), 0);
  } finally { await ctx.close(); }
});

test('the second New Year firework stays inside the card at phone and tablet widths', async t => {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, timezoneId: 'Asia/Kolkata' });
  const page = await ctx.newPage();
  try {
    await page.route(/challenges\.cloudflare\.com|cloudflareinsights\.com/, r => r.abort());
    await page.clock.install({ time: new Date('2027-01-02T11:59:00Z') });
    await page.clock.pauseAt(new Date('2027-01-02T12:00:00Z'));
    await page.goto(srv.url);
    const announcement = page.locator('[data-new-year]');
    if (BOOK.releaseDateISO !== '2027-01-05' || BOOK.launchConfirmed) return t.skip('seasonal announcement not active');
    const hasVisibleFrame = await announcement.evaluate(el => {
      const firework = el.querySelector('.new-year-firework + .new-year-firework');
      const animation = firework.getAnimations().find(candidate => candidate.animationName === 'new-year-spark');
      if (!animation) return false;
      animation.pause();
      animation.currentTime = 3200;
      return firework.getBoundingClientRect().width > 0;
    });
    assert.ok(hasVisibleFrame);
    for (const width of [390, 768, 1023]) {
      await page.setViewportSize({ width, height: 844 });
      const bounds = await announcement.evaluate(el => {
        const card = el.getBoundingClientRect();
        const firework = el.querySelector('.new-year-firework + .new-year-firework').getBoundingClientRect();
        return { cardLeft: card.left, cardRight: card.right, fireworkLeft: firework.left, fireworkRight: firework.right };
      });
      assert.ok(bounds.fireworkLeft >= bounds.cardLeft + 2, width + 'px viewport: left burst inset');
      assert.ok(bounds.fireworkRight <= bounds.cardRight - 2, width + 'px viewport: right burst inset');
    }
  } finally { await ctx.close(); }
});

test('rapid Skip and Replay clicks restart the page turn from the beginning', async t => {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, timezoneId: 'Asia/Kolkata' });
  const page = await ctx.newPage();
  try {
    await page.route(/challenges\.cloudflare\.com|cloudflareinsights\.com/, r => r.abort());
    await page.clock.install({ time: new Date('2026-12-31T15:59:00Z') });
    await page.clock.pauseAt(new Date('2026-12-31T16:00:00Z'));
    await page.goto(srv.url);
    const announcement = page.locator('[data-new-year]');
    if (BOOK.releaseDateISO !== '2027-01-05' || BOOK.launchConfirmed) return t.skip('seasonal announcement not active');
    const restarted = await page.evaluate(() => {
      const announcement = document.querySelector('[data-new-year]');
      const control = document.querySelector('.new-year-control');
      const before = announcement.getAnimations({ subtree: true }).find(animation => animation.animationName === 'new-year-page');
      if (!before) return false;
      before.pause();
      before.currentTime = 700;
      control.click();
      control.click();
      const after = announcement.getAnimations({ subtree: true }).find(animation => animation.animationName === 'new-year-page');
      return Boolean(after && after !== before);
    });
    assert.ok(restarted);
  } finally { await ctx.close(); }
});

test('New Year countdown follows the visitor’s calendar and ends after January 5', async () => {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce', timezoneId: 'Asia/Kolkata' });
  const page = await ctx.newPage();
  try {
    await page.route(/challenges\.cloudflare\.com|cloudflareinsights\.com/, r => r.abort());
    for (const [utc, countdown, visible] of [
      ['2026-12-28T12:00:00Z', '', false],
      ['2026-12-31T19:30:00Z', '4 days to go', true], // January 1 in India
      ['2027-01-04T12:00:00Z', '1 day to go', true],
      ['2027-01-05T12:00:00Z', '', true],
      ['2027-01-05T19:30:00Z', '', false]
    ]) {
      await page.clock.setFixedTime(new Date(utc));
      await page.goto(srv.url);
      const announcement = page.locator('[data-new-year]');
      if (BOOK.releaseDateISO !== '2027-01-05') {
        assert.equal(await announcement.count(), 0);
        return;
      }
      if (BOOK.launchConfirmed) {
        assert.equal(await announcement.isVisible(), utc === '2027-01-05T12:00:00Z');
        continue;
      }
      assert.equal(await announcement.isVisible(), visible, utc);
      assert.ok(await announcement.locator('.new-year-control').isHidden());
      assert.equal(await announcement.locator('.new-year-countdown').isVisible(), Boolean(countdown));
      if (countdown) assert.equal(await announcement.locator('.new-year-countdown').innerText(), countdown);
      if (visible) assert.equal(await announcement.evaluate(el => el.getAnimations({ subtree: true }).length), 0);
    }
    assert.ok(await page.locator('#home .eyebrow').first().isVisible());
  } finally { await ctx.close(); }
});

test('a visitor who scrolls past the New Year animation can keep reading immediately', async () => {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  try {
    const page = await ctx.newPage();
    await page.route(/challenges\.cloudflare\.com|cloudflareinsights\.com/, r => r.abort());
    await page.clock.install({ time: new Date('2027-01-02T11:59:00Z') });
    await page.clock.pauseAt(new Date('2027-01-02T12:00:00Z'));
    await page.goto(srv.url);
    const announcement = page.locator('[data-new-year]');
    if (BOOK.releaseDateISO !== '2027-01-05') {
      assert.equal(await announcement.count(), 0);
      return;
    }
    if (BOOK.launchConfirmed) {
      assert.ok(await announcement.isHidden());
      return;
    }
    assert.ok(await announcement.getByRole('button', { name: 'Skip animation' }).isVisible());
    assert.ok(await announcement.evaluate(el => !el.classList.contains('new-year-turning')));
    await page.evaluate(() => {
      scrollTo({ top: 280, behavior: 'instant' });
      dispatchEvent(new Event('scroll'));
    });
    assert.ok(await announcement.getByRole('button', { name: 'Replay animation' }).isVisible());
    assert.equal(await page.evaluate(() => Math.round(scrollY)), 280);
  } finally { await ctx.close(); }
});

test('an open New Year announcement updates at midnight and retires the next day', async () => {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, timezoneId: 'Asia/Kolkata', reducedMotion: 'reduce' });
  try {
    const page = await ctx.newPage();
    await page.route(/challenges\.cloudflare\.com|cloudflareinsights\.com/, r => r.abort());
    await page.clock.install({ time: new Date('2027-01-04T18:28:55Z') });
    await page.clock.pauseAt(new Date('2027-01-04T18:29:55Z')); // Jan 4, 23:59:55 in India
    await page.goto(srv.url);
    const announcement = page.locator('[data-new-year]');
    if (BOOK.releaseDateISO !== '2027-01-05') {
      assert.equal(await announcement.count(), 0);
      return;
    }
    const countdown = announcement.locator('.new-year-countdown');
    if (!BOOK.launchConfirmed) assert.equal(await countdown.innerText(), '1 day to go');
    await page.clock.runFor(6000);
    assert.ok(await announcement.isVisible());
    assert.ok(await countdown.isHidden());
    await page.clock.fastForward(24 * 60 * 60 * 1000);
    assert.ok(await announcement.isHidden());
    assert.ok(await page.locator('#home .eyebrow').first().isVisible());
  } finally { await ctx.close(); }
});

test('the New Year layout is chosen before the homepage hero is parsed', async () => {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });
  const scriptRequested = Promise.withResolvers();
  const releaseScript = Promise.withResolvers();
  try {
    const page = await ctx.newPage();
    await page.route(/challenges\.cloudflare\.com|cloudflareinsights\.com/, r => r.abort());
    await page.route(/\/assets\/new-year\.js\?/, async route => {
      scriptRequested.resolve();
      await releaseScript.promise;
      await route.continue();
    });
    await page.clock.setFixedTime(new Date('2027-01-02T12:00:00Z'));
    await page.goto(srv.url, { waitUntil: 'commit' });
    if (BOOK.releaseDateISO !== '2027-01-05') {
      assert.equal(await page.locator('[data-new-year]').count(), 0);
      return;
    }
    await scriptRequested.promise;
    assert.equal(await page.locator('#home').count(), 0);
    releaseScript.resolve();
    await page.waitForLoadState('load');
    assert.equal(await page.locator('[data-new-year]').isVisible(), !BOOK.launchConfirmed);
  } finally {
    releaseScript.resolve();
    await ctx.close();
  }
});

test('the announcement only plays on request when the New Year session marker cannot be saved', async () => {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  try {
    const page = await ctx.newPage();
    await page.route(/challenges\.cloudflare\.com|cloudflareinsights\.com/, r => r.abort());
    await page.addInitScript(() => {
      const originalSet = Storage.prototype.setItem;
      Storage.prototype.setItem = function (key, value) {
        if (key === 'ap-new-year-2027') throw new DOMException('Storage blocked', 'SecurityError');
        return originalSet.call(this, key, value);
      };
    });
    await page.clock.setFixedTime(new Date('2027-01-02T12:00:00Z'));
    await page.goto(srv.url);
    const announcement = page.locator('[data-new-year]');
    if (BOOK.releaseDateISO !== '2027-01-05') {
      assert.equal(await announcement.count(), 0);
      return;
    }
    assert.equal(await announcement.isVisible(), !BOOK.launchConfirmed);
    assert.ok(await announcement.evaluate(el => !el.classList.contains('new-year-playing')));
    if (BOOK.launchConfirmed) return;
    await announcement.getByRole('button', { name: 'Replay animation' }).click();
    const skip = announcement.getByRole('button', { name: 'Skip animation' });
    assert.ok(await skip.isVisible());
    await skip.focus();
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.waitForFunction(() => document.activeElement?.matches('.new-year-greeting'));
    assert.ok(await announcement.locator('.new-year-control').isHidden());
    assert.equal(await announcement.evaluate(el => el.getAnimations({ subtree: true }).length), 0);
  } finally { await ctx.close(); }
});

test('3D book: click, keyboard and drag turn the book; analytics event sent', async () => {
  const { page, ctx, events, errors } = await open('/');
  const book = page.locator('.b3').first();
  await book.click({ force: true }); await page.waitForTimeout(300);
  assert.equal(await book.getAttribute('aria-pressed'), 'true');
  await book.focus(); await page.keyboard.press('Enter'); await page.waitForTimeout(200);
  assert.equal(await book.getAttribute('aria-pressed'), 'false');
  await page.keyboard.press(' '); await page.waitForTimeout(200);
  assert.equal(await book.getAttribute('aria-pressed'), 'true');
  const b = await book.boundingBox();
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2); await page.mouse.down();
  await page.mouse.move(b.x + b.width / 2 - 220, b.y + b.height / 2, { steps: 12 }); await page.mouse.up(); await page.waitForTimeout(1200);
  assert.equal(await book.getAttribute('aria-pressed'), 'false');
  assert.match(await book.getAttribute('aria-label'), /back cover|front cover/);
  assert.ok(await sawEvents(events, 'book_turn'));
  assert.deepEqual(errors, []); await ctx.close();
});

test('reader: font size and light/sepia/dark controls work and are remembered', async () => {
  const { page, ctx } = await open('/read');
  const reader = page.locator('.reader');
  await page.click('[data-size="2"]'); await page.click('[data-size="2"]');
  assert.equal(await reader.evaluate(r => r.style.getPropertyValue('--r-size')), '24px');
  for (const t of ['sepia', 'dark', 'light']) {
    await page.click(`[data-theme-btn="${t}"]`);
    assert.equal(await reader.getAttribute('data-theme'), t);
    assert.equal(await page.getAttribute(`[data-theme-btn="${t}"]`, 'aria-pressed'), 'true');
  }
  await page.click('[data-theme-btn="sepia"]'); await page.reload();
  assert.equal(await page.locator('.reader').getAttribute('data-theme'), 'sepia');
  for (let i = 0; i < 10; i++) await page.click('[data-size="-2"]');
  assert.equal(await page.locator('.reader').evaluate(r => r.style.getPropertyValue('--r-size')), '16px'); // clamped
  await ctx.close();
});

test('developer projects: filters show only matching projects and update the count', async () => {
  const { page, ctx, events } = await open('/developer');
  const total = await page.locator('.proj').count();
  const filters = await page.locator('.filters button').evaluateAll(bs => bs.map(b => b.getAttribute('data-filter')));
  for (const f of filters.filter(f => f !== 'all')) {
    await page.click(`.filters button[data-filter="${f}"]`);
    const shown = await page.locator('.proj:not([hidden])').evaluateAll(ps => ps.map(p => p.getAttribute('data-tags')));
    assert.ok(shown.length > 0 && shown.length <= total, f);
    assert.ok(shown.every(t => t.split(' ').includes(f)), f);
    assert.equal(await page.getAttribute(`.filters button[data-filter="${f}"]`, 'aria-pressed'), 'true');
  }
  await page.click('.filters button[data-filter="all"]');
  assert.equal(await page.locator('.proj:not([hidden])').count(), total);
  assert.ok(await sawEvents(events, 'project_filter'));
  await ctx.close();
});

test('mode switch plays the wipe and lands on the developer side', async () => {
  const { page, ctx, events } = await open('/');
  await page.click('.mode-switch a[data-mode-link="developer"]');
  await page.waitForSelector('.wipe.cover', { timeout: 2000 });
  await page.waitForURL(/\/developer$/);
  assert.equal(await page.getAttribute('html', 'data-mode'), 'developer');
  assert.ok(await sawEvents(events, 'mode_switch'));
  await ctx.close();
});

test('each header shows its logo without overflowing at the mobile and desktop breakpoints', async () => {
  const { page, ctx } = await open('/');
  const brand = page.locator('.site-header').getByRole('link', { name: 'Aakash Priyadarshi', exact: true });
  const fit = async () => {
    await page.evaluate(() => document.fonts.ready);
    for (const width of [320, 360, 768, 1023, 1024, 1041, 1280, 1440]) {
      await page.setViewportSize({ width, height: 860 });
      const header = await brand.evaluate(link => {
        const nav = link.closest('.nav'), btn = nav.querySelector('.menu-btn');
        return { overflow: nav.scrollWidth - nav.clientWidth, menuBelow: btn.getClientRects().length > 0 && btn.offsetTop > link.offsetTop + link.offsetHeight };
      });
      assert.equal(header.overflow, 0, `${width}px header fits`);
      assert.equal(header.menuBelow, false, `${width}px menu shares the logo row`);
    }
  };
  try {
    const portrait = brand.locator('img');
    assert.equal(await brand.getAttribute('href'), '/');
    assert.equal(await portrait.getAttribute('alt'), '');
    await portrait.evaluate(image => image.decode());
    await fit();

    await page.goto(srv.url + '/developer');
    assert.equal(await brand.getAttribute('href'), '/developer');
    await page.waitForFunction(() => document.querySelector('.brand use')?.getBBox().width > 0);
    assert.equal(await brand.locator('svg').evaluate(svg => getComputedStyle(svg).fill), 'rgb(0, 212, 170)');
    await fit();
  } finally { await ctx.close(); }
});

test('reduced motion: no wipe, no confetti, book still turns', async () => {
  const { page, ctx } = await open('/', { reducedMotion: 'reduce' });
  await page.locator('.b3').first().click({ force: true });
  assert.equal(await page.locator('.b3').first().getAttribute('aria-pressed'), 'true');
  await page.click('.mode-switch a[data-mode-link="developer"]');
  await page.waitForURL(/\/developer$/);
  assert.equal(await page.locator('.wipe').count(), 0);
  await page.goto(srv.url + '/subscribed'); await page.waitForTimeout(1500);
  assert.equal(await page.locator('.confetti-layer').count(), 0);
  const anim = await page.locator('.b3-float').count() ? null : await page.evaluate(() => getComputedStyle(document.querySelector('.yay-check')).animationName);
  assert.ok(anim === null || anim === 'none');
  await ctx.close();
});

test('confirmed page celebrates (with motion) and records a page view, not a verified confirmation', async () => {
  const { page, ctx, events } = await open('/subscribed');
  await page.waitForSelector('.confetti-layer', { timeout: 2500 });
  assert.ok(await sawEvents(events, 'confirm_page_view'));
  await ctx.close();
});

test('keyboard: skip link first, focus visible, mobile menu opens with Enter and closes with Escape', async () => {
  const { page, ctx } = await open('/', { viewport: { width: 390, height: 844 } });
  await page.keyboard.press('Tab');
  assert.equal(await page.evaluate(() => document.activeElement.className), 'skip');
  await page.keyboard.press('Enter');
  assert.match(page.url(), /#main$/);
  const btn = page.locator('.menu-btn');
  const nav = page.getByRole('navigation', { name: 'Main' });
  assert.equal(await nav.getByRole('link', { name: 'The book', exact: true }).count(), 0);
  await btn.focus(); await page.keyboard.press('Enter');
  assert.equal(await btn.getAttribute('aria-expanded'), 'true');
  await nav.getByRole('link', { name: 'Journal', exact: false }).waitFor();
  await page.keyboard.press('Tab');
  assert.equal(await page.evaluate(() => document.activeElement.textContent), 'Author');
  await page.keyboard.press('Escape');
  assert.equal(await btn.getAttribute('aria-expanded'), 'false');
  assert.equal(await page.evaluate(() => document.activeElement.classList.contains('menu-btn')), true);
  await page.keyboard.press('Tab');
  assert.equal(await page.evaluate(() => !!document.activeElement.closest('#nav-menu')), false);
  await ctx.close();
});

test('Explore keeps desktop links grouped and dismisses on Escape, outside interaction and resize', async () => {
  const { page, ctx } = await open('/journal');
  try {
    const nav = page.getByRole('navigation', { name: 'Main' });
    const explore = nav.locator('.nav-explore'), summary = explore.locator('summary');
    assert.equal(await nav.getByRole('link', { name: 'The book', exact: true }).getAttribute('href'), '/book');
    assert.equal(await nav.getByRole('link', { name: 'Apps', exact: true }).getAttribute('href'), '/apps');
    await summary.focus(); await page.keyboard.press('Enter');
    assert.equal(await explore.getAttribute('open'), '');
    const journal = explore.getByRole('link', { name: /Journal/ });
    assert.equal(await journal.getAttribute('aria-current'), 'page');
    await page.keyboard.press('Tab');
    assert.match(await page.evaluate(() => document.activeElement.textContent), /About/);
    await page.keyboard.press('Escape');
    assert.equal(await explore.getAttribute('open'), null);
    assert.equal(await summary.evaluate(el => el === document.activeElement), true);

    await summary.click();
    await page.mouse.click(12, 180);
    assert.equal(await explore.getAttribute('open'), null);
    await summary.click();
    await page.setViewportSize({ width: 390, height: 500 });
    const mobileMenu = nav.getByRole('button', { name: 'Open menu' });
    await mobileMenu.click();
    await journal.waitFor();
    const panel = nav.locator('#nav-menu');
    assert.ok(await panel.evaluate(el => el.getBoundingClientRect().bottom <= window.innerHeight));
    await page.setViewportSize({ width: 1280, height: 860 });
    await summary.waitFor();
    await page.waitForFunction(() => !document.querySelector('.nav-explore').open);
  } finally { await ctx.close(); }
});

test('Explore opens on mouse hover, keeps the panel reachable and fades closed', async () => {
  const { page, ctx } = await open('/journal');
  try {
    const explore = page.locator('.nav-explore'), summary = explore.locator('summary');
    const waitForFade = open => page.waitForFunction(expectedOpen => {
      const disclosure = document.querySelector('.nav-explore');
      const opacity = Number(getComputedStyle(disclosure, '::details-content').opacity);
      return disclosure.open === expectedOpen && opacity > 0 && opacity < 1;
    }, open, { timeout: 5000 });
    const journal = explore.getByRole('link', { name: /Journal/ });
    await summary.hover();
    await waitForFade(true);
    await page.waitForFunction(() => getComputedStyle(document.querySelector('.nav-explore'), '::details-content').opacity === '1');
    await journal.waitFor();
    const trigger = await summary.boundingBox();
    await page.mouse.move(trigger.x + trigger.width / 2, trigger.y + trigger.height + 2);
    await journal.hover();
    await page.waitForTimeout(250); // The pointer crossed the gap, so the dismissal timer must have been cancelled.
    assert.equal(await explore.getAttribute('open'), '');

    await page.mouse.move(12, 180);
    await waitForFade(false);
    await journal.waitFor({ state: 'hidden' });
    assert.equal(await explore.getAttribute('open'), null);

    await summary.hover();
    await journal.waitFor();
    await summary.click();
    assert.equal(await explore.getAttribute('open'), '');
    await page.keyboard.press('Escape');
    assert.equal(await explore.getAttribute('open'), null);
    assert.equal(await summary.evaluate(el => el === document.activeElement), true);
  } finally { await ctx.close(); }
});

test('Explore still opens and closes with touch on a wide screen', async () => {
  const { page, ctx } = await open('/journal', { hasTouch: true, reducedMotion: 'reduce' });
  try {
    const explore = page.locator('.nav-explore'), summary = explore.locator('summary');
    await summary.tap();
    assert.equal(await explore.getAttribute('open'), '');
    assert.equal(await explore.evaluate(el => getComputedStyle(el, '::details-content').transitionDuration), '0s');
    await summary.tap();
    assert.equal(await explore.getAttribute('open'), null);
  } finally { await ctx.close(); }
});

test('Author Explore draws the name on hover and uses still lettering with reduced motion', async () => {
  const { page, ctx, errors } = await open('/about');
  try {
    const summary = page.locator('.nav-explore summary');
    const ink = page.locator('.nav-handwriting');
    assert.equal(await ink.isVisible(), false);
    await summary.hover();
    await ink.waitFor();
    const inkPixels = await page.evaluateHandle(() => () => {
      const canvas = document.querySelector('.nav-handwriting');
      return Array.from(canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data)
        .filter((value, index) => index % 4 === 3 && value > 0).length;
    });
    await page.waitForFunction(count => count() > 1000, inkPixels);
    await page.waitForFunction(count => count() > 10000, inkPixels);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.keyboard.press('Escape');
    await summary.press('Enter');
    const still = await page.evaluate(count => count(), inkPixels);
    assert.ok(still > 10000);
    assert.equal(await page.evaluate(count => count(), inkPixels), still);
    assert.deepEqual(errors, []);
  } finally { await ctx.close(); }
});

test('Developer Explore traces real destinations for pointer, keyboard and touch navigation', async () => {
  const { page, ctx, errors } = await open('/developer', { hasTouch: true });
  try {
    const nav = page.getByRole('navigation', { name: 'Main' });
    const summary = nav.locator('.nav-explore summary'), path = nav.locator('.nav-route-path');
    assert.equal(await nav.locator('.nav-route-tree').evaluate(el => getComputedStyle(el).visibility), 'hidden');
    await summary.focus();
    await page.keyboard.press('Enter');
    assert.equal(await path.textContent(), '/developer');
    const articles = nav.getByRole('link', { name: './articles', exact: true });
    await articles.hover();
    assert.equal(await path.textContent(), '/developer#articles');
    assert.equal(await articles.getAttribute('data-traced'), '');
    await page.keyboard.press('Tab');
    const about = nav.getByRole('link', { name: './about', exact: true });
    assert.equal(await about.evaluate(el => el === document.activeElement), true);
    assert.equal(await path.textContent(), '/developer#about');
    await page.keyboard.press('Escape');
    await page.setViewportSize({ width: 360, height: 520 });
    await nav.getByRole('button', { name: 'Open menu' }).tap();
    const contact = nav.getByRole('link', { name: './contact', exact: true });
    assert.equal(await path.isVisible(), true);
    const fit = await nav.locator('#nav-menu').evaluate(el => el.scrollWidth <= el.clientWidth);
    assert.ok(fit);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await contact.tap();
    await page.waitForURL('**/developer/contact');
    assert.deepEqual(errors, []);
  } finally { await ctx.close(); }
});

test('primary links and the native Explore disclosure work with scripting disabled', async () => {
  for (const width of [390, 1280]) {
    const { page, ctx } = await open('/apps', { viewport: { width, height: 760 }, javaScriptEnabled: false, reducedMotion: 'reduce' });
    try {
      const nav = page.getByRole('navigation', { name: 'Main' });
      assert.equal(await nav.getByRole('link', { name: 'Apps', exact: true }).getAttribute('aria-current'), 'page');
      await nav.locator('summary').click();
      assert.equal(await nav.getByRole('link', { name: 'Contact', exact: true }).getAttribute('href'), '/contact');
      assert.equal(await nav.locator('.nav-popover').evaluate(el => getComputedStyle(el).animationName), 'none');
      await nav.getByRole('link', { name: 'Developer', exact: true }).click();
      await page.waitForURL('**/developer');
      await nav.locator('summary').click();
      assert.equal(await nav.getByRole('link', { name: './contact', exact: true }).getAttribute('href'), '/developer/contact');
    } finally { await ctx.close(); }
  }
});

test('mobile: no horizontal overflow on key pages at 360px', async () => {
  for (const p of ['/', '/book', '/about', '/quotes', '/journal', '/contact', '/developer', '/read', '/privacy', '/developer/projects/skyguard-ai', '/quotes/2020-03-06-rise-up-in-a-good-way']) {
    const { page, ctx } = await open(p, { viewport: { width: 360, height: 760 }, isMobile: true, hasTouch: true });
    await page.waitForTimeout(300);
    const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    assert.ok(over <= 0, `${p} overflows by ${over}px`);
    await ctx.close();
  }
});

test('newsletter form: client validation, then a successful signup through the server (mock Kit)', async () => {
  mocks.reset();
  const { page, ctx, events } = await open('/');
  const form = page.locator('#newsletter form');
  await form.scrollIntoViewIfNeeded();
  await form.locator('input[type=email]').fill('nope');
  await form.locator('button[type=submit]').click();
  assert.match(await form.locator('.form-status').innerText(), /valid email/);
  await form.locator('input[type=email]').fill('ui-test@example.com');
  await form.locator('button[type=submit]').click();
  assert.match(await form.locator('.form-status').innerText(), /tick the box/);
  await form.locator('input[name=consent]').check();
  await form.locator('button[type=submit]').click();
  await page.waitForFunction(() => /check your inbox/i.test(document.querySelector('#newsletter .form-status').textContent), null, { timeout: 8000 });
  assert.ok(mocks.state.calls.some(c => c.svc === 'kit' && c.path.startsWith('/forms/')));
  assert.ok(await sawEvents(events, 'signup_start', 'signup_success'));
  await ctx.close();
});

const BOOK = JSON.parse(fs.readFileSync(path.join(ROOT, 'content/site.json'), 'utf8')).book;
const CHAPTER_LIVE = BOOK.excerpt.enabled === true && (BOOK.launchConfirmed === true || BOOK.excerpt.earlyReleaseApproved === true);
test('before launch, the /read "Notify me when it’s available" form subscribes through Kit with the Book launches topic', { skip: CHAPTER_LIVE && 'chapter is live; the pre-launch form is covered by tests/chapter.test.mjs builds' }, async () => {
  mocks.reset();
  const { page, ctx, events, errors } = await open('/read');
  assert.match(await page.locator('.reader-text').innerText(), /Read the first chapter for free on launch day\./);
  const form = page.locator('form[data-signup="chapter-read"]');
  await form.locator('input[type=email]').fill('chapter-ui@example.com');
  await form.locator('input[name=consent]').check();
  await form.locator('button[type=submit]').click();
  await page.waitForFunction(() => /inbox/i.test(document.querySelector('form[data-signup="chapter-read"] .form-status').textContent), null, { timeout: 8000 });
  assert.ok(mocks.state.calls.some(c => c.svc === 'kit' && c.path.startsWith('/forms/')));
  assert.ok(mocks.state.calls.some(c => c.path === '/tags/26496484/subscribers'), 'tagged Book launches');
  assert.ok(await sawEvents(events, 'signup_success'));
  assert.deepEqual(errors, []); await ctx.close();
});

test('film playback reports one start per viewing, including after a replay', async () => {
  const { page, ctx } = await open('/films/on-the-bench');
  try {
    const starts = await page.locator('.film-screen video').evaluate(video => {
      const calls = [];
      window.apTrack = (name, props) => calls.push([name, props]);
      const play = () => video.dispatchEvent(new Event('playing'));
      play(); play();
      const initial = calls.slice();
      video.dispatchEvent(new Event('ended'));
      play(); play();
      return [initial, calls];
    });
    const start = ['video_start', { film: 'on-the-bench' }];
    assert.deepEqual(starts, [[start], [start, start]]);
  } finally { await ctx.close(); }
});

test('the back cover stays readable during slow and failed loads with reduced motion', async () => {
  for (const fail of [false, true]) {
    const { page, ctx } = await open('/', { reducedMotion: 'reduce', hasTouch: true, viewport: { width: 390, height: 800 } });
    const gate = Promise.withResolvers();
    try {
      await page.route(/\/book-back\.(webp|jpg)/, async route => {
        await gate.promise;
        return fail ? route.abort() : route.continue();
      });
      const book = page.locator('.b3').first();
      const status = book.locator('.b3-status');
      await book.tap();
      assert.equal(await book.getAttribute('aria-pressed'), 'true');
      assert.equal(await status.innerText(), 'Loading back cover…');
      assert.ok(await status.isVisible());
      gate.resolve();
      await page.waitForFunction(() => !document.querySelector('.b3[aria-busy]'));
      if (fail) assert.match(await status.innerText(), /unavailable/);
      else {
        assert.equal(await status.count(), 0);
        await book.locator('.b3-back img').evaluate(img => img.decode());
      }
      await book.tap();
      assert.equal(await book.getAttribute('aria-pressed'), 'false');
    } finally { gate.resolve(); await ctx.close(); }
  }
});

const readerNote = '/book/a-happy-man-who-didnt-cry/thank-you';
test('sharing a film retries a failed download and permits another share after cancellation', async () => {
  const { page, ctx, errors } = await open('/films/on-the-bench');
  try {
    let requests = 0;
    await page.route('**/assets/films/on-the-bench.mp4', r => r.fulfill(++requests === 1
      ? { status: 503 }
      : { contentType: 'video/mp4', body: 'test MP4 data' }));
    await page.addInitScript(() => {
      window.attempts = [];
      Object.defineProperty(navigator, 'canShare', { value: ({ files }) => files.length === 1 && files[0].type === 'video/mp4' });
      Object.defineProperty(navigator, 'share', { value: async ({ files: [file], text }) => {
        window.attempts.push({ name: file.name, type: file.type, content: await file.text(), text });
        if (window.attempts.length === 1) throw new DOMException('Cancelled', 'AbortError');
      } });
    });
    await page.reload();
    const send = page.getByRole('button', { name: 'Share video', exact: true });
    const note = page.locator('.film-actions [role=status]');
    await send.click();
    await note.filter({ hasText: 'Download the MP4' }).waitFor({ timeout: 5000 });
    assert.ok(await send.isEnabled());
    assert.deepEqual(await page.evaluate(() => window.attempts), []);
    for (const count of [1, 2]) {
      await send.click();
      await page.waitForFunction(n => window.attempts.length === n && !document.querySelector('[data-send]').disabled, count, { timeout: 5000 });
      assert.equal(await note.textContent(), '');
      assert.deepEqual(await page.evaluate(() => window.attempts.at(-1)), {
        name: 'on-the-bench.mp4', type: 'video/mp4', content: 'test MP4 data',
        text: JSON.parse(fs.readFileSync(path.join(ROOT, 'content/film-messages.json'), 'utf8')).en
      });
    }
    assert.equal(requests, 2, 'the prepared file is reused after cancellation');
    assert.deepEqual(errors, []);
  } finally { await ctx.close(); }
});

test('Hindi watch pages keep English navigation and consent controls in English', async () => {
  const films = JSON.parse(fs.readFileSync(path.join(ROOT, 'content/films.json'), 'utf8'));
  for (const film of films.filter(f => f.lang === 'hi')) {
    const { page, ctx } = await open('/films/' + film.slug);
    try {
      for (const selector of ['html', '.film-watch h1', '.film-transcript summary']) {
        assert.ok(await page.locator(selector).evaluate(el => el.matches(':lang(hi)')), selector);
      }
      const controls = ['a.skip', '.site-header .menu-btn', '.site-footer .foot-line'];
      if (await page.locator('[data-ga-choice]').count()) controls.push('[data-ga-consent="granted"]');
      for (const selector of controls) {
        assert.ok(await page.locator(selector).evaluate(el => el.matches(':lang(en)')), selector);
      }
    } finally { await ctx.close(); }
  }
});

test('Hindi films include the Hindi message in native shares and support copying it separately', async () => {
  const { page, ctx, errors } = await open('/films');
  try {
    const { hi } = JSON.parse(fs.readFileSync(path.join(ROOT, 'content/film-messages.json'), 'utf8'));
    await page.route('**/assets/films/papa-ko-kaun.mp4', r => r.fulfill({ contentType: 'video/mp4', body: 'clip' }));
    await page.addInitScript(() => {
      Object.defineProperties(navigator, {
        clipboard: { value: { writeText: async text => { window.copied = text; } } },
        canShare: { value: data => !data.text || !window.filesOnly },
        share: { value: async ({ files, text }) => { window.shared = [files[0].name, text]; } }
      });
    });
    await page.click('.film-languages a[lang=hi]');
    assert.equal(new URL(page.url()).hash, '#hindi');
    await page.goto(srv.url + '/films/papa-ko-kaun');
    await page.click('[data-copy-message]');
    assert.equal(await page.evaluate(() => window.copied), hi);
    await page.click('[data-send]');
    await page.waitForFunction(() => window.shared, null, { timeout: 5000 });
    assert.deepEqual(await page.evaluate(() => window.shared), ['papa-ko-kaun.mp4', hi]);
    await page.evaluate(() => { window.filesOnly = true; window.shared = null; });
    await page.click('[data-send]');
    await page.locator('.film-actions [role=status]').filter({ hasText: 'अलग से कॉपी' }).waitFor({ timeout: 5000 });
    assert.equal(await page.evaluate(() => window.shared), null);
    assert.deepEqual(errors, []);
  } finally { await ctx.close(); }
});

test('reader film choices open in place, return focus and keep a letter private', async () => {
  const { page, ctx, errors } = await open(readerNote, { viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });
  try {
    assert.equal(await page.locator('video').count(), 0);
    assert.equal(await page.evaluate(() => performance.getEntriesByType('resource').some(r => r.name.endsWith('.mp4'))), false);
    await page.click('#write');
    await page.fill('#reader-letter textarea', 'Private thoughts');
    const choices = page.locator('[data-play-film]');
    const films = await choices.evaluateAll(links => links.map(a => a.pathname));
    assert.equal(new Set(films).size, 6);
    assert.equal(films.filter(path => path === '/films/for-someone').length, 2); // Both title and poster.
    for (const link of await choices.all()) {
      const path = await link.getAttribute('href');
      await link.click();
      const modal = page.locator('dialog[open]');
      assert.equal(await modal.locator('video').getAttribute('src'), '/assets' + path + '.mp4');
      const share = await modal.locator('[data-film-action="whatsapp"]').getAttribute('href');
      assert.ok(decodeURIComponent(share).includes('https://aakashpriyadarshi.com' + path));
      const shared = new URL(share).searchParams.get('text');
      const hi = await modal.getAttribute('lang') === 'hi';
      assert.ok(shared.startsWith(hi ? 'कुछ पुरुषों को' : 'Some men spend'));
      assert.ok(shared.includes('📖 https://aakashpriyadarshi.com/book'));
      assert.ok(!shared.includes('Private thoughts'));
      await page.keyboard.press('Escape');
      await page.locator('video').waitFor({ state: 'detached' });
      assert.ok(await link.evaluate(a => a === document.activeElement));
    }
    assert.equal(await page.inputValue('#reader-letter textarea'), 'Private thoughts');
    assert.deepEqual(errors, []);
  } finally { await ctx.close(); }
});

test('reader signup is unavailable until the JSON submit handler is ready', async () => {
  const ctx = await browser.newContext({ viewport: { width: 360, height: 800 } });
  const page = await ctx.newPage();
  const { promise, resolve } = Promise.withResolvers();
  try {
    await page.route(/challenges\.cloudflare\.com|cloudflareinsights\.com/, r => r.abort());
    await page.route(/\/assets\/site\.js\?/, async route => { await promise; await route.continue(); });
    await page.goto(srv.url + readerNote, { waitUntil: 'commit' });
    const form = page.locator('[data-signup="reader-updates"]');
    await form.waitFor({ state: 'attached' });
    assert.ok(await form.isHidden());
    resolve();
    await form.waitFor({ state: 'visible' });
    await form.locator('button').click();
    assert.match(await form.locator('.form-status').innerText(), /valid email/);
    assert.equal(page.url(), srv.url + readerNote);
  } finally { resolve(); await ctx.close(); }
});

test('without JavaScript the reader sees subscription guidance instead of the form', async () => {
  const { page, ctx } = await open(readerNote, { javaScriptEnabled: false });
  try {
    assert.ok(await page.locator('[data-signup="reader-updates"]').isHidden());
    const guidance = page.locator('.note-updates noscript p');
    assert.ok(await guidance.isVisible());
    assert.equal(await guidance.innerText(), 'To subscribe, please enable JavaScript and reload this page.');
  } finally { await ctx.close(); }
});

test('mobile reader shares the book and opts in to book launches only', async () => {
  mocks.reset();
  const { page, ctx, events, errors } = await open(readerNote + '?utm_source=printed', {
    isMobile: true, hasTouch: true, viewport: { width: 360, height: 800 }, reducedMotion: 'reduce'
  });
  try {
    assert.equal(await page.locator('.note-scene').evaluate(el => el.getAnimations({ subtree: true }).length), 0);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 360);
    await page.evaluate(() => Object.defineProperty(navigator, 'share', { value: async data => { window.sharedBook = data; } }));
    await page.getByRole('button', { name: 'Share the book' }).tap();
    assert.deepEqual(await page.evaluate(() => window.sharedBook), { title: BOOK.title, url: 'https://aakashpriyadarshi.com/book' });
    const form = page.locator('[data-signup="reader-updates"]');
    await form.locator('input[type=email]').fill('reader-note@example.com');
    await form.locator('button').tap();
    assert.match(await form.locator('.form-status').innerText(), /tick the box/);
    assert.equal(mocks.state.calls.filter(c => c.svc === 'kit').length, 0);
    await form.locator('input[name=consent]').check();
    await form.locator('button').tap();
    assert.ok(await sawEvents(events, 'share', 'signup_success'));
    assert.deepEqual(mocks.state.calls.filter(c => c.path.startsWith('/tags/')).map(c => c.path), ['/tags/26496484/subscribers']);
    assert.deepEqual(errors, []);
  } finally { await ctx.close(); }
});

test('reader page pauses the lamp and falling leaves off screen and offers a copy fallback', async () => {
  const { page, ctx, events } = await open(readerNote, { permissions: ['clipboard-read', 'clipboard-write'], viewport: { width: 390, height: 844 } });
  try {
    const glow = page.locator('.note-glow');
    assert.equal(await glow.evaluate(el => getComputedStyle(el).animationName), 'reader-light');
    await page.evaluate(() => { delete Navigator.prototype.share; });
    await page.locator('[data-share]').click();
    await page.waitForFunction(() => document.querySelector('.share-note').textContent === 'Link copied');
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), 'https://aakashpriyadarshi.com/book');
    assert.ok(await sawEvents(events, 'copy_link'));
    assert.ok(!events.includes('share'));
    await page.evaluate(() => window.scrollTo({ top: document.body.scrollHeight, behavior: 'instant' }));
    await page.locator('.note-scene.idle').waitFor({ state: 'attached' });
    assert.equal(await glow.evaluate(el => getComputedStyle(el).animationPlayState), 'paused');
  } finally { await ctx.close(); }
});

test('signed copy request records interest', async () => {
  mocks.reset();
  const { page, ctx, events } = await open('/book');
  const form = page.locator('form[data-signup="signed"]');
  await form.scrollIntoViewIfNeeded();
  await form.locator('input[type=email]').fill('signed-ui@example.com');
  await form.locator('input[name=consent]').check();
  await form.locator('button[type=submit]').click();
  await page.waitForFunction(() => /inbox/i.test(document.querySelector('form[data-signup="signed"] .form-status').textContent), null, { timeout: 8000 });
  assert.ok(await sawEvents(events, 'signed_copy_request'));
  assert.ok(mocks.state.calls.some(c => c.path === '/tags/26496486/subscribers'));
  await ctx.close();
});

test('contact form: field errors, then a message delivered through the server (mock Resend)', async () => {
  mocks.reset();
  const { page, ctx, events } = await open('/contact');
  await page.click('.send-btn');
  assert.ok(await page.locator('.field.invalid').count() >= 2);
  await page.fill('[name=name]', 'Test Reader'); await page.fill('[name=email]', 'test.reader@example.com');
  await page.fill('[name=message]', 'This is a test message from the automated suite.');
  await page.waitForTimeout(2700);
  await page.click('.send-btn');
  await page.waitForSelector('.contact-done:not([hidden])', { timeout: 8000 });
  assert.equal(mocks.state.resend.sent.length, 1);
  assert.ok(await sawEvents(events, 'contact_start', 'contact_success'));
  await ctx.close();
});

test('every analytics event sent during these journeys is accepted by the server', async () => {
  const { page, ctx, events } = await open('/journal');
  await page.goto(srv.url + '/quotes/2018-02-03-every-race'); await page.goto(srv.url + '/developer/projects/browser-studio');
  await page.waitForTimeout(300);
  assert.ok(await sawEvents(events, 'quote_view', 'project_view'));
  assert.deepEqual(events.filter(e => !allow.has(e)), []);
  await ctx.close();
});

test('quote pages: share button copies the link when native sharing is unavailable', async () => {
  const { page, ctx } = await open('/quotes/2020-03-06-rise-up-in-a-good-way', { permissions: ['clipboard-read', 'clipboard-write'] });
  await page.evaluate(() => { delete Navigator.prototype.share; });
  await page.click('[data-share]');
  await page.waitForFunction(() => /copied/i.test(document.querySelector('.share-note').textContent));
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), 'https://aakashpriyadarshi.com/quotes/2020-03-06-rise-up-in-a-good-way');
  await ctx.close();
});

test('preference-link results show the right message on /subscribed', async () => {
  const { page, ctx, events } = await open('/subscribed?prefs=expired');
  assert.match(await page.locator('[data-prefs-msg]').innerText(), /expired/);
  assert.equal(await page.locator('[data-yay]').count(), 0);
  assert.ok(await sawEvents(events, 'prefs_page_view'));
  await ctx.close();
});

test('[final #2] /preferences: the link only shows the topics; Confirm (POST) applies them', async () => {
  mocks.state.kit.subscribers.set('uiowner@example.com', { id: 51, email_address: 'uiowner@example.com', state: 'active', fields: { interests: 'book_launch' }, tags: [{ id: 26496484 }] });
  await fetch(srv.url + '/api/subscribe', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'http://localhost:8080' }, body: JSON.stringify({ email: 'uiowner@example.com', interests: ['events'], consent: true, form: 'home' }) });
  const link = mocks.state.resend.sent.findLast(m => (m.body.to || []).includes('uiowner@example.com')).body.text.match(/https:\/\/aakashpriyadarshi\.com(\/preferences#t=\S+)/)[1];
  const { page, ctx, events, errors } = await open(link);
  await page.waitForSelector('[data-prefs-confirm]:not([hidden])');
  assert.match(await page.textContent('[data-prefs-status]'), /u\*+r@example\.com/);
  assert.equal(await page.textContent('[data-prefs-topics]'), 'Events');
  assert.equal(new URL(page.url()).hash, '', 'token removed from the address bar');
  assert.equal(mocks.state.kit.subscribers.get('uiowner@example.com').fields.interests, 'book_launch', 'viewing changes nothing');
  const tracked = page.waitForRequest(r => r.url().endsWith('/api/event') && /"prefs_page_view"/.test(r.postData() || '') && /"updated"/.test(r.postData() || ''));
  await page.click('[data-prefs-confirm]');
  await page.waitForFunction(() => /Done/.test(document.querySelector('[data-prefs-status]').textContent));
  await tracked; // the confirmation itself is tracked with state "updated" (not just the page load)
  assert.equal(mocks.state.kit.subscribers.get('uiowner@example.com').fields.interests, 'book_launch,events');
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('[final #2] /preferences with an expired or missing token explains what to do', async () => {
  const { page, ctx, errors } = await open('/preferences#t=bad.token');
  await page.waitForFunction(() => /expired/.test(document.querySelector('[data-prefs-status]').textContent));
  assert.equal(await page.isHidden('[data-prefs-confirm]'), true);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('[review] /preferences with malformed percent-encoding shows the invalid-link message and clears the fragment', async () => {
  const { page, ctx, errors } = await open('/preferences#t=%');
  await page.waitForFunction(() => /expired/.test(document.querySelector('[data-prefs-status]').textContent));
  assert.equal(new URL(page.url()).hash, '');
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('reader letters stay private through preview, a mail failure, retry and optional selection', async () => {
  mocks.reset();
  const { page, ctx, events, errors } = await open(readerNote, { viewport: { width: 360, height: 800 }, reducedMotion: 'reduce' });
  const analytics = [];
  page.on('request', r => { if (r.url().endsWith('/api/event')) analytics.push(r.postData()); });
  try {
    const letter = 'A kind gesture. My private memory <b>stays private</b>.';
    await page.click('#write');
    await page.fill('#draft textarea', 'A discarded line.');
    await page.click('#clear-draft');
    assert.equal(await page.inputValue('#draft textarea'), '');
    await page.fill('#draft [name=name]', 'Reader Pen');
    await page.fill('#draft [name=email]', 'pen@example.com');
    await page.fill('#draft textarea', letter);
    await page.click('#draft button[type=submit]');
    assert.ok((await page.innerText('#private-preview')).includes(letter));
    assert.equal(await page.locator('#private-preview b').count(), 0);
    await page.click('#edit');
    assert.equal(await page.inputValue('#draft textarea'), letter);
    await page.click('#draft button[type=submit]');
    assert.equal(mocks.state.resend.started, 0);
    mocks.state.resend.failTimes = 3;
    await page.click('#send');
    await page.waitForSelector('#send:enabled');
    assert.match(await page.innerText('#letter-status'), /try again/);
    assert.ok(!events.includes('reader_letter_sent'));
    assert.ok((await page.innerText('#private-preview')).includes(letter));
    mocks.state.resend.failTimes = 0;
    await page.click('#send');
    await page.waitForSelector('#sent-body');
    assert.equal(mocks.state.resend.sent.length, 1);
    assert.equal(mocks.state.resend.sent[0].body.reply_to, 'Reader Pen <pen@example.com>');
    assert.ok(mocks.state.resend.sent[0].body.text.includes(letter));
    assert.ok(await sawEvents(events, 'reader_letter_sent'));
    assert.equal(mocks.state.calls.filter(c => c.svc === 'kit').length, 0);
    assert.equal(await page.inputValue('#snippet'), '');
    await page.locator('#sent-body').evaluate(el => el.setSelectionRange(0, 15));
    await page.click('#use-selection');
    assert.equal(await page.inputValue('#snippet'), 'A kind gesture.');
    await page.waitForSelector('#save:enabled');
    assert.doesNotMatch(await page.getAttribute('#poster', 'aria-label'), /private memory|Reader Pen|pen@/);
    assert.doesNotMatch(await page.evaluate(() => JSON.stringify([location.href, localStorage, sessionStorage])), /private memory|Reader Pen|pen@/);
    assert.doesNotMatch(analytics.join(''), /private memory|Reader Pen|pen@|kind gesture/);
    await page.click('#erase');
    await page.click('#write');
    assert.ok(await page.isVisible('#draft'));
    assert.equal(await page.textContent('#letter-status'), '');
    assert.equal(await page.evaluate(() => document.activeElement.name), 'name');
    for (const selector of ['#sent-body', '#snippet', '#draft textarea', '#draft [name=email]']) assert.equal(await page.inputValue(selector), '');
    assert.deepEqual(errors, []);
  } finally { await ctx.close(); }
});

test('reader cards export both sizes, guard private details and respect cancelled shares', async () => {
  const { page, ctx, events, errors } = await open(readerNote, { viewport: { width: 360, height: 800 }, reducedMotion: 'reduce', permissions: ['clipboard-read', 'clipboard-write'] });
  try {
    assert.equal(await page.evaluate(() => performance.getEntriesByType('resource').some(r => r.name.includes('reader-art.js'))), false);
    await page.click('#finished');
    await page.waitForSelector('#save:enabled');
    const download = page.waitForEvent('download');
    await page.click('#save');
    const data = fs.readFileSync(await (await download).path());
    assert.deepEqual([data.readUInt32BE(16), data.readUInt32BE(20)], [1080, 1920]);
    await page.click('[data-card=letter]');
    assert.equal(await page.isDisabled('#save'), true);
    await page.fill('#snippet', 'Do not send private@example.com');
    assert.match(await page.innerText('#card-status'), /contact details/);
    assert.equal(await page.isDisabled('#save'), true);
    await page.fill('#snippet', 'W'.repeat(180));
    await page.click('[data-size-card=post]');
    await page.waitForFunction(() => !document.querySelector('#save').disabled || /Shorten/.test(document.querySelector('#card-status').textContent));
    await page.fill('#snippet', 'A quiet bench reminded me of home.');
    await page.waitForSelector('#save:enabled');
    assert.deepEqual(await page.locator('#poster').evaluate(c => [c.width, c.height]), [1080, 1350]);
    await page.click('#discard');
    assert.equal(await page.inputValue('#snippet'), '');
    assert.ok(await page.isHidden('#poster'));
    await page.evaluate(() => {
      Object.defineProperty(navigator, 'canShare', { value: () => true });
      Object.defineProperty(navigator, 'share', { value: async ({ files }) => {
        if (!window.attempt) { window.attempt = true; throw new DOMException('Cancelled', 'AbortError'); }
        window.sharedFile = files[0].name;
      } });
    });
    await page.click('[data-card=launch]');
    await page.click('#share-image');
    assert.ok(!events.includes('share'));
    await page.click('#share-image');
    assert.equal(await page.evaluate(() => window.sharedFile), 'a-happy-man-launch-post.png');
    await page.click('#copy-link');
    assert.ok(await sawEvents(events, 'share', 'card_download', 'copy_link'));
    assert.match(await page.evaluate(() => navigator.clipboard.readText()), /^https:\/\/aakashpriyadarshi.com\/book\?utm_source=reader.*launch_post$/);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 360);
    assert.deepEqual(errors, []);
  } finally { await ctx.close(); }
});

test('a failed cover load after switching cards can retry on the first valid excerpt', async () => {
  const { page, ctx, errors } = await open(readerNote, { reducedMotion: 'reduce' });
  try {
    await page.evaluate(() => {
      const decode = HTMLImageElement.prototype.decode;
      HTMLImageElement.prototype.decode = function () {
        if (!this.src.includes('book-cover.jpg')) return decode.call(this);
        HTMLImageElement.prototype.decode = decode;
        return new Promise((_, reject) => { window.failCover = () => reject(new Error('offline')); });
      };
    });
    await page.click('#finished');
    await page.waitForFunction(() => !!window.failCover, null, { timeout: 5000 });
    await page.click('[data-card=letter]');
    await page.evaluate(() => window.failCover());
    assert.match(await page.innerText('#card-status'), /Write a line/);
    await page.fill('#snippet', 'A sentence to share.');
    await page.waitForSelector('#save:enabled', { timeout: 5000 });
    assert.ok(await page.isVisible('#poster'));
    assert.deepEqual(errors, []);
  } finally { await ctx.close(); }
});
