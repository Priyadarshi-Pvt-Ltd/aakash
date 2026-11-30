// Production server for aakashpriyadarshi.com — Node 22, no dependencies.
// Serves ./dist with security headers and real 404s, plus three small APIs:
//   POST /api/subscribe  → Kit (ConvertKit) v4, double opt-in via form; the API key never reaches the browser
//   POST /api/contact    → Resend, delivers contact-form messages to the author's inbox
//   POST /api/event      → privacy-friendly analytics events, written as JSON lines to stdout (Railway logs)
// Everything that talks to the outside world has a timeout, bounded retries and a generic error for the visitor.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { openStore } from './store.mjs';
import { createShop, loadShopConfig } from './shop.mjs';
import { escHtml, mailButton, renderMail } from './mail.mjs';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const DIST_BASE = path.resolve(process.env.DIST_DIR || path.join(ROOT, 'dist'));
let DIST = DIST_BASE; // switched to a freshly built sibling directory when a scheduled essay is published
const site = JSON.parse(fs.readFileSync(path.join(ROOT, 'content/site.json'), 'utf8'));
const PORT = Number(process.env.PORT || 8080);
const IS_PROD = process.env.NODE_ENV === 'production';
const env = (k, d = '') => process.env[k] ?? d;
const list = v => String(v || '').split(',').map(s => s.trim()).filter(Boolean);

/* ---------- configuration ---------- */
const CANONICAL = new URL(site.siteUrl);
// Hosts this site answers on. Anything else (e.g. the raw *.up.railway.app address) is redirected to the canonical domain in production.
const HOSTS = new Set([CANONICAL.host, 'www.' + CANONICAL.host, ...list(env('EXTRA_HOSTS'))]);
// Browser origins allowed to call the APIs: the public domain only, plus explicit extras. Localhost is accepted only outside production.
const ORIGINS = new Set([...HOSTS].filter(h => !h.includes(':')).map(h => 'https://' + h).concat(list(env('ALLOWED_ORIGINS'))));
const DEV_ORIGIN = /^http:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d{1,5})?$/;

const KIT_KEY = env('KIT_API_KEY');
const KIT_FORM = env('KIT_FORM_ID', '10250837');
const KIT_API = env('KIT_API_BASE', 'https://api.kit.com/v4');
// Interest → Kit tag id. Override with KIT_TAGS='{"book_launch":123,...}' if they ever change.
const TAGS = Object.assign({ book_launch: 26496484, author_updates: 26496485, signed_copies: 26496486, events: 26496487, technical_articles: 26496488 },
  (() => { try { const t = JSON.parse(env('KIT_TAGS', '{}')); return t && typeof t === 'object' && !Array.isArray(t) ? t : {}; } catch { return {}; } })());
const KIT_INTERESTS_FIELD = env('KIT_INTERESTS_FIELD', 'interests'); // custom field that durably records chosen interests, used for reconciliation

const RESEND_KEY = env('RESEND_API_KEY') || env('RESEND_API');
const RESEND_API = env('RESEND_API_BASE', 'https://api.resend.com');
const MAIL_DOMAIN = env('RESEND_DOMAIN', 'aakashpriyadarshi.com');
const MAIL_FROM = env('RESEND_FROM', `Aakash's website <website@${MAIL_DOMAIN}>`);
const MAIL_TO = list(env('CONTACT_TO', 'author@aakashpriyadarshi.com'));
let resendReady = false;

const TS_SECRET = env('TURNSTILE_SECRET');
const TS_VERIFY = env('TURNSTILE_VERIFY_URL', 'https://challenges.cloudflare.com/turnstile/v0/siteverify');
const TS_HOSTS = new Set(list(env('TURNSTILE_HOSTNAMES', 'aakashpriyadarshi.com,www.aakashpriyadarshi.com')));
let tsState = TS_SECRET ? 'unchecked' : 'missing_secret';

/* ---------- logging: structured, never contains email addresses, names, messages or keys ---------- */
const EMAIL_LIKE = /[^\s@"'<>]+@[^\s@"'<>]+\.[a-z]{2,}/gi;
const scrub = v => typeof v === 'string' ? v.replace(EMAIL_LIKE, '[email]') : v;
const log = (type, data = {}) => {
  const clean = Object.fromEntries(Object.entries(data).map(([k, v]) => [k, typeof v === 'object' && v ? JSON.parse(scrub(JSON.stringify(v))) : scrub(v)]));
  process.stdout.write(JSON.stringify({ message: `${type} ${JSON.stringify(clean)}`, level: /error|failed|unavailable|blocked_config/.test(type) ? 'error' : 'info', type, ...clean }) + '\n');
};
const sleep = ms => new Promise(r => setTimeout(r, ms));
const sha = s => crypto.createHash('sha256').update(s).digest('hex');

/* ---------- client IP: only trust forwarding headers set by our own infrastructure ---------- */
// Railway's edge sets X-Real-IP to the address that connected to it. When that address is a Cloudflare edge,
// the request came through our Cloudflare proxy and CF-Connecting-IP holds the visitor. Otherwise, ignore CF headers.
const CF_RANGES = ['173.245.48.0/20', '103.21.244.0/22', '103.22.200.0/22', '103.31.4.0/22', '141.101.64.0/18', '108.162.192.0/18', '190.93.240.0/20', '188.114.96.0/20', '197.234.240.0/22', '198.41.128.0/17', '162.158.0.0/15', '104.16.0.0/13', '104.24.0.0/14', '172.64.0.0/13', '131.0.72.0/22',
  '2400:cb00::/32', '2606:4700::/32', '2803:f800::/32', '2405:b500::/32', '2405:8100::/32', '2a06:98c0::/29', '2c0f:f248::/32'];
const cfBlock = new net.BlockList();
for (const c of CF_RANGES) { const [a, b] = c.split('/'); cfBlock.addSubnet(a, Number(b), a.includes(':') ? 'ipv6' : 'ipv4'); }
const isCloudflare = ip => { try { return net.isIP(ip) ? cfBlock.check(ip, net.isIP(ip) === 6 ? 'ipv6' : 'ipv4') : false; } catch { return false; } };
const TRUST_PROXY = env('TRUST_PROXY', IS_PROD ? 'railway' : 'none'); // 'railway' in production, 'none' locally
function clientIp(req) {
  const sock = String(req.socket.remoteAddress || '').replace(/^::ffff:/, '');
  if (TRUST_PROXY !== 'railway') return sock;
  const edge = String(req.headers['x-real-ip'] || '').trim();
  if (!net.isIP(edge)) return sock;
  const cf = String(req.headers['cf-connecting-ip'] || '').trim();
  return isCloudflare(edge) && net.isIP(cf) ? cf : edge;
}

/* ---------- headers ---------- */
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.xml': 'application/xml; charset=utf-8', '.txt': 'text/plain; charset=utf-8', '.md': 'text/markdown; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.avif': 'image/avif', '.ico': 'image/x-icon', '.pdf': 'application/pdf', '.woff2': 'font/woff2', '.mp4': 'video/mp4', '.webm': 'video/webm' };
const COMPRESSIBLE = /^(text\/|application\/(json|xml|manifest)|image\/svg)/;
const A = site.analytics || {};
const scriptSrc = ["'self'", 'https://static.cloudflareinsights.com', 'https://challenges.cloudflare.com', 'https://checkout.razorpay.com', ...(A.ga4Id ? ['https://www.googletagmanager.com'] : []), ...(A.posthogKey ? [new URL(A.posthogHost).origin.replace('.i.', '-assets.i.'), new URL(A.posthogHost).origin] : [])];
const connectSrc = ["'self'", 'https://cloudflareinsights.com', 'https://challenges.cloudflare.com', 'https://api.razorpay.com', 'https://lumberjack.razorpay.com', ...(A.ga4Id ? ['https://*.google-analytics.com', 'https://*.googletagmanager.com'] : []), ...(A.posthogKey ? [new URL(A.posthogHost).origin] : [])];
const CSP = [
  "default-src 'self'", `script-src ${scriptSrc.join(' ')}`, "style-src 'self' 'unsafe-inline'", "font-src 'self'",
  "img-src 'self' data:", "media-src 'self'", `connect-src ${connectSrc.join(' ')}`, "frame-src https://challenges.cloudflare.com https://www.youtube-nocookie.com https://player.vimeo.com https://api.razorpay.com https://checkout.razorpay.com",
  "worker-src 'none'", "manifest-src 'self'", "base-uri 'self'", "form-action 'self'", "frame-ancestors 'none'", "object-src 'none'", ...(IS_PROD ? ['upgrade-insecure-requests'] : [])
].join('; ');
const SECURITY = {
  'Content-Security-Policy': CSP, 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'strict-origin-when-cross-origin', 'X-Frame-Options': 'DENY',
  'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Resource-Policy': 'same-site',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(self "https://api.razorpay.com"), usb=(), interest-cohort=()',
  ...(IS_PROD ? { 'Strict-Transport-Security': 'max-age=31536000; includeSubDomains' } : {})
};

/* ---------- static files (cached in memory, pre-compressed), confined to DIST ---------- */
const cache = new Map();
function load(file) {
  if (cache.has(file)) return cache.get(file);
  let stat; try { stat = fs.lstatSync(file); } catch { return null; }
  if (!stat.isFile()) return null; // no directories, no symlinks
  const body = fs.readFileSync(file), type = TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream';
  const big = COMPRESSIBLE.test(type) && body.length > 1024;
  const entry = { body, type, gz: big ? zlib.gzipSync(body, { level: 9 }) : null, br: big ? zlib.brotliCompressSync(body) : null, mtime: stat.mtime.toUTCString() };
  cache.set(file, entry); return entry;
}
function resolve(urlPath) {
  let p; try { p = decodeURIComponent(urlPath); } catch { return null; }
  if (p.includes('\0') || p.includes('\\')) return null;
  const segs = p.split('/').filter(Boolean);
  if (segs.some(s => s === '..' || s.startsWith('.'))) return null; // no traversal, no dotfiles
  const abs = path.resolve(DIST, ...segs);
  if (abs !== DIST && !abs.startsWith(DIST + path.sep)) return null;
  return path.extname(abs) ? abs : path.join(abs, 'index.html');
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

/* ---------- request helpers ---------- */
const json = (res, status, obj) => { const b = JSON.stringify(obj); res.writeHead(status, { ...SECURITY, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Length': Buffer.byteLength(b) }); res.end(b); };
const fail = (code, status = 400) => Object.assign(new Error(code), { code, status });
function readJson(req, limit = 8 * 1024) {
  return new Promise((ok, no) => {
    const ct = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
    if (ct !== 'application/json') { req.resume(); return no(fail('bad_content_type', 415)); }
    let size = 0; const chunks = [];
    let over = false;
    req.on('data', c => { if (over) return; size += c.length; if (size > limit) { over = true; chunks.length = 0; no(fail('too_large', 413)); } else chunks.push(c); });
    req.on('end', () => { if (over) return;
      let v; try { v = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { return no(fail('bad_json')); }
      if (!v || typeof v !== 'object' || Array.isArray(v)) return no(fail('bad_body'));
      ok(v);
    });
    req.on('error', () => no(fail('bad_request')));
  });
}
// Typed field readers: missing/null → default; wrong type → 400.
const str = (b, k, max, d = '') => { const v = b[k]; if (v === undefined || v === null) return d; if (typeof v !== 'string') throw fail('bad_field'); return v.slice(0, max); };
const bool = (b, k) => { const v = b[k]; if (v === undefined || v === null) return false; if (typeof v !== 'boolean') throw fail('bad_field'); return v; };
const num = (b, k) => { const v = b[k]; if (v === undefined || v === null) return 0; if (typeof v !== 'number' || !Number.isFinite(v)) throw fail('bad_field'); return v; };
function originOk(req) {
  const o = req.headers.origin;
  // Browsers send "Origin: null" for some same-origin form posts (privacy settings, no-referrer pages). Treat it like a
  // missing Origin: trusted only when the browser itself says the request came from this site.
  if (!o || o === 'null') return !IS_PROD || req.headers['sec-fetch-site'] === 'same-origin';
  if (ORIGINS.has(o)) return true;
  return !IS_PROD && DEV_ORIGIN.test(o);
}
// Only accept same-site page URLs as landing/referrer; keep the path and utm_* parameters, drop everything else.
const PAGE_PATH = /^\/[A-Za-z0-9\-_/.]{0,150}$/;
function cleanPage(v) { return typeof v === 'string' && PAGE_PATH.test(v) && !v.includes('..') ? v : '/'; }
function cleanLanding(v, fallbackPath) {
  try {
    const u = new URL(String(v || ''));
    const okHost = HOSTS.has(u.host) || (!IS_PROD && DEV_ORIGIN.test(u.origin));
    if (!okHost || !/^https?:$/.test(u.protocol) || !PAGE_PATH.test(u.pathname)) throw 0;
    const q = new URLSearchParams();
    for (const [k, val] of u.searchParams) if (/^utm_(source|medium|campaign|term|content)$/.test(k)) q.set(k, val.replace(/[^\w\-. ]/g, '').slice(0, 80));
    return CANONICAL.origin + u.pathname + (q.toString() ? '?' + q : '');
  } catch { return CANONICAL.origin + cleanPage(fallbackPath); }
}

/* ---------- rate limiting: per-instance, in memory (single Railway replica; Cloudflare adds an edge limit on the form APIs) ---------- */
const buckets = new Map();
function limited(key, max, windowMs) {
  const now = Date.now(), b = buckets.get(key) || { n: 0, t: now };
  if (now - b.t > windowMs) { b.n = 0; b.t = now; }
  b.n++; buckets.set(key, b);
  if (buckets.size > 20000) for (const k of buckets.keys()) { buckets.delete(k); if (buckets.size < 15000) break; }
  return b.n > max;
}
setInterval(() => { const now = Date.now(); for (const [k, b] of buckets) if (now - b.t > 3600e3) buckets.delete(k); }, 600e3).unref();

/* ---------- outbound HTTP with timeout + bounded exponential backoff on transient failures ---------- */
async function call(base, method, p, body, headers, { retries = 2, timeout = 8000, label = 'api' } = {}) {
  for (let attempt = 0; ; attempt++) {
    let r = null, data = null, err = null;
    try {
      r = await fetch(base + p, { method, headers: { 'Content-Type': 'application/json', Accept: 'application/json', ...headers }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(timeout) });
      try { data = await r.json(); } catch {}
    } catch (e) { err = e; }
    const transient = !!err || r.status === 429 || r.status >= 500;
    if (!transient || attempt >= retries) {
      if (err) return { ok: false, status: 0, data: null, error: err.name === 'TimeoutError' ? 'timeout' : 'network' };
      return { ok: r.ok, status: r.status, data };
    }
    let wait = Math.min(4000, 400 * 2 ** attempt) * (0.75 + Math.random() * 0.5);
    const ra = r && Number(r.headers.get('retry-after'));
    if (ra > 0) wait = Math.min(6000, ra * 1000);
    log('retry', { api: label, attempt: attempt + 1, status: r ? r.status : 0, waitMs: Math.round(wait) });
    await sleep(wait);
  }
}
const kit = (method, p, body, o) => call(KIT_API, method, p, body, { 'X-Kit-Api-Key': KIT_KEY }, { label: 'kit', ...o });
const resendApi = (method, p, body, extra = {}, o) => call(RESEND_API, method, p, body, { Authorization: `Bearer ${RESEND_KEY}`, ...extra }, { label: 'resend', ...o });

/* ---------- Turnstile ---------- */
async function turnstileOk(token, action, ip) {
  if (!TS_SECRET) return IS_PROD ? { ok: false, reason: 'not_configured' } : { ok: true, skipped: true };
  if (typeof token !== 'string' || !token || token.length > 2048 || TS_HOSTS.size === 0) return { ok: false, reason: 'missing_token' };
  try {
    const r = await fetch(TS_VERIFY, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, signal: AbortSignal.timeout(8000), body: new URLSearchParams({ secret: TS_SECRET, response: token, ...(ip ? { remoteip: ip } : {}), idempotency_key: crypto.randomUUID() }) });
    if (!r.ok) return { ok: false, reason: 'siteverify_' + r.status };
    const d = await r.json();
    if (!d.success) { const codes = (d['error-codes'] || []).join(','); if (codes.includes('invalid-input-secret')) tsState = 'secret_invalid'; return { ok: false, reason: codes || 'failed' }; }
    if (d.action !== action) return { ok: false, reason: 'action_mismatch' };
    if (!TS_HOSTS.has(d.hostname)) return { ok: false, reason: 'hostname_mismatch' };
    return { ok: true };
  } catch { return { ok: false, reason: 'siteverify_unreachable' }; }
}
async function turnstileSelfCheck() {
  if (!TS_SECRET) return log(IS_PROD ? 'turnstile_blocked_config' : 'turnstile', { state: 'missing_secret', forms: IS_PROD ? 'disabled until TURNSTILE_SECRET is set' : 'unprotected (development)' });
  try {
    const r = await fetch(TS_VERIFY, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, signal: AbortSignal.timeout(8000), body: new URLSearchParams({ secret: TS_SECRET, response: 'XXXX.DUMMY.TOKEN.XXXX' }) });
    const d = await r.json(), codes = d['error-codes'] || [];
    tsState = codes.includes('invalid-input-secret') ? 'secret_invalid' : codes.includes('invalid-input-response') ? 'secret_valid' : 'unexpected';
    log(tsState === 'secret_invalid' ? 'turnstile_blocked_config' : 'turnstile', { state: tsState, hosts: [...TS_HOSTS] });
  } catch (e) { log('turnstile', { state: 'check_failed', msg: e.name }); }
}
const BOT_MSG = 'We couldn’t verify you’re human. Please complete the check and try again.';

/* ---------- newsletter: Kit ----------
   Rules:
   - New or previously unsubscribed addresses: stored as inactive, added to the form (Kit sends the double opt-in email), tagged.
   - Existing addresses (pending or active): nothing about them changes until the owner proves they own the address.
     New topics are emailed as a signed link to a read-only page; topics change only when the owner presses Confirm
     there (a POST). Opening the link, by a person or an email security scanner, never changes anything.
   - Every visitor gets the same answer whether or not the address is already subscribed (no enumeration).
   - Operations for the same address run one after another, so concurrent requests never overwrite each other.
   Durability without extra infrastructure: the Kit custom field `interests` is the durable record. Before tags are
   applied it is written as "a,b;pending:b" — the chosen topics, then only the additions still outstanding. Each tag
   that succeeds is removed from the outstanding list, and the marker disappears once it is empty. Retries and the
   periodic sweep (which also runs shortly after every restart) act only on outstanding additions, re-read the
   subscriber by ID (Kit's strongly consistent read; list results can lag behind writes) before writing, skip
   unsubscribed or suppressed addresses, and never replay a topic that is not outstanding, so an interest removed in
   Kit is never restored. The in-memory queue only makes recovery faster; losing it on a restart loses nothing. */
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const SUPPRESSED = new Set(['bounced', 'complained']);
const PENDING_MSG = 'Almost there. Please check your inbox and click the link to confirm.';
const recent = new Map();   // idempotency: sha(email|interests) → { t, body } for 10 minutes
const locks = new Map();    // per-address serial queue: emailKey → promise of the last queued operation
const jobs = new Map();     // fast retries: sha(email) → { email, id, attempts, next } (the durable record is the pending marker in Kit)
setInterval(() => { const now = Date.now(); for (const [k, v] of recent) if (now - v.t > 10 * 60e3) recent.delete(k); }, 60e3).unref();
const serial = (key, fn) => { const prev = locks.get(key) || Promise.resolve(); const run = prev.catch(() => {}).then(fn); const tail = run.catch(() => {}); locks.set(key, tail); tail.then(() => { if (locks.get(key) === tail) locks.delete(key); }); return run; };
// Field format: "a,b" when settled, "a,b;pending:b" while additions are outstanding. (A bare ";pending" means all listed.)
const MARK = ';pending';
const fieldOf = sub => String(sub?.fields?.[KIT_INTERESTS_FIELD] || '');
const topicList = s => String(s || '').split(',').map(x => x.trim()).filter(k => Object.hasOwn(TAGS, k));
const interestsOf = sub => topicList(fieldOf(sub).split(MARK)[0]);
const outstandingOf = sub => { const f = fieldOf(sub), i = f.indexOf(MARK); if (i < 0) return []; const rest = f.slice(i + MARK.length); return rest.startsWith(':') ? topicList(rest.slice(1)) : interestsOf(sub); };
const isPending = sub => outstandingOf(sub).length > 0;
const encodeField = (topics, outstanding) => [...new Set(topics)].sort().join(',') + (outstanding.length ? MARK + ':' + [...new Set(outstanding)].sort().join(',') : '');
const taggedOf = sub => { const ids = new Set((sub?.tags || []).map(t => Number(t.id))); return Object.keys(TAGS).filter(k => ids.has(Number(TAGS[k]))); };
const live = sub => sub && !SUPPRESSED.has(sub.state) && sub.state !== 'cancelled';
const lookup = email => kit('GET', `/subscribers?email_address=${encodeURIComponent(email)}&status=all&include=tags`);
// Authoritative read before any write: Kit documents that list reads may lag; reads by ID are strongly consistent.
// Returns { ok, sub } where sub is null when the record does not exist (or the list has not caught up yet).
async function readSub(email, id) {
  if (!id) {
    const found = await lookup(email);
    if (!found.ok) return { ok: false };
    id = (found.data?.subscribers || [])[0]?.id;
    if (!id) return { ok: true, sub: null };
  }
  const one = await kit('GET', `/subscribers/${id}`);
  if (one.status === 404) return { ok: true, sub: null };
  if (!one.ok) return { ok: false };
  const tags = await tagsOf(id);
  if (!tags) return { ok: false };
  const sub = one.data?.subscriber;
  return { ok: true, sub: sub ? { ...sub, email_address: sub.email_address || email, tags } : null };
}
// Every tag page (cursor pagination, 1000 per page); null if any page fails, so callers never act on a partial list.
async function tagsOf(id) {
  const all = []; let after = '';
  for (let page = 0; page < 20; page++) {
    const r = await kit('GET', `/subscribers/${id}/tags?per_page=1000${after ? '&after=' + encodeURIComponent(after) : ''}`);
    if (!r.ok) return null;
    all.push(...(r.data?.tags || []));
    if (!r.data?.pagination?.has_next_page) return all;
    after = r.data.pagination.end_cursor;
  }
  return null;
}

// Signed, expiring tokens for preference confirmations (HMAC with a key derived from server-side secrets).
// The token carries only the topics being added, never the full list, so a stale link cannot undo later changes.
const PREFS_KEY = crypto.createHash('sha256').update('prefs-v1|' + (env('PREFS_SECRET') || KIT_KEY || crypto.randomUUID())).digest();
const b64u = b => Buffer.from(b).toString('base64url');
function signPrefs(email, interests, ttlMs = 3 * 86400e3) {
  const body = b64u(JSON.stringify({ e: email, i: interests, x: Date.now() + ttlMs }));
  return body + '.' + b64u(crypto.createHmac('sha256', PREFS_KEY).update(body).digest());
}
function verifyPrefs(token) {
  const [body, sig] = String(token || '').split('.');
  if (!body || !sig) return null;
  const want = crypto.createHmac('sha256', PREFS_KEY).update(body).digest();
  const got = Buffer.from(sig, 'base64url');
  if (got.length !== want.length || !crypto.timingSafeEqual(got, want)) return null;
  try { const d = JSON.parse(Buffer.from(body, 'base64url').toString()); return d.x > Date.now() && EMAIL.test(d.e) && Array.isArray(d.i) && d.i.length && d.i.every(k => Object.hasOwn(TAGS, k)) ? d : null; } catch { return null; }
}

/* ---------- private admin area: one-time email sign-in links and signed session cookies ----------
   Only addresses in ADMIN_EMAILS can sign in. A link is valid once, for 15 minutes; opening it shows a confirm button
   (so mail scanners that prefetch links cannot use it up), and pressing it sets an HttpOnly session cookie for 14 days.
   Both are HMAC-signed with keys derived from AUTH_SECRET; changing AUTH_SECRET signs everyone out. Admin pages live in
   the build's .admin dotfolder, which the static handler never serves. */
const ADMIN_EMAILS = new Set(list(env('ADMIN_EMAILS')).map(e => e.toLowerCase()));
const AUTH_SECRET = env('AUTH_SECRET');
const AUTH_ON = ADMIN_EMAILS.size > 0 && AUTH_SECRET.length >= 32;
const authKey = purpose => crypto.createHmac('sha256', AUTH_SECRET || crypto.randomUUID()).update('admin-' + purpose + '-v1').digest();
const LINK_KEY = authKey('link'), SESSION_KEY = authKey('session');
const LINK_TTL = 15 * 60e3, SESSION_TTL = 14 * 86400e3;
const COOKIE = IS_PROD ? '__Host-ap_admin' : 'ap_admin'; // __Host- binds the cookie to this exact host, HTTPS only
const TOKEN_SHAPE = /^[A-Za-z0-9_-]{10,1600}\.[A-Za-z0-9_-]{43}$/; // room for a sign-up link carrying a name and handle in any script
function sealAuth(key, data) { const body = b64u(JSON.stringify(data)); return body + '.' + b64u(crypto.createHmac('sha256', key).update(body).digest()); }
function openAuth(key, token) {
  if (!AUTH_ON || typeof token !== 'string' || !TOKEN_SHAPE.test(token)) return null;
  const [body, sig] = token.split('.');
  const want = crypto.createHmac('sha256', key).update(body).digest(), got = Buffer.from(sig, 'base64url');
  if (got.length !== want.length || !crypto.timingSafeEqual(got, want)) return null;
  try { const d = JSON.parse(Buffer.from(body, 'base64url').toString()); return d && typeof d.e === 'string' && d.x > Date.now() && (canSignIn(d.e) || (key === LINK_KEY && d.j && shop && shop.joinOpen())) ? d : null; } catch { return null; } // d.j: a sign-up link for the partner programme
}
const usedLinks = new Map(); // nonce → expiry: a link works once (per instance; links expire in 15 minutes anyway)
setInterval(() => { const now = Date.now(); for (const [n, x] of usedLinks) if (x < now) usedLinks.delete(n); }, 300e3).unref();
const cookies = req => { const out = {}; for (const part of String(req.headers.cookie || '').split(';')) { const i = part.indexOf('='); if (i > 0) out[part.slice(0, i).trim()] = part.slice(i + 1).trim(); } return out; };
const sessionCookie = (v, ms) => `${COOKIE}=${v}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${Math.floor(ms / 1000)}${IS_PROD ? '; Secure' : ''}`;
// Admins come from ADMIN_EMAILS; partners (influencers) from the shop database, and lose access the moment they are deactivated.
let shop = null;
const canSignIn = e => ADMIN_EMAILS.has(e) || !!(shop && shop.isPartner(e));
const sessionEmail = req => { const d = openAuth(SESSION_KEY, cookies(req)[COOKIE]); return d && d.k === 's' ? d.e : null; };
const adminOf = req => { const e = sessionEmail(req); return e && ADMIN_EMAILS.has(e) ? e : null; };
const homeOf = e => ADMIN_EMAILS.has(e) ? '/admin' : '/partner';
function sendAdmin(req, res, name, status = 200, swap = s => s, { index = false } = {}) {
  const entry = load(path.join(DIST, '.admin', name + '.html'));
  if (!entry) return json(res, 500, { error: 'Server error' });
  // The built pages say "noindex"; a page that is public right now says so in its HTML as well as in its headers.
  const html = swap(entry.body.toString('utf8'));
  const body = Buffer.from(index ? html.replace('<meta name="robots" content="noindex, follow">', '<meta name="robots" content="index, follow, max-image-preview:large, max-snippet:-1">') : html);
  res.writeHead(status, { ...SECURITY, 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', ...(index ? {} : { 'X-Robots-Tag': 'noindex, nofollow' }), 'Referrer-Policy': 'same-origin', 'Content-Length': body.length });
  res.end(req.method === 'HEAD' ? undefined : body);
}
function readForm(req, limit = 4096) {
  return new Promise((ok, no) => {
    const ct = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
    if (ct !== 'application/x-www-form-urlencoded') { req.resume(); return no(fail('bad_content_type', 415)); }
    let size = 0; const chunks = [];
    req.on('data', c => { size += c.length; if (size <= limit) chunks.push(c); });
    req.on('end', () => size > limit ? no(fail('too_large', 413)) : ok(new URLSearchParams(Buffer.concat(chunks).toString('utf8'))));
    req.on('error', () => no(fail('bad_request')));
  });
}
const LINK_MSG = 'If that address can sign in, we’re sending a link now. It works once, for 15 minutes. If nothing arrives in a few minutes, check Updates and Spam, then try again.';
const linkSends = new Map(); // sha(email) → timestamps of links actually sent in the last hour (failed sends don't count)
async function authRequest(req, res) {
  if (!originOk(req)) return json(res, 403, { error: 'Forbidden' });
  if (limited('authreq:' + clientIp(req), 5, 15 * 60e3)) return json(res, 429, { error: 'Too many requests. Please wait a few minutes and try again.' });
  let email, token;
  try { const b = await readJson(req, 6144); email = str(b, 'email', 254).trim().toLowerCase(); token = str(b, 'turnstile', 4096); } catch (e) { return json(res, e.status || 400, { error: 'Please enter a valid email address.' }); }
  if (!EMAIL.test(email)) return json(res, 400, { error: 'Please enter a valid email address.' });
  const ts = await turnstileOk(token, 'login', clientIp(req));
  if (!ts.ok) { log(ts.reason === 'not_configured' ? 'auth_blocked_config' : 'auth_blocked', { reason: ts.reason }); return json(res, 403, { error: BOT_MSG, code: 'turnstile' }); }
  if (!AUTH_ON) { log('auth_not_configured', {}); return json(res, 503, { error: 'Sign-in is not set up yet.' }); }
  // Checked before the address, so the answer is the same for everyone while email is unavailable.
  if (!RESEND_KEY || !resendReady) { log('auth_mail_unavailable', { key: !!RESEND_KEY, ready: resendReady }); return json(res, 503, { error: 'Sign-in emails can\'t be sent right now. Please try again later.' }); }
  // Same answer whether or not the address may sign in, so the form cannot be used to discover who has an account.
  if (!canSignIn(email)) { log('auth_request', { sent: false }); await sleep(150 + Math.random() * 250); return json(res, 200, { ok: true, message: LINK_MSG }); }
  return sendLink(res, email, null);
}
// Emails a one-time link. join: { n: name, h: handle } makes it a sign-up link for the partner programme.
async function sendLink(res, email, join) {
  const key = sha(email), now = Date.now(), recentSends = (linkSends.get(key) || []).filter(t => now - t < 3600e3);
  if (recentSends.length >= 5) { log('auth_request', { sent: false, reason: 'limit' }); await sleep(150 + Math.random() * 250); return json(res, 200, { ok: true, message: LINK_MSG }); }
  // Take the slot before sending, so requests arriving together cannot each see an empty history; give it back if the send fails.
  recentSends.push(now); linkSends.set(key, recentSends);
  const release = () => { const a = (linkSends.get(key) || []); const i = a.indexOf(now); if (i >= 0) a.splice(i, 1); };
  const n = crypto.randomBytes(16).toString('base64url');
  const link = `${CANONICAL.origin}/login/verify?t=${sealAuth(LINK_KEY, { e: email, n, x: Date.now() + LINK_TTL, k: 'l', ...(join ? { j: join } : {}) })}`;
  const lead = join ? `Confirm your email to join the partner programme on ${CANONICAL.host}` : `Here is your link to sign in to ${CANONICAL.host}`;
  const text = `${lead}:\n\n${link}\n\nIt works once, for the next 15 minutes. If you didn't ask for it, you can ignore this email; nothing happens without it.`;
  const html = `<p>${escHtml(lead)}.</p>${mailButton(link, join ? 'Confirm and join' : 'Sign in')}<p>It works once, for the next 15 minutes. If you didn't ask for it, you can ignore this email; nothing happens without it.</p>`;
  const r = await sendMail({ to: [email], subject: join ? 'Confirm your email to join' : 'Your sign-in link', text, html, idem: sha('auth|' + n) });
  log('auth_request', { sent: r.ok, status: r.status || null, join: !!join });
  // Admins (whose address is public) get the honest failure. Everyone else gets the same conditional message as any
  // address, which stays true when a send fails ("if nothing arrives, try again"); operators see the failure in the log.
  if (!r.ok) release();
  if (!r.ok && !ADMIN_EMAILS.has(email)) { log('auth_send_failed', { status: r.status || null }); return json(res, 200, { ok: true, message: LINK_MSG }); }
  if (!r.ok) return json(res, 502, { error: 'The sign-in email couldn\'t be sent just now. Please try again in a minute.' });
  return json(res, 200, { ok: true, message: LINK_MSG });
}
// Anyone may join the partner programme when it is open. The account is created only after the emailed link is
// confirmed, so nobody can be signed up by someone else.
// name and handle are capped at 80 characters each, so the link stays well inside TOKEN_SHAPE in any script
const JOIN_MAIL_PER_HOUR = 60;
async function authJoin(req, res) {
  if (!originOk(req)) return json(res, 403, { error: 'Forbidden' });
  if (limited('authjoin:' + clientIp(req), 5, 15 * 60e3)) return json(res, 429, { error: 'Too many requests. Please wait a few minutes and try again.' });
  let b, email, name, handle;
  try { b = await readJson(req, 6144); email = str(b, 'email', 254).trim().toLowerCase(); name = str(b, 'name', 80).trim(); handle = str(b, 'handle', 80).trim(); } catch (e) { return json(res, e.status || 400, { error: 'Please check the form and try again.' }); }
  if (!EMAIL.test(email) || name.length < 2) return json(res, 400, { error: 'Please enter your name and a valid email address.' });
  if (b.agree !== true) return json(res, 400, { error: 'Please agree to the programme terms to join.' });
  const ts = await turnstileOk(str(b, 'turnstile', 4096), 'join', clientIp(req));
  if (!ts.ok) { log('join_blocked', { reason: ts.reason }); return json(res, 403, { error: BOT_MSG, code: 'turnstile' }); }
  if (!AUTH_ON || !shop || !shop.joinOpen()) return json(res, 503, { error: 'Joining isn\'t open just yet. Please check back soon.' });
  if (!RESEND_KEY || !resendReady) return json(res, 503, { error: 'Emails can\'t be sent right now. Please try again later.' });
  // Sign-up mail has its own hourly budget, so a burst of sign-ups cannot crowd out sign-in mail.
  if (!canSignIn(email) && limited('authjoin:all', JOIN_MAIL_PER_HOUR, 3600e3)) { log('join_blocked', { reason: 'budget' }); await sleep(150 + Math.random() * 250); return json(res, 200, { ok: true, message: LINK_MSG }); } // the same answer as any address, so the budget reveals nothing about who has an account
  return sendLink(res, email, canSignIn(email) ? null : { n: name, h: handle }); // existing accounts just get a sign-in link
}
async function authVerify(req, res) {
  if (!originOk(req)) { log('auth_verify', { ok: false, reason: 'origin' }); return sendAdmin(req, res, 'link-error', 403); }
  if (limited('authver:' + clientIp(req), 20, 15 * 60e3)) return sendAdmin(req, res, 'link-error', 429);
  let t; try { t = (await readForm(req)).get('t'); } catch (e) { return sendAdmin(req, res, 'link-error', e.status || 400); }
  const d = openAuth(LINK_KEY, t);
  if (!d || d.k !== 'l' || typeof d.n !== 'string' || usedLinks.has(d.n)) { log('auth_verify', { ok: false }); return sendAdmin(req, res, 'link-error', 400); }
  // A link is used up only once it has worked: if joining is closed or the account can't be created, it stays valid until it expires.
  let allowed = canSignIn(d.e);
  if (!allowed) { try { allowed = !!(d.j && shop && shop.join(d.e, d.j.n, d.j.h)); } catch (e) { log('auth_verify', { ok: false, reason: 'join_error', msg: e.message }); return sendAdmin(req, res, 'link-error', 500); } }
  if (!allowed) { log('auth_verify', { ok: false, reason: 'join_closed' }); return sendAdmin(req, res, 'link-error', 400); }
  usedLinks.set(d.n, d.x);
  log('auth_verify', { ok: true, joined: !!d.j });
  res.writeHead(303, { ...SECURITY, Location: homeOf(d.e), 'Cache-Control': 'no-store', 'Set-Cookie': sessionCookie(sealAuth(SESSION_KEY, { e: d.e, x: Date.now() + SESSION_TTL, k: 's' }), SESSION_TTL) });
  res.end();
}
function authLogout(req, res) {
  if (!originOk(req)) { res.writeHead(403, SECURITY); return res.end(); }
  res.writeHead(303, { ...SECURITY, Location: '/login', 'Cache-Control': 'no-store', 'Set-Cookie': sessionCookie('', 0) });
  res.end();
}
const redirect = (res, to) => { res.writeHead(303, { ...SECURITY, Location: to, 'Cache-Control': 'no-store' }); res.end(); };
// /login is the one sign-in address for the site (admin now, other accounts later); /admin/* holds the private tools.
function loginRoute(req, res, url) {
  const p = url.pathname;
  if (p === '/login/verify') {
    const t = url.searchParams.get('t'), d = openAuth(LINK_KEY, t);
    if (!d || d.k !== 'l' || usedLinks.has(d.n)) return sendAdmin(req, res, 'link-error', 400);
    return sendAdmin(req, res, 'confirm', 200, s => s.replace('__TOKEN__', t)); // t matched TOKEN_SHAPE: only URL-safe characters
  }
  if (p !== '/login' && p !== '/login/') return sendFile(req, res, load(path.join(DIST, '404.html')), 404, { 'Cache-Control': 'no-store' });
  const signedIn = sessionEmail(req);
  if (signedIn) return redirect(res, homeOf(signedIn));
  return sendAdmin(req, res, 'login');
}
function adminRoute(req, res, url) {
  const p = url.pathname;
  if (p === '/admin/auth') return redirect(res, '/login/verify' + url.search); // links emailed before the move to /login
  const who = adminOf(req);
  if (!who) return redirect(res, '/login');
  if (p === '/admin') return sendAdmin(req, res, 'index', 200, s => s.replace('__EMAIL__', escHtml(who)));
  if (p === '/admin/signature') return sendAdmin(req, res, 'signature');
  if (p === '/admin/orders') return sendAdmin(req, res, 'orders');
  if (p === '/admin/settings') return sendAdmin(req, res, 'settings');
  if (p === '/admin/partners') return sendAdmin(req, res, 'partners');
  return sendFile(req, res, load(path.join(DIST, '404.html')), 404, { 'Cache-Control': 'no-store' });
}

// Applies only the outstanding additions of a freshly read subscriber, recording progress in the field. Always called
// inside serial(email). Returns { left: additions still outstanding, saved: whether progress was recorded in Kit }.
// When the progress write fails, the caller keeps the work queued: the next pass re-reads, skips tags already held and
// writes the progress again.
async function settle(sub) {
  const topics = interestsOf(sub), have = new Set(taggedOf(sub));
  const before = outstandingOf(sub), left = [];
  for (const k of before) {
    if (have.has(k)) continue; // already a member: nothing to replay
    const r = await kit('POST', `/tags/${TAGS[k]}/subscribers`, { email_address: sub.email_address }, { retries: 1 });
    if (!r.ok) left.push(k);
  }
  let saved = true;
  if (left.length !== before.length) {
    const r = await kit('PUT', `/subscribers/${sub.id}`, { fields: { [KIT_INTERESTS_FIELD]: encodeField(topics, left) } }, { retries: 1 });
    if (!r.ok) { saved = false; log('kit_write_queued', { write: 'progress', status: r.status }); }
  }
  return { left, saved };
}
const RETRY_BASE = Number(env('KIT_RETRY_BASE_MS', 60000));
const queue = (email, id) => { const k = sha(email); if (!jobs.has(k)) jobs.set(k, { email, id, attempts: 0, next: Date.now() + RETRY_BASE }); };

let jobsRunning = false;
async function runJobs() {
  if (jobsRunning || reconcileRunning) return; // never overlap with itself or with the reconciliation sweep
  jobsRunning = true;
  try {
    const now = Date.now();
    for (const [key, job] of jobs) {
      if (job.next > now) continue;
      const result = await serial(sha(job.email), async () => {
        const { ok, sub } = await readSub(job.email, job.id);
        if (!ok || !sub) return 'retry';           // Kit unavailable, or the record not visible yet: try again later
        if (!live(sub)) return 'unsubscribed';   // unsubscribed, bounced or complained since: do nothing
        if (!isPending(sub)) return 'not_pending'; // settled meanwhile, or edited in Kit: never write stale topics
        const { left, saved } = await settle(sub);
        return left.length || !saved ? 'retry' : 'done';
      });
      if (result === 'done') { jobs.delete(key); log('kit_write_recovered', { attempts: job.attempts + 1 }); }
      else if (result !== 'retry') { jobs.delete(key); log('kit_retry_dropped', { reason: result, attempts: job.attempts + 1 }); }
      else if (++job.attempts >= 7) {
        jobs.delete(key); log('kit_write_failed', { attempts: job.attempts });
        if (resendReady) sendMail({ subject: '[Website] Kit update is still pending', idem: sha('manual|' + key + '|' + new Date().toISOString().slice(0, 10)), text: `Some topic tags for ${job.email} could not be applied after repeated retries.\n\nThe subscriber is still marked pending in Kit (Interests field ends with ";pending"), so the 6-hourly sweep will keep trying. If it persists, check the Kit API status or add the tags by hand.` }).catch(() => {});
      } else job.next = now + RETRY_BASE * 2 ** (job.attempts - 1);
    }
  } finally { jobsRunning = false; }
}
setInterval(runJobs, Number(env('KIT_RETRY_TICK_MS', 30000))).unref();

// Sweep over the whole list (cursor pagination, tags included). Settles only subscribers still marked pending.
let reconcileRunning = false;
async function reconcileTags() {
  if (!KIT_KEY || reconcileRunning || jobsRunning) return;
  reconcileRunning = true;
  let checked = 0, fixed = 0, failedCount = 0, pages = 0, after = '';
  try {
    do {
      const r = await kit('GET', `/subscribers?status=all&include=tags&per_page=1000${after ? '&after=' + encodeURIComponent(after) : ''}`);
      if (!r.ok) { log('reconcile_failed', { step: 'subscribers', status: r.status, pages }); return; }
      pages++;
      for (const s of r.data?.subscribers || []) {
        if (!live(s) || !isPending(s)) continue;
        checked++;
        const out = await serial(sha(s.email_address), async () => {
          const { ok, sub: cur } = await readSub(s.email_address, s.id); // authoritative re-read: the list page may be stale
          if (!ok || !cur) return 1;
          if (!live(cur) || !isPending(cur)) return 0;
          const { left, saved } = await settle(cur);
          if (left.length || !saved) queue(s.email_address, s.id);
          return left.length;
        });
        out ? failedCount++ : fixed++;
      }
      after = r.data?.pagination?.has_next_page ? r.data.pagination.end_cursor : '';
    } while (after && pages < 100);
    log('reconcile', { checked, fixed, failed: failedCount, pages });
  } catch (e) { log('reconcile_failed', { step: 'exception', msg: e.name }); }
  finally { reconcileRunning = false; }
}

async function subscribe(req, res) {
  if (!originOk(req)) return json(res, 403, { error: 'Request blocked.', code: 'origin' });
  const ip = clientIp(req);
  if (limited('sub:' + ip, 6, 10 * 60e3)) return json(res, 429, { error: 'Too many attempts. Please wait a few minutes and try again.', code: 'rate_limited' });
  let b, email, first, consent, hp, form, rawInterests, landing, page, token;
  try {
    b = await readJson(req);
    email = str(b, 'email', 300).trim().toLowerCase(); first = str(b, 'first_name', 120); consent = bool(b, 'consent'); hp = str(b, 'website', 200);
    form = str(b, 'form', 30).replace(/[^a-z0-9_-]/gi, ''); landing = str(b, 'landing', 600); page = str(b, 'page', 200); token = str(b, 'turnstile', 4096);
    rawInterests = b.interests === undefined || b.interests === null ? [] : b.interests;
    if (!Array.isArray(rawInterests) || rawInterests.length > 10 || rawInterests.some(x => typeof x !== 'string')) throw fail('bad_interests');
  } catch (e) { return json(res, e.status || 400, { error: 'Invalid request.', code: e.code === 'bad_interests' ? 'invalid_interests' : 'bad_request' }); }
  if (hp) { log('signup_honeypot', { form }); return json(res, 200, { ok: true, state: 'pending', message: PENDING_MSG }); }
  if (!EMAIL.test(email) || email.length > 254) return json(res, 400, { error: 'Please enter a valid email address.', code: 'invalid_email' });
  if (rawInterests.some(k => !Object.hasOwn(TAGS, k))) return json(res, 400, { error: 'Please choose from the listed topics.', code: 'invalid_interests' });
  if (!consent) return json(res, 400, { error: 'Please tick the box to agree to receive emails.', code: 'no_consent' });
  const ts = await turnstileOk(token, 'subscribe', ip);
  if (!ts.ok) { log(ts.reason === 'not_configured' ? 'signup_blocked_config' : 'signup_blocked', { reason: ts.reason }); return json(res, 403, { error: BOT_MSG, code: 'turnstile' }); }
  if (!KIT_KEY) { log('signup_unavailable', { reason: 'no_api_key' }); return json(res, 503, { error: 'Sign-ups are temporarily unavailable. Please try again later.', code: 'not_configured' }); }

  const interests = [...new Set(rawInterests)].sort();
  if (!interests.length) interests.push('author_updates');
  const tidy = n => /[a-z]/.test(n) && /[A-Z]/.test(n) ? n : n.toLowerCase().replace(/(^|[\s'-])(\p{L})/gu, (m, a, c) => a + c.toUpperCase());
  const firstName = tidy(first.replace(/[<>"]/g, '').replace(/\s+/g, ' ').trim().slice(0, 60));
  const key = sha(email + '|' + interests.join(','));
  const prev = recent.get(key);
  if (prev) { log('signup_repeat', { form }); return json(res, 200, prev.body); }
  const out = await serial(sha(email), () => doSubscribe({ email, firstName, interests, referrer: cleanLanding(landing, page), form }));
  if (out.status === 200 && !out.noCache) recent.set(key, { t: Date.now(), body: out.body });
  return json(res, out.status, out.body);
}

// An address already on the list (active or pending): prove ownership before changing anything.
async function existingFlow(existing, { email, firstName, interests, referrer, form, ok, unavailable }) {
  const prior = existing.state;
  // Existing address: prove ownership before changing anything. Compare with the tags actually held in Kit.
  const have = new Set([...taggedOf(existing), ...outstandingOf(existing)]); // settled field values don't count: tags are the truth
  const added = interests.filter(k => !have.has(k));
  if (prior === 'inactive') {
    // Still unconfirmed: re-send Kit's own confirmation email (no other changes).
    const again = await kit('POST', `/forms/${KIT_FORM}/subscribers`, { email_address: email, referrer });
    if (!again.ok) { log('signup_error', { step: 'form', status: again.status, err: again.error || null }); return unavailable; }
  }
  let unsent = false;
  if (added.length) {
    if (!resendReady) { log('prefs_unavailable', { prior }); unsent = true; }
    else {
      const link = `${CANONICAL.origin}/preferences#t=${encodeURIComponent(signPrefs(email, added.sort()))}`;
      const names = { book_launch: 'Book launches', author_updates: 'Author updates', signed_copies: 'Signed copies', events: 'Events', technical_articles: 'Technical articles' };
      const greeting = `Hello${firstName ? ' ' + firstName : ''},`;
      const intro = `Someone (hopefully you) asked to add these topics to your subscription on ${CANONICAL.host}:`;
      const topics = added.map(k => names[k]);
      const confirm = 'Open your preferences within 3 days and press “Confirm”.';
      const ignore = "If this wasn't you, ignore this email and nothing will change.";
      const mail = { to: [email], subject: 'Confirm your email preferences', idem: sha('prefs|' + email + '|' + added.join(',') + '|' + new Date().toISOString().slice(0, 10)),
        text: `${greeting}\n\n${intro}\n\n${topics.map(name => '• ' + name).join('\n')}\n\n${confirm}\n${link}\n\n${ignore}`,
        html: `<p>${escHtml(greeting)}</p><p>${escHtml(intro)}</p><ul>${topics.map(name => `<li>${escHtml(name)}</li>`).join('')}</ul><p>${confirm}</p>${mailButton(link, 'Review email preferences')}<p>${ignore}</p>` };
      const r = await sendMail(mail);
      if (!r.ok) { log('prefs_mail_failed', { status: r.status }); unsent = true; retryMail(mail); }
    }
  }
  log('signup_existing', { form, prior, newTopics: added.length, unsent });
  // Same answer as for a new address (no enumeration); an unsent link is never cached, so resubmitting tries again.
  return { ...ok(), noCache: unsent };
}

async function doSubscribe({ email, firstName, interests, referrer, form }) {
  const unavailable = { status: 502, body: { error: 'We could not complete your sign-up just now. Please try again in a moment.', code: 'kit_error' } };
  const found = await lookup(email);
  if (!found.ok) { log('signup_error', { step: 'lookup', status: found.status, err: found.error || null }); return found.status === 401 || found.status === 403 ? { status: 503, body: { error: 'Sign-ups are temporarily unavailable. Please try again later.', code: 'kit_auth' } } : unavailable; }
  const existing = (found.data?.subscribers || [])[0] || null;
  const prior = existing?.state || 'new';
  if (SUPPRESSED.has(prior)) {
    log('signup_suppressed', { form, prior });
    return { status: 409, body: { error: `This address can't be added automatically. If you'd like to subscribe, please email ${MAIL_TO[0]}.`, code: 'suppressed' } };
  }
  const ok = (extra = {}) => ({ status: 200, body: { ok: true, state: 'pending', partial: false, message: PENDING_MSG, ...extra } });

  if (prior === 'active' || prior === 'inactive') return await existingFlow(existing, { email, firstName, interests, referrer, form, ok, unavailable });

  // New address, or previously unsubscribed. Kit's create is an upsert, and the list lookup above can lag behind, so the
  // create call carries no preferences: its answer tells us whether the record already existed (200) or is new (201).
  const pendingValue = encodeField(interests, interests);
  const created = await kit('POST', '/subscribers', { email_address: email, state: 'inactive' }); // no name or preferences: it may be an existing record
  if (!created.ok) { log('signup_error', { step: 'create', status: created.status, err: created.error || null }); return unavailable; }
  const sub = created.data?.subscriber;
  if (!sub?.id) { log('signup_error', { step: 'create', status: created.status, err: 'no_id' }); return unavailable; }
  if (SUPPRESSED.has(sub.state)) { log('signup_suppressed', { form, prior: sub.state }); return { status: 409, body: { error: `This address can't be added automatically. If you'd like to subscribe, please email ${MAIL_TO[0]}.`, code: 'suppressed' } }; }
  if (created.status !== 201 && live(sub)) {
    // Already on the list after all (the lookup was stale): treat it as an existing address, which needs email confirmation.
    const fresh = await readSub(email, sub.id);
    if (!fresh.ok || !fresh.sub) { log('signup_error', { step: 'reread', status: 0 }); return unavailable; }
    return await existingFlow(fresh.sub, { email, firstName, interests, referrer, form, ok, unavailable });
  }
  const isNew = created.status === 201;
  const w = await kit('PUT', `/subscribers/${sub.id}`, { ...(isNew && firstName ? { first_name: firstName } : {}), fields: { [KIT_INTERESTS_FIELD]: pendingValue } }, { retries: 2 });
  if (!w.ok) { log('signup_error', { step: 'field', status: w.status }); return unavailable; } // no form or tags without the durable record
  const added = await kit('POST', `/forms/${KIT_FORM}/subscribers`, { email_address: email, referrer });
  if (!added.ok) { log('signup_error', { step: 'form', status: added.status, err: added.error || null }); return unavailable; }
  const { left: failed, saved } = await settle({ ...sub, email_address: email, tags: existing?.tags || [], fields: { [KIT_INTERESTS_FIELD]: pendingValue } });
  if (failed.length || !saved) queue(email, sub.id);
  log(failed.length ? 'signup_partial' : 'signup_ok', { form, interests, prior, tagsFailed: failed });
  if (resendReady) {
    const alertFor = interests.filter(k => k === 'signed_copies' || k === 'events');
    if (alertFor.length) {
      const what = alertFor.map(k => ({ signed_copies: 'a signed copy', events: 'event announcements' }[k])).join(' and ');
      sendMail({ subject: `[Website] New request: ${what}`, idem: sha('alert|' + email + '|' + interests.join(',')), text: `${firstName || 'Someone'} <${email}> asked for ${what}.\n\nInterests: ${interests.join(', ')}\nKit status: awaiting email confirmation\nSigned up from: ${referrer}\n\nThey are tagged in Kit, so you can email them from there.` }).catch(() => {});
    }
  }
  return ok(failed.length ? { partial: true, message: 'Almost there. Please check your inbox and confirm your subscription. (Some of your topic choices will be saved shortly.)' } : {});
}

/* Preference confirmation.
   GET  /api/preferences?t=…        : legacy links from earlier emails; redirects to the read-only page. Changes nothing.
   GET  /api/preferences/status?t=… : read-only check used by /preferences to show what will be added. Changes nothing.
   POST /api/preferences {t}        : the owner pressed Confirm. Only this applies the topics. */
const NAMES = { book_launch: 'Book launches', author_updates: 'Author updates', signed_copies: 'Signed copies', events: 'Events', technical_articles: 'Technical articles' };
const mask = e => { const [u, d] = e.split('@'); return (u.length <= 2 ? u[0] + '*' : u[0] + '*'.repeat(Math.min(6, u.length - 2)) + u.slice(-1)) + '@' + d; };
function preferencesLegacy(req, res, url) {
  res.writeHead(303, { Location: '/preferences#t=' + encodeURIComponent(url.searchParams.get('t') || ''), ...SECURITY, 'Cache-Control': 'no-store' }); res.end();
}
function preferencesStatus(req, res, url) {
  if (limited('prefs:' + clientIp(req), 30, 10 * 60e3)) return json(res, 429, { ok: false, state: 'rate_limited' });
  const d = verifyPrefs(url.searchParams.get('t'));
  if (!d) return json(res, 200, { ok: false, state: 'expired' });
  return json(res, 200, { ok: true, state: 'ready', email: mask(d.e), topics: d.i.map(k => NAMES[k]) });
}
async function preferencesConfirm(req, res) {
  if (!originOk(req)) return json(res, 403, { ok: false, state: 'error', code: 'origin' });
  if (limited('prefs:' + clientIp(req), 30, 10 * 60e3)) return json(res, 429, { ok: false, state: 'rate_limited' });
  let t; try { t = str(await readJson(req), 't', 4096); } catch (e) { return json(res, e.status || 400, { ok: false, state: 'error' }); }
  const d = verifyPrefs(t);
  if (!d) { log('prefs_invalid', {}); return json(res, 200, { ok: false, state: 'expired' }); }
  const out = await serial(sha(d.e), async () => {
    const { ok, sub } = await readSub(d.e);
    if (!ok || !sub) return 'error';            // nothing changed; the link still works
    if (!live(sub)) return 'gone';
    // Base the list on what Kit holds now (tags) plus additions still outstanding, then add the confirmed topics.
    // Interests removed in Kit stay removed; only topics not yet held become outstanding.
    const held = taggedOf(sub);
    const outstanding = [...new Set([...outstandingOf(sub), ...d.i])].filter(k => !held.includes(k));
    const pendingValue = encodeField([...held, ...outstanding, ...d.i], outstanding);
    const w = await kit('PUT', `/subscribers/${sub.id}`, { fields: { [KIT_INTERESTS_FIELD]: pendingValue } }, { retries: 2 });
    if (!w.ok) { log('prefs_error', { step: 'field', status: w.status }); return 'error'; }  // nothing changed; the link still works
    const { left: failed, saved } = await settle({ ...sub, fields: { [KIT_INTERESTS_FIELD]: pendingValue } });
    if (failed.length || !saved) queue(d.e, sub.id);
    log('prefs_confirmed', { topics: d.i, tagsFailed: failed });
    return failed.length ? 'pending' : 'updated'; // pending: saved in Kit, some topics will be applied shortly
  });
  return json(res, out === 'error' ? 502 : 200, { ok: out === 'updated' || out === 'pending', state: out });
}

/* ---------- Resend ---------- */
async function ensureResendDomain() {
  if (!RESEND_KEY) { log('resend', { state: 'missing_key' }); return; }
  try {
    const all = await resendApi('GET', '/domains');
    if (!all.ok) { log('resend', { state: 'list_failed', status: all.status }); setTimeout(ensureResendDomain, 10 * 60e3).unref(); return; }
    const dom = (all.data?.data || []).find(d => d.name === MAIL_DOMAIN);
    if (!dom) { log('resend', { state: 'domain_missing', domain: MAIL_DOMAIN }); return; }
    const full = await resendApi('GET', `/domains/${dom.id}`);
    const d = full.data || dom;
    resendReady = d.status === 'verified';
    if (!resendReady) {
      log('resend_dns', { domain: d.name, status: d.status, records: (d.records || []).map(r => ({ type: r.type, name: r.name, status: r.status })) });
      setTimeout(ensureResendDomain, 5 * 60e3).unref();
    } else log('resend', { state: 'verified', domain: d.name });
  } catch (e) { log('resend', { state: 'error', msg: e.name }); setTimeout(ensureResendDomain, 10 * 60e3).unref(); }
}
async function sendMail({ subject, text, replyTo, idem, to, html: htmlBody }) {
  if (!RESEND_KEY) return { ok: false, status: 0 };
  const html = renderMail({ origin: CANONICAL.origin, host: CANONICAL.host, name: site.person.name, book: site.book.title, subject, text, bodyHtml: htmlBody });
  const signedText = `${text}\n\n— ${site.person.name}\nAuthor of ${site.book.title}\n${CANONICAL.origin}/`;
  // The idempotency key makes retries safe: Resend sends at most one email per key.
  const r = await resendApi('POST', '/emails', { from: MAIL_FROM, to: to || MAIL_TO, subject, text: signedText, html, ...(replyTo ? { reply_to: replyTo } : {}) }, idem ? { 'Idempotency-Key': idem.slice(0, 64) } : {});
  if (!r.ok) log('mail_error', { status: r.status, err: r.error || null });
  return { ok: r.ok, status: r.status };
}

// A preference link that could not be sent is retried a few times (1, 2, 4, 8 min); the idempotency key prevents
// duplicates. If it still fails, the reader can simply submit the form again, which is never answered from cache.
function retryMail(mail, attempt = 0) {
  if (attempt >= 4) { log('prefs_mail_gave_up', {}); return; }
  setTimeout(async () => {
    const r = await sendMail(mail).catch(() => ({ ok: false }));
    if (r.ok) log('prefs_mail_recovered', { attempts: attempt + 2 }); else retryMail(mail, attempt + 1);
  }, Number(env('MAIL_RETRY_BASE_MS', 60000)) * 2 ** attempt).unref();
}

/* ---------- POST /api/contact ---------- */
const TOPICS = { press: 'Press & media', events: 'Events & book clubs', reader: 'A message from a reader', work: 'Work & collaboration', other: 'Something else' };
async function contact(req, res) {
  if (!originOk(req)) return json(res, 403, { error: 'Request blocked.', code: 'origin' });
  const ip = clientIp(req);
  if (limited('contact:' + ip, 3, 10 * 60e3)) return json(res, 429, { error: 'Too many messages. Please wait a few minutes and try again.', code: 'rate_limited' });
  let name, email, topic, message, elapsed, hp, page, landing, token;
  try {
    const b = await readJson(req, 16 * 1024);
    name = str(b, 'name', 200).replace(/[\r\n<>"]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80);
    email = str(b, 'email', 300).trim().toLowerCase(); topic = str(b, 'topic', 20); message = str(b, 'message', 4000).replace(/\r/g, '').trim().slice(0, 3000);
    elapsed = num(b, 'elapsed'); hp = str(b, 'website', 200); page = str(b, 'page', 200); landing = str(b, 'landing', 600); token = str(b, 'turnstile', 4096);
  } catch (e) { return json(res, e.status || 400, { error: 'Invalid request.', code: 'bad_request' }); }
  if (hp) { log('contact_spam', { honeypot: true }); return json(res, 200, { ok: true }); }
  const fast = elapsed > 0 && elapsed < 2500; // a soft signal only: Turnstile decides, so fast-but-human messages are still delivered
  if (!Object.hasOwn(TOPICS, topic)) topic = 'other';
  const errors = {};
  if (name.length < 2) errors.name = 'Please tell me your name.';
  if (!EMAIL.test(email) || email.length > 254) errors.email = 'Please enter a valid email so I can reply.';
  if (message.length < 10) errors.message = 'Please write a little more (at least 10 characters).';
  if (Object.keys(errors).length) return json(res, 400, { error: 'Please check the highlighted fields.', code: 'invalid', fields: errors });
  const ts = await turnstileOk(token, 'contact', ip);
  if (!ts.ok) { log(ts.reason === 'not_configured' ? 'contact_blocked_config' : 'contact_blocked', { reason: ts.reason }); return json(res, 403, { error: BOT_MSG, code: 'turnstile' }); }
  if (!RESEND_KEY || !resendReady) { log('contact_unavailable', { key: !!RESEND_KEY, ready: resendReady }); return json(res, 503, { error: `The contact form is being set up. Please email ${MAIL_TO[0]} directly for now.`, code: 'not_ready' }); }
  const from = cleanPage(page), land = cleanLanding(landing, from);
  const text = `${TOPICS[topic]}\n\nFrom: ${name} <${email}>\n\n${message}\n\n---\nSent from ${CANONICAL.origin}${from}\nFirst landed on: ${land}\nReply to this email to answer ${name.split(' ')[0]} directly.`;
  const r = await sendMail({ subject: `[Website] ${TOPICS[topic]} from ${name}`, text, replyTo: `${name} <${email}>`, idem: sha('contact|' + email + '|' + message) });
  log(r.ok ? 'contact_ok' : 'contact_error', { topic, status: r.status || null, fast });
  if (!r.ok) return json(res, 502, { error: `Your message couldn't be sent just now. Please try again, or email ${MAIL_TO[0]}.`, code: 'send_failed' });
  return json(res, 200, { ok: true });
}

/* ---------- POST /api/event: allowlisted names and properties only ---------- */
const EVENTS = new Set(['pageview', 'mode_switch', 'book_turn', 'yay_click', 'signup_start', 'signup_success', 'signup_error', 'confirm_page_view', 'prefs_page_view', 'signed_copy_request',
  'excerpt_cta', 'excerpt_open', 'excerpt_progress', 'excerpt_end_cta', 'retailer_click', 'notify_click', 'outbound_click', 'download', 'cv_download', 'cv_request',
  'contact_start', 'contact_topic', 'contact_success', 'contact_error', 'project_filter', 'project_view', 'share', 'quote_view', 'article_view']);
const PROP_KEYS = new Set(['label', 'href', 'form', 'interests', 'code', 'to', 'how', 'percent', 'topic', 'filter', 'slug', 'network', 'kind', 'state', 'partial']);
function cleanHref(v) {
  try { const u = new URL(v); return (u.origin + u.pathname).slice(0, 200); } catch { return ''; } // no query strings: they can carry personal data
}
async function event(req, res) {
  const done = () => { res.writeHead(204, SECURITY); res.end(); };
  if (!originOk(req) || limited('ev:' + clientIp(req), 120, 60e3)) return done();
  let b; try { b = await readJson(req, 4096); } catch { return done(); }
  const name = typeof b.name === 'string' ? b.name : '';
  if (!EVENTS.has(name)) return done();
  const props = {};
  if (b.props && typeof b.props === 'object' && !Array.isArray(b.props)) for (const [k, v] of Object.entries(b.props).slice(0, 10)) {
    if (!PROP_KEYS.has(k) || (typeof v !== 'string' && typeof v !== 'number' && typeof v !== 'boolean')) continue;
    props[k] = k === 'href' ? cleanHref(String(v)) : String(v).slice(0, 120);
  }
  const utm = {};
  if (b.utm && typeof b.utm === 'object' && !Array.isArray(b.utm)) for (const k of ['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content']) if (typeof b.utm[k] === 'string') utm[k] = b.utm[k].replace(/[^\w\-. ]/g, '').slice(0, 80);
  const ref = typeof b.ref === 'string' ? (() => { try { return new URL(b.ref).hostname.slice(0, 100); } catch { return ''; } })() : '';
  log('event', { name, path: cleanPage(typeof b.path === 'string' ? b.path : '/'), props, utm, ref });
  done();
}

/* ---------- router ---------- */
const REDIRECTS = { '/index.html': '/', '/home': '/', '/dev': '/developer', '/projects': '/developer#projects', '/newsletter': '/#newsletter', '/media': '/press', '/excerpt': '/read', '/thoughts': '/quotes' };
const server = http.createServer(async (req, res) => {
  let url; try { url = new URL(req.url, 'http://x'); } catch { res.writeHead(400, SECURITY); return res.end(); }
  const p = url.pathname;
  try {
    if (p === '/healthz') { res.writeHead(200, { 'Content-Type': 'text/plain', 'Cache-Control': 'no-store' }); return res.end('ok'); }
    const host = String(req.headers.host || '').toLowerCase();
    const fwdHost = String(req.headers['x-forwarded-host'] || '').toLowerCase();
    if (IS_PROD && !HOSTS.has(host) && !HOSTS.has(fwdHost)) { res.writeHead(301, { Location: CANONICAL.origin + req.url, ...SECURITY }); return res.end(); }
    if (p.startsWith('/api/')) {
      if (shop && await shop.handle(req, res, url)) return;
      if (p === '/api/preferences' && (req.method === 'GET' || req.method === 'HEAD')) return preferencesLegacy(req, res, url);
      if (p === '/api/preferences/status' && (req.method === 'GET' || req.method === 'HEAD')) return preferencesStatus(req, res, url);
      if (p === '/api/preferences' && req.method === 'POST') return await preferencesConfirm(req, res);
      if (req.method !== 'POST') { res.writeHead(405, { Allow: 'POST', ...SECURITY }); return res.end(); }
      if (p === '/api/subscribe') return await subscribe(req, res);
      if (p === '/api/event') return await event(req, res);
      if (p === '/api/contact') return await contact(req, res);
      if (p === '/api/auth/request') return await authRequest(req, res);
      if (p === '/api/auth/join') return await authJoin(req, res);
      if (p === '/api/auth/verify') return await authVerify(req, res);
      if (p === '/api/auth/logout') return authLogout(req, res);
      return json(res, 404, { error: 'Not found' });
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405, { Allow: 'GET, HEAD', ...SECURITY }); return res.end(); }
    if (host.startsWith('www.')) { res.writeHead(301, { Location: 'https://' + host.slice(4) + req.url, ...SECURITY }); return res.end(); }
    if (Object.hasOwn(REDIRECTS, p)) { res.writeHead(301, { Location: REDIRECTS[p] + url.search, ...SECURITY }); return res.end(); }
    if (p.length > 1 && p.endsWith('/')) { res.writeHead(301, { Location: p.replace(/\/+$/, '') + url.search, ...SECURITY }); return res.end(); }
    if (shop && await shop.handle(req, res, url)) return;
    if (p === '/login' || p.startsWith('/login/')) return loginRoute(req, res, url);
    if (p === '/admin' || p.startsWith('/admin/')) return adminRoute(req, res, url);
    const file = resolve(p);
    const entry = file && load(file);
    if (entry) {
      const isAsset = p.startsWith('/assets/');
      return sendFile(req, res, entry, 200, { 'Cache-Control': isAsset ? (url.search ? 'public, max-age=31536000, immutable' : 'public, max-age=86400') : 'public, max-age=0, must-revalidate' });
    }
    return sendFile(req, res, load(path.join(DIST, '404.html')), 404, { 'Cache-Control': 'no-store' });
  } catch (e) {
    log('server_error', { path: p.slice(0, 100), msg: e.name });
    if (!res.headersSent) json(res, 500, { error: 'Server error' });
  }
});
/* ---------- shop, letters and partners (switched off until configured; see content/shop.json) ---------- */
// Railway mounts volumes owned by root, while this server runs as the unprivileged "node" user. When started as root for
// that reason (RAILWAY_RUN_UID=0), hand the data folder to "node" and give up root for good, before anything is served.
if (process.getuid && process.getuid() === 0 && env('RAILWAY_RUN_UID') === '0') {
  const uid = Number(env('RUN_AS_UID', '1000')), gid = Number(env('RUN_AS_GID', '1000')), dir = env('DATA_DIR') && path.resolve(env('DATA_DIR')); // resolve() drops trailing separators, which would make the open below follow a link
  try {
    if (!(Number.isInteger(uid) && uid > 0 && Number.isInteger(gid) && gid > 0)) throw new Error('RUN_AS_UID and RUN_AS_GID must be non-root ids');
    if (dir) {
      fs.mkdirSync(dir, { recursive: true });
      // No part of the path may be a link: the real path must be the path as written.
      if (fs.realpathSync(dir) !== dir) throw new Error('DATA_DIR must not contain links');
      // The folder itself must be a real directory, not a link to somewhere else; the check and the change use one open handle.
      const fd = fs.openSync(dir, fs.constants.O_RDONLY | fs.constants.O_DIRECTORY | fs.constants.O_NOFOLLOW);
      try { if (!fs.fstatSync(fd).isDirectory()) throw new Error('DATA_DIR is not a directory'); fs.fchownSync(fd, uid, gid); } finally { fs.closeSync(fd); }
      // Only the store's own regular files, and never through a link.
      for (const n of fs.readdirSync(dir)) { const f = path.join(dir, n), st = fs.lstatSync(f); if (st.isFile() && /^shop\.sqlite(-wal|-shm|-journal)?$/.test(n)) fs.lchownSync(f, uid, gid); } }
    process.setgroups([gid]); process.setgid(gid); process.setuid(uid);
    if (process.getuid() === 0 || process.geteuid() === 0 || process.getgid() === 0 || process.getegid() === 0) throw new Error('still root after the handover');
    log('privileges', { dropped: true, uid: process.getuid() });
  } catch (e) { log('privileges_error', { msg: e.message }); process.exit(1); } // never keep serving as root
}
const store = await openStore({ dataDir: env('DATA_DIR'), prod: IS_PROD, log });
shop = createShop({ cfg: loadShopConfig(ROOT), store, site, IS_PROD, CANONICAL, SECURITY, log, json, readJson, str, bool, num, fail, originOk, limited, clientIp, sendMail, turnstileOk, BOT_MSG, escHtml, sha, call, env, EMAIL, ADMIN_EMAILS, MAIL_TO, sessionEmail,
  sendPrivate: (req, res, name, status = 200, o = {}) => sendAdmin(req, res, name, status, o.swap || (s => s), o),
  sendNotFound: (req, res) => sendFile(req, res, load(path.join(DIST, '404.html')), 404, { 'Cache-Control': 'no-store' }) });

server.requestTimeout = 20000; server.headersTimeout = 15000;
server.listen(PORT, '0.0.0.0', () => {
  log('start', { port: PORT, prod: IS_PROD, kit: KIT_KEY ? 'configured' : 'missing_key', form: KIT_FORM, resend: RESEND_KEY ? 'configured' : 'missing_key', turnstile: TS_SECRET ? 'configured' : 'missing_secret', admin: AUTH_ON ? 'configured' : 'off', shop: shop.state() });
  ensureResendDomain(); turnstileSelfCheck();
  if (KIT_KEY && env('KIT_RECONCILE', 'on') !== 'off') { setTimeout(reconcileTags, Number(env('KIT_RECONCILE_DELAY_MS', 120000))).unref(); setInterval(reconcileTags, Number(env('KIT_RECONCILE_INTERVAL_MS', 6 * 3600e3))).unref(); }
});
/* ---------- scheduled journal publication: rebuild the site on the day a scheduled essay is due ---------- */
let rebuilding = false;
// Builds the site into a new sibling directory, then points the server at it. Nothing is renamed: directories
// that come from an image layer cannot be renamed on overlay filesystems (EXDEV), and only the parent of
// DIST_DIR needs to be writable by the runtime user. On restart the server starts from the image's build and
// this check republishes within seconds, so a restart never un-publishes an essay.
function checkSchedule() {
  let sch; try { sch = JSON.parse(fs.readFileSync(path.join(DIST, '.schedule.json'), 'utf8')); } catch { return; }
  const today = new Date().toISOString().slice(0, 10);
  if (!sch.next || today < sch.next || rebuilding) return;
  rebuilding = true;
  const parent = path.dirname(DIST_BASE), prefix = path.basename(DIST_BASE) + '-build-';
  const next = path.join(parent, prefix + Date.now());
  try { for (const d of fs.readdirSync(parent)) if (d.startsWith(prefix) && path.join(parent, d) !== DIST) fs.rmSync(path.join(parent, d), { recursive: true, force: true }); } catch {}
  const child = spawn(process.execPath, [path.join(ROOT, 'src/build.mjs')], { cwd: ROOT, env: { ...process.env, DIST_DIR: next }, stdio: ['ignore', 'ignore', 'pipe'] });
  let errTail = ''; child.stderr.on('data', d => { errTail = (errTail + d).slice(-300); });
  child.on('exit', code => {
    try {
      if (code !== 0) throw new Error('build exit ' + code + ': ' + errTail.replace(/\s+/g, ' ').trim());
      if (!fs.existsSync(path.join(next, 'index.html'))) throw new Error('build produced no index.html');
    } catch (e) {
      log('scheduled_publish_failed', { msg: String(e.message).slice(0, 300) });
      try { fs.rmSync(next, { recursive: true, force: true }); } catch {} // best effort; the active build is untouched
      rebuilding = false; return;
    }
    // The new build is complete: switch to it. Removing the previous runtime build is best-effort and can never undo the switch.
    const prev = DIST; DIST = next; cache.clear(); rebuilding = false;
    log('scheduled_publish', { date: sch.next });
    if (prev !== DIST_BASE) { try { fs.rmSync(prev, { recursive: true, force: true }); } catch (e) { log('scheduled_cleanup_failed', { msg: String(e.message).slice(0, 120) }); } }
  });
  child.on('error', e => { log('scheduled_publish_failed', { msg: String(e.message).slice(0, 300) }); rebuilding = false; });
}
setInterval(checkSchedule, 15 * 60e3).unref(); setTimeout(checkSchedule, 5000).unref();

for (const s of ['SIGTERM', 'SIGINT']) process.on(s, () => server.close(() => process.exit(0)));
