// Static site builder for aakashpriyadarshi.com. No dependencies: `node src/build.mjs` writes ./dist.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const OUT = path.join(ROOT, 'dist');
const site = JSON.parse(fs.readFileSync(path.join(ROOT, 'content/site.json'), 'utf8'));
const pj = JSON.parse(fs.readFileSync(path.join(ROOT, 'content/projects.json'), 'utf8'));
const B = site.book, P = site.person, URL0 = site.siteUrl.replace(/\/$/, '');
const TODAY = new Date().toISOString().slice(0, 10);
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
const imgV = {}; const iv = f => imgV[f] || (imgV[f] = crypto.createHash('sha1').update(fs.readFileSync(path.join(ROOT, 'assets/img', f))).digest('hex').slice(0, 8));
const pic = (name, alt, { w, h, cls = '', eager = false, sizes = '' } = {}) =>
  `<picture><source srcset="/assets/img/${name}.webp?v=${iv(name + '.webp')}" type="image/webp"><img src="/assets/img/${name}.jpg?v=${iv(name + '.jpg')}" alt="${esc(alt)}"${w ? ` width="${w}" height="${h}"` : ''}${cls ? ` class="${cls}"` : ''} ${eager ? 'fetchpriority="high"' : 'loading="lazy"'} decoding="async"${sizes ? ` sizes="${sizes}"` : ''}></picture>`;
const icon = {
  ig: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="5"/><circle cx="12" cy="12" r="4"/><circle cx="17.5" cy="6.5" r="1" fill="currentColor" stroke="none"/></svg>',
  li: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="3"/><path d="M8 10v7M8 7v.01M12 17v-4a2 2 0 0 1 4 0v4M12 10v7"/></svg>',
  menu: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h16"/></svg>'
};
const book3d = (alt) => `<div class="book3d in d2" data-book3d>
<div class="b3-float"><button type="button" class="b3" aria-label="Turn the book over to see the back cover" aria-pressed="false">
<span class="b3-face b3-front">${pic('book-cover', alt, { w: 640, h: 906, eager: true })}<span class="b3-glare" aria-hidden="true"></span></span>
<span class="b3-spine" aria-hidden="true"><span>${esc(B.title)}</span></span>
<span class="b3-pages" aria-hidden="true"></span>
<span class="b3-face b3-back">${pic('book-back', `Back cover of ${B.title}: the blurb and a short note about the author`, { w: 640, h: 906 })}</span>
</button></div>
<div class="b3-shadow" aria-hidden="true"></div>
<p class="b3-hint" aria-hidden="true"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 1 1-3-6.7L21 8"/><path d="M21 3v5h-5"/></svg><span>Drag or tap to turn the book</span></p>
</div>`;
const retailersLive = B.retailers.filter(r => r.url);
const eventsUp = site.events;

/* ---------------- analytics snippets (only when configured) ---------------- */
const A = site.analytics || {};
let analytics = '';
if (A.cloudflareBeaconToken) analytics += `<script defer src="https://static.cloudflareinsights.com/beacon.min.js" data-cf-beacon='${JSON.stringify({ token: A.cloudflareBeaconToken })}'></script>`;
if (A.ga4Id) analytics += `<script async src="https://www.googletagmanager.com/gtag/js?id=${esc(A.ga4Id)}"></script><script src="/assets/ga.js"></script>`;
if (A.posthogKey) analytics += `<script src="/assets/ph.js" defer></script>`;

/* ---------------- layout ---------------- */
const NAV = {
  author: [['/', 'Home'], ['/book', 'The book'], ['/about', 'About'], ['/journal', 'Journal'], ['/events', 'Events'], ['/contact', 'Contact']],
  developer: [['/developer#about', './about'], ['/developer#projects', './projects'], ['/developer#experience', './experience'], ['/developer#articles', './articles']]
};
function header(mode, current) {
  const links = NAV[mode].map(([href, label]) => `<a href="${href}"${href === current ? ' aria-current="page"' : ''}>${label}</a>`).join('');
  const cta = mode === 'author' ? `<a class="cta" href="/#newsletter">Get updates</a>` : `<a class="cta" href="/developer/contact"${current === '/developer/contact' ? ' aria-current="page"' : ''}>./contact</a>`;
  return `<header class="site-header"><div class="container"><nav class="nav" aria-label="Main">
<a class="brand" href="${mode === 'author' ? '/' : '/developer'}">Aakash Priyadarshi</a>
<div class="mode-switch" role="group" aria-label="Choose a side of the site"><a href="/" data-mode-link="author" aria-current="${mode === 'author'}">Author</a><a href="/developer" data-mode-link="developer" aria-current="${mode === 'developer'}">Developer</a></div>
<button class="menu-btn" type="button" aria-expanded="false" aria-controls="nav-links" aria-label="Open menu">${icon.menu}</button>
<div class="nav-links" id="nav-links">${links}${cta}</div>
</nav></div><div class="progress" aria-hidden="true"></div></header>`;
}
function footer(mode) {
  const L = P.links;
  return `<footer class="site-footer"><div class="container">
<p style="margin:0">© ${new Date().getFullYear()} ${esc(P.name)} · ${esc(P.locationLine)}</p>
<nav aria-label="Footer"><a href="${mode === 'author' ? '/contact' : '/developer/contact'}">Contact</a>${mode === 'author' ? '<a href="/press">Press</a>' : '<a href="/">Author side</a>'}<a href="/privacy">Privacy</a><a href="${L.instagram}">Instagram</a><a href="${L.linkedin}">LinkedIn</a><a href="${L.github}">GitHub</a><a href="mailto:${P.email}">Email</a></nav>
</div></footer>`;
}
function page({ mode = 'author', title, desc, route, og = mode === 'author' ? 'og-book.jpg' : 'og-developer.jpg', jsonld = [], body, current, noindex = false, bare = false, head = '' }) {
  const canonical = URL0 + (route === '/' ? '/' : route);
  const ld = jsonld.map(j => `<script type="application/ld+json">${JSON.stringify(j).replace(/</g, '\\u003c')}</script>`).join('\n');
  return `<!doctype html>
<html lang="en" data-mode="${mode}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(desc)}">
<link rel="canonical" href="${canonical}">
${noindex ? '<meta name="robots" content="noindex">' : ''}
<meta name="theme-color" content="${mode === 'author' ? '#12141C' : '#0B0F14'}">
<meta property="og:type" content="${route.startsWith('/journal/') ? 'article' : route === '/book' ? 'book' : 'website'}">
<meta property="og:site_name" content="Aakash Priyadarshi">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(desc)}">
<meta property="og:url" content="${canonical}">
<meta property="og:image" content="${URL0}/assets/img/${og}">
<meta property="og:image:width" content="1200"><meta property="og:image:height" content="630">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${esc(title)}"><meta name="twitter:description" content="${esc(desc)}"><meta name="twitter:image" content="${URL0}/assets/img/${og}">
${A.turnstileSiteKey ? `<meta name="turnstile-sitekey" content="${esc(A.turnstileSiteKey)}">` : ''}
${A.googleSiteVerification ? `<meta name="google-site-verification" content="${esc(A.googleSiteVerification)}">` : ''}
<link rel="icon" href="/assets/img/favicon.svg" type="image/svg+xml"><link rel="icon" href="/assets/img/icon-32.png" sizes="32x32"><link rel="apple-touch-icon" href="/assets/img/icon-180.png"><link rel="manifest" href="/site.webmanifest">
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Fraunces:ital,opsz,wght@0,9..144,400;0,9..144,600;1,9..144,400&family=Inter:wght@400;500;600&family=Space+Grotesk:wght@500;700&family=JetBrains+Mono:wght@400;600&display=swap">
<link rel="stylesheet" href="/assets/site.css?v=${ASSET_V}">
${head}
${ld}
<script src="/assets/site.js?v=${ASSET_V}" defer></script>
${analytics}
</head>
<body>
<a class="skip" href="#main">Skip to content</a>
${bare ? '' : header(mode, current)}
<main id="main">
${body}
</main>
${bare ? '' : footer(mode)}
</body>
</html>`;
}

/* ---------------- shared components ---------------- */
const INTERESTS = [['book_launch', 'Book launches'], ['author_updates', 'Author updates'], ['events', 'Events'], ['signed_copies', 'Signed copies'], ['technical_articles', 'Technical articles']];
function signup({ id, choose = ['book_launch', 'author_updates', 'events'], checked = ['book_launch'], hidden = [], button = 'Notify me', names = false }) {
  const opts = INTERESTS.filter(([k]) => choose.includes(k)).map(([k, l]) => `<label class="check"><input type="checkbox" name="interest" value="${k}"${checked.includes(k) ? ' checked' : ''}> ${l}</label>`).join('');
  return `<form class="signup" data-signup="${id}" novalidate>
<div class="fields">
${names ? `<label class="sr-only" for="${id}-name">First name (optional)</label><input id="${id}-name" type="text" name="first_name" autocomplete="given-name" placeholder="First name (optional)" maxlength="60">` : ''}
<label class="sr-only" for="${id}-email">Email address</label><input id="${id}-email" type="email" name="email" autocomplete="email" inputmode="email" placeholder="you@example.com" required maxlength="254">
<button class="btn btn-primary btn-submit" type="submit"><span class="spinner" aria-hidden="true"></span>${esc(button)}</button>
</div>
${opts ? `<fieldset><legend>What would you like to hear about?</legend>${opts}</fieldset>` : ''}
${hidden.map(h => `<input type="hidden" name="interest" value="${h}">`).join('')}
<div class="ts-slot" data-action="subscribe"></div>
<label class="consent"><input type="checkbox" name="consent" value="yes" required> <span>I agree to receive emails from Aakash Priyadarshi. You'll get a confirmation email first, and you can unsubscribe at any time. See the <a href="/privacy">privacy policy</a>.</span></label>
<div class="hp" aria-hidden="true"><label>Leave this empty <input type="text" name="website" tabindex="-1" autocomplete="off"></label></div>
<p class="form-status" role="status" aria-live="polite"></p>
</form>`;
}
const marqueeFacts = () => {
  const f = [`Coming ${B.releaseDisplay}`, ...B.retailers.map(r => r.name), ...eventsUp.map(e => `${e.name} · ${e.dateDisplay}`), `A novella · ${B.pages} pages`, B.edition].filter(Boolean);
  const items = f.concat(f).map(t => `<p>${esc(t)}<span aria-hidden="true">✦</span></p>`).join('');
  return `<section class="marquee-wrap" aria-label="Release highlights"><div class="marquee">${items}</div><p class="sr-only">${f.map(esc).join('. ')}</p></section>`;
};
function retailerButtons() {
  if (retailersLive.length) return retailersLive.map((r, i) => `<a class="btn ${i ? 'btn-ghost' : 'btn-primary'}" href="${esc(r.url)}" rel="noopener" data-track="retailer_click" data-label="${esc(r.name)}">Buy on ${esc(r.name)}</a>`).join('');
  return `<a class="btn btn-primary" href="#newsletter" data-track="notify_click" data-label="retailer-pending">Notify me when it's on ${esc(B.retailers.map(r => r.name).filter(n => n !== 'Kindle').join(' & '))}</a>`;
}
const eventCard = e => `<div class="event-card"><p class="event-date">${esc(e.dateDisplay.split(' ')[0].slice(0, 3))}<small>${esc(e.dateDisplay.split(' ').slice(-1)[0])}</small></p><p style="margin:0;font-size:15px"><strong>${esc(e.name)}</strong>${e.location ? ` · ${esc(e.location)}` : ''}<br><span class="muted">${esc(e.description)}${e.authorAttending ? '' : ''}</span></p></div>`;
const FAQ = [
  ['When does the book come out?', `The release is planned for ${B.releaseDisplay.toLowerCase()}. Join the list and you'll hear the moment it's available.`],
  ['Where can I buy it?', retailersLive.length ? `It's available on ${retailersLive.map(r => r.name).join(', ')}.` : `On ${B.retailers.filter(r => r.name !== 'Kindle').map(r => r.name).join(' and ')} once it launches. The links will appear here on launch day.`],
  ['What kind of book is it?', `A short literary novella, ${B.pages} pages, about silence, love, and the courage to heal. You can read it in a weekend.`],
  ['Will there be signed copies?', `Not confirmed yet. If you'd like one, request it on the <a href="/book#signed">book page</a> and you'll be emailed if signed copies become available.`],
  ['Is it available outside India?', `This is the international edition. Availability in each country will be confirmed at launch; join the list to be told when it's out where you live.`]
];
const faqHtml = FAQ.map(([q, a]) => `<details class="faq rv"><summary>${esc(q)}<span class="plus" aria-hidden="true">+</span></summary><p>${a}</p></details>`).join('');

/* ---------------- structured data ---------------- */
const personLD = {
  '@context': 'https://schema.org', '@type': 'Person', '@id': URL0 + '/#person', name: P.name, url: URL0 + '/',
  image: URL0 + '/assets/img/author-mountain.jpg', email: 'mailto:' + P.email,
  jobTitle: ['Author', 'Software engineer', 'AI researcher'], birthPlace: { '@type': 'Place', name: P.birthplace },
  alumniOf: { '@type': 'CollegeOrUniversity', name: 'University of Liverpool' },
  sameAs: Object.values(P.links).filter(Boolean),
  knowsAbout: ['Literary fiction', 'Artificial intelligence', 'Reinforcement learning', 'AI agents', 'Model evaluation', 'Full-stack software engineering']
};
const bookLD = {
  '@context': 'https://schema.org', '@type': 'Book', '@id': URL0 + '/book#book', name: B.title, url: URL0 + '/book',
  author: { '@id': URL0 + '/#person', '@type': 'Person', name: P.name }, publisher: { '@type': 'Organization', name: B.publisher },
  image: URL0 + '/assets/img/book-cover.jpg', description: `${B.tagline} ${B.subtitleLine}`, inLanguage: 'en', genre: 'Literary fiction',
  bookEdition: B.edition,
  ...(B.isbn ? { isbn: B.isbn } : {}), ...(B.releaseDateISO ? { datePublished: B.releaseDateISO } : {}),
  ...(retailersLive.length && B.price ? { offers: retailersLive.map(r => ({ '@type': 'Offer', url: r.url, price: B.price.replace(/[^\d.]/g, ''), priceCurrency: /₹|INR/.test(B.price) ? 'INR' : 'USD', availability: 'https://schema.org/InStock' })) } : {})
};
const websiteLD = { '@context': 'https://schema.org', '@type': 'WebSite', name: 'Aakash Priyadarshi', url: URL0 + '/', author: { '@id': URL0 + '/#person' } };

/* ---------------- author pages ---------------- */
const shortBio = `I'm Aakash, a software engineer, AI researcher and entrepreneur, born in Patna, Bihar. I began writing my first book in 2016. My writing is shaped by Indian culture, Buddhist philosophy and a quiet curiosity about the gap between what people show the world and what they carry privately.`;
const aboutPills = (withDev = true) => `<div class="row">
<span class="pw" style="--i:0;animation-delay:.1s"><a class="pill" href="${P.links.instagram}">${icon.ig}Instagram</a></span>
<span class="pw" style="--i:1;animation-delay:.2s"><a class="pill" href="${P.links.linkedin}">${icon.li}LinkedIn</a></span>
${withDev ? `<span class="pw" style="--i:2;animation-delay:.3s"><a class="pill pill-dark" href="/developer" data-mode-link="developer">See my developer side <span class="arr" aria-hidden="true">→</span></a></span>` : ''}
</div>`;
const newsletterBand = (id = 'home') => `<section id="newsletter" class="section-sm"><div class="container"><div class="cta-band grow">
<h2 class="h2" style="max-width:720px">Be the first to read <em>${esc(B.title)}</em></h2>
<p style="margin:0;max-width:560px">Launch news, the book fair, and occasional letters about writing. No spam, ever.</p>
${signup({ id, names: true })}
</div></div></section>`;

const home = page({
  route: '/', current: '/', title: `Aakash Priyadarshi — author of ${B.title}`,
  desc: `${B.title}, the debut novella by Aakash Priyadarshi. ${B.subtitleLine} Coming ${B.releaseDisplay}.`,
  jsonld: [websiteLD, personLD, bookLD],
  body: `
<section id="home" class="container" style="padding-top:88px;padding-bottom:80px"><div class="split">
<div class="stack">
<p class="eyebrow in">Debut novella · Coming ${esc(B.releaseDisplay.replace('Mid-', ''))}</p>
<h1 class="h1">${words('Stories that keep you reading all night.', { load: true, hi: [5, 6], italic: true })}</h1>
<p class="lead in d5" style="max-width:500px">I spend my days building AI systems and my nights writing fiction. My first book is a novella about silence, love, and the courage to heal.</p>
<div class="row in d6"><a class="btn btn-primary" href="/book">Discover the book</a><a class="btn btn-ghost" href="#newsletter">Notify me at launch</a></div>
<div class="row in" style="animation-delay:.84s;gap:14px">${pic('author-smile', 'Aakash smiling', { w: 52, h: 52, cls: '', eager: false }).replace('<img ', '<img style="width:52px;height:52px;border-radius:50%;object-fit:cover;border:2px solid var(--accent)" ')}<p class="muted" style="margin:0;font-size:14px">Written by <strong style="color:var(--fg)">Aakash Priyadarshi</strong></p></div>
</div>
<div class="par" style="position:relative;display:flex;justify-content:center;padding:24px 0"><div class="glow"></div>
${book3d(`Cover of ${B.title} by Aakash Priyadarshi`)}
</div></div></section>
${marqueeFacts()}
<section class="section"><div class="container split">
<div class="opn" style="display:flex;justify-content:center"><a href="/book" style="width:min(320px,78%)" class="cover-hover" aria-label="Read more about the book">${pic('book-cover', '', { w: 640, h: 906, cls: 'cover' })}</a></div>
<div class="stack">
<p class="eyebrow rv">My first book</p>
<h2 class="h2">${words(B.title)}</h2>
<p class="rv italic" style="margin:0;font-family:var(--font-display);font-size:22px;line-height:1.4;color:var(--accent)">${esc(B.tagline)}</p>
<p class="lead rv">He's the one who makes everyone laugh. He spreads happiness wherever he goes and chooses kindness every time, while carrying a pain he has never let anyone see.</p>
<div class="row rv">${retailerButtons()}<a class="btn btn-ghost" href="/book">More about the book</a></div>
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
const bookPage = page({
  route: '/book', current: '/book', title: `${B.title} — a novella by Aakash Priyadarshi`,
  desc: `${B.tagline} ${B.subtitleLine} The debut novella by Aakash Priyadarshi, coming ${B.releaseDisplay} from ${B.publisher}.`,
  jsonld: [bookLD, personLD],
  body: `
<section class="container" style="padding-top:88px;padding-bottom:96px"><div class="split">
<div class="par" style="position:relative;display:flex;justify-content:center"><div class="glow"></div>${book3d(`Cover of ${B.title}`)}</div>
<div class="stack">
<p class="eyebrow in">${esc(B.genre)}</p>
<h1 class="h1">${words(B.title, { load: true })}</h1>
<p class="in d4 italic" style="margin:0;font-family:var(--font-display);font-size:24px;line-height:1.4;color:var(--accent)">${esc(B.tagline)}</p>
<div class="prose in d5">
<p>He's the one who makes everyone laugh. He spreads happiness wherever he goes and chooses kindness every time, while carrying a pain he has never let anyone see.</p>
<p><em>${esc(B.title)}</em> is a novella about silence, love, and the courage to heal. It explores masculinity, friendship, family, grief and emotional suppression, and questions the expectation that men must stay strong no matter what they are going through inside.</p>
</div>
<dl class="facts in d6">
<div><dt>Release</dt><dd>${esc(B.releaseDisplay)}</dd></div>
<div><dt>Length</dt><dd>Novella · ${esc(B.pages)} pages</dd></div>
<div><dt>Edition</dt><dd>${esc(B.edition)}</dd></div>
<div><dt>Publisher</dt><dd>${esc(B.publisher)}</dd></div>
${B.isbn ? `<div><dt>ISBN</dt><dd>${esc(B.isbn)}</dd></div>` : ''}${B.price ? `<div><dt>Price</dt><dd>${esc(B.price)}</dd></div>` : ''}${B.formats.length ? `<div><dt>Formats</dt><dd>${esc(B.formats.join(', '))}</dd></div>` : ''}
</dl>
<div class="row in d6">${retailerButtons()}</div>
</div></div></section>
${marqueeFacts()}
<section class="section"><div class="container">
<div class="head-row"><h2 class="h2">${words('What the story holds')}</h2></div>
<div class="row" style="gap:10px">${themes.map((t, i) => `<span class="chip fly" style="--x:${[-80, 60, -40, 90, -60, 40, -90, 70][i]}px;--y:${80 + (i % 3) * 30}px;--r:${[-8, 6, -4, 9, -6, 4, -9, 7][i]}deg;font-size:16px;padding:10px 18px">${esc(t)}</span>`).join('')}</div>
</div></section>
<section class="section" style="padding-top:0"><div class="container grid">
<div class="panel stack rv"><p class="eyebrow">Read before you buy</p><h2 class="h3" style="font-size:28px">${B.excerpt.enabled ? 'Read the first chapter free' : 'A free excerpt is coming'}</h2>
<p class="muted" style="margin:0">${B.excerpt.enabled ? 'Settle in with the opening pages, in a quiet reader with adjustable text and light, sepia or dark modes.' : 'An excerpt from the book will be published here once it is approved. Join the list to be told when it is ready.'}</p>
<div class="row">${B.excerpt.enabled ? '<a class="btn btn-primary" href="/read" data-track="excerpt_cta">Start reading</a>' : '<a class="btn btn-ghost" href="#newsletter">Tell me when it’s ready</a>'}</div></div>
<div class="panel stack rv"><p class="eyebrow">Where to find it</p><h2 class="h3" style="font-size:28px">Book fair & events</h2>
${eventsUp.map(eventCard).join('')}
<p class="muted" style="margin:0;font-size:14px">Author appearances will be announced here if they are confirmed. <a href="/events" class="link-arrow">All events</a></p></div>
</div></section>
${B.trailerUrl ? `<section class="section" style="padding-top:0"><div class="narrow"><h2 class="h2 rv" style="margin-bottom:24px">The trailer</h2><div class="rv" style="aspect-ratio:16/9;border-radius:18px;overflow:hidden;border:1px solid var(--line)"><iframe src="${esc(B.trailerUrl)}" title="Book trailer" style="width:100%;height:100%;border:0" loading="lazy" allow="encrypted-media; picture-in-picture" allowfullscreen></iframe></div></div></section>` : ''}
${B.reviews.length ? `<section class="section" style="padding-top:0"><div class="container"><h2 class="h2 rv" style="margin-bottom:32px">What readers say</h2><div class="grid">${B.reviews.map(r => `<figure class="card rv" style="margin:0"><blockquote style="margin:0;font-family:var(--font-display);font-size:19px">“${esc(r.quote)}”</blockquote><figcaption class="muted">${esc(r.name)}${r.source ? ` · ${esc(r.source)}` : ''}</figcaption></figure>`).join('')}</div></div></section>` : ''}
<section id="signed" class="section" style="padding-top:0"><div class="narrow"><div class="panel stack">
<p class="eyebrow">Signed copies</p><h2 class="h3" style="font-size:28px">Would you like a signed copy?</h2>
<p class="muted" style="margin:0">Signed copies aren't confirmed yet. Leave your email and you'll hear first if they become available.</p>
${signup({ id: 'signed', choose: [], hidden: ['signed_copies', 'book_launch'], button: 'Request a signed copy' })}
</div></div></section>
${(B.bookClubGuide || B.mediaKit || B.pressRelease) ? `<section class="section" style="padding-top:0"><div class="narrow row">${B.bookClubGuide ? `<a class="btn btn-ghost" href="${esc(B.bookClubGuide)}" data-track="download" data-label="book-club-guide">Book club discussion guide</a>` : ''}${B.mediaKit ? `<a class="btn btn-ghost" href="${esc(B.mediaKit)}" data-track="download" data-label="media-kit">Media kit</a>` : ''}${B.pressRelease ? `<a class="btn btn-ghost" href="${esc(B.pressRelease)}" data-track="download" data-label="press-release">Press release</a>` : ''}</div></section>` : ''}
${newsletterBand('book')}`
});

const timeline = [
  ['2016', 'Where the story began', 'I started writing what would become my first book.'],
  ['2017 onwards', 'Learning to build', 'My first GitHub projects: software development, mobile apps, and an early fascination with computer vision and autonomous vehicles.'],
  ['The years between', 'From vision to intelligence', 'My work moved through application development and computer vision towards artificial intelligence.'],
  ['2024', 'Liverpool', 'I completed my MSc in Computer Science at the University of Liverpool, and taught T-Level students in the United Kingdom.'],
  ['2026', 'Research and building', 'Deeper into AI research, agents, reinforcement learning and my own ventures.'],
  ['2026', 'Becoming an author', `The book begins its publishing journey with ${B.publisher}, nearly ten years after the first pages.`],
  ['January 2027', 'New Delhi World Book Fair', 'The book is planned to be on display at the fair.']
];
const aboutPage = page({
  route: '/about', current: '/about', title: 'About Aakash Priyadarshi — author, engineer, researcher',
  desc: 'Born in Patna, Bihar. Software engineer, AI researcher, entrepreneur and author of the debut novella A Happy Man Who Didn\'t Cry.',
  jsonld: [personLD],
  body: `
<section class="container" style="padding-top:88px;padding-bottom:64px"><div class="split">
<div class="stack">
<p class="eyebrow in">About</p>
<h1 class="h1">${words('Behind the words.', { load: true, hi: [2], italic: true })}</h1>
<p class="lead in d3">${esc(P.locationLine)}.</p>
</div>
<div class="photo msk-in zoom" style="max-width:460px;justify-self:center;width:100%">${pic('author-mountain', 'Aakash on a mountain trail with snowy peaks behind him', { w: 800, h: 1002, eager: true })}</div>
</div></section>
<section class="section" style="padding-top:32px"><div class="narrow prose">
<p class="rv" style="font-family:var(--font-display);font-size:26px;line-height:1.45;color:var(--fg)">I build software for a living. Writing has always been a different part of who I am.</p>
<p class="rv">I was born in Patna, Bihar. Today I work as a software engineer, AI researcher and entrepreneur, and I am about to become a published author. I live in India and travel between India and the United Kingdom for work.</p>
<p class="rv">My interest in technology goes back many years. My GitHub activity begins in 2017, with early experiments in computer vision, autonomous vehicles, mobile applications and software development. Over time that work grew into full-stack engineering, artificial intelligence, autonomous agents, reinforcement learning and building my own ventures. In December 2024 I completed my MSc in Computer Science at the University of Liverpool, and in the United Kingdom I have also taught T-Level students.</p>
<p class="rv">Writing has been the other constant. I began working on my first book in 2016, long before it was ready to be published. I have always been drawn to human nature, emotions and relationships, and to the way our experiences shape who we become.</p>
<p class="rv">My writing is influenced by Indian culture, Buddhist philosophy, compassion, human psychology and what I notice in everyday life. I am especially interested in the contradiction between what people show the world and what they live with privately.</p>
<p class="rv">I believe kindness is not a weakness, that vulnerability does not diminish strength, and that difficult experiences do not have to turn people bitter.</p>
<p class="rv">My debut novella, <a href="/book"><em>${esc(B.title)}</em></a>, explores masculinity, friendship, family, love, grief, emotional suppression, kindness and healing. It questions the expectation that men must remain emotionally strong regardless of what they are carrying inside. It has taken nearly a decade for the story to travel from its beginnings in 2016 to publication with ${esc(B.publisher)} in 2026.</p>
<p class="rv">Technology and literature can look like two different worlds, but both let me explore what it means to be human. Through engineering, I try to build systems that solve meaningful problems. Through writing, I explore the questions technology alone cannot answer.</p>
</div></section>
<section class="band-light"><div class="narrow section">
<p class="eyebrow rv">The journey so far</p>
<h2 class="h2" style="margin:8px 0 48px">${words('Nearly ten years, one story.')}</h2>
<ol class="timeline">${timeline.map(([w, t, d]) => `<li class="rv"><p class="when">${esc(w)}</p><h3>${esc(t)}</h3><p>${esc(d)}</p></li>`).join('')}</ol>
${aboutPills()}
</div></section>
${newsletterBand('about')}`
});

/* journal: publish only files with status: ready in content/journal/*.md */
function md(src) {
  const inline = s => esc(s).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>').replace(/\*(.+?)\*/g, '<em>$1</em>').replace(/\[(.+?)\]\((https?:\/\/[^)\s]+|\/[^)\s]*)\)/g, '<a href="$2">$1</a>');
  return src.replace(/<!--[\s\S]*?-->/g, '').trim().split(/\n{2,}/).map(b => {
    if (/^### /.test(b)) return `<h3>${inline(b.slice(4))}</h3>`;
    if (/^## /.test(b)) return `<h2>${inline(b.slice(3))}</h2>`;
    if (/^> /.test(b)) return `<blockquote>${inline(b.replace(/^> ?/gm, ''))}</blockquote>`;
    if (/^- /.test(b)) return `<ul>${b.split('\n').map(l => `<li>${inline(l.replace(/^- /, ''))}</li>`).join('')}</ul>`;
    return `<p>${inline(b.replace(/\n/g, ' '))}</p>`;
  }).join('\n');
}
function frontmatter(txt) {
  const m = txt.match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/); if (!m) return { meta: {}, body: txt };
  const meta = {}; m[1].split('\n').forEach(l => { const i = l.indexOf(':'); if (i > 0) meta[l.slice(0, i).trim()] = l.slice(i + 1).trim(); });
  return { meta, body: m[2] };
}
const jdir = path.join(ROOT, 'content/journal');
const posts = fs.readdirSync(jdir).filter(f => f.endsWith('.md')).map(f => ({ f, ...frontmatter(fs.readFileSync(path.join(jdir, f), 'utf8')) }))
  .filter(p => p.meta.status === 'ready').sort((a, b) => (b.meta.date || '').localeCompare(a.meta.date || ''));
const journalPage = page({
  route: '/journal', current: '/journal', title: 'Journal — Aakash Priyadarshi',
  desc: 'Essays on writing, feeling, kindness, and building things, by Aakash Priyadarshi.',
  body: `
<section class="container" style="padding-top:88px;padding-bottom:40px"><div class="stack" style="max-width:760px">
<p class="eyebrow in">Journal</p>
<h1 class="h1">${words('Notes on writing, feeling and building.', { load: true, hi: [3], italic: true })}</h1>
<p class="lead in d4">Essays about the ideas behind the book, the slow work of writing it, and the space where technology and literature meet.</p>
</div></section>
<section class="section" style="padding-top:40px"><div class="container">
${posts.length ? `<div class="grid">${posts.map((p, i) => `<a class="card fly" style="--x:${[-80, 60, 100][i % 3]}px;--y:120px;--r:${[-6, 5, -4][i % 3]}deg" href="/journal/${esc(p.meta.slug)}"><span class="chip">${esc(p.meta.category || 'Essay')}</span><h2 class="h3">${esc(p.meta.title)}</h2><p class="muted">${esc(p.meta.summary || '')}</p><span class="link-arrow">Read</span></a>`).join('')}</div>`
    : `<div class="panel stack rv" style="max-width:760px"><h2 class="h3" style="font-size:28px">The first essays are being written</h2><p class="muted" style="margin:0">They'll be published here soon. Subscribe to author updates and they'll arrive in your inbox.</p>${signup({ id: 'journal', choose: ['author_updates', 'book_launch'], checked: ['author_updates'], button: 'Subscribe' })}</div>`}
</div></section>`
});
const postPages = posts.map(p => [`/journal/${p.meta.slug}`, page({
  route: `/journal/${p.meta.slug}`, current: '/journal', title: `${p.meta.title} — Aakash Priyadarshi`, desc: p.meta.summary || p.meta.title,
  jsonld: [{ '@context': 'https://schema.org', '@type': 'Article', headline: p.meta.title, description: p.meta.summary, author: { '@id': URL0 + '/#person', '@type': 'Person', name: P.name }, ...(p.meta.date ? { datePublished: p.meta.date } : {}), mainEntityOfPage: `${URL0}/journal/${p.meta.slug}`, image: `${URL0}/assets/img/og-book.jpg` }],
  body: `<article class="narrow section"><p class="eyebrow in">${esc(p.meta.category || 'Essay')}${p.meta.date ? ' · ' + esc(p.meta.date) : ''}</p><h1 class="h1" style="font-size:clamp(36px,5vw,60px);margin:12px 0 32px">${esc(p.meta.title)}</h1><div class="prose">${md(p.body)}</div><p style="margin-top:48px"><a href="/journal" class="link-arrow">All essays</a></p></article>${newsletterBand('post')}`
})]);

const excerptFile = path.join(ROOT, 'content/excerpt/excerpt.md');
const hasExcerpt = B.excerpt.enabled && fs.existsSync(excerptFile);
const readPage = page({
  route: '/read', title: `Read an excerpt — ${B.title}`, desc: `Read an excerpt from ${B.title} by Aakash Priyadarshi.`, bare: true, noindex: !hasExcerpt,
  body: `<div class="reader" data-theme="light">
<div class="reader-bar"><div class="inner"><a href="/book">← The book</a>
<div class="row" style="gap:6px" role="group" aria-label="Reading settings">
<button type="button" data-size="-2" aria-label="Smaller text">A−</button><button type="button" data-size="2" aria-label="Larger text">A+</button>
<button type="button" data-theme-btn="light" aria-pressed="true">Light</button><button type="button" data-theme-btn="sepia" aria-pressed="false">Sepia</button><button type="button" data-theme-btn="dark" aria-pressed="false">Dark</button>
</div></div><div class="reader-progress" aria-hidden="true"></div></div>
<article class="reader-text">
<h1>${esc(B.title)}</h1><p class="sub">${hasExcerpt ? esc(B.excerpt.title) : 'Excerpt'} · Aakash Priyadarshi</p>
${hasExcerpt ? `<p class="sub read-time">${Math.max(1, Math.round(fs.readFileSync(excerptFile, 'utf8').split(/\s+/).filter(Boolean).length / 230))} min read · free sample</p>` : ''}
${hasExcerpt ? (B.excerpt.note ? `<p class="sub" style="font-style:italic">${esc(B.excerpt.note)}</p>` : '') + `<div class="story">${md(fs.readFileSync(excerptFile, 'utf8'))}</div>`
    : `<div class="reader-end" style="border:0;margin:0"><p style="font-size:20px">The free excerpt isn't published yet.</p><p>It will appear here once it has been approved. Leave your email on the <a href="/book#newsletter" style="color:inherit;text-decoration:underline">book page</a> and you'll be told when it's ready.</p></div>`}
${hasExcerpt ? `<div class="reader-end"><p class="end-mark" aria-hidden="true">❦</p><p style="font-size:24px;font-family:var(--font-display);margin:0 0 6px">Want to know what happened next?</p><p style="margin:0 0 22px">Aayan’s story continues in <em>${esc(B.title)}</em>${B.releaseStatus === 'upcoming' ? `, coming ${esc(B.releaseDisplay.replace(/^Mid-/, 'mid‑'))}` : ''}.</p><div class="end-btns">${retailersLive.length ? retailersLive.map(r => `<a class="end-btn" href="${esc(r.url)}" data-track="retailer_click" data-label="${esc(r.name)}">Buy on ${esc(r.name)}</a>`).join('') : `<a class="end-btn" href="/book#newsletter" data-track="excerpt_end_cta">Notify me at launch</a>`}<a class="end-btn ghost" href="/book">About the book</a></div></div>` : ''}
</article></div>`
});

const eventsPage = page({
  route: '/events', current: '/events', title: 'Events — Aakash Priyadarshi',
  desc: 'Book fairs, readings and appearances for A Happy Man Who Didn\'t Cry.',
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
  desc: 'Author bios, photos, book cover and contact details for media, events and book clubs.',
  body: `
<section class="container" style="padding-top:88px;padding-bottom:40px"><div class="stack" style="max-width:760px">
<p class="eyebrow in">Press & media</p><h1 class="h1">${words('Media kit.', { load: true })}</h1>
<p class="lead in d3">For interviews, events, reviews and book clubs, <a href="/contact?topic=press">send me a message</a> or write to <a href="mailto:${P.email}?subject=Press%20enquiry">${P.email}</a>.</p>
</div></section>
<section class="section" style="padding-top:32px"><div class="narrow stack">
<div class="panel stack rv"><p class="eyebrow">Short bio</p><p style="margin:0">${esc(P.name)} is a software engineer, AI researcher and entrepreneur born in Patna, Bihar. His debut novella, <em>${esc(B.title)}</em>, ${esc(B.subtitleLine.toLowerCase().replace(/^a novella /, 'is a story '))}</p></div>
<div class="panel stack rv"><p class="eyebrow">Longer bio</p><p style="margin:0">${esc(P.name)} was born in Patna, Bihar, and works internationally across India and the United Kingdom as a software engineer, AI researcher and entrepreneur. He completed his MSc in Computer Science at the University of Liverpool in 2024. He began writing his first book in 2016. Influenced by Indian culture, Buddhist philosophy and an interest in human psychology, his writing explores the gap between what people show the world and what they carry privately. His debut novella, <em>${esc(B.title)}</em>, explores masculinity, friendship, family, love, grief and healing, and is published by ${esc(B.publisher)}.</p></div>
<div class="panel stack rv"><p class="eyebrow">Book facts</p><dl class="facts" style="border:0;padding:0"><div><dt>Title</dt><dd>${esc(B.title)}</dd></div><div><dt>Publisher</dt><dd>${esc(B.publisher)}</dd></div><div><dt>Release</dt><dd>${esc(B.releaseDisplay)}</dd></div><div><dt>Length</dt><dd>${esc(B.pages)} pages</dd></div>${B.isbn ? `<div><dt>ISBN</dt><dd>${esc(B.isbn)}</dd></div>` : ''}</dl></div>
<div class="panel stack rv"><p class="eyebrow">Images</p><p class="muted" style="margin:0">Free to use for coverage of the book, with credit.</p><div class="row">
<a class="btn btn-ghost" href="/assets/press/book-cover-full.png" download data-track="download" data-label="cover">Book cover (PNG)</a><a class="btn btn-ghost" href="/assets/press/book-back-full.jpg" download data-track="download" data-label="back-cover">Back cover (JPG)</a>
<a class="btn btn-ghost" href="/assets/press/author-photo.jpg" download data-track="download" data-label="author-photo">Author photo (JPG)</a>
${B.mediaKit ? `<a class="btn btn-primary" href="${esc(B.mediaKit)}" data-track="download" data-label="media-kit">Full media kit</a>` : ''}${B.pressRelease ? `<a class="btn btn-ghost" href="${esc(B.pressRelease)}" data-track="download" data-label="press-release">Press release</a>` : ''}
</div></div>
${site.press.length ? `<div class="panel stack rv"><p class="eyebrow">Coverage</p>${site.press.map(p => `<a href="${esc(p.url)}">${esc(p.outlet)}: ${esc(p.title)}</a>`).join('<br>')}</div>` : ''}
</div></section>`
});

const privacyPage = page({
  route: '/privacy', title: 'Privacy policy — Aakash Priyadarshi', desc: 'How this website handles your email address and visit data.',
  body: `<article class="narrow section prose">
<p class="eyebrow">Privacy policy</p>
<h1 class="h2" style="color:var(--fg);margin:12px 0 32px">Your privacy</h1>
<p><em>Last updated ${TODAY}.</em> This website is run by ${esc(P.name)} (contact: <a href="mailto:${P.email}">${P.email}</a>). It explains, in plain language, what is collected and why.</p>
<h2 class="h3" style="color:var(--fg);margin:32px 0 12px">Mailing list</h2>
<p>If you sign up, I collect your email address, your first name if you give it, the topics you chose (for example book launches or events), and the page and campaign link you signed up from. I use this only to send you the emails you asked for. Your sign-up is processed by <strong>Kit</strong> (ConvertKit LLC, United States), the service that stores the list and sends the emails.</p>
<p>I use double opt-in: you'll receive a confirmation email and you are only added once you confirm. Every email includes a link to update your preferences or unsubscribe instantly. You can also email me to have your data deleted. I never sell or share your address.</p>
<p>The legal basis is your consent, which you can withdraw at any time.</p>
<h2 class="h3" style="color:var(--fg);margin:32px 0 12px">Visit statistics</h2>
<p>This site does not use advertising or tracking cookies. To understand what's useful, it records simple, anonymous events on its own server, such as which page was opened, whether a sign-up succeeded, which retailer link was clicked, how far an excerpt was read, and any campaign tags in the link you followed (utm parameters). These records don't include your name or email. Your IP address is used briefly to prevent abuse and is not stored with these records.${A.cloudflareBeaconToken ? ' The site also uses Cloudflare Web Analytics, which is cookie-free and does not track you across sites.' : ''}${A.posthogKey || A.ga4Id ? ' Additional analytics providers are listed here when enabled.' : ''}</p>
<h2 class="h3" style="color:var(--fg);margin:32px 0 12px">Spam protection</h2>
<p>Forms on this site are protected by Cloudflare Turnstile, which checks that a real person is submitting them. It may process technical signals from your browser for that purpose only. See Cloudflare's <a href="https://www.cloudflare.com/privacypolicy/">privacy policy</a>.</p>
<h2 class="h3" style="color:var(--fg);margin:32px 0 12px">Hosting</h2>
<p>The site is hosted on Railway, with DNS by Cloudflare. Like any web server, they may process technical data such as IP addresses to deliver pages and protect against attacks.</p>
<h2 class="h3" style="color:var(--fg);margin:32px 0 12px">Your rights</h2>
<p>You can ask to see, correct or delete the personal data I hold about you by emailing <a href="mailto:${P.email}">${P.email}</a>.</p>
</article>`
});

const subscribedPage = page({
  route: '/subscribed', title: 'You’re subscribed — Aakash Priyadarshi', desc: 'Thank you for confirming your subscription.', noindex: true,
  body: `<section class="narrow section stack" style="text-align:center;align-items:center">
<button type="button" class="yay" data-yay aria-label="Celebrate again"><span class="yay-ring" aria-hidden="true"></span><span class="yay-ring r2" aria-hidden="true"></span><svg class="yay-badge" viewBox="0 0 96 96" aria-hidden="true"><circle class="yay-disc" cx="48" cy="48" r="44"/><path class="yay-check" d="M29 49.5l12.5 12.5L68 35.5" fill="none" stroke-width="7" stroke-linecap="round" stroke-linejoin="round"/></svg></button>
<p class="eyebrow in">Confirmed</p><h1 class="h1">${words('Thank you for being here.', { load: true, hi: [4], italic: true })}</h1>
<p class="lead in d4">Your subscription is confirmed. A short welcome note is on its way to your inbox.</p>
<div class="row in d5" style="justify-content:center"><a class="btn btn-primary" href="/book">About the book</a><a class="btn btn-ghost" href="/about">About me</a></div>
</section>`
});

/* ---------------- developer pages ---------------- */
const projects = pj.projects;
const featured = projects.filter(p => p.featured);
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
const devLD = { ...personLD, '@id': URL0 + '/developer#person', url: URL0 + '/developer', image: URL0 + '/assets/img/dev-office.jpg', jobTitle: ['Software engineer', 'AI researcher'] };
const devPage = page({
  mode: 'developer', route: '/developer', current: '', title: 'Aakash Priyadarshi — AI engineer & full-stack developer',
  desc: 'AI has to be correct, not just confident. Full-stack engineer and AI researcher working on evaluation, verifiers, RL environments, agents and production systems.',
  jsonld: [devLD],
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

<section id="experience" class="container section" style="padding-top:24px">
<h2 class="h2 rv" style="margin-bottom:40px">Experience &amp; education</h2>
<div class="xp">
<div class="card rv"><span class="chip">AI training &amp; evaluation</span><h3 class="h3">Mercor</h3><p class="muted">Model training and evaluation projects, including reviewer responsibilities: simulated software environments where models interact with MCP tools, evaluation datasets, reviewing model behaviour and validating outcomes. Also worked with JAX on Google Cloud.</p></div>
<div class="card rv"><span class="chip">Founder</span><h3 class="h3">Wevory · Orivraa</h3><p class="muted">Founder-led products: shared memory infrastructure for AI assistants, and a platform for jewellery businesses.</p></div>
<div class="card rv"><span class="chip">Teaching</span><h3 class="h3">T-Level students, United Kingdom</h3><p class="muted">Teaching experience with T-Level students in the UK.</p></div>
<div class="card rv"><span class="chip">Education</span><h3 class="h3">MSc Computer Science</h3><p class="muted">University of Liverpool, completed December 2024.</p></div>
</div></section>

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
${['linkedin', 'github', 'scholar', 'kaggle'].map(k => `<a class="btn" style="border:2px solid #0B0F14;color:#0B0F14" href="${P.links[k]}">${{ linkedin: 'LinkedIn', github: 'GitHub', scholar: 'Google Scholar', kaggle: 'Kaggle' }[k]}</a>`).join('')}
${P.cvFile ? `<a class="btn" style="border:2px solid #0B0F14;color:#0B0F14" href="${esc(P.cvFile)}" download data-track="download" data-label="cv">Download CV</a>` : `<a class="btn" style="border:2px solid #0B0F14;color:#0B0F14" href="mailto:${P.email}?subject=CV%20request" data-track="cv_request">Request my CV</a>`}
</div>
<a href="/" data-mode-link="author" style="color:#0B0F14;font-weight:600;text-decoration:underline">Also an author: see my first book →</a>
</div></section>
</div>`
});

const projectPages = featured.filter(p => p.detail).map(p => [`/developer/projects/${p.slug}`, page({
  mode: 'developer', route: `/developer/projects/${p.slug}`, current: '/developer#projects', title: `${p.name} — Aakash Priyadarshi`, desc: p.summary,
  jsonld: [{ '@context': 'https://schema.org', '@type': 'SoftwareSourceCode', name: p.name, description: p.summary, author: { '@id': URL0 + '/developer#person', '@type': 'Person', name: P.name }, ...(p.repo ? { codeRepository: p.repo } : {}), programmingLanguage: p.stack }],
  body: `<article class="narrow section case">
<p class="breadcrumb in"><a href="/developer#projects">developer</a> / projects / ${esc(p.slug)}</p>
<p class="eyebrow in" style="margin-top:28px">${esc(p.kind)}</p>
<h1 class="h1" style="font-size:clamp(40px,6vw,68px);margin:10px 0 20px">${words(p.name, { load: true })}</h1>
<p class="lead in d3">${esc(p.summary)}</p>
<div class="row in d4" style="margin-top:20px">${p.stack.map(s => `<span class="chip">${esc(s)}</span>`).join('')}</div>
<h2 class="rv">The problem</h2><p class="muted rv">${esc(p.detail.problem)}</p>
<h2 class="rv">The approach</h2><p class="muted rv">${esc(p.detail.approach)}</p>
<h2 class="rv">My role</h2><p class="muted rv">${esc(p.detail.role)}</p>
<h2 class="rv">Status</h2><p class="muted rv">${esc(p.detail.results)}</p>
${p.repoNote ? `<p class="faint rv" style="font-size:14px">${esc(p.repoNote)}</p>` : ''}
<div class="row rv" style="margin-top:36px">${p.repo ? `<a class="btn btn-primary" href="${esc(p.repo)}">View on GitHub</a>` : '<span class="chip">Private · no public repository</span>'}<a class="btn btn-ghost" href="/developer#projects">All projects</a></div>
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
/* ---------------- write ---------------- */
function writeAll() {
  fs.rmSync(OUT, { recursive: true, force: true });
  const routes = [['/', home], ['/book', bookPage], ['/about', aboutPage], ['/journal', journalPage], ['/read', readPage], ['/events', eventsPage], ['/press', pressPage], ['/privacy', privacyPage], ['/subscribed', subscribedPage], ['/contact', contactPage('author')], ['/developer', devPage], ['/developer/contact', contactPage('developer')], ...postPages, ...projectPages];
  for (const [r, html] of routes) {
    const f = r === '/' ? path.join(OUT, 'index.html') : path.join(OUT, r, 'index.html');
    fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, html);
  }
  fs.writeFileSync(path.join(OUT, '404.html'), notFound);
  fs.cpSync(path.join(ROOT, 'assets'), path.join(OUT, 'assets'), { recursive: true });
  if (A.ga4Id) fs.writeFileSync(path.join(OUT, 'assets/ga.js'), `window.dataLayer=window.dataLayer||[];function gtag(){dataLayer.push(arguments)}gtag('js',new Date());gtag('config',${JSON.stringify(A.ga4Id)},{anonymize_ip:true});`);
  if (A.posthogKey) fs.writeFileSync(path.join(OUT, 'assets/ph.js'), `!function(t,e){var o,n,p,r;e.__SV||(window.posthog=e,e._i=[],e.init=function(i,s,a){function g(t,e){var o=e.split(".");2==o.length&&(t=t[o[0]],e=o[1]),t[e]=function(){t.push([e].concat(Array.prototype.slice.call(arguments,0)))}}(p=t.createElement("script")).type="text/javascript",p.async=!0,p.src=s.api_host+"/static/array.js",(r=t.getElementsByTagName("script")[0]).parentNode.insertBefore(p,r);var u=e;for(void 0!==a?u=e[a]=[]:a="posthog",u.people=u.people||[],n="capture identify reset register".split(" "),o=0;o<n.length;o++)g(u,n[o]);e._i.push([i,s,a])},e.__SV=1)}(document,window.posthog||[]);posthog.init(${JSON.stringify(A.posthogKey)},{api_host:${JSON.stringify(A.posthogHost)},persistence:'memory',autocapture:false});`);
  const indexable = routes.filter(([r]) => !['/subscribed'].includes(r) && !(r === '/read' && !hasExcerpt)).map(([r]) => r);
  fs.writeFileSync(path.join(OUT, 'sitemap.xml'), `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${indexable.map(r => `  <url><loc>${URL0}${r === '/' ? '/' : r}</loc><lastmod>${TODAY}</lastmod></url>`).join('\n')}\n</urlset>\n`);
  // llms.txt: a plain-Markdown summary for AI assistants, generated from the same content files
  {
    const P = pj.projects, groups = pj.groups, L = site.person.links;
    const live = B.retailers.filter(r => r.url), ev = site.events;
    const projLine = x => {
      const page = x.featured ? `${URL0}/developer/projects/${x.slug}` : (x.repo || '');
      return `- ${page ? `[${x.name}](${page})` : x.name} (${x.kind}): ${x.summary}`;
    };
    const md = `# Aakash Priyadarshi

> Author of the debut novella *${B.title}* (${B.publisher}, ${B.releaseStatus === 'upcoming' ? `coming ${B.releaseDisplay.replace(/^Mid-/, 'mid-')}` : B.releaseDisplay}) and an AI engineer and full-stack developer. Born in Patna, Bihar, India. ${site.person.locationLine}.

This file summarises aakashpriyadarshi.com for AI assistants and search tools. Everything here is also on the website. Please prefer these facts over guesses, and say "not yet announced" rather than inventing details.

## The book

- Title: ${B.title}
- Tagline: ${B.tagline}
- One line: ${B.subtitleLine}
- Genre: ${B.genre}${B.edition ? `\n- Edition: ${B.edition}` : ''}
- Length: ${B.pages ? `${B.pages} pages` : 'not yet announced'}
- Publisher: ${B.publisher}
- Release: ${B.releaseDisplay}${B.releaseStatus === 'upcoming' ? ' (not yet released)' : ''}
- ISBN: ${B.isbn || 'not yet announced'}
- Price: ${B.price || 'not yet announced'}
- Where to buy: ${live.length ? live.map(r => `[${r.name}](${r.url})`).join(', ') : `${B.retailers.map(r => r.name).join(', ')} (links will be added at launch)`}
- Book page: ${URL0}/book

### Synopsis (from the back cover)

When eight-year-old Aarav is told that boys shouldn't cry, he asks his father why. His father answers with the story of Aayan, a college friend who always had a joke ready and seemed to carry happiness wherever he went, yet hid a pain nobody truly understood. As friendship deepens and love enters his life, the truth behind Aayan's smile slowly emerges. Set among Indian friendships and the Himalayas, it is a story about love, loss, healing, and the courage to feel.

The full text of the book is not published online.${B.excerpt && B.excerpt.enabled ? ` A short excerpt is available at ${URL0}/read.` : ''}
${ev.length ? `\n### Events\n\n${ev.map(e => `- ${e.name}, ${e.location}, ${e.dateDisplay}: ${e.description}${e.authorAttending ? '' : ' The author\'s attendance has not been announced.'}`).join('\n')}\n` : ''}
## About the author

Aakash Priyadarshi began writing his first book in 2016. His writing draws on Indian culture, Buddhist philosophy, compassion and human psychology. He completed an MSc in Computer Science at the University of Liverpool and has taught T-Level students in the United Kingdom. He works as a full-stack engineer and AI researcher, building production software and systems that check AI work, such as evaluation environments, deterministic verifiers and agents.

- About: ${URL0}/about
- Press and media kit: ${URL0}/press
- Developer portfolio: ${URL0}/developer
- Contact: ${URL0}/contact (email: author@aakashpriyadarshi.com)

## Software projects

${groups.map(g => { const items = P.filter(x => x.group === g.id); return items.length ? `### ${g.title}\n\n${items.map(projLine).join('\n')}` : ''; }).filter(Boolean).join('\n\n')}

## Links

${[['GitHub', L.github], ['LinkedIn', L.linkedin], ['Instagram', L.instagram], ['Google Scholar', L.scholar], ['Kaggle', L.kaggle], ['Goodreads', L.goodreads]].filter(x => x[1]).map(([n, u]) => `- [${n}](${u})`).join('\n')}

## Optional

- [Sitemap](${URL0}/sitemap.xml)
- [Journal](${URL0}/journal)
- [Events](${URL0}/events)
`;
    fs.writeFileSync(path.join(OUT, 'llms.txt'), md);
    fs.writeFileSync(path.join(OUT, 'llms.md'), md);
  }
  fs.writeFileSync(path.join(OUT, 'robots.txt'), `User-agent: *\nAllow: /\nDisallow: /api/\nDisallow: /subscribed\n\nSitemap: ${URL0}/sitemap.xml\n`);
  fs.writeFileSync(path.join(OUT, 'site.webmanifest'), JSON.stringify({ name: 'Aakash Priyadarshi', short_name: 'Aakash P.', start_url: '/', display: 'browser', background_color: '#12141C', theme_color: '#12141C', icons: [{ src: '/assets/img/icon-180.png', sizes: '180x180', type: 'image/png' }, { src: '/assets/img/icon-512.png', sizes: '512x512', type: 'image/png' }] }));
  console.log(`built ${routes.length} pages + 404 → ${path.relative(process.cwd(), OUT) || OUT}`);
}
writeAll();
