/* ---------- Railway keys: which are set, and does each one work ----------
   The single list of every key and secret the site reads from Railway. /admin/settings → "Keys in Railway" shows it:
   whether each variable is set and, for a key that belongs to an outside service, the HTTP status that service returns
   to a harmless read-only request made with it (200 means the key works).

   RULE: any new key or secret added to the site gets an entry here in the same pull request, with a read-only check when
   its service has one (see docs/OPERATIONS.md, "Keys in Railway"). A check never sends email, never charges, never
   creates or changes anything, and its result never contains a key, a secret or a raw response body. */

const TIMEOUT = 8000;
// Same rule as the shop: https only, except a local test server on this machine.
const safeBase = u => /^https:\/\/[^/]/i.test(u) || /^http:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?(\/|$)/i.test(u);

// One request, bounded in time. Returns only the HTTP status and the parsed JSON (never shown as is).
async function probe(url, init) {
  try {
    const r = await fetch(url, { ...init, redirect: 'error', signal: AbortSignal.timeout(TIMEOUT) }); // never follow a redirect with a key
    let data = null; try { data = await r.json(); } catch {}
    return { http: r.status, data };
  } catch (e) { return { http: 0, data: null, error: e.name === 'TimeoutError' ? 'timed out' : 'could not connect' }; }
}
const reach = p => p.http ? `answered HTTP ${p.http}` : p.error;

export function keyRegistry({ env, storeReady }) {
  const v = k => env(k) || '';
  // A key is only ever sent to an https address (or a local test server), never to a plain-http one.
  const base = (k, d) => { const b = v(k) || d; return safeBase(b) ? b : ''; };
  const stripe = (key, live) => async () => {
    const k = v(key), api = base('STRIPE_API_BASE', 'https://api.stripe.com');
    if (!api) return { ok: false, http: null, detail: 'STRIPE_API_BASE is not an https:// address.' };
    if (/^(sk|rk)_live_/.test(k) !== live) return { ok: false, http: null, detail: live ? 'This is a sandbox key; the live slot needs sk_live_ or rk_live_.' : 'This is a live key; the sandbox slot needs sk_test_ or rk_test_.' };
    const p = await probe(api + '/v1/checkout/sessions?limit=1', { headers: { Authorization: 'Bearer ' + k } });
    return { ok: p.http === 200, http: p.http || null, detail: p.http === 200 ? 'Stripe accepts the key (it can read Checkout Sessions).' : p.http === 401 ? 'Stripe rejects the key: it is wrong or was deleted.' : p.http === 403 ? 'Stripe accepts the key, but it lacks Checkout Sessions access.' : 'Stripe ' + reach(p) + '.' };
  };
  const noApi = why => ({ check: null, note: why });
  return [
    { id: 'database', label: 'Database (Railway Postgres)', vars: ['DATABASE_URL'],
      check: async () => (await storeReady()) ? { ok: true, http: null, detail: 'Connected; the site can read its tables.' } : { ok: false, http: null, detail: 'The site can’t read the database right now.' } },
    { id: 'kit', label: 'Kit (newsletter)', vars: ['KIT_API_KEY'],
      check: async () => { const api = base('KIT_API_BASE', 'https://api.kit.com/v4'); if (!api) return { ok: false, http: null, detail: 'KIT_API_BASE is not an https:// address.' };
        const p = await probe(api + '/account', { headers: { 'X-Kit-Api-Key': v('KIT_API_KEY'), Accept: 'application/json' } });
        return { ok: p.http === 200, http: p.http || null, detail: p.http === 200 ? 'Kit accepts the key.' : p.http === 401 ? 'Kit rejects the key.' : 'Kit ' + reach(p) + '.' }; } },
    { id: 'resend', label: 'Resend (email)', vars: ['RESEND_API_KEY'], alt: { RESEND_API_KEY: 'RESEND_API' },
      check: async () => { const api = base('RESEND_API_BASE', 'https://api.resend.com'); if (!api) return { ok: false, http: null, detail: 'RESEND_API_BASE is not an https:// address.' };
        const p = await probe(api + '/domains', { headers: { Authorization: 'Bearer ' + (v('RESEND_API_KEY') || v('RESEND_API')) } });
        // A sending-only key may not list domains: Resend says so with 401 "restricted_api_key", which still proves the key is real.
        const sendOnly = p.http === 401 && p.data?.name === 'restricted_api_key';
        return { ok: p.http === 200 || sendOnly, http: p.http || null, detail: p.http === 200 ? 'Resend accepts the key.' : sendOnly ? 'Resend accepts the key (a sending-only key, which can’t list domains). No email was sent.' : p.http === 401 || p.http === 403 ? 'Resend rejects the key.' : 'Resend ' + reach(p) + '.' }; } },
    { id: 'turnstile', label: 'Cloudflare Turnstile (bot check)', vars: ['TURNSTILE_SECRET'],
      check: async () => { const url = base('TURNSTILE_VERIFY_URL', 'https://challenges.cloudflare.com/turnstile/v0/siteverify'); if (!url) return { ok: false, http: null, detail: 'TURNSTILE_VERIFY_URL is not an https:// address.' };
        const p = await probe(url, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ secret: v('TURNSTILE_SECRET'), response: 'XXXX.DUMMY.TOKEN.XXXX' }) });
        // A made-up token: a real secret gets "invalid-input-response" (the token is wrong), a wrong one "invalid-input-secret".
        const codes = p.data?.['error-codes'] || [];
        const ok = p.http === 200 && codes.includes('invalid-input-response') && !codes.includes('invalid-input-secret');
        return { ok, http: p.http || null, detail: ok ? 'Cloudflare accepts the secret.' : codes.includes('invalid-input-secret') ? 'Cloudflare rejects the secret.' : 'Cloudflare ' + reach(p) + '.' }; } },
    { id: 'stripe-test', label: 'Stripe sandbox key', vars: ['STRIPE_TEST_SECRET_KEY'], check: stripe('STRIPE_TEST_SECRET_KEY', false) },
    { id: 'stripe-live', label: 'Stripe live key', vars: ['STRIPE_SECRET_KEY'], check: stripe('STRIPE_SECRET_KEY', true) },
    { id: 'razorpay', label: 'Razorpay keys', vars: ['RAZORPAY_KEY_ID', 'RAZORPAY_KEY_SECRET'],
      check: async () => { const api = base('RAZORPAY_API_BASE', 'https://api.razorpay.com');
        if (!api) return { ok: false, http: null, detail: 'RAZORPAY_API_BASE is not an https:// address.' };
        const p = await probe(api + '/v1/orders?count=1', { headers: { Authorization: 'Basic ' + Buffer.from(v('RAZORPAY_KEY_ID') + ':' + v('RAZORPAY_KEY_SECRET')).toString('base64') } });
        return { ok: p.http === 200, http: p.http || null, detail: p.http === 200 ? 'Razorpay accepts the keys.' : p.http === 401 ? 'Razorpay rejects the key ID or secret.' : 'Razorpay ' + reach(p) + '.' }; } },
    { id: 'stripe-test-hook', label: 'Stripe sandbox webhook secret', vars: ['STRIPE_TEST_WEBHOOK_SECRET'], ...noApi('Stripe has no way to check it directly: the payment smoke test checks it with a real signed webhook.') },
    { id: 'stripe-live-hook', label: 'Stripe live webhook secret', vars: ['STRIPE_WEBHOOK_SECRET'], ...noApi('Checked by the payment smoke test with a real signed webhook.') },
    { id: 'razorpay-hook', label: 'Razorpay webhook secret', vars: ['RAZORPAY_WEBHOOK_SECRET'], ...noApi('Checked when Razorpay sends its first webhook (the test order).') },
    { id: 'auth', label: 'Sign-in secret', vars: ['AUTH_SECRET'], ...noApi('Used only inside the site to sign sessions; it must be at least 32 characters.'),
      local: () => v('AUTH_SECRET').length >= 32 ? { ok: true, detail: 'Set and long enough.' } : { ok: false, detail: 'Shorter than 32 characters: sign-in stays off.' } },
    { id: 'partner-payout', label: 'Partner payout details key', vars: ['PARTNER_PAYOUT_KEY'], ...noApi('Encrypts partner payout details in Postgres.'),
      local: () => /^[a-f0-9]{64}$/i.test(v('PARTNER_PAYOUT_KEY')) ? { ok: true, detail: 'Valid key format.' } : { ok: false, detail: 'Expected 64 hexadecimal characters. Payout setup stays off.' } },
    { id: 'prefs', label: 'Newsletter link secret', vars: ['PREFS_SECRET'], ...noApi('Used only inside the site to sign newsletter links (it falls back to the Kit key when not set).') }
  ];
}

// The list as shown before anything is checked: which variables are set. Never a value.
export const keyView = (reg, env) => reg.map(k => {
  const have = Object.fromEntries(k.vars.map(n => [n, !!(env(n) || (k.alt?.[n] && env(k.alt[n])))]));
  return { id: k.id, label: k.label, vars: k.vars, have, set: k.vars.every(n => have[n]), checkable: !!k.check, note: k.note || null };
});

// Runs every check whose variables are all set, in parallel. Unset keys are reported as not set, not as failures.
export async function checkKeys(reg, env) {
  const view = keyView(reg, env);
  const results = await Promise.all(reg.map(async (k, i) => {
    const base = view[i];
    if (!base.set) return { ...base, state: 'not_set', http: null, detail: 'Not set in Railway.' };
    if (k.local) { const r = k.local(); return { ...base, state: r.ok ? 'ok' : 'failed', http: null, detail: r.detail }; }
    if (!k.check) return { ...base, state: 'set', http: null, detail: 'Set. ' + k.note };
    try { const r = await k.check(); return { ...base, state: r.ok ? 'ok' : 'failed', http: r.http ?? null, detail: r.detail }; }
    catch { return { ...base, state: 'failed', http: null, detail: 'The check could not run.' }; }
  }));
  return { at: Date.now(), keys: results };
}
