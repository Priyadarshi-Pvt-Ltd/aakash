// Static generation, links, SEO metadata, privacy of the output, and analytics consistency.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { build, ROOT, DIST } from './helpers.mjs';

let routes, html = {};
const fileFor = r => r === '/' ? path.join(DIST, 'index.html') : path.join(DIST, r, 'index.html');
before(() => {
  routes = build();
  for (const r of routes) html[r.route] = fs.readFileSync(fileFor(r.route), 'utf8');
});
const site = () => JSON.parse(fs.readFileSync(path.join(ROOT, 'content/site.json'), 'utf8'));
const attr = (h, re) => [...h.matchAll(re)].map(m => m[1]);
const ld = h => attr(h, /<script type="application\/ld\+json">([\s\S]*?)<\/script>/g).map(j => JSON.parse(j));

test('every route is generated, plus 404, sitemap, robots, llms.txt and manifest', () => {
  for (const r of routes) assert.ok(fs.existsSync(fileFor(r.route)), r.route);
  for (const f of ['404.html', 'sitemap.xml', 'robots.txt', 'llms.txt', 'llms.md', 'site.webmanifest']) assert.ok(fs.existsSync(path.join(DIST, f)), f);
  for (const r of ['/', '/book', '/about', '/quotes', '/journal', '/read', '/events', '/press', '/privacy', '/contact', '/developer', '/developer/contact']) assert.ok(routes.some(x => x.route === r), r);
});

test('all internal links and assets resolve', () => {
  const known = new Set(routes.map(r => r.route));
  const redirects = new Set(['/projects', '/newsletter', '/media', '/excerpt', '/thoughts', '/dev', '/home']);
  const missing = [];
  for (const [r, h] of Object.entries(html)) for (const href of attr(h, /(?:href|src|srcset)="(\/[^"#?]*)/g)) {
    const p = href.replace(/\/$/, '') || '/';
    if (known.has(p) || redirects.has(p) || p.startsWith('/api/')) continue;
    if (!fs.existsSync(path.join(DIST, p))) missing.push(`${r} → ${href}`);
  }
  assert.deepEqual(missing, []);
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

test('structured data: one Person entity shared across the whole site, connected to Book, WebSite and pages', () => {
  const ids = new Set();
  for (const [r, h] of Object.entries(html)) {
    const graphs = ld(h);
    assert.ok(graphs.length <= 1, `${r} has a single JSON-LD block`);
    for (const g of graphs) for (const n of g['@graph']) {
      if (n['@type'] === 'Person') ids.add(n['@id']);
      for (const k of ['author', 'creator', 'mainEntity']) if (n[k] && n[k]['@id'] && /#person$/.test(n[k]['@id'])) assert.equal(n[k]['@id'], 'https://aakashpriyadarshi.com/#person', `${r} ${k}`);
    }
  }
  assert.deepEqual([...ids], ['https://aakashpriyadarshi.com/#person']);
  const book = ld(html['/book'])[0]['@graph'].find(n => n['@type'] === 'Book');
  assert.equal(book.author['@id'], 'https://aakashpriyadarshi.com/#person');
  assert.ok(!('datePublished' in book), 'no publication date until the release is confirmed');
  const dev = ld(html['/developer'])[0]['@graph'];
  assert.ok(dev.some(n => n['@type'] === 'ProfilePage' && n.mainEntity['@id'].endsWith('/#person')));
  const q = ld(html['/quotes/2020-03-06-rise-up-in-a-good-way'])[0]['@graph'].find(n => n['@type'] === 'Quotation');
  assert.match(q.text, /Rise up in a good way\.$/); assert.equal(q.dateCreated, '2020-03-06');
});

test('sitemap lists exactly the indexable pages; noindex pages are excluded and marked', () => {
  const sm = fs.readFileSync(path.join(DIST, 'sitemap.xml'), 'utf8');
  const locs = attr(sm, /<loc>([^<]+)<\/loc>/g).map(u => u.replace('https://aakashpriyadarshi.com', '') || '/');
  assert.deepEqual(locs.sort(), routes.filter(r => !r.noindex).map(r => r.route).sort());
  for (const r of routes.filter(r => r.noindex)) assert.match(html[r.route], /<meta name="robots" content="noindex/, r.route);
  assert.ok(locs.includes('/developer') && locs.includes('/'), 'author and developer sides are both indexable');
  const robots = fs.readFileSync(path.join(DIST, 'robots.txt'), 'utf8');
  assert.match(robots, /Sitemap: https:\/\/aakashpriyadarshi\.com\/sitemap\.xml/); assert.match(robots, /Disallow: \/api\//); assert.doesNotMatch(robots, /Disallow: \/\s*$/m);
});

test('the excerpt flag controls the chapter: off means no chapter text anywhere in the output', () => {
  const on = site().book.excerpt.enabled;
  const readHtml = html['/read'];
  if (!on) {
    assert.doesNotMatch(readHtml, /Aarav was eight years old/);
    assert.match(readHtml, /noindex/);
    assert.ok(!routes.find(r => r.route === '/read' && !r.noindex));
    assert.match(html['/book'], /A free excerpt is coming/);
    assert.doesNotMatch(fs.readFileSync(path.join(DIST, 'llms.txt'), 'utf8'), /\/read/);
  } else assert.match(readHtml, /class="story"/);
  assert.match(readHtml, /data-theme-btn="sepia"/); // reader interface stays intact either way
});

test('release wording says "Expected mid-December 2026" until confirmed', () => {
  if (site().book.releaseConfirmed) return;
  assert.match(html['/'], /Expected mid-December 2026/); assert.match(html['/book'], /Expected mid-December 2026/);
  assert.doesNotMatch(html['/'] + html['/book'], /Coming Mid-December|Coming December 2026/);
  assert.match(fs.readFileSync(path.join(DIST, 'llms.txt'), 'utf8'), /Expected mid-December 2026 \(exact date not yet confirmed\)/);
});

test('no private data in the public output: personal email, drafts, unverified career items', () => {
  const all = Object.values(html).join('\n') + fs.readFileSync(path.join(DIST, 'llms.txt'), 'utf8');
  assert.doesNotMatch(all, /aakashm301/i);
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
  assert.match(q, /datetime="2018-02-03"[^<]*>3 February 2018/);
});

test('analytics: every event the frontend can send is on the server allowlist, and vice versa where expected', () => {
  const server = fs.readFileSync(path.join(ROOT, 'src/server.mjs'), 'utf8');
  const allow = new Set(JSON.parse('[' + server.match(/const EVENTS = new Set\(\[([\s\S]*?)\]\)/)[1].replace(/'/g, '"') + ']'));
  const js = fs.readFileSync(path.join(ROOT, 'assets/site.js'), 'utf8');
  const sent = new Set([...attr(js, /track\('([a-z_]+)'/g), ...Object.values(html).flatMap(h => attr(h, /data-track="([a-z_]+)"/g)), ...Object.values(html).flatMap(h => attr(h, /data-view-event="([a-z_]+)"/g))]);
  const missing = [...sent].filter(e => !allow.has(e));
  assert.deepEqual(missing, [], 'frontend events missing from the server allowlist');
  for (const must of ['book_turn', 'mode_switch', 'signup_start', 'signup_success', 'signup_error', 'signup_confirmed', 'excerpt_progress', 'retailer_click', 'signed_copy_request', 'contact_success', 'project_view', 'cv_download', 'yay_click', 'pageview']) assert.ok(allow.has(must), must);
  assert.ok(sent.has('book_turn') && sent.has('yay_click') && sent.has('project_view'));
});

test('signup confirmation is measurable from the /subscribed page', () => {
  assert.match(html['/subscribed'], /data-view-event="signup_confirmed"/);
});

test('privacy policy describes the real services and the contact form', () => {
  const p = html['/privacy'];
  for (const s of ['Resend', 'Kit', 'Turnstile', 'Cloudflare Web Analytics', 'Railway', 'contact form', 'double opt-in', 'unsubscribe', 'International processing', 'kit.com/privacy', 'resend.com/legal/privacy-policy', 'cloudflare.com/privacypolicy', 'railway.com/legal/privacy']) assert.ok(p.includes(s), s);
});

test('self-hosted fonts only: no Google Fonts requests', () => {
  for (const h of Object.values(html)) assert.doesNotMatch(h, /fonts\.(googleapis|gstatic)\.com/);
  assert.ok(fs.existsSync(path.join(DIST, 'assets/fonts/fraunces.woff2')));
});
