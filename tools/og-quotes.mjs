// Generates a 1200×630 share image for each published quote in content/quotes.json → assets/img/quotes/<slug>.jpg
// Run after adding or editing quotes: npm run og:quotes   (dev-only; needs the Playwright devDependency)
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const { quotes } = JSON.parse(fs.readFileSync(path.join(ROOT, 'content/quotes.json'), 'utf8'));
const font = f => 'data:font/woff2;base64,' + fs.readFileSync(path.join(ROOT, 'assets/fonts', f)).toString('base64');
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const fmt = iso => new Date(iso + 'T00:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1200, height: 630 } });
for (const q of quotes.filter(q => q.published)) {
  const text = q.lines.join(' ');
  const size = text.length > 260 ? 34 : text.length > 170 ? 40 : text.length > 100 ? 48 : 58;
  await page.setContent(`<!doctype html><style>
@font-face{font-family:F;src:url(${font('fraunces.woff2')});font-weight:100 900}
@font-face{font-family:F;src:url(${font('fraunces-italic.woff2')});font-style:italic;font-weight:100 900}
@font-face{font-family:I;src:url(${font('inter-500.woff2')});font-weight:500}
*{margin:0;box-sizing:border-box}body{width:1200px;height:630px;background:radial-gradient(120% 120% at 15% 20%,#2a2219 0%,#12141C 55%,#0d0f15 100%);color:#EDEAE3;font-family:F;padding:70px 90px;display:flex;flex-direction:column;justify-content:space-between}
.k{font-family:I;font-weight:500;font-size:20px;letter-spacing:.28em;text-transform:uppercase;color:#F2B35B}
.q{font-size:${size}px;line-height:1.3;font-weight:400}.q p{margin:0 0 .35em}.em{font-style:italic;color:#F2B35B}
.f{display:flex;justify-content:space-between;align-items:flex-end;font-family:I;font-size:22px;color:#A9ADBB}.f b{font-family:F;font-weight:500;font-size:30px;color:#EDEAE3;display:block}
.mark{position:absolute;right:80px;top:40px;font-size:220px;line-height:1;color:rgba(242,179,91,.12);font-family:F}
</style><div class="mark">”</div><p class="k">${esc(q.theme)} · ${esc(fmt(q.date))}</p>
<div class="q">${q.lines.map(l => `<p>${esc(l)}</p>`).join('')}${q.emphasis ? `<p class="em">${esc(q.emphasis)}</p>` : ''}</div>
<div class="f"><div><b>Aakash Priyadarshi</b>Thoughts across the years</div><div>aakashpriyadarshi.com/quotes</div></div>`);
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: path.join(ROOT, 'assets/img/quotes', q.slug + '.jpg'), type: 'jpeg', quality: 88 });
  console.log('wrote', q.slug);
}
await browser.close();
