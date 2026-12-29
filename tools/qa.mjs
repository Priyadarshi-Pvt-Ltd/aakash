// Visual QA: full-page screenshots of key pages at 5 widths, plus automated checks for horizontal overflow,
// elements wider than the viewport, small tap targets, overlapping text and axe-core accessibility violations.
// Usage: npm run qa   → writes qa/<width>/<page>.png and qa/report.json
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { chromium } from 'playwright';
import { startServer, build, ROOT } from '../tests/helpers.mjs';

const require = createRequire(import.meta.url);
const AXE = fs.readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8');
const WIDTHS = [360, 390, 768, 1024, 1440];
const PAGES = { home: '/', book: '/book', thanks: '/book/a-happy-man-who-didnt-cry/thank-you', apps: '/apps', dearyou: '/apps/dearyou', dearyouSupport: '/apps/dearyou/support', developer: '/developer', about: '/about', journal: '/journal', contact: '/contact', reader: '/read', journey: '/journey', quotes: '/quotes', wevory: '/developer/projects/wevory', browserstudio: '/developer/projects/browser-studio' };
const OUT = path.join(ROOT, 'qa');
fs.rmSync(OUT, { recursive: true, force: true });

build();
const srv = await startServer({});
const browser = await chromium.launch();
const report = [];
for (const w of WIDTHS) {
  fs.mkdirSync(path.join(OUT, String(w)), { recursive: true });
  const ctx = await browser.newContext({ viewport: { width: w, height: w < 768 ? 800 : 900 }, isMobile: w < 768, hasTouch: w < 768, deviceScaleFactor: 1, bypassCSP: true /* only so axe-core can be injected; CSP itself is covered by tests/csp.test.mjs */, reducedMotion: 'reduce' }); // final layout of every section; motion is checked separately below
  for (const [name, p] of Object.entries(PAGES)) {
    const page = await ctx.newPage();
    await page.route(/challenges\.cloudflare\.com|cloudflareinsights\.com/, r => r.abort());
    if (name === 'home') await page.clock.setFixedTime(new Date('2027-01-02T12:00:00Z'));
    await page.goto(srv.url + p, { waitUntil: 'networkidle' });
    // scroll through so scroll-triggered reveals run, then return to the top
    const h = await page.evaluate(() => document.documentElement.scrollHeight);
    for (let y = 0; y < h; y += 500) { await page.evaluate(v => scrollTo(0, v), y); await page.waitForTimeout(60); }
    await page.evaluate(() => scrollTo(0, 0)); await page.waitForTimeout(1600);
    const checks = await page.evaluate(() => {
      const vw = innerWidth, out = { overflowPx: document.documentElement.scrollWidth - vw, wide: [], smallTargets: [], overlaps: 0 };
      for (const el of document.querySelectorAll('body *')) {
        const r = el.getBoundingClientRect(), cs = getComputedStyle(el);
        if (!r.width || cs.visibility === 'hidden' || cs.display === 'none' || el.closest('.marquee,[aria-hidden="true"],.wipe,.confetti-layer,.b3,.book3d')) continue;
        if (r.right > vw + 1 && cs.position !== 'fixed') out.wide.push((el.className && String(el.className).slice(0, 40)) || el.tagName);
        if (el.matches('a,button,input,select,textarea,[role=button]') && !el.matches('.skip,.hp *,.prose a,p a,li a,.consent a,.breadcrumb a,.cf-note a,.muted a,.lead a,.faint a,.site-footer a') && (r.width < 24 || r.height < 24) && el.type !== 'hidden' && !(el.closest('label') && el.closest('label').getBoundingClientRect().height >= 24 && el.closest('label').getBoundingClientRect().width >= 24)) out.smallTargets.push(el.textContent.trim().slice(0, 30) || el.getAttribute('aria-label') || el.tagName);
      }
      // Overlapping text: visible elements that own text directly, whose boxes intersect by more than 4px each way
      // and are not nested in one another. Decorative/animated layers are excluded as above.
      const texts = [...document.querySelectorAll('body *')].filter(el => {
        if (el.closest('.marquee,[aria-hidden="true"],.wipe,.confetti-layer,.b3,.book3d,.sr-only,.skip,script,style,noscript')) return false;
        if (![...el.childNodes].some(n => n.nodeType === 3 && n.textContent.trim())) return false;
        if (el.closest('details:not([open])') && !el.closest('summary')) return false; // closed answers are not painted
        const cs = getComputedStyle(el), r = el.getBoundingClientRect();
        return r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none' && +cs.opacity > 0.05;
      }).map(el => {
        // what is actually painted: the box clipped by every ancestor that hides overflow (closed menus, accordions)
        let r = el.getBoundingClientRect(), box = { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
        for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
          const cs = getComputedStyle(p);
          if (+cs.opacity < 0.05 || cs.visibility === 'hidden') return null;
          if (/(hidden|clip|auto|scroll)/.test(cs.overflow + cs.overflowX + cs.overflowY) || cs.clipPath !== 'none') {
            const c = p.getBoundingClientRect();
            box = { left: Math.max(box.left, c.left), top: Math.max(box.top, c.top), right: Math.min(box.right, c.right), bottom: Math.min(box.bottom, c.bottom) };
          }
        }
        return box.right - box.left > 1 && box.bottom - box.top > 1 ? { el, r: box } : null;
      }).filter(Boolean);
      out.overlapSamples = [];
      for (let i = 0; i < texts.length; i++) for (let j = i + 1; j < texts.length; j++) {
        const a = texts[i], b = texts[j];
        if (a.el.contains(b.el) || b.el.contains(a.el)) continue;
        const ox = Math.min(a.r.right, b.r.right) - Math.max(a.r.left, b.r.left), oy = Math.min(a.r.bottom, b.r.bottom) - Math.max(a.r.top, b.r.top);
        if (ox > 4 && oy > 4) { out.overlaps++; if (out.overlapSamples.length < 5) out.overlapSamples.push(`${a.el.textContent.trim().slice(0, 24)} ⨯ ${b.el.textContent.trim().slice(0, 24)}`); }
      }
      out.wide = [...new Set(out.wide)].slice(0, 8); out.smallTargets = [...new Set(out.smallTargets)].slice(0, 8);
      return out;
    });
    await page.addScriptTag({ content: AXE });
    const axe = await page.evaluate(async () => (await axe.run(document, { runOnly: ['wcag2a', 'wcag2aa', 'best-practice'] })).violations.map(v => ({ id: v.id, impact: v.impact, nodes: v.nodes.length, sample: v.nodes[0]?.target?.join(' ') })));
    await page.screenshot({ path: path.join(OUT, String(w), name + '.png'), fullPage: true });
    report.push({ width: w, page: name, ...checks, axe });
    await page.close();
  }
  await ctx.close();
}
// Motion pass: viewport screenshots while scrolling, to check that animated sections arrive in place and nothing is clipped.
fs.mkdirSync(path.join(OUT, 'motion'), { recursive: true });
for (const w of [390, 1440]) {
  const ctx = await browser.newContext({ viewport: { width: w, height: w < 768 ? 800 : 900 }, isMobile: w < 768, hasTouch: w < 768 });
  for (const name of ['home', 'developer', 'thanks']) {
    const page = await ctx.newPage();
    await page.route(/challenges\.cloudflare\.com|cloudflareinsights\.com/, r => r.abort());
    await page.goto(srv.url + PAGES[name], { waitUntil: 'networkidle' }); await page.waitForTimeout(1800);
    const h = await page.evaluate(() => document.documentElement.scrollHeight), vh = w < 768 ? 800 : 900;
    let i = 0;
    for (let y = 0; y < h - vh / 2 && i < 14; y += vh * 0.9, i++) {
      await page.evaluate(v => scrollTo(0, v), y); await page.waitForTimeout(700);
      const clipped = await page.evaluate(() => [...document.querySelectorAll('.card,.panel,.photo,.terminal,.cta-band,h2')].filter(el => { const r = el.getBoundingClientRect(); return r.top > 0 && r.bottom < innerHeight && (r.left < -2 || r.right > innerWidth + 2); }).length);
      if (clipped) report.push({ width: w, page: name + '@scroll' + i, overflowPx: 0, overlaps: 0, wide: ['in-view element extends past viewport x' + clipped], smallTargets: [], axe: [] });
      await page.screenshot({ path: path.join(OUT, 'motion', `${w}-${name}-${String(i).padStart(2, '0')}.png`) });
    }
    await page.close();
  }
  await ctx.close();
}
await browser.close(); await srv.stop();
fs.writeFileSync(path.join(OUT, 'report.json'), JSON.stringify(report, null, 1));
const issues = report.filter(r => r.overflowPx > 0 || r.overlaps > 0 || r.wide.length || r.smallTargets.length || r.axe.length);
console.log(`${report.length} page renders checked; ${issues.length} with findings`);
for (const r of issues) console.log(r.width, r.page, JSON.stringify({ overflow: r.overflowPx, overlaps: r.overlaps || 0, overlapSamples: r.overlapSamples, wide: r.wide, small: r.smallTargets, axe: r.axe.map(a => `${a.id}(${a.impact})x${a.nodes}: ${a.sample}`) }));
process.exitCode = issues.length ? 1 : 0; // CI fails on any layout, overlap, tap-target or accessibility finding
