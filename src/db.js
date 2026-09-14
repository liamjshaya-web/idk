import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
export const DATA_DIR = process.env.NINETY_DATA_DIR || join(here, '..', 'data');
export const UPLOAD_DIR = join(DATA_DIR, 'uploads');

mkdirSync(DATA_DIR, { recursive: true });
mkdirSync(UPLOAD_DIR, { recursive: true });

const DB_PATH = process.env.NINETY_DB || join(DATA_DIR, 'ninety.db');

export const db = new DatabaseSync(DB_PATH);

db.exec('PRAGMA journal_mode = WAL');
db.exec('PRAGMA foreign_keys = ON');
db.exec('PRAGMA busy_timeout = 5000');

/**
 * Schema.
 *
 * Money lives in two places and they must always agree:
 *   - `orders` records what happened in a sale (the narrative)
 *   - `ledger` records where every cent went (the arithmetic)
 * `verifyLedger()` proves they still agree; the admin dashboard runs it live.
 */
db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id             TEXT PRIMARY KEY,
  email          TEXT NOT NULL UNIQUE,
  password_hash  TEXT NOT NULL,
  name           TEXT NOT NULL,
  role           TEXT NOT NULL DEFAULT 'creator',   -- creator | admin
  plan           TEXT NOT NULL DEFAULT 'free',
  payout_handle  TEXT,                              -- where their money goes
  referred_by    TEXT REFERENCES users(id),
  referral_code  TEXT NOT NULL UNIQUE,
  referred_at    TEXT,
  created_at     TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS sessions (
  token       TEXT PRIMARY KEY,
  user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at  TEXT NOT NULL DEFAULT (datetime('now')),
  expires_at  TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS products (
  id           TEXT PRIMARY KEY,
  creator_id   TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title        TEXT NOT NULL,
  slug         TEXT NOT NULL,
  summary      TEXT NOT NULL DEFAULT '',
  description  TEXT NOT NULL DEFAULT '',
  price_cents  INTEGER NOT NULL,
  file_name    TEXT,
  file_path    TEXT,
  file_size    INTEGER NOT NULL DEFAULT 0,
  published    INTEGER NOT NULL DEFAULT 0,
  sales_count  INTEGER NOT NULL DEFAULT 0,
  created_at   TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (creator_id, slug)
);

CREATE TABLE IF NOT EXISTS orders (
  id                     TEXT PRIMARY KEY,
  product_id             TEXT NOT NULL REFERENCES products(id),
  creator_id             TEXT NOT NULL REFERENCES users(id),
  buyer_email            TEXT NOT NULL,
  gross_cents            INTEGER NOT NULL,
  processing_cents       INTEGER NOT NULL,
  platform_fee_cents     INTEGER NOT NULL,
  creator_earnings_cents INTEGER NOT NULL,
  referral_bonus_cents   INTEGER NOT NULL DEFAULT 0,
  platform_net_cents     INTEGER NOT NULL,
  take_rate_bps          INTEGER NOT NULL,
  referrer_id            TEXT REFERENCES users(id),
  status                 TEXT NOT NULL DEFAULT 'paid',  -- paid | refunded
  gateway                TEXT NOT NULL,
  gateway_ref            TEXT,
  created_at             TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Double-entry: every sale writes a set of rows that sums to zero.
CREATE TABLE IF NOT EXISTS ledger (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id     TEXT REFERENCES orders(id),
  payout_id    TEXT REFERENCES payouts(id),
  account      TEXT NOT NULL,   -- buyer | processor | platform | creator | referrer
  user_id      TEXT REFERENCES users(id),
  amount_cents INTEGER NOT NULL,  -- credit positive, debit negative
  kind         TEXT NOT NULL,
  memo         TEXT NOT NULL DEFAULT '',
  created_at   TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS payouts (
  id            TEXT PRIMARY KEY,
  user_id       TEXT NOT NULL REFERENCES users(id),
  amount_cents  INTEGER NOT NULL,   -- what the creator receives
  fee_cents     INTEGER NOT NULL,   -- what the platform keeps
  status        TEXT NOT NULL DEFAULT 'paid',
  destination   TEXT NOT NULL DEFAULT '',
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS subscription_charges (
  id           TEXT PRIMARY KEY,
  user_id      TEXT NOT NULL REFERENCES users(id),
  plan         TEXT NOT NULL,
  amount_cents INTEGER NOT NULL,
  period       TEXT NOT NULL,      -- YYYY-MM
  created_at   TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (user_id, period)
);

CREATE TABLE IF NOT EXISTS downloads (
  token       TEXT PRIMARY KEY,
  order_id    TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  uses        INTEGER NOT NULL DEFAULT 0,
  max_uses    INTEGER NOT NULL DEFAULT 10,
  expires_at  TEXT NOT NULL,
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_products_creator ON products(creator_id);
CREATE INDEX IF NOT EXISTS idx_products_published ON products(published, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_orders_creator ON orders(creator_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_orders_created ON orders(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_ledger_user ON ledger(user_id, account);
CREATE INDEX IF NOT EXISTS idx_ledger_order ON ledger(order_id);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
`);

/** Run a function inside a transaction; rolls back on any throw. */
export function transact(fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    try { db.exec('ROLLBACK'); } catch { /* already rolled back */ }
    throw err;
  }
}

export const all = (sql, ...params) => db.prepare(sql).all(...params);
export const get = (sql, ...params) => db.prepare(sql).get(...params);
export const run = (sql, ...params) => db.prepare(sql).run(...params);

/**
 * The books must balance. Every ledger row for an order sums to zero, because
 * money is only ever moved, never created. If this ever returns a non-empty
 * list, a sale went wrong and someone is owed money.
 */
export function verifyLedger() {
  const offendingOrders = all(`
    SELECT order_id, SUM(amount_cents) AS drift
    FROM ledger
    WHERE order_id IS NOT NULL
    GROUP BY order_id
    HAVING SUM(amount_cents) != 0
  `);
  const offendingPayouts = all(`
    SELECT payout_id, SUM(amount_cents) AS drift
    FROM ledger
    WHERE payout_id IS NOT NULL
    GROUP BY payout_id
    HAVING SUM(amount_cents) != 0
  `);
  // Every row, with nothing excluded. Money is only ever moved between
  // accounts -- including the external ones (buyer, processor, bank,
  // subscriber) -- so the whole table must sum to exactly zero.
  const total = get(`SELECT COALESCE(SUM(amount_cents),0) AS drift FROM ledger`);

  return {
    balanced: offendingOrders.length === 0 && offendingPayouts.length === 0 && total.drift === 0,
    offendingOrders,
    offendingPayouts,
    drift: total.drift,
  };
}

/** A creator's withdrawable balance, computed from the ledger, never cached. */
export function balanceCents(userId) {
  const row = get(
    `SELECT COALESCE(SUM(amount_cents), 0) AS balance
     FROM ledger WHERE user_id = ? AND account IN ('creator', 'referrer')`,
    userId
  );
  return row.balance;
}
