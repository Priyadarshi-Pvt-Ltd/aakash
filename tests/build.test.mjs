// Static generation, links, SEO metadata, privacy of the output, and analytics consistency.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawnSync } from 'node:child_process';
import { build, ROOT, DIST } from './helpers.mjs';
import { ga4IdOf } from '../src/analytics.mjs';
import { prefersMarkdown } from '../src/markdown.mjs';
import { catalogFor, mergedListingRows } from '../src/marketplaces.mjs';

let routes, html = {};
const fileFor = r => r === '/' ? path.join(DIST, 'index.html') : path.join(DIST, r, 'index.html');
before(() => {
  routes = build({ BUILD_DATE: '2027-01-02' });
  for (const r of routes) html[r.route] = fs.readFileSync(fileFor(r.route), 'utf8');
});
const site = () => JSON.parse(fs.readFileSync(path.join(ROOT, 'content/site.json'), 'utf8'));
const attr = (h, re) => [...h.matchAll(re)].map(m => m[1]);
const ld = h => attr(h, /<script type="application\/ld\+json">([\s\S]*?)<\/script>/g).map(j => JSON.parse(j));
const ldNodes = h => ld(h).flatMap(block => block['@graph'] || [block]);

test('every route is generated, plus 404, sitemap, robots, llms.txt and manifest', () => {
  for (const r of routes) assert.ok(fs.existsSync(fileFor(r.route)), r.route);
  for (const f of ['404.html', 'sitemap.xml', 'robots.txt', 'llms.txt', 'llms.md', 'site.webmanifest']) assert.ok(fs.existsSync(path.join(DIST, f)), f);
  for (const r of ['/', '/book', '/book/a-happy-man-who-didnt-cry/thank-you', '/about', '/quotes', '/journal', '/read', '/events', '/press', '/privacy', '/contact', '/developer', '/developer/contact']) assert.ok(routes.some(x => x.route === r), r);
});

test('GA4 is opt-in on public pages and absent from sensitive routes', () => {
  const id = ga4IdOf(site().analytics);
  for (const { route, noindex } of routes) {
    const page = html[route];
    if (id && (!noindex || route === '/privacy')) {
      assert.ok(page.includes(`data-ga-id="${id}"`), route);
      assert.match(page, /data-ga-choice[^>]* hidden>/);
    } else assert.doesNotMatch(page, /data-ga-id=|data-ga-choice/, route);
    assert.doesNotMatch(page, /src="https:\/\/www\.googletagmanager\.com/, route);
  }
});

test('Markdown negotiation respects the most specific Accept quality and defaults ties to HTML', () => {
  assert.equal(prefersMarkdown('text/markdown'), true);
  assert.equal(prefersMarkdown('text/markdown;q=0.5,text/*;q=1'), false);
  assert.equal(prefersMarkdown('text/markdown;q=0,text/*;q=1'), false);
  assert.equal(prefersMarkdown('text/markdown;q=0.8,text/html;q=0.5'), true);
  assert.equal(prefersMarkdown('text/markdown;q=0.5,text/html;q=0.8'), false);
  assert.equal(prefersMarkdown('text/*'), false);
  assert.equal(prefersMarkdown('*/*'), false);
});

test('book retailer links are distinct by format and render on the public book pages', () => {
  const expected = [["Amazon Paperback","https://amzn.in/d/07DaddF5"],["Amazon Hardcover","https://amzn.in/d/02dZoap4"],["Ziffybees Paperback","https://ziffybees.com/products/a-happy-man-who-didnt-cry-8627911618?variant=Paperback"],["Ziffybees Hardcover","https://ziffybees.com/products/a-happy-man-who-didnt-cry-8627911618?variant=Hardback"],["Flipkart Paperback","https://www.flipkart.com/happy-man-didn-t-cry/p/itm1e7ed10296da6?pid=9788166213984"],["Flipkart Hardcover","https://www.flipkart.com/happy-man-didn-t-cry/p/itm1e7ed10296da6?pid=9788166214264"]];
  assert.deepEqual(site().book.retailers.filter(r => r.url).map(r => [r.name, r.url]), expected);
  assert.deepEqual(site().book.formats, ['Paperback', 'Hardcover']);
  assert.match(html['/book'], /<dt>Formats<\/dt><dd>Paperback, Hardcover<\/dd>/);
  for (const [name, url] of expected) {
    for (const route of ['/', '/book', '/read']) {
      assert.ok(html[route].includes(`href="${url}" rel="noopener" data-track="retailer_click" data-label="${name}"`), `${route}: ${name}`);
    }
  }
  for (const route of ['/', '/book', '/read']) assert.ok(html[route].includes('href="https://www.amazon.in/dp/B0HYS8CPD5"'), `${route}: India Kindle comes from the marketplace catalogue`);
});

test('marketplace rendering follows the build date and still works without Indian retailer URLs', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aakash-marketplace-build-'));
  try {
    for (const name of ['src', 'content']) fs.cpSync(path.join(ROOT, name), path.join(dir, name), { recursive: true });
    fs.symlinkSync(path.join(ROOT, 'assets'), path.join(dir, 'assets'));
    const sitePath = path.join(dir, 'content/site.json');
    const config = JSON.parse(fs.readFileSync(sitePath, 'utf8'));
    config.book.retailers = config.book.retailers.map(row => ({ ...row, url: '' }));
    fs.writeFileSync(sitePath, JSON.stringify(config));
    const out = path.join(dir, 'out-before');
    const result = spawnSync(process.execPath, ['src/build.mjs'], { cwd: dir, env: { ...process.env, DIST_DIR: out, BUILD_DATE: '2027-02-26' }, encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
    for (const route of ['index.html', 'book/index.html', 'read/index.html']) {
      const page = fs.readFileSync(path.join(out, route), 'utf8');
      assert.match(page, /amazon\.in\/dp\/B0HYS8CPD5/, `${route}: the live KDP catalogue is rendered`);
      assert.doesNotMatch(page, /Notify me at launch/, `${route}: launch-confirmed links should not show the pre-launch CTA`);
    }
    config.book.launchConfirmed = false;
    fs.writeFileSync(sitePath, JSON.stringify(config));
    const prelaunch = path.join(dir, 'out-prelaunch');
    const pending = spawnSync(process.execPath, ['src/build.mjs'], { cwd: dir, env: { ...process.env, DIST_DIR: prelaunch, BUILD_DATE: '2027-02-26' }, encoding: 'utf8' });
    assert.equal(pending.status, 0, pending.stderr);
    assert.match(fs.readFileSync(path.join(prelaunch, 'book/index.html'), 'utf8'), /Notify me at launch/);
    assert.doesNotMatch(fs.readFileSync(path.join(prelaunch, 'book/index.html'), 'utf8'), /amazon\.in\/dp\/B0HYS8CPD5/);
    config.book.launchConfirmed = true;
    fs.writeFileSync(sitePath, JSON.stringify(config));
    const after = path.join(dir, 'out-after');
    const retired = spawnSync(process.execPath, ['src/build.mjs'], { cwd: dir, env: { ...process.env, DIST_DIR: after, BUILD_DATE: '2027-02-27' }, encoding: 'utf8' });
    assert.equal(retired.status, 0, retired.stderr);
    for (const route of ['index.html', 'book/index.html', 'read/index.html']) {
      const page = fs.readFileSync(path.join(after, route), 'utf8');
      assert.doesNotMatch(page, /amazon\.in\/dp\/B0HYS8CPD5/, `${route}: the India Kindle URL retires on the configured date`);
    }
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('marketplace admin rows merge static listings with saved replacements and withdrawals', () => {
  const book = site().book;
  const initial = mergedListingRows(book, []);
  for (const format of ['kindle', 'paperback', 'hardcover']) {
    assert.ok(initial.some(row => row.market === 'US' && row.format === format && row.published), `US ${format} is editable from its static listing`);
  }
  const withdrawn = { market: 'US', format: 'paperback', asin: 'B0HYDKVRXS', published: false, verifiedOn: null };
  const edited = mergedListingRows(book, [withdrawn]);
  assert.equal(edited.filter(row => row.market === 'US' && row.format === 'paperback').length, 1);
  assert.equal(edited.find(row => row.market === 'US' && row.format === 'paperback').published, false);
  assert.equal(catalogFor(book, [withdrawn], '2027-01-02').kdp.some(row => row.market === 'US' && row.format === 'paperback'), false);
  const savedUSKindle = { market: 'US', format: 'kindle', asin: 'B0TEST004A', published: true, verifiedOn: '2027-01-02', indiaKindle: true };
  const withIndiaFallback = catalogFor(book, [savedUSKindle], '2027-01-02').kdp;
  assert.equal(withIndiaFallback.filter(row => row.market === 'IN' && row.format === 'kindle').length, 1, 'fallback checks the merged static and saved listings together');
});

test('a Hindi-first catalogue keeps distinct English and Hindi trailer links and players', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'film-order-'));
  try {
    for (const name of ['src', 'content']) fs.cpSync(path.join(ROOT, name), path.join(dir, name), { recursive: true });
    fs.symlinkSync(path.join(ROOT, 'assets'), path.join(dir, 'assets'));
    const file = path.join(dir, 'content/films.json');
    const films = JSON.parse(fs.readFileSync(file, 'utf8'));
    const hindi = films.filter(f => f.lang === 'hi');
    const english = films.filter(f => !f.lang || f.lang === 'en');
    fs.writeFileSync(file, JSON.stringify([...hindi, ...english]));
    const out = path.join(dir, 'out');
    const result = spawnSync(process.execPath, ['src/build.mjs'], {
      cwd: dir, env: { ...process.env, DIST_DIR: out, BUILD_DRAFTS: '' }, encoding: 'utf8'
    });
    assert.equal(result.status, 0, result.stderr);
    const expected = [english[0].slug, hindi[0].slug];
    for (const route of ['index.html', 'book/index.html']) {
      const h = fs.readFileSync(path.join(out, route), 'utf8');
      const links = attr(h, /href="\/films\/([^"]+)" data-trailer/g);
      assert.deepEqual([...new Set(links)], expected);
      assert.deepEqual(attr(h, /<dialog class="cinema"[^>]* data-film="([^"]+)"/g), expected);
    }
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('film links, metadata and reader downloads point to the same media', () => {
  const films = JSON.parse(fs.readFileSync(path.join(ROOT, 'content/films.json'), 'utf8'));
  const guide = fs.readFileSync(path.join(DIST, 'films.md'), 'utf8');
  const sitemap = fs.readFileSync(path.join(DIST, 'sitemap.xml'), 'utf8');
  assert.ok(sitemap.includes('xmlns:video="http://www.google.com/schemas/sitemap-video/1.1"'));
  const entries = new Map([...sitemap.matchAll(/<url><loc>([^<]+)<\/loc>([\s\S]*?)<\/url>/g)].map(([, url, xml]) => [url, xml]));
  assert.equal((sitemap.match(/<video:video>/g) || []).length, films.length);
  const messages = JSON.parse(fs.readFileSync(path.join(ROOT, 'content/film-messages.json'), 'utf8'));
  assert.equal(films.filter(f => f.lang === 'hi').length, 2);
  for (const { slug, seconds, lang = 'en' } of films) {
    const route = '/films/' + slug;
    const video = ld(html[route])[0]['@graph'].find(n => n['@type'] === 'VideoObject');
    assert.equal(video.duration, 'PT' + seconds + 'S');
    assert.equal(video.inLanguage, lang);
    assert.ok(html[route].includes(`<html lang="${lang}"`));
    assert.ok(html[route].includes(`srclang="${lang}"`));
    assert.ok(html[route].includes(encodeURIComponent(messages[lang] + '\n' + video.url)));
    assert.ok(messages[lang].endsWith('📖 ' + site().siteUrl + '/book'));
    assert.equal(video.url, site().siteUrl + route);
    const entry = entries.get(video.url);
    assert.ok(entry.includes(`<video:content_loc>${video.contentUrl}</video:content_loc>`));
    assert.ok(entry.includes(`<video:thumbnail_loc>${video.thumbnailUrl}</video:thumbnail_loc>`));
    assert.ok(entry.includes(`<video:duration>${seconds}</video:duration>`));
    assert.match(entry, /<video:title>[^<]+<\/video:title>/);
    assert.match(entry, /<video:description>[^<]+<\/video:description>/);
    assert.match(video.transcript, /Aakash Priyadarshi|आकाश प्रियदर्शी/);
    if (lang === 'hi') assert.match(video.transcript, /[अ-ह]/);
    assert.ok(!video.transcript.includes('-->'));
    assert.match(html[route], /<details class="film-transcript">[\s\S]*?(?:Aakash Priyadarshi|आकाश प्रियदर्शी)[\s\S]*?<\/details>/);
    assert.ok(guide.includes(route));
    assert.match(html[route], /<video controls playsinline preload="none"/);
    for (const media of [video.contentUrl, video.thumbnailUrl]) {
      const file = new URL(media).pathname;
      assert.ok(html[route].includes(file));
      assert.ok(fs.statSync(path.join(DIST, file)).size > 0);
    }
    for (const page of [html['/films'], html['/book/a-happy-man-who-didnt-cry/thank-you']]) {
      assert.ok(page.includes('href="' + route + '"'));
      assert.ok(page.includes('download="' + slug + '.mp4"'));
      assert.ok(page.includes(encodeURIComponent(site().siteUrl + route + '?utm_source=whatsapp')));
    }
  }
  for (const key of ['scholar', 'leetcode']) {
    const profile = site().person.links[key];
    assert.ok(html['/developer'].includes(profile.replace('&', '&amp;')));
    assert.ok(ld(html['/'])[0]['@graph'].find(n => n['@type'] === 'Person').sameAs.includes(profile));
  }
});

test('book reader QR route shows a book-specific thank-you note', () => {
  const route = '/book/a-happy-man-who-didnt-cry/thank-you';
  assert.match(html[route], /<h1 class="h1">Thank you for reading\.<\/h1>/);
  assert.match(html[route], /Thank you for spending time with <em>A Happy Man Who Didn&#39;t Cry<\/em>/);
  assert.match(html[route], /href="\/apps\/dearyou">Explore DearYou/);
  assert.match(html[route], /data-share data-url="https:\/\/aakashpriyadarshi\.com\/book"/);
  assert.match(html[route], /data-signup="reader-updates" method="post" action="\/api\/subscribe"/);
  assert.doesNotMatch(html[route], /Expected \d|Expected mid-|Expected Mid-/);
  assert.match(html[route], /<span class="foot-book-cap"><span>A Happy Man Who Didn&#39;t Cry<\/span>/);
  const sitemap = fs.readFileSync(path.join(DIST, 'sitemap.xml'), 'utf8');
  assert.match(sitemap, /https:\/\/aakashpriyadarshi\.com\/book\/a-happy-man-who-didnt-cry\/thank-you/);
});

test('all internal links and assets resolve', () => {
  const known = new Set(routes.map(r => r.route));
  const redirects = new Set(['/projects', '/newsletter', '/media', '/excerpt', '/thoughts', '/dev', '/home']);
  // served by the server from dist/.admin (sign-in, shop, partner programme): each must have its built page
  const served = { '/login': 'login', '/book/buy': 'buy', '/book/collectors-edition': 'collectors', '/partners': 'partners-apply' };
  for (const f of Object.values(served)) assert.ok(fs.existsSync(path.join(DIST, '.admin', f + '.html')), f);
  const missing = [];
  for (const [r, h] of Object.entries(html)) for (const href of attr(h, /(?:href|src|srcset)="(\/[^"#?]*)/g)) {
    const p = href.replace(/\/$/, '') || '/';
    if (known.has(p) || redirects.has(p) || served[p] || p.startsWith('/api/')) continue;
    if (!fs.existsSync(path.join(DIST, p))) missing.push(`${r} → ${href}`);
  }
  assert.deepEqual(missing, []);
});

test('final book cover, publisher credit and press downloads stay in sync', () => {
  const press = html['/press'];
  assert.match(press, /Front cover \(PNG\)/);
  assert.match(press, /href="\/assets\/press\/book-cover-front\.png"/);
  assert.match(press, /Full cover wrap \(PNG\)/);
  assert.match(press, /href="\/assets\/press\/book-cover-full\.png"/);
  assert.match(press, /href="\/assets\/press\/book-back-full\.jpg"/);
  assert.equal(site().book.publisher, 'Clever Fox Publishing');
  assert.match(html['/book'], /<dt>Publisher<\/dt><dd>Clever Fox Publishing<\/dd>/);
  for (const route of ['/', '/book', '/apps/dearyou']) assert.match(html[route], /\/assets\/img\/book-cover\.(?:webp|jpg)/, route);
  const ogHash = createHash('sha1').update(fs.readFileSync(path.join(ROOT, 'assets/img/og-book.jpg'))).digest('hex').slice(0, 8);
  assert.match(html['/'], new RegExp(`/assets/img/og-book\\.jpg\\?v=${ogHash}`), 'social previews use the refreshed book image');

  const front = fs.readFileSync(path.join(ROOT, 'assets/press/book-cover-front.png'));
  const wrap = fs.readFileSync(path.join(ROOT, 'assets/press/book-cover-full.png'));
  assert.equal(front.readUInt32BE(16), 967, 'front cover width');
  assert.equal(front.readUInt32BE(20), 1458, 'front cover height');
  assert.equal(wrap.readUInt32BE(16), 2041, 'full wrap width');
  assert.equal(wrap.readUInt32BE(20), 1458, 'full wrap height');
  for (const file of [
    'assets/img/book-cover.jpg', 'assets/img/book-cover.webp', 'assets/img/book-back.jpg', 'assets/img/book-back.webp',
    'assets/img/og-book.jpg', 'assets/img/shop-paperback.jpg', 'assets/img/shop-paperback.webp',
    'assets/img/shop-kindle.jpg', 'assets/img/shop-kindle.webp', 'assets/img/shop-hardcover.jpg',
    'assets/img/shop-hardcover.webp', 'assets/img/shop-unspoken-banner.jpg', 'assets/img/shop-unspoken-banner.webp',
    'assets/img/shop-unspoken-flatlay.jpg', 'assets/img/shop-unspoken-flatlay.webp',
    'assets/img/shop-unspoken-open.jpg', 'assets/img/shop-unspoken-open.webp',
    'assets/img/shop-unspoken-items.jpg', 'assets/img/shop-unspoken-items.webp', 'assets/img/box/book.webp',
    'assets/press/book-back-full.jpg'
  ]) assert.ok(fs.statSync(path.join(ROOT, file)).size > 0, file);
  const mail = fs.readFileSync(path.join(ROOT, 'src/mail.mjs'), 'utf8');
  assert.match(mail, /assets\/img\/book-cover\.jpg\?v=\$\{BOOK_COVER_VERSION\}" width="40" height="60"/);
});

test('the author and developer use one favicon and the matching home-screen icons', () => {
  const icon = html['/'].match(/<link rel="icon" href="([^" ]+favicon\.svg\?v=[0-9a-f]{8})"/)[1];
  for (const route of ['/', '/developer']) {
    assert.ok(html[route].includes(`rel="icon" href="${icon}"`), route);
    assert.match(html[route], /href="\/assets\/img\/icon-32\.png\?v=[0-9a-f]{8}" sizes="32x32"/);
    assert.match(html[route], /rel="apple-touch-icon" href="\/assets\/img\/icon-180\.png\?v=[0-9a-f]{8}" sizes="180x180"/);
  }
  assert.ok(html['/developer'].includes(`href="${icon}#ap"`), 'the developer mark uses the favicon geometry');
  const manifest = JSON.parse(fs.readFileSync(path.join(DIST, 'site.webmanifest'), 'utf8'));
  const expectedManifestIcons = [];
  for (const size of [32, 180, 512]) {
    const file = `icon-${size}.png`;
    const png = fs.readFileSync(path.join(DIST, 'assets', 'img', file));
    assert.equal(png.readUInt32BE(16), size, 'PNG width');
    assert.equal(png.readUInt32BE(20), size, 'PNG height');
    if (size !== 32) {
      const version = createHash('sha1').update(png).digest('hex').slice(0, 8);
      expectedManifestIcons.push({ src: `/assets/img/${file}?v=${version}`, sizes: `${size}x${size}`, type: 'image/png' });
    }
  }
  assert.deepEqual(manifest.icons, expectedManifestIcons);
});

test('each page has a title, description, canonical URL and page-specific Open Graph tags', () => {
  const titles = new Set();
  for (const [r, h] of Object.entries(html)) {
    const title = (h.match(/<title>([^<]+)<\/title>/) || [])[1];
    assert.ok(title && title.length > 10, `${r} title`); titles.add(title);
    assert.match(h, /<meta name="description" content="[^"]{30,}"/, `${r} description`);
    const canon = (h.match(/<link rel="canonical" href="([^"]+)"/) || [])[1];
    assert.equal(canon, 'https://aakashpriyadarshi.com' + (r === '/' ? '/' : r), `${r} canonical`);
    assert.match(h, new RegExp(`<meta property="og:url" content="${canon.replace(/[.?]/g, '\\$&')}"`), `${r} og:url`);
    assert.match(h, /<meta property="og:image" content="https:\/\/aakashpriyadarshi\.com\/assets\/img\/[^"]+"/, `${r} og:image`);
  }
  assert.equal(titles.size, Object.keys(html).length, 'titles are unique');
  assert.doesNotMatch(fs.readFileSync(path.join(DIST, '404.html'), 'utf8'), /rel="canonical"/);
});

test('quotes have their own share images; articles and the developer side keep their own OG images', () => {
  for (const r of routes.filter(r => r.route.startsWith('/quotes/'))) assert.match(html[r.route], /og:image" content="[^"]+\/assets\/img\/quotes\//, r.route);
  assert.match(html['/developer'], /og-developer\.jpg/);
  assert.match(html['/book'], /og:type" content="book"/);
});

test('the app catalogue and DearYou pages ship with honest launch metadata and a live Google Play listing', () => {
  const product = html['/apps/dearyou'];
  assert.match(html['/'], /href="\/apps">Apps<\/a>/);
  assert.match(html['/apps'], /og-50-cent-apps\.jpg[\s\S]+href="\/apps\/dearyou"/);
  assert.match(html['/apps'], /class="app-product-caption">A real screen from the DearYou Android app\.<\/figcaption>/);
  assert.match(html['/book'], /A little kindness beyond the book\.[\s\S]+href="\/apps\/dearyou"/);
  assert.match(product, /og-dearyou\.jpg[\s\S]+Available on Google Play/);
  assert.match(product, /\$0\.50[\s\S]+\$4\.99/);
  assert.match(product, /href="https:\/\/play\.google\.com\/store\/apps\/details\?id=com\.fiftycentapps\.dearyou"/);
  assert.match(product, /View on Google Play/);
  assert.doesNotMatch(product, /data-signup="dearyou"/);
  const dearYou = JSON.parse(fs.readFileSync(path.join(ROOT, 'content/apps.json'), 'utf8')).products.find(p => p.slug === 'dearyou');
  assert.equal(dearYou.status, 'available');
  assert.equal(dearYou.playUrl, 'https://play.google.com/store/apps/details?id=com.fiftycentapps.dearyou');
  const app = ld(product)[0]['@graph'].find(n => n['@type'] === 'SoftwareApplication');
  assert.equal(app.operatingSystem, 'Android');
  for (const key of ['aggregateRating', 'datePublished', 'offers', 'downloadUrl']) assert.ok(!(key in app));
  assert.ok(routes.find(r => r.route === '/apps/dearyou/terms')?.noindex);
  assert.match(html['/apps/dearyou/terms'], /Pre-release draft/);
  assert.ok(routes.find(r => r.route === '/apps/dearyou/support' && !r.noindex));
  for (const file of ['og-50-cent-apps.jpg', 'og-dearyou.jpg', 'dearyou-announcement.jpg', 'dearyou-qr.png', 'dearyou-qr-bookfair.png']) {
    assert.ok(fs.statSync(path.join(DIST, 'assets/img/apps', file)).size > 0, file);
  }
});

test('DearYou FAQ reflects its current release and privacy policy', () => {
  const product = html['/apps/dearyou'];
  assert.ok(product.includes('<summary>What is DearYou?</summary><p>DearYou is an Android wellbeing companion'));
  assert.ok(product.includes('<summary>How will my private information be handled?</summary><p>The first Android release keeps your journal and memories on your device and does not use cloud AI. Read the published DearYou privacy policy for details.'));
  assert.doesNotMatch(product, /planned Android wellbeing companion|launch privacy policy will describe|Supported languages will be confirmed closer to release/);
});

test('expired preference links direct readers to support without asking them to sign up again', () => {
  const site = fs.readFileSync(path.join(DIST, 'assets/site.js'), 'utf8');
  assert.ok(site.includes('That link has expired or is not valid. If you need help with your email preferences, contact author@aakashpriyadarshi.com.'));
  assert.match(site, /var expired = 'That link has expired or is not valid\. If you need help with your email preferences, contact author@aakashpriyadarshi\.com\.';/);
  assert.ok(site.includes('This address is no longer subscribed, so nothing was changed. If you need help with your email preferences, contact author@aakashpriyadarshi.com.'));
  assert.doesNotMatch(site, /sign up again/i);
});

test('DearYou pages render the four supplied app screens with captions and accessible text', () => {
  const screens = [
    ['today', 'DearYou Today screen with a mood check-in and a daily encouragement card.', 'A check-in for this moment'],
    ['wallpapers', 'DearYou wallpaper screen with a live preview and wallpaper choices.', 'Make the wallpaper yours'],
    ['journey', 'DearYou My Journey screen with sections for important days, goals and small wins.', 'Keep track of small moments'],
    ['circle', 'DearYou My Circle screen with a quiet moment and calming sound options.', 'Take a quiet moment']
  ];
  const product = html['/apps/dearyou'];
  for (const [name, alt, caption] of screens) {
    assert.match(product, new RegExp(`/assets/img/apps/dearyou-screen-${name}\\.png\\?v=`));
    assert.ok(product.includes(`alt="${alt}"`), `${name} screenshot has descriptive alt text`);
    assert.ok(product.includes(`<strong>${caption}</strong>`), `${name} screenshot has a caption`);
    assert.ok(fs.statSync(path.join(DIST, 'assets/img/apps', `dearyou-screen-${name}.png`)).size > 0, `${name} screenshot is copied to the build`);
  }
  assert.equal((product.match(/class="app-screen-card"/g) ?? []).length, 4);
  assert.match(html['/apps'], /class="app-product-image" src="\/assets\/img\/apps\/dearyou-screen-today\.png\?v=/);
});

test('DearYou has a public privacy policy that describes the first Android release and its data controls', () => {
  const route = '/apps/dearyou/privacy';
  const policy = html[route];
  assert.ok(routes.find(r => r.route === route && !r.noindex));
  assert.match(html['/apps/dearyou'], /href="\/apps\/dearyou\/privacy">Read the DearYou privacy policy</);
  assert.match(policy, /<h1>Privacy policy<\/h1>/);
  assert.match(policy, /50 Cent Apps/);
  assert.match(policy, /no cloud AI, in-app purchases/);
  assert.match(policy, /internet access, DearYou asks first/);
  assert.match(policy, /Settings → Your data[\s\S]+Export all my data[\s\S]+Delete all my data/);
  assert.match(policy, /href="mailto:author@aakashpriyadarshi\.com\?subject=DearYou%20privacy"/);
  assert.doesNotMatch(policy, /Pre-release draft/);
});

test('structured data: one Person entity shared across the whole site, connected to Book, WebSite and pages', () => {
  const ids = new Set();
  for (const [r, h] of Object.entries(html)) {
    const blocks = ld(h);
    assert.ok(blocks.length <= 2, `${r} has no more than the page graph and its marketplace data`);
    for (const n of ldNodes(h)) {
      if (n['@type'] === 'Person') ids.add(n['@id']);
      for (const k of ['author', 'creator', 'mainEntity']) if (n[k] && n[k]['@id'] && /#person$/.test(n[k]['@id'])) assert.equal(n[k]['@id'], 'https://aakashpriyadarshi.com/#person', `${r} ${k}`);
    }
  }
  assert.deepEqual([...ids], ['https://aakashpriyadarshi.com/#person']);
  const book = ldNodes(html['/book']).find(n => n['@type'] === 'Book' && n.numberOfPages);
  assert.equal(book.author['@id'], 'https://aakashpriyadarshi.com/#person');
  assert.equal(book.numberOfPages, Number(site().book.pages));
  assert.ok(!('datePublished' in book), 'no publication date until the release is confirmed');
  const kdpBook = ldNodes(html['/book']).find(n => n['@type'] === 'Book' && n.workExample?.some(e => e.identifier?.value === 'B0HYS8CPD5'));
  assert.ok(kdpBook.workExample.some(e => e.identifier.value === 'B0HYS8CPD5' && e.isbn === '9788166213991'));
  const dev = ldNodes(html['/developer']);
  assert.ok(dev.some(n => n['@type'] === 'ProfilePage' && n.mainEntity['@id'].endsWith('/#person')));
  const q = ldNodes(html['/quotes/2020-03-06-rise-up-in-a-good-way']).find(n => n['@type'] === 'Quotation');
  assert.match(q.text, /Rise up in a good way\.$/); assert.equal(q.dateCreated, '2020-03-06');
});

test('sitemap lists exactly the indexable pages; noindex pages are excluded and marked', () => {
  const sm = fs.readFileSync(path.join(DIST, 'sitemap.xml'), 'utf8');
  const locs = attr(sm, /<loc>([^<]+)<\/loc>/g).map(u => u.replace('https://aakashpriyadarshi.com', '') || '/');
  const publicShop = ['/book/buy', '/book/collectors-edition', '/partners'];
  assert.deepEqual(locs.sort(), [...routes.filter(r => !r.noindex).map(r => r.route), ...publicShop].sort());
  for (const r of routes.filter(r => r.noindex)) assert.match(html[r.route], /<meta name="robots" content="noindex/, r.route);
  assert.ok(locs.includes('/developer') && locs.includes('/'), 'author and developer sides are both indexable');
  const robots = fs.readFileSync(path.join(DIST, 'robots.txt'), 'utf8');
  assert.match(robots, /Sitemap: https:\/\/aakashpriyadarshi\.com\/sitemap\.xml/); assert.match(robots, /Disallow: \/api\//); assert.doesNotMatch(robots, /Disallow: \/\s*$/m);
});

test('case studies have links from the public portfolio and from one another', () => {
  const profile = ld(html['/developer'])[0]['@graph'].find(n => n['@type'] === 'ProfilePage');
  const paths = profile.hasPart.map(part => new URL(part.url).pathname);
  assert.deepEqual([...paths].sort(), Object.keys(html).filter(r => r.startsWith('/developer/projects/')).sort());
  for (const route of paths) {
    assert.ok(html['/developer'].includes(`href="${route}"`));
    if (paths.length > 1) assert.ok(paths.some(other => other !== route && html[other].includes(`href="${route}"`)));
  }
  assert.ok(html['/book'].includes('href="/journey"'));
  if (html['/developer/media']) assert.match(html['/developer/media'], /class="card rv"><span class="chip">[^<]*<\/span><h2 /);
  for (const route of ['/developer/research', '/developer/media']) {
    if (html[route]) assert.ok(html['/about'].includes(`href="${route}"`));
  }
});

test('the excerpt approval gate controls both HTML and Markdown chapter output', () => {
  const { excerpt, launchConfirmed } = site().book;
  const on = excerpt.enabled && (launchConfirmed || excerpt.earlyReleaseApproved);
  const readHtml = html['/read'];
  if (!on) {
    assert.doesNotMatch(readHtml, /Aarav was eight years old/);
    assert.match(readHtml, /noindex/);
    assert.ok(!routes.find(r => r.route === '/read' && !r.noindex));
    assert.match(html['/book'], /Read the first chapter for free on launch day\./);
    assert.doesNotMatch(fs.readFileSync(path.join(DIST, 'llms.txt'), 'utf8'), /\/read/);
    assert.ok(!fs.existsSync(path.join(DIST, 'read.md')));
    assert.doesNotMatch(readHtml, /rel="alternate" type="text\/markdown"/);
  } else {
    assert.match(readHtml, /class="story"/);
    const graph = ld(readHtml)[0]['@graph'];
    const sample = graph.find(n => n['@type'] === 'Chapter');
    const book = graph.find(n => n['@type'] === 'Book');
    assert.equal(sample.name, excerpt.title);
    assert.equal(sample.isPartOf['@id'], book['@id']);
    assert.equal(sample.isAccessibleForFree, true);
    assert.equal(book.hasPart['@id'], sample['@id']);
    assert.match(readHtml, /rel="alternate" type="text\/markdown" href="[^\"]+\/read\.md"/);
    const chapter = fs.readFileSync(path.join(ROOT, 'content/excerpt/excerpt.md'), 'utf8').trim();
    assert.ok(fs.readFileSync(path.join(DIST, 'read.md'), 'utf8').endsWith(chapter + '\n'));
  }
  assert.match(readHtml, /data-theme-btn="sepia"/); // reader interface stays intact either way
});

test('the current estimate is labelled as expected until the release date is official', () => {
  const book = site().book;
  const summary = fs.readFileSync(path.join(DIST, 'llms.txt'), 'utf8');
  assert.doesNotMatch(Object.values(html).join('') + summary, /mid-December 2026|Coming December 2026|26 December 2026/i);
  if (book.releaseConfirmed) return;
  const estimate = 'Expected ' + book.releaseDisplay;
  for (const route of ['/', '/book']) assert.ok(html[route].includes(estimate), route);
  assert.ok(html['/'].includes('The expected release date is ' + book.releaseDisplay));
  assert.ok(summary.includes(estimate + ' (exact date not yet confirmed)'));
});

test('the release note is on both book entry points and the New Year assets load only on the homepage', () => {
  const book = site().book;
  if (!book.launchConfirmed && book.releaseUpdate) {
    for (const route of ['/', '/book']) assert.match(html[route], /class="release-update">[^<]+/);
  }
  const active = book.releaseDateISO === '2027-01-05';
  for (const [route, page] of Object.entries(html)) {
    assert.equal(page.includes(' data-new-year>'), route === '/' && active, route);
    assert.equal(page.includes('/assets/new-year.js?'), route === '/' && active, route);
  }
});

test('no private data in the public output: personal email, drafts, unverified career items', () => {
  const guides = fs.readdirSync(DIST).filter(f => f.endsWith('.md') || f === 'llms.txt');
  const all = [...Object.values(html), ...guides.map(f => fs.readFileSync(path.join(DIST, f), 'utf8'))].join('\n');
  // The author explicitly lists this public profile. The same handle remains private in any other context.
  const publicProfile = /https:\/\/leetcode\.com\/u\/aakashm301\/(?=["')])/g;
  assert.doesNotMatch(all.replace(publicProfile, ''), /aakashm301/i);
  assert.doesNotMatch(all, /aakashm301(?:@|%40|&#0*64;|&#x0*40;|&commat;)/i);
  assert.doesNotMatch(all, /Draft for review/);
  for (const d of fs.readdirSync(path.join(ROOT, 'content/journal/drafts'))) {
    const slug = (fs.readFileSync(path.join(ROOT, 'content/journal/drafts', d), 'utf8').match(/^slug: (.+)$/m) || [])[1];
    assert.ok(!fs.existsSync(path.join(DIST, 'journal', slug)), `draft ${slug} must not be built`);
  }
  const career = JSON.parse(fs.readFileSync(path.join(ROOT, 'content/career.json'), 'utf8'));
  for (const sect of ['experience', 'publications', 'patents', 'awards', 'media']) for (const x of career[sect].filter(x => !x.verified)) {
    const label = sect === 'experience' ? x.role : x.title || x.project;
    if (sect === 'experience' && /Mercor/.test(x.org)) continue; // Mercor is described from Aakash's own statement on the existing site
    assert.ok(!all.includes(label), `unverified ${sect}: ${label}`);
  }
  assert.doesNotMatch(all, /Military Suit|secrecy/i);
  assert.ok(!fs.existsSync(path.join(DIST, 'routes.json')));
});

test('excluded projects never appear (brother\'s projects, CJP except Saathi)', () => {
  const all = Object.values(html).join('\n');
  for (const name of ['SafeCircle', 'Education News', 'News Deduplication', 'AutoRCCar', 'detectParking', 'FabricjsDesigningBoard']) assert.ok(!all.includes(name), name);
  assert.match(html['/developer'], /Saathi/);
  assert.doesNotMatch(html['/developer'], /href="[^"]*wevory\.(ai|com)/i, 'Wevory has no live link');
});

test('quotes keep the original wording and dates exactly', () => {
  const q = html['/quotes'];
  for (const s of ["I am gonna win every race of my life. Because I know where&#39;s the finishing line is.", 'suffers the same faith as they did', 'Rise up in a good way.', 'Living is easy when you smile everyday. Dying is easy when you cry everyday.', '(Is a wise person speaking with confidence)']) assert.ok(q.includes(s), s);
  assert.doesNotMatch(q, /You then explained/);
  assert.ok(q.includes('Here the 2nd person accepts his weakness and is ready to improve them and become better. But the 1st person is only concentrated on his strength and ignores his weaknesses. The reason why the 2nd person will win any battle of his life.'));
  assert.ok(q.includes('1. You teach the people how to treat you.') && q.includes('2. I know I&#39;ll win because I&#39;m weak.'));
  assert.match(q, /Originally shared on <a href="https:\/\/www\.instagram\.com\/aakash_the_wise/);
  assert.match(q, /datetime="2018-02-03"[^<]*>3 February 2018/);
});

test('analytics: every event the frontend can send is on the server allowlist, and vice versa where expected', () => {
  const server = fs.readFileSync(path.join(ROOT, 'src/server.mjs'), 'utf8');
  const allow = new Set(JSON.parse('[' + server.match(/const EVENTS = new Set\(\[([\s\S]*?)\]\)/)[1].replace(/'/g, '"') + ']'));
  const js = fs.readFileSync(path.join(ROOT, 'assets/site.js'), 'utf8');
  const sent = new Set([...attr(js, /track\('([a-z_]+)'/g), ...Object.values(html).flatMap(h => attr(h, /data-track="([a-z_]+)"/g)), ...Object.values(html).flatMap(h => attr(h, /data-view-event="([a-z_]+)"/g))]);
  const missing = [...sent].filter(e => !allow.has(e));
  assert.deepEqual(missing, [], 'frontend events missing from the server allowlist');
  for (const must of ['book_turn', 'mode_switch', 'signup_start', 'signup_success', 'signup_error', 'confirm_page_view', 'excerpt_progress', 'retailer_click', 'signed_copy_request', 'contact_success', 'project_view', 'cv_download', 'yay_click', 'pageview']) assert.ok(allow.has(must), must);
  assert.ok(sent.has('book_turn') && sent.has('yay_click') && sent.has('project_view'));
});

test('[review #6] the public /subscribed page does not claim a verified confirmation', () => {
  assert.match(html['/subscribed'], /data-view-event="confirm_page_view"/);
  const server = fs.readFileSync(path.join(ROOT, 'src/server.mjs'), 'utf8');
  assert.doesNotMatch(server, /'signup_confirmed'/);
});

test('privacy policy describes the real services and the contact form', () => {
  const p = html['/privacy'];
  for (const s of ['Resend', 'Kit', 'Turnstile', 'Cloudflare Web Analytics', 'Railway', 'contact form', 'double opt-in', 'unsubscribe', 'International processing', 'kit.com/privacy', 'resend.com/legal/privacy-policy', 'cloudflare.com/privacypolicy', 'railway.com/legal/privacy']) assert.ok(p.includes(s), s);
});

test('privacy policy describes optional Analytics cookies only when GA4 is configured', () => {
  const enabled = html['/privacy'];
  assert.match(enabled, /Google Analytics cookies are set only after you allow Analytics/);
  assert.match(enabled, /ap-ga-consent/);
  assert.doesNotMatch(enabled, /No tracking cookies are set by this site/);

  const sitePath = path.join(ROOT, 'content/site.json');
  const original = fs.readFileSync(sitePath);
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'aakash-ga-disabled-'));
  try {
    const config = JSON.parse(original.toString('utf8'));
    config.analytics.ga4Id = '';
    fs.writeFileSync(sitePath, JSON.stringify(config, null, 2) + '\n');
    build({ DIST_DIR: out });
    const disabled = fs.readFileSync(path.join(out, 'privacy/index.html'), 'utf8');
    assert.match(disabled, /No tracking cookies are set by this site/);
    assert.doesNotMatch(disabled, /Google Analytics cookies are set only after you allow Analytics/);
  } finally {
    fs.writeFileSync(sitePath, original);
    fs.rmSync(out, { recursive: true, force: true });
  }
});

test('self-hosted fonts only: no Google Fonts requests', () => {
  for (const h of Object.values(html)) assert.doesNotMatch(h, /fonts\.(googleapis|gstatic)\.com/);
  assert.ok(fs.existsSync(path.join(DIST, 'assets/fonts/fraunces.woff2')));
});

test('career: founder roles stay separate from employment; verified history, education, research and media are visible', () => {
  const d = html['/developer'];
  assert.match(d, /class="sub-h rv">Founder<\/h3>[\s\S]*Wevory[\s\S]*Orivraa[\s\S]*class="sub-h rv">Employment<\/h3>/);
  for (const s of ['Full Stack Engineer · Mercor Intelligence', 'Lecturer in Computer Science · Wirral Met College', 'Senior Software Developer · Bihar Construction', 'Automation Engineer Intern', 'MSc Computer Science', 'Distinction', 'Electronics and Instrumentation Engineering', 'Certifications']) assert.ok(d.includes(s), s);
  const r = html['/developer/research'];
  for (const s of ['Multimodal Cross-Modal Transfer Learning', 'Industrial Load Lifting Robotic Arm Exosuit', '41st Jawaharlal Nehru National Science Exhibition', 'Patna Open Taekwondo']) assert.ok(r.includes(s), s);
  assert.doesNotMatch(r, /MILITARY|Military/);
  const m = html['/developer/media'];
  assert.ok(m.includes('NMF News') && m.includes('Dainik Bhaskar')); assert.doesNotMatch(m, /niteeshsherpuri|Army/);
  assert.doesNotMatch(d + r, /65%|88%|40% reduction/, 'no self-reported percentages');
});

test('journal: RSS feed is valid and lists only published essays; Facebook share is offered', () => {
  const feed = fs.readFileSync(path.join(DIST, 'journal/feed.xml'), 'utf8');
  assert.match(feed, /^<\?xml version="1.0" encoding="UTF-8"\?>\n<rss version="2.0"/);
  assert.match(feed, /<atom:link href="https:\/\/aakashpriyadarshi\.com\/journal\/feed\.xml" rel="self"/);
  for (const d of fs.readdirSync(path.join(ROOT, 'content/journal/drafts'))) {
    const slug = fs.readFileSync(path.join(ROOT, 'content/journal/drafts', d), 'utf8').match(/^slug: (.+)$/m)[1];
    assert.ok(!feed.includes(slug), 'draft in feed: ' + slug);
  }
  const src = fs.readFileSync(path.join(ROOT, 'src/build.mjs'), 'utf8');
  assert.match(src, /facebook\.com\/sharer\/sharer\.php/);
});

test('journal: scheduled essays stay unpublished until their date, then appear in pages, sitemap and RSS', async () => {
  const { execFileSync } = await import('node:child_process');
  const f = path.join(ROOT, 'content/journal/zz-test-scheduled.md');
  fs.writeFileSync(f, '---\ntitle: A scheduled test essay\nslug: zz-scheduled-test\ncategory: Test\nstatus: ready\ndate: 2099-01-01\nsummary: Test only.\n---\n\nBody text for the scheduled essay.\n');
  const out = path.join(ROOT, '.build/dist-sched');
  try {
    execFileSync(process.execPath, ['src/build.mjs'], { cwd: ROOT, env: { ...process.env, DIST_DIR: out, BUILD_DATE: '2098-12-31' } });
    assert.ok(!fs.existsSync(path.join(out, 'journal/zz-scheduled-test')));
    assert.equal(JSON.parse(fs.readFileSync(path.join(out, '.schedule.json'), 'utf8')).next, '2099-01-01');
    execFileSync(process.execPath, ['src/build.mjs'], { cwd: ROOT, env: { ...process.env, DIST_DIR: out, BUILD_DATE: '2099-01-01' } });
    assert.ok(fs.existsSync(path.join(out, 'journal/zz-scheduled-test/index.html')));
    assert.match(fs.readFileSync(path.join(out, 'journal/feed.xml'), 'utf8'), /zz-scheduled-test/);
    assert.match(fs.readFileSync(path.join(out, 'sitemap.xml'), 'utf8'), /journal\/zz-scheduled-test/);
    const page = fs.readFileSync(path.join(out, 'journal/zz-scheduled-test/index.html'), 'utf8');
    assert.match(page, /article:published_time" content="2099-01-01"/); assert.match(page, /application\/rss\+xml/);
  } finally { fs.rmSync(f, { force: true }); fs.rmSync(out, { recursive: true, force: true }); build(); }
});

test('case studies: every shown metric is verified and links to a repository evidence file; diagrams are real files', () => {
  const projects = JSON.parse(fs.readFileSync(path.join(ROOT, 'content/projects.json'), 'utf8'));
  const list = projects.projects || projects;
  for (const p of list) {
    for (const m of (p.detail?.metrics || []).filter(m => m.verified)) {
      assert.match(m.source || '', /^https:\/\/github\.com\/aakash-priyadarshi\/[^/]+\/blob\/[^/]+\/evidence\//, `${p.slug}: ${m.label} lacks an evidence source`);
      assert.ok(m.source.startsWith(p.repo + '/'), `${p.slug}: source is not in the project's own repo`);
    }
    for (const m of p.detail?.media || []) {
      if (m.src && m.src.startsWith('/assets/')) assert.ok(fs.existsSync(path.join(ROOT, m.src)), 'missing media ' + m.src);
      if (m.type === 'code') assert.ok(m.text && m.text.length > 20);
    }
  }
  // SkyGuard's build-week submission is confidential: no repository link, evidence, metrics or diagrams
  const sg = fs.readFileSync(path.join(DIST, 'developer/projects/skyguard-ai/index.html'), 'utf8');
  assert.doesNotMatch(sg, /skyguard-ai-build-week-submission|Verified results|architecture\.svg|116 passed/);
  for (const f of ['developer/index.html', 'llms.txt', 'sitemap.xml']) assert.ok(!fs.readFileSync(path.join(DIST, f), 'utf8').includes('skyguard-ai-build-week-submission'), f);
  assert.ok(!fs.existsSync(path.join(ROOT, 'assets/img/projects/skyguard-ai')));
  const fr = fs.readFileSync(path.join(DIST, 'developer/projects/frontier-long-horizon-env/index.html'), 'utf8');
  assert.match(fr, /Verified results/); assert.match(fr, /245 tests passed/);
  const bs = fs.readFileSync(path.join(DIST, 'developer/projects/browser-studio/index.html'), 'utf8');
  assert.match(bs, /code-diagram/); assert.match(bs, /Playwright executor/);
});

test('new author portrait: About page, Person JSON-LD and the press kit', () => {
  const about = fs.readFileSync(path.join(DIST, 'about/index.html'), 'utf8');
  assert.match(about, /author-portrait\.webp/); assert.match(about, /alt="Aakash Priyadarshi smiling/);
  assert.match(about, /fetchpriority="high"/);
  const home = fs.readFileSync(path.join(DIST, 'index.html'), 'utf8');
  assert.match(home, /"image":"https:\/\/aakashpriyadarshi\.com\/assets\/img\/author-portrait\.jpg"/);
  const press = fs.readFileSync(path.join(DIST, 'press/index.html'), 'utf8');
  assert.match(press, /\/assets\/press\/author-portrait\.jpg/); assert.match(press, /\/assets\/press\/author-photo\.jpg/);
  for (const f of ['assets/img/author-portrait.jpg', 'assets/img/author-portrait.webp', 'assets/press/author-portrait.jpg']) assert.ok(fs.existsSync(path.join(ROOT, f)), f);
});

test('social profiles: Facebook and Linktree are in the author footer and in the structured data', () => {
  const home = fs.readFileSync(path.join(DIST, 'index.html'), 'utf8');
  assert.match(home, /<a href="https:\/\/www\.facebook\.com\/IamPriyadarshi\/" rel="me">Facebook<\/a>/);
  assert.match(home, /<a href="https:\/\/linktr\.ee\/aakashPriyadarshi" rel="me">Linktree<\/a>/);
  const sameAs = home.match(/"sameAs":\[[^\]]*\]/)[0];
  assert.match(sameAs, /facebook\.com\/IamPriyadarshi/); assert.match(sameAs, /linktr\.ee\/aakashPriyadarshi/);
  for (const f of ['llms.txt', 'llms.md']) {
    const llms = fs.readFileSync(path.join(DIST, f), 'utf8');
    assert.match(llms, /- \[Facebook\]\(https:\/\/www\.facebook\.com\/IamPriyadarshi\/\)/, f);
    assert.match(llms, /- \[Linktree\]\(https:\/\/linktr\.ee\/aakashPriyadarshi\)/, f);
  }
  assert.doesNotMatch(fs.readFileSync(path.join(DIST, 'developer/index.html'), 'utf8'), />Facebook<\/a>/);
});

test('the Amazon author profile is linked from author pages, structured data and the public Markdown', () => {
  const url = 'https://www.amazon.com/author/aakashpriyadarshi';
  const anchor = `href="${url}" rel="me">Amazon author profile</a>`;
  assert.ok(html['/'].split('<footer')[1].includes(anchor));
  for (const route of ['/about', '/book']) {
    assert.ok(html[route].split('<footer')[0].includes(anchor), route);
    assert.ok(ldNodes(html[route]).find(node => node['@type'] === 'Person')?.sameAs.includes(url), route);
  }
  for (const file of ['llms.txt', 'llms.md', 'book.md']) {
    assert.ok(fs.readFileSync(path.join(DIST, file), 'utf8').includes(`[Amazon author profile](${url})`), file);
  }
});

test('social profiles: a profile URL with HTML-sensitive characters is escaped in the footer', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'social-'));
  try {
    fs.cpSync(path.join(ROOT, 'src'), path.join(dir, 'src'), { recursive: true });
    fs.cpSync(path.join(ROOT, 'content'), path.join(dir, 'content'), { recursive: true });
    fs.symlinkSync(path.join(ROOT, 'assets'), path.join(dir, 'assets'));
    const sitePath = path.join(dir, 'content/site.json'); const site = JSON.parse(fs.readFileSync(sitePath, 'utf8'));
    site.person.links.facebook = 'https://www.facebook.com/x?a=1&copy=2"onclick="y';
    fs.writeFileSync(sitePath, JSON.stringify(site, null, 2));
    const out = path.join(dir, 'out');
    const r = spawnSync(process.execPath, [path.join(dir, 'src/build.mjs')], { cwd: dir, env: { ...process.env, DIST_DIR: out, BUILD_DRAFTS: '' }, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    const link = fs.readFileSync(path.join(out, 'index.html'), 'utf8').match(/<a [^>]*>Facebook<\/a>/)[0];
    assert.equal(link, '<a href="https://www.facebook.com/x?a=1&amp;copy=2&quot;onclick=&quot;y" rel="me">Facebook</a>');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("home leads with the book title and keeps the author’s own lines", () => {
  const home = fs.readFileSync(path.join(DIST, 'index.html'), 'utf8');
  const h1 = home.match(/<h1[^>]*>([\s\S]*?)<\/h1>/)[1].replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
  assert.equal(h1.replaceAll('&#39;', "'"), site().book.title);
  assert.ok(home.replace(/<[^>]+>/g, '').includes('What we carry, and never let anyone see.'));
  assert.match(home, /<p class="foot-line">Engineer by day, storyteller by night\.<\/p>/);
  assert.doesNotMatch(home, /reading all night/);
});

test('SEO: breadcrumbs on inner pages, FAQ data on the home page, preview-friendly robots meta, a heading on every quote page', () => {
  const ld = f => attr(fs.readFileSync(path.join(DIST, f), 'utf8'), /<script type="application\/ld\+json">([\s\S]*?)<\/script>/g).flatMap(block => {
    const parsed = JSON.parse(block); return parsed['@graph'] || [parsed];
  });
  const crumbs = f => ld(f).find(n => n['@type'] === 'BreadcrumbList').itemListElement.map(i => [i.name, i.item.replace('https://aakashpriyadarshi.com', '')]);
  assert.deepEqual(crumbs('book/index.html'), [['Home', '/'], ['The book', '/book']]);
  assert.deepEqual(crumbs('developer/projects/wevory/index.html'), [['Home', '/'], ['Developer', '/developer'], ['Wevory', '/developer/projects/wevory']]);
  assert.equal(crumbs('quotes/2023-10-27-smile-and-cry/index.html')[1][0], 'Thoughts');
  assert.equal(ld('index.html').some(n => n['@type'] === 'BreadcrumbList'), false, 'no breadcrumb on the home page');
  const faq = ld('index.html').find(n => n['@type'] === 'FAQPage');
  const home = fs.readFileSync(path.join(DIST, 'index.html'), 'utf8');
  assert.equal(faq.mainEntity.length, (home.match(/<details class="faq/g) || []).length, 'FAQ data matches the visible questions');
  for (const q of faq.mainEntity) { assert.ok(home.includes(q.name.replace(/'/g, '&#39;')) || home.includes(q.name)); assert.doesNotMatch(q.acceptedAnswer.text, /<|&#39;/); }
  assert.match(home, /<meta name="robots" content="index, follow, max-image-preview:large, max-snippet:-1">/);
  assert.match(fs.readFileSync(path.join(DIST, 'journal/index.html'), 'utf8'), /<meta name="robots" content="noindex, follow">/);
  assert.match(ld('index.html').find(n => n['@type'] === 'Person').description, /A Happy Man Who Didn't Cry/);
  for (const d of fs.readdirSync(path.join(DIST, 'quotes'))) { const f = path.join(DIST, 'quotes', d, 'index.html'); if (fs.existsSync(f)) assert.equal((fs.readFileSync(f, 'utf8').match(/<h1/g) || []).length, 1, d); }
  for (const f of ['events/index.html', 'press/index.html']) assert.match(fs.readFileSync(path.join(DIST, f), 'utf8'), /<meta name="description" content="[^"]{110,}"/, f);
});

test('the italic display font is preloaded only on pages whose main heading uses it', () => {
  const pre = f => /rel="preload" href="\/assets\/fonts\/fraunces-italic\.woff2"/.test(fs.readFileSync(path.join(DIST, f), 'utf8'));
  assert.equal(pre('index.html'), true); assert.equal(pre('privacy/index.html'), false); assert.equal(pre('developer/index.html'), false);
});

test('the launch is consistent across HTML, search data, public Markdown and the no-script shop', () => {
  const shop = fs.readFileSync(path.join(DIST, '.admin/buy.html'), 'utf8');
  const editions = ldNodes(html['/book']).find(n => n['@type'] === 'Book' && n.numberOfPages).workExample;
  assert.equal(editions.length, 3);
  const facts = [html['/book'], html['/press'], ...['book.md', 'llms.txt'].map(f => fs.readFileSync(path.join(DIST, f), 'utf8'))];
  for (const page of facts) assert.match(page, /316 pages/);
  for (const page of [...facts, html['/'], html['/read'], shop]) {
    assert.doesNotMatch(page, /314 pages|5 January 2027|operational delay|Be the first to read|new-year\.js|new-year\.css|Notify me at launch/);
    assert.match(page, /₹499/);
    assert.match(page, /₹799/);
  }
  for (const [isbn, format, price, date] of [['9788166213984', 'Paperback', 499, '2026-12-29'], ['9788166214264', 'Hardcover', 799, '2026-12-30'], ['9788166213991', 'EBook']]) {
    const edition = editions.find(e => e.isbn === isbn);
    for (const page of [...facts, shop]) assert.ok(page.includes(isbn));
    assert.equal(edition.bookFormat, 'https://schema.org/' + format);
    assert.equal(edition.datePublished, date);
    assert.equal(edition.numberOfPages, price ? 316 : undefined);
    if (!price) { assert.equal(edition.offers, undefined); continue; }
    assert.equal(edition.offers.length, 3);
    assert.ok(edition.offers.some(offer => offer.url === 'https://www.flipkart.com/happy-man-didn-t-cry/p/itm1e7ed10296da6?pid=' + isbn));
    for (const offer of edition.offers) {
      assert.equal(offer.price, price);
      assert.equal(offer.priceCurrency, 'INR');
      assert.ok(shop.includes(`href="${offer.url}"`));
      assert.equal(offer.availability, undefined);
    }
  }
  assert.match(html['/read'], /Send the first chapter to a friend/);
  assert.match(html['/read'], /og-chapter\.jpg\?v=/);
  if (ga4IdOf(site().analytics)) assert.match(shop, /data-ga-page="\/book\/buy"/);
  assert.match(html['/quotes/2023-10-27-smile-and-cry'], /href="\/read" data-track="excerpt_cta"/);
  assert.match(html['/book/discussion'], /Write to Aakash/);
  assert.match(html['/book/a-happy-man-who-didnt-cry/thank-you'], /review\/create-review\?asin=B0HYDKVRXS/);
});

test('Cloudflare injects the beacon once at the edge and partner intake is approval only', () => {
  assert.doesNotMatch(html['/'], /beacon\.min\.js|data-cf-beacon/);
  assert.match(html['/'], /href="\/partners"/);
  assert.match(html['/book/a-happy-man-who-didnt-cry/thank-you'], /Create my finished-reading card/);
  const page = fs.readFileSync(path.join(DIST, '.admin/partners-apply.html'), 'utf8');
  assert.match(page, /data-apply novalidate>/);
  assert.match(page, /data-join novalidate hidden/);
  assert.match(page, /Up to 10 partners/);
});
