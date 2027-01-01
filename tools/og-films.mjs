// Create social previews from the same film stills and fonts used on the site.
import fs from 'node:fs';
import { chromium } from 'playwright';
import { fileURLToPath } from 'node:url';
const file = name => fileURLToPath(new URL('../' + name, import.meta.url));
const data = name => fs.readFileSync(file('assets/' + name)).toString('base64');
const films = JSON.parse(fs.readFileSync(file('content/films.json'), 'utf8'));
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 1200, height: 630 } });
  for (const film of films) {
    await page.setContent(`<!doctype html><meta charset="utf-8"><style>
      @font-face{font-family:Fraunces;src:url(data:font/woff2;base64,${data('fonts/fraunces.woff2')})}
      @font-face{font-family:Inter;src:url(data:font/woff2;base64,${data('fonts/inter-500.woff2')})}
      body{margin:0;background:#12141c;color:#edeae3;font:500 23px Inter;display:grid;grid-template-columns:1fr 504px}
      main{padding:70px 48px 65px 68px;display:flex;flex-direction:column;justify-content:space-between}
      header{display:flex;align-items:center;gap:16px;color:#f2b35b;text-transform:uppercase;letter-spacing:3px;font-size:19px}
      i{border:2px solid;border-radius:50%;padding:12px 12px 12px 16px;display:grid;place-items:center}
      i:before{content:"";border:10px solid transparent;border-right:0;border-left:16px solid}
      h1{font:400 81px/1.04 Fraunces;margin:0;letter-spacing:-2px;text-wrap:balance}
      footer{line-height:1.5;color:#b9bbc8}strong{display:block;color:#f2b35b;font:400 32px/1.4 Fraunces}
      </style><main><header><i></i><span></span></header><h1></h1>
      <footer><strong>A Happy Man Who Didn’t Cry</strong>Aakash Priyadarshi</footer></main>
      <img width="504" height="630" src="data:image/jpeg;base64,${data('img/films/' + film.slug + '.jpg')}">`);
    await page.evaluate(async f => {
      if (f.lang === 'hi') {
        document.documentElement.lang = 'hi';
        document.querySelector('h1').style.cssText = 'font:600 74px/1.3 "ITF Devanagari", sans-serif;letter-spacing:0';
        document.querySelector('header').style.letterSpacing = '0';
      }
      document.querySelector('h1').textContent = f.title;
      document.querySelector('span').textContent = f.format + ' · 0:' + f.seconds;
      await Promise.all([document.fonts.ready, document.images[0].decode()]);
    }, film);
    await page.screenshot({ path: file('assets/img/films/og-' + film.slug + '.jpg'), quality: 90 });
  }
} finally { await browser.close(); }
