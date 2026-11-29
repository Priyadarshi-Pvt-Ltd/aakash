// Durable data for the shop and the partner programme: one SQLite file (node:sqlite, built into Node 22, no dependencies).
// Production keeps it on a Railway volume (DATA_DIR). Without DATA_DIR, development and tests use an in-memory database,
// and production keeps the shop switched off.
// Money is always stored as whole paise (integers). Times are milliseconds since the epoch.
import fs from 'node:fs';
import path from 'node:path';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS orders (
  id TEXT PRIMARY KEY, access TEXT NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
  status TEXT NOT NULL, product TEXT NOT NULL, qty INTEGER NOT NULL,
  unit_paise INTEGER NOT NULL, subtotal_paise INTEGER NOT NULL, discount_paise INTEGER NOT NULL DEFAULT 0,
  shipping_paise INTEGER NOT NULL DEFAULT 0, total_paise INTEGER NOT NULL,
  coupon TEXT, partner_id INTEGER, commission_paise INTEGER NOT NULL DEFAULT 0,
  name TEXT NOT NULL, email TEXT NOT NULL, phone TEXT NOT NULL,
  addr1 TEXT NOT NULL, addr2 TEXT, city TEXT NOT NULL, state TEXT NOT NULL, pincode TEXT NOT NULL, country TEXT NOT NULL,
  rzp_order TEXT UNIQUE, rzp_payment TEXT, paid_at INTEGER, packed_at INTEGER, shipped_at INTEGER, delivered_at INTEGER, cancelled_at INTEGER,
  courier TEXT, tracking TEXT, edition_no INTEGER, note TEXT
);
CREATE INDEX IF NOT EXISTS orders_status ON orders(status, product);
CREATE INDEX IF NOT EXISTS orders_partner ON orders(partner_id);
CREATE TABLE IF NOT EXISTS letters (
  order_id TEXT PRIMARY KEY REFERENCES orders(id), mode TEXT NOT NULL, body TEXT, send_copy INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL, copy_sent_at INTEGER, purged_at INTEGER
);
CREATE TABLE IF NOT EXISTS partners (
  id INTEGER PRIMARY KEY, email TEXT NOT NULL UNIQUE, name TEXT NOT NULL, handle TEXT, active INTEGER NOT NULL DEFAULT 1,
  discount_pct INTEGER NOT NULL, commission_pct INTEGER NOT NULL, max_codes INTEGER NOT NULL DEFAULT 3, created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS coupons (
  code TEXT PRIMARY KEY, partner_id INTEGER REFERENCES partners(id), pct INTEGER NOT NULL, active INTEGER NOT NULL DEFAULT 1,
  max_uses INTEGER, expires_at INTEGER, created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS clicks (
  id INTEGER PRIMARY KEY, partner_id INTEGER NOT NULL, code TEXT NOT NULL, day TEXT NOT NULL, visitor TEXT NOT NULL, at INTEGER NOT NULL,
  UNIQUE (code, day, visitor)
);
CREATE TABLE IF NOT EXISTS payouts (
  id INTEGER PRIMARY KEY, partner_id INTEGER NOT NULL REFERENCES partners(id), amount_paise INTEGER NOT NULL, note TEXT, at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS applications (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL, handles TEXT NOT NULL, audience TEXT, message TEXT,
  status TEXT NOT NULL DEFAULT 'new', at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS order_log (
  id INTEGER PRIMARY KEY, order_id TEXT NOT NULL, at INTEGER NOT NULL, kind TEXT NOT NULL, detail TEXT
);
`;

export async function openStore({ dataDir, prod, log = () => {} }) {
  let sqlite;
  try { sqlite = await import('node:sqlite'); } catch { log('store_unavailable', { reason: 'no_sqlite' }); return null; }
  let file = ':memory:';
  if (dataDir) {
    try { fs.mkdirSync(dataDir, { recursive: true }); file = path.join(dataDir, 'shop.sqlite'); fs.accessSync(dataDir, fs.constants.W_OK); }
    catch (e) { log('store_unavailable', { reason: 'data_dir_not_writable', code: e.code || null }); return null; }
  } else if (prod) { log('store', { state: 'off', reason: 'DATA_DIR not set' }); return null; }
  const db = new sqlite.DatabaseSync(file);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
  db.exec(SCHEMA);
  const q = sql => db.prepare(sql);
  const tx = fn => (...a) => { db.exec('BEGIN IMMEDIATE'); try { const r = fn(...a); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; } };
  log('store', { state: 'ready', file: dataDir ? 'DATA_DIR/shop.sqlite' : 'memory' });

  const store = {
    file, db, tx,
    // ---- orders ----
    insertOrder: o => q(`INSERT INTO orders (id, access, created_at, updated_at, status, product, qty, unit_paise, subtotal_paise, discount_paise, shipping_paise, total_paise,
      coupon, partner_id, commission_paise, name, email, phone, addr1, addr2, city, state, pincode, country, rzp_order)
      VALUES (:id, :access, :now, :now, 'pending', :product, :qty, :unit, :subtotal, :discount, :shipping, :total, :coupon, :partner_id, :commission,
      :name, :email, :phone, :addr1, :addr2, :city, :state, :pincode, :country, :rzp_order)`).run(o),
    setRzpOrder: (id, rzp) => q('UPDATE orders SET rzp_order = ?, updated_at = ? WHERE id = ?').run(rzp, Date.now(), id),
    order: id => q('SELECT * FROM orders WHERE id = ?').get(id),
    orderByRzp: rzp => q('SELECT * FROM orders WHERE rzp_order = ?').get(rzp),
    orders: ({ status, product, limit = 500 } = {}) => q(`SELECT * FROM orders WHERE (:status IS NULL OR status = :status) AND (:product IS NULL OR product = :product) ORDER BY created_at DESC LIMIT :limit`)
      .all({ status: status || null, product: product || null, limit }),
    // Units that count against a limited edition: everything paid or in fulfilment, plus checkouts still within their hold.
    unitsTaken: (product, holdSince) => q(`SELECT COALESCE(SUM(qty), 0) AS n FROM orders WHERE product = ? AND (status IN ('paid','packed','shipped','delivered') OR (status = 'pending' AND created_at >= ?))`).get(product, holdSince).n,
    unitsSold: product => q(`SELECT COALESCE(SUM(qty), 0) AS n FROM orders WHERE product = ? AND status IN ('paid','packed','shipped','delivered')`).get(product).n,
    // Marks an order paid exactly once; numbers limited editions in the order they were paid.
    markPaid: null,
    setStatus: (id, status, extra = {}) => {
      const stamp = { packed: 'packed_at', shipped: 'shipped_at', delivered: 'delivered_at', cancelled: 'cancelled_at' }[status];
      q(`UPDATE orders SET status = :status, updated_at = :now${stamp ? `, ${stamp} = COALESCE(${stamp}, :now)` : ''}, courier = COALESCE(:courier, courier), tracking = COALESCE(:tracking, tracking), note = COALESCE(:note, note) WHERE id = :id`)
        .run({ id, status, now: Date.now(), courier: extra.courier ?? null, tracking: extra.tracking ?? null, note: extra.note ?? null });
    },
    logOrder: (orderId, kind, detail = '') => q('INSERT INTO order_log (order_id, at, kind, detail) VALUES (?, ?, ?, ?)').run(orderId, Date.now(), kind, String(detail).slice(0, 500)),
    orderLog: orderId => q('SELECT at, kind, detail FROM order_log WHERE order_id = ? ORDER BY id').all(orderId),
    couponUses: code => q(`SELECT COUNT(*) AS n FROM orders WHERE coupon = ? AND (status IN ('paid','packed','shipped','delivered') OR (status = 'pending' AND created_at >= ?))`).get(code, Date.now() - 30 * 60e3).n,
    // ---- letters ----
    letter: orderId => q('SELECT * FROM letters WHERE order_id = ?').get(orderId),
    saveLetter: (orderId, mode, body, sendCopy) => q(`INSERT INTO letters (order_id, mode, body, send_copy, updated_at) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(order_id) DO UPDATE SET mode = excluded.mode, body = excluded.body, send_copy = excluded.send_copy, updated_at = excluded.updated_at`).run(orderId, mode, body, sendCopy ? 1 : 0, Date.now()),
    letterCopySent: orderId => q('UPDATE letters SET copy_sent_at = ? WHERE order_id = ?').run(Date.now(), orderId),
    // Letters are kept only as long as they are needed to pack the box, plus a grace period.
    purgeLetters: olderThan => q(`UPDATE letters SET body = NULL, purged_at = :now WHERE purged_at IS NULL AND body IS NOT NULL AND order_id IN
      (SELECT id FROM orders WHERE (shipped_at IS NOT NULL AND shipped_at < :t) OR (cancelled_at IS NOT NULL AND cancelled_at < :t))`).run({ now: Date.now(), t: olderThan }).changes,
    // ---- partners and coupons ----
    partner: id => q('SELECT * FROM partners WHERE id = ?').get(id),
    partnerByEmail: email => q('SELECT * FROM partners WHERE email = ?').get(email),
    partners: () => q('SELECT * FROM partners ORDER BY created_at DESC').all(),
    insertPartner: p => q('INSERT INTO partners (email, name, handle, active, discount_pct, commission_pct, max_codes, created_at) VALUES (:email, :name, :handle, 1, :discount_pct, :commission_pct, :max_codes, :now)')
      .run({ ...p, now: Date.now() }).lastInsertRowid,
    updatePartner: (id, p) => q(`UPDATE partners SET name = COALESCE(:name, name), handle = COALESCE(:handle, handle), active = COALESCE(:active, active),
      discount_pct = COALESCE(:discount_pct, discount_pct), commission_pct = COALESCE(:commission_pct, commission_pct), max_codes = COALESCE(:max_codes, max_codes) WHERE id = :id`)
      .run({ id, name: p.name ?? null, handle: p.handle ?? null, active: p.active ?? null, discount_pct: p.discount_pct ?? null, commission_pct: p.commission_pct ?? null, max_codes: p.max_codes ?? null }),
    coupon: code => q('SELECT * FROM coupons WHERE code = ?').get(code),
    coupons: () => q('SELECT * FROM coupons ORDER BY created_at DESC').all(),
    couponsOf: partnerId => q('SELECT * FROM coupons WHERE partner_id = ? ORDER BY created_at').all(partnerId),
    insertCoupon: c => q('INSERT INTO coupons (code, partner_id, pct, active, max_uses, expires_at, created_at) VALUES (:code, :partner_id, :pct, 1, :max_uses, :expires_at, :now)')
      .run({ partner_id: null, max_uses: null, expires_at: null, ...c, now: Date.now() }),
    setCouponActive: (code, active) => q('UPDATE coupons SET active = ? WHERE code = ?').run(active ? 1 : 0, code),
    addClick: (partnerId, code, day, visitor) => q('INSERT OR IGNORE INTO clicks (partner_id, code, day, visitor, at) VALUES (?, ?, ?, ?, ?)').run(partnerId, code, day, visitor, Date.now()).changes,
    partnerStats: id => {
      const clicks = q('SELECT COUNT(*) AS n FROM clicks WHERE partner_id = ?').get(id).n;
      const o = q(`SELECT COUNT(*) AS orders, COALESCE(SUM(qty),0) AS units, COALESCE(SUM(subtotal_paise - discount_paise),0) AS sales,
        COALESCE(SUM(commission_paise),0) AS commission,
        COALESCE(SUM(CASE WHEN status = 'delivered' THEN commission_paise ELSE 0 END),0) AS payable
        FROM orders WHERE partner_id = ? AND status IN ('paid','packed','shipped','delivered')`).get(id);
      const paid = q('SELECT COALESCE(SUM(amount_paise),0) AS n FROM payouts WHERE partner_id = ?').get(id).n;
      return { clicks, ...o, paid_out: paid, balance: o.payable - paid };
    },
    partnerOrders: id => q(`SELECT id, created_at, status, product, qty, subtotal_paise - discount_paise AS sales_paise, commission_paise, coupon
      FROM orders WHERE partner_id = ? AND status IN ('paid','packed','shipped','delivered','cancelled') ORDER BY created_at DESC LIMIT 200`).all(id),
    addPayout: (partnerId, amount, note) => q('INSERT INTO payouts (partner_id, amount_paise, note, at) VALUES (?, ?, ?, ?)').run(partnerId, amount, note, Date.now()),
    payouts: partnerId => q('SELECT amount_paise, note, at FROM payouts WHERE partner_id = ? ORDER BY at DESC').all(partnerId),
    // ---- applications ----
    insertApplication: a => q('INSERT INTO applications (name, email, handles, audience, message, at) VALUES (:name, :email, :handles, :audience, :message, :now)').run({ ...a, now: Date.now() }).lastInsertRowid,
    applications: () => q('SELECT * FROM applications ORDER BY at DESC LIMIT 300').all(),
    application: id => q('SELECT * FROM applications WHERE id = ?').get(id),
    setApplication: (id, status) => q('UPDATE applications SET status = ? WHERE id = ?').run(status, id),
    close: () => db.close()
  };
  store.markPaid = tx((id, payment, limited) => {
    const o = store.order(id);
    if (!o || o.status !== 'pending' && o.status !== 'cancelled' || o.paid_at) return { changed: false, order: o };
    let edition = null;
    if (limited) edition = q(`SELECT COALESCE(MAX(edition_no), 0) AS n FROM orders WHERE product = ?`).get(o.product).n + 1;
    q(`UPDATE orders SET status = 'paid', paid_at = :now, updated_at = :now, rzp_payment = :payment, edition_no = :edition, cancelled_at = NULL WHERE id = :id`)
      .run({ id, now: Date.now(), payment, edition });
    store.logOrder(id, 'paid', payment);
    return { changed: true, order: store.order(id) };
  });
  return store;
}
