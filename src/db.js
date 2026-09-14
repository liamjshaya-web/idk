import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
export const DATA_DIR = process.env.TIPOFF_DATA_DIR || join(here, '..', 'data');
mkdirSync(DATA_DIR, { recursive: true });

const DB_PATH = process.env.TIPOFF_DB || join(DATA_DIR, 'tipoff.db');
export const db = new DatabaseSync(DB_PATH);

db.exec('PRAGMA journal_mode = WAL');
db.exec('PRAGMA foreign_keys = ON');
db.exec('PRAGMA busy_timeout = 5000');

/**
 * Schema.
 *
 * `opportunities` is the catalogue. `matches` records which member each one was
 * relevant to and when -- it is what makes the missed-opportunity report
 * evidence rather than marketing. `pipeline` tracks what a member did about it.
 * `ledger` records every cent the platform ever moved.
 */
db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id             TEXT PRIMARY KEY,
  email          TEXT NOT NULL UNIQUE,
  password_hash  TEXT NOT NULL,
  name           TEXT NOT NULL,
  role           TEXT NOT NULL DEFAULT 'member',   -- member | admin
  plan           TEXT NOT NULL DEFAULT 'free',
  plan_since     TEXT NOT NULL DEFAULT (datetime('now')),
  headline       TEXT NOT NULL DEFAULT '',
  location       TEXT NOT NULL DEFAULT '',
  remote_ok      INTEGER NOT NULL DEFAULT 1,
  min_value_cents INTEGER NOT NULL DEFAULT 0,
  payout_handle  TEXT,
  referred_by    TEXT REFERENCES users(id),
  referral_code  TEXT NOT NULL UNIQUE,
  referred_at    TEXT,
  created_at     TEXT NOT NULL DEFAULT (datetime('now'))
);

-- A member's skills/interests. Kept as rows rather than a delimited string so
-- matching can be done in SQL and a tag can be indexed.
CREATE TABLE IF NOT EXISTS user_tags (
  user_id  TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  tag      TEXT NOT NULL,
  PRIMARY KEY (user_id, tag)
);

CREATE TABLE IF NOT EXISTS user_categories (
  user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  category    TEXT NOT NULL,
  PRIMARY KEY (user_id, category)
);

CREATE TABLE IF NOT EXISTS sessions (
  token       TEXT PRIMARY KEY,
  user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at  TEXT NOT NULL DEFAULT (datetime('now')),
  expires_at  TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS opportunities (
  id            TEXT PRIMARY KEY,
  category      TEXT NOT NULL,          -- job | gig | grant | refund | benefit | opencall
  title         TEXT NOT NULL,
  org           TEXT NOT NULL,
  summary       TEXT NOT NULL DEFAULT '',
  detail        TEXT NOT NULL DEFAULT '',
  url           TEXT NOT NULL DEFAULT '',
  value_cents   INTEGER NOT NULL DEFAULT 0,
  location      TEXT NOT NULL DEFAULT '',
  remote        INTEGER NOT NULL DEFAULT 0,
  source        TEXT NOT NULL DEFAULT 'manual',
  posted_at     TEXT NOT NULL DEFAULT (datetime('now')),
  deadline_at   TEXT,
  posted_by     TEXT REFERENCES users(id),   -- set when an employer posted it
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS opportunity_tags (
  opportunity_id TEXT NOT NULL REFERENCES opportunities(id) ON DELETE CASCADE,
  tag            TEXT NOT NULL,
  PRIMARY KEY (opportunity_id, tag)
);

-- Every opportunity we judged relevant to a member, with the score and the
-- reasons. Written once, at match time, so the missed report can prove itself.
CREATE TABLE IF NOT EXISTS matches (
  user_id        TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  opportunity_id TEXT NOT NULL REFERENCES opportunities(id) ON DELETE CASCADE,
  score          INTEGER NOT NULL,
  reasons        TEXT NOT NULL DEFAULT '',
  created_at     TEXT NOT NULL DEFAULT (datetime('now')),
  seen_at        TEXT,
  PRIMARY KEY (user_id, opportunity_id)
);

CREATE TABLE IF NOT EXISTS pipeline (
  id             TEXT PRIMARY KEY,
  user_id        TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  opportunity_id TEXT NOT NULL REFERENCES opportunities(id) ON DELETE CASCADE,
  status         TEXT NOT NULL DEFAULT 'saved',  -- saved | applied | won | lost
  realized_cents INTEGER NOT NULL DEFAULT 0,
  note           TEXT NOT NULL DEFAULT '',
  updated_at     TEXT NOT NULL DEFAULT (datetime('now')),
  created_at     TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (user_id, opportunity_id)
);

-- One row per win we charged (or deliberately did not charge) for.
CREATE TABLE IF NOT EXISTS fees (
  id                   TEXT PRIMARY KEY,
  pipeline_id          TEXT NOT NULL REFERENCES pipeline(id) ON DELETE CASCADE,
  user_id              TEXT NOT NULL REFERENCES users(id),
  opportunity_id       TEXT NOT NULL REFERENCES opportunities(id),
  category             TEXT NOT NULL,
  payer                TEXT NOT NULL,          -- member | poster
  realized_cents       INTEGER NOT NULL,
  fee_cents            INTEGER NOT NULL,
  processing_cents     INTEGER NOT NULL,
  referral_bonus_cents INTEGER NOT NULL DEFAULT 0,
  platform_net_cents   INTEGER NOT NULL,
  referrer_id          TEXT REFERENCES users(id),
  waived_reason        TEXT,
  status               TEXT NOT NULL DEFAULT 'charged',  -- charged | waived | reversed
  -- What was actually collected, as opposed to what was assessed. A fee can be
  -- owed and uncollected; conflating the two would overstate revenue.
  collected_cents      INTEGER NOT NULL DEFAULT 0,
  collection_ref       TEXT,
  collection_error     TEXT,
  created_at           TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS subscription_charges (
  id           TEXT PRIMARY KEY,
  user_id      TEXT NOT NULL REFERENCES users(id),
  plan         TEXT NOT NULL,
  amount_cents INTEGER NOT NULL,
  period       TEXT NOT NULL,
  created_at   TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (user_id, period)
);

-- Double entry. Accounts: member, poster, subscriber, processor, referrer,
-- platform, bank. External accounts are real accounts here, which is what lets
-- the whole table sum to zero.
CREATE TABLE IF NOT EXISTS ledger (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  fee_id       TEXT REFERENCES fees(id),
  account      TEXT NOT NULL,
  user_id      TEXT REFERENCES users(id),
  amount_cents INTEGER NOT NULL,
  kind         TEXT NOT NULL,
  memo         TEXT NOT NULL DEFAULT '',
  created_at   TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_opp_posted ON opportunities(posted_at DESC);
CREATE INDEX IF NOT EXISTS idx_opp_deadline ON opportunities(deadline_at);
CREATE INDEX IF NOT EXISTS idx_opp_category ON opportunities(category, posted_at DESC);
CREATE INDEX IF NOT EXISTS idx_opptags_tag ON opportunity_tags(tag);
CREATE INDEX IF NOT EXISTS idx_matches_user ON matches(user_id, score DESC);
CREATE INDEX IF NOT EXISTS idx_pipeline_user ON pipeline(user_id, status);
CREATE INDEX IF NOT EXISTS idx_ledger_user ON ledger(user_id, account);
CREATE INDEX IF NOT EXISTS idx_fees_user ON fees(user_id);
`);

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
 * The books must balance. Money is only ever moved between accounts, so every
 * fee's rows sum to zero and so does the entire table. Nothing is excluded.
 */
export function verifyLedger() {
  const offendingFees = all(`
    SELECT fee_id, SUM(amount_cents) AS drift
    FROM ledger WHERE fee_id IS NOT NULL
    GROUP BY fee_id HAVING SUM(amount_cents) != 0
  `);
  const total = get(`SELECT COALESCE(SUM(amount_cents),0) AS drift FROM ledger`);
  return {
    balanced: offendingFees.length === 0 && total.drift === 0,
    offendingFees,
    drift: total.drift,
  };
}

/** A referrer's unpaid earnings, always derived, never cached. */
export function balanceCents(userId) {
  return get(
    `SELECT COALESCE(SUM(amount_cents),0) AS balance
     FROM ledger WHERE user_id = ? AND account = 'referrer'`,
    userId
  ).balance;
}
