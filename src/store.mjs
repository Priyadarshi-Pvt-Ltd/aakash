// Durable data for the shop and the partner programme, kept in PostgreSQL (the "pg" driver, the site's only runtime
// dependency). Production uses the Railway Postgres service through DATABASE_URL; without it the shop stays off.
// Money is always stored as whole paise (integers). Times are milliseconds since the epoch.
// Every method returns a promise. store.tx(async t => ...) runs the callback in one transaction; inside it, use t, which
// has the same methods plus t.lock(name) for "one at a time" sections (stock checks, edition numbers).

const SCHEMA = `
CREATE TABLE IF NOT EXISTS orders (
  id TEXT PRIMARY KEY, access TEXT NOT NULL, created_at BIGINT NOT NULL, updated_at BIGINT NOT NULL,
  status TEXT NOT NULL, product TEXT NOT NULL, qty INTEGER NOT NULL,
  unit_paise BIGINT NOT NULL, subtotal_paise BIGINT NOT NULL, discount_paise BIGINT NOT NULL DEFAULT 0,
  shipping_paise BIGINT NOT NULL DEFAULT 0, total_paise BIGINT NOT NULL,
  coupon TEXT, partner_id BIGINT, commission_paise BIGINT NOT NULL DEFAULT 0,
  name TEXT NOT NULL, email TEXT NOT NULL, phone TEXT NOT NULL,
  addr1 TEXT NOT NULL, addr2 TEXT, city TEXT NOT NULL, state TEXT NOT NULL, pincode TEXT NOT NULL, country TEXT NOT NULL,
  rzp_order TEXT UNIQUE, rzp_payment TEXT, paid_at BIGINT, packed_at BIGINT, shipped_at BIGINT, delivered_at BIGINT, cancelled_at BIGINT,
  courier TEXT, tracking TEXT, edition_no INTEGER, note TEXT, mode TEXT NOT NULL DEFAULT 'test'
);
CREATE TABLE IF NOT EXISTS letters (
  order_id TEXT PRIMARY KEY REFERENCES orders(id), mode TEXT NOT NULL, body TEXT, send_copy SMALLINT NOT NULL DEFAULT 0,
  updated_at BIGINT NOT NULL, copy_sent_at BIGINT, purged_at BIGINT
);
CREATE TABLE IF NOT EXISTS partners (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY, email TEXT NOT NULL UNIQUE, name TEXT NOT NULL, handle TEXT, active SMALLINT NOT NULL DEFAULT 1,
  discount_pct INTEGER NOT NULL, commission_pct INTEGER NOT NULL, max_codes INTEGER NOT NULL DEFAULT 3, created_at BIGINT NOT NULL
);
CREATE TABLE IF NOT EXISTS partner_payout_details (
  partner_id BIGINT PRIMARY KEY REFERENCES partners(id) ON DELETE CASCADE, encrypted_details TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS coupons (
  code TEXT PRIMARY KEY, partner_id BIGINT REFERENCES partners(id), pct INTEGER NOT NULL, active SMALLINT NOT NULL DEFAULT 1,
  max_uses INTEGER, expires_at BIGINT, created_at BIGINT NOT NULL
);
CREATE TABLE IF NOT EXISTS clicks (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY, partner_id BIGINT NOT NULL, code TEXT NOT NULL, day TEXT NOT NULL, visitor TEXT NOT NULL, at BIGINT NOT NULL,
  UNIQUE (code, day, visitor)
);
-- Engagement carries no payment value or customer identifiers.
CREATE TABLE IF NOT EXISTS partner_events (
  partner_id BIGINT NOT NULL REFERENCES partners(id), event TEXT NOT NULL,
  hits BIGINT NOT NULL DEFAULT 1, PRIMARY KEY (partner_id, event)
);
-- Publisher reports are independent of the direct checkout's sandbox/live switch.
CREATE TABLE IF NOT EXISTS retail_sales (
  retailer TEXT NOT NULL, reference_hash TEXT NOT NULL, partner_id BIGINT NOT NULL REFERENCES partners(id),
  code TEXT NOT NULL, units INTEGER NOT NULL, net_paise BIGINT NOT NULL, commission_paise BIGINT NOT NULL,
  at BIGINT NOT NULL, reversed_at BIGINT, PRIMARY KEY (retailer, reference_hash)
);
CREATE INDEX IF NOT EXISTS retail_partner ON retail_sales(partner_id);
CREATE TABLE IF NOT EXISTS payouts (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY, partner_id BIGINT NOT NULL REFERENCES partners(id), amount_paise BIGINT NOT NULL, note TEXT, at BIGINT NOT NULL,
  mode TEXT NOT NULL DEFAULT 'test'
);
CREATE TABLE IF NOT EXISTS applications (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL, handles TEXT NOT NULL, audience TEXT, message TEXT,
  status TEXT NOT NULL DEFAULT 'new', at BIGINT NOT NULL
);
-- Emails owed for an order. Recorded in the same transaction as the change that owes them, sent and retried separately,
-- always with the same idempotency key, so a failed send is never lost and never sent twice.
CREATE TABLE IF NOT EXISTS outbox (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY, order_id TEXT NOT NULL, kind TEXT NOT NULL, created_at BIGINT NOT NULL, next_at BIGINT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0, sent_at BIGINT, last_status INTEGER, UNIQUE (order_id, kind)
);
-- Switches and prices the author sets from the admin; they override content/shop.json.
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at BIGINT NOT NULL);
CREATE TABLE IF NOT EXISTS order_log (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY, order_id TEXT NOT NULL, at BIGINT NOT NULL, kind TEXT NOT NULL, detail TEXT
);
-- Sign-in: one row per address that has set a password (admins and partners). Only a scrypt hash is kept, never the password.
-- pass_changed_at signs out every session made before it (a reset ends sessions on other devices).
CREATE TABLE IF NOT EXISTS accounts (email TEXT PRIMARY KEY, pass_hash TEXT NOT NULL, pass_changed_at BIGINT NOT NULL, created_at BIGINT NOT NULL);
-- One-time codes emailed to prove an address: to set or reset a password, or to join the partner programme. Only an HMAC of
-- the code is kept; a code lasts minutes, allows a few tries, and is deleted once used. data: the join form (name, handle).
-- id: this issuance; a code is consumed only as the issuance that was checked, so a newer code with the same digits is never used up by mistake.
CREATE TABLE IF NOT EXISTS auth_codes (email TEXT PRIMARY KEY, id TEXT NOT NULL, purpose TEXT NOT NULL, code_hash TEXT NOT NULL, data TEXT, expires_at BIGINT NOT NULL, attempts INTEGER NOT NULL DEFAULT 0, created_at BIGINT NOT NULL);
CREATE INDEX IF NOT EXISTS orders_status ON orders(mode, status, product);
CREATE INDEX IF NOT EXISTS orders_partner ON orders(partner_id);
CREATE INDEX IF NOT EXISTS order_log_order ON order_log(order_id);
-- Two paid orders can never hold the same edition number, whatever happens at the same moment.
CREATE UNIQUE INDEX IF NOT EXISTS orders_edition ON orders(mode, product, edition_no) WHERE edition_no IS NOT NULL;
-- Which payment provider an order was made with ('razorpay' or 'stripe'). rzp_order / rzp_payment hold that provider's
-- references (a Razorpay order and payment, or a Stripe Checkout Session and PaymentIntent); the names are historical.
ALTER TABLE orders ADD COLUMN IF NOT EXISTS provider TEXT;
`;

const sleep = ms => new Promise(r => setTimeout(r, ms));
const COUNTED = `('paid','packed','shipped','delivered')`;

export async function openStore({ url, schema, log = () => {}, retryDelays = [0, 2000, 5000, 10000], prepareMs = 15000, queryMs = 20000 }) {
  if (!url) { log('store', { state: 'off', reason: 'DATABASE_URL not set' }); return null; }
  // Loaded only when there is a database to talk to, so a missing driver can never stop the site itself from starting.
  let pg; try { pg = (await import('pg')).default; } catch { log('store_unavailable', { reason: 'driver_missing' }); return null; }
  // Counts and sums come back from Postgres as 64-bit integers or decimals (text); every one of ours is far below 2^53.
  const types = { getTypeParser: (oid, format) => oid === 20 || oid === 1700 ? Number : pg.types.getTypeParser(oid, format) };
  if (schema && !/^[a-z_][a-z0-9_]{0,40}$/.test(schema)) { log('store_unavailable', { reason: 'bad_schema' }); return null; }
  const clean = e => { let m = String(e && e.message || e); try { const u = new URL(url); for (const s of [url, u.password && decodeURIComponent(u.password), u.password]) if (s) m = m.split(s).join('[hidden]'); } catch {} return m.slice(0, 160); };
  const lockKey = 'ap-schema|' + (schema || 'public');
  // A slow or unreachable database must never take the public site down: after a few tries the shop just stays off.
  // Every step is bounded twice: by the server (statement_timeout, which also ends a wait for the schema lock) and by the client
  // (query_timeout), so a database that accepts the connection but never answers cannot hold the site's start-up.
  const prepare = async () => {
    const c = new pg.Client({ connectionString: url, connectionTimeoutMillis: 4000, statement_timeout: prepareMs, query_timeout: prepareMs + 3000, types });
    c.on('error', () => {}); // a connection dropped mid-way surfaces through the query; the retry loop handles it
    await c.connect();
    try {
      await c.query('SELECT pg_advisory_lock(hashtext($1))', [lockKey]); // two servers starting together do not race to create the tables
      try {
        if (schema) { await c.query(`CREATE SCHEMA IF NOT EXISTS ${schema}`); await c.query(`SET search_path TO ${schema}`); }
        await c.query(SCHEMA);
      } finally { await c.query('SELECT pg_advisory_unlock(hashtext($1))', [lockKey]).catch(() => {}); }
    } finally { await Promise.race([c.end().catch(() => {}), sleep(1500)]); } // never wait on a stuck socket to close
  };
  let pool = null, last = null;
  for (const [i, wait] of retryDelays.entries()) {
    if (wait) await sleep(wait);
    try {
      await prepare();
      pool = new pg.Pool({ connectionString: url, max: 10, idleTimeoutMillis: 30000, connectionTimeoutMillis: 5000, statement_timeout: 15000, query_timeout: queryMs, idle_in_transaction_session_timeout: 30000, types, // query_timeout: the client gives up on a connection that stops answering
        ...(schema ? { options: `-c search_path=${schema}` } : {}) });
      pool.on('error', e => log('store_error', { code: e.code || null })); // an idle connection dropped by the server: the pool replaces it
      await pool.query('SELECT 1 FROM orders LIMIT 1'); await pool.query('SELECT key FROM settings LIMIT 1'); // the first reads the shop makes, inside the bounded retry
      break;
    } catch (e) {
      last = e;
      if (pool) { await Promise.race([pool.end().catch(() => {}), sleep(1500)]); pool = null; }
      log('store_connect_retry', { attempt: i + 1, of: retryDelays.length, code: e.code || null });
    }
  }
  if (!pool) { log('store_unavailable', { reason: 'connect_failed', code: last && last.code || null, msg: clean(last) }); return null; }
  log('store', { state: 'ready', schema: schema || 'public' });

  // Orders made with test keys (Razorpay or Stripe) never count against live stock, numbering, coupon limits or commission.
  let mode = 'test';
  // Postgres refuses text containing a NUL character; an id or code like that simply matches nothing.
  const plain = v => typeof v === 'string' && !v.includes('\0');
  function build(run, inTx) {
    const one = async (sql, p) => (await run(sql, p)).rows[0];
    const all = async (sql, p) => (await run(sql, p)).rows;
    const count = async (sql, p) => (await run(sql, p)).rowCount;
    const self = {
      pool, q: run,
      // One transaction. Inside one already, the callback simply joins it.
      tx: inTx ? fn => fn(self) : async fn => {
        const c = await pool.connect(); let broken = false;
        try { await c.query('BEGIN'); const r = await fn(build((sql, p) => c.query(sql, p), true)); await c.query('COMMIT'); return r; }
        catch (e) { try { await c.query('ROLLBACK'); } catch { broken = true; } throw e; }
        finally { c.release(broken); }
      },
      // Only one transaction at a time may hold a given name; held until it ends. Used for checks that must not interleave.
      lock: name => run('SELECT pg_advisory_xact_lock(hashtext($1))', [name]),
      setMode: m => { mode = m === 'live' ? 'live' : 'test'; },
      mode: () => mode,
      // ---- orders ----
      insertOrder: o => run(`INSERT INTO orders (id, access, created_at, updated_at, status, product, qty, unit_paise, subtotal_paise, discount_paise, shipping_paise, total_paise,
        coupon, partner_id, commission_paise, name, email, phone, addr1, addr2, city, state, pincode, country, rzp_order, mode, provider)
        VALUES ($1, $2, $3, $3, 'pending', $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23, $24, $25)`,
        [o.id, o.access, o.now, o.product, o.qty, o.unit, o.subtotal, o.discount, o.shipping, o.total, o.coupon ?? null, o.partner_id ?? null, o.commission, o.name, o.email, o.phone,
          o.addr1, o.addr2 ?? null, o.city, o.state, o.pincode, o.country, o.rzp_order ?? null, mode, o.provider ?? null]),
      setRzpOrder: (id, rzp) => run('UPDATE orders SET rzp_order = $1, updated_at = $2 WHERE id = $3', [rzp, Date.now(), id]),
      order: async id => plain(id) ? one('SELECT * FROM orders WHERE id = $1', [id]) : undefined,
      orderForUpdate: async id => plain(id) ? one('SELECT * FROM orders WHERE id = $1 FOR UPDATE', [id]) : undefined,
      orderByRzp: async rzp => plain(rzp) ? one('SELECT * FROM orders WHERE rzp_order = $1', [rzp]) : undefined,
      orders: ({ status, product, limit = 500 } = {}) => all('SELECT * FROM orders WHERE ($1::text IS NULL OR status = $1) AND ($2::text IS NULL OR product = $2) ORDER BY created_at DESC LIMIT $3',
        [status || null, product || null, limit]),
      // Units that count against a limited edition: everything paid or in fulfilment, plus checkouts still within their hold.
      unitsTaken: async (product, holdSince) => (await one(`SELECT COALESCE(SUM(qty), 0) AS n FROM orders WHERE mode = $1 AND product = $2 AND (status IN ${COUNTED} OR (status = 'pending' AND created_at >= $3))`, [mode, product, holdSince])).n,
      unitsSold: async product => (await one(`SELECT COALESCE(SUM(qty), 0) AS n FROM orders WHERE mode = $1 AND product = $2 AND status IN ${COUNTED}`, [mode, product])).n,
      // `extra.from` is the status the caller checked the move against: if the order has changed since, nothing is written and the
      // answer is false (two admin requests at once cannot both apply). Without it the write is unconditional.
      setStatus: (id, status, extra = {}) => self.tx(async t => {
        const stamp = { packed: 'packed_at', shipped: 'shipped_at', delivered: 'delivered_at', cancelled: 'cancelled_at' }[status];
        const o = (await t.q('SELECT status, edition_no FROM orders WHERE id = $1 FOR UPDATE', [id])).rows[0];
        if (!o || (extra.from !== undefined && o.status !== extra.from)) return false;
        // A cancelled box gives its number back, so reservations and numbering always count the same boxes.
        if (status === 'cancelled' && o.edition_no) { await t.q('UPDATE orders SET edition_no = NULL WHERE id = $1', [id]); await t.logOrder(id, 'number_released', '#' + o.edition_no); }
        await t.q(`UPDATE orders SET status = $2, updated_at = $3${stamp ? `, ${stamp} = COALESCE(${stamp}, $3)` : ''}, courier = COALESCE($4::text, courier), tracking = COALESCE($5::text, tracking), note = COALESCE($6::text, note) WHERE id = $1`,
          [id, status, Date.now(), extra.courier ?? null, extra.tracking ?? null, extra.note ?? null]);
        if (extra.notify) await t.queue(id, extra.notify);
        return true;
      }),
      logOrder: (orderId, kind, detail = '') => run('INSERT INTO order_log (order_id, at, kind, detail) VALUES ($1, $2, $3, $4)', [orderId, Date.now(), kind, String(detail).slice(0, 500)]),
      orderLog: orderId => all('SELECT at, kind, detail FROM order_log WHERE order_id = $1 ORDER BY id', [orderId]),
      couponUses: async (code, holdSince) => (await one(`SELECT COUNT(*) AS n FROM orders WHERE mode = $1 AND coupon = $2 AND (status IN ${COUNTED} OR (status = 'pending' AND created_at >= $3))`, [mode, code, holdSince])).n,
      // ---- settings ----
      settings: async () => Object.fromEntries((await all('SELECT key, value FROM settings')).map(r => { try { return [r.key, JSON.parse(r.value)]; } catch { return [r.key, null]; } })),
      setSetting: (key, value) => run('INSERT INTO settings (key, value, updated_at) VALUES ($1, $2, $3) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = EXCLUDED.updated_at', [key, JSON.stringify(value), Date.now()]),
      // ---- outbox ----
      queue: (orderId, kind) => run('INSERT INTO outbox (order_id, kind, created_at, next_at) VALUES ($1, $2, $3, $3) ON CONFLICT (order_id, kind) DO NOTHING', [orderId, kind, Date.now()]),
      // Never given up on: after the backoff reaches its cap, an unsent email is retried every few hours, and the admin
      // can retry it at once from the order.
      due: now => all('SELECT * FROM outbox WHERE sent_at IS NULL AND next_at <= $1 ORDER BY next_at, id LIMIT 20', [now]),
      // A review by the author ("Send now") clears the "sending" mark too, which is what lets a held email go out.
      retryNow: (orderId, kind) => count('UPDATE outbox SET next_at = $1, attempts = 0, last_status = CASE WHEN last_status = -1 THEN NULL ELSE last_status END WHERE order_id = $2 AND kind = $3 AND sent_at IS NULL', [Date.now(), orderId, kind]),
      // Marked just before a send (status -1, "sending"), and not due again for `holdMs`: a second pass or server cannot send it
      // at the same moment, and an email that was accepted but never recorded as sent is recognisable later.
      outboxClaim: (id, holdMs) => run('UPDATE outbox SET last_status = -1, next_at = $1 WHERE id = $2', [Date.now() + holdMs, id]),
      outboxSent: (id, status) => run('UPDATE outbox SET sent_at = $1, last_status = $2, attempts = attempts + 1 WHERE id = $3', [Date.now(), status, id]),
      outboxFailed: (id, status, attempts, base = 60e3) => run('UPDATE outbox SET attempts = attempts + 1, last_status = $1, next_at = $2 WHERE id = $3', [status, Date.now() + Math.min(6 * 3600e3, base * 2 ** Math.min(attempts, 20)), id]),
      outboxOf: orderId => all('SELECT kind, attempts, sent_at, last_status FROM outbox WHERE order_id = $1 ORDER BY id', [orderId]),
      // ---- letters ----
      letter: orderId => one('SELECT * FROM letters WHERE order_id = $1', [orderId]),
      // Saved only while the order is still paid. The share lock on the order row means a status change cannot slip in between the
      // check and the write (the change waits for this to finish, or this sees the new status); false means "no longer paid".
      saveLetter: (orderId, letterMode, body, sendCopy) => self.tx(async t => {
        const o = (await t.q('SELECT status FROM orders WHERE id = $1 FOR SHARE', [orderId])).rows[0];
        if (!o || o.status !== 'paid') return false;
        await t.q(`INSERT INTO letters (order_id, mode, body, send_copy, updated_at) VALUES ($1, $2, $3, $4, $5)
          ON CONFLICT (order_id) DO UPDATE SET mode = EXCLUDED.mode, body = EXCLUDED.body, send_copy = EXCLUDED.send_copy, updated_at = EXCLUDED.updated_at`, [orderId, letterMode, body, sendCopy ? 1 : 0, Date.now()]);
        return true;
      }),
      letterCopySent: orderId => run('UPDATE letters SET copy_sent_at = $1 WHERE order_id = $2', [Date.now(), orderId]),
      // Letters are kept only as long as they are needed to pack the box, plus a grace period.
      purgeLetters: olderThan => count(`UPDATE letters SET body = NULL, purged_at = $1 WHERE purged_at IS NULL AND body IS NOT NULL AND order_id IN
        (SELECT id FROM orders WHERE (shipped_at IS NOT NULL AND shipped_at < $2) OR (cancelled_at IS NOT NULL AND cancelled_at < $2))`, [Date.now(), olderThan]),
      // ---- partners and coupons ----
      // sign-in
      account: async email => plain(email) ? one('SELECT * FROM accounts WHERE email = $1', [email]) : undefined,
      passChanges: () => all('SELECT email, pass_changed_at FROM accounts'),
      // Replaces the address's code with a new issuance and returns the one it replaced (to put back if the new email is refused).
      putCode: (email, purpose, hash, data, expiresAt, id) => self.tx(async t => {
        const prev = (await t.q('SELECT * FROM auth_codes WHERE email = $1 FOR UPDATE', [email])).rows[0] || null;
        await t.q('INSERT INTO auth_codes (email, id, purpose, code_hash, data, expires_at, attempts, created_at) VALUES ($1, $2, $3, $4, $5, $6, 0, $7) ON CONFLICT (email) DO UPDATE SET id = EXCLUDED.id, purpose = EXCLUDED.purpose, code_hash = EXCLUDED.code_hash, data = EXCLUDED.data, expires_at = EXCLUDED.expires_at, attempts = 0, created_at = EXCLUDED.created_at',
          [email, id, purpose, hash, data === undefined || data === null ? null : JSON.stringify(data), expiresAt, Date.now()]);
        return prev;
      }),
      // Puts back the replaced code, but only while the new issuance is still the current one (a later code always wins).
      restoreCode: (email, id, prev) => prev
        ? run('UPDATE auth_codes SET id = $3, purpose = $4, code_hash = $5, data = $6, expires_at = $7, attempts = $8, created_at = $9 WHERE email = $1 AND id = $2', [email, id, prev.id, prev.purpose, prev.code_hash, prev.data, prev.expires_at, prev.attempts, prev.created_at])
        : run('DELETE FROM auth_codes WHERE email = $1 AND id = $2', [email, id]),
      // Counts the try before the code is compared, in one statement: concurrent guesses cannot get more tries than allowed.
      takeCodeTry: async (email, maxTries, now) => plain(email) ? one('UPDATE auth_codes SET attempts = attempts + 1 WHERE email = $1 AND expires_at > $2 AND attempts < $3 RETURNING *', [email, now, maxTries]) : undefined,
      // Uses up the checked issuance (still unexpired) and saves the new password in one transaction: a failed write leaves the
      // code usable, and two requests with the same code can't both set a password.
      usePasswordCode: (email, id, now, hash, at) => self.tx(async t => {
        if ((await t.q('DELETE FROM auth_codes WHERE email = $1 AND id = $2 AND expires_at > $3', [email, id, now])).rowCount !== 1) return false;
        await t.q('INSERT INTO accounts (email, pass_hash, pass_changed_at, created_at) VALUES ($1, $2, $3, $3) ON CONFLICT (email) DO UPDATE SET pass_hash = EXCLUDED.pass_hash, pass_changed_at = EXCLUDED.pass_changed_at', [email, hash, at]);
        return true;
      }),
      dropExpiredCodes: now => run('DELETE FROM auth_codes WHERE expires_at < $1', [now]),
      partner: id => one('SELECT * FROM partners WHERE id = $1', [id]),
      partnerByEmail: async email => plain(email) ? one('SELECT * FROM partners WHERE email = $1', [email]) : undefined,
      activePartners: async () => (await one('SELECT COUNT(*) AS n FROM partners WHERE active = 1')).n,
      approveApplication: (id, email) => count("UPDATE applications SET status = 'approved' WHERE id = $1 AND email = $2 AND status = 'new'", [id, email]),
      partners: () => all('SELECT * FROM partners ORDER BY created_at DESC'),
      payoutDetails: async id => (await one('SELECT encrypted_details FROM partner_payout_details WHERE partner_id = $1', [id]))?.encrypted_details,
      savePayoutDetails: (id, encrypted) => run(`INSERT INTO partner_payout_details (partner_id, encrypted_details) VALUES ($1, $2)
        ON CONFLICT (partner_id) DO UPDATE SET encrypted_details = EXCLUDED.encrypted_details`, [id, encrypted]),
      insertPartner: async p => (await one('INSERT INTO partners (email, name, handle, active, discount_pct, commission_pct, max_codes, created_at) VALUES ($1, $2, $3, 1, $4, $5, $6, $7) RETURNING id',
        [p.email, p.name, p.handle ?? null, p.discount_pct, p.commission_pct, p.max_codes, Date.now()])).id,
      updatePartner: (id, p) => run(`UPDATE partners SET name = COALESCE($2::text, name), handle = COALESCE($3::text, handle), active = COALESCE($4::smallint, active),
        discount_pct = COALESCE($5::integer, discount_pct), commission_pct = COALESCE($6::integer, commission_pct), max_codes = COALESCE($7::integer, max_codes) WHERE id = $1`,
        [id, p.name ?? null, p.handle ?? null, p.active ?? null, p.discount_pct ?? null, p.commission_pct ?? null, p.max_codes ?? null]),
      coupon: async code => plain(code) ? one('SELECT * FROM coupons WHERE code = $1', [code]) : undefined,
      coupons: () => all('SELECT * FROM coupons ORDER BY created_at DESC'),
      couponsOf: partnerId => all('SELECT * FROM coupons WHERE partner_id = $1 ORDER BY created_at', [partnerId]),
      insertCoupon: c => run('INSERT INTO coupons (code, partner_id, pct, active, max_uses, expires_at, created_at) VALUES ($1, $2, $3, 1, $4, $5, $6)',
        [c.code, c.partner_id ?? null, c.pct, c.max_uses ?? null, c.expires_at ?? null, Date.now()]),
      setCouponActive: (code, active) => run('UPDATE coupons SET active = $1 WHERE code = $2', [active ? 1 : 0, code]),
      addClick: (partnerId, code, day, visitor) => count('INSERT INTO clicks (partner_id, code, day, visitor, at) VALUES ($1, $2, $3, $4, $5) ON CONFLICT (code, day, visitor) DO NOTHING', [partnerId, code, day, visitor, Date.now()]),
      countEngagement: (code, event) => run(`INSERT INTO partner_events (partner_id, event)
        SELECT p.id, $2 FROM coupons c JOIN partners p ON p.id = c.partner_id
        WHERE c.code = $1 AND c.active = 1 AND p.active = 1
        ON CONFLICT (partner_id, event) DO UPDATE SET hits = partner_events.hits + 1`, [code, event]),
      engagement: async id => Object.fromEntries((await all('SELECT event, hits FROM partner_events WHERE partner_id = $1', [id])).map(r => [r.event, r.hits])),
      retailSale: (retailer, hash) => one('SELECT * FROM retail_sales WHERE retailer = $1 AND reference_hash = $2', [retailer, hash]),
      addRetailSale: r => run(`INSERT INTO retail_sales (retailer, reference_hash, partner_id, code, units, net_paise, commission_paise, at)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`, [r.retailer, r.hash, r.partner, r.code, r.units, r.net, r.commission, Date.now()]),
      reverseRetailSale: (retailer, hash) => run('UPDATE retail_sales SET reversed_at = $3 WHERE retailer = $1 AND reference_hash = $2 AND reversed_at IS NULL', [retailer, hash, Date.now()]),
      retailSummary: async id => {
        const [sales, paid, history] = await Promise.all([
          one('SELECT COALESCE(SUM(units),0) AS units, COALESCE(SUM(commission_paise),0) AS earned FROM retail_sales WHERE partner_id = $1 AND reversed_at IS NULL', [id]),
          one("SELECT COALESCE(SUM(amount_paise),0) AS total FROM payouts WHERE partner_id = $1 AND mode = 'retail'", [id]),
          all('SELECT retailer, code, units, commission_paise, at, reversed_at FROM retail_sales WHERE partner_id = $1 ORDER BY at DESC LIMIT 50', [id])
        ]);
        return { ...sales, paid: paid.total, balance: sales.earned - paid.total, history };
      },
      partnerStats: async id => {
        const [clicks, o, paid] = await Promise.all([
          one('SELECT COUNT(*) AS n FROM clicks WHERE partner_id = $1', [id]),
          one(`SELECT COUNT(*) AS orders, COALESCE(SUM(qty),0) AS units, COALESCE(SUM(subtotal_paise - discount_paise),0) AS sales,
            COALESCE(SUM(commission_paise),0) AS commission,
            COALESCE(SUM(CASE WHEN status = 'delivered' THEN commission_paise ELSE 0 END),0) AS payable
            FROM orders WHERE mode = $1 AND partner_id = $2 AND status IN ${COUNTED}`, [mode, id]),
          one('SELECT COALESCE(SUM(amount_paise),0) AS n FROM payouts WHERE partner_id = $1 AND mode = $2', [id, mode])]);
        return { clicks: clicks.n, ...o, paid_out: paid.n, balance: o.payable - paid.n };
      },
      partnerOrders: id => all(`SELECT id, created_at, status, product, qty, subtotal_paise - discount_paise AS sales_paise, commission_paise, coupon
        FROM orders WHERE mode = $1 AND partner_id = $2 AND status IN ('paid','packed','shipped','delivered','cancelled') ORDER BY created_at DESC LIMIT 200`, [mode, id]),
      addPayout: (partnerId, amount, note, ledger = mode) => run('INSERT INTO payouts (partner_id, amount_paise, note, at, mode) VALUES ($1, $2, $3, $4, $5)', [partnerId, amount, note, Date.now(), ledger]),
      payouts: partnerId => all('SELECT amount_paise, note, at, mode FROM payouts WHERE partner_id = $1 AND mode IN ($2, $3) ORDER BY at DESC', [partnerId, mode, 'retail']),
      // ---- applications ----
      insertApplication: async a => (await one('INSERT INTO applications (name, email, handles, audience, message, at) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id',
        [a.name, a.email, a.handles, a.audience ?? null, a.message ?? null, Date.now()])).id,
      applications: () => all('SELECT * FROM applications ORDER BY at DESC LIMIT 300'),
      application: id => one('SELECT * FROM applications WHERE id = $1', [id]),
      setApplication: (id, status) => count("UPDATE applications SET status = $1 WHERE id = $2 AND status <> 'approved'", [status, id]),
      // Marks an order paid exactly once; numbers limited editions in the order they were paid. limit: the edition size when
      // the product is numbered. A payment beyond it is kept, unnumbered, for the author to review.
      markPaid: (id, payment, limit) => self.tx(async t => {
        const o = await one2(t, 'SELECT * FROM orders WHERE id = $1 FOR UPDATE', [id]); // a second payment signal for the same order waits here, then sees it paid
        if (!o || o.status !== 'pending' && o.status !== 'cancelled' || o.paid_at) return { changed: false, order: o };
        let edition = null, over = false;
        if (limit) {
          await t.lock(`edition|${o.mode}|${o.product}`); // numbers are handed out one payment at a time
          const used = new Set((await t.q('SELECT edition_no AS n FROM orders WHERE mode = $1 AND product = $2 AND edition_no IS NOT NULL', [o.mode, o.product])).rows.map(r => r.n));
          for (let n = 1; n <= limit; n++) if (!used.has(n)) { edition = n; break; }
          over = edition === null;
        }
        const now = Date.now();
        await t.q(`UPDATE orders SET status = 'paid', paid_at = $2, updated_at = $2, rzp_payment = $3, edition_no = $4, cancelled_at = NULL WHERE id = $1`, [id, now, payment, edition]);
        await t.logOrder(id, 'paid', payment);
        if (over) await t.logOrder(id, 'oversold', 'paid after the edition filled: refund or fulfil');
        await t.queue(id, 'paid_buyer'); await t.queue(id, 'paid_alert');
        return { changed: true, over, order: await t.order(id) };
      }),
      close: () => pool.end()
    };
    return self;
  }
  const one2 = async (t, sql, p) => (await t.q(sql, p)).rows[0];
  return build((sql, p) => pool.query(sql, p), false);
}
