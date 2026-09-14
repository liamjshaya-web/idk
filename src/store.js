/**
 * Domain operations. Everything that touches money goes through here, inside a
 * transaction, writing both an order row and a balanced set of ledger rows.
 */
import { all, get, run, transact, balanceCents } from './db.js';
import { shortId, token, slugify } from './lib/ids.js';
import {
  splitSale, PLANS, PAYOUT_FEE_CENTS, MIN_PAYOUT_CENTS,
  REFERRAL_WINDOW_DAYS, MIN_PRICE_CENTS, MAX_PRICE_CENTS,
} from './money.js';

const DOWNLOAD_TTL_DAYS = 30;

/* ------------------------------------------------------------------ products */

export function createProduct({ creatorId, title, summary, description, priceCents }) {
  if (!Number.isInteger(priceCents) || priceCents < MIN_PRICE_CENTS || priceCents > MAX_PRICE_CENTS) {
    throw new Error(`Price must be between $${MIN_PRICE_CENTS / 100} and $${MAX_PRICE_CENTS / 100}.`);
  }
  const cleanTitle = String(title ?? '').trim();
  if (cleanTitle.length < 2) throw new Error('Give your product a title.');

  const base = slugify(cleanTitle, 'product');
  let slug = base;
  let n = 2;
  while (get('SELECT id FROM products WHERE creator_id = ? AND slug = ?', creatorId, slug)) {
    slug = `${base}-${n++}`;
  }

  const id = shortId('prod');
  run(
    `INSERT INTO products (id, creator_id, title, slug, summary, description, price_cents)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    id, creatorId, cleanTitle, slug,
    String(summary ?? '').trim().slice(0, 200),
    String(description ?? '').trim().slice(0, 5000),
    priceCents
  );
  return get('SELECT * FROM products WHERE id = ?', id);
}

export function updateProduct(productId, creatorId, fields) {
  const product = get('SELECT * FROM products WHERE id = ? AND creator_id = ?', productId, creatorId);
  if (!product) throw new Error('Product not found.');

  const next = {
    title: fields.title ?? product.title,
    summary: fields.summary ?? product.summary,
    description: fields.description ?? product.description,
    price_cents: fields.priceCents ?? product.price_cents,
    published: fields.published === undefined ? product.published : (fields.published ? 1 : 0),
  };

  if (next.price_cents < MIN_PRICE_CENTS || next.price_cents > MAX_PRICE_CENTS) {
    throw new Error('Price out of range.');
  }
  // A product with no file would sell a buyer nothing. Refuse to publish it.
  if (next.published && !product.file_path) {
    throw new Error('Upload a file before publishing.');
  }

  run(
    `UPDATE products SET title = ?, summary = ?, description = ?, price_cents = ?, published = ?
     WHERE id = ? AND creator_id = ?`,
    String(next.title).trim(), String(next.summary).trim(), String(next.description).trim(),
    next.price_cents, next.published, productId, creatorId
  );
  return get('SELECT * FROM products WHERE id = ?', productId);
}

export function attachFile(productId, creatorId, { fileName, filePath, fileSize }) {
  run(
    `UPDATE products SET file_name = ?, file_path = ?, file_size = ? WHERE id = ? AND creator_id = ?`,
    fileName, filePath, fileSize, productId, creatorId
  );
  return get('SELECT * FROM products WHERE id = ?', productId);
}

export function deleteProduct(productId, creatorId) {
  // Orders reference products, so a product that ever sold is archived, not
  // deleted -- buyers keep their download rights.
  const sold = get('SELECT COUNT(*) AS n FROM orders WHERE product_id = ?', productId).n;
  if (sold > 0) {
    run('UPDATE products SET published = 0 WHERE id = ? AND creator_id = ?', productId, creatorId);
    return 'unpublished';
  }
  run('DELETE FROM products WHERE id = ? AND creator_id = ?', productId, creatorId);
  return 'deleted';
}

export const listCreatorProducts = (creatorId) =>
  all('SELECT * FROM products WHERE creator_id = ? ORDER BY created_at DESC', creatorId);

export const listPublishedProducts = (limit = 50) =>
  all(
    `SELECT p.*, u.name AS creator_name, u.id AS creator_public_id
     FROM products p JOIN users u ON u.id = p.creator_id
     WHERE p.published = 1
     ORDER BY p.sales_count DESC, p.created_at DESC
     LIMIT ?`,
    limit
  );

export const findProduct = (id) =>
  get(
    `SELECT p.*, u.name AS creator_name, u.plan AS creator_plan, u.id AS creator_public_id
     FROM products p JOIN users u ON u.id = p.creator_id WHERE p.id = ?`,
    id
  );

/* --------------------------------------------------------------------- sales */

/** Is this creator's referral still inside the payout window? */
function activeReferrerFor(creator) {
  if (!creator.referred_by || !creator.referred_at) return null;
  const elapsedDays = (Date.now() - Date.parse(creator.referred_at)) / 86400_000;
  return elapsedDays <= REFERRAL_WINDOW_DAYS ? creator.referred_by : null;
}

/**
 * Record a completed sale. Writes the order, the ledger rows, the download
 * grant and the product counter in one transaction: either the buyer is
 * charged and everyone is credited, or nothing happened at all.
 */
export function recordSale({ product, buyerEmail, gateway, gatewayRef }) {
  const creator = get('SELECT * FROM users WHERE id = ?', product.creator_id);
  if (!creator) throw new Error('This product has no seller.');

  const referrerId = activeReferrerFor(creator);
  const split = splitSale({
    grossCents: product.price_cents,
    planId: creator.plan,
    hasReferrer: Boolean(referrerId),
  });

  return transact(() => {
    const orderId = shortId('ord');
    run(
      `INSERT INTO orders (
         id, product_id, creator_id, buyer_email, gross_cents, processing_cents,
         platform_fee_cents, creator_earnings_cents, referral_bonus_cents,
         platform_net_cents, take_rate_bps, referrer_id, gateway, gateway_ref)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      orderId, product.id, creator.id, String(buyerEmail).trim().toLowerCase(),
      split.grossCents, split.processingCents, split.platformFeeCents,
      split.creatorEarningsCents, split.referralBonusCents, split.platformNetCents,
      split.takeRateBps, referrerId, gateway, gatewayRef ?? null
    );

    // Double-entry. These five amounts sum to exactly zero.
    const entry = (account, userId, amount, kind, memo) =>
      run(
        `INSERT INTO ledger (order_id, account, user_id, amount_cents, kind, memo)
         VALUES (?,?,?,?,?,?)`,
        orderId, account, userId, amount, kind, memo
      );

    entry('buyer', null, -split.grossCents, 'charge', `Purchase of ${product.title}`);
    entry('processor', null, split.processingCents, 'processing_fee', 'Card processing');
    entry('creator', creator.id, split.creatorEarningsCents, 'sale_earnings', `Sale of ${product.title}`);
    entry('platform', null, split.platformNetCents, 'platform_fee', `Take rate ${split.takeRateBps / 100}%`);
    if (referrerId) {
      entry('referrer', referrerId, split.referralBonusCents, 'referral_bonus', `Referral: ${creator.name}`);
    }

    run('UPDATE products SET sales_count = sales_count + 1 WHERE id = ?', product.id);

    const downloadToken = token(24);
    run(
      `INSERT INTO downloads (token, order_id, expires_at)
       VALUES (?, ?, datetime('now', '+${DOWNLOAD_TTL_DAYS} days'))`,
      downloadToken, orderId
    );

    return { order: get('SELECT * FROM orders WHERE id = ?', orderId), downloadToken, split };
  });
}

/**
 * Refund a sale. Reverses every ledger row, so a creator cannot withdraw money
 * that has been given back to a buyer. The platform eats the processing fee,
 * which is what the processor actually does to us.
 */
export function refundOrder(orderId) {
  return transact(() => {
    const order = get('SELECT * FROM orders WHERE id = ?', orderId);
    if (!order) throw new Error('Order not found.');
    if (order.status === 'refunded') throw new Error('Order already refunded.');

    const reverse = (account, userId, amount, kind, memo) =>
      run(
        `INSERT INTO ledger (order_id, account, user_id, amount_cents, kind, memo)
         VALUES (?,?,?,?,?,?)`,
        orderId, account, userId, amount, kind, memo
      );

    reverse('buyer', null, order.gross_cents, 'refund', 'Refund issued');
    reverse('processor', null, -order.processing_cents, 'refund_processing', 'Processing reversed');
    reverse('creator', order.creator_id, -order.creator_earnings_cents, 'refund_earnings', 'Sale refunded');
    reverse('platform', null, -order.platform_net_cents, 'refund_platform_fee', 'Fee reversed');
    if (order.referrer_id) {
      reverse('referrer', order.referrer_id, -order.referral_bonus_cents, 'refund_referral', 'Referral reversed');
    }

    run(`UPDATE orders SET status = 'refunded' WHERE id = ?`, orderId);
    run('UPDATE products SET sales_count = MAX(sales_count - 1, 0) WHERE id = ?', order.product_id);
    run('DELETE FROM downloads WHERE order_id = ?', orderId);
    return get('SELECT * FROM orders WHERE id = ?', orderId);
  });
}

/* ------------------------------------------------------------------- payouts */

export function requestPayout(userId, destination) {
  return transact(() => {
    const available = balanceCents(userId);
    if (available < MIN_PAYOUT_CENTS) {
      throw new Error(`You need at least $${MIN_PAYOUT_CENTS / 100} to withdraw.`);
    }
    const netToCreator = available - PAYOUT_FEE_CENTS;
    const payoutId = shortId('pay');

    run(
      `INSERT INTO payouts (id, user_id, amount_cents, fee_cents, destination)
       VALUES (?, ?, ?, ?, ?)`,
      payoutId, userId, netToCreator, PAYOUT_FEE_CENTS, String(destination ?? '').trim()
    );
    // Debit the creator's balance to zero; the fee stays with the platform.
    run(
      `INSERT INTO ledger (payout_id, account, user_id, amount_cents, kind, memo)
       VALUES (?, 'creator', ?, ?, 'payout', 'Withdrawal')`,
      payoutId, userId, -available
    );
    run(
      `INSERT INTO ledger (payout_id, account, user_id, amount_cents, kind, memo)
       VALUES (?, 'platform', NULL, ?, 'payout_fee', 'Withdrawal fee')`,
      payoutId, PAYOUT_FEE_CENTS
    );
    // The external leg: money that has left the platform for the creator's bank.
    // Without it the ledger would show a withdrawal as money vanishing.
    run(
      `INSERT INTO ledger (payout_id, account, user_id, amount_cents, kind, memo)
       VALUES (?, 'bank', NULL, ?, 'payout_sent', 'Sent to creator')`,
      payoutId, netToCreator
    );
    return get('SELECT * FROM payouts WHERE id = ?', payoutId);
  });
}

export const listPayouts = (userId) =>
  all('SELECT * FROM payouts WHERE user_id = ? ORDER BY created_at DESC', userId);

/* --------------------------------------------------------------- plan changes */

/** Switching plans bills the monthly fee once per calendar month. */
export function changePlan(userId, planId) {
  if (!PLANS[planId]) throw new Error('Unknown plan.');
  const plan = PLANS[planId];

  return transact(() => {
    run('UPDATE users SET plan = ? WHERE id = ?', planId, userId);
    if (plan.monthlyCents > 0) {
      const period = new Date().toISOString().slice(0, 7);
      const existing = get('SELECT * FROM subscription_charges WHERE user_id = ? AND period = ?', userId, period);
      if (!existing) {
        run(
          `INSERT INTO subscription_charges (id, user_id, plan, amount_cents, period)
           VALUES (?, ?, ?, ?, ?)`,
          shortId('sub'), userId, planId, plan.monthlyCents, period
        );
        // A plan fee is charged to the creator's card, not taken from their
        // balance -- so it enters the books the same way a buyer's payment
        // does: an external debit matched by a platform credit.
        run(
          `INSERT INTO ledger (account, user_id, amount_cents, kind, memo)
           VALUES ('subscriber', ?, ?, 'subscription_charge', ?)`,
          userId, -plan.monthlyCents, `${plan.name} plan`
        );
        run(
          `INSERT INTO ledger (account, user_id, amount_cents, kind, memo)
           VALUES ('platform', NULL, ?, 'subscription', ?)`,
          plan.monthlyCents, `${plan.name} plan`
        );
      }
    }
    return get('SELECT * FROM users WHERE id = ?', userId);
  });
}

/* -------------------------------------------------------------- entitlements */

export function redeemDownload(downloadToken) {
  const grant = get(
    `SELECT d.*, o.product_id, o.status AS order_status
     FROM downloads d JOIN orders o ON o.id = d.order_id
     WHERE d.token = ?`,
    downloadToken
  );
  if (!grant) return { ok: false, reason: 'This download link is not valid.' };
  if (grant.order_status === 'refunded') return { ok: false, reason: 'This order was refunded.' };
  if (Date.parse(grant.expires_at + 'Z') < Date.now()) {
    return { ok: false, reason: 'This download link has expired.' };
  }
  if (grant.uses >= grant.max_uses) {
    return { ok: false, reason: 'This download link has been used too many times.' };
  }

  run('UPDATE downloads SET uses = uses + 1 WHERE token = ?', downloadToken);
  const product = get('SELECT * FROM products WHERE id = ?', grant.product_id);
  return { ok: true, product, usesLeft: grant.max_uses - grant.uses - 1 };
}

/* ---------------------------------------------------------------- reporting */

export function creatorStats(userId) {
  const sales = get(
    `SELECT COUNT(*) AS orders,
            COALESCE(SUM(gross_cents),0) AS gross,
            COALESCE(SUM(creator_earnings_cents),0) AS earned,
            COALESCE(SUM(platform_fee_cents),0) AS fees
     FROM orders WHERE creator_id = ? AND status = 'paid'`,
    userId
  );
  const referrals = get(
    `SELECT COUNT(*) AS count FROM users WHERE referred_by = ?`, userId
  );
  const referralEarnings = get(
    `SELECT COALESCE(SUM(amount_cents),0) AS total
     FROM ledger WHERE user_id = ? AND account = 'referrer'`,
    userId
  );
  return {
    ...sales,
    balance: balanceCents(userId),
    referralCount: referrals.count,
    referralEarnings: referralEarnings.total,
  };
}

/** The number that matters to the platform owner: what the business earned. */
export function platformStats() {
  const revenue = get(
    `SELECT COALESCE(SUM(amount_cents),0) AS total
     FROM ledger WHERE account = 'platform'`
  );
  const byKind = all(
    `SELECT kind, COALESCE(SUM(amount_cents),0) AS total, COUNT(*) AS n
     FROM ledger WHERE account = 'platform' GROUP BY kind ORDER BY total DESC`
  );
  const gmv = get(
    `SELECT COALESCE(SUM(gross_cents),0) AS total, COUNT(*) AS orders
     FROM orders WHERE status = 'paid'`
  );
  const creators = get(`SELECT COUNT(*) AS n FROM users WHERE role = 'creator'`);
  const paying = get(`SELECT COUNT(*) AS n FROM users WHERE plan != 'free'`);
  const mrr = all(`SELECT plan, COUNT(*) AS n FROM users WHERE plan != 'free' GROUP BY plan`)
    .reduce((sum, row) => sum + (PLANS[row.plan]?.monthlyCents ?? 0) * row.n, 0);
  const owed = get(
    `SELECT COALESCE(SUM(amount_cents),0) AS total
     FROM ledger WHERE account IN ('creator','referrer')`
  );

  return {
    revenueCents: revenue.total,
    revenueByKind: byKind,
    gmvCents: gmv.total,
    orderCount: gmv.orders,
    creatorCount: creators.n,
    payingCreatorCount: paying.n,
    mrrCents: mrr,
    owedToCreatorsCents: owed.total,
    effectiveTakeBps: gmv.total > 0 ? Math.round((revenue.total / gmv.total) * 10000) : 0,
  };
}

export const recentOrders = (limit = 25) =>
  all(
    `SELECT o.*, p.title, u.name AS creator_name
     FROM orders o JOIN products p ON p.id = o.product_id JOIN users u ON u.id = o.creator_id
     ORDER BY o.created_at DESC LIMIT ?`,
    limit
  );

export const creatorOrders = (userId, limit = 50) =>
  all(
    `SELECT o.*, p.title FROM orders o JOIN products p ON p.id = o.product_id
     WHERE o.creator_id = ? ORDER BY o.created_at DESC LIMIT ?`,
    userId, limit
  );

/**
 * The platform fee a sale *would* produce, without recording anything. Live
 * gateways need this up front (Stripe wants `application_fee_amount` at charge
 * time), and it must be computed by the same splitSale() that the ledger uses
 * or Stripe and our books would disagree about the split.
 */
export function previewPlatformFee(product) {
  const creator = get('SELECT plan, referred_by, referred_at FROM users WHERE id = ?', product.creator_id);
  if (!creator) return 0;
  return splitSale({
    grossCents: product.price_cents,
    planId: creator.plan,
    hasReferrer: Boolean(activeReferrerFor(creator)),
  }).platformFeeCents;
}
