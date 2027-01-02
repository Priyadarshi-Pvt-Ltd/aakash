// Static site builder for aakashpriyadarshi.com. No dependencies: `node src/build.mjs` writes ./dist.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { renderFilms } from './films.mjs';
import { renderApps } from './apps.mjs';
import { ga4IdOf } from './analytics.mjs';
import { markdownAlternates } from './markdown.mjs';
import { catalogFor, renderMarketSlots, marketSlot, marketplaceMarkdown, markListings, endListings, markets, formats, worldwide, todayInIndia, indiaKindleCutover } from './marketplaces.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.resolve(process.env.DIST_DIR || path.join(ROOT, 'dist'));
const site = JSON.parse(fs.readFileSync(path.join(ROOT, 'content/site.json'), 'utf8'));
const pj = JSON.parse(fs.readFileSync(path.join(ROOT, 'content/projects.json'), 'utf8'));
const QJ = JSON.parse(fs.readFileSync(path.join(ROOT, 'content/quotes.json'), 'utf8'));
const ARCH = JSON.parse(fs.readFileSync(path.join(ROOT, 'content/architecture.json'), 'utf8'));
const CAREER = JSON.parse(fs.readFileSync(path.join(ROOT, 'content/career.json'), 'utf8'));
const SHOP = JSON.parse(fs.readFileSync(path.join(ROOT, 'content/shop.json'), 'utf8'));
const APP_CATALOGUE = JSON.parse(fs.readFileSync(path.join(ROOT, 'content/apps.json'), 'utf8'));
const PREVIEW_DRAFTS = process.env.BUILD_DRAFTS === '1'; // local review only: also renders journal drafts (noindex, never deployed)
const B = site.book, P = site.person, URL0 = site.siteUrl.replace(/\/$/, '');
const staticCatalog = catalogFor(B, [], process.env.BUILD_DATE || todayInIndia());
const marketSection = type => B.launchConfirmed
  ? marketSlot(type, renderMarketSlots(marketSlot(type), staticCatalog, B, URL0)) : '';
const marketMarkdown = B.launchConfirmed ? `\n[Worldwide buying guide](${URL0}${worldwide})\n\n${markListings}\n\n${marketplaceMarkdown(staticCatalog)}${endListings}\n` : '';
const TODAY = new Date().toISOString().slice(0, 10);
// Release wording: until the date is confirmed, always say "Expected …".
const REL = B.releaseConfirmed ? B.releaseDisplay : `Expected ${B.releaseDisplay.replace(/^Mid-/, 'mid-')}`;
const REL_SHORT = B.releaseConfirmed ? B.releaseDisplay : `expected ${B.releaseDisplay.replace(/^Mid-/, 'mid-')}`;
const newYearActive = B.releaseDateISO === '2027-01-05';
const ASSET_V = crypto.createHash('sha1').update(fs.readFileSync(path.join(ROOT, 'assets/site.css')) + fs.readFileSync(path.join(ROOT, 'assets/site.js'))).digest('hex').slice(0, 8);

/* ---------------- helpers ---------------- */
const esc = (s = '') => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const words = (s, { load = false, base = 0.1, hi = [], hiClass = 'accent', italic = false } = {}) =>
  s.split(' ').map((w, i) => {
    const h = hi.includes(i);
    const cls = (load ? 'w' : 'rw') + (h ? ' ' + hiClass : '') + (h && italic ? ' italic' : '');
    const style = load ? `animation-delay:${(base + i * 0.07).toFixed(2)}s` : `--i:${i}`;
    return `<span class="${cls}" style="${style}">${esc(w)}</span>`;
  }).join(' ');
const assetV = {}; const av = f => assetV[f] || (assetV[f] = crypto.createHash('sha1').update(fs.readFileSync(path.join(ROOT, 'assets', f))).digest('hex').slice(0, 8));
const script = f => `<script src="/assets/${f}?v=${av(f)}" defer></script>`;
const MOTION = `/assets/vendor/motion-14.14.0.min.js?v=${av('vendor/motion-14.14.0.min.js')}`; // self-hosted, pinned, MIT (assets/vendor/LICENSE-motion.md)
const fmtDate = iso => { const d = new Date(iso + 'T00:00:00Z'); return isNaN(d) ? iso : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }); };
const imgV = {}; const iv = f => imgV[f] || (imgV[f] = crypto.createHash('sha1').update(fs.readFileSync(path.join(ROOT, 'assets/img', f))).digest('hex').slice(0, 8));
const brandAsset = f => `/assets/img/${f}?v=${iv(f)}`;
const pic = (name, alt, { w, h, cls = '', eager = false, sizes = '' } = {}) =>
  `<picture><source srcset="/assets/img/${name}.webp?v=${iv(name + '.webp')}" type="image/webp"><img src="/assets/img/${name}.jpg?v=${iv(name + '.jpg')}" alt="${esc(alt)}"${w ? ` width="${w}" height="${h}"` : ''}${cls ? ` class="${cls}"` : ''} ${eager ? 'fetchpriority="high"' : 'loading="lazy"'} decoding="async"${sizes ? ` sizes="${sizes}"` : ''}></picture>`;
const icon = {
  ig: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="5"/><circle cx="12" cy="12" r="4"/><circle cx="17.5" cy="6.5" r="1" fill="currentColor" stroke="none"/></svg>',
  li: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="3"/><path d="M8 10v7M8 7v.01M12 17v-4a2 2 0 0 1 4 0v4M12 10v7"/></svg>',
  menu: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M5 9h14"/><path d="M5 15h14"/></svg>'
};
const book3d = (alt) => `<div class="book3d" data-book3d>
<div class="b3-lamp" aria-hidden="true"></div><div class="b3-motes" aria-hidden="true"><i style="--x:45%;--d:8.8s;--w:-1.8s;--s:2px"></i><i style="--x:13%;--d:8.3s;--w:-2.7s;--s:4px"></i><i style="--x:11%;--d:8.6s;--w:-2.4s;--s:2px"></i><i style="--x:59%;--d:6.7s;--w:-2.3s;--s:4px"></i><i style="--x:58%;--d:5.2s;--w:-1.3s;--s:2px"></i><i style="--x:84%;--d:7.5s;--w:-0.2s;--s:4px"></i><i style="--x:78%;--d:6.6s;--w:-0.1s;--s:2px"></i><i style="--x:75%;--d:8.4s;--w:-2.1s;--s:2px"></i><i style="--x:73%;--d:5.5s;--w:-2.1s;--s:2px"></i><i style="--x:17%;--d:7.3s;--w:-1.1s;--s:3px"></i><i style="--x:16%;--d:7.2s;--w:-2.8s;--s:2px"></i><i style="--x:83%;--d:5.8s;--w:-1.0s;--s:3px"></i><i style="--x:44%;--d:6.9s;--w:-0.2s;--s:3px"></i><i style="--x:42%;--d:6.0s;--w:-2.5s;--s:2px"></i></div>
<div class="b3-float"><button type="button" class="b3" aria-label="Turn the book over to see the back cover" aria-pressed="false">
<span class="b3-face b3-page" aria-hidden="true"><span class="b3-pg">${B.tagline.split(/\s+/).map((w, i) => `<span style="--i:${i}">${esc(w)}</span>`).join(' ')}</span><span class="b3-pgn">1</span></span>
<span class="b3-cover"><span class="b3-face b3-front">${pic('book-cover', alt, { w: 640, h: 965, eager: true })}<span class="b3-glare" aria-hidden="true"></span><span class="b3-sweep" aria-hidden="true"></span></span>
<span class="b3-face b3-inside" aria-hidden="true"><span class="b3-tp"><small>A novella</small><strong>${esc(B.title)}</strong><i></i><em>${esc(P.name)}</em></span></span></span>
<span class="b3-spine" aria-hidden="true"><span>${esc(B.title)}</span></span>
<span class="b3-pages" aria-hidden="true"></span>
<span class="b3-face b3-back"><template>${pic('book-back', `Back cover of ${B.title}: the blurb and a short note about the author`, { w: 640, h: 965 })}</template></span>
</button></div>
<div class="b3-shadow" aria-hidden="true"></div>
<p class="b3-hint" aria-hidden="true"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 1 1-3-6.7L21 8"/><path d="M21 3v5h-5"/></svg><span>Drag or tap to turn the book</span><span class="b3-hint-open"> · scroll to open it</span></p>
</div>`;
const retailersLive = B.retailers.filter(r => r.url && (r.name !== 'Kindle' || todayInIndia() < indiaKindleCutover));
/* Chapter One requires explicit approval independent of dates. Early approval applies only to the excerpt. */
const excerptFile = path.join(ROOT, 'content/excerpt/excerpt.md');
const chapterApproved = B.launchConfirmed === true || B.excerpt.earlyReleaseApproved === true;
if (B.excerpt.enabled === true && !chapterApproved) throw new Error('book.excerpt.enabled requires book.launchConfirmed or book.excerpt.earlyReleaseApproved to be true');
if (B.excerpt.enabled === true && !fs.existsSync(excerptFile)) throw new Error('book.excerpt.enabled requires content/excerpt/excerpt.md');
const chapterLive = B.excerpt.enabled === true;
const excerptText = chapterLive ? fs.readFileSync(excerptFile, 'utf8') : '';
if (chapterLive && B.launchConfirmed === true && !retailersLive.length && !staticCatalog.kdp.length) console.warn('warning: the first chapter is live but no retailer links are set in the book catalogue');
const PRELAUNCH_LINE = 'Read the first chapter for free on launch day.';
const notifyChapter = id => signup({ id, choose: [], hidden: ['book_launch'], button: 'Notify me when it’s available' });
const eventsUp = site.events;

/* ---------------- analytics snippets (only when configured) ---------------- */
const A = site.analytics || {};
const GA4_ID = ga4IdOf(A);
const GA4_TOP_CHOICE = new Set(['/book', '/read']);
let analytics = '';
if (A.cloudflareBeaconToken) analytics += `<script defer src="https://static.cloudflareinsights.com/beacon.min.js" data-cf-beacon='${JSON.stringify({ token: A.cloudflareBeaconToken })}'></script>`;
if (A.posthogKey) analytics += `<script src="/assets/ph.js" defer></script>`;
const gaChoice = (settings = false) => `<section class="ga-choice${settings ? '' : ' container'}" data-ga-choice lang="en" aria-label="Optional analytics" hidden>
<p>${settings ? 'Choose whether to allow Google Analytics on public pages.' : 'Allow Google Analytics?'} ${settings ? '' : '<a href="/privacy#analytics-settings">Analytics settings</a>'}</p>
<div class="row"><button type="button" class="btn btn-ghost" data-ga-consent="denied">Decline analytics</button><button type="button" class="btn btn-ghost" data-ga-consent="granted">Allow analytics</button></div>
<p class="muted" data-ga-status role="status"></p>
</section>`;

const preloadImg = n => `<link rel="preload" as="image" type="image/webp" href="/assets/img/${n}.webp?v=${iv(n + '.webp')}" fetchpriority="high">`;
const pageMeta = new Map(); // route → { noindex, title, desc, og }, used for the sitemap and tests

/* ---------------- layout ---------------- */
const PUBS = CAREER.publications.filter(x => x.verified), PATENTS = CAREER.patents.filter(x => x.verified), AWARDS = CAREER.awards.filter(x => x.verified), MEDIA = CAREER.media.filter(x => x.verified);
const hasResearch = PUBS.length + PATENTS.length + AWARDS.length > 0, hasMedia = MEDIA.length > 0;
const DEV_LINKS = {
  about: ['/developer#about', './about'], projects: ['/developer#projects', './projects'], experience: ['/developer#experience', './experience'],
  articles: ['/developer#articles', './articles'], apps: ['/apps', 'Apps'], contact: ['/developer/contact', './contact'],
  evidence: [...(hasResearch ? [['/developer/research', './research']] : []), ...(hasMedia ? [['/developer/media', './media']] : [])]
};
const NAV = {
  author: {
    primary: [['/book', 'The book'], ...(SHOP.visible ? [['/book/buy', 'Shop']] : []), ['/apps', 'Apps']],
    groups: [['Writing & profile', [['/about', 'About', 'Meet Aakash'], ['/journal', 'Journal', 'Essays and reflections'], ['/films', 'Films', 'Watch and share']]],
      ['Stay in touch', [['/events', 'Events'], ['/contact', 'Contact'], ['/#newsletter', 'Get updates']]]]
  },
  developer: {
    primary: [DEV_LINKS.projects, DEV_LINKS.experience, DEV_LINKS.apps],
    groups: [['Profile', [DEV_LINKS.about, DEV_LINKS.contact]], ['Writing & research', [DEV_LINKS.articles, ...DEV_LINKS.evidence]]]
  }
};
function header(mode, current) {
  const { primary, groups } = NAV[mode];
  const link = ([href, label, note], grouped = false) => `<a href="${href}"${href === current ? ' aria-current="page"' : ''}>${grouped ? `<span>${label}</span>` : label}${note ? `<small>${note}</small>` : ''}</a>`;
  const groupedLinks = groups.map(([title, links]) => `<div class="nav-group"><p>${esc(title)}</p><div class="nav-destinations">${links.map(item => link(item, true)).join('')}</div></div>`).join('');
  const exploreContent = mode === 'author'
    ? `<canvas class="nav-handwriting" width="820" height="400" aria-hidden="true" hidden></canvas>${groupedLinks}`
    : `<div class="nav-route-tree"><canvas class="nav-route-lines" aria-hidden="true" hidden></canvas>
<div class="nav-route-root" aria-hidden="true" hidden><svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z"/><path d="m10 11-2 2 2 2m4-4 2 2-2 2"/></svg><span>developer</span></div>
${groupedLinks}</div><div class="nav-route-path" aria-hidden="true" hidden>/developer</div>`;
  const exploreCurrent = groups.some(([, links]) => links.some(([href]) => href === current));
  const signIn = mode === 'author' ? `<a class="nav-signin" href="/login"${current === '/login' ? ' aria-current="page"' : ''}><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="8" r="4"/><path d="M4 21c0-4.4 3.6-7 8-7s8 2.6 8 7"/></svg><span>Sign in</span></a>` : '';
  const mark = mode === 'author'
    ? `<img class="brand-mark" src="${brandAsset('author-portrait-seal.webp')}" alt="" width="38" height="38">`
    : `<svg class="brand-mark" width="38" height="38" viewBox="0 0 64 64" fill="currentColor" aria-hidden="true"><use href="${brandAsset('favicon.svg')}#ap"/></svg>`;
  return `<header class="site-header" lang="en"><div class="container"><nav class="nav" aria-label="Main">
<a class="brand" href="${mode === 'author' ? '/' : '/developer'}">${mark}<span>Aakash Priyadarshi</span></a>
<button class="menu-btn" type="button" aria-expanded="false" aria-controls="nav-menu" aria-label="Open menu">${icon.menu}<span>Menu</span></button>
<div class="nav-menu" id="nav-menu">
<div class="mode-switch" role="group" aria-label="Choose a side of the site"><a href="/" data-mode-link="author" aria-current="${mode === 'author'}">Author</a><a href="/developer" data-mode-link="developer" aria-current="${mode === 'developer'}">Developer</a></div>
<div class="nav-links"><div class="nav-primary">${primary.map(item => link(item)).join('')}</div>
<details class="nav-explore"${exploreCurrent ? ' data-current' : ''}>
<summary>Explore<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m4 6 4 4 4-4"/></svg></summary>
<div class="nav-popover">${exploreContent}</div></details></div>
${signIn}</div>
</nav></div><div class="progress" aria-hidden="true"></div></header>`;
}
const footArt = `<div class="foot-scene" aria-hidden="true"><div class="foot-fog"><i></i><i></i></div>
<div class="foot-lamp"><svg class="foot-art fl-light" viewBox="0 0 300 230" focusable="false">
<defs><linearGradient id="fl-cone" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffd58a" stop-opacity=".5"/><stop offset=".55" stop-color="#f2b35b" stop-opacity=".16"/><stop offset="1" stop-color="#f2b35b" stop-opacity=".04"/></linearGradient>
<radialGradient id="fl-bulb"><stop offset="0" stop-color="#fff1cf" stop-opacity=".95"/><stop offset=".25" stop-color="#ffd58a" stop-opacity=".5"/><stop offset="1" stop-color="#f2b35b" stop-opacity="0"/></radialGradient>
<radialGradient id="fl-pool"><stop offset="0" stop-color="#ffd58a" stop-opacity=".42"/><stop offset="1" stop-color="#f2b35b" stop-opacity="0"/></radialGradient></defs>
<path d="M88 49 22 228h170L98 49z" fill="url(#fl-cone)"/><ellipse cx="107" cy="228" rx="96" ry="9" fill="url(#fl-pool)"/><circle cx="93" cy="50" r="30" fill="url(#fl-bulb)"/></svg>
<svg class="foot-art fl-lines" viewBox="0 0 300 230" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round" focusable="false"><path d="M50 228h22M61 228V52M61 52c0-14 9-22 22-22h6"/><path d="M84 30h18l-4 16H88z"/><path d="M93 46v4"/>
<path d="M150 204h130M150 190h130M158 204v24M272 204v24M154 190v-30M276 190v-30M154 162h122M154 172h122"/>
<path d="M2 228h296" opacity=".5"/></svg><div class="foot-fog foot-fog-lit"><i></i><i></i></div></div></div>`;
function footer(mode, bookCaption = REL) {
  const L = P.links, dev = mode === 'developer';
  const a = (href, label, me = false) => `<a href="${esc(href)}"${me ? ' rel="me"' : ''}>${esc(label)}</a>`;
  const col = (h, links) => `<div><p class="foot-h">${h}</p>${links.join('')}</div>`;
  const connect = [a(L.instagram, 'Instagram', true), ...(dev || !L.facebook ? [] : [a(L.facebook, 'Facebook', true)]),
    a(L.linkedin, 'LinkedIn', true), ...(dev || !L.linktree ? [] : [a(L.linktree, 'Linktree', true)]),
    ...(dev || !L.amazonAuthor ? [] : [a(L.amazonAuthor, 'Amazon author profile', true)]),
    a(L.github, 'GitHub'), ...(dev ? [a(L.scholar, 'Google Scholar', true), a(L.leetcode, 'LeetCode', true)] : []), a(`mailto:${P.email}`, 'Email')];
  const cols = dev
    ? [col('Work', [DEV_LINKS.about, DEV_LINKS.projects, DEV_LINKS.experience, ...DEV_LINKS.evidence, DEV_LINKS.articles, DEV_LINKS.apps].map(([h, l]) => a(h, l.replace(/^\.\//, '').replace(/^./, c => c.toUpperCase())))), col('Get in touch', [a('/developer/contact', 'Contact'), a('/', 'Author side'), a('/privacy', 'Privacy')]), col('Connect', connect)]
    : [col('Read', [a('/book', 'The book'), ...(SHOP.visible ? [a('/book/buy', 'Shop'), a('/book/collectors-edition', 'Collector’s Edition')] : []), a('/films', 'Films'), a('/journal', 'Journal'), a('/quotes', 'Thoughts'), ...(SHOP.visible && (SHOP.partners.open || SHOP.partners.applicationsOpen) ? [a('/partners', 'Partner programme')] : [])]), col('About me', [a('/about', 'About'), a('/journey', 'Journey'), a('/press', 'Press'), a('/events', 'Events'), a('/contact', 'Contact')]), col('Connect', connect)];
  const book = dev ? '' : `<a class="foot-book" href="/book">${pic('book-cover', `Cover of ${B.title}`, { w: 640, h: 965 })}<span class="foot-book-cap"><span>${esc(bookCaption)}</span><span class="foot-more">Discover the book</span></span></a>`;
  return `<footer class="site-footer" lang="en">${dev ? '' : footArt}<div class="container foot-top">
<div class="foot-sign"><p class="foot-name">Aakash <em>Priyadarshi</em></p><p class="foot-line">${dev ? 'AI has to be correct, not just confident.' : 'Engineer by day, storyteller by night.'}</p></div>
<nav class="foot-cols" aria-label="Footer">${cols.join('')}</nav>
${book}</div>
<div class="container foot-base"><p>© ${new Date().getFullYear()} ${esc(P.name)} · ${esc(P.locationLine)}</p><p>${dev ? '<a href="/">Author side</a>' : '<a href="/developer">Developer side</a>'}<a href="/privacy">Privacy</a></p></div>
</footer>`;
}
const CRUMB = { '/films': 'Films', '/developer': 'Developer', '/quotes': 'Thoughts', '/journal': 'Journal', '/book': 'The book', [worldwide]: 'Where to buy worldwide', '/apps': 'Apps', '/apps/dearyou': 'DearYou', '/about': 'About', '/journey': 'Journey', '/press': 'Press', '/events': 'Events', '/contact': 'Contact' };
function page({ mode = 'author', lang = 'en', title, desc, route, og = mode === 'author' ? 'og-book.jpg' : 'og-developer.jpg', ogType, jsonld = [], body, current, noindex = false, bare = false, head = '', bookCaption }) {
  const canonical = URL0 + (route === '/' ? '/' : route);
  const markdown = noindex ? '' : markdownAlternates.get(route);
  // The shop's public state is decided at request time, independently of checkout.
  const gaPage = GA4_ID && (!noindex || route === '/book/buy') && route !== '/privacy';
  const gaTopChoice = gaPage && GA4_TOP_CHOICE.has(route);
  const gaScript = GA4_ID && (gaPage || route === '/privacy')
    ? `<script src="/assets/ga.js?v=${av('ga.js')}" data-ga-id="${GA4_ID}"${gaPage ? ` data-ga-page="${esc(route)}"` : ''} defer></script>` : '';
  const ogPath = og.startsWith('/') ? og : `/assets/img/${og}`;
  const ogFile = ogPath.replace(/^\/assets\/img\//, '').split('?')[0];
  const ogUrl = /^https?:/.test(og) ? og : `${URL0}${ogPath}${ogPath.includes('?') ? '' : `?v=${iv(ogFile)}`}`;
  const nodes = jsonld.flatMap(j => j && j['@graph'] ? j['@graph'] : [j]).filter(Boolean).map(({ '@context': _, ...n }) => n);
  const ldOf = () => nodes.length ? `<script type="application/ld+json">${JSON.stringify({ '@context': 'https://schema.org', '@graph': nodes }).replace(/</g, '\\u003c')}</script>` : '';
  // Breadcrumbs for every indexable inner page: Home › known parent sections › this page.
  if (!noindex && route !== '/' && route !== '/404' && nodes.length) {
    const parts = route.split('/').filter(Boolean), crumbs = [['/', 'Home']];
    for (let i = 1; i < parts.length; i++) { const anc = '/' + parts.slice(0, i).join('/'); if (CRUMB[anc]) crumbs.push([anc, CRUMB[anc]]); }
    crumbs.push([route, CRUMB[route] || title.split(/ — | \| /)[0].replace(/^“|”$/g, '')]);
    nodes.push({ '@type': 'BreadcrumbList', '@id': canonical + '#breadcrumb', itemListElement: crumbs.map(([r, name], i) => ({ '@type': 'ListItem', position: i + 1, name, item: URL0 + (r === '/' ? '/' : r) })) });
  }
  pageMeta.set(route, { noindex, title, desc, og: ogUrl });
  return `<!doctype html>
<html lang="${esc(lang)}" data-mode="${mode}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(desc)}">
${route === '/404' ? '' : `<link rel="canonical" href="${canonical}">`}
${markdown ? `<link rel="alternate" type="text/markdown" href="${URL0}/${markdown}">` : ''}
${noindex ? '<meta name="robots" content="noindex, follow">' : '<meta name="robots" content="index, follow, max-image-preview:large, max-snippet:-1">'}
<meta name="author" content="${esc(P.name)}">
<meta name="theme-color" content="${mode === 'author' ? '#12141C' : '#0B0F14'}">
<meta property="og:type" content="${ogType || (route.startsWith('/journal/') ? 'article' : route === '/book' ? 'book' : route === '/about' || route === '/developer' ? 'profile' : 'website')}">
<meta property="og:site_name" content="Aakash Priyadarshi">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(desc)}">
<meta property="og:url" content="${canonical}">
<meta property="og:image" content="${ogUrl}"><meta property="og:image:alt" content="${esc(title)}"><meta property="og:locale" content="${lang === 'hi' ? 'hi_IN' : 'en_GB'}">
<meta property="og:image:width" content="1200"><meta property="og:image:height" content="630">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${esc(title)}"><meta name="twitter:description" content="${esc(desc)}"><meta name="twitter:image" content="${ogUrl}">
${A.turnstileSiteKey ? `<meta name="turnstile-sitekey" content="${esc(A.turnstileSiteKey)}">` : ''}
${A.googleSiteVerification ? `<meta name="google-site-verification" content="${esc(A.googleSiteVerification)}">` : ''}
<link rel="icon" href="${brandAsset('favicon.svg')}" type="image/svg+xml"><link rel="icon" href="${brandAsset('icon-32.png')}" sizes="32x32" type="image/png"><link rel="apple-touch-icon" href="${brandAsset('icon-180.png')}" sizes="180x180"><link rel="manifest" href="/site.webmanifest">
${mode === 'author' ? '<link rel="preload" href="/assets/fonts/fraunces.woff2" as="font" type="font/woff2" crossorigin>' : '<link rel="preload" href="/assets/fonts/space-grotesk-700.woff2" as="font" type="font/woff2" crossorigin>'}<link rel="preload" href="/assets/fonts/inter-400.woff2" as="font" type="font/woff2" crossorigin>${mode === 'author' && /<h1[^>]*>(?:(?!<\/h1>)[\s\S])*(?:<em|<i[ >]|italic)/.test(body) ? '<link rel="preload" href="/assets/fonts/fraunces-italic.woff2" as="font" type="font/woff2" crossorigin>' : ''}
<link rel="stylesheet" href="/assets/site.css?v=${ASSET_V}">
${head}
${ldOf()}
${gaScript}
<script src="/assets/site.js?v=${ASSET_V}" defer></script>
${analytics}
</head>
<body>
<a class="skip" href="#main" lang="en">Skip to content</a>
${bare ? '' : header(mode, current)}
${gaTopChoice ? gaChoice() : ''}
<main id="main"${gaPage ? ' tabindex="-1"' : ''}>
${body}
${gaPage && !gaTopChoice && route !== '/' ? gaChoice() : ''}
</main>
${gaPage && bare ? '<footer class="container ga-reader-settings"><a href="/privacy#analytics-settings">Analytics settings</a></footer>' : ''}
${bare ? '' : footer(mode, bookCaption)}
</body>
</html>`;
}

/* ---------------- shared components ---------------- */
const INTERESTS = [['book_launch', 'Book launches'], ['author_updates', 'Author updates'], ['events', 'Events'], ['signed_copies', 'Signed copies'], ['technical_articles', 'Technical articles']];
function signup({ id, choose = ['book_launch', 'author_updates', 'events'], checked = ['book_launch'], hidden = [], button = 'Notify me', names = false, consentText = "I agree to receive emails from Aakash Priyadarshi. You'll get a confirmation email first, and you can unsubscribe at any time." }) {
  const opts = INTERESTS.filter(([k]) => choose.includes(k)).map(([k, l]) => `<label class="check"><input type="checkbox" name="interest" value="${k}"${checked.includes(k) ? ' checked' : ''}> ${l}</label>`).join('');
  const readerUpdates = id === 'reader-updates';
  return `<form class="signup" data-signup="${id}"${id === 'dearyou' || readerUpdates ? ' method="post" action="/api/subscribe"' : ''}${readerUpdates ? ' hidden' : ''} novalidate>
<div class="fields">
${names ? `<label class="sr-only" for="${id}-name">First name (optional)</label><input id="${id}-name" type="text" name="first_name" autocomplete="given-name" placeholder="First name (optional)" maxlength="60">` : ''}
<label class="sr-only" for="${id}-email">Email address</label><input id="${id}-email" type="email" name="email" autocomplete="email" inputmode="email" placeholder="you@example.com" required maxlength="254">
<button class="btn btn-primary btn-submit" type="submit"><span class="spinner" aria-hidden="true"></span>${esc(button)}</button>
</div>
${opts ? `<fieldset><legend>What would you like to hear about?</legend>${opts}</fieldset>` : ''}
${hidden.map(h => `<input type="hidden" name="interest" value="${h}">`).join('')}
<div class="ts-slot" data-action="subscribe"></div>
<label class="consent"><input type="checkbox" name="consent" value="yes" required> <span>${esc(consentText)} See the <a href="/privacy">privacy policy</a>.</span></label>
<div class="hp" aria-hidden="true"><label>Leave this empty <input type="text" name="website" tabindex="-1" autocomplete="off"></label></div>
<p class="form-status" role="status" aria-live="polite"></p>
</form>`;
}
// Keep the shop, chapter, press kit, and search data on the same edition map.
const editions = B.editions.map(e => {
  const product = SHOP.products.find(p => p.id === e.id && p.kind === 'retail');
  if (!product) throw new Error(`Missing retail product for ${e.id}`);
  const stores = retailersLive.filter(r => product.retailers.includes(r.name));
  return { ...e, stores };
});
const available = editions.filter(e => e.stores.length);
const storeName = r => r.name.replace(/ (Paperback|Hardcover)$/, '');
const storeNames = [...new Set(available.flatMap(e => e.stores.map(storeName)))];
const prices = available.filter(e => e.price).map(e => `${e.name} ₹${e.price}`).join(' · ');
const launchPrices = prices ? `<p class="launch-prices" data-india-price><span>Special launch prices in India</span>${esc(prices)}</p>` : '';
const editionLine = `<p class="edition-line">${[REL, B.genre, B.pages + ' pages', B.publisher].map(esc).join(' · ')}</p>`;
const editionFacts = editions.map(e => `<div><dt>${esc(e.name)}</dt><dd>ISBN ${esc(e.isbn)}${e.price ? ' · ₹' + e.price : ''}${e.published && B.launchConfirmed ? ' · ' + fmtDate(e.published) : ''}</dd></div>`).join('');
const upcoming = B.retailers.filter(r => !r.url && (r.name === 'Flipkart' || (!B.launchConfirmed && r.name === 'Kindle'))).map(r => r.name);
const comingSoon = upcoming.length ? `Coming soon to ${upcoming.join(' and ')}.` : '';
function storeLink(r, css, shop = false) {
  return `<a class="${css}" href="${esc(r.url)}" rel="noopener" data-track="retailer_click" data-market="IN" data-label="${esc(r.name)}"${shop ? ` target="_blank" data-retailer="${esc(r.name)}"` : ''} aria-label="Buy on ${esc(r.name)}">${r.name === 'Kindle' ? 'Buy on Kindle' : esc(storeName(r))} <span aria-hidden="true">↗</span></a>`;
}
function retailerButtons(reader = false) {
  const primary = reader ? 'end-btn' : 'btn btn-primary';
  const secondary = reader ? 'end-btn ghost' : 'btn btn-ghost';
  if (!B.launchConfirmed && !retailersLive.length) return reader ? '<a class="end-btn" href="/book#newsletter" data-track="excerpt_end_cta">Notify me at launch</a>' : '<a class="btn btn-primary" href="#newsletter" data-track="notify_click" data-label="retailer-pending">Notify me at launch</a>';
  const rows = available.map(e => `<div class="edition-row" id="${esc(e.id)}"><div><strong>${esc(e.name)}${e.price ? ' · ₹' + e.price : ''}</strong>${reader ? '' : `<small>ISBN ${esc(e.isbn)}</small>`}</div><div class="row">${e.stores.map((r, i) => storeLink(r, i ? secondary : primary)).join('')}</div></div>`);
  // A general store link can be published before individual formats are mapped.
  for (const r of retailersLive) if (!available.some(e => e.stores.includes(r))) {
    rows.push(`<a class="${primary}" href="${esc(r.url)}" rel="noopener" data-track="retailer_click" data-label="${esc(r.name)}">Buy on ${esc(r.name)}</a>`);
  }
  if (!B.launchConfirmed) return `<div class="edition-list">${rows.join('')}</div>`;
  return `${marketSection('buy')}${rows.length ? `<details class="market-india" data-india-stores open><summary>Indian editions</summary><div class="edition-list">${rows.join('')}</div></details>` : ''}`;
}
const eventCard = e => `<div class="event-card"><p class="event-date">${esc(e.dateDisplay.split(' ')[0].slice(0, 3))}<small>${esc(e.dateDisplay.split(' ').slice(-1)[0])}</small></p><p style="margin:0;font-size:15px"><strong>${esc(e.name)}</strong>${e.location ? ` · ${esc(e.location)}` : ''}<br><span class="muted">${esc(e.description)}${e.authorAttending ? '' : ''}</span></p></div>`;
const FAQ = [
  B.launchConfirmed ? ['Which editions can I buy?', `${esc(prices)}. ${comingSoon}`] : ['When does the book come out?', B.releaseConfirmed ? `It comes out on ${esc(B.releaseDisplay)}.` : `The expected release date is ${esc(B.releaseDisplay)}. Join the list and I'll let you know when the book is available.`],
  ['Where can I buy it?', retailersLive.length ? `<a href="/book#editions">Choose your edition</a> on ${esc((storeNames.length ? storeNames : retailersLive.map(storeName)).join(' or '))}.` : B.launchConfirmed && staticCatalog.kdp.length ? `Browse verified <a href="${worldwide}">Amazon editions by country</a>.` : B.launchConfirmed ? 'Store links are being updated.' : `On ${B.retailers.filter(r => r.name !== 'Kindle').map(r => r.name).join(' and ')} once it launches. The links will appear here on launch day.`],
  ...(chapterLive ? [['Can I read a sample?', '<a href="/read">Read Chapter One free</a> without signing up.']] : []),
  ['What kind of book is it?', `A ${B.pages}-page literary novella about silence, love, and the courage to heal.`],
  ['Will there be signed copies?', `Not confirmed yet. If you'd like one, request it on the <a href="/book#signed">book page</a> and you'll be emailed if signed copies become available.`],
  ['Is it available outside India?', B.launchConfirmed ? `See the <a href="${worldwide}">worldwide buying guide</a> for verified stores and editions. Delivery and Kindle availability depend on the retailer.` : 'Check the retailer’s delivery options for your country.']
];
const faqLD = { '@type': 'FAQPage', '@id': URL0 + '/#faq', mainEntity: FAQ.map(([q, a]) => ({ '@type': 'Question', name: q, acceptedAnswer: { '@type': 'Answer', text: a.replace(/<[^>]+>/g, '').replace(/&#39;/g, "'").replace(/&amp;/g, '&') } })) };
const faqHtml = FAQ.map(([q, a]) => `<details class="faq rv"><summary>${esc(q)}<span class="plus" aria-hidden="true">+</span></summary><p>${a}</p></details>`).join('');

/* ---------------- structured data: one Person (@id /#person) shared by every page ---------------- */
const PERSON_ID = URL0 + '/#person', SITE_ID = URL0 + '/#website', BOOK_ID = URL0 + '/book#book';
const personLD = {
  '@type': 'Person', '@id': PERSON_ID, name: P.name, url: URL0 + '/about',
  image: URL0 + '/assets/img/author-portrait.jpg', email: 'mailto:' + P.email,
  jobTitle: ['Author', 'Software engineer', 'AI researcher'], birthPlace: { '@type': 'Place', name: P.birthplace },
  alumniOf: [{ '@type': 'CollegeOrUniversity', name: 'University of Liverpool' }, ...CAREER.education.filter(e => e.verified && !/Liverpool/.test(e.org)).map(e => ({ '@type': 'CollegeOrUniversity', name: e.org }))],
  description: `Author of ${B.title}, a novella about silence, love and the courage to heal, and an AI engineer. ${P.locationLine}.`,
  sameAs: Object.values(P.links).filter(Boolean),
  knowsAbout: ['Literary fiction', 'Artificial intelligence', 'Reinforcement learning', 'AI agents', 'Model evaluation', 'Full-stack software engineering'],
  subjectOf: { '@id': BOOK_ID }
};
const bookLD = {
  '@type': 'Book', '@id': BOOK_ID, name: B.title, url: URL0 + '/book',
  author: { '@id': PERSON_ID }, publisher: { '@type': 'Organization', name: B.publisher },
  image: URL0 + '/assets/img/book-cover.jpg', description: `${B.tagline} ${B.subtitleLine}`, inLanguage: 'en', genre: 'Literary fiction',
  bookEdition: B.edition, numberOfPages: Number(B.pages),
  ...(chapterLive && { hasPart: { '@id': URL0 + '/read#chapter' } }),
  workExample: editions.map(e => ({
    '@type': 'Book', '@id': URL0 + '/book#' + e.id, name: B.title, isbn: e.isbn,
    author: { '@id': PERSON_ID }, publisher: { '@type': 'Organization', name: B.publisher },
    bookFormat: 'https://schema.org/' + ({ paperback: 'Paperback', hardcover: 'Hardcover', kindle: 'EBook' })[e.id],
    ...(e.id !== 'kindle' && { numberOfPages: Number(B.pages) }),
    ...(e.published && B.launchConfirmed && { datePublished: e.published }),
    ...(e.price && e.stores.length && B.launchConfirmed && { offers: e.stores.map(r => ({
      '@type': 'Offer', url: r.url, price: e.price, priceCurrency: 'INR', eligibleRegion: 'IN'
    })) })
  }))
};
const websiteLD = { '@type': 'WebSite', '@id': SITE_ID, name: 'Aakash Priyadarshi', url: URL0 + '/', inLanguage: 'en', author: { '@id': PERSON_ID }, publisher: { '@id': PERSON_ID } };
// A WebPage node for each page, tied to the site, plus whatever the page is about.
const webPage = (route, name, extra = {}) => ({ '@type': 'WebPage', '@id': URL0 + (route === '/' ? '/' : route) + '#page', url: URL0 + (route === '/' ? '/' : route), name, isPartOf: { '@id': SITE_ID }, inLanguage: 'en', ...extra });
const profilePage = (route, name) => ({ ...webPage(route, name), '@type': 'ProfilePage', mainEntity: { '@id': PERSON_ID } });

/* ---------------- author pages ---------------- */
const amazonAuthorLink = P.links.amazonAuthor
  ? `<a class="link-arrow" href="${esc(P.links.amazonAuthor)}" rel="me">Amazon author profile</a>` : '';
const shortBio = `I'm Aakash, a software engineer, AI researcher and entrepreneur from Patna, Bihar. I began writing my first book in 2016, as a student at Galgotias College. My writing is shaped by Indian culture, Buddhist philosophy and a long curiosity about the gap between what people show the world and what they carry privately.`;
const aboutPills = (withDev = true) => `<div class="row">
<span class="pw" style="--i:0;animation-delay:.1s"><a class="pill" href="${P.links.instagram}">${icon.ig}Instagram</a></span>
<span class="pw" style="--i:1;animation-delay:.2s"><a class="pill" href="${P.links.linkedin}">${icon.li}LinkedIn</a></span>
${withDev ? `<span class="pw" style="--i:2;animation-delay:.3s"><a class="pill pill-dark" href="/developer" data-mode-link="developer">See my developer side <span class="arr" aria-hidden="true">→</span></a></span>` : ''}
</div>`;
const newsletterBand = (id = 'home') => `<section id="newsletter" class="section-sm"><div class="container"><div class="cta-band grow">
<h2 class="h2" style="max-width:720px">Letters from Aakash</h2>
<p style="margin:0;max-width:560px">News about my books, events and the stories behind the writing.</p>
${signup({ id, names: true, button: 'Subscribe' })}
</div></div></section>`;

const releaseUpdate = B.launchConfirmed !== true && B.releaseUpdate
  ? `<p class="release-update">${esc(B.releaseUpdate)}</p>` : '';
const newYearAnnouncement = newYearActive ? `
<aside class="release-new-year" aria-label="New Year book announcement" data-new-year>
  <div class="new-year-sky" aria-hidden="true">
    <div class="new-year-stars"></div>
    <div class="new-year-comet"></div>
    <i class="new-year-firework"></i><i class="new-year-firework"></i>
  </div>
  <div class="new-year-content">
    <div class="new-year-words">
      <div class="new-year-number" aria-hidden="true">202<span class="new-year-leaf"><span>7</span><span class="new-year-old-digit">6</span></span></div>
      <div class="new-year-details">
        <p class="new-year-greeting" tabindex="-1">A new year. A new chapter.</p>
        <p class="new-year-title">${esc(B.title)}</p>
        ${B.launchConfirmed === true ? '<p class="new-year-date">Out today</p>' : `<p class="new-year-date"><span>${B.releaseConfirmed ? 'Releasing' : 'Expected'}</span> <time datetime="${esc(B.releaseDateISO)}">${esc(B.releaseDisplay)}</time></p>`}
        <p class="new-year-countdown"></p>
      </div>
    </div>
    <div class="new-year-cover" aria-hidden="true">${pic('book-cover', '', { w: 640, h: 965, eager: true })}</div>
  </div>
  <button class="new-year-control" type="button" hidden>Replay animation</button>
</aside>` : '';
// Set the seasonal layout before the browser parses the homepage hero.
const newYearHead = newYearActive ? `
<script src="/assets/new-year.js?v=${av('new-year.js')}" data-launch-date="${esc(B.releaseDateISO)}"${B.launchConfirmed === true ? ' data-launched' : ''}></script>
<link rel="stylesheet" href="/assets/new-year.css?v=${av('new-year.css')}">` : '';

const films = renderFilms({ page, webPage, websiteLD, personLD, bookLD, chapterLive, origin: URL0, esc, av });
const home = page({
  route: '/', current: '/', head: preloadImg('book-cover') + newYearHead + films.head,
  title: `Aakash Priyadarshi — author of ${B.title}`,
  desc: `Meet Aakash Priyadarshi, ${chapterLive ? 'read Chapter One free, ' : ''}and discover his debut novella ${B.title}. ${REL}.`,
  jsonld: [websiteLD, personLD, bookLD, webPage('/', `Aakash Priyadarshi — author of ${B.title}`, { about: { '@id': BOOK_ID } }), faqLD],
  body: `
<div class="hero-pin" data-hero-pin><section id="home" class="container hero-sec"><div class="split">
<div class="stack">
${newYearAnnouncement}
<p class="eyebrow in">Debut novella · <span style="white-space:nowrap">${esc(REL)}</span></p>
${releaseUpdate}
<h1 class="h1">${words(B.title, { load: true, hi: [3, 4, 5], italic: true })}</h1>
<p class="lead in d5" style="max-width:500px">${esc(B.tagline)}</p>
${launchPrices}
<div class="row in d6"><a class="btn btn-primary" href="/book#editions">Choose your edition</a>${chapterLive ? '<a class="btn btn-ghost" href="/read" data-track="excerpt_cta">Read Chapter One free</a>' : '<a class="btn btn-ghost" href="#newsletter">Notify me at launch</a>'}${films.watch}</div>
<div class="row in" style="animation-delay:.84s;gap:14px">${pic('author-smile', 'Aakash smiling', { w: 52, h: 52, cls: '', eager: false }).replace('<img ', '<img style="width:52px;height:52px;border-radius:50%;object-fit:cover;border:2px solid var(--accent)" ')}<p class="muted" style="margin:0;font-size:14px">Written by <strong style="color:var(--fg)">Aakash Priyadarshi</strong></p></div>
</div>
<div class="par" style="position:relative;display:flex;justify-content:center;padding:24px 0"><div class="glow"></div>
${book3d(`Cover of ${B.title} by Aakash Priyadarshi`)}
</div></div></section></div>
${films.dialog}
${GA4_ID ? gaChoice() : ''}
${editionLine}
<section class="section"><div class="container split">
<div class="opn" style="display:flex;justify-content:center"><a href="/book" style="width:min(320px,78%)" class="cover-hover" aria-label="Read more about the book">${pic('book-cover', '', { w: 640, h: 965, cls: 'cover' })}</a></div>
<div class="stack">
<p class="eyebrow rv">My first book</p>
<h2 class="h2">${words('What we carry, and never let anyone see.')}</h2>
<p class="rv italic" style="margin:0;font-family:var(--font-display);font-size:22px;line-height:1.4;color:var(--accent)">${esc(B.tagline)}</p>
<p class="lead rv">He's the one who makes everyone laugh. He spreads happiness wherever he goes and chooses kindness every time, while carrying a pain he has never let anyone see.</p>
<div class="stack rv">${retailerButtons()}<a class="btn btn-ghost" href="/book">More about the book</a></div>
${eventsUp.map(e => `<div class="rv">${eventCard(e)}</div>`).join('')}
</div></div></section>
<section id="about" class="band-light"><div class="container section split">
<div class="photo msk zoom">${pic('author-mountain', 'Aakash on a mountain trail with snowy peaks behind him', { w: 800, h: 1002 })}</div>
<div class="stack">
<p class="eyebrow rv">About the author</p>
<h2 class="h2">${words('Engineer by day, storyteller by night.')}</h2>
<p class="lead rv">${esc(shortBio)}</p>
<p class="rv" style="margin:0"><a href="/about" class="link-arrow" style="color:#9A5A12">Read the full story</a></p>
${aboutPills()}
</div></div></section>
<section class="section" style="border-bottom:1px solid var(--line)"><div class="narrow">
<h2 class="h2 rv" style="margin-bottom:12px">Questions readers ask</h2>
<p class="muted rv" style="margin:0 0 32px">Something else? Write to <a href="mailto:${P.email}">${P.email}</a>.</p>
${faqHtml}
</div></section>
${newsletterBand('home')}`
});

const themes = ['masculinity', 'friendship', 'family', 'love', 'grief', 'emotional suppression', 'kindness', 'healing'];
const appPages = renderApps({ config: APP_CATALOGUE, page, webPage, websiteLD, personLD, book: B, pic, signup, esc, origin: URL0, assetVersion: av });
const bookPage = page({
  route: '/book', current: '/book', head: films.head + marketSection('schema'), title: `${B.title} by Aakash Priyadarshi`,
  desc: `Discover Aayan’s story of friendship, grief and the courage to feel. ${chapterLive ? "Read Chapter One free. " : ""}${REL}.`,
  jsonld: [websiteLD, personLD, bookLD, webPage('/book', `${B.title} by Aakash Priyadarshi`, { mainEntity: { '@id': BOOK_ID } })],
  body: `
<section class="container" style="padding-top:88px;padding-bottom:96px"><div class="split book-intro">
<div class="par" style="position:relative;display:flex;justify-content:center"><div class="glow"></div>${book3d(`Cover of ${B.title}`)}</div>
<div class="stack">
<p class="eyebrow in">${esc(B.genre)}</p>
<h1 class="h1">${words(B.title, { load: true })}</h1>
<p class="italic tagline-moment">${words(B.tagline, { load: true, base: 0.75 })}</p>
<div id="editions" class="stack">
<p class="eyebrow">Choose your edition</p>
${retailerButtons()}
<p class="muted" style="margin:0">${comingSoon} ${chapterLive ? '<a class="link-arrow" href="/read" data-track="excerpt_cta">Read Chapter One free</a>' : ''}</p>
</div>
<div class="prose in d5">
<p>He's the one who makes everyone laugh. He spreads happiness wherever he goes and chooses kindness every time, while carrying a pain he has never let anyone see.</p>
<p><em>${esc(B.title)}</em> is a novella about silence, love, and the courage to heal. It explores masculinity, friendship, family, grief and emotional suppression, and questions the expectation that men must stay strong no matter what they are going through inside.</p>
${amazonAuthorLink ? `<p>${amazonAuthorLink}</p>` : ''}
</div>
<dl class="facts in d6">
<div><dt>Release</dt><dd>${esc(REL)}</dd></div>
<div><dt>Length</dt><dd>Novella · ${esc(B.pages)} pages</dd></div>
<div><dt>Edition</dt><dd>${esc(B.edition)}</dd></div>
<div><dt>Publisher</dt><dd>${esc(B.publisher)}</dd></div>
${editions.filter(e => !e.stores.length).map(e => `<div id="${esc(e.id)}"><dt>${esc(e.name)}</dt><dd>ISBN ${esc(e.isbn)}</dd></div>`).join('')}${B.formats.length ? `<div><dt>Formats</dt><dd>${esc(B.formats.join(', '))}</dd></div>` : ''}
</dl>
${releaseUpdate}
</div></div></section>
${editionLine}
${films.feature}${films.dialog}
<section class="section"><div class="container">
<div class="head-row"><h2 class="h2">${words('What the story holds')}</h2></div>
<div class="row" style="gap:10px">${themes.map((t, i) => `<span class="chip fly" style="--x:${[-80, 60, -40, 90, -60, 40, -90, 70][i]}px;--y:${80 + (i % 3) * 30}px;--r:${[-8, 6, -4, 9, -6, 4, -9, 7][i]}deg;font-size:16px;padding:10px 18px">${esc(t)}</span>`).join('')}</div>
</div></section>
<section class="section" style="padding-top:0"><div class="container grid">
<div class="panel stack rv"><p class="eyebrow">Read before you buy</p><h2 class="h3" style="font-size:28px">${chapterLive ? 'Read the first chapter free' : esc(PRELAUNCH_LINE)}</h2>
<p class="muted" style="margin:0">${chapterLive ? 'Settle in with the opening pages, in a quiet reader with adjustable text and light, sepia or dark modes.' : 'Chapter One will be free to read here from the day the book launches. Leave your email and you’ll get one note when it’s available.'}</p>
${chapterLive ? '<div class="row"><a class="btn btn-primary" href="/read" data-track="excerpt_cta">Start reading</a></div>' : notifyChapter('chapter-book')}</div>
<div class="panel stack rv"><p class="eyebrow">Where to find it</p><h2 class="h3" style="font-size:28px">Book fair & events</h2>
${eventsUp.map(eventCard).join('')}
<p class="muted" style="margin:0;font-size:14px">Author appearances will be announced here if they are confirmed. <a href="/events" class="link-arrow">All events</a></p></div>
</div></section>
${B.reviews.length ? `<section class="section" style="padding-top:0"><div class="container"><h2 class="h2 rv" style="margin-bottom:32px">What readers say</h2><div class="grid">${B.reviews.map(r => `<figure class="card rv" style="margin:0"><blockquote style="margin:0;font-family:var(--font-display);font-size:19px">“${esc(r.quote)}”</blockquote><figcaption class="muted">${esc(r.name)}${r.source ? ` · ${esc(r.source)}` : ''}</figcaption></figure>`).join('')}</div></div></section>` : ''}
<section class="section-sm"><div class="narrow stack">
<h2 class="h2">Reading together?</h2>
<p>Before you meet, explore <a href="/journey">the story behind my first book</a>.</p>
<p>Start a conversation about Aayan’s story with <a class="link-arrow" href="/book/discussion">five questions for your book club</a>.</p>
</div></section>
<section id="signed" class="section" style="padding-top:0"><div class="narrow"><div class="panel stack">
<p class="eyebrow">Signed copies</p><h2 class="h3" style="font-size:28px">Would you like a signed copy?</h2>
<p class="muted" style="margin:0">Signed copies aren't confirmed yet. Leave your email and you'll hear first if they become available.</p>
${signup({ id: 'signed', choose: [], hidden: ['signed_copies', 'book_launch'], button: 'Request a signed copy' })}
</div></div></section>
${(B.bookClubGuide || B.mediaKit || B.pressRelease) ? `<section class="section" style="padding-top:0"><div class="narrow row">${B.bookClubGuide ? `<a class="btn btn-ghost" href="${esc(B.bookClubGuide)}" data-track="download" data-label="book-club-guide">Book club discussion guide</a>` : ''}${B.mediaKit ? `<a class="btn btn-ghost" href="${esc(B.mediaKit)}" data-track="download" data-label="media-kit">Media kit</a>` : ''}${B.pressRelease ? `<a class="btn btn-ghost" href="${esc(B.pressRelease)}" data-track="download" data-label="press-release">Press release</a>` : ''}</div></section>` : ''}
${appPages.bookNote}
${newsletterBand('book')}`
});

const readerThankYouRoute = '/book/a-happy-man-who-didnt-cry/thank-you';
const dearYou = APP_CATALOGUE.products.find(product => product.slug === 'dearyou');
const reviewUrl = B.launchConfirmed === true && B.reviewUrl ? new URL(B.reviewUrl) : null;
if (reviewUrl && (reviewUrl.protocol !== 'https:' || reviewUrl.username || reviewUrl.password)) {
  throw new Error('book.reviewUrl must be a public HTTPS link');
}
const worldwideTitle = `Where to buy ${B.title} worldwide`;
const worldwidePage = B.launchConfirmed && page({
  route: worldwide, current: '/book', title: worldwideTitle,
  desc: `Find verified paperback, hardcover and Kindle editions of ${B.title} by country and retailer.`,
  head: marketSection('schema'), jsonld: [bookLD, webPage(worldwide, worldwideTitle, { about: { '@id': BOOK_ID } })],
  body: `<section class="section container"><div class="narrow stack">
<p class="eyebrow">Paperback · Hardcover · Kindle</p>
<h1 class="h2">${esc(worldwideTitle)}</h1>
<p class="lead">Find your edition by storefront. The books are in English. Retailers confirm the final price, delivery and Kindle account eligibility.</p>
${marketSection('directory')}
<h2 class="h3">Choosing an edition</h2>
<p>Clever Fox publishes the Indian print editions. The KDP listings use their own edition identifiers. If your Kindle account is registered in another country, select that storefront.</p>
<div class="row"><a class="btn btn-primary" href="/book">About the book</a>${chapterLive ? '<a class="btn btn-ghost" href="/read">Read Chapter One free</a>' : ''}</div>
</div></section>`
});
const readerThankYouPage = page({
  route: readerThankYouRoute, current: '/book', title: 'Thank you for reading — Aakash Priyadarshi',
  desc: `A thank-you note for readers of ${B.title} by Aakash Priyadarshi.`,
  bookCaption: B.title,
  head: films.head + `<link rel="stylesheet" href="/assets/reader-note.css?v=${av('reader-note.css')}">`,
  jsonld: [websiteLD, personLD, webPage(readerThankYouRoute, 'Thank you for reading')],
  body: `
<article class="reader-note">
  <header class="note-opening">
    <div class="narrow">
      <p class="eyebrow">A note for readers</p>
      <h1 class="h1">Thank you for reading.</h1>
      <p class="lead">Thank you for spending time with <em>${esc(B.title)}</em>. I hope the story leaves you with something to carry forward, and a little more room for kindness.</p>
      <p class="note-signature">— Aakash</p>
    </div>
    <div class="note-scene" aria-hidden="true">
      <img id="hills" class="note-hills" src="${brandAsset('reader-hills.svg')}" width="1440" height="480" alt="">
      <img id="bench" src="${brandAsset('reader-bench.svg')}" width="1440" height="480" alt="">
      <span class="note-glow"></span><i></i><i></i><i></i>
    </div>
  </header>
  <section class="narrow note-actions">
    <h2 class="h2">What stayed with you?</h2>
    <p>Was there a moment when you recognised someone you love in Aayan? If you’d like to tell me, I’d love to hear from you.</p>
    <div class="row" id="reader-tools" hidden>
      <button type="button" class="btn btn-primary" id="write" aria-controls="letter" aria-expanded="false">Write to Aakash</button>
      <button type="button" class="btn btn-ghost" id="finished" aria-controls="cards" aria-expanded="false">Create my finished-reading card</button>
    </div>
    <noscript><a href="mailto:${esc(P.email)}">Write to Aakash by email</a></noscript>
    <div class="letter-panel" id="letter" hidden>
      <form id="reader-letter" action="/api/contact" method="post" autocomplete="off">
        <p class="eyebrow">A private letter</p>
        <p>I’ll reply to the email you give me. You won’t be added to a mailing list. <a href="/privacy">Privacy policy</a></p>
        <div id="draft">
          <label>Name or pen name<input name="name" minlength="2" maxlength="80" required></label>
          <label>Reply email<input name="email" type="email" maxlength="254" required></label>
          <label>Dear Aakash,<textarea name="message" minlength="10" maxlength="3000" rows="6" required placeholder="The moment that stayed with me was…"></textarea></label>
          <small>10 to 3,000 characters</small>
          <div class="hp" aria-hidden="true"><label>Leave this empty<input name="website" tabindex="-1"></label></div>
          <div class="row">
            <button type="submit" class="btn btn-primary">Preview private letter</button>
            <button type="button" class="btn btn-ghost" id="clear-draft">Discard draft</button>
          </div>
        </div>
        <div id="confirmation" hidden>
          <p id="private-preview" tabindex="-1"></p>
          <div class="row">
            <button type="button" class="btn btn-ghost" id="edit">Edit letter</button>
            <button type="button" class="btn btn-primary" id="send">Send privately</button>
          </div>
        </div>
        <div class="ts-slot" data-action="contact"></div>
      </form>
      <p role="status" tabindex="-1" id="letter-status"></p>
      <div id="sent" hidden>
        <p>Want to share a sentence? Select up to 180 characters below or write a new line for a public card.</p>
        <label>Your private letter<textarea id="sent-body" autocomplete="off" rows="4" readonly></textarea></label>
        <div class="row">
          <button type="button" class="btn btn-primary" id="use-selection">Use selected words</button>
          <button type="button" class="btn btn-ghost" id="new-excerpt">Start a blank card</button>
          <button type="button" class="btn btn-ghost" id="erase">Clear letter</button>
        </div>
        <p role="status" id="selection-status"></p>
      </div>
    </div>
  </section>
  <section id="cards" hidden class="narrow" data-art="${av('reader-art.js')}" data-stores="${esc(storeNames.join(' or '))}" data-prices="${esc(prices)}" data-url="${URL0}/book" data-cover="/assets/img/book-cover.jpg?v=${iv('book-cover.jpg')}">
    <div class="note-rule" aria-hidden="true">◆</div>
    <h2 class="h2" tabindex="-1">Share your reading</h2>
    <p>Choose a card to save or share. Only the image you preview will go to the app you choose.</p>
    <div class="card-layout">
      <div>
        <div class="row switches" role="group" aria-label="Card">
          <button type="button" data-card="finished" aria-pressed="true">I finished</button>
          <button type="button" data-card="letter" aria-pressed="false">My letter</button>
          <button type="button" data-card="launch" aria-pressed="false">Out now</button>
        </div>
        <div id="public-area" hidden>
          <label>Words to share publicly<textarea id="snippet" maxlength="180" rows="4" autocomplete="off"></textarea></label>
          <p>Up to 180 characters. Leave out names, contact details and spoilers. The card is signed “A reader”.</p>
          <button type="button" class="link-arrow" id="discard">Discard excerpt</button>
        </div>
        <div class="row switches" role="group" aria-label="Image size">
          <button type="button" data-size-card="story" aria-pressed="true">Story · 9∶16</button>
          <button type="button" data-size-card="post" aria-pressed="false">Post · 4∶5</button>
        </div>
        <p id="card-status" role="status"></p>
        <p>For Instagram, save the image and add it to a Story or post. Add the book link as a sticker on Stories.</p>
      </div>
      <div class="card-art">
        <canvas id="poster" role="img" aria-label="Share card preview" hidden></canvas>
        <div class="row">
          <button type="button" class="btn btn-primary" id="save" disabled>Save image</button>
          <button type="button" class="btn btn-ghost" id="share-image" hidden>Share image</button>
        </div>
      </div>
    </div>
    <div class="row card-copy">
      <button type="button" class="link-arrow" id="copy-link">Copy book link</button>
      <button type="button" class="link-arrow" id="copy-caption">Copy caption</button>
    </div>
    <p role="status" id="copy-status"></p>
  </section>
  ${script('reader-note.js')}
  <section class="note-share narrow">
    <div class="note-rule" aria-hidden="true">◆</div>
    ${reviewUrl ? `<h2 class="h2">If you enjoyed the book, would you consider leaving an honest review?</h2>
    <p>A few words on Amazon can help another reader decide whether this story is for them. If someone came to mind as you read, share the book with them.</p>
    <a class="btn btn-primary" data-track="review_click" data-label="amazon" data-market="IN" href="${esc(reviewUrl.href)}" rel="noreferrer">Leave a review on Amazon India</a>` :
    `<h2 class="h2">Who came to mind?</h2>
    <p>If you thought of someone while you were reading, you can send them a link to the book.</p>`}
    ${marketSection('reviews')}
    <button class="btn btn-ghost" type="button" data-share data-url="${esc(URL0)}/book" data-title="${esc(B.title)}" data-slug="a-happy-man-who-didnt-cry">
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 15V2m-5 5 5-5 5 5M6 10H4v11h16V10h-2"/></svg>
      Share the book
    </button>
    <span class="share-note" role="status"></span>
    <noscript><a href="/book">Open the book page to copy its link</a></noscript>
  </section>
  <div class="row note-social narrow">
    ${chapterLive ? `<a href="https://wa.me/?text=${encodeURIComponent('I thought of you while reading ' + B.title + '. Read Chapter One free ' + URL0 + '/read?utm_source=whatsapp&utm_medium=share&utm_campaign=book_launch')}" rel="noreferrer">Send Chapter One on WhatsApp</a>` : ''}
    ${[['Facebook','https://www.facebook.com/sharer/sharer.php?u='],['X','https://twitter.com/intent/tweet?url='],['LinkedIn','https://www.linkedin.com/sharing/share-offsite/?url=']].map(([name, base]) => `<a href="${base}${encodeURIComponent(URL0 + '/book?utm_source=' + name.toLowerCase() + '&utm_medium=share&utm_campaign=book_launch')}" rel="noreferrer">${name}</a>`).join('')}
    <a href="/book/discussion">Book club questions</a>
  </div>
  ${films.thanks}
  <section class="note-app">
    <div>
      <p class="eyebrow">${esc(dearYou.name)}</p>
      <h2 class="h2">${esc(dearYou.tagline)}</h2>
      <p>It can be hard to put a feeling into words. I made DearYou so you can start with a tap, read a little encouragement or write a private journal entry.</p>
      <a class="link-arrow" href="/apps/dearyou">Explore DearYou</a>
    </div>
    <img class="note-phone" src="${brandAsset('apps/dearyou-screen-today.png')}" width="1080" height="2160" loading="lazy" decoding="async" alt="DearYou’s mood check-in and daily note on Android.">
  </section>
  <section class="note-updates narrow">
    <div class="note-rule" aria-hidden="true">◆</div>
    <h2 class="h2">Letters from Aakash</h2>
    <p>I’ll send you a note when my next book comes out.</p>
    ${signup({ id: 'reader-updates', choose: [], hidden: ['book_launch'], button: 'Subscribe', consentText: 'Email me about book launches. I’ll confirm by email and can unsubscribe anytime.' })}
    <noscript><p>To subscribe, please enable JavaScript and reload this page.</p></noscript>
  </section>
</article>`
});
const discussion = page({
  route: '/book/discussion', current: '/book', title: `${B.title} — book club questions`,
  desc: `Five spoiler-free questions for readers discussing ${B.title} by Aakash Priyadarshi.`,
  jsonld: [websiteLD, personLD, webPage('/book/discussion', 'Book club questions', { about: { '@id': BOOK_ID } })],
  body: `<article class="section narrow stack">
    <p class="eyebrow">Book club guide</p><h1 class="h2">Five questions about Aayan</h1>
    <p class="lead">Reading <a href="/book"><em>${esc(B.title)}</em></a> together? Choose one question to begin. Give everyone time to think and room to pass.</p>
    <ol class="prose stack">
      <li>What did you assume about Aayan from his sense of humour? Did that change as you read?</li>
      <li>How does the child’s opening question change the way you listen to his father’s story?</li>
      <li>Where do you see the difference between offering someone comfort and giving them space to speak?</li>
      <li>Which moment would you want to discuss with a friend who had just finished reading?</li>
      <li>What would you write to Aayan if you could send him a letter?</li>
    </ol>
    <div class="row">${chapterLive ? '<a href="/read" class="btn btn-primary" data-track="excerpt_cta">Read Chapter One free</a>' : ''}
    <a class="btn btn-ghost" href="${readerThankYouRoute}">Write to Aakash</a></div></article>`
});
const timeline = [
  ['Childhood', 'Patna, Bihar', 'Growing up, I watched Satyamev Jayate and began questioning what society accepted as normal, including what it expected of men and women.'],
  ['2016', 'Where the story began', 'I joined Galgotias College to study Electronics and Instrumentation Engineering, and started writing what would become my first book.'],
  ['2017 onwards', 'Learning to build', 'My first GitHub projects: software development, mobile apps, and an early fascination with computer vision and autonomous vehicles.'],
  ['2018–2023', 'Thoughts across the years', 'I shared short reflections on ambition, kindness and hardship. In 2020 I wrote the line I still return to: “Rise up in a good way.”'],
  ['2024', 'Liverpool', 'I completed my MSc in Computer Science at the University of Liverpool, and taught computer science in the United Kingdom.'],
  ['2026', 'Becoming an author', `The book begins its publishing journey with ${B.publisher}, nearly ten years after the first pages.`],
  ['January 2027', 'New Delhi World Book Fair', 'The book is planned to be on display at the fair.']
];
/* ---------------- A decade in the making (/journey) ----------------
   Facts only from the author (About page, career records, patent certificate, his own words). */
const tlFig = {
  print: (img, alt, cap) => `<figure class="tl-media tl-photo tl-print"><div class="tl-frame">${pic(img, alt, { w: 1200, h: 900 })}</div><figcaption>${cap}</figcaption></figure>`,
  photo: (img, alt, cap, w, h) => `<figure class="tl-media tl-photo"><div class="tl-frame">${pic(img, alt, { w, h })}</div><figcaption>${cap}</figcaption></figure>`,
  type: (big, cap) => `<figure class="tl-media tl-type" aria-hidden="true"><div class="tl-frame"><span class="tl-big">${big}</span>${cap ? `<span class="tl-cap">${cap}</span>` : ''}</div></figure>`
};
const chapterQuote = QJ.quotes.find(q => q.published && q.slug === '2019-04-24-live-forever'); // never show an unpublished thought
const chapters = [
  ['Childhood', 'Patna, Bihar', ['Growing up in Patna, I experienced both the beautiful and difficult sides of life. Bullying, limited resources and struggles with self-confidence gradually shaped how I understood people and the world around me.', 'As a child I watched <em>Satyamev Jayate</em>. Its conversations about gender inequality, social injustice and the expectations placed on men and women made me question things many people around me accepted as normal.'],
    tlFig.print('journey-childhood', 'Aakash as a smiling toddler, sitting cross-legged on a bed in front of a wooden cupboard with a wall calendar', 'Childhood')],
  ['2016', 'Where the story began', ['I joined Galgotias College to study Electronics and Instrumentation Engineering. It was also the year I started writing what would become my first book.'], tlFig.type('2016', 'the first pages')],
  ['2016–2020', 'College years', ['At college I began discovering different aspects of my personality. I became a club head, built meaningful connections, made friends, made mistakes and learned from them.'],
    tlFig.photo('journey-college', 'Aakash in his college years, smiling with his chin resting on his hands at a café table', 'College years', 693, 900)],
  ['2018–2023', 'Thoughts across the years', ['Rather than letting difficult experiences make me bitter, I wanted to understand them. I began documenting my observations and writing short philosophical reflections on ambition, kindness and hardship.', '<a href="/quotes">Read them in Thoughts Across the Years</a>'],
    chapterQuote ? `<figure class="tl-media tl-quote"><blockquote>${chapterQuote.lines.map(l => `<p>${esc(l)}</p>`).join('')}</blockquote><figcaption>${esc(fmtDate(chapterQuote.date))} · original wording</figcaption></figure>` : ''],
  ['2020–2021', 'Building things that mattered', ['Alongside writing, I became an engineer. During the COVID-19 lockdown in 2020 I built Hind, an Indian video-conferencing app, from scratch. It was covered by <em>Patrika</em> and <em>Rajasthan Patrika</em>, and NMF News interviewed me about it.', 'I also built an industrial exosuit for lifting heavy loads from scratch. <em>Dainik Bhaskar</em> covered it in 2021, and it is now a granted Indian patent (No. 562389).', '<a href="https://youtu.be/49XG3fZEjrA" rel="noopener">Watch the NMF News interview</a>'],
    `<div class="tl-media tl-clips">
<figure class="tl-clip">${pic('journey-patrika-hind-2020', 'Patrika Sunday edition, Delhi, 2020: Hindi article headlined “Young people set out to build an Indian video-conferencing app during the lockdown, taking on Zoom”, with a photo of the Hind team around a laptop', { w: 608, h: 492 })}<figcaption>Patrika, Sunday edition, Delhi · 2020</figcaption></figure>
<figure class="tl-clip">${pic('journey-rajasthan-patrika-hind-2020', 'Rajasthan Patrika, June 2020: Hindi article headlined “Reka builds the Hind video-conferencing app”', { w: 484, h: 428 })}<figcaption>Rajasthan Patrika · June 2020</figcaption></figure>
<figure class="tl-clip">${pic('journey-dainik-bhaskar-exosuit-2021', 'Dainik Bhaskar, Urdu edition, Bihar, 2021: article about four engineering students and their exosuit, with photos of the team and the prototype', { w: 439, h: 349 })}<figcaption>Dainik Bhaskar, Urdu edition, Bihar · 2021</figcaption></figure>
</div>`],
  ['2023', 'To the United Kingdom', ['I began my MSc in Computer Science at the University of Liverpool, and supported lectures and labs as a teaching assistant.'], tlFig.type('Patna <i>→</i> Liverpool', 'University of Liverpool')],
  ['December 2024', 'Liverpool', ['I completed my MSc in Computer Science at the University of Liverpool with Distinction, and went on to teach computer science in the United Kingdom.'],
    tlFig.photo('dev-graduation', 'Aakash in graduation robes, arms wide, on the steps of Liverpool Metropolitan Cathedral', 'Graduation, Liverpool', 640, 800)],
  ['2025', 'Learning what love is', ['In 2025 I met Rabita, and with her I learned what love really is.', 'That year I also travelled to Muktinath, high in the Himalayas of Nepal. Both found their way into the book.'],
    tlFig.print('journey-muktinath', 'Aakash and Rabita smiling in sunglasses at Muktinath, with the Himalayas of Nepal behind them', 'Muktinath, Nepal · October 2025')],
  ['2026', 'Becoming an author', [`Nearly ten years after the first pages, <em>${esc(B.title)}</em> is published by ${esc(B.publisher)}. ${esc(REL)}.`, '<a href="/book">About the book</a>'],
    `<figure class="tl-media tl-book"><div class="tl-frame">${pic('book-cover', `Cover of ${B.title} by Aakash Priyadarshi`, { w: 640, h: 965 })}</div></figure>`]
];
const ROMAN = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X'];
const journeyPage = page({
  route: '/journey', current: '/about', title: `Writing ${B.title} — Aakash Priyadarshi`,
  desc: `From a childhood in Patna to a debut novella with ${B.publisher}: the experiences, places and thoughts that became ${B.title}.`,
  jsonld: [websiteLD, personLD, webPage('/journey', 'A decade in the making', { about: { '@id': PERSON_ID } })],
  head: script('journey.js'),
  body: `
<header class="tl-hero"><div class="tl-hero-in">
<p class="eyebrow in">A decade in the making</p>
<h1 class="h1">${words('Nearly ten years, one story.', { load: true, hi: [3, 4], italic: true })}</h1>
<p class="lead in d3" style="max-width:56ch">From a childhood in Patna to a debut novella with ${esc(B.publisher)}: the experiences, places and thoughts that slowly became <em>${esc(B.title)}</em>.</p>
<p class="tl-cue" aria-hidden="true"><span></span>Scroll to begin</p>
</div></header>
<div class="tl-wrap">
<nav class="tl-index" aria-label="Chapters"><ol>${chapters.map((c, i) => `<li><a href="#ch-${i + 1}">${esc(c[0])}</a></li>`).join('')}</ol></nav>
<ol class="tl" aria-label="Chapters of the journey" data-motion="${MOTION}">
<li class="tl-line" aria-hidden="true"><span></span><i class="tl-tip"></i></li>
${chapters.map(([when, title, paras, media], i) => `<li class="tl-ch" id="ch-${i + 1}">
<span class="tl-dot" aria-hidden="true"></span>
<div class="tl-text"><p class="tl-num">Chapter ${ROMAN[i]}</p><p class="tl-when"><span class="sr-only">${esc(when)}</span><span aria-hidden="true">${[...when].map((c, k) => c === ' ' ? ' ' : `<span class="rc" style="--i:${k}">${esc(c)}</span>`).join('')}</span></p><h2>${esc(title)}</h2>${paras.map(t => `<p class="tl-body">${t}</p>`).join('')}</div>
${media}
</li>`).join('\n')}
</ol>
</div>
${newsletterBand('journey')}`
});
const aboutPage = page({
  route: '/about', current: '/about', title: 'About Aakash Priyadarshi — author, engineer, researcher',
  desc: 'Born in Patna, Bihar. Software engineer, AI researcher, entrepreneur and author of the debut novella A Happy Man Who Didn\'t Cry.',
  jsonld: [websiteLD, personLD, profilePage('/about', 'About Aakash Priyadarshi')],
  body: `
<section class="container" style="padding-top:88px;padding-bottom:64px"><div class="split">
<div class="stack">
<p class="eyebrow in">About</p>
<h1 class="h1">${words('Behind the words.', { load: true, hi: [2], italic: true })}</h1>
<p class="lead in d3">${esc(P.locationLine)}.</p>
${amazonAuthorLink ? `<div class="row in d4">${amazonAuthorLink}</div>` : ''}
</div>
<div class="photo msk-in zoom" style="max-width:460px;justify-self:center;width:100%">${pic('author-portrait', 'Aakash Priyadarshi smiling, wearing glasses and a black quarter-zip jumper', { w: 800, h: 1067, eager: true })}</div>
</div></section>
<section class="section" style="padding-top:32px"><div class="narrow prose">
<p class="rv" style="font-family:var(--font-display);font-size:26px;line-height:1.45;color:var(--fg)">I build software for a living. Writing has always been a different part of who I am.</p>
<p class="rv">Growing up in Patna, Bihar, I experienced both the beautiful and difficult sides of life. My early years were not without challenges. Experiences with bullying, limited resources and struggles with self-confidence gradually shaped my understanding of people and the world around me.</p>
<p class="rv">As a child, I watched <em>Satyamev Jayate</em>, hosted by Aamir Khan. Its conversations about gender inequality, social injustice and the expectations placed on men and women made me question things that many people around me accepted as normal.</p>
<p class="rv">When I joined Galgotias College in 2016, I began discovering different aspects of my personality. I became a club head, built meaningful connections, made friends, made mistakes and learned from them. It was also the year I started writing what would become my first book.</p>
<p class="rv">Over time, I developed a belief that difficult experiences can help us recognise what needs to change, both within ourselves and in society. Rather than allowing those experiences to make me bitter, I wanted to understand them. I began documenting my observations, writing philosophical reflections and exploring human emotions through literature. Some of those early reflections are collected in <a href="/quotes">Thoughts Across the Years</a>.</p>
<p class="rv">Those thoughts eventually became part of the foundation of my debut book, <a href="/book"><em>${esc(B.title)}</em></a>, a novella about masculinity, friendship, family, love, grief and the courage to feel. It has taken nearly a decade for the story to travel from its beginnings in 2016 to publication with ${esc(B.publisher)}. ${chapterLive ? `<a href="/read" data-track="excerpt_cta">Read the opening chapter of ${esc(B.title)}</a>.` : ''}</p>
<p class="rv">Alongside writing, I became an engineer. My first projects on GitHub date back to 2017. I started with computer vision, then moved into full-stack engineering. My <a href="/developer">AI engineering portfolio</a> shows how I build and test software agents. In December 2024 I completed my MSc in Computer Science at the University of Liverpool, and I have taught computer science in the United Kingdom. Today I live in India and travel between India and the UK for work.</p>
${hasResearch || hasMedia ? `<p class="row rv">${hasResearch ? '<a href="/developer/research">Research, patents and awards</a>' : ''}${hasMedia ? '<a href="/developer/media">Engineering in the press</a>' : ''}</p>` : ''}
<p class="rv">My writing is influenced by Indian culture, Buddhist philosophy, compassion and what I notice in everyday life. I believe kindness is not a weakness, that vulnerability does not diminish strength, and that difficult experiences do not have to turn people bitter.</p>
<p class="rv">Through engineering, I explore what technology can become. Through literature, I explore what human beings can become. Both are important parts of who I am.</p>
</div></section>
<section class="band-light"><div class="narrow section">
<p class="eyebrow rv">The journey so far</p>
<h2 class="h2" style="margin:8px 0 48px">${words('Nearly ten years, one story.')}</h2>
<ol class="timeline">${timeline.map(([w, t, d]) => `<li class="rv"><p class="when">${esc(w)}</p><h3>${esc(t)}</h3><p>${esc(d)}</p></li>`).join('')}</ol>
<div class="row rv" style="margin:8px 0 40px"><a class="btn btn-primary" href="/journey">Read the full story</a></div>
${aboutPills()}
</div></section>
${newsletterBand('about')}`
});

/* ---------------- journal ----------------
   Published essays: content/journal/<slug>.md with `status: ready`. Drafts live in content/journal/drafts/ and are never built for the
   live site (the Dockerfile deletes them). For a private review build run: BUILD_DRAFTS=1 node src/build.mjs (drafts get noindex + a banner). */
function md(src) {
  const inline = s => esc(s).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>').replace(/\*(.+?)\*/g, '<em>$1</em>').replace(/\[(.+?)\]\((https?:\/\/[^)\s]+|\/[^)\s]*)\)/g, '<a href="$2">$1</a>');
  return src.replace(/<!--[\s\S]*?-->/g, '').trim().split(/\n{2,}/).map(b => {
    if (/^### /.test(b)) return `<h3>${inline(b.slice(4))}</h3>`;
    if (/^## /.test(b)) return `<h2>${inline(b.slice(3))}</h2>`;
    if (/^---+$/.test(b.trim())) return '<hr>';
    const img = b.match(/^!\[(.*?)\]\((\/[^)\s]+)\)(?:\s*\n?\*(.+)\*)?$/);
    if (img) return `<figure><img src="${esc(img[2])}" alt="${esc(img[1])}" loading="lazy" decoding="async">${img[3] ? `<figcaption>${inline(img[3])}</figcaption>` : ''}</figure>`;
    if (/^> /.test(b)) return `<blockquote>${b.split(/\n/).map(l => inline(l.replace(/^> ?/, ''))).join('<br>')}</blockquote>`;
    if (/^- /.test(b)) return `<ul>${b.split('\n').map(l => `<li>${inline(l.replace(/^- /, ''))}</li>`).join('')}</ul>`;
    return `<p>${inline(b.replace(/\n/g, ' '))}</p>`;
  }).join('\n');
}
function frontmatter(txt) {
  const m = txt.match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/); if (!m) return { meta: {}, body: txt };
  const meta = {}; m[1].split('\n').forEach(l => { const i = l.indexOf(':'); if (i > 0) meta[l.slice(0, i).trim()] = l.slice(i + 1).trim().replace(/^"(.*)"$/, '$1'); });
  return { meta, body: m[2] };
}
const readMins = t => Math.max(1, Math.round(t.replace(/<!--[\s\S]*?-->/g, '').split(/\s+/).filter(Boolean).length / 230));
const jdir = path.join(ROOT, 'content/journal');
const readPosts = (dir, draft) => fs.existsSync(dir) ? fs.readdirSync(dir).filter(f => f.endsWith('.md')).map(f => { const fm = frontmatter(fs.readFileSync(path.join(dir, f), 'utf8')); return { f, draft, ...fm, mins: readMins(fm.body), tags: (fm.meta.tags || '').split(',').map(t => t.trim()).filter(Boolean) }; }) : [];
const NOW_DAY = process.env.BUILD_DATE || new Date().toISOString().slice(0, 10);
const readyPosts = readPosts(jdir, false).filter(p => p.meta.status === 'ready' && p.meta.slug && /^\d{4}-\d{2}-\d{2}$/.test(p.meta.date || ''));
const scheduled = readyPosts.filter(p => p.meta.date > NOW_DAY).map(p => p.meta.date).sort();
const posts = [...readyPosts.filter(p => p.meta.date <= NOW_DAY), ...(PREVIEW_DRAFTS ? readPosts(path.join(jdir, 'drafts'), true).filter(p => p.meta.slug) : [])]
  .sort((a, b) => (b.meta.date || '').localeCompare(a.meta.date || '') || (a.meta.order || 99) - (b.meta.order || 99));
const coverOf = p => p.meta.cover ? (p.meta.cover.startsWith('/') ? p.meta.cover : '/assets/img/journal/' + p.meta.cover) : '';
const articleOg = p => coverOf(p) || (fs.existsSync(path.join(ROOT, 'assets/img/journal/og', p.meta.slug + '.jpg')) ? `/assets/img/journal/og/${p.meta.slug}.jpg?v=${iv('journal/og/' + p.meta.slug + '.jpg')}` : 'og-book.jpg');
const shareRow = (url, title, slug) => `<div class="share" aria-label="Share">
<span class="faint" style="font-size:14px">Share</span>
<button type="button" class="chip share-btn" data-share data-url="${esc(url)}" data-title="${esc(title)}" data-slug="${esc(slug)}">Copy link</button>
<a class="chip" href="https://wa.me/?text=${encodeURIComponent(title + ' ' + url)}" rel="noopener" target="_blank" data-track="share" data-label="whatsapp">WhatsApp</a>
<a class="chip" href="https://www.linkedin.com/sharing/share-offsite/?url=${encodeURIComponent(url)}" rel="noopener" target="_blank" data-track="share" data-label="linkedin">LinkedIn</a>
<a class="chip" href="https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(url)}" rel="noopener" target="_blank" data-track="share" data-label="facebook">Facebook</a>
<a class="chip" href="https://x.com/intent/post?text=${encodeURIComponent(title)}&url=${encodeURIComponent(url)}" rel="noopener" target="_blank" data-track="share" data-label="x">X</a>
<span class="share-note faint" role="status" aria-live="polite" style="font-size:13px"></span></div>`;
const postCard = (p, i) => `<a class="card fly post-card" style="--x:${[-80, 60, 100][i % 3]}px;--y:120px;--r:${[-6, 5, -4][i % 3]}deg" href="/journal/${esc(p.meta.slug)}">
${coverOf(p) ? `<img class="post-cover" src="${esc(coverOf(p))}" alt="" loading="lazy" decoding="async">` : ''}
<span class="chip">${esc(p.meta.category || 'Essay')}${p.draft ? ' · draft' : ''}</span><h2 class="h3">${esc(p.meta.title)}</h2><p class="muted">${esc(p.meta.summary || '')}</p>
<span class="faint" style="font-size:13px">${p.meta.date ? esc(fmtDate(p.meta.date)) + ' · ' : ''}${p.mins} min read</span><span class="link-arrow">Read</span></a>`;
const journalPage = page({
  route: '/journal', current: '/journal', title: 'Journal — Aakash Priyadarshi', head: posts.some(p => !p.draft) ? '<link rel="alternate" type="application/rss+xml" title="Aakash Priyadarshi — Journal" href="/journal/feed.xml">' : '',
  desc: 'Essays on writing, feeling, kindness, and building things, by Aakash Priyadarshi.',
  noindex: !posts.some(p => !p.draft),
  jsonld: [websiteLD, personLD, { ...webPage('/journal', 'Journal — Aakash Priyadarshi'), '@type': 'CollectionPage' }],
  body: `
<section class="container" style="padding-top:88px;padding-bottom:40px"><div class="stack" style="max-width:760px">
<p class="eyebrow in">Journal</p>
<h1 class="h1">${words('Notes on writing, feeling and building.', { load: true, hi: [3], italic: true })}</h1>
<p class="lead in d4">Essays about the ideas behind the book, the slow work of writing it, and the space where technology and literature meet. For shorter thoughts, see <a href="/quotes">Thoughts Across the Years</a>.</p>
</div></section>
<section class="section" style="padding-top:40px"><div class="container">
${posts.length ? `<div class="grid">${posts.map(postCard).join('')}</div>`
    : `<div class="panel stack rv" style="max-width:760px"><h2 class="h3" style="font-size:28px">The first essays are being written</h2><p class="muted" style="margin:0">They'll be published here soon. Subscribe to author updates and they'll arrive in your inbox.</p>${signup({ id: 'journal', choose: ['author_updates', 'book_launch'], checked: ['author_updates'], button: 'Subscribe' })}</div>`}
</div></section>`
});
const postPages = posts.map(p => {
  const route = `/journal/${p.meta.slug}`, url = URL0 + route, cover = coverOf(p);
  const related = posts.filter(o => o !== p && !o.draft === !p.draft).map(o => ({ o, score: (o.meta.category === p.meta.category ? 2 : 0) + o.tags.filter(t => p.tags.includes(t)).length })).sort((a, b) => b.score - a.score).slice(0, 3).map(x => x.o);
  return [route, page({
    route, current: '/journal', title: `${p.meta.title} — Aakash Priyadarshi`, desc: p.meta.summary || p.meta.title, og: articleOg(p), ogType: 'article', noindex: p.draft,
    head: `<link rel="alternate" type="application/rss+xml" title="Aakash Priyadarshi — Journal" href="/journal/feed.xml">${p.meta.date ? `<meta property="article:published_time" content="${esc(p.meta.date)}">` : ''}${p.meta.updated ? `<meta property="article:modified_time" content="${esc(p.meta.updated)}">` : ''}${p.meta.category ? `<meta property="article:section" content="${esc(p.meta.category)}">` : ''}<meta property="article:author" content="${URL0}/about">${p.tags.map(t => `<meta property="article:tag" content="${esc(t)}">`).join('')}`,
    jsonld: [websiteLD, personLD, webPage(route, p.meta.title), { '@type': 'Article', '@id': url + '#article', headline: p.meta.title, description: p.meta.summary, author: { '@id': PERSON_ID }, publisher: { '@id': PERSON_ID }, isPartOf: { '@id': SITE_ID }, mainEntityOfPage: { '@id': url + '#page' }, inLanguage: 'en', wordCount: p.body.split(/\s+/).filter(Boolean).length, ...(p.meta.date ? { datePublished: p.meta.date, dateModified: p.meta.updated || p.meta.date } : {}), image: /^https?:/.test(articleOg(p)) ? articleOg(p) : articleOg(p).startsWith('/') ? URL0 + articleOg(p) : URL0 + '/assets/img/' + articleOg(p), ...(p.tags.includes('book') ? { about: { '@id': BOOK_ID } } : {}), keywords: p.tags.join(', ') }],
    body: `<article class="narrow section" data-view-event="article_view" data-slug="${esc(p.meta.slug)}">
${p.draft ? `<p class="draft-banner">Draft for review · not published · ${esc(p.meta.review || '')}</p>` : ''}
<p class="eyebrow in">${esc(p.meta.category || 'Essay')}${p.meta.date ? ' · ' + esc(fmtDate(p.meta.date)) : ''} · ${p.mins} min read</p>
<h1 class="h1" style="font-size:clamp(36px,5vw,60px);margin:12px 0 24px">${esc(p.meta.title)}</h1>
${p.meta.summary ? `<p class="lead" style="margin:0 0 28px">${esc(p.meta.summary)}</p>` : ''}
${cover ? `<figure class="post-hero"><img src="${esc(cover)}" alt="${esc(p.meta.coverAlt || '')}" decoding="async"></figure>` : ''}
<div class="prose">${md(p.body)}</div>
${shareRow(url, p.meta.title, p.meta.slug)}
${related.length ? `<section class="related"><h2 class="h3" style="margin:0 0 16px">Keep reading</h2><div class="grid">${related.map(postCard).join('')}</div></section>` : ''}
<p style="margin-top:40px"><a href="/journal" class="link-arrow">All essays</a></p></article>${newsletterBand('post')}`
  })];
});

/* ---------------- Thoughts Across the Years (/quotes) ---------------- */
const quotes = QJ.quotes.filter(q => q.published).sort((a, b) => a.date.localeCompare(b.date));
const quoteOg = q => fs.existsSync(path.join(ROOT, 'assets/img/quotes', q.slug + '.jpg')) ? `/assets/img/quotes/${q.slug}.jpg?v=${iv('quotes/' + q.slug + '.jpg')}` : 'og-book.jpg';
const quoteText = q => q.lines.join(' ') + (q.emphasis ? ' ' + q.emphasis : '');
const IG = P.links.instagram;
const quoteSource = q => q.source ? `<a href="${esc(q.source)}" rel="noopener">Original post</a>` : (IG && q.platform ? `Originally shared on <a href="${esc(IG)}" rel="noopener">Instagram</a>${/YourQuote/.test(q.platform) ? ' via YourQuote' : ''}` : '');
const quoteRelated = q => (q.related || []).map(sl => posts.find(p => p.meta.slug === sl && !p.draft)).filter(Boolean);
const quoteReflection = q => q.reflection ? `<aside class="q-reflect"><p class="q-reflect-k">Looking back${q.reflectionDate ? ` · ${esc(fmtDate(q.reflectionDate))}` : ''}</p>${md(q.reflection)}</aside>` : '';
const quoteBlock = (q, big = false) => `<blockquote class="q${big ? ' q-big' : ''}${q.dialogue ? ' q-dialogue' : ''}">${q.lines.map(l => `<p>${esc(l)}</p>`).join('')}${q.emphasis ? `<p class="q-em">${esc(q.emphasis)}</p>` : ''}</blockquote>`;
const quotesPage = page({
  route: '/quotes', current: '/about', title: 'Thoughts Across the Years — Aakash Priyadarshi',
  desc: 'Short reflections Aakash Priyadarshi shared between 2018 and 2023, in their original words, on ambition, kindness, hardship and growing up.',
  jsonld: [websiteLD, personLD, { ...webPage('/quotes', 'Thoughts Across the Years'), '@type': 'CollectionPage' }],
  head: script('quotes-stack.js'),
  body: `
<section class="container" style="padding-top:88px;padding-bottom:24px"><div class="stack" style="max-width:780px">
<p class="eyebrow in">From my notebooks</p>
<h1 class="h1">${words('Thoughts across the years.', { load: true, hi: [2], italic: true })}</h1>
<p class="lead in d4">Short reflections I shared online between 2018 and 2023, kept exactly as I wrote them at the time, imperfections included. Read in order, they show how my thinking moved from ambition towards compassion, and from blind positivity towards something more honest.</p>
</div></section>
<section class="container" style="padding-bottom:8px">
<div class="qs-filters" role="group" aria-label="Filter thoughts">
<div class="qs-chips" data-filter="year" role="group" aria-label="Year"><button type="button" data-value="" aria-pressed="true">All years</button>${[...new Set(quotes.map(q => q.date.slice(0, 4)))].map(y => `<button type="button" data-value="${y}" aria-pressed="false">${y}</button>`).join('')}</div>
<label class="qs-theme"><span class="sr-only">Theme</span><select data-filter="theme"><option value="">All themes</option>${[...new Set(quotes.map(q => q.theme))].sort().map(t => `<option>${esc(t)}</option>`).join('')}</select></label>
<p class="qs-count" aria-live="polite">${quotes.length} thoughts</p>
</div>
<div class="qs-stage-wrap">
<div class="qs-stage" data-qstack data-motion="${MOTION}" tabindex="0" role="group" aria-roledescription="carousel" aria-label="Thoughts, one at a time. Use the left and right arrow keys.">
<span class="qs-year" aria-hidden="true">${quotes[0].date.slice(0, 4)}</span>
<p class="qs-meta"><span class="qs-date">${esc(fmtDate(quotes[0].date))}</span><span class="qs-theme-name">${esc(quotes[0].theme)}</span></p>
<div class="qs-quote" data-len="s" aria-live="polite">${quotes[0].lines.map(l => `<p>${esc(l)}</p>`).join('')}</div>
<div class="qs-foot"><span class="qs-platform">${esc(quotes[0].platform || '')}</span><a class="link-arrow qs-link" href="/quotes/${esc(quotes[0].slug)}">Open this thought</a><button type="button" class="btn btn-ghost" data-qs-share>Share</button><span class="qs-status" role="status" aria-live="polite"></span>
<span class="qs-nav"><button type="button" class="btn btn-ghost" data-prev aria-label="Previous thought">←</button><span class="qs-pos" aria-hidden="true">1 / ${quotes.length}</span><button type="button" class="btn btn-ghost" data-next aria-label="Next thought">→</button></span></div>
</div>
<div class="qs-rail"><div class="qs-rail-line" aria-hidden="true"><span></span></div><ol aria-label="Jump to a thought"></ol></div>
</div>
<script type="application/json" id="quotes-data">${JSON.stringify(quotes.map(q => ({ slug: q.slug, date: q.date, dateText: fmtDate(q.date), theme: q.theme, lines: q.lines, emphasis: q.emphasis || '', platform: q.platform || '', reflection: q.reflection || '' }))).replace(/</g, '\\u003c')}</script>
</section>
<section class="section" style="padding-top:24px"><div class="narrow"><h2 class="sr-only">All thoughts</h2><ol class="qline">
${quotes.map(q => `<li class="rv" id="${esc(q.slug)}" data-year="${q.date.slice(0, 4)}" data-theme="${esc(q.theme)}"><p class="q-meta"><time datetime="${q.date}">${esc(fmtDate(q.date))}</time> · ${esc(q.theme)}</p>${quoteBlock(q)}<p class="q-links"><a class="link-arrow" href="/quotes/${esc(q.slug)}">${q.reflection ? 'Read my reflection' : 'Share this thought'}</a>${quoteSource(q) ? ` <span class="faint">· ${quoteSource(q)}</span>` : ''}</p></li>`).join('\n')}
</ol>
<p class="faint" style="font-size:14px;margin-top:40px">These are my own words from the dates shown, created on YourQuote and shared on <a href="${esc(IG)}" rel="noopener">Instagram</a>.${P.links.yourquote ? ` More on <a href="${esc(P.links.yourquote)}" rel="noopener">YourQuote</a>.` : ''}</p>
</div></section>
${newsletterBand('quotes')}`
});
const quotePages = quotes.map((q, i) => {
  const route = `/quotes/${q.slug}`, url = URL0 + route, prev = quotes[i - 1], next = quotes[i + 1];
  const short = quoteText(q).slice(0, 150) + (quoteText(q).length > 150 ? '…' : '');
  return [route, page({
    route, current: '/about', title: `“${q.emphasis || q.lines[0].slice(0, 60) + (q.lines[0].length > 60 ? '…' : '')}” — Aakash Priyadarshi, ${fmtDate(q.date)}`, desc: short, og: quoteOg(q),
    jsonld: [websiteLD, personLD, webPage(route, `A thought from ${fmtDate(q.date)}`, { mainEntity: { '@id': url + '#quote' } }), { '@type': 'Quotation', '@id': url + '#quote', text: quoteText(q), creator: { '@id': PERSON_ID }, dateCreated: q.date, inLanguage: 'en', isPartOf: { '@id': URL0 + '/quotes#page' }, ...(q.source ? { url: q.source } : {}) }],
    body: `<section class="narrow section stack" data-view-event="quote_view" data-slug="${esc(q.slug)}" style="min-height:60vh;justify-content:center">
<p class="breadcrumb in"><a href="/quotes">Thoughts across the years</a> / ${esc(fmtDate(q.date))}</p>
<h1 class="sr-only">A thought by Aakash Priyadarshi, ${esc(fmtDate(q.date))}</h1>
<p class="eyebrow in" style="margin-top:20px">${esc(q.theme)}</p>
<div class="in d2">${quoteBlock(q, true)}</div>
<p class="muted in d3" style="margin:0">— Aakash Priyadarshi, <time datetime="${q.date}">${esc(fmtDate(q.date))}</time>${quoteSource(q) ? ` · ${quoteSource(q)}` : ''}</p>
${quoteReflection(q)}
${['Compassion', 'Self-awareness', 'Happiness and sadness'].includes(q.theme) ? `<p>These questions also run through my novella, <a href="/book"><em>${esc(B.title)}</em></a>. ${chapterLive ? '<a href="/read" data-track="excerpt_cta">Read Chapter One free</a>.' : ''}</p>` : ''}
${quoteRelated(q).length ? `<section class="related" style="margin-top:32px"><h2 class="h3" style="margin:0 0 16px">Related essays</h2><div class="grid">${quoteRelated(q).map(postCard).join('')}</div></section>` : ''}
${shareRow(url, `“${quoteText(q).slice(0, 120)}” — Aakash Priyadarshi`, q.slug)}
<nav class="row q-nav" aria-label="More thoughts">${prev ? `<a class="btn btn-ghost" href="/quotes/${esc(prev.slug)}">← ${esc(fmtDate(prev.date))}</a>` : ''}<a class="btn btn-ghost" href="/quotes">All thoughts</a>${next ? `<a class="btn btn-ghost" href="/quotes/${esc(next.slug)}">${esc(fmtDate(next.date))} →</a>` : ''}</nav>
</section>`
  })];
});

const hasExcerpt = chapterLive;
const readPage = page({
  route: '/read', og: hasExcerpt ? 'og-chapter.jpg' : 'og-book.jpg', title: hasExcerpt ? `Read Chapter One Free — ${B.title}` : `First chapter on launch day — ${B.title}`,
  desc: hasExcerpt ? `Read “The Answer’s Yes”, the opening chapter of ${B.title} by Aakash Priyadarshi, free. Continue in paperback or hardcover.` : `The first chapter of ${B.title} will be free to read here on launch day.`, bare: true, noindex: !hasExcerpt,
  jsonld: hasExcerpt ? [websiteLD, personLD, bookLD,
    webPage('/read', B.excerpt.title, { mainEntity: { '@id': URL0 + '/read#chapter' } }),
    { '@type': 'Chapter', '@id': URL0 + '/read#chapter', name: B.excerpt.title, url: URL0 + '/read',
      position: 1, isPartOf: { '@id': BOOK_ID }, author: { '@id': PERSON_ID }, inLanguage: 'en', isAccessibleForFree: true }
  ] : [],
  body: `<div class="reader" data-theme="light">
<div class="reader-bar"><div class="inner"><a href="/book">← The book</a>
<div class="row" style="gap:6px" role="group" aria-label="Reading settings">
<button type="button" data-size="-2" aria-label="Smaller text">A−</button><button type="button" data-size="2" aria-label="Larger text">A+</button>
<button type="button" data-theme-btn="light" aria-pressed="true">Light</button><button type="button" data-theme-btn="sepia" aria-pressed="false">Sepia</button><button type="button" data-theme-btn="dark" aria-pressed="false">Dark</button>
</div></div><div class="reader-progress" aria-hidden="true"></div></div>
<article class="reader-text">
<h1>${esc(B.title)}</h1><p class="sub">${hasExcerpt ? esc(B.excerpt.title) : 'Chapter One'} · Aakash Priyadarshi</p>
${hasExcerpt ? `<p class="sub read-time">${Math.max(1, Math.round(excerptText.split(/\s+/).filter(Boolean).length / 230))} min read · free sample</p>` : ''}
${hasExcerpt ? (B.excerpt.note ? `<p class="sub" style="font-style:italic">${esc(B.excerpt.note)}</p>` : '') + `<div class="story">${md(excerptText)}</div>`
    : `<div class="reader-end reader-soon" style="border:0;margin:0"><p style="font-size:22px;font-family:var(--font-display);margin:0 0 8px">${esc(PRELAUNCH_LINE)}</p><p style="margin:0 0 22px">Chapter One will appear here, free, from the day the book launches. Leave your email and you’ll get one note when it’s available.</p>${notifyChapter('chapter-read')}</div>`}
${hasExcerpt ? `<div class="reader-end"><p class="end-mark" aria-hidden="true">❦</p><p style="font-size:24px;font-family:var(--font-display);margin:0 0 6px">Continue Aayan’s story</p><p>${esc(B.title)} · ${esc(REL)}</p>${retailerButtons(true)}
<div class="end-btns"><a class="end-btn ghost" href="/book">About the book</a>
<a class="end-btn ghost" href="/films">Watch and share the short films</a>
<a class="end-btn ghost" lang="hi" href="/films#hindi">हिन्दी फ़िल्में देखें</a>
<button type="button" class="end-btn ghost" data-share data-title="${esc(B.title)}" data-url="${URL0}/read?utm_source=reader&amp;utm_medium=share&amp;utm_campaign=book_launch&amp;utm_content=chapter">Send the first chapter to a friend</button><span class="share-note" role="status"></span></div></div>` : ''}
</article></div>`
});

const eventsPage = page({
  route: '/events', current: '/events', title: 'Events — Aakash Priyadarshi',
  desc: 'Book fairs, readings, signings and appearances by author Aakash Priyadarshi for his debut novella, A Happy Man Who Didn\'t Cry.',
  body: `
<section class="container" style="padding-top:88px;padding-bottom:40px"><div class="stack" style="max-width:760px">
<p class="eyebrow in">Events</p><h1 class="h1">${words('Where to find the book.', { load: true })}</h1>
<p class="lead in d4">Book fairs, readings and appearances. Anything listed as planned is not yet confirmed, and author attendance is only listed once it is.</p>
</div></section>
<section class="section" style="padding-top:32px"><div class="narrow stack">
${eventsUp.map(e => `<div class="panel stack rv"><p class="eyebrow">${esc(e.dateDisplay)} · ${esc(e.location)}</p><h2 class="h3" style="font-size:28px">${esc(e.name)}</h2><p class="muted" style="margin:0">${esc(e.description)}</p><p class="faint" style="margin:0;font-size:14px">${e.authorAttending ? 'Aakash will be attending.' : 'Author attendance has not been confirmed.'}</p>${e.url ? `<a class="link-arrow" href="${esc(e.url)}">Event website</a>` : ''}</div>`).join('')}
${site.podcasts.length ? `<h2 class="h2" style="margin-top:48px">Podcasts & interviews</h2>${site.podcasts.map(p => `<a class="card" href="${esc(p.url)}"><strong>${esc(p.title)}</strong><span class="muted">${esc(p.show)} · ${esc(p.date)}</span></a>`).join('')}` : ''}
<div class="panel stack rv"><p class="eyebrow">Organising something?</p><h2 class="h3" style="font-size:24px">Invite me to a reading or book club</h2><div class="row"><a class="btn btn-primary" href="/contact?topic=events">Get in touch</a></div></div>
<div class="panel stack rv"><h2 class="h3" style="font-size:24px">Get event announcements</h2>${signup({ id: 'events', choose: [], hidden: ['events'], button: 'Notify me' })}</div>
</div></section>`
});

const pressPage = page({
  route: '/press', title: 'Press & media — Aakash Priyadarshi',
  desc: 'Press kit for Aakash Priyadarshi and A Happy Man Who Didn\'t Cry: author bios, photos, the book cover and contact details for media, events and book clubs.',
  body: `
<section class="container" style="padding-top:88px;padding-bottom:40px"><div class="stack" style="max-width:760px">
<p class="eyebrow in">Press & media</p><h1 class="h1">${words('Media kit.', { load: true })}</h1>
<p class="lead in d3">For interviews, events, reviews and book clubs, <a href="/contact?topic=press">send me a message</a> or write to <a href="mailto:${P.email}?subject=Press%20enquiry">${P.email}</a>.</p>
</div></section>
<section class="section" style="padding-top:32px"><div class="narrow stack">
<div class="panel stack rv"><p class="eyebrow">Short bio</p><p style="margin:0">${esc(P.name)} is a software engineer, AI researcher and entrepreneur born in Patna, Bihar. His debut novella, <em>${esc(B.title)}</em>, ${esc(B.subtitleLine.toLowerCase().replace(/^a novella /, 'is a story '))}</p></div>
<div class="panel stack rv"><p class="eyebrow">Longer bio</p><p style="margin:0">${esc(P.name)} was born in Patna, Bihar, and works internationally across India and the United Kingdom as a software engineer, AI researcher and entrepreneur. He began writing his first book in 2016 while studying engineering at Galgotias College, and completed his MSc in Computer Science at the University of Liverpool in 2024. Influenced by Indian culture, Buddhist philosophy and an interest in human psychology, his writing explores the gap between what people show the world and what they carry privately. His debut novella, <em>${esc(B.title)}</em>, explores masculinity, friendship, family, love, grief and healing, and is published by ${esc(B.publisher)}.</p></div>
<div class="panel stack rv"><p class="eyebrow">Book facts</p><dl class="facts" style="border:0;padding:0"><div><dt>Title</dt><dd>${esc(B.title)}</dd></div><div><dt>Publisher</dt><dd>${esc(B.publisher)}</dd></div><div><dt>Release</dt><dd>${esc(REL)}</dd></div><div><dt>Length</dt><dd>${esc(B.pages)} pages</dd></div>${editionFacts}</dl>
<p>Aayan is the one who makes everyone laugh. What happens when someone finally asks about the pain he carries?</p>
<a class="link-arrow" href="/book#editions">Find the book and choose an edition</a>${B.launchConfirmed ? `<a class="link-arrow" href="${worldwide}">Worldwide availability and edition identifiers</a>` : ''}<a class="link-arrow" href="/films">Book trailer and short films</a></div>
<div class="panel stack rv"><p class="eyebrow">Images</p><p class="muted" style="margin:0">Free to use for coverage of the book, with credit.</p><div class="row">
<a class="btn btn-ghost" href="/assets/press/book-cover-front.png" download data-track="download" data-label="front-cover">Front cover (PNG)</a><a class="btn btn-ghost" href="/assets/press/book-cover-full.png" download data-track="download" data-label="full-cover-wrap">Full cover wrap (PNG)</a><a class="btn btn-ghost" href="/assets/press/book-back-full.jpg" download data-track="download" data-label="back-cover">Back cover (JPG)</a>
<a class="btn btn-ghost" href="/assets/press/author-portrait.jpg" download data-track="download" data-label="author-portrait">Author portrait (JPG)</a><a class="btn btn-ghost" href="/assets/press/author-photo.jpg" download data-track="download" data-label="author-photo">Author photo, outdoors (JPG)</a>
${B.mediaKit ? `<a class="btn btn-primary" href="${esc(B.mediaKit)}" data-track="download" data-label="media-kit">Full media kit</a>` : ''}${B.pressRelease ? `<a class="btn btn-ghost" href="${esc(B.pressRelease)}" data-track="download" data-label="press-release">Press release</a>` : ''}
</div></div>
${site.press.length ? `<div class="panel stack rv"><p class="eyebrow">Coverage</p>${site.press.map(p => `<a href="${esc(p.url)}">${esc(p.outlet)}: ${esc(p.title)}</a>`).join('<br>')}</div>` : ''}
</div></section>`
});

const PRIVACY_UPDATED = '2027-01-02';
const h2p = t => `<h2 class="h3" style="color:var(--fg);margin:40px 0 12px">${t}</h2>`;
const privacyPage = page({
  route: '/privacy', title: 'Privacy policy — Aakash Priyadarshi', desc: 'What this website collects through its forms and analytics, which services process it, how long it is kept, and how to unsubscribe or ask for deletion.',
  jsonld: [websiteLD, personLD, webPage('/privacy', 'Privacy policy')],
  body: `<article class="narrow section prose">
<p class="eyebrow">Privacy policy</p>
<h1 class="h2" style="color:var(--fg);margin:12px 0 24px">Your privacy</h1>
<p><em>Last updated ${fmtDate(PRIVACY_UPDATED)}.</em> This website is run by ${esc(P.name)}. You can contact me about anything in this policy at <a href="mailto:${P.email}">${P.email}</a>. This page describes what the site actually does; if that changes, this page changes with it.</p>

${h2p('The short version')}
<ul>
<li>There are no advertising cookies and no cross-site tracking.</li>
<li>The site only receives your name, email address or message if you type them into a form.</li>
<li>I use a small number of services to run the site: <strong>Kit</strong> for the mailing list, <strong>Resend</strong> to deliver form messages to me, <strong>Cloudflare</strong> for security, spam protection and anonymous visit statistics, and <strong>Railway</strong> for hosting.</li>
<li>You can unsubscribe from emails at any time, and you can ask me to delete what I hold about you.</li>
</ul>

${h2p('1. The contact form and reader letters')}
<p>When you write a private letter after finishing the book, I can reply by email. Sending a letter does not subscribe you to updates. The site keeps a draft only while you’re on the page. A share card is made in your browser using only the words you put in its separate public field. Check the preview for identifying details before sharing. A saved image stays on your device and any app you choose to share it with will receive it.</p>
<p><strong>What is collected:</strong> the topic you choose, your name, your email address and your message. The form also sends the page you wrote from and the first page you arrived on (its address and any campaign tags such as <code>utm_source</code>), so I know the context of your message.</p>
<p><strong>Why:</strong> to read your message and reply to you. The legal basis is my legitimate interest in answering messages people choose to send me.</p>
<p><strong>How it is processed:</strong> the website server checks the form (including the spam check described below) and passes the message to <strong>Resend</strong>, an email delivery service, which emails it to my author address. That address forwards to my personal mailbox using Cloudflare Email Routing, and the mailbox is provided by Google (Gmail). The website itself does not store your message in a database. Its server logs only record that a message was sent and the topic, never your name, email or message.</p>
<p><strong>How long it is kept:</strong> I keep correspondence in my mailbox for as long as it is useful for replying to you and keeping a record of our conversation, and I delete it if you ask. Resend keeps a copy of delivered emails for a limited period under its own policy.</p>

${h2p('2. The mailing list')}
<p><strong>What is collected:</strong> your email address, your first name if you give it, the topics you choose (for example book launches, author updates, events, signed copies or technical articles), the page you signed up on and any campaign tags in the link you followed.</p>
<p><strong>Why:</strong> to send you the emails you asked for, about the topics you chose. The legal basis is your consent.</p>
<p><strong>How it is processed:</strong> your sign-up is sent from the website server to <strong>Kit</strong> (ConvertKit LLC), which stores the list and sends the emails. Your topics are saved in Kit as tags and in a field that records your choices, so they can be restored automatically if saving a tag fails. The list uses <strong>double opt-in</strong>: Kit emails you a confirmation link first, and you are only subscribed once you click it. If you sign up with an address that is already on the list, nothing is changed straight away: any new topics are sent to that address as a confirmation link (delivered by Resend), and they are only added if you open the link within three days and press Confirm. Opening the link alone changes nothing. You are not sent the welcome email again.</p>
<p>If you ask about <strong>signed copies</strong> or <strong>events</strong>, Resend also sends me a short private notification with your name, email address and chosen topics, so I can reply personally.</p>
<p><strong>How long it is kept:</strong> until you unsubscribe or ask me to delete it. If you never confirm your subscription, you will not receive any newsletters. After you unsubscribe, Kit keeps a record that the address unsubscribed, so that you are not emailed again by mistake. If you ask me to delete your data completely, I will remove you from Kit.</p>

${h2p('3. Spam protection: Cloudflare Turnstile')}
<p>The forms use <strong>Cloudflare Turnstile</strong> to check that a real person is submitting them. Turnstile runs in your browser and may process technical signals such as your IP address and browser characteristics. When you submit a form, the website server sends the one-time Turnstile token, and your IP address, to Cloudflare to confirm the check. Turnstile is used only for this purpose. See <a href="https://www.cloudflare.com/turnstile-privacy-policy/">Cloudflare's Turnstile privacy addendum</a>.</p>
<p>The forms also include a hidden field that people cannot see, which catches simple bots without involving any third party.</p>

${h2p('4. Visit statistics')}
<p><strong>Cloudflare Web Analytics</strong> counts page views without cookies and without tracking you across other websites.</p>
<p>Cloudflare supplies an approximate country code so the book pages can suggest a storefront. The shopping selector stores your chosen region in this browser. You can change it to show all regions at any time. Storefront clicks and region selections may be recorded using the marketplace code.</p>
<p>The site also records a small number of anonymous interaction events on its own server, for example that a page was viewed, the book cover was turned, a sign-up started, succeeded or failed, an excerpt was read to a certain point, or a retailer or review link was clicked, a reader letter was sent or a card was saved or shared. Each event contains the event name, the page, a few non-personal details (such as which form was used), any campaign tags from the link you followed, and the domain of the website that referred you. Events never contain your name, email address, message or IP address. A retailer click only means a link was clicked; it does not show that a book was bought. These records are kept in Railway's server logs, which are deleted automatically after the retention period of the hosting plan.</p>
${GA4_ID ? `<div id="analytics-settings"><h3>Google Analytics</h3><p>If you allow it, Google Analytics uses cookies on public pages to measure views, reading progress, film plays, completions, downloads, clicks through to the chapter and editions, newsletter requests, retailer and review clicks, letter submissions and sharing actions. It receives limited page and campaign information. The site does not send names, email addresses or form contents. Your choice is saved in this browser and can be changed here.</p>${gaChoice(true)}</div>` : ''}

${h2p('5. Hosting, security and server logs')}
<p>The site is hosted by <strong>Railway</strong> on servers in the United States, and all traffic passes through <strong>Cloudflare</strong>, which provides the domain name service, caching and protection against attacks. Like any web service, they process technical information such as your IP address and browser details in order to deliver pages and keep the site secure. Cloudflare may set strictly necessary security cookies (such as <code>__cf_bm</code>) to tell people apart from automated traffic.</p>
<p>The website server uses your IP address briefly to limit repeated form submissions. This is held in memory for up to an hour and is not written to logs.</p>

${h2p('6. What is stored in your browser')}
<p>${GA4_ID ? 'Google Analytics cookies are set only after you allow Analytics in the controls above. Your choice is saved in this browser as <code>ap-ga-consent</code> and you can change it here.' : 'No tracking cookies are set by this site.'} The site also uses your browser's storage for the first page you landed on during a visit and its campaign tags (session storage, cleared when you close the tab), a note to play the transition animation when switching between the Author and Developer sides (session storage), and your text size and colour choice in the reading view (local storage). These stay on your device unless you submit a form or an event is recorded as described above.</p>

${h2p('7. International processing')}
<p>I live in India and work between India and the United Kingdom. Kit, Resend, Railway and Google are based in the United States, and Cloudflare operates a global network. Your information may therefore be processed outside your country, including in the United States. These providers state that they protect personal data with contractual and technical safeguards; their policies are linked below.</p>

${h2p('8. Your choices and rights')}
<ul>
<li><strong>Unsubscribe:</strong> use the unsubscribe link at the bottom of any email. It takes effect immediately.</li>
<li><strong>Change your topics:</strong> use the "update your profile" link in any email, or sign up again with different choices.</li>
<li><strong>Withdraw consent or ask for deletion:</strong> email <a href="mailto:${P.email}?subject=Delete%20my%20data">${P.email}</a> from the address concerned. I will delete your mailing-list record and our correspondence, and confirm when it is done.</li>
<li><strong>Access or correction:</strong> you can ask what I hold about you and have it corrected.</li>
</ul>
<p>Depending on where you live, laws such as India's Digital Personal Data Protection Act 2023 or the UK and EU GDPR may give you these rights and others, including the right to complain to a data protection authority. I will respond to requests within one month.</p>
<p>The mailing list is not intended for children. If you are under 18, please ask a parent or guardian before subscribing.</p>

${h2p('9. Service providers')}
<ul>
<li>Kit (mailing list): <a href="https://kit.com/privacy">privacy policy</a></li>
<li>Resend (email delivery): <a href="https://resend.com/legal/privacy-policy">privacy policy</a></li>
<li>Cloudflare (security, Turnstile, Web Analytics, DNS, email forwarding): <a href="https://www.cloudflare.com/privacypolicy/">privacy policy</a></li>
<li>Railway (hosting): <a href="https://railway.com/legal/privacy">privacy policy</a></li>
<li>Google (the mailbox that receives forwarded messages${GA4_ID ? ' and optional Google Analytics' : ''}): <a href="https://policies.google.com/privacy">privacy policy</a></li>
</ul>
<p>I do not sell or share your information with anyone else, and I do not use it for advertising.</p>

${h2p('10. Partner payout details')}
<p>Opening a partner link sets an <code>ap_ref</code> cookie for ${SHOP.partners.cookieDays} days. I use it to count chapter opens, video plays and retailer clicks for that partner and to credit eligible direct orders. A daily hash derived from the IP address and browser helps avoid counting repeated visits. Retail commissions require a separate verified report. I store a hash of the report reference and the amounts for reconciliation. Partners see aggregate activity and their own commissions without buyer details.</p>
<p>If you join the partner programme, you can save your Indian bank account holder name, account number and IFSC, or a UPI ID or UPI Number. The site encrypts these details in the database. You see a masked summary in your dashboard. I can look up the full details to pay your commission through my bank or UPI app. To replace them, save new details in your dashboard. To request removal, contact me from the email address on your partner account.</p>
</article>`
});

const subscribedPage = page({
  route: '/subscribed', title: 'You’re subscribed — Aakash Priyadarshi', desc: 'Thank you for confirming your subscription.', noindex: true,
  body: `<section class="narrow section stack" data-view-event="confirm_page_view" style="text-align:center;align-items:center">
<button type="button" class="yay" data-yay aria-label="Celebrate again"><span class="yay-ring" aria-hidden="true"></span><span class="yay-ring r2" aria-hidden="true"></span><svg class="yay-badge" viewBox="0 0 96 96" aria-hidden="true"><circle class="yay-disc" cx="48" cy="48" r="44"/><path class="yay-check" d="M29 49.5l12.5 12.5L68 35.5" fill="none" stroke-width="7" stroke-linecap="round" stroke-linejoin="round"/></svg></button>
<p class="eyebrow in">Confirmed</p><h1 class="h1">${words('Thank you for being here.', { load: true, hi: [4], italic: true })}</h1>
<p class="lead in d4" data-prefs-msg>Your subscription is confirmed. A short welcome note is on its way to your inbox.</p>
<div class="row in d5" style="justify-content:center"><a class="btn btn-primary" href="/book">About the book</a><a class="btn btn-ghost" href="/about">About me</a></div>
</section>`
});

// Read-only landing page for preference links. Opening it changes nothing; topics are added only on "Confirm" (POST).
const preferencesPage = page({
  route: '/preferences', title: 'Confirm your email preferences — Aakash Priyadarshi', desc: 'Confirm the topics you asked to receive.', noindex: true,
  body: `<section class="narrow section stack" data-prefs style="text-align:center;align-items:center">
<p class="eyebrow in">Preferences</p><h1 class="h1">${words('Confirm your topics.', { load: true, hi: [2], italic: true })}</h1>
<p class="lead in d4" data-prefs-status aria-live="polite">Checking your link…</p>
<ul class="prefs-topics in d4" data-prefs-topics hidden></ul>
<div class="row in d5" style="justify-content:center"><button type="button" class="btn btn-primary" data-prefs-confirm hidden>Confirm</button><a class="btn btn-ghost" href="/" data-prefs-home hidden>Back to the site</a></div>
<noscript><p class="muted">Please enable JavaScript to confirm your preferences, or simply ignore the email and nothing will change.</p></noscript>
</section>`
});

/* ---------------- developer pages ---------------- */
const projects = pj.projects;
const featured = projects.filter(p => p.featured);
const caseStudies = featured.filter(p => p.detail);
const catLabel = Object.fromEntries(pj.categories.map(c => [c.id, c.label]));
const scatter = i => `--x:${[-160, 120, 200, -220, 90, -120, 180, -60][i % 8]}px;--y:${[140, 220, 120, 180, 260, 150, 200, 240][i % 8]}px;--r:${[-12, 9, -6, 14, -9, 7, -14, 11][i % 8]}deg`;
const projCard = (p, i) => `<div class="proj fly" style="${scatter(i)};display:flex" data-tags="${p.tags.join(' ')}">
<${p.detail ? `a href="/developer/projects/${p.slug}"` : p.repo ? `a href="${esc(p.repo)}" rel="noopener"` : 'div'} class="card" style="flex:1">
<div class="meta"><span class="chip">${esc(p.kind)}</span><span class="faint" style="font-family:var(--font-mono);font-size:12px">${p.tags.map(t => catLabel[t]).join(' · ')}</span></div>
<h3 class="h3">${esc(p.name)}</h3><p class="muted" style="flex:1">${esc(p.summary)}</p>
<p class="faint" style="font-family:var(--font-mono);font-size:12px">${esc(p.stack.join(' · '))}</p>
<span class="accent" style="font-family:var(--font-mono);font-size:13px">${p.detail ? 'case study →' : p.repo ? 'github ↗' : 'private · no public repository'}</span>
</${p.detail || p.repo ? 'a' : 'div'}></div>`;
const focus = [
  ['01 / evaluation', 'Verifiers and evaluation', 'Deterministic reward systems, strict verifiers and policy gates, so AI output is checked rather than trusted. Long-horizon evaluation of coding agents.'],
  ['02 / post-training', 'Training data and environments', 'Reinforcement learning environments and simulations, RLHF, RLVR and supervised fine-tuning data, human preference datasets and model review.'],
  ['03 / agents', 'Agents that ask before they act', 'Agentic workflows, MCP tool development and supervised browser automation with reviewable plans, evidence and explicit approval.'],
  ['04 / product', 'Production systems', 'Full-stack products, retrieval-augmented generation, vector search, and the infrastructure and architecture to run them reliably.']
];
const skills = [
  ['Languages', ['Python', 'TypeScript', 'JavaScript']],
  ['Frontend', ['React', 'Next.js']],
  ['Backend & data', ['Node.js', 'NestJS', 'FastAPI', 'Flask', 'Django', 'PostgreSQL', 'Redis']],
  ['AI & ML', ['PyTorch', 'TensorFlow', 'JAX', 'Computer vision', 'RAG']],
  ['Agents & retrieval', ['LangChain', 'LangGraph', 'LangSmith', 'Qdrant', 'MCP']],
  ['Infrastructure', ['Docker', 'Google Cloud', 'Railway', 'CI/CD']]
];

const ym = v => { if (!v) return 'Present'; const [y, m] = v.split('-'); return m ? new Date(Date.UTC(+y, +m - 1)).toLocaleDateString('en-GB', { month: 'short', year: 'numeric', timeZone: 'UTC' }) : y; };
const XP = CAREER.experience.filter(x => x.verified), EDU = CAREER.education.filter(x => x.verified);
const cvBlock = () => P.cvFile
  ? `<a class="btn btn-primary" href="${esc(P.cvFile)}" download data-track="cv_download" data-label="cv">Download CV (PDF)</a>${P.cvUpdated ? `<span class="faint" style="font-size:13px">Updated ${esc(P.cvUpdated)}</span>` : ''}`
  : `<a class="btn btn-ghost" href="mailto:${P.email}?subject=CV%20request" data-track="cv_request">Request my CV</a><span class="faint" style="font-size:13px">A downloadable CV is being updated.</span>`;
const FOUNDER = (CAREER.founder || []).filter(f => f.verified).map(f => ({ ...f, project: pj.projects.find(x => x.slug === f.slug) })).filter(f => f.project);
const CERTS = (CAREER.certifications || []).filter(c => c.verified);
const experienceSection = () => `<section id="experience" class="container section" style="padding-top:24px">
<div class="head-row rv"><h2 class="h2">Experience</h2><div class="row" style="gap:12px;align-items:center">${cvBlock()}</div></div>
${FOUNDER.length ? `<h3 class="sub-h rv">Founder</h3><div class="xp">${FOUNDER.map(f => `<a class="card rv" href="/developer/projects/${esc(f.slug)}"><span class="chip">${esc(f.role)}</span><h3 class="h3">${esc(f.name)}</h3><p class="muted">${esc(f.project.summary)}</p><span class="link-arrow">Case study</span></a>`).join('')}</div>` : ''}
<h3 class="sub-h rv">Employment</h3>
${XP.length ? `<ol class="xp-line">${XP.map(x => `<li class="rv"><p class="when">${esc(ym(x.start))} – ${esc(ym(x.end))}${x.location ? ` · ${esc(x.location)}` : ''}</p><h3 class="h3">${esc(x.role)} · ${esc(x.org)}</h3>${x.summary ? `<p class="muted">${esc(x.summary)}</p>` : ''}</li>`).join('')}</ol>`
    : `<div class="xp"><div class="card rv"><span class="chip">AI training &amp; evaluation</span><h3 class="h3">Mercor</h3><p class="muted">Model training and evaluation projects: simulated software environments, evaluation datasets, reviewing model behaviour and validating outcomes.</p></div></div>`}
<h3 class="sub-h rv">Education</h3>
<div class="xp">${EDU.map(e => `<div class="card rv"><span class="chip">${esc(e.years)}</span><h3 class="h3">${esc(e.award)}${e.distinctionVerified && e.distinction ? ` <span class="accent">· ${esc(e.distinction)}</span>` : ''}</h3><p class="muted">${esc(e.org)}${e.note ? `. ${esc(e.note)}.` : ''}</p></div>`).join('')}</div>
${CERTS.length ? `<h3 class="sub-h rv">Certifications</h3><ul class="cert-list rv">${CERTS.map(c => `<li>${esc(c.title)}${c.by ? ` <span class="faint">· ${esc(c.by)}</span>` : ''}</li>`).join('')}</ul>` : ''}
${hasResearch || hasMedia ? `<p class="rv" style="margin-top:28px">${hasResearch ? `<a class="link-arrow" href="/developer/research">Research, patents &amp; awards</a>` : ''}${hasResearch && hasMedia ? ' &nbsp; ' : ''}${hasMedia ? `<a class="link-arrow" href="/developer/media">In the media</a>` : ''}</p>` : ''}
</section>`;
const researchPage = hasResearch ? page({
  mode: 'developer', route: '/developer/research', current: '/developer/research', title: 'Research, patents & awards — Aakash Priyadarshi',
  desc: 'Explore Aakash Priyadarshi’s machine learning papers, patents, inventions and awards, with links to his research on Google Scholar.',
  jsonld: [websiteLD, personLD, webPage('/developer/research', 'Research, patents & awards'), ...PUBS.map((x, i) => ({ '@type': 'ScholarlyArticle', '@id': `${URL0}/developer/research#pub-${i}`, headline: x.title, author: { '@id': PERSON_ID }, ...(x.year ? { datePublished: x.year } : {}), ...(x.url ? { url: x.url } : {}), ...(x.doi ? { identifier: { '@type': 'PropertyValue', propertyID: 'DOI', value: x.doi } } : {}) }))],
  body: `<div class="dev-grid-bg"><section class="container" style="padding-top:96px;padding-bottom:96px"><div class="stack" style="max-width:820px">
<p class="eyebrow in">// research</p><h1 class="h1">${words('Research, patents and awards.', { load: true, hi: [0] })}</h1>
<p class="lead in d3">Research, inventions and the awards that started it all, from school science exhibitions and taekwondo to machine learning papers.</p></div>
${PUBS.length ? `<h2 class="h2 rv" style="margin:56px 0 12px">Publications</h2><p class="muted rv" style="margin:0 0 20px">Venues, co-authors and DOIs are listed on <a href="${esc(P.links.scholar)}" rel="me">Google Scholar</a>.</p><div class="stack">${PUBS.map(x => `<div class="card rv"><h3 class="h3">${x.url ? `<a href="${esc(x.url)}">${esc(x.title)}</a>` : esc(x.title)}</h3><p class="muted">${[x.authors, x.venue, x.year].filter(Boolean).map(esc).join(' · ')}</p>${x.doi ? `<p class="faint" style="font-family:var(--font-mono);font-size:13px">DOI: <a href="https://doi.org/${esc(x.doi)}">${esc(x.doi)}</a></p>` : ''}</div>`).join('')}</div>` : ''}
${PATENTS.length ? `<h2 class="h2 rv" style="margin:56px 0 12px">Patents &amp; inventions</h2><p class="muted rv" style="margin:0 0 20px">Inventions I have filed as an inventor. Application numbers and status will be added here once confirmed from the official records.</p><div class="stack">${PATENTS.map(x => `<div class="card rv"><h3 class="h3">${esc(x.title)}</h3><p class="muted">${[x.area, x.office, x.number, x.status].filter(Boolean).map(esc).join(' · ')}</p></div>`).join('')}</div>` : ''}
${AWARDS.length ? `<h2 class="h2 rv" style="margin:56px 0 20px">Awards</h2><ol class="xp-line">${AWARDS.map(x => `<li class="rv"><p class="when">${esc(x.year)}</p><h3 class="h3">${esc(x.title)}</h3><p class="muted">${esc(x.by)}</p></li>`).join('')}</ol>` : ''}
</section></div>`
}) : null;
const mediaPage = hasMedia ? page({
  mode: 'developer', route: '/developer/media', current: '/developer/media', title: 'Engineering in the media — Aakash Priyadarshi',
  desc: 'News coverage and interviews about Aakash Priyadarshi\'s engineering projects.',
  jsonld: [websiteLD, personLD, webPage('/developer/media', 'Engineering in the media')],
  body: `<div class="dev-grid-bg"><section class="container" style="padding-top:96px;padding-bottom:96px"><div class="stack" style="max-width:820px">
<p class="eyebrow in">// media</p><h1 class="h1">${words('Engineering in the media.', { load: true, hi: [2] })}</h1>
<p class="lead in d3">Newspaper and video coverage of my earlier <a href="/developer#projects">engineering projects</a>, most of them built with student teams. For book-related press, see the <a href="/press">author press page</a>.</p></div>
<div class="grid" style="margin-top:48px">${MEDIA.map(x => `<${x.url ? `a href="${esc(x.url)}" rel="noopener"` : 'div'} class="card rv"><span class="chip">${esc(x.kind)}</span><h2 class="h3">${esc(x.project)}</h2><p class="muted">${esc(x.summary)}</p><p class="faint" style="font-size:13px">${[x.outlet, x.date && ym(x.date)].filter(Boolean).map(esc).join(' · ')}</p></${x.url ? 'a' : 'div'}>`).join('')}</div>
</section></div>`
}) : null;

const devPage = page({
  mode: 'developer', route: '/developer', current: '', title: 'Aakash Priyadarshi — AI engineer & full-stack developer',
  desc: 'Explore Aakash Priyadarshi’s AI engineering portfolio, with case studies on evaluating AI agents, reinforcement learning environments and full-stack software.',
  jsonld: [websiteLD, personLD, {
    ...profilePage('/developer', 'Aakash Priyadarshi — AI engineer & full-stack developer'),
    hasPart: caseStudies.map(p => ({ '@type': 'WebPage', name: p.name, url: URL0 + '/developer/projects/' + p.slug }))
  }],
  body: `<div class="dev-grid-bg">
<section id="home" class="container" style="padding-top:96px;padding-bottom:88px"><div class="split">
<div class="stack">
<p class="eyebrow in">● Open to collaboration · India &amp; UK</p>
<h1 class="h1">${words('AI has to be correct, not just confident.', { load: true, hi: [4] })}</h1>
<p class="lead in d5" style="max-width:540px">Full-stack engineer and AI researcher. I build production software, and the systems that check AI work: evaluation environments, deterministic verifiers, and agents that ask before they act.</p>
<div class="row in d6"><a class="btn btn-primary" href="${P.links.github}">View GitHub</a><a class="btn btn-ghost" href="#contact">Get in touch</a></div>
</div>
<div class="par" style="position:relative;display:flex;flex-direction:column">
<div style="align-self:flex-end;width:200px;margin-bottom:-56px;position:relative;z-index:2;transform:rotate(3deg)"><div class="msk-in" style="animation-delay:.35s;border-radius:16px;overflow:hidden;border:1px solid var(--line-2);box-shadow:0 30px 60px rgba(0,0,0,.5)">${pic('dev-office', 'Aakash smiling at his desk', { w: 400, h: 400, eager: true })}</div></div>
<div class="terminal in d2"><div class="bar" aria-hidden="true"><span></span><span></span><span></span></div><div class="body">
<p class="p typ" style="animation-delay:.9s"><b>$</b> whoami</p><p class="typ" style="animation-delay:1.5s">Aakash Priyadarshi</p>
<p class="p typ" style="animation-delay:2.1s"><b>$</b> cat focus.yaml</p><p class="typ" style="animation-delay:2.7s">- evaluation &amp; verifiers</p><p class="typ" style="animation-delay:3.2s">- RL environments &amp; agents</p><p class="typ" style="animation-delay:3.7s">- full-stack products</p>
<p class="p typ" style="animation-delay:4.3s"><b>$</b> build &amp;&amp; verify &amp;&amp; ship<span class="caret accent">▋</span></p>
</div></div></div>
</div></section>

<section id="about" class="container section" style="padding-top:40px"><div class="split">
<div class="photo msk zoom" style="max-width:460px;border:1px solid var(--line-2)">${pic('dev-graduation', 'Aakash in graduation robes on the steps of Liverpool Metropolitan Cathedral', { w: 640, h: 800 })}</div>
<div class="stack">
<p class="eyebrow rv">// about</p>
<h2 class="h2">${words('Building AI you can actually check.')}</h2>
<div class="prose rv"><p>I'm a software engineer and AI researcher, ${esc(P.locationLine.charAt(0).toLowerCase() + P.locationLine.slice(1))}. My GitHub goes back to 2017, when I was experimenting with computer vision, autonomous vehicles and mobile apps. Since then my work has moved into full-stack engineering, AI agents, reinforcement learning and my own products.</p>
<p>Most recently I've worked on AI model training and evaluation: building simulated software environments where models use MCP tools, creating evaluation datasets, and reviewing model behaviour and outcomes. I use AI coding tools such as Claude Code, Codex and Cursor every day, while keeping responsibility for architecture, correctness, security, testing and code quality.</p></div>
<div class="row rv" style="gap:12px;display:grid;grid-template-columns:repeat(3,minmax(0,1fr))">
<div class="stat"><b>2017</b><span>on GitHub since</span></div><div class="stat"><b>MSc</b><span>Computer Science, Liverpool</span></div><div class="stat"><b>IN · UK</b><span>working across</span></div>
</div></div></div></section>

<section id="projects" class="container section" style="padding-top:24px">
<div class="head-row rv"><h2 class="h2">Featured work</h2><a class="link-arrow" style="font-family:var(--font-mono);font-size:14px" href="${P.links.github}?tab=repositories">all repositories</a></div>
<div class="grid">${featured.map(projCard).join('')}</div>
<div class="head-row rv" style="margin-top:96px;margin-bottom:24px"><h2 class="h2">${words('Browse everything')}</h2><span class="faint" data-count style="font-family:var(--font-mono);font-size:13px">${projects.length} projects</span></div>
<div class="filters rv" role="group" aria-label="Filter projects"><button type="button" data-filter="all" aria-pressed="true">all</button>${pj.categories.map(c => `<button type="button" data-filter="${c.id}" aria-pressed="false">${c.label.toLowerCase()}</button>`).join('')}</div>
${pj.groups.map(g => { const list = projects.filter(p => p.group === g.id); return list.length ? `<h3 class="faint rv" style="font-family:var(--font-mono);font-size:13px;font-weight:400;margin:36px 0 16px">// ${esc(g.title.toLowerCase())}</h3><div class="grid">${list.map(projCard).join('')}</div>` : ''; }).join('')}
<p class="faint" style="font-size:13px;margin-top:32px">Forks of other people's projects aren't listed as my work. Private projects are described at a high level without code links.</p>
</section>

${experienceSection()}

<section id="focus" class="container section" style="padding-top:24px">
<h2 class="h2 rv" style="margin-bottom:40px">What I work on</h2>
<div class="stack-cards">${focus.map(([n, t, d], i) => `<div class="sc" style="top:${96 + i * 26}px"><div class="grow" style="background:${['#0E141C', '#111A24', '#14202C', '#17242F'][i]}"><div class="stack" style="gap:10px"><p class="eyebrow">${n}</p><h3 class="h2" style="font-size:clamp(26px,3vw,36px)">${t}</h3></div><p class="muted" style="margin:0;font-size:17px">${d}</p></div></div>`).join('')}</div>
</section>

<section id="skills" class="container section" style="padding-top:24px">
<h2 class="h2 rv" style="margin-bottom:36px">Tools I reach for</h2>
<div class="skills">${skills.map(([h, l], j) => `<div class="card rv"><h3>${h}</h3><ul>${l.map((s, i) => `<li class="chip fly" style="${scatter(i + j)}">${esc(s)}</li>`).join('')}</ul></div>`).join('')}</div>
</section>

<section id="articles" class="container section" style="padding-top:24px"><div class="panel stack rv" style="max-width:760px">
<p class="eyebrow">// articles</p><h2 class="h3" style="font-size:28px">Technical writing is on the way</h2>
<p class="muted" style="margin:0">Notes on evaluation, verifiers, agents and building production AI systems. Subscribe and they'll arrive in your inbox.</p>
${signup({ id: 'tech', choose: [], hidden: ['technical_articles'], button: 'Subscribe' })}
</div></section>

<section id="contact" class="container" style="padding-bottom:112px"><div class="cta-band grow" style="align-items:flex-start;text-align:left;border-radius:24px">
<h2 class="h2" style="max-width:760px;line-height:1">Let's build, verify and ship something ambitious.</h2>
<div class="row">
<a class="btn" style="background:#0B0F14;color:#E6EDF3" href="/developer/contact">Send a message →</a><a class="btn" style="border:2px solid #0B0F14;color:#0B0F14" href="mailto:${P.email}">${P.email}</a>
${['linkedin', 'github', 'scholar', 'leetcode', 'kaggle'].map(k => `<a class="btn" style="border:2px solid #0B0F14;color:#0B0F14" href="${esc(P.links[k])}" rel="me">${{ linkedin: 'LinkedIn', github: 'GitHub', scholar: 'Google Scholar', leetcode: 'LeetCode', kaggle: 'Kaggle' }[k]}</a>`).join('')}
${P.cvFile ? `<a class="btn" style="border:2px solid #0B0F14;color:#0B0F14" href="${esc(P.cvFile)}" download data-track="cv_download" data-label="cv">Download CV</a>` : `<a class="btn" style="border:2px solid #0B0F14;color:#0B0F14" href="mailto:${P.email}?subject=CV%20request" data-track="cv_request">Request my CV</a>`}
</div>
<a href="/" data-mode-link="author" style="color:#0B0F14;font-weight:600;text-decoration:underline">Also an author: see my first book →</a>
</div></section>
</div>`
});

// Architecture demonstration: the component list is server-rendered; assets/arch.js adds the interactive diagram.
const archSection = (slug, a) => `<section class="arch" id="arch-${esc(slug)}" data-arch aria-labelledby="arch-${esc(slug)}-h">
<h2 class="rv" id="arch-${esc(slug)}-h">Architecture demonstration</h2>
<p class="ar-badge"><span aria-hidden="true">◇</span> ${a.srcNote ? 'A simplified illustration of how it works.' : 'An illustration of the documented design.'} Not live activity, not real data, not a screenshot.</p>
<div class="ar-interactive">
<div class="ar-stage">
<div class="ar-toolbar"><button type="button" class="btn btn-ghost" data-play aria-pressed="false"><span aria-hidden="true">▶</span> Play the flow</button><button type="button" class="btn btn-ghost" data-step="-1" aria-label="Previous step">←</button><button type="button" class="btn btn-ghost" data-step="1" aria-label="Next step">→</button><div class="ar-extra"></div></div>
<svg class="ar-svg" role="group" aria-label="${esc(a.title)} architecture diagram"></svg>
<p class="ar-hint">Tab or click to select a component. Arrow keys step through the flow.</p>
</div>
<div class="ar-detail" aria-live="polite"><p class="ar-d-kicker"></p><h3 class="ar-d-title"></h3><p class="ar-d-status"></p><div class="ar-d-body"></div><p class="ar-d-src"></p></div>
</div>
<details class="ar-list"><summary>All components (${a.nodes.length})</summary><ol>${a.nodes.map(n => `<li><strong>${esc(n.t)}</strong> · ${esc(n.s)}${n.body}</li>`).join('')}</ol>${a.srcNote ? `<p class="faint" style="font-size:13px">${esc(a.srcNote)}.</p>` : ''}</details>
<script type="application/json" class="arch-data">${JSON.stringify(a).replace(/</g, '\\u003c')}</script>
</section>`;
const nextCase = i => {
  if (caseStudies.length < 2) return '';
  const next = caseStudies[(i + 1) % caseStudies.length];
  return `<p class="rv"><a class="link-arrow" href="/developer/projects/${esc(next.slug)}">Next case study · ${esc(next.name)} →</a></p>`;
};
const projectPages = caseStudies.map((p, i) => [`/developer/projects/${p.slug}`, page({
  mode: 'developer', route: `/developer/projects/${p.slug}`, current: '/developer#projects', title: `${p.name} — Aakash Priyadarshi`, desc: p.summary,
  head: ARCH[p.slug] ? script('arch.js') : '',
  jsonld: [websiteLD, personLD, webPage(`/developer/projects/${p.slug}`, p.name, { about: { '@id': `${URL0}/developer/projects/${p.slug}#code` } }), { '@type': 'SoftwareSourceCode', '@id': `${URL0}/developer/projects/${p.slug}#code`, name: p.name, description: p.summary, author: { '@id': PERSON_ID }, ...(p.repo ? { codeRepository: p.repo } : {}), programmingLanguage: p.stack }],
  body: `<article class="narrow section case" data-view-event="project_view" data-slug="${esc(p.slug)}">
<p class="breadcrumb in"><a href="/developer#projects">developer</a> / projects / ${esc(p.slug)}</p>
<p class="eyebrow in" style="margin-top:28px">${esc(p.kind)}</p>
<h1 class="h1" style="font-size:clamp(40px,6vw,68px);margin:10px 0 20px">${words(p.name, { load: true })}</h1>
<p class="lead in d3">${esc(p.summary)}</p>
<div class="row in d4" style="margin-top:20px">${p.stack.map(s => `<span class="chip">${esc(s)}</span>`).join('')}</div>
<h2 class="rv">The problem</h2><p class="muted rv">${esc(p.detail.problem)}</p>
<h2 class="rv">The approach</h2><p class="muted rv">${esc(p.detail.approach)}</p>
<h2 class="rv">My role</h2><p class="muted rv">${esc(p.detail.role)}</p>
<h2 class="rv">Status</h2><p class="muted rv">${esc(p.detail.results)}</p>
${(p.detail.metrics || []).filter(m => m.verified).length ? `<h2 class="rv">Verified results</h2><dl class="facts rv">${p.detail.metrics.filter(m => m.verified).map(m => `<div><dt>${esc(m.label)}</dt><dd>${esc(m.value)}${m.source ? ` <a class="faint" style="font-size:13px" href="${esc(m.source)}">source</a>` : ''}</dd></div>`).join('')}</dl>` : ''}
${(p.detail.media || []).length ? `<h2 class="rv">${(p.detail.media || []).some(m => m.type === 'video') ? 'Screenshots, diagrams &amp; demo' : 'Screenshots &amp; diagrams'}</h2><div class="case-media">${p.detail.media.map(m => m.type === 'youtube'
    ? `<figure class="rv"><div class="video"><iframe src="https://www.youtube-nocookie.com/embed/${esc(m.id)}" title="${esc(m.caption || p.name + ' demo')}" loading="lazy" allow="encrypted-media; picture-in-picture" allowfullscreen></iframe></div>${m.caption ? `<figcaption>${esc(m.caption)}</figcaption>` : ''}</figure>`
    : m.type === 'video'
    ? `<figure class="rv"><video src="${esc(m.src)}" controls preload="none"${m.poster ? ` poster="${esc(m.poster)}"` : ''} playsinline></video>${m.caption ? `<figcaption>${esc(m.caption)}</figcaption>` : ''}</figure>`
    : m.type === 'code'
    ? `<figure class="rv diagram code-diagram"><pre role="img" tabindex="0" aria-label="${esc(m.alt || m.caption || 'Architecture diagram')}">${esc(m.text)}</pre>${m.caption ? `<figcaption>${esc(m.caption)}</figcaption>` : ''}</figure>`
    : `<figure class="rv${m.type === 'diagram' ? ' diagram' : ''}"><img src="${esc(m.src)}" alt="${esc(m.alt || '')}" loading="lazy" decoding="async">${m.caption ? `<figcaption>${esc(m.caption)}</figcaption>` : ''}</figure>`).join('')}</div>` : ''}
${ARCH[p.slug] ? archSection(p.slug, ARCH[p.slug]) : ''}
${p.repoNote ? `<p class="faint rv" style="font-size:14px">${esc(p.repoNote)}</p>` : ''}
<div class="row rv" style="margin-top:36px">${p.repo ? `<a class="btn btn-primary" href="${esc(p.repo)}">View on GitHub</a>` : '<span class="chip">Private · no public repository</span>'}<a class="btn btn-ghost" href="/developer#projects">All projects</a></div>
${nextCase(i)}
</article>`
})]);

const notFound = page({
  route: '/404', title: 'Page not found — Aakash Priyadarshi', desc: 'This page does not exist.', noindex: true,
  body: `<section class="narrow section stack" style="text-align:center;align-items:center;min-height:60vh;justify-content:center">
<p class="eyebrow in">404</p><h1 class="h1">${words('This page wandered off.', { load: true, hi: [2], italic: true })}</h1>
<p class="lead in d4">The link may be old or mistyped.</p>
<div class="row in d5" style="justify-content:center"><a class="btn btn-primary" href="/">Author home</a><a class="btn btn-ghost" href="/developer" data-mode-link="developer">Developer home</a></div>
</section>`
});


/* ---------------- contact form ---------------- */
const TOPIC_LIST = [['reader', 'A reader'], ['press', 'Press & media'], ['events', 'Events & book clubs'], ['work', 'Work & collaboration'], ['other', 'Something else']];
const tick = '<svg class="tick" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.2 4.2L19 7"/></svg>';
function contactForm(mode) {
  const def = mode === 'developer' ? 'work' : 'reader';
  return `<div class="contact-stage" data-mode-variant="${mode}">
<form class="contact-card" data-contact novalidate>
<div class="contact-fields">
<fieldset class="topics"><legend class="eyebrow">What is this about?</legend>
<div class="topic-track"><span class="topic-indicator" aria-hidden="true"></span>
${TOPIC_LIST.map(([v, l]) => `<label class="topic"><input type="radio" name="topic" value="${v}"${v === def ? ' checked' : ''}><span>${l}</span></label>`).join('')}
</div></fieldset>
<div class="cf-row">
<div class="field"><input id="cf-name-${mode}" name="name" type="text" autocomplete="name" maxlength="80" required placeholder=" "><label for="cf-name-${mode}">Your name</label><span class="line" aria-hidden="true"></span>${tick}<p class="hint" id="cf-name-${mode}-hint" aria-live="polite"></p></div>
<div class="field"><input id="cf-email-${mode}" name="email" type="email" autocomplete="email" inputmode="email" maxlength="254" required placeholder=" "><label for="cf-email-${mode}">Your email</label><span class="line" aria-hidden="true"></span>${tick}<p class="hint" id="cf-email-${mode}-hint" aria-live="polite"></p></div>
</div>
<div class="field field-msg"><textarea id="cf-msg-${mode}" name="message" rows="4" maxlength="3000" required placeholder=" "></textarea><label for="cf-msg-${mode}">${mode === 'developer' ? 'What are you building?' : 'Your message'}</label><span class="line" aria-hidden="true"></span>${tick}
<svg class="ring" viewBox="0 0 36 36" aria-hidden="true"><circle cx="18" cy="18" r="15"/><circle class="ring-fill" cx="18" cy="18" r="15"/></svg><span class="count" aria-hidden="true">0</span><p class="hint" id="cf-msg-${mode}-hint" aria-live="polite"></p></div>
<div class="hp" aria-hidden="true"><label>Leave this empty <input type="text" name="website" tabindex="-1" autocomplete="off"></label></div>
<div class="ts-slot" data-action="contact"></div>
<div class="cf-foot">
<p class="faint cf-note">I read every message myself. Your details are only used to reply. <a href="/privacy">Privacy</a></p>
<button class="send-btn" type="submit"><span class="send-label">Send message</span><span class="send-sending" aria-hidden="true"><span class="spinner"></span>Sending</span><svg class="plane" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 11.5 21 3l-6.5 18-3.2-7.3L3 11.5Z"/><path d="m11.3 13.7 4.2-4.2"/></svg></button>
</div>
<p class="form-status" role="status" aria-live="polite"></p>
</div>
<div class="contact-done" hidden>
${mode === 'developer'
    ? `<div class="terminal done-term"><div class="bar" aria-hidden="true"><span></span><span></span><span></span></div><div class="body"><p class="p"><b>$</b> send --to aakash --topic <span data-topic-out>work</span></p><p class="ok-line">✓ delivered · I'll reply within a few days</p><p class="p"><b>$</b> <span class="caret accent">▋</span></p></div></div>`
    : `<svg class="envelope" viewBox="0 0 220 150" aria-hidden="true"><rect class="env-body" x="10" y="30" width="200" height="110" rx="10"/><path class="env-v" d="M10 40l100 62 100-62"/><path class="env-flap" d="M10 40l100-34 100 34"/><circle class="env-seal" cx="110" cy="100" r="13"/></svg>`}
<h2 class="h2 done-title">Thank you.</h2>
<p class="lead done-sub">Your message is on its way. I'll reply to <strong data-email-out></strong> as soon as I can.</p>
<button type="button" class="btn btn-ghost done-again">Send another message</button>
</div>
</form></div>`;
}
const contactPage = mode => page({
  mode, route: mode === 'developer' ? '/developer/contact' : '/contact', current: mode === 'developer' ? '/developer/contact' : '/contact',
  title: mode === 'developer' ? 'Contact — Aakash Priyadarshi, AI engineer' : 'Contact — Aakash Priyadarshi',
  desc: mode === 'developer' ? 'Get in touch about AI engineering, evaluation, agents or collaboration.' : 'Write to Aakash Priyadarshi about the book, press, events or book clubs.',
  body: `${mode === 'developer' ? '<div class="dev-grid-bg">' : ''}<section class="container" style="padding-top:88px;padding-bottom:112px"><div class="split" style="align-items:start">
<div class="stack" style="position:sticky;top:120px">
<p class="eyebrow in">${mode === 'developer' ? '// contact' : 'Contact'}</p>
<h1 class="h1">${mode === 'developer' ? words("Let's build something correct.", { load: true, hi: [3] }) : words('Write to me.', { load: true, hi: [2], italic: true })}</h1>
<p class="lead in d4">${mode === 'developer' ? 'Roles, collaborations, research or a hard problem you want a second pair of eyes on.' : 'Readers, press, book clubs and event organisers are all welcome. I read every message myself.'}</p>
<p class="muted in d5" style="margin:0;font-size:15px">Prefer email? <a href="mailto:${P.email}">${P.email}</a></p>
</div>
<div class="in d3">${contactForm(mode)}</div>
</div></section>${mode === 'developer' ? '</div>' : ''}`
});

/* ---------------- private admin area (served by the server only after sign-in; written to the .admin dotfolder,
   which the static file handler never serves) ---------------- */
const adminPage = (route, title, body, { signedIn = true } = {}) => page({
  route, title: `${title} — Admin`, desc: 'Private admin area.', noindex: true, bare: true,
  body: `<header class="adm-bar"><div class="container adm-bar-in"><a class="adm-brand" href="/admin">Aakash Priyadarshi <span>Admin</span></a>${signedIn ? `<nav class="adm-nav" aria-label="Admin"><a href="/admin">Home</a><a href="/admin/orders">Orders</a><a href="/admin/partners">Partners</a><a href="/admin/settings">Settings</a><a href="/admin/signature">Email signature</a><form method="post" action="/api/auth/logout"><button type="submit" class="btn btn-ghost adm-out">Sign out</button></form></nav>` : '<a class="adm-back" href="/">Back to the website</a>'}</div></header>
<div class="adm-main">${body}</div>${script('admin.js')}`
});
/* The public sign-in page uses the same author identity as the book site. */
const authPage = (route, title, body) => page({
  route, title, desc: 'Sign in to aakashpriyadarshi.com.', noindex: true, bare: true,
  body: `<div class="auth">
<a class="auth-home" href="/"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m11 5-7 7 7 7M5 12h15"/></svg> Back to the website</a>
<div class="auth-shell">
<aside class="auth-story">
<div class="auth-story-copy">
<a class="auth-brand" href="/"><img src="${brandAsset('author-portrait-seal.webp')}" width="64" height="64" alt=""><span>${esc(P.name)}</span></a>
<div class="auth-story-intro"><h2>Share the book.</h2><p>Recommend <em>${esc(B.title)}</em> to your audience and track referrals, Collector’s Edition sales and commission in your partner dashboard.</p></div>
</div>
<div class="auth-art" style="--auth-art:url('${brandAsset('shop-unspoken-closed.webp')}')" aria-hidden="true"></div>
</aside>
<section class="auth-card">
${body}
</section>
</div>
</div>${script('admin.js')}`
});
const adminLogin = authPage('/login', 'Sign in', `<h1 class="auth-title" data-auth-title>Partner sign in</h1>
<p class="auth-lede" data-auth-lede>Use the email address you joined with.</p>
<form class="auth-form" data-adm-login method="post" action="/login" novalidate>
<label class="auth-label" for="adm-email">Email address</label>
<input class="auth-input" id="adm-email" name="email" type="email" autocomplete="username" inputmode="email" required maxlength="254">
<label class="auth-label" for="adm-pw">Password</label>
<div class="auth-password"><input class="auth-input" id="adm-pw" name="password" type="password" autocomplete="current-password" required maxlength="800"><button type="button" class="auth-reveal" aria-controls="adm-pw" aria-label="Show password" data-auth-reveal hidden>Show</button></div>
<div class="ts-slot" data-action="login"></div>
<button class="btn btn-primary auth-btn" type="submit" disabled>Sign in</button>
<p class="form-status" role="status" aria-live="polite"></p>
<p class="auth-alt"><button type="button" class="auth-link" data-auth-go="code">Set or reset your password</button></p>
</form>
<form class="auth-form" data-adm-code method="post" action="/login" novalidate hidden>
<label class="auth-label" for="adm-code-email">Email address</label>
<input class="auth-input" id="adm-code-email" name="email" type="email" autocomplete="email" inputmode="email" required maxlength="254">
<div class="ts-slot" data-action="reset"></div>
<button class="btn btn-primary auth-btn" type="submit" disabled>Email me a code</button>
<p class="form-status" role="status" aria-live="polite"></p>
<p class="auth-alt"><button type="button" class="auth-link" data-auth-go="have-code">I already have a code</button><button type="button" class="auth-link" data-auth-go="login">Back to sign in</button></p>
</form>
<form class="auth-form" data-adm-setpw method="post" action="/login" novalidate hidden>
<label class="auth-label" for="adm-set-email">Email address</label>
<input class="auth-input" id="adm-set-email" name="email" type="email" autocomplete="username" inputmode="email" required maxlength="254">
<label class="auth-label" for="adm-set-code">6-digit email code</label>
<input class="auth-input" id="adm-set-code" name="code" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}" maxlength="6" required>
<label class="auth-label" for="adm-set-pw">New password</label>
<div class="auth-password"><input class="auth-input" id="adm-set-pw" name="password" type="password" autocomplete="new-password" aria-describedby="adm-set-hint" minlength="10" maxlength="800" required><button type="button" class="auth-reveal" aria-controls="adm-set-pw" aria-label="Show password" data-auth-reveal hidden>Show</button></div>
<p class="auth-hint" id="adm-set-hint">Use at least 10 characters.</p>
<button class="btn btn-primary auth-btn" type="submit" disabled>Set password and sign in</button>
<p class="form-status" role="status" aria-live="polite"></p>
<p class="auth-alt"><button type="button" class="auth-link" data-auth-go="code">Send a new code</button><button type="button" class="auth-link" data-auth-go="login">Back to sign in</button></p>
</form>
<section class="auth-join" data-auth-join hidden aria-labelledby="auth-join-title">
<h2 id="auth-join-title">New to the programme?</h2>
<p>Apply for a place in the partner programme.</p>
<a class="auth-join-link" href="/partners">__PARTNER_ENTRY_LABEL__<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m13 5 7 7-7 7M4 12h15"/></svg></a>
</section>
<noscript><p class="auth-hint">JavaScript is needed to sign in.</p></noscript>`);
const adminHome = adminPage('/admin', 'Admin', `<section class="container">
<p class="eyebrow">Private</p><h1 class="h2">Admin</h1>
<p class="muted">Signed in as <strong>__EMAIL__</strong>.</p>
<div class="adm-tiles">
<a class="adm-tile" href="/admin/signature"><h2 class="h3">Email signature</h2><p class="muted">Make an email signature with your photo or book, preview it, and copy it straight into Gmail.</p></a>
<a class="adm-tile" href="/admin/orders"><h2 class="h3">Orders</h2><p class="muted">Addresses, letters, packing and tracking for website orders.</p></a>
<a class="adm-tile" href="/admin/partners"><h2 class="h3">Partners</h2><p class="muted">Influencers, their codes and links, sales, commission and payouts. Applications too.</p></a>
<a class="adm-tile" href="/admin/settings"><h2 class="h3">Settings</h2><p class="muted">Switch the shop, checkout and the partner programme on or off. Set prices and the shop terms.</p></a>
<a class="adm-tile" href="/admin/settings#setup"><h2 class="h3">Setup checklist</h2><p class="muted">Step-by-step: connect Stripe or Razorpay, set prices and terms, place a test order, go live.</p></a>
<a class="adm-tile" href="/book/buy"><h2 class="h3">Shop preview</h2><p class="muted">See the buy page as readers will. Only you can see it until the shop is switched on.</p></a>
</div></section>`);
/* ---------- shop, collector's letters and partners (served by the server only when switched on, or to a signed-in admin) ---------- */
const shopFormats = SHOP.products;
const shopPage = (route, title, desc, body, { index = false } = {}) => page({ route, title, desc, noindex: !index, body: body + script('shop.js') });
// Each edition has a stage: the author's photo when one is set in shop.json ("image": "shop-collector" →
// assets/img/shop-collector.jpg + .webp), otherwise an animated scene drawn in CSS around the real cover.
const shopImg = p => p.image && ['jpg', 'webp'].every(x => fs.existsSync(path.join(ROOT, 'assets/img', `${p.image}.${x}`)));
const coverImg = (cls = '') => pic('book-cover', '', { w: 640, h: 965, cls });
const motes = n => `<span class="stg-motes" aria-hidden="true">${Array.from({ length: n }, (_, i) => `<i style="--x:${(8 + (i * 37) % 84)}%;--d:${(5.5 + (i * 1.3) % 3.4).toFixed(1)}s;--w:-${((i * 0.9) % 3).toFixed(1)}s;--s:${2 + (i % 3)}px"></i>`).join('')}</span>`;
const stages = {
  paperback: () => `<div class="stg stg-pb" aria-hidden="true"><span class="stg-glow"></span><span class="pb-book float">${coverImg()}<span class="pb-pages"></span></span><span class="stg-shadow"></span></div>`,
  kindle: () => `<div class="stg stg-kd" aria-hidden="true"><span class="stg-glow"></span><span class="kd-device float"><span class="kd-screen">${coverImg()}<span class="kd-sheen"></span></span><span class="kd-bar"><i></i></span></span><span class="stg-shadow"></span></div>`,
  hardcover: () => `<div class="stg stg-hc" aria-hidden="true"><span class="stg-glow"></span><span class="hc-book"><span class="hc-front">${coverImg()}<span class="hc-glare"></span></span><span class="hc-spine"></span><span class="hc-pages"></span><span class="hc-back"></span></span>
<svg class="hc-sign" viewBox="0 0 220 70"><path d="M8 52c18-30 30-42 38-38s-14 40-4 40 22-34 30-34-6 30 4 30 18-22 26-22 2 18 10 18 14-12 22-12 4 10 12 10 20-8 30-14 22-6 34-12"/></svg><span class="stg-shadow"></span></div>`,
  collector: () => `<div class="stg stg-box" aria-hidden="true" data-box><span class="stg-glow"></span>${motes(12)}
<span class="bx"><span class="bx-inner"></span><span class="bx-light"></span><span class="bx-well"><span class="bx-book">${coverImg()}</span></span><span class="bx-front"><span class="bx-label">No. <b data-boxno>—</b> / ${esc(String((SHOP.products.find(x => x.id === 'collector') || {}).limit || 100))}</span></span><span class="bx-side"></span><span class="bx-lid"><span class="bx-mono">AP</span></span></span>
<span class="bx-candle"><i class="bx-flame"></i></span><span class="bx-tag"><i></i>it's okay to feel</span><span class="stg-shadow"></span></div>`
};
const hasImg = name => !!name && ['jpg', 'webp'].every(x => fs.existsSync(path.join(ROOT, 'assets/img', `${name}.${x}`)));
const LIMIT = String((SHOP.products.find(x => x.id === 'collector') || {}).limit || 100);
// With a closed-box photo too, the box opens: the closed box lifts away and the open box is revealed from below.
const unbox = p => `<div class="stg stg-box stg-unbox" data-box><span class="stg-glow" aria-hidden="true"></span>
<span class="ub-frame"><span class="ub-open">${pic(p.image, `The ${p.edition || p.name}, open: ${(p.contents || []).slice(0, 4).join(', ')}`, { w: 1448, h: 1086, sizes: '(max-width:900px) 100vw, 55vw' })}</span><span class="ub-closed" aria-hidden="true">${pic(p.imageClosed, '', { w: 1254, h: 1254, sizes: '(max-width:900px) 100vw, 55vw' })}</span><span class="ub-light" aria-hidden="true"></span>${motes(12)}</span>
<span class="ub-no" aria-hidden="true">No. <b data-boxno>—</b> / ${esc(LIMIT)}</span></div>`;
const PHOTO_ALT = { paperback: 'The paperback edition', kindle: 'The book on a Kindle', hardcover: 'The hardcover edition' };
const photoStage = p => `<div class="stg stg-photo stg-portrait msk"><span class="ph-in">${pic(p.image, `${PHOTO_ALT[p.id] || p.name} of ${B.title}`, { w: 1000, h: 1250, sizes: '(max-width:900px) 100vw, 33vw' })}</span><span class="ph-vig" aria-hidden="true"></span><span class="ph-sheen" aria-hidden="true"></span></div>`;
const stageOf = p => shopImg(p) ? (hasImg(p.imageClosed) ? unbox(p) : photoStage(p)) : (stages[p.id] ? stages[p.id]() : '');
// "Inside the box": the author's photos of the collector's edition, revealed as they scroll in.
const insideBox = (() => {
  const c = SHOP.products.find(x => x.id === 'collector'); const g = (c && c.gallery || []).filter(x => hasImg(x.image));
  if (!g.length) return '';
  const [first, ...rest] = g;
  return `<section class="section unspoken" id="inside" aria-labelledby="inside-h"><div class="container">
<div class="un-banner msk">${pic(first.image, first.alt, { w: first.w, h: first.h, sizes: '100vw' })}<span class="un-sheen" aria-hidden="true"></span></div>
<header class="un-head"><p class="eyebrow rv">${esc(c.edition || c.name)}</p><h2 class="h2" id="inside-h">${words('What’s inside', {})} <em class="accent">${words('the box.', {})}</em></h2>
<p class="lead muted rv">${esc(c.limit)} numbered boxes, each packed by hand by Aakash. ${esc(c.blurb)}</p></header>
<div class="un-grid">${rest.map((x, i) => `<figure class="un-fig ${i % 2 ? 'un-b' : 'un-a'}"><div class="un-img msk">${pic(x.image, x.alt, { w: x.w, h: x.h, sizes: '(max-width:900px) 100vw, 50vw' })}</div>${x.caption ? `<figcaption class="rv">${esc(x.caption)}</figcaption>` : ''}</figure>`).join('')}</div>
</div></section>`;
})();
// The wrapper carries the scroll-in (.fly); the card itself carries the pointer tilt, so the two transforms never fight.
function retailFooter(p) {
  const e = editions.find(e => e.id === p.id);
  const links = e.stores.map(r => storeLink(r, 'btn btn-ghost', true)).join('');
  return `<p class="shop-price" data-price>${links ? (e.price ? '₹' + e.price + ' <small>India launch price</small>' : '') : B.launchConfirmed ? '<a href="' + worldwide + '">Check availability by region</a>' : 'Coming soon'}</p>
    <small>ISBN ${esc(e.isbn)}</small>${links ? `<div class="shop-retail">${links}</div>` : ''}`;
}
const fmtCard = (p, i) => `<div class="shop-cell fly${p.id === 'collector' ? ' shop-cell-hero' : ''}" style="--x:${p.id === 'collector' ? 0 : (i - 1) * 50}px;--y:${p.id === 'collector' ? 140 : 110}px"><article class="shop-card${p.id === 'collector' ? ' shop-card-hero' : ''}" data-format="${esc(p.id)}" data-tilt>
<span class="shop-glare" aria-hidden="true"></span>
${stageOf(p)}
<div class="shop-copy">
<p class="eyebrow">${esc(p.kind === 'retail' ? 'From bookshops' : p.id === 'collector' ? `${p.edition ? p.edition + ' · ' : ''}Limited to ${p.limit} numbered boxes` : 'Signed, from the author')}</p>
<h2 class="shop-name">${esc(p.name)}</h2>
<p class="muted shop-blurb">${esc(p.blurb)}</p>
${p.id === 'collector' ? '<ul class="shop-contents" data-contents hidden></ul><a class="link-arrow shop-more" href="/book/collectors-edition">Watch the box open</a>' : ''}
<div class="shop-foot" data-foot>${p.kind === 'retail' ? retailFooter(p) : '<p class="shop-price" data-price>Price coming soon</p>'}</div>
</div>
</article></div>`;
const buyPage = shopPage('/book/buy', `Buy ${B.title}`, `Choose your edition of ${B.title} and find a retailer in your region.`, `<section class="section shop">
<div class="container">
<div class="shop-preview" data-preview hidden><strong>Preview.</strong> Only you can see this page; it goes live when the shop is switched on.</div>
<div class="shop-hero">
<header class="shop-head"><p class="eyebrow in">Own the book</p><h1 class="h1">${words('Choose your', { load: true })} <em class="accent">${words('edition.', { load: true, base: 0.24 })}</em></h1>
<p class="lead muted in d3">${esc(B.title)}. ${esc(B.subtitleLine)}</p>
<ul class="shop-chips in d4" aria-label="Collector’s Box details"><li>Signed by Aakash</li><li>${esc(String((SHOP.products.find(x => x.id === 'collector') || {}).limit || 100))} numbered boxes</li><li>Ships across ${esc(SHOP.shipsTo.join(', '))}</li></ul>
<a class="shop-cue in d5" href="#editions"><span>See the editions</span><i aria-hidden="true"></i></a></header>
<div class="shop-hero-book in d2">${book3d(`Cover of ${B.title}`)}</div>
</div>
${marketSection('buy')}
<div class="shop-grid" id="editions">${shopFormats.map(fmtCard).join('')}</div>
</div></section>
${insideBox}
<section class="section shop-checkout" id="checkout" hidden data-checkout>
<div class="container shop-co">
<form class="shop-form" data-co-form novalidate>
<p class="eyebrow">Checkout</p><h2 class="h2" data-co-title>Your order</h2>
<div class="shop-qty" data-qty-row hidden><label for="co-qty">Copies</label><select id="co-qty" name="qty"></select></div>
<fieldset class="shop-fs"><legend>Contact</legend>
<div class="shop-fields">
<label class="shop-f shop-f-wide">Full name<input name="name" autocomplete="name" required maxlength="100"></label>
<label class="shop-f">Email<input name="email" type="email" autocomplete="email" inputmode="email" required maxlength="254"></label>
<label class="shop-f">Mobile<input name="phone" type="tel" autocomplete="tel-national" inputmode="tel" required maxlength="20" placeholder="10-digit mobile"></label>
</div></fieldset>
<fieldset class="shop-fs"><legend>Ship to</legend>
<div class="shop-fields">
<label class="shop-f shop-f-wide">Address<input name="addr1" autocomplete="address-line1" required maxlength="200" placeholder="House, street, area"></label>
<label class="shop-f shop-f-wide">Address line 2 <span class="muted">(optional)</span><input name="addr2" autocomplete="address-line2" maxlength="200" placeholder="Landmark, apartment"></label>
<label class="shop-f">City<input name="city" autocomplete="address-level2" required maxlength="80"></label>
<label class="shop-f">State<input name="state" autocomplete="address-level1" required maxlength="60"></label>
<label class="shop-f">PIN code<input name="pincode" autocomplete="postal-code" inputmode="numeric" required maxlength="6" pattern="[1-9][0-9]{5}"></label>
<label class="shop-f">Country<input name="country" value="India" readonly></label>
</div></fieldset>
<p class="shop-note muted" data-letter-note hidden>After payment, you can write privately to Aakash for a personal reply in your box. If you skip it, you'll receive his letter to readers.</p>
<label class="check shop-consent"><input type="checkbox" name="consent"> <span>I agree to the <a href="/shop/terms" target="_blank" rel="noopener">shop terms</a>, including shipping and returns.</span></label>
<div class="ts-slot" data-action="checkout"></div>
<p class="form-status" role="status" aria-live="polite"></p>
</form>
<aside class="shop-sum" aria-label="Order summary">
<div class="shop-sum-in">
<p class="eyebrow">Summary</p>
<dl class="shop-lines" data-lines></dl>
<form class="shop-coupon" data-coupon><label for="co-code" class="sr-only">Discount code</label><input id="co-code" name="code" placeholder="Discount code" maxlength="16" autocapitalize="characters"><button class="btn btn-ghost" type="submit">Apply</button></form>
<p class="shop-coupon-msg" data-coupon-msg role="status" aria-live="polite"></p>
<button class="btn btn-primary shop-pay" type="button" data-pay>Pay securely</button>
<p class="shop-secure muted">Secure payment by Stripe or Razorpay. Your card details go straight to them and never reach this website.</p>
</div></aside>
</div></section>`, { index: !!SHOP.visible });
const orderPage = shopPage('/book/order', 'Your order', 'Your order.', `<section class="section shop-order"><div class="container shop-narrow" data-order>
<div class="o-yay" data-o-yay hidden><button type="button" class="yay" data-o-yay-btn aria-label="Celebrate again"><span class="yay-ring" aria-hidden="true"></span><span class="yay-ring r2" aria-hidden="true"></span><svg class="yay-badge" viewBox="0 0 96 96" aria-hidden="true"><circle class="yay-disc" cx="48" cy="48" r="44"/><path class="yay-check" d="M29 49.5l12.5 12.5L68 35.5" fill="none" stroke-width="7" stroke-linecap="round" stroke-linejoin="round"/></svg></button></div>
<p class="eyebrow in">Your order</p><h1 class="h2 o-title" data-o-title>Loading your order…</h1>
<p class="muted" data-o-sub></p>
<ol class="shop-steps" data-o-steps hidden><li data-s="paid">Paid</li><li data-s="packed">Packed</li><li data-s="shipped">Shipped</li><li data-s="delivered">Delivered</li></ol>
<p data-letter-jump hidden><a class="link-arrow" href="#collector-letter">Choose the letter for your box</a></p>
<dl class="shop-lines" data-o-lines hidden></dl>
<section class="shop-letter rv" id="collector-letter" data-letter hidden aria-labelledby="letter-h">
<div class="lt-env" data-letter-env aria-hidden="true"><svg class="envelope" viewBox="0 0 220 150"><rect class="env-body" x="10" y="30" width="200" height="110" rx="10"/><path class="env-v" d="M10 40l100 62 100-62"/><path class="env-flap" d="M10 40l100-34 100 34"/><circle class="env-seal" cx="110" cy="100" r="13"/><text class="env-mono" x="110" y="105" text-anchor="middle">AP</text></svg></div>
<div class="lt-stamp" data-letter-stamp aria-hidden="true"><span>A</span></div>
<h2 class="h3" id="letter-h">A letter from Aakash</h2>
<p class="muted">If you’d like, write to Aakash about what’s on your heart. He’ll read your letter and write a personal reply to seal in your box. If you skip this, you’ll receive his letter to readers.</p>
<p class="muted" data-legacy-letter hidden>Your original letter will go in the box. To change that, send your words to Aakash for a personal reply or choose his letter to readers.</p>
<form data-letter-form novalidate>
<label class="check"><input type="checkbox" name="personal"> <span>I’d like to write to Aakash</span></label>
<div class="shop-letter-body lt-paper" data-letter-body hidden>
<label for="letter-text">Your letter to Aakash</label>
<textarea id="letter-text" name="body" rows="10" placeholder="Dear Aakash, …" aria-describedby="letter-privacy"></textarea>
<p class="shop-count muted"><span data-count>0</span> / <span data-max>1500</span></p>
<label class="check"><input type="checkbox" name="sendCopy"> <span>Email me a copy of what I wrote</span></label>
</div>
<p class="shop-privacy muted" id="letter-privacy" data-privacy></p>
<button class="btn btn-primary" type="submit">Save my choice</button>
<button class="btn btn-ghost" type="submit" data-legacy-generic hidden>Replace with Aakash’s letter to readers</button>
<p class="form-status" role="status" aria-live="polite"></p>
</form>
<p class="shop-help muted" data-help></p>
</section>
</div></section>`);
const applyPage = shopPage('/partners', 'Partner with Aakash', `Apply to share ${B.title} with your audience. See how referral links and verified sales work.`, `<section class="section"><div class="container">
<div class="shop-preview" data-preview hidden><strong>Preview.</strong> Only you can see this page; it goes live when applications open.</div>
<div class="pa-hero">
<div><p class="eyebrow in">Partners</p><h1 class="h1">${words('Share the book.', { load: true })} <em class="accent">${words('Earn with it.', { load: true, base: 0.32 })}</em></h1>
<p class="lead muted in d4">Introduce ${esc(B.title)} to your readers. Aakash reviews every application. Up to ${SHOP.partners.maxActive} partners can be active at a time. When places are full, applications stay on the waiting list.</p></div>
<div class="pa-cards" aria-hidden="true" data-pa-cards>
<div class="pa-card pa-c1 in d2"><p class="eyebrow">Example code</p><p class="pa-code">YOURNAME10</p><p class="muted">Collector’s Box only</p></div>
<div class="pa-card pa-c2 in d3"><p class="eyebrow">Your link</p><p class="pa-link">aakashpriyadarshi.com/r/<wbr><b>YOURNAME10</b></p></div>
<div class="pa-card pa-c3 in d4"><span class="pa-cover">${coverImg()}</span><div><p class="eyebrow">Standard rate</p><p class="pa-pct">${SHOP.partners.defaultCommissionPct}%</p><p class="muted">of verified net royalties</p></div></div>
</div></div>
<ol class="pa-steps"><li class="rv"><b>1</b><span><strong>${SHOP.partners.open ? 'Join' : 'Apply'}</strong> ${SHOP.partners.open ? 'Confirm your email with a code and choose a password. That’s it.' : 'Tell Aakash about your audience.'}</span></li><li class="rv"><b>2</b><span><strong>Get your code</strong> Once approved, sign in to get your link.</span></li><li class="rv"><b>3</b><span><strong>Share</strong> Use our films and disclose that you earn commission.</span></li></ol>
<!-- both forms are built; shop.js shows the one that is open right now (the switch is in /admin/settings) -->
<form class="shop-form shop-apply rv" data-join novalidate${SHOP.partners.open ? '' : ' hidden'}>
<h2 class="h3" id="join">Join now</h2>
<p class="muted">It takes a minute. We'll email you a 6-digit code to confirm your address; enter it with a password, and your dashboard opens straight away.</p>
<div class="shop-fields">
<label class="shop-f">Name<input name="name" autocomplete="name" required minlength="2" maxlength="100"></label>
<label class="shop-f">Email<input name="email" type="email" autocomplete="email" required maxlength="254"></label>
<label class="shop-f shop-f-wide">Where you post <span class="muted">(optional)</span><input name="handle" maxlength="100" placeholder="@yourname on Instagram, a YouTube channel, a blog…"></label>
</div>
<details class="pa-terms"><summary>Programme terms, in short</summary><ul>
<li>Your followers get ${SHOP.partners.defaultDiscountPct}% off Collector’s Boxes with your code or link.</li>
<li>You earn ${SHOP.partners.defaultCommissionPct}% of each sale made through them, once the order is delivered. Cancelled or refunded orders earn nothing.</li>
<li>Your own orders get the discount but no commission.</li>
<li>Aakash pays commission manually. You can save your Indian bank or UPI details in your partner dashboard when payout setup is available. He may pause any account that misuses the programme.</li>
<li>Be honest with your audience: say that you earn from the link.</li></ul></details>
<label class="check shop-consent"><input type="checkbox" name="agree" required> <span>I agree to the programme terms.</span></label>
<div class="ts-slot" data-action="join"></div>
<button class="btn btn-primary" type="submit">Join the programme</button>
<p class="form-status" role="status" aria-live="polite"></p>
<p class="muted pa-have">Already joined? <a href="/login">Sign in</a>.</p>
</form>
<form class="shop-form shop-apply" data-join-code method="post" action="/login" novalidate hidden>
<h2 class="h3">Check your email</h2>
<p class="muted">Enter the 6-digit code we sent you and choose a password. You'll use the password to sign in from now on.</p>
<div class="shop-fields">
<label class="shop-f">Code<input name="code" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}" maxlength="6" required></label>
<label class="shop-f">Password <span class="muted">(at least 10 characters)</span><input name="password" type="password" autocomplete="new-password" minlength="10" maxlength="800" required></label>
</div>
<button class="btn btn-primary" type="submit">Join and open my dashboard</button>
<p class="form-status" role="status" aria-live="polite"></p>
<p class="muted pa-have">No email? Check Updates and Spam, or <button type="button" class="auth-link" data-join-again>send the form again</button>.</p>
</form>
<p class="muted">A visit or a click earns no commission. Retailer sales count only when a publisher or retailer report confirms your referral. Your agreed percentage applies to net royalties. Unverified purchases, self-orders and refunds are excluded. Retailers do not accept website codes. Collector’s Box discounts apply only at direct checkout when available.</p>
<form class="shop-form shop-apply rv" data-apply novalidate${SHOP.partners.open ? ' hidden' : ''}>
<div class="shop-fields">
<label class="shop-f">Name<input name="name" autocomplete="name" required maxlength="100"></label>
<label class="shop-f">Email<input name="email" type="email" autocomplete="email" required maxlength="254"></label>
<label class="shop-f shop-f-wide">Your profiles<input name="handles" required maxlength="400" placeholder="Instagram, YouTube, blog… links"></label>
<label class="shop-f">Audience size <span class="muted">(optional)</span><input name="audience" maxlength="100" placeholder="e.g. 12k on Instagram"></label>
<label class="shop-f shop-f-wide">Why this book? <span class="muted">(optional)</span><textarea name="message" rows="4" maxlength="1500"></textarea></label>
</div>
<div class="ts-slot" data-action="partner"></div>
<button class="btn btn-primary" type="submit">Apply</button>
<p class="form-status" role="status" aria-live="polite"></p>
</form>
</div></section>`, { index: !!(SHOP.visible && (SHOP.partners.open || SHOP.partners.applicationsOpen)) });
/* The Collector's Edition: a pinned scene. Scrolling lifts the lid, and each keepsake rises out of the tray to its place.
   Without JavaScript, or with reduced motion, the same markup is a plain grid of the items. */
const CE = SHOP.products.find(x => x.id === 'collector') || {};
const CE_ITEMS = [
  ['book', 632, 1000, 'The signed hardcover', 'Gilt edges, a ribbon, and Aakash’s signature.'],
  ['diary', 792, 900, 'Aayan’s Diary', 'For the things left unsaid.'],
  ['pen', 612, 800, 'The pen', 'To write what you never said.'],
  ['tea', 900, 792, 'Aayan’s White Tea', 'Darjeeling, for a quiet evening.'],
  ['candle', 581, 800, 'The candle', 'Atta Deepo Bhava: be your own light.'],
  ['handkerchief', 800, 752, 'The handkerchief', 'Embroidered: it’s okay to feel.'],
  ['bookmark', 407, 900, 'The brass bookmark', 'It’s okay to feel.'],
  ['letter', 900, 450, 'A sealed letter', 'From Aakash, written in reply if you choose to write to him.', 'envelope-closed'],
  ['certificate', 900, 450, 'Certificate of authenticity', 'Records your box’s edition number.']
];
const boxImg = (n, w, h, alt = '', cls = '') => `<img src="/assets/img/box/${n}.webp?v=${iv('box/' + n + '.webp')}" alt="${esc(alt)}" width="${w}" height="${h}"${cls ? ` class="${cls}"` : ''} decoding="async" draggable="false">`;
const collectorsPage = shopPage('/book/collectors-edition', `The Collector’s Edition of ${B.title}`, `Inside the limited Collector’s Edition of ${B.title}: the signed hardcover, a diary, a sealed letter, tea, a candle and more, in ${CE.limit} numbered boxes.`, `<section class="ce" data-ce aria-labelledby="ce-h">
<div class="ce-pin"><div class="ce-stage">
<span class="ce-glow" aria-hidden="true"></span>${motes(16)}
<header class="ce-intro" data-ce-intro><p class="eyebrow in">Limited to ${esc(String(CE.limit))} numbered boxes</p>
<h1 class="h1" id="ce-h">${words('The Collector’s', { load: true })} <em class="accent">${words('Edition.', { load: true, base: 0.24 })}</em></h1>
<p class="ce-cue in d4" data-ce-cue><span>Scroll to open the box</span><i aria-hidden="true"></i></p></header>
<div class="ce-box" data-ce-box aria-hidden="true">${boxImg('tray', 1300, 748, '', 'ce-tray')}${boxImg('lid', 1300, 883, '', 'ce-lid')}</div>
<ul class="ce-items" aria-label="What’s inside the box">${CE_ITEMS.map(([n, w, h, name, line, image = n], i) => `<li class="ce-item ce-${n}" data-ce-item="${n}" style="--i:${i}"><span class="ce-fig">${boxImg(image, w, h)}</span><span class="ce-cap"><b>${esc(name)}</b><i>${esc(line)}</i></span></li>`).join('')}</ul>
<div class="ce-outro" data-ce-outro><p class="ce-out-h">${CE_ITEMS.length} keepsakes. <em class="accent">${esc(String(CE.limit))} boxes.</em></p></div>
<span class="ce-bar" aria-hidden="true"><i data-ce-bar></i></span>
</div></div></section>
<section class="section ce-after"><div class="container shop-narrow">
<p class="eyebrow rv">${esc(CE.edition || 'The Collector’s Edition')}</p>
<h2 class="h2">${words('Made to be', {})} <em class="accent">${words('kept.', {})}</em></h2>
<p class="lead muted rv">Every box is numbered and packed by hand by Aakash. After you order, you can write to him privately about what’s on your heart. He’ll write back and seal his reply in your box. If you’d rather skip it, your box will carry his letter to readers.</p>
<details class="pa-terms ce-keepsake-details"><summary>What’s inside the box</summary><dl>${CE_ITEMS.map(([, , , name, line]) => `<div><dt>${esc(name)}</dt><dd>${esc(line)}</dd></div>`).join('')}</dl></details>
<div class="row rv ce-cta" data-ce-cta><a class="btn btn-primary" href="/book/buy#editions">See all editions</a><a class="btn btn-ghost" href="/#newsletter">Tell me when it opens</a></div>
<p class="muted rv ce-note" data-ce-note>Collector’s Box orders are coming soon.</p>
</div></section>`, { index: !!SHOP.visible });
/* Shop terms. The two numbers (__SHIP_DAYS__, __RETURN_DAYS__) are set in /admin/settings and filled in by the server. */
const termsPage = shopPage('/shop/terms', 'Shop terms', 'Shipping, returns, cancellations and privacy for orders from aakashpriyadarshi.com.', `<section class="section"><div class="container shop-narrow prose">
<p class="eyebrow">Shop</p><h1 class="h2">Shop terms</h1>
<p>These terms cover Collector’s Boxes bought on this website from ${esc(P.name)}. The publisher fulfils the other editions through its own sales channels.</p>
<h2 class="h3">Prices and payment</h2><p>Prices are in Indian rupees and include taxes where applicable. Payment is processed by our payment provider (Stripe or Razorpay); this website never sees or stores your card or bank details.</p>
<h2 class="h3">Shipping</h2><p>We ship within India only. Orders are packed and handed to a courier within __SHIP_DAYS__ working days of payment (or of the release date, for orders placed before release), and you'll get a tracking number by email.</p>
<h2 class="h3">Cancellations and refunds</h2><p>You can cancel for a full refund until your order is packed by writing to <a href="mailto:${esc(P.email)}">${esc(P.email)}</a> with your order number. If your book arrives damaged, email a photo within __RETURN_DAYS__ days of delivery and we'll replace it or refund you. Refunds go back to the original payment method within 5–7 working days.</p>
<h2 class="h3">Collector's Box and letters</h2><p>The Collector's Box is limited to ${SHOP.products.find(x => x.id === 'collector').limit} numbered boxes, numbered in the order payments are confirmed. You can write privately to Aakash for a personal reply in your box, or skip this and receive his letter to readers. You can edit your letter until your box is packed. Its text is deleted from the shop records ${SHOP.letters.keepDaysAfterShipping} days after shipping or cancellation. If you ask for a copy, your letter is also sent to your email address.</p>
<h2 class="h3">Your details</h2><p>We use your name, contact details and address only to fulfil and support your order. They are shared only with the services that do that work: Stripe or Razorpay (payment), our email provider (order and shipping emails) and the courier (delivery). See the <a href="/privacy">privacy notice</a>.</p>
<h2 class="h3">Contact</h2><p><a href="mailto:${esc(P.email)}">${esc(P.email)}</a></p>
</div></section>`, { index: !!SHOP.enabled });
// Launch decisions (prices, shipping, confirmed contents, the two numbers in the terms, payment keys) are checked by the
// server every time: it refuses to take orders until all are made, whatever the switches say. See blockers() in shop.mjs.
const partnerDash = page({ route: '/partner', title: 'Partner dashboard', desc: 'Your partner dashboard.', noindex: true, bare: true,
  body: `<header class="adm-bar"><div class="container adm-bar-in"><a class="adm-brand" href="/partner">Aakash Priyadarshi <span>Partner</span></a><nav class="adm-nav" aria-label="Partner"><a href="/book">The book</a><form method="post" action="/api/auth/logout"><button type="submit" class="btn btn-ghost adm-out">Sign out</button></form></nav></div></header>
<div class="adm-main"><section class="container" data-partner>
<p class="eyebrow">Partner</p><h1 class="h2" data-p-hello>Your dashboard</h1>
<p class="muted" data-p-terms></p>
<p class="shop-preview" data-p-off hidden>Direct checkout is closed. Your link tracks visits. Website codes do not discount retailer purchases.</p>
<div class="adm-stats" data-p-stats></div>
<h2 class="h3 adm-h">Reader activity</h2><div class="adm-stats" data-engagement></div>
<p class="muted">Activity counts are estimates. Only sales verified from retailer or publisher reports earn retail commission. Refunds reduce the balance.</p>
<h2 class="h3 adm-h">Verified retail sales</h2><div class="adm-stats" data-retail-stats></div>
<details class="adm-panel"><summary>Latest retail entries</summary><div data-retail-history></div></details>
<h2 class="h3 adm-h">Share the story</h2>
<p class="muted">Download a film, then copy an English or Hindi caption under your code. Each caption includes your link and a commission disclosure.</p>
${films.partnerKit}
<div class="adm-row"><a class="btn btn-ghost" href="/films">English films</a><a class="btn btn-ghost" href="/films/tum-bhi-kisi-ke-bete-ho" lang="hi">हिन्दी फ़िल्में</a><a class="btn btn-ghost" href="/press">Covers and photos</a></div>
<h2 class="h3 adm-h">Your codes and links</h2>
<div class="adm-codes" data-p-codes></div>
<form class="adm-inline" data-p-newcode novalidate><label class="sr-only" for="p-code">New code</label><input class="adm-input" id="p-code" name="code" placeholder="NEWCODE" maxlength="16" autocapitalize="characters"><button class="btn btn-ghost" type="submit">Create code</button><p class="form-status" role="status" aria-live="polite"></p></form>
<h2 class="h3 adm-h">Direct orders through you</h2>
<div class="adm-table-wrap"><table class="adm-table" data-p-orders><thead><tr><th>Date</th><th>Order</th><th>Edition</th><th>Status</th><th>Sale</th><th>Your commission</th></tr></thead><tbody></tbody></table></div>
<p class="muted adm-note">Commission becomes payable once an order is delivered. Customer names and addresses are never shared.</p>
<h2 class="h3 adm-h">Payouts</h2><div data-p-payouts class="muted">None yet.</div>
<details class="adm-panel"><summary>Payout details</summary>
<p class="muted adm-note" data-p-payout-label aria-live="polite">Loading your payout details…</p>
<form class="adm-form" method="post" action="/api/partner/payout-details" autocomplete="off" data-p-destination hidden>
<p class="muted adm-note">Aakash uses these details to pay your commission. They are encrypted in storage. Use an Indian bank account or the payout address shown in your UPI app.</p>
<label class="adm-label">Payment method<select class="adm-input" name="method" required><option value="">Choose a method</option><option value="bank">Bank transfer</option><option value="upi_id">UPI ID</option><option value="upi_number">UPI Number</option></select></label>
<label class="adm-label" data-p-field="bank" hidden>Account holder<input class="adm-input" name="holder" maxlength="120" required disabled></label>
<label class="adm-label" data-p-field="bank" hidden>Account number<input class="adm-input" name="account" inputmode="numeric" maxlength="35" required disabled></label>
<label class="adm-label" data-p-field="bank" hidden>IFSC<input class="adm-input" name="ifsc" maxlength="11" autocapitalize="characters" spellcheck="false" required disabled></label>
<label class="adm-label" data-p-field="upi_id" hidden>UPI ID<input class="adm-input" name="upi" maxlength="100" placeholder="name@bank" autocapitalize="none" spellcheck="false" required disabled></label>
<label class="adm-label" data-p-field="upi_number" hidden>UPI Number<input class="adm-input" name="upi" inputmode="numeric" maxlength="10" placeholder="8–10 digits" required disabled></label>
<button class="btn btn-primary" type="submit">Save payout details</button><p class="form-status" role="status"></p>
</form></details>
</section></div>${script('admin.js')}` });
const sw = (name, title, hint) => `<label class="adm-switch"><input type="checkbox" role="switch" name="${name}" data-set="${name}"><span class="adm-sw-ui" aria-hidden="true"></span><span class="adm-sw-t"><b>${title}</b><small>${hint}</small><em data-state="${name}"></em></span></label>`;
const adminSettings = adminPage('/admin/settings', 'Settings', `<section class="container adm-narrow2" data-adm-settings>
<p class="eyebrow">Admin</p><h1 class="h2">Settings</h1>
<p class="muted">Changes apply straight away, with no deploy. Each switch works on its own.</p>
<p class="shop-preview" data-set-storage hidden>Storage isn't connected yet, so switches can't be saved and partners can't join. It needs the Railway Postgres database (DATABASE_URL).</p>
<div class="adm-switches">
${sw('visible', 'Shop pages', 'Show the editions page and the Collector’s Edition page to everyone. No buying on its own.')}
${sw('join', 'Partner programme', 'Accept applications for manual review. Existing partners keep their accounts.')}
${sw('checkout', 'Checkout', 'Take real orders and payments for the Collector’s Box.')}
</div>
<div class="adm-row"><button class="btn btn-primary" type="button" data-set-all="on">Turn everything on</button><button class="btn btn-ghost" type="button" data-set-all="off">Turn everything off</button></div>
<div class="adm-blockers" data-blockers hidden><p><b>Checkout can't take orders yet.</b> Still needed:</p><ul></ul></div>
<p class="form-status" data-set-status role="status" aria-live="polite"></p>
<h2 class="h3 adm-h" id="keys">Keys in Railway</h2>
<p class="muted adm-note">Every key and secret the site reads from Railway: whether it is set, and whether its service accepts it. Checking makes one harmless read-only request with each key (HTTP 200 means it works); no email is sent and nothing is charged or changed. Values are never shown.</p>
<div class="adm-smoke" data-keys><div class="adm-smoke-btns"><button type="button" class="btn btn-ghost" data-keys-run>Check keys</button></div><div class="adm-keys" data-keys-out aria-live="polite"></div></div>
<h2 class="h3 adm-h" id="setup">Setup checklist <small class="muted" data-setup-left></small></h2>
<p class="muted adm-note">How to connect what isn't on yet. Keys go only into Railway (website service → Variables), never into emails or chats; Railway redeploys the site by itself after a change.</p>
<div class="adm-setup" data-setup></div>
<h2 class="h3 adm-h" id="smoke">Payment smoke test</h2>
<p class="muted adm-note">Checks each connected payment provider end to end without charging anyone or creating an order: the key, the product, a ₹1 payment page made and closed again, and (Stripe) that the webhook comes back with the right signature. Takes up to half a minute.</p>
<div class="adm-smoke" data-smoke><p class="muted" data-smoke-none hidden>No payment keys are set in Railway yet, so there is nothing to test.</p><div class="adm-smoke-btns" data-smoke-btns></div><div data-smoke-out aria-live="polite"></div></div>
<h2 class="h3 adm-h">Prices</h2>
<form class="adm-form" data-set-prices novalidate><div data-price-fields></div>
<h2 class="h3 adm-h">Shop terms</h2>
<label class="adm-label">Working days to dispatch an order<input class="adm-input" name="shipDays" type="number" min="1" max="60"></label>
<label class="adm-label">Days after delivery to report damage<input class="adm-input" name="returnDays" type="number" min="1" max="60"></label>
<p class="muted adm-note">These two numbers appear in the <a href="/shop/terms">shop terms</a> buyers agree to.</p>
<button class="btn btn-primary" type="submit">Save prices and terms</button><p class="form-status" role="status" aria-live="polite"></p></form>
<h2 class="h3 adm-h" id="book-distribution">Book distribution</h2>
<p class="muted">Manage Amazon links by marketplace and format. The existing Indian print links stay available.</p>
<p class="form-status" data-market-storage role="status"></p>
<form class="adm-form" data-market-admin hidden>
<div class="adm-label"><label for="market-admin-country">Marketplace</label>
<select id="market-admin-country" class="adm-input" name="market">${Object.entries(markets).map(([id, market]) =>
  `<option value="${id}" data-host="${market.host}" data-currency="${market.currency}" data-formats="${(market.formats || Object.keys(formats)).join(' ')}">${market.name}</option>`).join('')}</select></div>
<div class="adm-label"><label for="market-admin-format">Format</label>
<select id="market-admin-format" class="adm-input" name="format">${Object.entries(formats).map(([id, name]) => `<option value="${id}">${name}</option>`).join('')}</select></div>
<p class="muted" data-market-current></p>
<label class="adm-label">Amazon ASIN<input class="adm-input" name="asin" required pattern="[A-Za-z0-9]{10}" maxlength="10" spellcheck="false"></label>
<a data-market-preview hidden rel="noopener" target="_blank">Preview Amazon product page</a>
<label class="adm-label">KDP ISBN-13 (optional)<input class="adm-input" name="isbn" inputmode="numeric" maxlength="13"></label>
<label class="adm-label"><span data-market-currency>Verified local price (optional)</span><input class="adm-input" name="price" type="number" min="0.01" max="100000" step="0.01"></label>
<label class="adm-label">First day to show (optional)<input class="adm-input" name="starts" type="date"></label>
<label class="adm-label">First day to hide (optional)<input class="adm-input" name="ends" type="date"></label>
<p class="muted">Availability dates use India time. Amazon India Kindle links retire automatically on 27 February 2027.</p>
<label class="adm-check" data-india-kindle hidden><input type="checkbox" name="indiaKindle"> I verified that readers with an Indian Kindle account can buy this US listing.</label>
<label class="adm-check"><input type="checkbox" name="review"> Show a review link for this edition.</label>
<label class="adm-check"><input type="checkbox" name="published"> I verified the title, format and buy button for this marketplace. Publish the link.</label>
<button class="btn btn-primary" type="submit">Save marketplace listing</button>
<p class="form-status" role="status"></p>
</form>
<p><a href="${worldwide}" data-market-region-preview>Preview the public buying guide</a></p>
</section>`);
const adminOrders = adminPage('/admin/orders', 'Orders', `<section class="container" data-adm-orders>
<p class="eyebrow">Shop</p><h1 class="h2">Orders</h1>
<p class="shop-preview" data-shop-state hidden></p>
<div class="adm-stats" data-summary></div>
<div class="adm-filters"><label>Status <select data-filter="status"><option value="">All</option>${['pending', 'paid', 'packed', 'shipped', 'delivered', 'cancelled'].map(x => `<option>${x}</option>`).join('')}</select></label>
<label>Edition <select data-filter="product"><option value="">All</option>${SHOP.products.filter(x => x.kind === 'direct' || x.id === 'hardcover').map(x => `<option value="${esc(x.id)}">${esc(x.name)}</option>`).join('')}</select></label>
<a class="btn btn-ghost" href="/api/admin/orders.csv" download>Download CSV</a></div>
<div class="adm-table-wrap"><table class="adm-table adm-click" data-orders><thead><tr><th>Date</th><th>Order</th><th>Edition</th><th>Qty</th><th>Customer</th><th>City</th><th>Total</th><th>Status</th></tr></thead><tbody></tbody></table></div>
<dialog class="adm-dialog" data-order-dialog><div class="adm-dialog-in" data-order-detail></div></dialog>
</section>`);
const adminPartners = adminPage('/admin/partners', 'Partners', `<section class="container" data-adm-partners>
<p class="eyebrow">Programme</p><h1 class="h2">Partners</h1>
<p class="muted" data-capacity role="status"></p>
<p class="muted">Approve an application or invite a partner. Commission applies to verified net royalties from retailers and discounted product sales on this site. Discounts apply only to direct orders.</p>
<details class="adm-panel"><summary>Reconcile retailer sales</summary>
<p>Paste up to 50 comma-separated rows without a header. Use a stable report line ID, never customer details. Each row needs the retailer (amazon, flipkart, ziffybees or kindle), partner code, reference, copies, total net royalty in rupees and status. To reverse a row, repeat its original values with refunded as the status.</p>
<form class="adm-form" data-retail-import>
<label class="adm-label">Verified report rows<textarea class="adm-input" name="rows" rows="5" required maxlength="6000" placeholder="amazon,READS10,REPORT-001,2,100.00,verified"></textarea></label>
<label class="adm-check"><input type="checkbox" name="confirmed" required> I checked attribution and royalties against the report and excluded self-orders.</label>
<button class="btn btn-primary" type="submit">Import report</button><p class="form-status" role="status"></p>
</form><div data-retail-summary></div></details>
<details class="adm-panel" data-new-partner open><summary>Add a partner</summary>
<form class="adm-form" data-partner-form novalidate>
<label class="adm-label">Name<input class="adm-input" name="name" required maxlength="100"></label>
<label class="adm-label">Email<input class="adm-input" name="email" type="email" required maxlength="254"></label>
<label class="adm-label">Handle <span class="muted">(optional)</span><input class="adm-input" name="handle" maxlength="100" placeholder="@name"></label>
<label class="adm-label">First code <span class="muted">(optional)</span><input class="adm-input" name="code" maxlength="16" placeholder="NAME10"></label>
<label class="adm-label">Buyer discount %<input class="adm-input" name="discount_pct" type="number" min="0" max="${SHOP.partners.maxDiscountPct}" value="${SHOP.partners.defaultDiscountPct}"></label>
<label class="adm-label">Commission %<input class="adm-input" name="commission_pct" type="number" min="0" max="50" value="${SHOP.partners.defaultCommissionPct}"></label>
<input type="hidden" name="application">
<label class="adm-check"><input type="checkbox" name="invite" checked> Email them an invitation</label>
<button class="btn btn-primary" type="submit">Add partner</button><p class="form-status" role="status" aria-live="polite"></p>
</form></details>
<h2 class="h3 adm-h">Partners</h2>
<div class="adm-table-wrap"><table class="adm-table" data-partners><thead><tr><th>Partner</th><th>Codes</th><th>Discount</th><th>Commission</th><th>Clicks</th><th>Orders</th><th>Sales</th><th>Payable</th><th></th></tr></thead><tbody></tbody></table></div>
<details class="adm-panel"><summary>Record a payout</summary>
<form class="adm-form" data-payout-form novalidate>
<label class="adm-label">Payout type<select class="adm-input" name="ledger"><option value="direct">Direct orders</option><option value="retail">Verified retailer sales</option></select></label>
<label class="adm-label"><span id="payout-partner-label">Partner</span><select class="adm-input" name="partner_id" aria-labelledby="payout-partner-label" data-partner-select></select></label>
<button class="btn btn-ghost" type="button" data-show-destination disabled>View payment details</button>
<label class="adm-label">Amount (₹)<input class="adm-input" name="amount" type="number" min="1" step="0.01"></label>
<label class="adm-label">Note<input class="adm-input" name="note" maxlength="200" placeholder="UPI ref, date…"></label>
<button class="btn btn-primary" type="submit">Record payout</button><p class="form-status" role="status" aria-live="polite"></p>
</form></details>
<dialog class="adm-dialog" aria-labelledby="payout-destination-title" data-payout-dialog><div class="adm-dialog-in"><div class="adm-dialog-head">
<h2 class="h3" id="payout-destination-title">Payment details</h2><form method="dialog"><button class="btn btn-ghost" type="submit">Close</button></form>
</div><p class="muted" data-payout-destination aria-live="polite"></p></div></dialog>
<details class="adm-panel"><summary>Make a general code</summary>
<form class="adm-form" data-coupon-form novalidate>
<label class="adm-label">Code<input class="adm-input" name="code" maxlength="16" placeholder="LAUNCH15"></label>
<label class="adm-label">Discount %<input class="adm-input" name="pct" type="number" min="1" max="100"></label>
<label class="adm-label">Max uses <span class="muted">(optional)</span><input class="adm-input" name="max_uses" type="number" min="1"></label>
<label class="adm-label">Expires <span class="muted">(optional)</span><input class="adm-input" name="expires" type="date"></label>
<button class="btn btn-primary" type="submit">Create code</button><p class="form-status" role="status" aria-live="polite"></p>
</form></details>
<h2 class="h3 adm-h">All codes</h2>
<div class="adm-table-wrap"><table class="adm-table" data-coupons><thead><tr><th>Code</th><th>Partner</th><th>Discount</th><th>Limit</th><th>Expires</th><th></th></tr></thead><tbody></tbody></table></div>
<h2 class="h3 adm-h">Applications</h2>
<div data-applications class="muted">None yet.</div>
</section>`);
// A signature-specific version avoids reusing an image cached with the site's old embedding policy.
const signaturePhoto = f => `${URL0}/assets/img/${f}?v=mail-${iv(f)}`;
const sigDefaults = {
  name: P.name, email: P.email, website: URL0.replace(/^https?:\/\//, ''), bookTitle: B.title, bookUrl: URL0 + '/book', release: REL,
  photos: { author: signaturePhoto('email-signature.jpg'), book: signaturePhoto('book-cover.jpg') },
  links: { instagram: P.links.instagram, linkedin: P.links.linkedin, facebook: P.links.facebook || '', github: P.links.github }
};
const adminSignature = adminPage('/admin/signature', 'Email signature', `<section class="container">
<p class="eyebrow">Tool</p><h1 class="h2">Email signature</h1>
<p class="muted">Change anything on the left; the preview updates as you type. Then press <strong>Copy signature</strong> and paste it into Gmail: Settings → See all settings → General → Signature.</p>
<div class="adm-sig" data-sig>
<form class="adm-sig-form" data-sig-form>
<fieldset><legend>Start from</legend><div class="adm-row"><button type="button" class="btn btn-ghost" data-preset="author">Author</button><button type="button" class="btn btn-ghost" data-preset="developer">Developer</button></div></fieldset>
<fieldset><legend>Text</legend>
<label class="adm-label">Name<input class="adm-input" name="name" maxlength="80"></label>
<label class="adm-label">First line<input class="adm-input" name="line1" maxlength="120"></label>
<label class="adm-label">Italic part of the first line (optional)<input class="adm-input" name="line1i" maxlength="120"></label>
<label class="adm-label">Second line (optional)<input class="adm-input" name="line2" maxlength="120"></label>
<label class="adm-label">Quote (optional)<input class="adm-input" name="quote" maxlength="140"></label>
</fieldset>
<fieldset><legend>Contact</legend>
<label class="adm-label">Website<input class="adm-input" name="website" maxlength="120"></label>
<label class="adm-label">Email<input class="adm-input" name="email" type="email" maxlength="254"></label>
<label class="adm-label">Phone (optional)<input class="adm-input" name="phone" type="tel" maxlength="40"></label>
</fieldset>
<fieldset><legend>Picture</legend><div class="adm-row">
<label class="adm-radio"><input type="radio" name="photo" value="author"> My photo</label>
<label class="adm-radio"><input type="radio" name="photo" value="book"> Book cover</label>
<label class="adm-radio"><input type="radio" name="photo" value="none"> None</label></div></fieldset>
<fieldset><legend>Links</legend>
<label class="adm-check"><input type="checkbox" name="l_instagram"> Instagram</label>
<label class="adm-check"><input type="checkbox" name="l_linkedin"> LinkedIn</label>
<label class="adm-check"><input type="checkbox" name="l_facebook"> Facebook</label>
<label class="adm-check"><input type="checkbox" name="l_github"> GitHub</label>
<label class="adm-check"><input type="checkbox" name="l_book"> The book</label>
</fieldset>
<fieldset><legend>Colour</legend><div class="adm-row">
<label class="adm-radio"><input type="radio" name="theme" value="gold"> Gold (author)</label>
<label class="adm-radio"><input type="radio" name="theme" value="teal"> Teal (developer)</label></div></fieldset>
</form>
<div class="adm-sig-out">
<p class="adm-label">Preview</p>
<div class="adm-preview" data-sig-preview></div>
<div class="adm-row"><button type="button" class="btn btn-primary" data-copy="rich">Copy signature</button><button type="button" class="btn btn-ghost" data-copy="html">Copy HTML code</button><button type="button" class="btn btn-ghost" data-reset>Reset</button></div>
<p class="form-status" role="status" aria-live="polite" data-sig-status></p>
</div></div>
<script type="application/json" id="sig-defaults">${JSON.stringify(sigDefaults).replace(/</g, '\\u003c')}</script>
</section>`);
/* ---------------- write ---------------- */
function writeAll() {
  fs.rmSync(OUT, { recursive: true, force: true });
  const routes = [['/', home], ['/book', bookPage], ...(worldwidePage ? [[worldwide, worldwidePage]] : []), ['/book/discussion', discussion], [readerThankYouRoute, readerThankYouPage], ...appPages.routes, ...films.routes, ['/about', aboutPage], ['/journey', journeyPage], ['/quotes', quotesPage], ...quotePages, ['/journal', journalPage], ['/read', readPage], ['/events', eventsPage], ['/press', pressPage], ['/privacy', privacyPage], ['/subscribed', subscribedPage], ['/preferences', preferencesPage], ['/contact', contactPage('author')], ['/developer', devPage], ['/developer/contact', contactPage('developer')], ...(researchPage ? [['/developer/research', researchPage]] : []), ...(mediaPage ? [['/developer/media', mediaPage]] : []), ...postPages, ...projectPages];
  for (const [r, html] of routes) {
    const f = r === '/' ? path.join(OUT, 'index.html') : path.join(OUT, r, 'index.html');
    fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, html);
  }
  fs.writeFileSync(path.join(OUT, '404.html'), notFound);
  fs.mkdirSync(path.join(OUT, '.admin'));
  for (const [f, html] of [['login', adminLogin], ['index', adminHome], ['signature', adminSignature],
    ['buy', buyPage], ['collectors', collectorsPage], ['order', orderPage], ['partners-apply', applyPage], ['terms', termsPage], ['partner', partnerDash], ['orders', adminOrders], ['settings', adminSettings], ['partners', adminPartners]]) fs.writeFileSync(path.join(OUT, '.admin', f + '.html'), html);
  fs.mkdirSync(path.join(OUT, '.apps'));
  fs.writeFileSync(path.join(OUT, '.apps', 'dearyou-signup.html'), appPages.releasePage);
  fs.cpSync(path.join(ROOT, 'assets'), path.join(OUT, 'assets'), { recursive: true });
  if (A.posthogKey) fs.writeFileSync(path.join(OUT, 'assets/ph.js'), `!function(t,e){var o,n,p,r;e.__SV||(window.posthog=e,e._i=[],e.init=function(i,s,a){function g(t,e){var o=e.split(".");2==o.length&&(t=t[o[0]],e=o[1]),t[e]=function(){t.push([e].concat(Array.prototype.slice.call(arguments,0)))}}(p=t.createElement("script")).type="text/javascript",p.async=!0,p.src=s.api_host+"/static/array.js",(r=t.getElementsByTagName("script")[0]).parentNode.insertBefore(p,r);var u=e;for(void 0!==a?u=e[a]=[]:a="posthog",u.people=u.people||[],n="capture identify reset register".split(" "),o=0;o<n.length;o++)g(u,n[o]);e._i.push([i,s,a])},e.__SV=1)}(document,window.posthog||[]);posthog.init(${JSON.stringify(A.posthogKey)},{api_host:${JSON.stringify(A.posthogHost)},persistence:'memory',autocapture:false});`);
  // Public shop pages are served from .admin but have public canonical URLs.
  const indexable = [...routes.map(([r]) => r), '/book/buy', '/book/collectors-edition', '/partners']
    .filter(r => pageMeta.has(r) && !pageMeta.get(r).noindex);
  // route list for tests and QA, written inside the output (a dotfile, which the server never serves)
  fs.writeFileSync(path.join(OUT, '.routes.json'), JSON.stringify(routes.map(([r]) => ({ route: r, ...pageMeta.get(r) })), null, 1));
  fs.writeFileSync(path.join(OUT, 'sitemap.xml'), `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:video="http://www.google.com/schemas/sitemap-video/1.1">\n${indexable.map(r => `  <url><loc>${esc(URL0 + r)}</loc>${films.sitemapVideos.get(r) || ''}</url>`).join('\n')}\n</urlset>\n`);
  // llms.txt: a plain-Markdown summary for AI assistants, generated from the same content files
  {
    const P = pj.projects, groups = pj.groups, L = site.person.links;
    const live = B.retailers.filter(r => r.url), ev = site.events;
    const whereToBuy = live.length ? live.map(r => `[${r.name}](${r.url})`).join(', ') : staticCatalog.kdp.length ? `[Verified Amazon editions by country](${URL0}${worldwide})` : `${B.retailers.map(r => r.name).join(', ')} (links will be added at launch)`;
    const projLine = x => {
      const page = x.featured ? `${URL0}/developer/projects/${x.slug}` : (x.repo || '');
      return `- ${page ? `[${x.name}](${page})` : x.name} (${x.kind}): ${x.summary}`;
    };
    const bookFacts = `- Title: ${B.title}
- Tagline: ${B.tagline}
- One line: ${B.subtitleLine}
- Genre: ${B.genre}${B.edition ? `\n- Edition: ${B.edition}` : ''}
- Length: ${B.pages ? `${B.pages} pages` : 'not yet announced'}
- Publisher: ${B.publisher}
- Release: ${REL}${B.releaseConfirmed ? '' : ' (exact date not yet confirmed)'}
${editions.map(e => `- ${e.name} · ISBN ${e.isbn}${e.price ? ' · ₹' + e.price : ''}${e.published && B.launchConfirmed ? ' · ' + e.published : ''}${e.stores.length || B.launchConfirmed ? '' : ' · coming soon'}`).join('\n')}
- Where to buy: ${whereToBuy}
- Book page: ${URL0}/book
${B.launchConfirmed ? `- [Worldwide buying guide](${URL0}${worldwide})\n` : ''}- Store prices and delivery depend on the marketplace.
- [हिन्दी फ़िल्में](${URL0}/films#hindi)
- [Watch and share short films](${URL0}/films)

### Synopsis (from the back cover)

When eight-year-old Aarav is told that boys shouldn't cry, he asks his father why. His father answers with the story of Aayan, a college friend who always had a joke ready and seemed to carry happiness wherever he went, yet hid a pain nobody truly understood. As friendship deepens and love enters his life, the truth behind Aayan's smile slowly emerges. Set among Indian friendships and the Himalayas, it is a story about love, loss, healing, and the courage to feel.

The full text of the book is not published online.${chapterLive ? ` The first chapter is free to read at ${URL0}/read.` : ''}
${ev.length ? `\n### Events\n\n${ev.map(e => `- ${e.name}, ${e.location}, ${e.dateDisplay}: ${e.description}${e.authorAttending ? '' : ' The author\'s attendance has not been announced.'}`).join('\n')}\n` : ''}
`;
    const projects = groups.map(g => { const items = P.filter(x => x.group === g.id); return items.length ? `### ${g.title}\n\n${items.map(projLine).join('\n')}` : ''; }).filter(Boolean).join('\n\n');
    const md = `# Aakash Priyadarshi

> Author of the debut novella *${B.title}* (${B.publisher}, ${REL_SHORT}) and an AI engineer and full-stack developer. Born in Patna, Bihar, India. ${site.person.locationLine}.

Public facts and sources for aakashpriyadarshi.com. Release dates, availability and retailer links may change.

## Markdown pages

- [Book details](${URL0}/book.md): ${B.pages} pages. ${prices}. ${editions.map(e => e.name + ' ISBN ' + e.isbn).join(', ')}. ${whereToBuy}.
${chapterLive ? `- [Chapter One](${URL0}/read.md): The free preview from the publisher's final edition.\n` : ''}- [Developer portfolio](${URL0}/developer.md): Public projects and links.
- [Short films](${URL0}/films.md): English and Hindi short films, teasers and the reader’s cut. [हिन्दी फ़िल्में](${URL0}/films#hindi).
- [Sitemap](${URL0}/sitemap.xml): Index of public website pages.

## The book

${bookFacts}
${marketMarkdown}
## About the author

Aakash Priyadarshi was born in Patna, Bihar. He began writing his first book in 2016 while studying engineering at Galgotias College. His writing draws on Indian culture, Buddhist philosophy, compassion and human psychology. He completed an MSc in Computer Science at the University of Liverpool in 2024 and has taught computer science in the United Kingdom. He works as a full-stack engineer and AI researcher, building production software and systems that check AI work, such as evaluation environments, deterministic verifiers and agents.

- About: ${URL0}/about
- Thoughts Across the Years (his original short reflections, 2018–2023): ${URL0}/quotes
- Press and media kit: ${URL0}/press
- Developer portfolio: ${URL0}/developer
- Contact: ${URL0}/contact (email: author@aakashpriyadarshi.com)

## Software projects

${projects}

## Links

${[['GitHub', L.github], ['LinkedIn', L.linkedin], ['Instagram', L.instagram], ['Facebook', L.facebook], ['Linktree', L.linktree], ['Amazon author profile', L.amazonAuthor], ['Google Scholar', L.scholar], ['LeetCode', L.leetcode], ['Kaggle', L.kaggle], ['Goodreads', L.goodreads]].filter(x => x[1]).map(([n, u]) => `- [${n}](${u})`).join('\n')}

## Optional

- [Sitemap](${URL0}/sitemap.xml)
${posts.some(p => !p.draft) ? `- [Journal](${URL0}/journal)\n` : ''}
- [Events](${URL0}/events)
`;
    fs.writeFileSync(path.join(OUT, 'llms.txt'), md);
    fs.writeFileSync(path.join(OUT, markdownAlternates.get('/')), md);
    fs.writeFileSync(path.join(OUT, markdownAlternates.get('/book')), `# ${B.title}\n\nThe debut novella by ${site.person.name}. [Book page](${URL0}/book).${L.amazonAuthor ? ` [Amazon author profile](${L.amazonAuthor}).` : ''}\n\n${bookFacts}${marketMarkdown}`);
    if (worldwidePage) fs.writeFileSync(path.join(OUT, markdownAlternates.get(worldwide)), `# ${worldwideTitle}\n\n${markListings}\n\n${marketplaceMarkdown(staticCatalog)}${endListings}\n`);
    fs.writeFileSync(path.join(OUT, markdownAlternates.get('/films')), `# Stories Beyond the Pages\n\nShort films by ${site.person.name} inspired by *[${B.title}](${URL0}/book)*.\n\n${films.markdown}\n`);
    fs.writeFileSync(path.join(OUT, markdownAlternates.get('/developer')), `# ${site.person.name} — Developer portfolio\n\n[Portfolio and experience](${URL0}/developer) · [Research](${URL0}/developer/research)\n\n[Google Scholar](${L.scholar}) · [LeetCode](${L.leetcode})\n\n## Public projects\n\n${projects}\n`);
    if (chapterLive) fs.writeFileSync(path.join(OUT, markdownAlternates.get('/read')), `# ${B.excerpt.title}\n\nFrom *${B.title}* by ${site.person.name}. [Book page](${URL0}/book) · [Web reader](${URL0}/read)\n\n${excerptText.trim()}\n`);
  }
  fs.writeFileSync(path.join(OUT, 'robots.txt'), `User-agent: *\nAllow: /\nDisallow: /api/\nDisallow: /admin\nDisallow: /login\nDisallow: /book/order\nDisallow: /r/\n\nSitemap: ${URL0}/sitemap.xml\n`);
  if (PREVIEW_DRAFTS) console.log('DRAFT PREVIEW BUILD: never deploy this dist');
  // RSS 2.0 feed of published essays (drafts and scheduled essays are never included)
  const pub = posts.filter(p => !p.draft);
  const x = s => String(s).replace(/[<>&'"]/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' }[c]));
  fs.mkdirSync(path.join(OUT, 'journal'), { recursive: true });
  fs.writeFileSync(path.join(OUT, 'journal', 'feed.xml'), `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom" xmlns:content="http://purl.org/rss/1.0/modules/content/">
<channel>
<title>Aakash Priyadarshi — Journal</title>
<link>${URL0}/journal</link>
<atom:link href="${URL0}/journal/feed.xml" rel="self" type="application/rss+xml"/>
<description>Essays on writing, feeling, kindness and building things.</description>
<language>en-gb</language>
${pub.length ? `<lastBuildDate>${new Date(pub[0].meta.updated || pub[0].meta.date).toUTCString()}</lastBuildDate>` : ''}
${pub.map(p => `<item>
<title>${x(p.meta.title)}</title>
<link>${URL0}/journal/${p.meta.slug}</link>
<guid isPermaLink="true">${URL0}/journal/${p.meta.slug}</guid>
<pubDate>${new Date(p.meta.date + 'T06:00:00Z').toUTCString()}</pubDate>
<description>${x(p.meta.summary || '')}</description>
${p.meta.category ? `<category>${x(p.meta.category)}</category>` : ''}
<content:encoded><![CDATA[${md(p.body).replace(/]]>/g, ']]]]><![CDATA[>')}]]></content:encoded>
</item>`).join('\n')}
</channel>
</rss>
`);
  // Next scheduled publication date: the server rebuilds the site on that day (dotfile: never served)
  fs.writeFileSync(path.join(OUT, '.schedule.json'), JSON.stringify({ builtFor: NOW_DAY, next: PREVIEW_DRAFTS ? null : scheduled[0] || null }));
  fs.writeFileSync(path.join(OUT, 'site.webmanifest'), JSON.stringify({ name: 'Aakash Priyadarshi', short_name: 'Aakash P.', start_url: '/', display: 'browser', background_color: '#12141C', theme_color: '#12141C', icons: [180, 512].map(size => ({ src: brandAsset(`icon-${size}.png`), sizes: `${size}x${size}`, type: 'image/png' })) }));
  console.log(`built ${routes.length} pages + 404 → ${path.relative(process.cwd(), OUT) || OUT}`);
}
writeAll();
