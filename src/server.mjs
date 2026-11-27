// Production server for aakashpriyadarshi.com — Node 22, no dependencies.
// Serves ./dist with security headers and real 404s, plus two small APIs:
//   POST /api/subscribe  → Kit (ConvertKit) v4, double opt-in via form; the API key never reaches the browser
//   POST /api/event      → privacy-friendly analytics events, written as JSON lines to stdout (Railway logs)
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const DIST = path.join(ROOT, 'dist');
const site = JSON.parse(fs.readFileSync(path.join(ROOT, 'content/site.json'), 'utf8'));
const PORT = Number(process.env.PORT || 8080);
const KIT_KEY = process.env.KIT_API_KEY || '';
const KIT_FORM = process.env.KIT_FORM_ID || '10250837';
const KIT_API = process.env.KIT_API_BASE || 'https://api.kit.com/v4';
// Tag ids created in Kit for this site. Override with KIT_TAGS='{"book_launch":123,...}' if they ever change.
const TAGS = Object.assign({ book_launch: 26496484, author_updates: 26496485, signed_copies: 26496486, events: 26496487, technical_articles: 26496488 },
  (() => { try { return JSON.parse(process.env.KIT_TAGS || '{}'); } catch { return {}; } })());

// Resend: contact form + instant alerts. Key stays server-side (Railway variable RESEND_API or RESEND_API_KEY).
const RESEND_KEY = process.env.RESEND_API_KEY || process.env.RESEND_API || '';
const RESEND_API = process.env.RESEND_API_BASE || 'https://api.resend.com';
const MAIL_DOMAIN = process.env.RESEND_DOMAIN || 'aakashpriyadarshi.com';
const MAIL_FROM = process.env.RESEND_FROM || `Aakash's website <website@${MAIL_DOMAIN}>`;
const MAIL_TO = (process.env.CONTACT_TO || 'author@aakashpriyadarshi.com').split(',').map(s => s.trim()).filter(Boolean);
let resendReady = false;
// Cloudflare Turnstile: server-side siteverify. Fails closed when a secret is configured.
const TS_SECRET = process.env.TURNSTILE_SECRET || '';
const TS_HOSTS = new Set((process.env.TURNSTILE_HOSTNAMES || 'aakashpriyadarshi.com,www.aakashpriyadarshi.com').split(',').map(h => h.trim()).filter(Boolean));
async function turnstileOk(token, action, ip) {
  if (!TS_SECRET) return { ok: true, skipped: true };
  if (typeof token !== 'string' || !token || token.length > 2048 || TS_HOSTS.size === 0) return { ok: false, reason: 'missing_token' };
  try {
    const r = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, signal: AbortSignal.timeout(10000), body: new URLSearchParams({ secret: TS_SECRET, response: token, ...(ip ? { remoteip: ip } : {}) }) });
    if (!r.ok) throw new Error('siteverify ' + r.status);
    const d = await r.json();
    if (!d.success) return { ok: false, reason: (d['error-codes'] || []).join(',') || 'failed' };
    if (d.action !== action) return { ok: false, reason: 'action_mismatch' };
    if (!TS_HOSTS.has(d.hostname)) return { ok: false, reason: 'hostname_mismatch' };
    return { ok: true };
  } catch (e) { return { ok: false, reason: 'siteverify_unreachable' }; }
}
async function turnstileSelfCheck() {
  if (!TS_SECRET) return log('turnstile', { state: 'missing_secret' });
  try {
    const r = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, signal: AbortSignal.timeout(10000), body: new URLSearchParams({ secret: TS_SECRET, response: 'XXXX.DUMMY.TOKEN.XXXX' }) });
    const d = await r.json(), codes = d['error-codes'] || [];
    log('turnstile', { state: codes.includes('invalid-input-secret') ? 'secret_invalid' : codes.includes('invalid-input-response') ? 'secret_valid' : 'unexpected', hosts: [...TS_HOSTS] });
  } catch (e) { log('turnstile', { state: 'check_failed', msg: e.message }); }
}
const BOT_MSG = 'We couldn’t verify you’re human. Please complete the check and try again.';

const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.xml': 'application/xml; charset=utf-8', '.txt': 'text/plain; charset=utf-8', '.md': 'text/markdown; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.avif': 'image/avif', '.ico': 'image/x-icon', '.pdf': 'application/pdf', '.woff2': 'font/woff2' };
const COMPRESSIBLE = /^(text\/|application\/(json|xml|manifest)|image\/svg)/;

const A = site.analytics || {};
const scriptSrc = ["'self'", 'https://static.cloudflareinsights.com', 'https://challenges.cloudflare.com', ...(A.ga4Id ? ['https://www.googletagmanager.com'] : []), ...(A.posthogKey ? [new URL(A.posthogHost).origin.replace('.i.', '-assets.i.'), new URL(A.posthogHost).origin] : [])];
const connectSrc = ["'self'", 'https://cloudflareinsights.com', 'https://challenges.cloudflare.com', ...(A.ga4Id ? ['https://*.google-analytics.com', 'https://*.googletagmanager.com'] : []), ...(A.posthogKey ? [new URL(A.posthogHost).origin] : [])];
const CSP = [
  "default-src 'self'", `script-src ${scriptSrc.join(' ')}`, "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com", "font-src 'self' https://fonts.gstatic.com",
  "img-src 'self' data:", `connect-src ${connectSrc.join(' ')}`, "frame-src https://challenges.cloudflare.com https://www.youtube-nocookie.com https://www.youtube.com https://player.vimeo.com",
  "base-uri 'self'", "form-action 'self'", "frame-ancestors 'none'", "object-src 'none'", 'upgrade-insecure-requests'
].join('; ');
const SECURITY = {
  'Content-Security-Policy': CSP, 'Strict-Transport-Security': 'max-age=31536000; includeSubDomains', 'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin', 'X-Frame-Options': 'DENY', 'Cross-Origin-Opener-Policy': 'same-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()'
};

/* ---------- static files (cached in memory, pre-compressed) ---------- */
const cache = new Map();
function load(file) {
  if (cache.has(file)) return cache.get(file);
  let stat; try { stat = fs.statSync(file); } catch { return null; }
  if (!stat.isFile()) return null;
  const body = fs.readFileSync(file), type = TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream';
  const entry = { body, type, gz: COMPRESSIBLE.test(type) && body.length > 1024 ? zlib.gzipSync(body, { level: 9 }) : null, br: COMPRESSIBLE.test(type) && body.length > 1024 ? zlib.brotliCompressSync(body) : null, mtime: stat.mtime.toUTCString() };
  cache.set(file, entry); return entry;
}
function resolve(urlPath) {
  let p; try { p = decodeURIComponent(urlPath); } catch { return null; }
  if (p.includes('\0')) return null;
  const clean = path.normalize(p).replace(/^(\.\.[/\\])+/, '');
  const abs = path.join(DIST, clean);
  if (!abs.startsWith(DIST)) return null;
  if (path.extname(abs)) return abs;
  return path.join(abs, 'index.html');
}
function sendFile(req, res, entry, status = 200, extra = {}) {
  const headers = { ...SECURITY, 'Content-Type': entry.type, 'Last-Modified': entry.mtime, Vary: 'Accept-Encoding', ...extra };
  const ae = req.headers['accept-encoding'] || '';
  let body = entry.body;
  if (entry.br && /\bbr\b/.test(ae)) { body = entry.br; headers['Content-Encoding'] = 'br'; }
  else if (entry.gz && /\bgzip\b/.test(ae)) { body = entry.gz; headers['Content-Encoding'] = 'gzip'; }
  headers['Content-Length'] = body.length;
  res.writeHead(status, headers); res.end(req.method === 'HEAD' ? undefined : body);
}

/* ---------- helpers ---------- */
const json = (res, status, obj) => { const b = JSON.stringify(obj); res.writeHead(status, { ...SECURITY, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Length': Buffer.byteLength(b) }); res.end(b); };
const clientIp = req => String(req.headers['cf-connecting-ip'] || '').trim() || (req.headers['x-forwarded-for'] || '').split(',')[0].trim() || req.socket.remoteAddress || '';
function readJson(req, limit = 8 * 1024) {
  return new Promise((ok, fail) => {
    let size = 0, chunks = [];
    req.on('data', c => { size += c.length; if (size > limit) { fail(Object.assign(new Error('too large'), { code: 413 })); req.destroy(); } else chunks.push(c); });
    req.on('end', () => { try { ok(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')); } catch { fail(Object.assign(new Error('bad json'), { code: 400 })); } });
    req.on('error', fail);
  });
}
const buckets = new Map();
function limited(key, max, windowMs) {
  const now = Date.now(), b = buckets.get(key) || { n: 0, t: now };
  if (now - b.t > windowMs) { b.n = 0; b.t = now; }
  b.n++; buckets.set(key, b); return b.n > max;
}
setInterval(() => { const now = Date.now(); for (const [k, b] of buckets) if (now - b.t > 3600e3) buckets.delete(k); }, 600e3).unref();
const log = (type, data = {}) => process.stdout.write(JSON.stringify({ message: `${type} ${JSON.stringify(data)}`, level: /error|failed|unavailable/.test(type) ? 'error' : 'info', type, ...data }) + '\n');
const sameOrigin = req => { const o = req.headers.origin; if (!o) return true; try { const h = new URL(o).host; return h === req.headers.host || h.endsWith('aakashpriyadarshi.com') || h.startsWith('localhost') || h.startsWith('127.0.0.1'); } catch { return false; } };

async function kit(method, p, body) {
  const r = await fetch(KIT_API + p, { method, headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'X-Kit-Api-Key': KIT_KEY }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(10000) });
  let data = null; try { data = await r.json(); } catch {}
  return { ok: r.ok, status: r.status, data };
}

/* ---------- POST /api/subscribe ---------- */
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
async function subscribe(req, res) {
  if (!sameOrigin(req)) return json(res, 403, { error: 'Request blocked.', code: 'origin' });
  const ip = clientIp(req);
  if (limited('sub:' + ip, 5, 10 * 60e3)) return json(res, 429, { error: 'Too many attempts. Please wait a few minutes and try again.', code: 'rate_limited' });
  let b; try { b = await readJson(req); } catch (e) { return json(res, e.code || 400, { error: 'Invalid request.', code: 'bad_request' }); }
  if (b.website) { log('signup_honeypot', { form: String(b.form || '').slice(0, 20) }); return json(res, 200, { ok: true, message: 'Almost there. Please check your inbox and confirm your subscription.' }); }
  const email = String(b.email || '').trim().toLowerCase();
  if (!EMAIL.test(email) || email.length > 254) return json(res, 400, { error: 'Please enter a valid email address.', code: 'invalid_email' });
  if (b.consent !== true) return json(res, 400, { error: 'Please tick the box to agree to receive emails.', code: 'no_consent' });
  const tsS = await turnstileOk(b.turnstile, 'subscribe', ip);
  if (!tsS.ok) { log('signup_blocked', { reason: tsS.reason }); return json(res, 403, { error: BOT_MSG, code: 'turnstile' }); }
  const tidyName = n => /[a-z]/.test(n) && /[A-Z]/.test(n) ? n : n.toLowerCase().replace(/(^|[\s'-])(\p{L})/gu, (m, a, c) => a + c.toUpperCase());
  const firstName = tidyName(String(b.first_name || '').replace(/[<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, 60));
  const interests = [...new Set((Array.isArray(b.interests) ? b.interests : []).map(String))].filter(k => TAGS[k]).slice(0, 6);
  if (!interests.length) interests.push('author_updates');
  if (!KIT_KEY) { log('signup_unavailable', { reason: 'no_api_key' }); return json(res, 503, { error: 'Sign-ups are temporarily unavailable. Please try again later.', code: 'not_configured' }); }
  let referrer = String(b.landing || '').slice(0, 500);
  try { const u = new URL(referrer); if (!/aakashpriyadarshi\.com$|localhost|127\.0\.0\.1/.test(u.hostname)) referrer = site.siteUrl + (b.page || '/'); } catch { referrer = site.siteUrl + String(b.page || '/').slice(0, 100); }
  try {
    // 1) upsert the subscriber as inactive (so double opt-in applies), 2) add to the form (sends the confirmation email), 3) apply interest tags.
    // Never downgrade someone who is already an active subscriber: look them up first.
    const found = await kit('GET', `/subscribers?email_address=${encodeURIComponent(email)}&status=all`);
    if (!found.ok) throw Object.assign(new Error('lookup failed'), { kit: found.status });
    const existing = (found.data?.subscribers || [])[0];
    let created = { data: existing ? { subscriber: existing } : null };
    if (!existing || existing.state !== 'active') {
      created = await kit('POST', '/subscribers', { email_address: email, ...(firstName ? { first_name: firstName } : {}), state: existing ? existing.state === 'cancelled' ? 'inactive' : existing.state : 'inactive' });
      if (!created.ok && created.status !== 422) throw Object.assign(new Error('create failed'), { kit: created.status });
    }
    const added = await kit('POST', `/forms/${KIT_FORM}/subscribers`, { email_address: email, referrer });
    if (!added.ok) throw Object.assign(new Error('form failed'), { kit: added.status });
    const tagResults = await Promise.all(interests.map(k => kit('POST', `/tags/${TAGS[k]}/subscribers`, { email_address: email }).then(r => r.ok).catch(() => false)));
    const state = added.data?.subscriber?.state || created.data?.subscriber?.state || 'unknown';
    log('signup_ok', { form: String(b.form || '').slice(0, 20), interests, state, tagged: tagResults.filter(Boolean).length });
    const alertFor = interests.filter(k => k === 'signed_copies' || k === 'events');
    if (alertFor.length && resendReady) {
      const what = alertFor.map(k => ({ signed_copies: 'a signed copy', events: 'event announcements' }[k])).join(' and ');
      sendMail({ subject: `[Website] New request: ${what}`, text: `${firstName || 'Someone'} <${email}> asked for ${what}.

Interests: ${interests.join(', ')}
Kit status: ${state === 'active' ? 'already subscribed' : 'awaiting email confirmation'}
Signed up from: ${referrer}

They are tagged in Kit, so you can email them from there.` }).catch(() => {});
    }
    return json(res, 200, { ok: true, state, message: state === 'active' ? "You're already subscribed. Your preferences have been updated. Thank you!" : 'Almost there. Please check your inbox and click the link to confirm your subscription.' });
  } catch (e) {
    log('signup_error', { kit: e.kit || null, msg: e.name === 'TimeoutError' ? 'timeout' : e.message });
    const auth = e.kit === 401 || e.kit === 403;
    return json(res, 502, { error: auth ? 'Sign-ups are temporarily unavailable. Please try again later.' : 'We could not complete your sign-up just now. Please try again in a moment.', code: auth ? 'kit_auth' : 'kit_error' });
  }
}

/* ---------- Resend ---------- */
async function resend(method, p, body) {
  const r = await fetch(RESEND_API + p, { method, headers: { Authorization: `Bearer ${RESEND_KEY}`, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(10000) });
  let data = null; try { data = await r.json(); } catch {}
  return { ok: r.ok, status: r.status, data };
}
// Make sure the sending domain exists in Resend; log the DNS records it needs (public values, no secrets) until verified.
async function ensureResendDomain() {
  if (!RESEND_KEY) { log('resend', { state: 'missing_key' }); return; }
  try {
    const list = await resend('GET', '/domains');
    if (!list.ok) { log('resend', { state: 'list_failed', status: list.status }); return; }
    let dom = (list.data?.data || []).find(d => d.name === MAIL_DOMAIN);
    if (!dom) {
      const c = await resend('POST', '/domains', { name: MAIL_DOMAIN, region: 'eu-west-1' });
      if (!c.ok) { log('resend', { state: 'create_failed', status: c.status, msg: c.data?.message }); return; }
      dom = c.data;
    }
    const full = await resend('GET', `/domains/${dom.id}`);
    const d = full.data || dom;
    resendReady = d.status === 'verified';
    if (!resendReady) {
      log('resend_dns', { domain: d.name, status: d.status, records: (d.records || []).map(r => ({ type: r.type, name: r.name, value: r.value, priority: r.priority, status: r.status })) });
      await resend('POST', `/domains/${dom.id}/verify`);
      setTimeout(ensureResendDomain, 5 * 60e3).unref();
    } else log('resend', { state: 'verified', domain: d.name });
  } catch (e) { log('resend', { state: 'error', msg: e.message }); setTimeout(ensureResendDomain, 10 * 60e3).unref(); }
}
const escHtml = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
async function sendMail({ subject, text, replyTo }) {
  if (!RESEND_KEY) return { ok: false, reason: 'no_key' };
  const html = `<div style="font-family:system-ui,sans-serif;font-size:15px;line-height:1.6;color:#1a1c24">${escHtml(text).replace(/\n/g, '<br>')}</div>`;
  const r = await resend('POST', '/emails', { from: MAIL_FROM, to: MAIL_TO, subject, text, html, ...(replyTo ? { reply_to: replyTo } : {}) });
  if (!r.ok) log('mail_error', { status: r.status, msg: r.data?.message || null });
  return { ok: r.ok, status: r.status };
}

/* ---------- POST /api/contact ---------- */
const TOPICS = { press: 'Press & media', events: 'Events & book clubs', reader: 'A message from a reader', work: 'Work & collaboration', other: 'Something else' };
async function contact(req, res) {
  if (!sameOrigin(req)) return json(res, 403, { error: 'Request blocked.', code: 'origin' });
  const ip = clientIp(req);
  if (limited('contact:' + ip, 3, 10 * 60e3)) return json(res, 429, { error: 'Too many messages. Please wait a few minutes and try again.', code: 'rate_limited' });
  let b; try { b = await readJson(req, 16 * 1024); } catch (e) { return json(res, e.code || 400, { error: 'Invalid request.', code: 'bad_request' }); }
  const tooFast = Number(b.elapsed || 0) < 2500;
  if (b.website || tooFast) { log('contact_spam', { honeypot: !!b.website, tooFast }); return json(res, 200, { ok: true }); }
  const name = String(b.name || '').replace(/[\r\n<>]/g, ' ').trim().slice(0, 80);
  const email = String(b.email || '').trim().toLowerCase();
  const topic = TOPICS[b.topic] ? b.topic : 'other';
  const message = String(b.message || '').replace(/\r/g, '').trim().slice(0, 3000);
  const errors = {};
  if (name.length < 2) errors.name = 'Please tell me your name.';
  if (!EMAIL.test(email) || email.length > 254) errors.email = 'Please enter a valid email so I can reply.';
  if (message.length < 10) errors.message = 'Please write a little more (at least 10 characters).';
  if (Object.keys(errors).length) return json(res, 400, { error: 'Please check the highlighted fields.', code: 'invalid', fields: errors });
  const tsC = await turnstileOk(b.turnstile, 'contact', ip);
  if (!tsC.ok) { log('contact_blocked', { reason: tsC.reason }); return json(res, 403, { error: BOT_MSG, code: 'turnstile' }); }
  if (!RESEND_KEY || !resendReady) { log('contact_unavailable', { key: !!RESEND_KEY, ready: resendReady }); return json(res, 503, { error: `The contact form is being set up. Please email ${MAIL_TO[0]} directly for now.`, code: 'not_ready' }); }
  const page = String(b.page || '').slice(0, 100), land = String(b.landing || '').slice(0, 300);
  const text = `${TOPICS[topic]}\n\nFrom: ${name} <${email}>\n\n${message}\n\n---\nSent from ${site.siteUrl}${page}${land ? `\nFirst landed on: ${land}` : ''}\nReply to this email to answer ${name.split(' ')[0]} directly.`;
  const r = await sendMail({ subject: `[Website] ${TOPICS[topic]} from ${name}`, text, replyTo: `${name} <${email}>` });
  log(r.ok ? 'contact_ok' : 'contact_error', { topic, status: r.status || null });
  if (!r.ok) return json(res, 502, { error: `Your message couldn't be sent just now. Please try again, or email ${MAIL_TO[0]}.`, code: 'send_failed' });
  return json(res, 200, { ok: true });
}

/* ---------- POST /api/event ---------- */
const EVENTS = new Set(['outbound_click', 'retailer_click', 'notify_click', 'excerpt_cta', 'excerpt_open', 'excerpt_progress', 'excerpt_end_cta', 'signup_start', 'signup_success', 'signup_error', 'mode_switch', 'project_filter', 'download', 'cv_request', 'pageview', 'contact_start', 'contact_success', 'contact_error', 'contact_topic']);
async function event(req, res) {
  if (limited('ev:' + clientIp(req), 120, 60e3)) { res.writeHead(204); return res.end(); }
  let b; try { b = await readJson(req, 4096); } catch { res.writeHead(204); return res.end(); }
  const name = String(b.name || '');
  if (EVENTS.has(name)) {
    const clip = (o, n = 8) => Object.fromEntries(Object.entries(o && typeof o === 'object' ? o : {}).slice(0, n).map(([k, v]) => [String(k).slice(0, 40), String(v).slice(0, 200)]));
    log('event', { name, path: String(b.path || '').slice(0, 200), props: clip(b.props), utm: clip(b.utm, 5), ref: String(b.ref || '').slice(0, 200) });
  }
  res.writeHead(204); res.end();
}

/* ---------- router ---------- */
const REDIRECTS = { '/index.html': '/', '/home': '/', '/dev': '/developer', '/developer/': '/developer', '/projects': '/developer#projects', '/newsletter': '/#newsletter', '/media': '/press', '/excerpt': '/read', '/developer/contact/': '/developer/contact', '/contact/': '/contact' };
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const p = url.pathname;
  try {
    if (p === '/healthz') { res.writeHead(200, { 'Content-Type': 'text/plain' }); return res.end('ok'); }
    if (p.startsWith('/api/')) {
      if (req.method !== 'POST') { res.writeHead(405, { Allow: 'POST', ...SECURITY }); return res.end(); }
      if (p === '/api/subscribe') return await subscribe(req, res);
      if (p === '/api/event') return await event(req, res);
      if (p === '/api/contact') return await contact(req, res);
      return json(res, 404, { error: 'Not found' });
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405, { Allow: 'GET, HEAD', ...SECURITY }); return res.end(); }
    const host = req.headers.host || '';
    if (host.startsWith('www.')) { res.writeHead(301, { Location: 'https://' + host.slice(4) + req.url, ...SECURITY }); return res.end(); }
    if (REDIRECTS[p]) { res.writeHead(301, { Location: REDIRECTS[p] + url.search, ...SECURITY }); return res.end(); }
    if (p.length > 1 && p.endsWith('/')) { res.writeHead(301, { Location: p.replace(/\/+$/, '') + url.search, ...SECURITY }); return res.end(); }
    const file = resolve(p);
    const entry = file && load(file);
    if (entry) {
      const isAsset = p.startsWith('/assets/');
      return sendFile(req, res, entry, 200, { 'Cache-Control': isAsset ? (url.search ? 'public, max-age=31536000, immutable' : 'public, max-age=604800') : 'public, max-age=0, must-revalidate' });
    }
    return sendFile(req, res, load(path.join(DIST, '404.html')), 404, { 'Cache-Control': 'no-store' });
  } catch (e) {
    log('server_error', { path: p, msg: e.message });
    if (!res.headersSent) json(res, 500, { error: 'Server error' });
  }
});
server.listen(PORT, '0.0.0.0', () => { log('start', { port: PORT, kit: KIT_KEY ? 'configured' : 'missing_key', form: KIT_FORM, resend: RESEND_KEY ? 'configured' : 'missing_key' }); ensureResendDomain(); turnstileSelfCheck(); });
for (const s of ['SIGTERM', 'SIGINT']) process.on(s, () => server.close(() => process.exit(0)));
