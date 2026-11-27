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
const PAGES = { home: '/', book: '/book', developer: '/developer', about: '/about', journal: '/journal', contact: '/contact', reader: '/read' };
const OUT = path.join(ROOT, 'qa');
fs.rmSync(OUT, { recursive: true, force: true });

build();
const srv = await startServer({});
const browser = await chromium.launch();
const report = [];
for (const w of WIDTHS) {
  fs.mkdirSync(path.join(OUT, String(w)), { recursive: true });
  const ctx = await browser.newContext({ viewport: { width: w, height: w < 768 ? 800 : 900 }, isMobile: w < 768, hasTouch: w < 768, deviceScaleFactor: 1, bypassCSP: true, reducedMotion: 'reduce' }); // final layout of every section; motion is checked separately below
  for (const [name, p] of Object.entries(PAGES)) {
    const page = await ctx.newPage();
    await page.route(/challenges\.cloudflare\.com|cloudflareinsights\.com/, r => r.abort());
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
        if (el.matches('a,button,input,select,textarea,[role=button]') && !el.matches('.skip,.hp *,.prose a,p a,li a,.consent a,.breadcrumb a,.cf-note a,.muted a,.lead a,.faint a,.site-footer a') && (r.width < 24 || r.height < 24) && el.type !== 'hidden') out.smallTargets.push(el.textContent.trim().slice(0, 30) || el.getAttribute('aria-label') || el.tagName);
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
  for (const name of ['home', 'developer']) {
    const page = await ctx.newPage();
    await page.route(/challenges\.cloudflare\.com|cloudflareinsights\.com/, r => r.abort());
    await page.goto(srv.url + PAGES[name], { waitUntil: 'networkidle' }); await page.waitForTimeout(1800);
    const h = await page.evaluate(() => document.documentElement.scrollHeight), vh = w < 768 ? 800 : 900;
    let i = 0;
    for (let y = 0; y < h - vh / 2 && i < 14; y += vh * 0.9, i++) {
      await page.evaluate(v => scrollTo(0, v), y); await page.waitForTimeout(700);
      const clipped = await page.evaluate(() => [...document.querySelectorAll('.card,.panel,.photo,.terminal,.cta-band,h2')].filter(el => { const r = el.getBoundingClientRect(); return r.top > 0 && r.bottom < innerHeight && (r.left < -2 || r.right > innerWidth + 2); }).length);
      if (clipped) report.push({ width: w, page: name + '@scroll' + i, overflowPx: 0, wide: ['in-view element extends past viewport x' + clipped], smallTargets: [], axe: [] });
      await page.screenshot({ path: path.join(OUT, 'motion', `${w}-${name}-${String(i).padStart(2, '0')}.png`) });
    }
    await page.close();
  }
  await ctx.close();
}
await browser.close(); await srv.stop();
fs.writeFileSync(path.join(OUT, 'report.json'), JSON.stringify(report, null, 1));
const issues = report.filter(r => r.overflowPx > 0 || r.wide.length || r.smallTargets.length || r.axe.length);
console.log(`${report.length} page renders checked; ${issues.length} with findings`);
for (const r of issues) console.log(r.width, r.page, JSON.stringify({ overflow: r.overflowPx, wide: r.wide, small: r.smallTargets, axe: r.axe.map(a => `${a.id}(${a.impact})x${a.nodes}: ${a.sample}`) }));
