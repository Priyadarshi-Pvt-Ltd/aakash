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

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const DIST = path.resolve(process.env.DIST_DIR || path.join(ROOT, 'dist'));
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
const scriptSrc = ["'self'", 'https://static.cloudflareinsights.com', 'https://challenges.cloudflare.com', ...(A.ga4Id ? ['https://www.googletagmanager.com'] : []), ...(A.posthogKey ? [new URL(A.posthogHost).origin.replace('.i.', '-assets.i.'), new URL(A.posthogHost).origin] : [])];
const connectSrc = ["'self'", 'https://cloudflareinsights.com', 'https://challenges.cloudflare.com', ...(A.ga4Id ? ['https://*.google-analytics.com', 'https://*.googletagmanager.com'] : []), ...(A.posthogKey ? [new URL(A.posthogHost).origin] : [])];
const CSP = [
  "default-src 'self'", `script-src ${scriptSrc.join(' ')}`, "style-src 'self' 'unsafe-inline'", "font-src 'self'",
  "img-src 'self' data:", "media-src 'self'", `connect-src ${connectSrc.join(' ')}`, "frame-src https://challenges.cloudflare.com https://www.youtube-nocookie.com https://player.vimeo.com",
  "worker-src 'none'", "manifest-src 'self'", "base-uri 'self'", "form-action 'self'", "frame-ancestors 'none'", "object-src 'none'", ...(IS_PROD ? ['upgrade-insecure-requests'] : [])
].join('; ');
const SECURITY = {
  'Content-Security-Policy': CSP, 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'strict-origin-when-cross-origin', 'X-Frame-Options': 'DENY',
  'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Resource-Policy': 'same-site',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()',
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
  if (!o) return !IS_PROD || req.headers['sec-fetch-site'] === 'same-origin';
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
     New topics are sent to the address as a signed confirmation link; clicking it applies the topics.
   - Every visitor gets the same answer whether or not the address is already subscribed (no enumeration).
   - Operations for the same address run one after another, so concurrent requests never overwrite each other. */
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const SUPPRESSED = new Set(['bounced', 'complained']);
const PENDING_MSG = 'Almost there. Please check your inbox and click the link to confirm.';
const recent = new Map();   // idempotency: sha(email|interests) → { t, body } for 10 minutes
const locks = new Map();    // per-address serial queue: emailKey → promise of the last queued operation
const jobs = new Map();     // failed Kit writes awaiting retry: key → { type: 'tag'|'field', email, interest?, interests?, attempts, next }
setInterval(() => { const now = Date.now(); for (const [k, v] of recent) if (now - v.t > 10 * 60e3) recent.delete(k); }, 60e3).unref();
const serial = (key, fn) => { const prev = locks.get(key) || Promise.resolve(); const run = prev.catch(() => {}).then(fn); const tail = run.catch(() => {}); locks.set(key, tail); tail.then(() => { if (locks.get(key) === tail) locks.delete(key); }); return run; };
const interestsOf = sub => String(sub?.fields?.[KIT_INTERESTS_FIELD] || '').split(',').map(s => s.trim()).filter(k => Object.hasOwn(TAGS, k));

// Signed, expiring tokens for preference confirmations (HMAC with a key derived from server-side secrets).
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
  try { const d = JSON.parse(Buffer.from(body, 'base64url').toString()); return d.x > Date.now() && EMAIL.test(d.e) && Array.isArray(d.i) && d.i.every(k => Object.hasOwn(TAGS, k)) ? d : null; } catch { return null; }
}

// Kit writes with a durable fallback: if a write fails after its own retries, it is queued and retried for about an hour;
// if it still fails, the author gets a private email listing what to fix by hand. Nothing is silently lost.
async function writeField(email, id, merged) {
  const r = await kit('PUT', `/subscribers/${id}`, { fields: { [KIT_INTERESTS_FIELD]: merged } }, { retries: 1 });
  if (!r.ok) { jobs.set(sha('field|' + email), { type: 'field', email, id, merged, attempts: 1, next: Date.now() + 60e3 }); log('kit_write_queued', { write: 'field', status: r.status }); }
  return r.ok;
}
async function applyTags(email, interests) {
  const failed = [];
  for (const k of interests) {
    const r = await kit('POST', `/tags/${TAGS[k]}/subscribers`, { email_address: email });
    if (!r.ok) { failed.push(k); jobs.set(sha('tag|' + email + '|' + k), { type: 'tag', email, interest: k, attempts: 1, next: Date.now() + 60e3 }); }
  }
  return failed;
}
let jobsRunning = false;
async function runJobs() {
  if (jobsRunning || reconcileRunning) return; // never overlap with itself or with the reconciliation sweep
  jobsRunning = true;
  try {
    const now = Date.now();
    for (const [key, job] of jobs) {
      if (job.next > now) continue;
      const r = job.type === 'tag'
        ? await kit('POST', `/tags/${TAGS[job.interest]}/subscribers`, { email_address: job.email }, { retries: 0 })
        : await kit('PUT', `/subscribers/${job.id}`, { fields: { [KIT_INTERESTS_FIELD]: job.merged } }, { retries: 0 });
      if (r.ok) { jobs.delete(key); log('kit_write_recovered', { write: job.type, attempts: job.attempts + 1 }); }
      else if (++job.attempts >= 7) {
        jobs.delete(key); log('kit_write_failed', { write: job.type, status: r.status });
        if (resendReady) sendMail({ subject: '[Website] Kit update needs a manual fix', idem: sha('manual|' + key), text: `A Kit update kept failing after retries.\n\nSubscriber: ${job.email}\n${job.type === 'tag' ? `Missing tag: ${job.interest}` : `Interests field should be: ${job.merged}`}\n\nPlease add it in Kit by hand.` }).catch(() => {});
      } else job.next = now + 60e3 * 2 ** (job.attempts - 1);
    }
  } finally { jobsRunning = false; }
}
setInterval(runJobs, 30e3).unref();

// Durable reconciliation over the whole list (cursor pagination, tags included in the same request).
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
        if (SUPPRESSED.has(s.state) || s.state === 'cancelled') continue;
        const want = interestsOf(s); if (!want.length) continue;
        checked++;
        const have = new Set((s.tags || []).map(t => Number(t.id)));
        for (const k of want) if (!have.has(Number(TAGS[k]))) {
          const w = await kit('POST', `/tags/${TAGS[k]}/subscribers`, { email_address: s.email_address });
          w.ok ? fixed++ : failedCount++;
        }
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
  if (out.status === 200) recent.set(key, { t: Date.now(), body: out.body });
  return json(res, out.status, out.body);
}

async function doSubscribe({ email, firstName, interests, referrer, form }) {
  const unavailable = { status: 502, body: { error: 'We could not complete your sign-up just now. Please try again in a moment.', code: 'kit_error' } };
  const found = await kit('GET', `/subscribers?email_address=${encodeURIComponent(email)}&status=all`);
  if (!found.ok) { log('signup_error', { step: 'lookup', status: found.status, err: found.error || null }); return found.status === 401 || found.status === 403 ? { status: 503, body: { error: 'Sign-ups are temporarily unavailable. Please try again later.', code: 'kit_auth' } } : unavailable; }
  const existing = (found.data?.subscribers || [])[0] || null;
  const prior = existing?.state || 'new';
  if (SUPPRESSED.has(prior)) {
    log('signup_suppressed', { form, prior });
    return { status: 409, body: { error: `This address can't be added automatically. If you'd like to subscribe, please email ${MAIL_TO[0]}.`, code: 'suppressed' } };
  }
  const ok = (extra = {}) => ({ status: 200, body: { ok: true, state: 'pending', partial: false, message: PENDING_MSG, ...extra } });

  if (prior === 'active' || prior === 'inactive') {
    // Existing address: prove ownership before changing anything.
    const have = new Set(interestsOf(existing));
    const added = interests.filter(k => !have.has(k));
    if (prior === 'inactive') {
      // Still unconfirmed: re-send Kit's own confirmation email (no other changes).
      const again = await kit('POST', `/forms/${KIT_FORM}/subscribers`, { email_address: email, referrer });
      if (!again.ok) { log('signup_error', { step: 'form', status: again.status, err: again.error || null }); return unavailable; }
    }
    if (added.length) {
      if (!resendReady) { log('prefs_unavailable', { prior }); }
      else {
        const link = `${CANONICAL.origin}/api/preferences?t=${encodeURIComponent(signPrefs(email, [...have, ...added].sort()))}`;
        const names = { book_launch: 'Book launches', author_updates: 'Author updates', signed_copies: 'Signed copies', events: 'Events', technical_articles: 'Technical articles' };
        const r = await sendMail({ to: [email], subject: 'Confirm your email preferences', idem: sha('prefs|' + email + '|' + added.join(',') + '|' + new Date().toISOString().slice(0, 10)), noReplyTo: true,
          text: `Hello${firstName ? ' ' + firstName : ''},\n\nSomeone (hopefully you) asked to add these topics to your subscription on ${CANONICAL.host}:\n\n${added.map(k => '• ' + names[k]).join('\n')}\n\nTo confirm, open this link within 3 days:\n${link}\n\nIf this wasn't you, ignore this email and nothing will change.\n\n— Aakash Priyadarshi` });
        if (!r.ok) log('prefs_mail_failed', { status: r.status });
      }
    }
    log('signup_existing', { form, prior, newTopics: added.length });
    return ok();
  }

  // New address, or previously unsubscribed: double opt-in through Kit's form.
  const created = await kit('POST', '/subscribers', { email_address: email, ...(firstName ? { first_name: firstName } : {}), state: 'inactive' });
  if (!created.ok && created.status !== 422) { log('signup_error', { step: 'create', status: created.status, err: created.error || null }); return unavailable; }
  const sid = created.data?.subscriber?.id || existing?.id;
  const fieldOk = sid ? await writeField(email, sid, interests.join(',')) : false;
  const added = await kit('POST', `/forms/${KIT_FORM}/subscribers`, { email_address: email, referrer });
  if (!added.ok) { log('signup_error', { step: 'form', status: added.status, err: added.error || null }); return unavailable; }
  const failed = await applyTags(email, interests);
  log(failed.length ? 'signup_partial' : 'signup_ok', { form, interests, prior, tagsFailed: failed, fieldSaved: fieldOk });
  if (resendReady) {
    const alertFor = interests.filter(k => k === 'signed_copies' || k === 'events');
    if (alertFor.length) {
      const what = alertFor.map(k => ({ signed_copies: 'a signed copy', events: 'event announcements' }[k])).join(' and ');
      sendMail({ subject: `[Website] New request: ${what}`, idem: sha('alert|' + email + '|' + interests.join(',')), text: `${firstName || 'Someone'} <${email}> asked for ${what}.\n\nInterests: ${interests.join(', ')}\nKit status: awaiting email confirmation\nSigned up from: ${referrer}\n\nThey are tagged in Kit, so you can email them from there.` }).catch(() => {});
    }
  }
  return ok(failed.length ? { partial: true, message: 'Almost there. Please check your inbox and confirm your subscription. (Some of your topic choices will be saved shortly.)' } : {});
}

// GET /api/preferences?t=… : the owner clicked the link in their inbox, so apply the topics they confirmed.
async function preferences(req, res, url) {
  const ip = clientIp(req);
  const go = to => { res.writeHead(303, { Location: to, ...SECURITY, 'Cache-Control': 'no-store' }); res.end(); };
  if (limited('prefs:' + ip, 20, 10 * 60e3)) return go('/subscribed?prefs=error');
  const d = verifyPrefs(url.searchParams.get('t'));
  if (!d) { log('prefs_invalid', {}); return go('/subscribed?prefs=expired'); }
  const out = await serial(sha(d.e), async () => {
    const found = await kit('GET', `/subscribers?email_address=${encodeURIComponent(d.e)}&status=all`);
    const sub = found.ok ? (found.data?.subscribers || [])[0] : null;
    if (!sub || SUPPRESSED.has(sub.state) || sub.state === 'cancelled') return 'gone';
    const merged = [...new Set([...interestsOf(sub), ...d.i])].sort();
    await writeField(d.e, sub.id, merged.join(','));
    const failed = await applyTags(d.e, d.i);
    log('prefs_confirmed', { topics: d.i, tagsFailed: failed });
    return 'ok';
  });
  return go(out === 'ok' ? '/subscribed?prefs=updated' : '/subscribed?prefs=error');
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
const escHtml = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
async function sendMail({ subject, text, replyTo, idem, to }) {
  if (!RESEND_KEY) return { ok: false, status: 0 };
  const html = `<div style="font-family:system-ui,sans-serif;font-size:15px;line-height:1.6;color:#1a1c24">${escHtml(text).replace(/\n/g, '<br>')}</div>`;
  // The idempotency key makes retries safe: Resend sends at most one email per key.
  const r = await resendApi('POST', '/emails', { from: MAIL_FROM, to: to || MAIL_TO, subject, text, html, ...(replyTo ? { reply_to: replyTo } : {}) }, idem ? { 'Idempotency-Key': idem.slice(0, 64) } : {});
  if (!r.ok) log('mail_error', { status: r.status, err: r.error || null });
  return { ok: r.ok, status: r.status };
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
      if (p === '/api/preferences' && (req.method === 'GET' || req.method === 'HEAD')) return await preferences(req, res, url);
      if (req.method !== 'POST') { res.writeHead(405, { Allow: 'POST', ...SECURITY }); return res.end(); }
      if (p === '/api/subscribe') return await subscribe(req, res);
      if (p === '/api/event') return await event(req, res);
      if (p === '/api/contact') return await contact(req, res);
      return json(res, 404, { error: 'Not found' });
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405, { Allow: 'GET, HEAD', ...SECURITY }); return res.end(); }
    if (host.startsWith('www.')) { res.writeHead(301, { Location: 'https://' + host.slice(4) + req.url, ...SECURITY }); return res.end(); }
    if (Object.hasOwn(REDIRECTS, p)) { res.writeHead(301, { Location: REDIRECTS[p] + url.search, ...SECURITY }); return res.end(); }
    if (p.length > 1 && p.endsWith('/')) { res.writeHead(301, { Location: p.replace(/\/+$/, '') + url.search, ...SECURITY }); return res.end(); }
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
server.requestTimeout = 20000; server.headersTimeout = 15000;
server.listen(PORT, '0.0.0.0', () => {
  log('start', { port: PORT, prod: IS_PROD, kit: KIT_KEY ? 'configured' : 'missing_key', form: KIT_FORM, resend: RESEND_KEY ? 'configured' : 'missing_key', turnstile: TS_SECRET ? 'configured' : 'missing_secret' });
  ensureResendDomain(); turnstileSelfCheck();
  if (KIT_KEY && env('KIT_RECONCILE', 'on') !== 'off') { setTimeout(reconcileTags, Number(env('KIT_RECONCILE_DELAY_MS', 120000))).unref(); setInterval(reconcileTags, Number(env('KIT_RECONCILE_INTERVAL_MS', 6 * 3600e3))).unref(); }
});
/* ---------- scheduled journal publication: rebuild the site on the day a scheduled essay is due ---------- */
let rebuilding = false;
function checkSchedule() {
  let sch; try { sch = JSON.parse(fs.readFileSync(path.join(DIST, '.schedule.json'), 'utf8')); } catch { return; }
  const today = new Date().toISOString().slice(0, 10);
  if (!sch.next || today < sch.next || rebuilding) return;
  rebuilding = true;
  const next = DIST + '-next', old = DIST + '-old';
  fs.rmSync(next, { recursive: true, force: true });
  const child = spawn(process.execPath, [path.join(ROOT, 'src/build.mjs')], { cwd: ROOT, env: { ...process.env, DIST_DIR: next }, stdio: 'ignore' });
  child.on('exit', code => {
    try {
      if (code !== 0) throw new Error('build exit ' + code);
      fs.rmSync(old, { recursive: true, force: true });
      fs.renameSync(DIST, old); fs.renameSync(next, DIST); fs.rmSync(old, { recursive: true, force: true });
      cache.clear(); log('scheduled_publish', { date: sch.next });
    } catch (e) { log('scheduled_publish_failed', { msg: String(e.message).slice(0, 80) }); }
    finally { rebuilding = false; }
  });
}
setInterval(checkSchedule, 15 * 60e3).unref(); setTimeout(checkSchedule, 5000).unref();

for (const s of ['SIGTERM', 'SIGINT']) process.on(s, () => server.close(() => process.exit(0)));
