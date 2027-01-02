// Shop, collector's letters and the partner (influencer) programme. Mounted by server.mjs, which passes its helpers in.
// Rules:
// - Prices, discounts, shipping and commission are computed on the server only; the browser never sends an amount.
// - Payment is Stripe (hosted Checkout) or Razorpay, whichever has keys in Railway (PAYMENT_PROVIDER picks one when both do).
//   An order is paid only after the provider confirms it (signed return or webhook, then a lookup), exactly once.
// - Limited editions count paid orders plus checkouts inside their hold window, so the last boxes cannot be oversold
//   by people sitting on the payment screen. A late payment is still honoured and flagged for the author.
// - Customers' details are visible to admins only. Partners see their own numbers, never customer details.
// - Letters are optional, editable until the box is packed, and deleted a set number of days after it ships.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { mailButton } from './mail.mjs';
import { catalogFor, indiaKindleCutover, listingKey, mergedListingRows, todayInIndia, validateListing } from './marketplaces.mjs';

function elapsedListingDates(row, today) {
  if (!row) return [];
  const dates = [row.publicModifiedOn];
  if (row.published) {
    dates.push(row.starts, row.ends);
    if (row.market === 'IN' && row.format === 'kindle') dates.push(indiaKindleCutover);
  }
  return dates.filter(day => typeof day === 'string' && /^20\d{2}-\d{2}-\d{2}$/.test(day) && day <= today);
}

export function loadShopConfig(root, file = process.env.SHOP_CONFIG) { // SHOP_CONFIG: an alternative file, for tests only
  const cfg = JSON.parse(fs.readFileSync(file ? path.resolve(file) : path.join(root, 'content/shop.json'), 'utf8'));
  if (!Number.isSafeInteger(cfg.partners.maxActive) || cfg.partners.maxActive < 1) cfg.partners.maxActive = 10;
  cfg.byId = Object.fromEntries(cfg.products.map(p => [p.id, p]));
  return cfg;
}

const CODE_SHAPE = /^[A-Z0-9]{4,16}$/;
const PIN = /^[1-9]\d{5}$/;
const STATUSES = ['pending', 'paid', 'packed', 'shipped', 'delivered', 'cancelled'];
const NEXT = { pending: ['cancelled'], paid: ['packed', 'cancelled'], packed: ['shipped', 'paid', 'cancelled'], shipped: ['delivered'], delivered: [], cancelled: [] };
const paise = rupees => Math.round(Number(rupees) * 100);
const rupees = p => (p / 100).toLocaleString('en-IN', { minimumFractionDigits: p % 100 ? 2 : 0, maximumFractionDigits: 2 });
const randomId = () => 'AP-' + Array.from(crypto.randomBytes(6), b => 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'[b % 31]).join('');
const safeEq = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y); };
const phoneNorm = v => { const d = String(v).replace(/[\s\-()]/g, '').replace(/^(\+91|0091|91(?=\d{10}$)|0(?=\d{10}$))/, ''); return /^[6-9]\d{9}$/.test(d) ? '+91' + d : ''; };
const csvCell = v => { let s = v === null || v === undefined ? '' : String(v); if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
const idOf = v => { const n = Number(v); return Number.isSafeInteger(n) && n > 0 ? n : 0; }; // 0 matches nothing
const payoutAad = id => Buffer.from(`partner-payout-v1:${id}`);
const payoutLabel = d => d.method === 'bank' ? `Bank account ending in ${d.account.slice(-4)}`
  : d.method === 'upi_number' ? `UPI Number ending in ${d.upi.slice(-4)}` : `UPI ID ••••@${d.upi.split('@')[1]}`;

// Two addresses that reach the same mailbox: case, +tags, and the dots Gmail ignores.
export function sameMailbox(a, b) {
  const norm = e => { let [l, d] = String(e || '').trim().toLowerCase().split('@'); if (!l || !d) return ''; l = l.split('+')[0]; if (d === 'googlemail.com') d = 'gmail.com'; if (d === 'gmail.com') l = l.replace(/\./g, ''); return l + '@' + d; };
  const x = norm(a); return !!x && x === norm(b);
}
export async function createShop(ctx) {
  const { cfg, site, IS_PROD, CANONICAL, SECURITY, log, json, readJson, str, bool, num, fail, originOk, limited, clientIp, sendMail, turnstileOk, BOT_MSG, escHtml, sha, call, sendPrivate, sendNotFound, MAIL_TO } = ctx;
  let { store } = ctx;
  const payoutKeyHex = ctx.env('PARTNER_PAYOUT_KEY');
  const payoutKey = /^[a-f0-9]{64}$/i.test(payoutKeyHex) ? Buffer.from(payoutKeyHex, 'hex') : null;
  // The first read of the saved settings is part of start-up, not of the first request: if the database has gone away since it was
  // opened, the shop starts off (and says so) instead of the whole site failing to start.
  let boot = {};
  if (store) { try { boot = await store.settings(); } catch (e) { log('store_unavailable', { reason: 'settings_read_failed', code: e.code || null }); await store.close().catch(() => {}); store = null; } }
  const RZP_ID = ctx.env('RAZORPAY_KEY_ID'), RZP_SECRET = ctx.env('RAZORPAY_KEY_SECRET'), RZP_HOOK = ctx.env('RAZORPAY_WEBHOOK_SECRET');
  const RZP_API = ctx.env('RAZORPAY_API_BASE', 'https://api.razorpay.com');
  // Stripe keeps two sets of credentials side by side: live (STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET) and sandbox
  // (STRIPE_TEST_SECRET_KEY, STRIPE_TEST_WEBHOOK_SECRET). STRIPE_MODE (test or live) picks the set that takes new payments; unset,
  // the sandbox is used whenever its key is present, so going live is always an explicit STRIPE_MODE = live.
  // The sandbox slot never takes a live key. Each order keeps working with the set it was made with (by its session id).
  const isLiveKey = k => /^(sk|rk)_live_/.test(k || '');
  const STRIPE_LIVE_KEY = ctx.env('STRIPE_SECRET_KEY'), STRIPE_LIVE_HOOK = ctx.env('STRIPE_WEBHOOK_SECRET');
  const STRIPE_TEST_RAW = ctx.env('STRIPE_TEST_SECRET_KEY'), STRIPE_TEST_HOOK = ctx.env('STRIPE_TEST_WEBHOOK_SECRET');
  const testSlotLive = isLiveKey(STRIPE_TEST_RAW), STRIPE_TEST_KEY = testSlotLive ? '' : STRIPE_TEST_RAW;
  if (testSlotLive) log('payments_refused', { provider: 'stripe', reason: 'live_key_in_test_slot' });
  const STRIPE_MODE_SET = String(ctx.env('STRIPE_MODE', '') || '').trim().toLowerCase();
  const STRIPE_USE = STRIPE_MODE_SET === 'live' || STRIPE_MODE_SET === 'test' ? STRIPE_MODE_SET : STRIPE_TEST_RAW ? 'test' : 'live';
  const STRIPE_KEY = STRIPE_USE === 'test' ? STRIPE_TEST_KEY : STRIPE_LIVE_KEY, STRIPE_HOOK = STRIPE_USE === 'test' ? STRIPE_TEST_HOOK : STRIPE_LIVE_HOOK;
  const STRIPE_KEY_VAR = STRIPE_USE === 'test' ? 'STRIPE_TEST_SECRET_KEY' : 'STRIPE_SECRET_KEY', STRIPE_HOOK_VAR = STRIPE_USE === 'test' ? 'STRIPE_TEST_WEBHOOK_SECRET' : 'STRIPE_WEBHOOK_SECRET';
  // The key that can look up a given Checkout Session: a cs_live_ session needs a live key, a cs_test_ session a test key.
  const stripeKeyFor = sid => [STRIPE_TEST_KEY, STRIPE_LIVE_KEY].find(k => k && isLiveKey(k) === /^cs_live_/.test(sid)) || '';
  const STRIPE_API = ctx.env('STRIPE_API_BASE', 'https://api.stripe.com');
  // A secret key is only ever sent over HTTPS. Plain HTTP is accepted for a local test endpoint (loopback) and nothing else;
  // any other address switches that provider off and says so.
  const safeBase = u => /^https:\/\/[^/]/i.test(u) || /^http:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?(\/|$)/i.test(u);
  const rzpBaseOk = safeBase(RZP_API), stripeBaseOk = safeBase(STRIPE_API);
  if (RZP_ID && !rzpBaseOk) log('payments_refused', { provider: 'razorpay', reason: 'api_base_not_https' });
  if ((STRIPE_LIVE_KEY || STRIPE_TEST_KEY) && !stripeBaseOk) log('payments_refused', { provider: 'stripe', reason: 'api_base_not_https' });
  const rzpKeys = !!(RZP_ID && RZP_SECRET && rzpBaseOk), stripeKeys = !!(STRIPE_KEY && stripeBaseOk);
  // Which provider takes new payments: PAYMENT_PROVIDER when set (stripe or razorpay), otherwise Stripe if its key is set, then Razorpay.
  // Nothing is taken until the chosen provider's keys are in Railway. Orders keep the provider they were made with.
  const WANT = String(ctx.env('PAYMENT_PROVIDER', '') || '').trim().toLowerCase();
  const PROVIDER = WANT === 'stripe' || WANT === 'razorpay' ? WANT : stripeKeys ? 'stripe' : rzpKeys ? 'razorpay' : null;
  const PROVIDER_NAME = PROVIDER === 'stripe' ? 'Stripe' : PROVIDER === 'razorpay' ? 'Razorpay' : null;
  const payKeys = PROVIDER === 'stripe' ? stripeKeys : PROVIDER === 'razorpay' ? rzpKeys : false;
  const HOOK = PROVIDER === 'stripe' ? STRIPE_HOOK : PROVIDER === 'razorpay' ? RZP_HOOK : '';
  const payReady = !!(store && payKeys);
  const MODE = PROVIDER === 'stripe' ? (/^(sk|rk)_live_/.test(STRIPE_KEY) ? 'live' : 'test') : /^rzp_live_/.test(RZP_ID) ? 'live' : 'test';
  if (store) store.setMode(MODE);
  const L = cfg.letters, P = cfg.partners;
  // Existing 'personal' records were written to be printed as-is. 'reply' records are addressed to Aakash.
  const replyVersion = letter => letter?.mode === 'reply' ? sha(JSON.stringify([letter.updated_at, letter.body])) : null;
  // Let the author rehearse Stripe checkout and its signed webhook before launch.
  const previewPay = payReady && MODE === 'test' && (PROVIDER !== 'stripe' || !!STRIPE_HOOK);
  /* Switches and prices. content/shop.json holds the defaults; what the author sets in /admin/settings is stored in the
     database and laid over them here, at start-up and after every change. */
  const DIRECT = cfg.products.filter(p => p.kind === 'direct');
  const DEFAULTS = JSON.parse(JSON.stringify({ visible: !!cfg.visible, checkout: !!cfg.enabled, join: !!P.open, applications: !!P.applicationsOpen, shipDays: cfg.shipDays ?? null, returnDays: cfg.returnDays ?? null,
    products: Object.fromEntries(DIRECT.map(p => [p.id, { price: p.price ?? null, shipping: p.shipping ?? null, contentsConfirmed: p.contents ? p.contentsConfirmed === true : null }])) }));
  // One refresh at a time: each read starts only after the previous one has been applied, so an older snapshot can never land after a
  // newer one and put a switch back. `snapshot` is a read that has already been made (start-up).
  let applying = Promise.resolve();
  let listings = [], catalogueDate, catalogue;
  const getCatalogue = () => {
    const today = todayInIndia();
    if (!catalogue || catalogueDate !== today) {
      catalogue = catalogFor(site.book, listings);
      catalogueDate = today;
    }
    return catalogue;
  };
  const applySettings = snapshot => (applying = applying.catch(() => {}).then(() => applyOnce(snapshot)));
  async function applyOnce(snapshot) {
    const o = snapshot || (store ? await store.settings() : {});
    const nextListings = Object.entries(o).filter(([key]) => key.startsWith('marketplace.')).map(([, row]) => row).filter(row => row && typeof row === 'object');
    if (JSON.stringify(nextListings) !== JSON.stringify(listings)) {
      listings = nextListings;
      catalogue = undefined;
    }
    const pick = (k, d) => o[k] === undefined || o[k] === null ? d : o[k];
    cfg.visible = !!pick('visible', DEFAULTS.visible); cfg.enabled = !!pick('checkout', DEFAULTS.checkout);
    // Ignore old self-registration overrides in approval-only deployments.
    P.open = DEFAULTS.join && !!pick('join', true);
    P.applicationsOpen = DEFAULTS.join ? DEFAULTS.applications : !!pick('applications', DEFAULTS.applications);
    cfg.shipDays = pick('shipDays', DEFAULTS.shipDays); cfg.returnDays = pick('returnDays', DEFAULTS.returnDays);
    for (const p of DIRECT) { const d = DEFAULTS.products[p.id];
      p.price = pick(p.id + '.price', d.price); p.shipping = pick(p.id + '.shipping', d.shipping);
      if (p.contents) p.contentsConfirmed = !!pick(p.id + '.contentsConfirmed', d.contentsConfirmed); }
  }
  await applySettings(boot);
  // Everything that must be true before real orders can be taken. Checkout stays off, whatever the switch says, until this is empty.
  const blockers = () => [
    ...(cfg.visible ? [] : ['Shop pages are switched off, so nobody can reach the checkout.']),
    ...(store ? [] : ['Storage for orders is not connected (DATABASE_URL, the Railway Postgres database).']),
    // A refused address matters only for the provider that would take payments; the other one is not used.
    ...(testSlotLive ? ['STRIPE_TEST_SECRET_KEY holds a live key (sk_live_/rk_live_). It is not used: put a sandbox key (sk_test_/rk_test_) there, and live keys only in STRIPE_SECRET_KEY.'] : []),
    ...((STRIPE_LIVE_KEY || STRIPE_TEST_KEY) && !stripeBaseOk && (PROVIDER === 'stripe' || !PROVIDER) ? ['STRIPE_API_BASE is not an https:// address, so the Stripe key is not used. Remove it from Railway.'] : []),
    ...(RZP_ID && !rzpBaseOk && (PROVIDER === 'razorpay' || !PROVIDER) ? ['RAZORPAY_API_BASE is not an https:// address, so the Razorpay keys are not used. Remove it from Railway.'] : []),
    ...(PROVIDER ? [] : ['No payment provider is connected: add the Stripe keys (or, once approved, the Razorpay keys) in Railway. See the setup checklist.']),
    ...(PROVIDER === 'stripe' && !stripeKeys ? [`Stripe is in ${STRIPE_USE} mode, but its secret key is not set in Railway (${STRIPE_KEY_VAR}).`] : []),
    ...(PROVIDER === 'stripe' && stripeKeys && MODE === 'test' ? ['Stripe sandbox checkout is available only in the signed-in shop preview. Live Stripe credentials are required for public checkout.'] : []),
    ...(PROVIDER === 'razorpay' && !rzpKeys ? ['PAYMENT_PROVIDER is razorpay, but the Razorpay keys are not set in Railway (RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET).'] : []),
    ...(PROVIDER && !HOOK ? [`The ${PROVIDER_NAME} webhook secret is not set in Railway (${PROVIDER === 'stripe' ? STRIPE_HOOK_VAR : 'RAZORPAY_WEBHOOK_SECRET'}).`] : []),
    ...DIRECT.flatMap(p => [
      ...(PROVIDER === 'stripe' && !p.stripeProduct ? [`${p.name} has no Stripe catalog product.`] : []),
      ...(typeof p.price === 'number' && p.price >= 1 ? [] : [`${p.name} has no price.`]),
      ...(typeof p.shipping === 'number' && p.shipping >= 0 ? [] : [`${p.name} has no shipping charge (0 for free).`]),
      ...(p.contents && !p.contentsConfirmed ? [`The ${p.name} contents are not confirmed.`] : [])]),
    ...(cfg.shipDays > 0 ? [] : ['Shop terms: days to dispatch is not set.']),
    ...(cfg.returnDays > 0 ? [] : ['Shop terms: days to report damage is not set.'])
  ];
  const shopOn = () => !!cfg.enabled && blockers().length === 0;
  // "visible" shows the editions and the Collector's Edition page to everyone as a showcase; buying needs shopOn().
  const showcase = () => !!cfg.visible;
  const publicOn = () => showcase(); // with Shop pages off, only the author can open them; checkout cannot sell without them (see blockers)
  const joinOpen = () => !!(store && showcase() && P.open);
  const applyOpen = () => !!store && publicOn() && P.applicationsOpen && !P.open;
  const termsReady = () => cfg.shipDays > 0 && cfg.returnDays > 0;
  // How long an unpaid checkout keeps its units (and one-use codes). A Stripe payment page can't close sooner than 30 minutes,
  // so with Stripe connected the hold always outlasts the page (plus two minutes): a unit stays reserved for as long as it can be paid for.
  const BASE_HOLD = (cfg.holdMinutes || 30) * 60e3;
  const STRIPE_TTL = Math.min(86000, Math.max(31 * 60, Math.ceil(BASE_HOLD / 1000))); // seconds; Stripe allows 30 minutes to 24 hours
  const SMOKE_WAIT_MS = Math.max(1000, Number(ctx.env('SMOKE_WEBHOOK_WAIT_MS', '') || 20000));
  const HOLD = stripeKeys ? Math.max(BASE_HOLD, (STRIPE_TTL + 120) * 1000) : BASE_HOLD;
  const RETRY_MS = Number(ctx.env('OUTBOX_RETRY_MS', '60000')) || 60000, FLUSH_MS = Number(ctx.env('OUTBOX_INTERVAL_MS', '120000')) || 120000, SETTINGS_MS = Number(ctx.env('SETTINGS_REFRESH_MS', '60000')) || 60000; // shorter only in tests
  const CLAIM_MS = 15 * 60e3, HOLD_AFTER_MS = 20 * 3600e3; // an email is not sent again by itself after 20 hours: Resend remembers a key for 24
  const retailerUrl = name => ((site.book.retailers || []).find(r => r.name === name) || {}).url || '';

  const isPartner = async email => !!(store && (await store.partnerByEmail(email) || {}).active);
  const roleOf = async email => ctx.ADMIN_EMAILS.has(email) ? 'admin' : await isPartner(email) ? 'partner' : null;
  const whoOf = async req => { const e = ctx.sessionEmail(req); const role = e && await roleOf(e); return role ? { email: e, role } : null; };
  // Admins come from ADMIN_EMAILS, so this needs no database.
  const isAdmin = req => { const e = ctx.sessionEmail(req); return !!e && ctx.ADMIN_EMAILS.has(e); };
  // Who may buy right now: everyone when the shop is on; a signed-in admin can also preview with test keys.
  const canSell = (req, p) => !!(p && p.kind === 'direct' && p.price > 0 && (PROVIDER !== 'stripe' || p.stripeProduct) && (shopOn() || (previewPay && isAdmin(req))));
  const remaining = async p => p.limit ? Math.max(0, p.limit - await store.unitsTaken(p.id, Date.now() - HOLD)) : null;

  async function priceFor(p, qty, couponCode, refCode) {
    const unit = paise(p.price), subtotal = unit * qty, shipping = p.shipping ? paise(p.shipping) : 0;
    let coupon = null, couponError = '';
    const tryCode = async c => {
      if (!c) return null;
      const row = await store.coupon(c);
      const partner = row && row.partner_id ? await store.partner(row.partner_id) : null;
      if (!row || !row.active || (row.partner_id && !(partner && partner.active))) return { error: 'That code isn’t valid.' };
      if (row.expires_at && row.expires_at < Date.now()) return { error: 'That code has expired.' };
      if (row.max_uses && await store.couponUses(row.code, Date.now() - HOLD) >= row.max_uses) return { error: 'That code has been fully used.' };
      return { row, partner };
    };
    const typed = await tryCode(couponCode);
    if (typed && typed.error) couponError = typed.error; else if (typed) coupon = typed;
    // A referral link counts even without a typed code: the partner is credited, the buyer gets the partner's discount.
    if (!coupon && !couponCode) { const r = await tryCode(refCode); if (r && !r.error) coupon = r; }
    const discount = coupon ? Math.floor(subtotal * coupon.row.pct / 100) : 0;
    const commission = coupon && coupon.partner ? Math.floor((subtotal - discount) * coupon.partner.commission_pct / 100) : 0;
    const total = subtotal - discount + shipping;
    // Payment providers won't charge less than ₹1: a code that would make the order (nearly) free is refused, not half-applied.
    if (coupon && total < 100) return { ...await priceFor(p, qty, '', ''), couponError: 'That code can’t be used on this order.' };
    return { unit, qty, subtotal, discount, shipping, total, coupon: coupon ? coupon.row.code : null, pct: coupon ? coupon.row.pct : 0,
      partner_id: coupon && coupon.partner ? coupon.partner.id : null, max_uses: coupon ? coupon.row.max_uses : null, commission, couponError };
  }
  const refOf = req => { const m = /(?:^|;\s*)ap_ref=([A-Z0-9]{4,16})/.exec(String(req.headers.cookie || '')); return m ? m[1] : ''; };
  const pubPrice = q => ({ unit: q.unit, qty: q.qty, subtotal: q.subtotal, discount: q.discount, shipping: q.shipping, total: q.total, coupon: q.coupon, pct: q.pct, couponError: q.couponError || undefined });

  /* ---------- public API ---------- */
  async function config(req, res) {
    const admin = isAdmin(req);
    if (!publicOn() && !admin) return json(res, 200, { on: false, preview: false, products: [] });
    const products = await Promise.all(cfg.products.map(async p => p.kind === 'retail'
      ? { id: p.id, name: p.name, kind: p.kind, blurb: p.blurb, retailers: p.retailers.map(n => ({ name: n, url: retailerUrl(n) })) }
      : { id: p.id, name: p.name, kind: p.kind, blurb: p.blurb, price: p.price ? paise(p.price) : null, shipping: p.shipping ? paise(p.shipping) : 0,
        maxPerOrder: p.maxPerOrder || 1, limit: p.limit || null, letter: !!p.letter, numbered: !!p.numbered, signed: !!p.signed,
        contents: p.contentsConfirmed || showcase() || admin ? p.contents || [] : [], buyable: canSell(req, p), left: store && p.limit && (shopOn() || admin) ? await remaining(p) : null }));
    return json(res, 200, { on: shopOn(), showcase: showcase(), join: joinOpen(), apply: !!applyOpen(), preview: !shopOn() && admin, payReady: admin ? previewPay || shopOn() : undefined, mode: admin ? MODE : undefined, currency: cfg.currency, shipsTo: cfg.shipsTo, provider: admin || shopOn() ? PROVIDER : undefined, key: PROVIDER === 'razorpay' && products.some(p => p.buyable) ? RZP_ID : null, products, letters: { maxChars: L.maxChars } });
  }

  async function quote(req, res) {
    if (!originOk(req)) return json(res, 403, { error: 'Forbidden' });
    if (limited('quote:' + clientIp(req), 40, 10 * 60e3)) return json(res, 429, { error: 'Too many requests. Please wait a moment.' });
    let b; try { b = await readJson(req, 2048); } catch (e) { return json(res, e.status || 400, { error: 'Invalid request.' }); }
    const p = cfg.byId[typeof b.product === 'string' ? b.product : ''];
    if (!canSell(req, p)) return json(res, 404, { error: 'This edition isn’t available yet.' });
    const qty = Math.trunc(Number(b.qty) || 1);
    if (qty < 1 || qty > (p.maxPerOrder || 1)) return json(res, 400, { error: `You can order up to ${p.maxPerOrder || 1} at a time.` });
    const code = typeof b.coupon === 'string' ? b.coupon.trim().toUpperCase().slice(0, 16) : '';
    return json(res, 200, pubPrice(await priceFor(p, qty, code, refOf(req))));
  }

  async function checkout(req, res) {
    if (!originOk(req)) return json(res, 403, { error: 'Forbidden' });
    const ip = clientIp(req);
    if (limited('checkout:' + ip, 10, 15 * 60e3)) return json(res, 429, { error: 'Too many attempts. Please wait a few minutes and try again.' });
    let b, f;
    try {
      b = await readJson(req, 8192);
      f = { product: str(b, 'product', 20), qty: Math.trunc(num(b, 'qty') || 1), coupon: str(b, 'coupon', 16).trim().toUpperCase(), name: str(b, 'name', 100).trim(), email: str(b, 'email', 254).trim().toLowerCase(),
        phone: phoneNorm(str(b, 'phone', 20)), addr1: str(b, 'addr1', 200).trim(), addr2: str(b, 'addr2', 200).trim(), city: str(b, 'city', 80).trim(), state: str(b, 'state', 60).trim(),
        pincode: str(b, 'pincode', 6).trim(), country: str(b, 'country', 40, 'India').trim(), token: str(b, 'turnstile', 4096), consent: bool(b, 'consent') };
    } catch (e) { return json(res, e.status || 400, { error: 'Invalid request.' }); }
    const p = cfg.byId[f.product];
    if (!canSell(req, p)) return json(res, 404, { error: 'This edition isn’t available yet.' });
    const errors = {};
    if (f.qty < 1 || f.qty > (p.maxPerOrder || 1)) errors.qty = `You can order up to ${p.maxPerOrder || 1} at a time.`;
    if (f.name.length < 2) errors.name = 'Please enter your name.';
    if (!ctx.EMAIL.test(f.email)) errors.email = 'Please enter a valid email address.';
    if (!f.phone) errors.phone = 'Please enter a 10-digit Indian mobile number.';
    if (f.addr1.length < 4) errors.addr1 = 'Please enter your address.';
    if (f.city.length < 2) errors.city = 'Please enter your city.';
    if (f.state.length < 2) errors.state = 'Please enter your state.';
    if (!PIN.test(f.pincode)) errors.pincode = 'Please enter a 6-digit PIN code.';
    if (!cfg.shipsTo.includes(f.country)) errors.country = `For now we ship only to ${cfg.shipsTo.join(', ')}.`;
    if (!f.consent) errors.consent = 'Please agree to the terms to continue.';
    if (Object.keys(errors).length) return json(res, 400, { error: Object.values(errors)[0], fields: errors });
    const ts = await turnstileOk(f.token, 'checkout', ip);
    if (!ts.ok) { log('checkout_blocked', { reason: ts.reason }); return json(res, 403, { error: BOT_MSG, code: 'turnstile' }); }
    // Settings can change while Turnstile is being checked: make sure this edition can still be sold, at a real price.
    if (!canSell(req, p)) return json(res, 404, { error: 'This edition isn’t available yet.' });
    const q = await priceFor(p, f.qty, f.coupon, refOf(req));
    if (q.couponError) return json(res, 400, { error: q.couponError, fields: { coupon: q.couponError } });
    if (!(q.unit >= 100 && q.total >= 100)) return json(res, 404, { error: 'This edition isn’t available yet.' });
    // The discount applies to everyone, but nobody earns commission on their own order.
    // No commission on a partner's own order: by the buyer's address (ignoring +tags and Gmail dots) or by being signed in as that partner.
    // This cannot prove two addresses are two people; commission is only owed after delivery and every payout is made by hand, by the author.
    if (q.partner_id) { const pe = (await store.partner(q.partner_id) || {}).email; if (pe && (sameMailbox(pe, f.email) || sameMailbox(pe, ctx.sessionEmail(req) || ""))) q.commission = 0; }
    const id = randomId(), access = crypto.randomBytes(18).toString('base64url');
    // Reserve the units and record the order in one transaction, so two buyers can't take the last box.
    const reserved = await store.tx(async t => {
      // One buyer at a time per edition and per code: the count and the insert below must not interleave with another checkout.
      if (p.limit) { await t.lock('stock|' + p.id); if (await t.unitsTaken(p.id, Date.now() - HOLD) + f.qty > p.limit) return false; }
      if (q.max_uses) { await t.lock('coupon|' + q.coupon); if (await t.couponUses(q.coupon, Date.now() - HOLD) >= q.max_uses) return 'coupon'; }
      await t.insertOrder({ id, access, now: Date.now(), product: p.id, qty: f.qty, unit: q.unit, subtotal: q.subtotal, discount: q.discount, shipping: q.shipping, total: q.total,
        coupon: q.coupon, partner_id: q.partner_id, commission: q.commission, name: f.name, email: f.email, phone: f.phone, addr1: f.addr1, addr2: f.addr2 || null,
        city: f.city, state: f.state, pincode: f.pincode, country: f.country, rzp_order: null, provider: PROVIDER });
      await t.logOrder(id, 'created', `${p.id} x${f.qty}`);
      return true;
    });
    if (reserved === 'coupon') return json(res, 409, { error: 'That code has just been fully used.', fields: { coupon: 'That code has just been fully used.' } });
    if (!reserved) return json(res, 409, { error: 'Sorry, the last ones are reserved or sold. Please check back: unpaid reservations are released after ' + Math.ceil(HOLD / 60e3) + ' minutes.', code: 'sold_out' });
    const unavailable = async (step, status) => {
      await store.setStatus(id, 'cancelled', { note: 'payment order could not be created' }); await store.logOrder(id, PROVIDER + '_error', String(status));
      log('checkout_error', { step, status });
      return json(res, 502, { error: 'Payments are unavailable for a moment. Nothing was charged. Please try again shortly.' });
    };
    if (PROVIDER === 'stripe') {
      // Stripe's hosted payment page. The buyer comes back to the order page; the access key stays in their browser (never sent to Stripe),
      // and the confirmation email carries the full link. Keep the stock reserved until the payment page expires.
      const origin = CANONICAL.origin, ttl = STRIPE_TTL;
      const s = await stripe('POST', '/v1/checkout/sessions', {
        mode: 'payment', client_reference_id: id, customer_email: f.email,
        line_items: [{ quantity: 1, price_data: { currency: cfg.currency.toLowerCase(), unit_amount: q.total, product: p.stripeProduct } }],
        custom_text: { submit: { message: `Order ${id}. Includes ${q.shipping ? 'shipping ₹' + rupees(q.shipping) : 'free shipping'}${q.discount ? ' and a ₹' + rupees(q.discount) + ' discount' : ''}.` } },
        metadata: { order: id, product: p.id }, payment_intent_data: { metadata: { order: id } },
        success_url: `${origin}/book/order?o=${id}&session_id={CHECKOUT_SESSION_ID}`, cancel_url: `${origin}/book/buy?payment=cancelled`,
        expires_at: Math.floor(Date.now() / 1000) + ttl }, 'checkout-' + id);
      if (!s.ok || !s.data || typeof s.data.id !== 'string' || typeof s.data.url !== 'string') return unavailable('stripe_session', s.status);
      await store.setRzpOrder(id, s.data.id);
      log('checkout', { order: id, product: p.id, qty: f.qty, coupon: !!q.coupon, partner: !!q.partner_id, provider: 'stripe' });
      return json(res, 200, { order: id, access, price: pubPrice(q), provider: 'stripe', stripe: { url: s.data.url } });
    }
    const r = await call(RZP_API, 'POST', '/v1/orders', { amount: q.total, currency: cfg.currency, receipt: id, notes: { order: id, product: p.id } },
      rzpAuth(), { label: 'razorpay', retries: 1 });
    if (!r.ok || !r.data || typeof r.data.id !== 'string') return unavailable('razorpay_order', r.status);
    await store.setRzpOrder(id, r.data.id);
    log('checkout', { order: id, product: p.id, qty: f.qty, coupon: !!q.coupon, partner: !!q.partner_id, provider: 'razorpay' });
    return json(res, 200, { order: id, access, price: pubPrice(q), provider: 'razorpay', rzp: { key: RZP_ID, order_id: r.data.id, amount: q.total, currency: cfg.currency, name: site.person.name, description: `${site.book.title}: ${p.name}`,
      prefill: { name: f.name, email: f.email, contact: f.phone } } });
  }

  // Marks paid (once). The emails are queued in the same transaction and delivered by the outbox.
  async function settle(o, paymentId, via) {
    const p = cfg.byId[o.product];
    const { changed, over, order } = await store.markPaid(o.id, paymentId, p && p.numbered ? p.limit : 0);
    if (!changed) return order;
    log('order_paid', { order: o.id, via, product: o.product, total: o.total_paise, mode: o.mode });
    if (over) log('order_oversold_error', { order: o.id, product: o.product });
    await flush();
    return order;
  }
  // Builds each owed email from the order as it is now. The idempotency key is fixed per order and kind.
  function emailFor(kind, order) {
    const p = cfg.byId[order.product] || {};
    const link = `${CANONICAL.origin}/book/order?o=${order.id}&k=${order.access}`;
    const lines = [`${p.name || order.product} × ${order.qty}`, `Total paid: ₹${rupees(order.total_paise)}`, order.edition_no ? `Your box is number ${order.edition_no} of ${p.limit}.` : ''].filter(Boolean);
    const test = order.mode === 'test' ? '[TEST] ' : '';
    if (kind === 'paid_buyer') {
      const letterLine = p.letter ? 'If you’d like, tell Aakash what’s on your heart from your order page. He’ll write a personal reply and seal it in your box. If you skip this, your box will include his letter to readers.' : '';
      return { to: [order.email], subject: `${test}Order ${order.id} confirmed`,
        text: `Thank you, ${order.name}.\n\n${lines.join('\n')}\n\n${letterLine ? letterLine + '\n\n' : ''}Your order page (keep this link private):\n${link}\n\nWe'll email you again when it ships.`,
        html: `<p>Thank you, ${escHtml(order.name)}.</p><p>${lines.map(escHtml).join('<br>')}</p>${letterLine ? `<p>${escHtml(letterLine)}</p>` : ''}${mailButton(link, 'View your order')}<p>Keep this link private. It opens your order. We'll email you again when it ships.</p>` };
    }
    if (kind === 'paid_alert') {
      const over = p.numbered && !order.edition_no ? '\nPAID AFTER THE EDITION FILLED: refund or fulfil.' : '';
      return { to: MAIL_TO, subject: `${test}New order ${order.id}: ${p.name || order.product} × ${order.qty}`,
        text: `New order ${order.id}\n${lines.join('\n')}\nShip to: ${order.city}, ${order.state}\nCoupon: ${order.coupon || 'none'}${over}\n\n${CANONICAL.origin}/admin/orders`,
        html: `<p>${lines.map(escHtml).join('<br>')}<br>Ship to: ${escHtml(order.city)}, ${escHtml(order.state)}<br>Coupon: ${escHtml(order.coupon || 'none')}${over ? '<br><strong>' + escHtml(over.trim()) + '</strong>' : ''}</p>${mailButton(CANONICAL.origin + '/admin/orders', 'Open orders')}` };
    }
    if (kind === 'shipped') return { to: [order.email], subject: `${test}Your order ${order.id} is on its way`,
      text: `Good news, ${order.name}: your order has shipped.\n\n${order.courier ? 'Courier: ' + order.courier + '\n' : ''}Tracking: ${order.tracking}\n\n${link}`,
      html: `<p>Good news, ${escHtml(order.name)}: your order has shipped.</p><p>${order.courier ? 'Courier: ' + escHtml(order.courier) + '<br>' : ''}Tracking: <strong>${escHtml(order.tracking)}</strong></p>${mailButton(link, 'View your order')}` };
    return null;
  }
  let flushing = null;
  const held = new Set(); // emails already reported as waiting for review, so the log says it once
  // Accepted by the provider: write that down, trying again briefly if the database hiccups. If it still cannot be written, the row
  // stays marked "sending" and is not sent again by itself after the provider's key has expired (see HOLD_AFTER_MS).
  async function recordSent(id, status) {
    for (let i = 0; ; i++) { try { return await store.outboxSent(id, status); } catch (e) { if (i >= 2) throw e; await new Promise(r => setTimeout(r, 300 * (i + 1))); } }
  }
  // One pass at a time. A caller arriving mid-pass waits for it and then runs its own pass, so anything queued or
  // retried meanwhile (e.g. "Send now") is always attempted.
  function flush() {
    if (!store) return Promise.resolve();
    if (flushing) return flushing.catch(() => {}).then(() => flush());
    flushing = (async () => {
      for (const row of await store.due(Date.now())) {
        const order = await store.order(row.order_id), mail = order && emailFor(row.kind, order);
        if (!mail) { await store.outboxSent(row.id, 0); continue; }
        // "Sending" was written when this send began (next_at is then claim time + CLAIM_MS). Still unsent long after that means the
        // provider may have accepted it and the record failed: sending it again under a key the provider has forgotten would deliver
        // a second copy, so it waits for the author ("Send now" after checking the order) and is reported.
        if (row.last_status === -1 && Date.now() - (row.next_at - CLAIM_MS) > HOLD_AFTER_MS) { if (!held.has(row.id)) { held.add(row.id); log('outbox_needs_review', { order: row.order_id, kind: row.kind }); } continue; }
        await store.outboxClaim(row.id, CLAIM_MS);
        const r = await sendMail({ ...mail, idem: sha(row.kind + '|' + row.order_id) });
        if (r.ok) await recordSent(row.id, r.status); else { await store.outboxFailed(row.id, r.status || 0, row.attempts, RETRY_MS); log('outbox_retry', { order: row.order_id, kind: row.kind, attempts: row.attempts + 1 }); }
      }
    })().finally(() => { flushing = null; });
    return flushing;
  }
  async function confirm(req, res) {
    if (!originOk(req)) return json(res, 403, { error: 'Forbidden' });
    if (limited('confirm:' + clientIp(req), 30, 15 * 60e3)) return json(res, 429, { error: 'Too many requests.' });
    let b; try { b = await readJson(req, 4096); } catch (e) { return json(res, e.status || 400, { error: 'Invalid request.' }); }
    const o = await store.order(String(b.order || ''));
    if (!o || !safeEq(o.access, b.access)) return json(res, 404, { error: 'Order not found.' });
    if ((o.provider || 'razorpay') === 'stripe') return confirmStripe(o, b, res);
    if (!RZP_SECRET) return json(res, 400, { error: 'We couldn’t confirm this payment here. If you were charged, it will be confirmed automatically within a few minutes, or refunded.' });
    const sig = crypto.createHmac('sha256', RZP_SECRET).update(`${o.rzp_order}|${b.razorpay_payment_id}`).digest('hex');
    if (!o.rzp_order || b.razorpay_order_id !== o.rzp_order || typeof b.razorpay_payment_id !== 'string' || !safeEq(sig, b.razorpay_signature)) {
      log('confirm_rejected', { order: o.id }); await store.logOrder(o.id, 'bad_signature');
      return json(res, 400, { error: 'We couldn’t confirm this payment. If you were charged, it will be confirmed automatically within a few minutes, or refunded.' });
    }
    // The signature proves the payment belongs to this order; Razorpay itself must say the money was captured.
    const cap = await captured(b.razorpay_payment_id, o);
    if (!cap.ok) { log('confirm_pending', { order: o.id, reason: cap.reason }); await store.logOrder(o.id, 'awaiting_capture', cap.reason); return json(res, 202, await view(await store.order(o.id))); }
    const done = await settle(o, b.razorpay_payment_id, 'checkout');
    return json(res, 200, await view(done));
  }

  // Stripe: the return from the hosted page carries the Checkout Session id; Stripe itself is asked whether it is paid, and for how much.
  async function confirmStripe(o, b, res) {
    const sid = typeof b.stripe_session === 'string' ? b.stripe_session : '';
    if (!stripeKeyFor(sid) || !stripeBaseOk || !sid || sid !== o.rzp_order) { log('confirm_rejected', { order: o.id }); await store.logOrder(o.id, 'bad_session');
      return json(res, 400, { error: 'We couldn’t confirm this payment. If you were charged, it will be confirmed automatically within a few minutes, or refunded.' }); }
    const s = await stripeSession(sid);
    const v = stripePaid(s, o);
    if (!v.ok) { log('confirm_pending', { order: o.id, reason: v.reason }); await store.logOrder(o.id, 'awaiting_payment', v.reason); return json(res, 202, await view(await store.order(o.id))); }
    return json(res, 200, await view(await settle(o, v.payment, 'checkout')));
  }
  const stripeSession = async sid => /^cs_(test|live)_[A-Za-z0-9]{1,200}$/.test(sid) ? stripe('GET', '/v1/checkout/sessions/' + sid, null, null, stripeKeyFor(sid)) : { ok: false, status: 0, data: null };
  // A session pays this order only if it is this order's session, for exactly its amount and currency, and Stripe says it is paid.
  function stripePaid(r, o) {
    const s = r && r.ok && r.data;
    if (!s) return { ok: false, reason: 'lookup_' + (r ? r.status : 0) };
    if (s.id !== o.rzp_order || s.client_reference_id !== o.id || s.amount_total !== o.total_paise || String(s.currency).toLowerCase() !== cfg.currency.toLowerCase()) return { ok: false, reason: 'mismatch' };
    if (s.payment_status !== 'paid') return { ok: false, reason: 'status_' + s.payment_status };
    const pi = s.payment_intent && typeof s.payment_intent === 'object' ? s.payment_intent.id : s.payment_intent;
    return { ok: true, payment: typeof pi === 'string' ? pi : s.id };
  }
  // Stripe's API takes form-encoded bodies (nested keys as a[b][0][c]). No SDK: one small fetch, retried once if Stripe is briefly unavailable.
  const formOf = (v, key = '', out = new URLSearchParams()) => {
    if (v === undefined || v === null) return out;
    if (typeof v === 'object') { for (const [k, x] of Object.entries(v)) formOf(x, key ? `${key}[${k}]` : k, out); return out; }
    out.append(key, String(v)); return out;
  };
  async function stripe(method, p, params, idem, key = STRIPE_KEY) {
    if (!key || !stripeBaseOk) return { ok: false, status: 0, data: null }; // the key is never sent to a refused address
    for (let attempt = 0; ; attempt++) {
      let r = null, data = null;
      try {
        r = await fetch(STRIPE_API + p, { method, headers: { Authorization: 'Bearer ' + key, Accept: 'application/json', ...(params ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}), ...(idem ? { 'Idempotency-Key': idem } : {}) },
          body: params ? formOf(params).toString() : undefined, signal: AbortSignal.timeout(10000) });
        try { data = await r.json(); } catch {}
      } catch {}
      if ((r && r.status < 500 && r.status !== 429) || attempt >= 1) return { ok: !!(r && r.ok), status: r ? r.status : 0, data };
      await new Promise(ok => setTimeout(ok, 500));
    }
  }
  // Stripe webhook: the Stripe-Signature header is t=<seconds>,v1=<hex HMAC of "t.body">; events older than five minutes are refused.
  async function stripeWebhook(req, res) {
    // The sandbox and the live account each have their own endpoint at this address, signed with their own secret.
    const hooks = [['live', STRIPE_LIVE_HOOK], ['test', STRIPE_TEST_HOOK]].filter(x => x[1]);
    if (!store || !hooks.length) { res.writeHead(404, SECURITY); return res.end(); }
    let raw; try { raw = await readRaw(req); } catch { res.writeHead(413, SECURITY); return res.end(); }
    const parts = String(req.headers['stripe-signature'] || '').split(',').map(x => x.trim().split('='));
    const ts = String((parts.find(x => x[0] === 't') || [])[1] || ''), t = /^\d{1,12}$/.test(ts) ? Number(ts) : 0, sigs = parts.filter(x => x[0] === 'v1').map(x => x[1] || '');
    const wants = hooks.map(([env, h]) => [env, crypto.createHmac('sha256', h).update(`${ts}.`).update(raw).digest('hex')]);
    const signedBy = (wants.find(([, w]) => sigs.some(x => safeEq(w, x))) || [])[0];
    if (!(t > 0) || Math.abs(Date.now() / 1000 - t) > 300 || !signedBy) { hookSeen.rejected = Date.now(); log('webhook_rejected', { provider: 'stripe' }); res.writeHead(400, SECURITY); return res.end(); }
    hookSeen[signedBy] = Date.now();
    let evt; try { evt = JSON.parse(raw.toString('utf8')); } catch { res.writeHead(400, SECURITY); return res.end(); }
    const s = evt.data && evt.data.object;
    if (s && s.object === 'checkout.session' && typeof s.id === 'string') {
      if (s.metadata && s.metadata.smoke) { hookSeen.sessions.set(s.id, { env: signedBy, type: evt.type, at: Date.now() }); res.writeHead(200, SECURITY); return res.end(); } // an admin smoke test, never an order
      const o = await store.orderByRzp(s.id);
      if (evt.type === 'checkout.session.completed' || evt.type === 'checkout.session.async_payment_succeeded') {
        const v = o && stripePaid({ ok: true, data: s }, o);
        if (v && v.ok) await settle(o, v.payment, 'webhook');
        else log('webhook_ignored', { event: evt.type, known: !!o, reason: v ? v.reason : null });
      } else if (evt.type === 'checkout.session.expired' && o && o.status === 'pending') {
        // The payment page timed out unpaid: release the reservation now rather than at the end of the hold.
        if (await store.setStatus(o.id, 'cancelled', { from: 'pending', note: 'payment page expired' })) await store.logOrder(o.id, 'expired');
      }
    }
    res.writeHead(200, SECURITY); res.end();
  }

  /* ---------- payment smoke test (admin) ----------
     Checks a provider end to end without charging anyone and without touching orders or stock: the key works, the product
     exists, a payment page can be made, read back and closed, and (Stripe) the webhook comes back signed with the right
     secret. What it reports never includes a key or secret. */
  const hookSeen = { live: 0, test: 0, rejected: 0, sessions: new Map() };
  const scrub = m => String(m || '').replace(/\b(sk|rk|pk|whsec)_[A-Za-z0-9_*]+/g, '[key]').replace(/rzp_(test|live)_[A-Za-z0-9]+/g, '[key]').slice(0, 300);
  const smokeTargets = () => [
    ...(STRIPE_TEST_RAW || STRIPE_LIVE_KEY && !isLiveKey(STRIPE_LIVE_KEY) ? [{ id: 'stripe-test', label: 'Stripe sandbox' }] : []),
    ...(isLiveKey(STRIPE_LIVE_KEY) ? [{ id: 'stripe-live', label: 'Stripe live (nothing is charged)' }] : []),
    ...(RZP_ID ? [{ id: 'razorpay', label: 'Razorpay' + (/^rzp_live_/.test(RZP_ID) ? ' live (nothing is charged)' : ' test') }] : [])];
  async function smoke(target) {
    // Every step is a strict pass or fail: an unreadable answer (ok but no data) is a fail, never a pass.
    const steps = [], step = (name, ok, detail) => { ok = ok === true; steps.push({ name, ok, detail }); return ok; };
    const done = () => ({ target, ok: steps.length > 0 && steps.every(x => x.ok === true), steps, at: Date.now() });
    if (target === 'stripe-test' || target === 'stripe-live') {
      const env = target === 'stripe-live' ? 'live' : 'test';
      const key = env === 'live' ? (isLiveKey(STRIPE_LIVE_KEY) ? STRIPE_LIVE_KEY : '') : (STRIPE_TEST_KEY || (STRIPE_LIVE_KEY && !isLiveKey(STRIPE_LIVE_KEY) ? STRIPE_LIVE_KEY : ''));
      const keyVar = env === 'live' ? 'STRIPE_SECRET_KEY' : STRIPE_TEST_RAW ? 'STRIPE_TEST_SECRET_KEY' : 'STRIPE_SECRET_KEY';
      const hookVar = env === 'live' ? 'STRIPE_WEBHOOK_SECRET' : STRIPE_TEST_RAW ? 'STRIPE_TEST_WEBHOOK_SECRET' : 'STRIPE_WEBHOOK_SECRET';
      const hook = env === 'live' ? STRIPE_LIVE_HOOK : STRIPE_TEST_RAW ? STRIPE_TEST_HOOK : STRIPE_LIVE_HOOK;
      if (env === 'test' && testSlotLive) { step('Sandbox key', false, 'STRIPE_TEST_SECRET_KEY holds a live key. Put a sandbox key (sk_test_/rk_test_) there.'); return done(); }
      if (!step(env === 'live' ? 'Live key' : 'Sandbox key', !!key && stripeBaseOk, key ? `${keyVar} is set (${env === 'live' ? 'live' : 'sandbox'}).` : `${keyVar} is not set in Railway.`)) return done();
      const product = (cfg.byId.collector || DIRECT[0] || {}).stripeProduct;
      if (!step('Product in this Stripe account', !!product, product ? `Uses catalog product ${product}.` : 'No Stripe product is configured for the Collector’s Box.')) return done();
      const made = await stripe('POST', '/v1/checkout/sessions', { mode: 'payment', client_reference_id: 'smoke-' + Date.now(),
        line_items: [{ quantity: 1, price_data: { currency: cfg.currency.toLowerCase(), unit_amount: 100, product } }],
        metadata: { smoke: '1' }, success_url: CANONICAL.origin + '/admin/settings', cancel_url: CANONICAL.origin + '/admin/settings',
        expires_at: Math.floor(Date.now() / 1000) + 31 * 60 }, null, key);
      const sess = made.ok && made.data && typeof made.data.id === 'string' ? made.data : null;
      if (!step('Create a payment page', !!sess, sess ? `Stripe accepted the key and the product (₹1 test page ${sess.id.slice(0, 14)}…).`
        : `Stripe refused (${made.status || 'no answer'}): ${scrub(made.data && made.data.error && made.data.error.message) || 'no details'}. Check the key has Checkout Sessions: Write and the product exists in this ${env === 'live' ? 'live account' : 'sandbox'}.`)) return done();
      const back = await stripe('GET', '/v1/checkout/sessions/' + sess.id, null, null, key);
      const backOk = !!(back.ok && back.data && back.data.id === sess.id && back.data.amount_total === 100);
      step('Read it back', backOk, backOk ? 'Stripe returned the same page for ₹1.' : back.ok ? 'Stripe answered, but not with this page for ₹1 (an unreadable or different answer).' : `Lookup failed (${back.status}).`);
      const closed = await stripe('POST', `/v1/checkout/sessions/${sess.id}/expire`, {}, null, key);
      const closedOk = !!(closed.ok && closed.data && closed.data.status === 'expired');
      step('Close it again', closedOk, closedOk ? 'Closed: nobody can pay on it.' : `Could not confirm it closed (${closed.status}); it expires by itself in 31 minutes.`);
      if (!step('Webhook secret', !!hook, hook ? `${hookVar} is set.` : `${hookVar} is not set in Railway.`)) return done();
      // Closing the page makes Stripe send checkout.session.expired to the webhook: wait for it, signed with this environment's secret.
      const until = Date.now() + SMOKE_WAIT_MS;
      let seen = null;
      while (Date.now() < until && !(seen = hookSeen.sessions.get(sess.id))) await new Promise(ok => setTimeout(ok, 250));
      // hookSeen records which variable's secret matched ('live' = STRIPE_WEBHOOK_SECRET, 'test' = STRIPE_TEST_WEBHOOK_SECRET).
      const slot = hookVar === 'STRIPE_TEST_WEBHOOK_SECRET' ? 'test' : 'live', other = slot === 'test' ? 'STRIPE_WEBHOOK_SECRET' : 'STRIPE_TEST_WEBHOOK_SECRET';
      if (seen) step('Webhook comes back signed', seen.env === slot, seen.env === slot ? `Stripe’s ${seen.type} arrived and its signature matched ${hookVar}.` : `It arrived signed with ${other} instead: the two webhook secrets are swapped.`);
      else step('Webhook comes back signed', false, (hookSeen.rejected > Date.now() - SMOKE_WAIT_MS - 5000 ? `An event arrived but its signature didn’t match: copy the endpoint’s signing secret into ${hookVar} again.` : `No event arrived within ${Math.round(SMOKE_WAIT_MS / 1000)} seconds.`) +
        ` In this ${env === 'live' ? 'live account' : 'sandbox'}, the endpoint must be ${SITE}/api/shop/stripe-webhook with checkout.session.expired among its events.`);
      return done();
    }
    if (target === 'razorpay') {
      if (!step('Razorpay keys', rzpKeys, rzpKeys ? 'RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET are set.' : 'RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET must both be set (and RAZORPAY_API_BASE, if set, must be https).')) return done();
      const r = await call(RZP_API, 'POST', '/v1/orders', { amount: 100, currency: cfg.currency, receipt: 'smoke-' + Date.now(), notes: { smoke: '1' } }, rzpAuth(), { label: 'razorpay', retries: 0 });
      const ord = r.ok && r.data && typeof r.data.id === 'string' ? r.data : null;
      if (!step('Create a payment order', !!ord, ord ? 'Razorpay accepted the keys (₹1 order, unpaid; it is never charged).' : `Razorpay refused (${r.status || 'no answer'}): ${scrub(r.data && r.data.error && r.data.error.description) || 'no details'}.`)) return done();
      const back = await call(RZP_API, 'GET', '/v1/orders/' + ord.id, null, rzpAuth(), { label: 'razorpay', retries: 0 });
      const backOk = !!(back.ok && back.data && back.data.id === ord.id);
      step('Read it back', backOk, backOk ? 'Razorpay returned the same order.' : back.ok ? 'Razorpay answered, but not with this order.' : `Lookup failed (${back.status}).`);
      step('Webhook secret', !!RZP_HOOK, RZP_HOOK ? 'RAZORPAY_WEBHOOK_SECRET is set. Razorpay sends events only for payments, so the test order on /book/buy checks it end to end.' : 'RAZORPAY_WEBHOOK_SECRET is not set in Railway.');
      return done();
    }
    return null;
  }

  const rzpAuth = () => ({ Authorization: 'Basic ' + Buffer.from(RZP_ID + ':' + RZP_SECRET).toString('base64') });
  async function captured(paymentId, o) {
    if (!/^pay_[A-Za-z0-9]{1,40}$/.test(paymentId)) return { ok: false, reason: 'bad_id' };
    if (!rzpBaseOk) return { ok: false, reason: 'api_base_refused' }; // the order stays pending until the address is corrected
    const r = await call(RZP_API, 'GET', '/v1/payments/' + paymentId, null, rzpAuth(), { label: 'razorpay', retries: 1 });
    const pay = r.ok && r.data;
    if (!pay || pay.order_id !== o.rzp_order || pay.amount !== o.total_paise) return { ok: false, reason: r.ok ? 'mismatch' : 'lookup_' + r.status };
    if (pay.status === 'captured') return { ok: true };
    if (pay.status !== 'authorized') return { ok: false, reason: 'status_' + pay.status };
    // Accounts without automatic capture: capture it now, for exactly the order amount.
    const c = await call(RZP_API, 'POST', `/v1/payments/${paymentId}/capture`, { amount: o.total_paise, currency: cfg.currency }, rzpAuth(), { label: 'razorpay', retries: 0 });
    return c.ok && c.data && c.data.status === 'captured' ? { ok: true } : { ok: false, reason: 'capture_' + c.status };
  }
  function readRaw(req, limit = 64 * 1024) {
    return new Promise((ok, no) => { let size = 0; const chunks = []; req.on('data', c => { size += c.length; if (size <= limit) chunks.push(c); }); req.on('end', () => size > limit ? no(fail('too_large', 413)) : ok(Buffer.concat(chunks))); req.on('error', () => no(fail('bad_request'))); });
  }
  async function webhook(req, res) {
    if (!store || !RZP_HOOK) { res.writeHead(404, SECURITY); return res.end(); }
    let raw; try { raw = await readRaw(req); } catch { res.writeHead(413, SECURITY); return res.end(); }
    const want = crypto.createHmac('sha256', RZP_HOOK).update(raw).digest('hex');
    if (!safeEq(want, req.headers['x-razorpay-signature'] || '')) { log('webhook_rejected', {}); res.writeHead(400, SECURITY); return res.end(); }
    let evt; try { evt = JSON.parse(raw.toString('utf8')); } catch { res.writeHead(400, SECURITY); return res.end(); }
    const pay = evt.payload && evt.payload.payment && evt.payload.payment.entity, ord = evt.payload && evt.payload.order && evt.payload.order.entity;
    if (evt.event === 'payment.captured' || evt.event === 'order.paid') {
      const rzpOrder = (ord && ord.id) || (pay && pay.order_id);
      const o = rzpOrder && await store.orderByRzp(rzpOrder);
      const isCaptured = evt.event === 'order.paid' || (pay && pay.status === 'captured');
      if (o && pay && pay.amount === o.total_paise && isCaptured) await settle(o, pay.id, 'webhook');
      else log('webhook_ignored', { event: evt.event, known: !!o });
    }
    res.writeHead(200, SECURITY); res.end();
  }

  async function view(o) {
    const p = cfg.byId[o.product] || {};
    const l = p.letter ? await store.letter(o.id) : null;
    return { id: o.id, status: o.status, product: p.name || o.product, productId: o.product, qty: o.qty, created: o.created_at, paid: o.paid_at, edition: o.edition_no, limit: p.limit || null,
      price: { unit: o.unit_paise, subtotal: o.subtotal_paise, discount: o.discount_paise, shipping: o.shipping_paise, total: o.total_paise, coupon: o.coupon },
      name: o.name, shipTo: `${o.city}, ${o.state} ${o.pincode}`, courier: o.status === 'shipped' || o.status === 'delivered' ? o.courier : null, tracking: o.status === 'shipped' || o.status === 'delivered' ? o.tracking : null,
      letter: p.letter ? { open: o.status === 'paid', mode: l ? l.mode : null, body: l && !l.purged_at ? l.body || '' : '', sendCopy: !!(l && l.send_copy), saved: l ? l.updated_at : null, copySent: l ? l.copy_sent_at : null, maxChars: L.maxChars, helpline: L.helpline, keepDays: L.keepDaysAfterShipping } : null };
  }
  async function orderGet(req, res, url) {
    if (limited('orderget:' + clientIp(req), 60, 10 * 60e3)) return json(res, 429, { error: 'Too many requests.' });
    const o = await store.order(url.searchParams.get('o') || '');
    if (!o || !safeEq(o.access, url.searchParams.get('k') || '')) return json(res, 404, { error: 'Order not found.' });
    return json(res, 200, await view(o));
  }

  async function letterSave(req, res) {
    if (!originOk(req)) return json(res, 403, { error: 'Forbidden' });
    if (limited('letter:' + clientIp(req), 20, 15 * 60e3)) return json(res, 429, { error: 'Too many saves. Please wait a few minutes.' });
    let b, body, mode, sendCopy;
    try { b = await readJson(req, 16 * 1024); body = str(b, 'body', 16 * 1024).replace(/\r\n/g, '\n').trim(); mode = str(b, 'mode', 10); sendCopy = bool(b, 'sendCopy'); } // measured whole, never cut first
    catch (e) { return json(res, e.status || 400, { error: 'Invalid request.' }); }
    const o = await store.order(String(b.order || ''));
    if (!o || !safeEq(o.access, b.access)) return json(res, 404, { error: 'Order not found.' });
    const p = cfg.byId[o.product];
    if (!p || !p.letter) return json(res, 400, { error: 'This order has no letter.' });
    if (o.status !== 'paid') return json(res, 409, { error: o.status === 'pending' ? 'The letter opens once payment is confirmed.' : 'Your box is already being packed, so the letter can no longer be changed.' });
    if ([...body].length > L.maxChars) return json(res, 400, { error: `Please keep the letter under ${L.maxChars} characters.` });
    // Keep older clients and existing records on the original fulfilment path.
    if (!['reply', 'personal'].includes(mode) || !body) { mode = 'generic'; body = ''; sendCopy = false; }
    // The write checks again while holding the same order row that packing locks.
    if (!await store.saveLetter(o.id, mode, body || null, sendCopy)) return json(res, 409, { error: 'Your box is already being packed, so the letter can no longer be changed.' });
    await store.logOrder(o.id, 'letter', mode);
    let copy = 'none';
    if (sendCopy) {
      if (limited('lettercopy:' + o.id, 3, 3600e3)) copy = 'limited';
      else {
        const intro = `Here's a copy of the letter you wrote for your Collector's Box (${o.id}).`;
        const timing = 'You can change it on your order page until your box is packed.';
        const r = await sendMail({ to: [o.email], subject: 'Your letter, as you wrote it', idem: sha('letter|' + o.id + '|' + sha(body)),
          text: `${intro}\n\n----\n\n${body}\n\n----\n\n${timing}`,
          html: `<p>${escHtml(intro)}</p><blockquote style="margin:20px 0;border-left:1px solid #F2B35B;padding-left:16px;font-family:Georgia,serif;white-space:pre-wrap">${escHtml(body)}</blockquote><p>${timing}</p>` });
        if (r.ok) { await store.letterCopySent(o.id); copy = 'sent'; } else copy = 'failed';
      }
    }
    log('letter_saved', { order: o.id, mode, copy });
    return json(res, 200, { ok: true, mode, copy, order: await view(await store.order(o.id)) });
  }

  async function engagement(req, name, label, market, href) {
    const code = refOf(req);
    if (!store || !code) return;
    let key;
    if (name === 'excerpt_open') key = 'chapter';
    if (name === 'video_start') key = 'film';
    if (name === 'retailer_click') {
      const kdp = getCatalogue().kdp.some(row => row.url === href && row.market === market &&
        label === (row.format === 'kindle' ? 'Kindle' : `Amazon ${row.format === 'paperback' ? 'Paperback' : 'Hardcover'}`));
      if (kdp) key = 'amazon';
      else if (retailerUrl(label)) key = /^(Amazon|Flipkart|Ziffybees)\b/i.exec(label)?.[1].toLowerCase();
    }
    if (key) await store.countEngagement(code, key);
  }

  // Each line represents one settled report item. Keep only a digest of its stable reference.
  async function importRetail(text) {
    const lines = typeof text === 'string' && text.trim() ? text.trim().split(/\r?\n/) : [];
    if (!lines.length || lines.length > 50) return { error: 'Paste 1 to 50 report lines.' };
    return store.tx(async t => {
      await t.lock('retail-ledger');
      let added = 0, reversed = 0, skipped = 0;
      for (const [i, line] of lines.entries()) {
        const invalid = message => { throw Object.assign(fail('retail_row'), { problem: `Line ${i + 1}. ${message}` }); };
        const fields = line.split(',').map(x => x.trim());
        const [source, tag, ref, copies, amount, status] = fields;
        if (fields.length !== 6 || !/^(amazon|flipkart|ziffybees|kindle)$/i.test(source) ||
            !CODE_SHAPE.test(tag.toUpperCase()) || !/^[\w-]{3,80}$/.test(ref) || !/^[1-9]\d{0,3}$/.test(copies) ||
            !/^\d{1,7}(\.\d{1,2})?$/.test(amount) || !paise(amount) || !['verified', 'refunded'].includes(status)) invalid('Check all six fields.');
        const retailer = source.toLowerCase(), code = tag.toUpperCase(), hash = sha(ref.toUpperCase());
        const units = Number(copies), net = paise(amount);
        const prior = await t.retailSale(retailer, hash);
        if (prior) {
          if (prior.code !== code || prior.units !== units || prior.net_paise !== net) invalid('Reference already used with different details.');
          if (status === 'refunded' && !prior.reversed_at) {
            await t.reverseRetailSale(retailer, hash);
            reversed++;
          } else skipped++;
          continue;
        }
        if (status !== 'verified') invalid('No matching verified sale to reverse.');
        const coupon = await t.coupon(code);
        const partner = coupon?.partner_id && await t.partner(coupon.partner_id);
        if (!partner) invalid('Use an assigned partner code.');
        const commission = Math.floor(net * partner.commission_pct / 100);
        await t.addRetailSale({ retailer, hash, code, units, net, commission, partner: partner.id });
        added++;
      }
      return { ok: true, message: `${added} verified, ${reversed} reversed, ${skipped} already recorded.` };
    });
  }

  async function referral(req, res, code) {
    const row = CODE_SHAPE.test(code) && store ? await store.coupon(code) : null;
    const partner = row && row.partner_id && await store.partner(row.partner_id);
    if (!row || !row.active || !partner || !partner.active) { res.writeHead(302, { ...SECURITY, Location: '/book', 'Cache-Control': 'no-store' }); return res.end(); }
    const day = new Date().toISOString().slice(0, 10);
    await store.addClick(partner.id, code, day, sha(day + '|' + clientIp(req) + '|' + (req.headers['user-agent'] || '')).slice(0, 24));
    res.writeHead(302, { ...SECURITY, 'Cache-Control': 'no-store', Location: shopOn() ? `/book/buy?code=${code}` : '/book',
      'Set-Cookie': `ap_ref=${code}; Path=/; Max-Age=${P.cookieDays * 86400}; SameSite=Lax; HttpOnly${IS_PROD ? '; Secure' : ''}` });
    res.end();
  }

  async function apply(req, res) {
    if (!originOk(req)) return json(res, 403, { error: 'Forbidden' });
    if (!applyOpen()) return json(res, 404, { error: 'Applications are closed.' });
    if (limited('apply:' + clientIp(req), 3, 3600e3)) return json(res, 429, { error: 'Too many requests. Please try again later.' });
    let a, token;
    try { const b = await readJson(req, 8192); a = { name: str(b, 'name', 100).trim(), email: str(b, 'email', 254).trim().toLowerCase(), handles: str(b, 'handles', 400).trim(), audience: str(b, 'audience', 100).trim(), message: str(b, 'message', 1500).trim() }; token = str(b, 'turnstile', 4096); }
    catch (e) { return json(res, e.status || 400, { error: 'Invalid request.' }); }
    if (a.name.length < 2 || !ctx.EMAIL.test(a.email) || a.handles.length < 3) return json(res, 400, { error: 'Please fill in your name, email and at least one profile link.' });
    const ts = await turnstileOk(token, 'partner', clientIp(req));
    if (!ts.ok) return json(res, 403, { error: BOT_MSG, code: 'turnstile' });
    const id = await store.insertApplication(a);
    await sendMail({ subject: `Partner application: ${a.name}`, replyTo: a.email, idem: sha('apply|' + id), text: `New partner application\n\n${a.name}\n${a.handles}\nAudience: ${a.audience || 'not given'}\n\n${a.message}\n\n${CANONICAL.origin}/admin/partners` });
    log('partner_application', { id });
    return json(res, 200, { ok: true, message: 'Thank you. Aakash reads every application and will reply by email.' });
  }

  async function reservePartnerSlot(t, existingId) {
    await t.lock('partner-capacity');
    if (existingId && (await t.partner(existingId)).active) return;
    if (await t.activePartners() >= P.maxActive) throw fail('partner_capacity', 409);
  }
  // Self-serve sign-up: the server calls this once the person has proved the email is theirs (the emailed code).
  async function join(email, name, handle) {
    if (!joinOpen()) return false;
    if (await store.partnerByEmail(email)) return isPartner(email);
    let id;
    try {
      id = await store.tx(async t => {
        await reservePartnerSlot(t);
        return t.insertPartner({ email, name: String(name || '').slice(0, 100) || email.split('@')[0], handle: String(handle || '').slice(0, 100) || null,
          discount_pct: P.defaultDiscountPct, commission_pct: P.defaultCommissionPct, max_codes: 3 });
      });
    } catch (e) { if (e.code === 'partner_capacity') return false; if (e.code === '23505') return isPartner(email); throw e; } // the same link confirmed twice at once: the other request made the account
    log('partner_joined', { partner: id });
    return true;
  }
  /* ---------- partner (influencer) API ---------- */
  function sealPayoutDetails(id, details) {
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', payoutKey, iv);
    cipher.setAAD(payoutAad(id));
    const body = Buffer.concat([cipher.update(JSON.stringify(details), 'utf8'), cipher.final()]);
    return Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64url');
  }
  async function readPayoutDetails(id) {
    const saved = await store.payoutDetails(id);
    if (!saved) return { details: null };
    try {
      const bytes = Buffer.from(saved, 'base64url');
      const decipher = crypto.createDecipheriv('aes-256-gcm', payoutKey, bytes.subarray(0, 12));
      decipher.setAAD(payoutAad(id));
      decipher.setAuthTag(bytes.subarray(12, 28));
      const plain = Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]);
      return { details: JSON.parse(plain.toString('utf8')) };
    } catch { return { unreadable: true }; }
  }
  async function partnerPayout(req, res) {
    if (!originOk(req)) return json(res, 403, { error: 'Forbidden' });
    const who = await whoOf(req);
    if (!who || who.role !== 'partner') return json(res, 401, { error: 'Please sign in.' });
    if (!payoutKey) return json(res, 503, { error: 'Payout details are temporarily unavailable.' });
    let b;
    try { b = await readJson(req, 2048); } catch (e) { return json(res, e.status || 400, { error: 'Invalid request.' }); }
    const field = key => typeof b[key] === 'string' ? b[key].trim() : '';
    const method = field('method');
    let details;
    if (method === 'bank') {
      const holder = field('holder'), account = field('account'), ifsc = field('ifsc').toUpperCase();
      if (!holder || holder.length > 120 || /[\p{Cc}\p{Cf}]/u.test(holder) || !/^\d{6,35}$/.test(account) || !/^[A-Z]{4}0[A-Z0-9]{6}$/.test(ifsc)) {
        return json(res, 400, { error: 'Enter the account holder’s name, account number and 11-character IFSC.' });
      }
      details = { method, holder, account, ifsc };
    } else if (method === 'upi_id' || method === 'upi_number') {
      const upi = field('upi');
      const shape = method === 'upi_id' ? /^[a-z0-9._-]+@[a-z0-9]+$/i : /^\d{8,10}$/;
      if (upi.length > 100 || !shape.test(upi)) return json(res, 400, { error: method === 'upi_id' ? 'Enter a UPI ID like name@bank.' : 'Enter the 8–10 digit UPI Number registered in your UPI app.' });
      details = { method, upi };
    } else return json(res, 400, { error: 'Choose a payout method.' });
    const pt = await store.partnerByEmail(who.email);
    await store.savePayoutDetails(pt.id, sealPayoutDetails(pt.id, details));
    return json(res, 200, { payoutLabel: payoutLabel(details) });
  }
  async function partnerView(pt) {
    const [codes, stats, orders, payouts, payout] = await Promise.all([store.couponsOf(pt.id), store.partnerStats(pt.id), store.partnerOrders(pt.id), store.payouts(pt.id), payoutKey ? readPayoutDetails(pt.id) : {}]);
    return { name: pt.name, handle: pt.handle, email: pt.email, discountPct: pt.discount_pct, commissionPct: pt.commission_pct, maxCodes: pt.max_codes,
      codes: await Promise.all(codes.map(async c => ({ code: c.code, pct: c.pct, active: !!c.active, link: `${CANONICAL.origin}/r/${c.code}`, uses: await store.couponUses(c.code, Date.now() - HOLD) }))),
      stats, engagement: await store.engagement(pt.id), retail: await store.retailSummary(pt.id), orders: orders.map(o => ({ ...o, product: (cfg.byId[o.product] || {}).name || o.product })), payouts, shopOn: shopOn(),
      payoutDetailsEnabled: !!payoutKey, payoutLabel: payout.unreadable ? 'Please save your payout details again.' : payout.details ? payoutLabel(payout.details) : null };
  }
  async function partnerMe(req, res) {
    const who = await whoOf(req);
    if (!who || who.role !== 'partner') return json(res, 401, { error: 'Please sign in.' });
    return json(res, 200, await partnerView(await store.partnerByEmail(who.email)));
  }
  async function partnerCode(req, res) {
    if (!originOk(req)) return json(res, 403, { error: 'Forbidden' });
    const who = await whoOf(req);
    if (!who || who.role !== 'partner') return json(res, 401, { error: 'Please sign in.' });
    let code; try { code = str(await readJson(req, 1024), 'code', 16).trim().toUpperCase(); } catch (e) { return json(res, e.status || 400, { error: 'Invalid request.' }); }
    const pt = await store.partnerByEmail(who.email);
    if (!CODE_SHAPE.test(code)) return json(res, 400, { error: 'Use 4 to 16 letters or numbers, no spaces.' });
    // The limit and the new code are checked and saved together, so two quick requests cannot go over the limit.
    let outcome;
    try {
      outcome = await store.tx(async t => {
        await t.lock('codes|' + pt.id);
        if ((await t.couponsOf(pt.id)).length >= pt.max_codes) return 'limit';
        if (await t.coupon(code)) return 'taken';
        await t.insertCoupon({ code, partner_id: pt.id, pct: pt.discount_pct });
        return 'ok';
      });
    } catch (e) { if (e.code === '23505') outcome = 'taken'; else throw e; }
    if (outcome === 'limit') return json(res, 400, { error: `You can have up to ${pt.max_codes} codes. Ask Aakash if you need more.` });
    if (outcome === 'taken') return json(res, 409, { error: 'That code is taken. Try another.' });
    log('partner_code', { partner: pt.id });
    return json(res, 200, await partnerView(pt));
  }

  /* ---------- admin API ---------- */
  const adminOrder = async o => ({ ...o, productName: (cfg.byId[o.product] || {}).name || o.product, partner: o.partner_id ? ((await store.partner(o.partner_id)) || {}).name : null });
  // The setup checklist on /admin/settings: what is connected, and how to connect the rest. Never shows a secret, only whether it is set.
  const SITE = CANONICAL.origin;
  const setup = () => [
    { id: 'storage', title: 'Order storage (Railway Postgres)', done: !!store, steps: ['Connected through DATABASE_URL on the website service. Backups: Railway → Postgres → Backups.'] },
    { id: 'stripe', title: 'Stripe payments' + (PROVIDER === 'stripe' ? ` (in use, ${MODE === 'live' ? 'live' : 'sandbox'} keys)` : ''), done: stripeKeys && !!STRIPE_HOOK, optional: PROVIDER === 'razorpay',
      vars: ['STRIPE_TEST_SECRET_KEY', 'STRIPE_TEST_WEBHOOK_SECRET', 'STRIPE_SECRET_KEY', 'STRIPE_WEBHOOK_SECRET', 'STRIPE_MODE'],
      have: { STRIPE_TEST_SECRET_KEY: !!STRIPE_TEST_KEY, STRIPE_TEST_WEBHOOK_SECRET: !!STRIPE_TEST_HOOK, STRIPE_SECRET_KEY: !!STRIPE_LIVE_KEY, STRIPE_WEBHOOK_SECRET: !!STRIPE_LIVE_HOOK, STRIPE_MODE: !!STRIPE_MODE_SET },
      steps: [`Two sets of keys live side by side. Sandbox: STRIPE_TEST_SECRET_KEY and STRIPE_TEST_WEBHOOK_SECRET. Live: STRIPE_SECRET_KEY and STRIPE_WEBHOOK_SECRET. In use now: ${STRIPE_USE === 'test' ? 'sandbox' : 'live'}.`,
        'Sandbox: in the Stripe sandbox, create a restricted key with Checkout Sessions write access (rk_test_…) and save it in Railway (website service → Variables) as STRIPE_TEST_SECRET_KEY. Never paste keys into chats or emails.',
        `In the same sandbox: Developers → Webhooks → Add endpoint ${SITE}/api/shop/stripe-webhook with the events checkout.session.completed, checkout.session.async_payment_succeeded and checkout.session.expired. Save its signing secret (whsec_…) as STRIPE_TEST_WEBHOOK_SECRET.`,
        'Live: the same two steps in the live account, saved as STRIPE_SECRET_KEY and STRIPE_WEBHOOK_SECRET. Both webhooks use the same address; each is checked with its own secret.',
        'While a sandbox key is set, the sandbox is used. To take real payments, add STRIPE_MODE = live (STRIPE_MODE = test switches back). Railway redeploys by itself.',
        'Check that your Stripe account can take payments in INR from Indian buyers (Settings → Payment methods).'] },
    { id: 'razorpay', title: 'Razorpay payments' + (PROVIDER === 'razorpay' ? ` (in use, ${MODE} mode)` : ' (optional, after Razorpay approves the account)'), done: rzpKeys && !!RZP_HOOK, optional: PROVIDER !== 'razorpay', vars: ['RAZORPAY_KEY_ID', 'RAZORPAY_KEY_SECRET', 'RAZORPAY_WEBHOOK_SECRET'],
      have: { RAZORPAY_KEY_ID: !!RZP_ID, RAZORPAY_KEY_SECRET: !!RZP_SECRET, RAZORPAY_WEBHOOK_SECRET: !!RZP_HOOK },
      steps: ['Apply at razorpay.com. Razorpay reviews the site: the shop pages and the shop terms must be public, so set the terms numbers below first.',
        'Once approved: Razorpay Dashboard → Account & Settings → API Keys → generate test keys (rzp_test_…).',
        'Railway → website service → Variables: RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET.',
        `Razorpay → Webhooks → Add: ${SITE}/api/shop/webhook, events payment.captured and order.paid, with a secret you choose; put the same secret in Railway as RAZORPAY_WEBHOOK_SECRET.`,
        'Stripe is used while its key is set. To take payments with Razorpay instead, add PAYMENT_PROVIDER = razorpay in Railway.'] },
    { id: 'prices', title: 'Prices and shipping', done: DIRECT.every(p => typeof p.price === 'number' && p.price >= 1 && typeof p.shipping === 'number' && p.shipping >= 0), steps: ['Fill in the Prices section below and save.'] },
    { id: 'contents', title: 'Collector’s Box contents confirmed', done: DIRECT.every(p => !p.contents || p.contentsConfirmed), steps: ['Tick the confirmation under the Collector’s Box price once the list matches the real box.'] },
    { id: 'terms', title: 'Shop terms numbers', done: termsReady(), steps: ['Set the days to dispatch and the days to report damage below. The terms page goes public once both are set.'] },
    { id: 'test', title: 'A test order', done: null, steps: ['First run the payment smoke test below: it checks the key, the product and the webhook without an order.', 'With test keys, open the shop preview (/book/buy) while signed in and buy the Collector’s Box.',
      'Stripe test card: 4242 4242 4242 4242, any future date, any CVC. Razorpay shows its own test options.', 'Check the order in Orders, the two emails, and the letter page for a Collector’s Box.'] },
    { id: 'live', title: 'Going live', done: payReady && MODE === 'live' && shopOn(), steps: ['For Stripe, create the Collector’s Box catalog product with the same ID in the live account, check the live key and live webhook secret are set, then add STRIPE_MODE = live in Railway (the sandbox keys can stay).',
      'Then turn on Checkout above. Real orders start straight away.'] }
  ];
  const settingsView = () => ({ keys: ctx.keys ? ctx.keys.view() : [], smokeTargets: smokeTargets(), provider: PROVIDER, providerName: PROVIDER_NAME, setup: setup(), visible: !!cfg.visible, checkout: !!cfg.enabled, join: DEFAULTS.join ? P.open : P.applicationsOpen, shipDays: cfg.shipDays ?? null, returnDays: cfg.returnDays ?? null,
    products: DIRECT.map(p => ({ id: p.id, name: p.name, price: p.price ?? null, shipping: p.shipping ?? null, contentsConfirmed: p.contents ? !!p.contentsConfirmed : null, contents: p.contents || null })),
    blockers: blockers(), selling: shopOn(), joinWorking: joinOpen() || applyOpen(), storage: !!store, mode: MODE, previewPay });
  async function admin(req, res, url) {
    if (!isAdmin(req)) return json(res, 401, { error: 'Please sign in.' });
    const p = url.pathname.slice('/api/admin/'.length);
    if (req.method === 'GET') {
      if (p === 'orders') {
        const rows = await store.orders({ status: url.searchParams.get('status'), product: url.searchParams.get('product') });
        const direct = cfg.products.filter(x => x.kind === 'direct');
        const sold = await Promise.all(direct.map(x => store.unitsSold(x.id)));
        return json(res, 200, { orders: await Promise.all(rows.map(adminOrder)), summary: Object.fromEntries(direct.map((x, i) => [x.id, { sold: sold[i], limit: x.limit || null }])), shopOn: shopOn(), payReady: previewPay || shopOn(), mode: MODE, provider: PROVIDER_NAME });
      }
      if (p === 'order') { const o = await store.order(url.searchParams.get('id') || ''); if (!o) return json(res, 404, { error: 'Not found' });
        const [l, entries, outbox] = await Promise.all([store.letter(o.id), store.orderLog(o.id), store.outboxOf(o.id)]);
        const readerLetter = cfg.byId[o.product]?.letter && (!l || l.mode === 'generic') ? L.readerLetter : null;
        return json(res, 200, { order: await adminOrder(o), letter: l, readerLetter, replyVersion: replyVersion(l), log: entries, next: NEXT[o.status], outbox }); }
      if (p === 'orders.csv') {
        const cols = ['id', 'created_at', 'status', 'product', 'qty', 'total_paise', 'discount_paise', 'coupon', 'edition_no', 'name', 'email', 'phone', 'addr1', 'addr2', 'city', 'state', 'pincode', 'country', 'courier', 'tracking', 'rzp_payment'];
        const rows = (await store.orders({ limit: 100000 })).map(o => cols.map(c => csvCell(c === 'created_at' ? new Date(o[c]).toISOString() : o[c])).join(','));
        const body = '﻿' + [cols.join(','), ...rows].join('\r\n');
        res.writeHead(200, { ...SECURITY, 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="orders-${new Date().toISOString().slice(0, 10)}.csv"`, 'Cache-Control': 'no-store' });
        return res.end(body);
      }
      if (p === 'settings') return json(res, 200, settingsView());
      if (p === 'marketplaces') return json(res, 200, { listings: mergedListingRows(site.book, listings) });
      if (p === 'partner/payout-details') {
        if (!payoutKey) return json(res, 503, { error: 'Payout details are temporarily unavailable.' });
        const pt = await store.partner(idOf(url.searchParams.get('id')));
        if (!pt) return json(res, 404, { error: 'Partner not found.' });
        const payout = await readPayoutDetails(pt.id);
        if (payout.unreadable) return json(res, 409, { error: 'Ask the partner to save their payout details again.' });
        return json(res, 200, { name: pt.name, details: payout.details });
      }
      if (p === 'partners') {
        const list = await store.partners();
        const partners = await Promise.all(list.map(async pt => { const [stats, codes] = await Promise.all([store.partnerStats(pt.id), store.couponsOf(pt.id)]); return { ...pt, stats, codes, engagement: await store.engagement(pt.id), retail: await store.retailSummary(pt.id) }; }));
        return json(res, 200, { partners, coupons: await store.coupons(), applications: await store.applications(), defaults: P });
      }
      return json(res, 404, { error: 'Not found' });
    }
    if (req.method !== 'POST') { res.writeHead(405, SECURITY); return res.end(); }
    if (!originOk(req)) return json(res, 403, { error: 'Forbidden' });
    let b; try { b = await readJson(req, 8192); } catch (e) { return json(res, e.status || 400, { error: 'Invalid request.' }); }
    const pct = (v, max) => { const n = Math.trunc(Number(v)); if (!Number.isFinite(n) || n < 0 || n > max) throw fail('bad_pct'); return n; };
    try {
      if (p === 'marketplaces') {
        if (!site.book.launchConfirmed) return json(res, 409, { error: 'Confirm the book launch before managing store links.' });
        let listing;
        try { listing = validateListing(b); }
        catch (error) { return json(res, 400, { error: error.message }); }
        const id = listingKey(listing);
        const key = 'marketplace.' + id;
        await store.tx(async t => {
          await t.lock('marketplace-catalogue');
          const settings = await t.settings();
          const savedRows = Object.entries(settings).filter(([k]) => k.startsWith('marketplace.')).map(([, row]) => row)
            .filter(row => row && typeof row === 'object');
          const merged = mergedListingRows(site.book, savedRows);
          const previous = merged.find(row => listingKey(row) === id);
          const collision = merged.some(row => listingKey(row) !== id &&
            row.market === listing.market && row.asin === listing.asin && row.published && listing.published);
          if (collision) throw fail('marketplace_edition');
          const today = todayInIndia();
          listing.verifiedOn = listing.published ? today : null;
          const before = catalogFor(site.book, savedRows, today);
          const after = catalogFor(site.book, [...savedRows.filter(row => listingKey(row) !== id), listing], today);
          // A replacement discards the old schedule. Retain its last public transition when the catalogue is unchanged.
          listing.publicModifiedOn = JSON.stringify(before.kdp) === JSON.stringify(after.kdp)
            ? elapsedListingDates(previous, today).sort().at(-1) ?? null : today;
          await t.setSetting(key, listing);
        });
        await applySettings();
        return json(res, 200, { listings: mergedListingRows(site.book, listings) });
      }
      if (p === 'order') {
        const o = await store.order(String(b.id || ''));
        if (!o) return json(res, 404, { error: 'Not found' });
        const status = String(b.status || o.status);
        if (status !== o.status && !(NEXT[o.status] || []).includes(status)) return json(res, 400, { error: `An order that is ${o.status} can't become ${status}.` });
        const tracking = typeof b.tracking === 'string' && b.tracking.trim() ? b.tracking.trim().slice(0, 80) : null; // anything else keeps the stored number
        if (status === 'shipped' && !(tracking || o.tracking)) return json(res, 400, { error: 'Add the tracking number before marking it shipped.' });
        const fields = { from: o.status, courier: typeof b.courier === 'string' ? b.courier.trim().slice(0, 60) : null, tracking, note: typeof b.note === 'string' ? b.note.slice(0, 500) : null,
          ...(status === 'shipped' && o.status !== 'shipped' ? { notify: 'shipped' } : {}) };
        const changed = 'This order changed while you were updating it. Reload it and try again.';
        let error;
        if (o.status === 'paid' && status === 'packed' && cfg.byId[o.product]?.letter) {
          error = await store.tx(async t => {
            // Keep this lock through the letter check and status change. A buyer’s save must wait for it.
            const current = await t.orderForUpdate(o.id);
            if (current?.status !== o.status) return changed;
            const version = replyVersion(await t.letter(o.id));
            if ((version || b.replyVersion) && version !== b.replyVersion) return 'The letter changed or has not been reviewed. Reopen this order before packing.';
            if (version && b.replyIncluded !== true) return 'Confirm that you included your personal reply before marking the box packed.';
            if (!await t.setStatus(o.id, status, fields)) return changed;
          });
        } else if (!await store.setStatus(o.id, status, fields)) error = changed;
        if (error) return json(res, 409, { error });
        if (status !== o.status) await store.logOrder(o.id, 'status', `${o.status} → ${status}`);
        const now = await store.order(o.id);
        if (status === 'shipped' && o.status !== 'shipped') await flush();
        log('admin_order', { order: o.id, status });
        return json(res, 200, { order: await adminOrder(now), next: NEXT[now.status], outbox: await store.outboxOf(o.id) });
      }
      if (p === 'partner') {
        const email = String(b.email || '').trim().toLowerCase(), name = String(b.name || '').trim().slice(0, 100);
        if (!ctx.EMAIL.test(email) || name.length < 2) return json(res, 400, { error: 'Name and a valid email are needed.' });
        if (await store.partnerByEmail(email)) return json(res, 409, { error: 'That email is already a partner.' });
        const code = String(b.code || '').trim().toUpperCase();
        if (code && (!CODE_SHAPE.test(code) || await store.coupon(code))) return json(res, 400, { error: 'That code is not valid or already taken.' });
        let id;
        try { id = await store.tx(async t => {
          await reservePartnerSlot(t);
          if (b.application && !await t.approveApplication(idOf(b.application), email)) throw fail('stale_application', 409);
          const pid = await t.insertPartner({ email, name, handle: String(b.handle || '').trim().slice(0, 100) || null, discount_pct: pct(b.discount_pct ?? P.defaultDiscountPct, P.maxDiscountPct), commission_pct: pct(b.commission_pct ?? P.defaultCommissionPct, 50), max_codes: Math.max(1, Math.min(10, Math.trunc(Number(b.max_codes) || 3))) });
          if (code) await t.insertCoupon({ code, partner_id: pid, pct: (await t.partner(pid)).discount_pct });
          return pid;
        }); } catch (e) { if (e.code === '23505') return json(res, 409, { error: 'That email or code already exists.' }); throw e; } // two requests at once: the other one won
        const invite = b.invite !== false;
        if (invite) await sendMail({ to: [email], subject: 'You’re a partner for A Happy Man Who Didn’t Cry', idem: sha('invite|' + id),
          text: `Hi ${name},\n\nAakash has approved you as a partner. Set a password to see your link and dashboard. Retail commission requires verified sales. Website codes apply only at direct checkout.\n\n${CANONICAL.origin}/login\n\nChoose "First time, or forgot your password?" there: you'll get a 6-digit code by email, then choose your password. After that you sign in with your email and password.`,
          html: `<p>Hi ${escHtml(name)},</p><p>Aakash has approved you as a partner. Set a password to see your link and dashboard. Retail commission requires verified sales. Website codes apply only at direct checkout.</p>${mailButton(CANONICAL.origin + '/login', 'Set your password')}<p>Choose “First time, or forgot your password?”: you'll get a 6-digit code by email, then choose your password. After that you sign in with your email and password.</p>` });
        log('admin_partner', { partner: id, invite });
        return json(res, 200, { ok: true, id });
      }
      if (p === 'partner/update') {
        const pt = await store.partner(idOf(b.id)); if (!pt) return json(res, 404, { error: 'Not found' });
        await store.tx(async t => {
          if (b.active === true) await reservePartnerSlot(t, pt.id);
          await t.updatePartner(pt.id, { active: typeof b.active === 'boolean' ? (b.active ? 1 : 0) : null, discount_pct: b.discount_pct !== undefined ? pct(b.discount_pct, P.maxDiscountPct) : null,
            commission_pct: b.commission_pct !== undefined ? pct(b.commission_pct, 50) : null, max_codes: b.max_codes !== undefined ? Math.max(1, Math.min(10, Math.trunc(Number(b.max_codes)))) : null });
        });
        return json(res, 200, { ok: true });
      }
      if (p === 'coupon') {
        const code = String(b.code || '').trim().toUpperCase();
        if (!CODE_SHAPE.test(code)) return json(res, 400, { error: 'Use 4 to 16 letters or numbers.' });
        const existing = await store.coupon(code);
        if (existing) { if (typeof b.active !== 'boolean') return json(res, 409, { error: 'That code already exists.' }); await store.setCouponActive(code, b.active); return json(res, 200, { ok: true }); }
        await store.insertCoupon({ code, partner_id: b.partner_id ? idOf(b.partner_id) || null : null, pct: pct(b.pct, 100), max_uses: b.max_uses ? Math.min(1e6, Math.max(1, Math.trunc(Number(b.max_uses)) || 1)) : null, expires_at: b.expires ? Date.parse(b.expires) || null : null });
        return json(res, 200, { ok: true });
      }
      if (p === 'retail') {
        if (b.confirmed !== true) return json(res, 400, { error: 'Verify the report before importing.' });
        const result = await importRetail(b.rows);
        return json(res, result.ok ? 200 : 400, result);
      }
      if (p === 'payout') {
        const pt = await store.partner(idOf(b.partner_id));
        const amount = typeof b.amount === 'number' && /^\d+(\.\d{1,2})?$/.test(String(b.amount)) ? paise(b.amount) : 0;
        if (!pt || !(amount > 0)) return json(res, 400, { error: 'Choose a partner and a positive amount.' });
        if (!Number.isSafeInteger(amount) || (b.ledger && !['direct', 'retail'].includes(b.ledger))) return json(res, 400, { error: 'Invalid payout.' });
        const retail = b.ledger === 'retail';
        await store.tx(async t => {
          await t.lock(retail ? 'retail-ledger' : 'direct-payouts');
          const totals = retail ? await t.retailSummary(pt.id) : await t.partnerStats(pt.id);
          if (amount > totals.balance) throw fail('overpayment');
          await t.addPayout(pt.id, amount, String(b.note || '').slice(0, 200), retail ? 'retail' : MODE);
        });
        return json(res, 200, { ok: true });
      }
      if (p === 'settings') {
        // Validate the whole change first; then save it in one transaction, so a rejected request changes nothing.
        const changes = [], set = (k, v) => changes.push([k, v]);
        for (const k of ['visible', 'checkout', 'join']) if (typeof b[k] === 'boolean') set(k === 'join' && !DEFAULTS.join ? 'applications' : k, b[k]);
        const days = v => { const n = Math.trunc(Number(v)); if (!(n >= 1 && n <= 60)) throw fail('bad_days'); return n; };
        for (const k of ['shipDays', 'returnDays']) if (b[k] !== undefined && b[k] !== '' && b[k] !== null) set(k, days(b[k]));
        for (const pr of DIRECT) { const v = b.products && b.products[pr.id]; if (!v || typeof v !== 'object') continue;
          const money = (x, min) => { const n = Math.round(Number(x) * 100) / 100; if (!(n >= min && n <= 200000)) throw fail('bad_money'); return n; };
          if (v.price !== undefined) set(pr.id + '.price', v.price === '' || v.price === null ? null : money(v.price, 1));
          if (v.shipping !== undefined) set(pr.id + '.shipping', v.shipping === '' || v.shipping === null ? null : money(v.shipping, 0));
          if (typeof v.contentsConfirmed === 'boolean' && pr.contents) set(pr.id + '.contentsConfirmed', v.contentsConfirmed); }
        await store.tx(async t => { for (const [k, v] of changes) await t.setSetting(k, v); });
        await applySettings();
        log('admin_settings', { visible: cfg.visible, checkout: cfg.enabled, join: P.open, on: shopOn() });
        return json(res, 200, settingsView());
      }
      if (p === 'keys/check') {
        if (!ctx.keys) return json(res, 404, { error: 'Not available.' });
        if (limited('keys', 30, 60 * 60e3)) return json(res, 429, { error: 'That’s enough checks for this hour. Try again later.' });
        const r = await ctx.keys.check();
        log('keys_checked', { states: Object.fromEntries(r.keys.map(k => [k.id, k.http ? `${k.state}:${k.http}` : k.state])) });
        return json(res, 200, r);
      }
      if (p === 'payments/smoke') {
        if (limited('smoke', 20, 60 * 60e3)) return json(res, 429, { error: 'That’s enough tests for this hour. Try again later.' });
        if (!smokeTargets().some(x => x.id === b.target)) return json(res, 400, { error: 'Nothing to test there: its keys are not set in Railway.' });
        const r = await smoke(b.target);
        log('payments_smoke', { target: r.target, ok: r.ok, failed: r.steps.filter(x => x.ok === false).map(x => x.name) });
        return json(res, 200, r);
      }
      if (p === 'outbox/retry') {
        const n = await store.retryNow(String(b.id || ''), String(b.kind || ''));
        if (!n) return json(res, 404, { error: 'Nothing waiting to be sent.' });
        await flush();
        return json(res, 200, { ok: true, outbox: await store.outboxOf(String(b.id)) });
      }
      if (p === 'application') {
        const a = await store.application(idOf(b.id)); if (!a) return json(res, 404, { error: 'Not found' });
        if (!['declined', 'new'].includes(b.status)) return json(res, 400, { error: 'Use the partner form to approve.' });
        if (!await store.setApplication(a.id, b.status)) throw fail('stale_application');
        return json(res, 200, { ok: true });
      }
    } catch (e) {
      if (e.code === 'marketplace_edition') return json(res, 409, { error: 'This ASIN is already published for another format in the same marketplace.' });
      if (e.code === 'retail_row') return json(res, 400, { error: e.problem + ' No rows saved.' });
      if (e.code === 'overpayment') return json(res, 409, { error: 'Amount exceeds this balance. Refresh the ledger and check the payout type.' });
      if (e.code === 'partner_capacity') return json(res, 409, { error: 'All ' + P.maxActive + ' places are filled. Pause a partner before approving or resuming another.' });
      if (e.code === 'stale_application') return json(res, 409, { error: 'Check the applicant email and refresh the application list.' });
      if (e.code === 'bad_pct') return json(res, 400, { error: 'Percentages are out of range.' }); if (e.code === 'bad_days') return json(res, 400, { error: 'Days must be between 1 and 60.' }); if (e.code === 'bad_money') return json(res, 400, { error: 'Please check the prices: at least ₹1, and shipping ₹0 or more.' }); throw e; }
    return json(res, 404, { error: 'Not found' });
  }

  /* ---------- routing ---------- */
  // Returns true when the request was handled here.
  async function handle(req, res, url) {
    const p = url.pathname, m = req.method;
    if (p.startsWith('/api/shop/') || p.startsWith('/api/partner') || p.startsWith('/api/admin/')) {
      if (p === '/api/shop/config' && m === 'GET' && (store || showcase())) { await config(req, res); return true; }
      if (!store) { json(res, 503, { error: 'The shop is not available yet.' }); return true; }
      if (p === '/api/shop/webhook' && m === 'POST') { await webhook(req, res); return true; }
      if (p === '/api/shop/stripe-webhook' && m === 'POST') { await stripeWebhook(req, res); return true; }
      if (p === '/api/shop/config' && m === 'GET') { await config(req, res); return true; }
      if (p === '/api/shop/order' && m === 'GET') { await orderGet(req, res, url); return true; }
      if (p.startsWith('/api/admin/')) { await admin(req, res, url); return true; }
      if (p === '/api/partner/me' && m === 'GET') { await partnerMe(req, res); return true; }
      if (m !== 'POST') { res.writeHead(405, { Allow: 'POST', ...SECURITY }); res.end(); return true; }
      if (p === '/api/shop/quote') await quote(req, res);
      else if (p === '/api/shop/checkout') await checkout(req, res);
      else if (p === '/api/shop/confirm') await confirm(req, res);
      else if (p === '/api/shop/letter') await letterSave(req, res);
      else if (p === '/api/partner/code') await partnerCode(req, res);
      else if (p === '/api/partner/payout-details') await partnerPayout(req, res);
      else if (p === '/api/partners/apply') await apply(req, res);
      else json(res, 404, { error: 'Not found' });
      return true;
    }
    if (m !== 'GET' && m !== 'HEAD') return false;
    if (p.startsWith('/r/')) { await referral(req, res, p.slice(3).toUpperCase()); return true; }
    const viewer = isAdmin(req);
    if (p === '/book/buy' || p === '/book/collectors-edition') { if (!(publicOn() || viewer)) { res.writeHead(302, { ...SECURITY, Location: '/book', 'Cache-Control': 'no-store' }); res.end(); return true; } sendPrivate(req, res, p === '/book/buy' ? 'buy' : 'collectors', 200, { index: publicOn() }); return true; }
    if (p === '/shop/terms') { // public once its numbers are set; the author can always preview it
      if (!((publicOn() && termsReady()) || viewer)) { sendNotFound(req, res); return true; }
      const n = v => v > 0 ? String(v) : '[not set yet]';
      sendPrivate(req, res, 'terms', 200, { index: publicOn() && termsReady(), swap: h => h.replace(/__SHIP_DAYS__/g, n(cfg.shipDays)).replace(/__RETURN_DAYS__/g, n(cfg.returnDays)) }); return true; }
    if (p === '/book/order') { if (!store) { sendNotFound(req, res); return true; } sendPrivate(req, res, 'order'); return true; }
    if (p === '/partners') { const open = joinOpen() || applyOpen(); if (!(open || viewer)) { res.writeHead(302, { ...SECURITY, Location: '/', 'Cache-Control': 'no-store' }); res.end(); return true; } sendPrivate(req, res, 'partners-apply', 200, { index: open }); return true; }
    if (p === '/partner') {
      const who = await whoOf(req);
      if (!who) { res.writeHead(303, { ...SECURITY, Location: '/login', 'Cache-Control': 'no-store' }); res.end(); return true; }
      if (who.role === 'admin') { res.writeHead(303, { ...SECURITY, Location: '/admin/partners', 'Cache-Control': 'no-store' }); res.end(); return true; }
      sendPrivate(req, res, 'partner'); return true;
    }
    return false;
  }

  // Daily: letters are deleted a set time after the box ships.
  if (store) {
    const sweep = async () => { try { const n = await store.purgeLetters(Date.now() - L.keepDaysAfterShipping * 86400e3); if (n) log('letters_purged', { count: n }); } catch (e) { log('letters_purge_error', { msg: e.message }); } };
    // A background pass that fails (the database restarting, say) is logged and tried again on the next tick; it never stops the server.
    const tick = () => flush().catch(e => log('outbox_flush_error', { msg: String(e.message).slice(0, 160) }));
    setTimeout(sweep, 30e3).unref(); setInterval(sweep, 86400e3).unref();
    setTimeout(tick, Math.min(10e3, FLUSH_MS)).unref(); setInterval(tick, FLUSH_MS).unref(); // owed emails: retried with backoff
    // A change saved through another server process (a deploy overlapping the old one, say) reaches this one within a minute.
    const refresh = () => applySettings().catch(e => log('settings_refresh_error', { msg: String(e.message).slice(0, 160) }));
    setInterval(refresh, SETTINGS_MS).unref();
  }
  const catalogueModifiedOn = () => {
    const today = todayInIndia();
    return mergedListingRows(site.book, listings).flatMap(row => elapsedListingDates(row, today)).sort().at(-1);
  };
  return { handle, engagement, getCatalogue, catalogueModifiedOn, roleOf, isPartner, join, joinOpen, applyOpen, shopOn, payReady, state: () => ({ visible: showcase(), join: joinOpen(), store: !!store, provider: PROVIDER, payments: payReady, mode: MODE, webhook: !!HOOK, on: shopOn() }) };
}
