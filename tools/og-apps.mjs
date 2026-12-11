// Regenerate the two social cards and the reusable announcement banner with Playwright.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const assets = fileURLToPath(new URL('../assets/', import.meta.url));
const dir = path.join(assets, 'img', 'apps');
const font = name => fs.readFileSync(path.join(assets, 'fonts', name)).toString('base64');
const dawn = fs.readFileSync(path.join(dir, 'dearyou-dawn.webp')).toString('base64');
const browser = await chromium.launch(process.platform === 'win32' ? { channel: 'msedge' } : {});
const cards = [
  { file: 'og-50-cent-apps.jpg', title: '50 Cent Apps', line: 'Small price. Meaningful impact.', label: 'By Aakash Priyadarshi', url: 'aakashpriyadarshi.com/apps', width: 1200, height: 630 },
  { file: 'og-dearyou.jpg', title: 'DearYou', line: 'A little kindness, every day.', label: 'Coming soon to Android', url: 'aakashpriyadarshi.com/apps/dearyou', width: 1200, height: 630 },
  { file: 'dearyou-announcement.jpg', title: 'DearYou', line: 'A little kindness, when you need it most.', label: 'Coming soon to Android', url: 'aakashpriyadarshi.com/apps/dearyou', width: 1600, height: 840 }
];

try {
  for (const { file, title, line, label, url, width, height } of cards) {
    const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 });
    await page.setContent(`<!doctype html><html lang="en"><meta charset="utf-8"><style>
      @font-face{font-family:Fraunces;src:url(data:font/woff2;base64,${font('fraunces.woff2')})}
      @font-face{font-family:Inter;src:url(data:font/woff2;base64,${font('inter-500.woff2')})}
      *{box-sizing:border-box}body{margin:0;background:#f4efe3;color:#22362d;font:500 2.08vw Inter,sans-serif}
      main{height:100vh;display:grid;grid-template-columns:51% 49%;position:relative;overflow:hidden}
      section{display:flex;flex-direction:column;justify-content:center;align-items:flex-start;padding:5vw 3.7vw 5vw 6.2vw}
      h1{margin:0;font:400 8.3vw/.98 Fraunces,Georgia,serif;letter-spacing:-.038em}p{margin:1.3vw 0 0}
      .line{font:400 3.1vw/1.22 Fraunces,Georgia,serif;color:#3f594b}.url{position:absolute;bottom:3.5vw;font-size:1.24vw;color:#4c6256}
      .status{font-size:1.33vw;margin-top:2vw;color:#4c6256}.rule{background:#9c7840;width:4.7vw;height:2px;margin-bottom:2vw}
      figure{margin:0;background:url(data:image/webp;base64,${dawn}) 74% center/cover;position:relative}
      figure::after{content:'';position:absolute;inset:0;box-shadow:inset 0 0 0 1.8vw #f4efe3}
      </style><main><section><div class="rule"></div><h1>${title}</h1><p class="line">${line}</p><p class="status">${label}</p><p class="url">${url}</p></section><figure aria-label="Original dawn concept artwork"></figure></main>`);
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: path.join(dir, file), type: 'jpeg', quality: 90 });
    await page.close();
  }
} finally { await browser.close(); }
