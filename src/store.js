/**
 * Domain operations. Anything that moves money is transactional and writes a
 * balanced set of ledger rows.
 */
import { all, get, run, transact, balanceCents } from './db.js';
import { shortId, slugify } from './lib/ids.js';
import { matchOpportunityToEveryone, rebuildMatches } from './match.js';
import { gateway } from './payments.js';
import {
  successFee, CATEGORIES, PLANS, REFERRAL_WINDOW_DAYS, formatCents,
} from './money.js';

/* ------------------------------------------------------------- opportunities */

export function createOpportunity({
  category, title, org, summary, detail, url, valueCents,
  location, remote, deadlineAt, postedAt, source = 'manual', postedBy = null, tags = [],
}) {
  if (!CATEGORIES[category]) throw new Error('Pick a category.');
  if (String(title ?? '').trim().length < 3) throw new Error('Give it a title.');
  if (!Number.isInteger(valueCents) || valueCents < 0) throw new Error('Enter a value.');

  const id = shortId('opp');
  run(
    `INSERT INTO opportunities
       (id, category, title, org, summary, detail, url, value_cents, location,
        remote, source, posted_at, deadline_at, posted_by)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,COALESCE(?, datetime('now')),?,?)`,
    id, category, String(title).trim(), String(org ?? '').trim(),
    String(summary ?? '').trim().slice(0, 300), String(detail ?? '').trim().slice(0, 5000),
    String(url ?? '').trim(), valueCents, String(location ?? '').trim(),
    remote ? 1 : 0, source, postedAt ?? null, deadlineAt ?? null, postedBy
  );

  for (const tag of normalizeTags(tags)) {
    run('INSERT OR IGNORE INTO opportunity_tags (opportunity_id, tag) VALUES (?, ?)', id, tag);
  }

  matchOpportunityToEveryone(id);
  return get('SELECT * FROM opportunities WHERE id = ?', id);
}

export const findOpportunity = (id) => get('SELECT * FROM opportunities WHERE id = ?', id);

export const tagsFor = (opportunityId) =>
  all('SELECT tag FROM opportunity_tags WHERE opportunity_id = ?', opportunityId).map((r) => r.tag);

function normalizeTags(input) {
  const list = Array.isArray(input)
    ? input
    : String(input ?? '').split(',');
  return [...new Set(
    list.map((t) => slugify(t, '')).filter(Boolean).slice(0, 20)
  )];
}

/* -------------------------------------------------------------------- profile */

export function updateProfile(userId, { headline, location, remoteOk, minValueCents, tags, categories }) {
  return transact(() => {
    run(
      `UPDATE users SET headline = ?, location = ?, remote_ok = ?, min_value_cents = ?
       WHERE id = ?`,
      String(headline ?? '').trim().slice(0, 140),
      String(location ?? '').trim().slice(0, 80),
      remoteOk ? 1 : 0,
      Number.isInteger(minValueCents) ? Math.max(0, minValueCents) : 0,
      userId
    );

    run('DELETE FROM user_tags WHERE user_id = ?', userId);
    for (const tag of normalizeTags(tags)) {
      run('INSERT OR IGNORE INTO user_tags (user_id, tag) VALUES (?, ?)', userId, tag);
    }

    run('DELETE FROM user_categories WHERE user_id = ?', userId);
    const wanted = (Array.isArray(categories) ? categories : [categories])
      .filter((c) => c && CATEGORIES[c]);
    for (const category of wanted) {
      run('INSERT OR IGNORE INTO user_categories (user_id, category) VALUES (?, ?)', userId, category);
    }

    rebuildMatches(userId);
    return get('SELECT * FROM users WHERE id = ?', userId);
  });
}

export const profileTags = (userId) =>
  all('SELECT tag FROM user_tags WHERE user_id = ?', userId).map((r) => r.tag);
export const profileCategories = (userId) =>
  all('SELECT category FROM user_categories WHERE user_id = ?', userId).map((r) => r.category);

/* ------------------------------------------------------------------ pipeline */

const STATUSES = ['saved', 'applied', 'won', 'lost'];

/**
 * Move an opportunity through a member's pipeline. Marking it `won` with a
 * realized amount is what triggers a fee -- and that is the only place the
 * platform ever earns from an outcome.
 */
export function setPipelineStatus({ userId, opportunityId, status, realizedCents = 0, note = '' }) {
  if (!STATUSES.includes(status)) throw new Error('Unknown status.');
  const opportunity = findOpportunity(opportunityId);
  if (!opportunity) throw new Error('Opportunity not found.');

  return transact(() => {
    const existing = get(
      'SELECT * FROM pipeline WHERE user_id = ? AND opportunity_id = ?', userId, opportunityId
    );

    let pipelineId;
    if (existing) {
      pipelineId = existing.id;
      run(
        `UPDATE pipeline SET status = ?, realized_cents = ?, note = ?, updated_at = datetime('now')
         WHERE id = ?`,
        status, realizedCents, String(note ?? '').slice(0, 500), pipelineId
      );
    } else {
      pipelineId = shortId('pipe');
      run(
        `INSERT INTO pipeline (id, user_id, opportunity_id, status, realized_cents, note)
         VALUES (?,?,?,?,?,?)`,
        pipelineId, userId, opportunityId, status, realizedCents, String(note ?? '').slice(0, 500)
      );
    }

    // A win charges once. Re-marking an already-charged win does not re-charge.
    const alreadyCharged = get(
      `SELECT id FROM fees WHERE pipeline_id = ? AND status != 'reversed'`, pipelineId
    );
    if (status === 'won' && realizedCents > 0 && !alreadyCharged) {
      chargeForWin({ pipelineId, userId, opportunity, realizedCents });
    }

    return get('SELECT * FROM pipeline WHERE id = ?', pipelineId);
  });
}

function activeReferrerFor(user) {
  if (!user?.referred_by || !user.referred_at) return null;
  const days = (Date.now() - Date.parse(user.referred_at)) / 86400_000;
  return days <= REFERRAL_WINDOW_DAYS ? user.referred_by : null;
}

/**
 * Record the platform's fee on a win. Called inside the pipeline transaction.
 *
 * A waived fee is still written as a row -- with fee_cents 0 and the reason --
 * because "we chose not to charge you for this" is a fact worth keeping and
 * worth showing the member.
 */
function chargeForWin({ pipelineId, userId, opportunity, realizedCents }) {
  const user = get('SELECT * FROM users WHERE id = ?', userId);
  const referrerId = activeReferrerFor(user);

  const fee = successFee({
    categoryId: opportunity.category,
    realizedCents,
    hasReferrer: Boolean(referrerId),
    // A poster-paid fee is only collectable if an actual employer posted this
    // and accepted our terms. Aggregated listings have nobody to invoice.
    posterBillable: Boolean(opportunity.posted_by),
  });

  const feeId = shortId('fee');
  run(
    `INSERT INTO fees (
       id, pipeline_id, user_id, opportunity_id, category, payer, realized_cents,
       fee_cents, processing_cents, referral_bonus_cents, platform_net_cents,
       referrer_id, waived_reason, status)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    feeId, pipelineId, userId, opportunity.id, opportunity.category, fee.payer,
    realizedCents, fee.feeCents, fee.processingCents, fee.referralBonusCents,
    fee.platformNetCents, referrerId ?? null, fee.waivedReason ?? null,
    fee.feeCents > 0 ? 'charged' : 'waived'
  );

  if (fee.feeCents > 0) {
    const entry = (account, entryUserId, amount, kind, memo) =>
      run(
        `INSERT INTO ledger (fee_id, account, user_id, amount_cents, kind, memo)
         VALUES (?,?,?,?,?,?)`,
        feeId, account, entryUserId, amount, kind, memo
      );

    // Who is debited depends on who the category says pays.
    if (fee.payer === 'poster') {
      entry('poster', opportunity.posted_by ?? null, -fee.feeCents, 'placement_fee',
        `Placement: ${opportunity.title}`);
    } else {
      entry('member', userId, -fee.feeCents, 'success_fee',
        `Success fee: ${opportunity.title}`);
    }
    entry('processor', null, fee.processingCents, 'processing', 'Card processing');
    if (referrerId) {
      entry('referrer', referrerId, fee.referralBonusCents, 'referral_bonus',
        `Referral: ${user.name}`);
    }
    entry('platform', null, fee.platformNetCents, 'platform_revenue',
      `${CATEGORIES[opportunity.category].label} win`);
  }

  return feeId;
}

/** Reverse a fee - the win fell through, or it was charged in error. */
export function reverseFee(feeId) {
  return transact(() => {
    const fee = get('SELECT * FROM fees WHERE id = ?', feeId);
    if (!fee) throw new Error('Fee not found.');
    if (fee.status === 'reversed') throw new Error('Fee already reversed.');

    if (fee.fee_cents > 0) {
      const entry = (account, userId, amount, kind, memo) =>
        run(
          `INSERT INTO ledger (fee_id, account, user_id, amount_cents, kind, memo)
           VALUES (?,?,?,?,?,?)`,
          feeId, account, userId, amount, kind, memo
        );
      if (fee.payer === 'poster') {
        entry('poster', null, fee.fee_cents, 'placement_fee_reversed', 'Placement reversed');
      } else {
        entry('member', fee.user_id, fee.fee_cents, 'success_fee_reversed', 'Fee refunded');
      }
      entry('processor', null, -fee.processing_cents, 'processing_reversed', 'Processing reversed');
      if (fee.referrer_id) {
        entry('referrer', fee.referrer_id, -fee.referral_bonus_cents, 'referral_reversed', 'Referral reversed');
      }
      entry('platform', null, -fee.platform_net_cents, 'platform_revenue_reversed', 'Revenue reversed');
    }

    run(`UPDATE fees SET status = 'reversed' WHERE id = ?`, feeId);
    return get('SELECT * FROM fees WHERE id = ?', feeId);
  });
}

/**
 * Attempt to collect a member-paid fee from their card.
 *
 * Deliberately separate from assessing the fee: assessment happens inside the
 * pipeline transaction and must never fail because a card did, and collection
 * touches the network, which a transaction must never wait on. A fee that
 * cannot be collected stays owed and visible rather than quietly disappearing.
 */
export async function collectFee(feeId) {
  const fee = get('SELECT * FROM fees WHERE id = ?', feeId);
  if (!fee) throw new Error('Fee not found.');
  if (fee.status !== 'charged' || fee.fee_cents === 0) {
    return { ok: false, error: 'Nothing to collect on this fee.' };
  }
  if (fee.payer !== 'member') {
    return { ok: false, error: 'Poster-paid fees are invoiced, not card-charged.' };
  }
  if (fee.collected_cents >= fee.fee_cents) {
    return { ok: true, alreadyCollected: true, reference: fee.collection_ref };
  }

  const user = get('SELECT * FROM users WHERE id = ?', fee.user_id);
  const opportunity = get('SELECT title FROM opportunities WHERE id = ?', fee.opportunity_id);

  const result = await gateway.charge({
    amountCents: fee.fee_cents,
    description: `Tipoff fee: ${opportunity?.title ?? fee.opportunity_id}`,
    customerEmail: user?.email,
  });

  if (!result.ok) {
    run('UPDATE fees SET collection_error = ? WHERE id = ?', result.error, feeId);
    return result;
  }

  run(
    'UPDATE fees SET collected_cents = ?, collection_ref = ?, collection_error = NULL WHERE id = ?',
    fee.fee_cents, result.reference, feeId
  );
  return result;
}

/** Fees assessed but not yet collected - the receivables number. */
export function outstandingFees() {
  return get(
    `SELECT COALESCE(SUM(fee_cents - collected_cents), 0) AS total, COUNT(*) AS n
     FROM fees
     WHERE status = 'charged' AND payer = 'member' AND collected_cents < fee_cents`
  );
}

export function invoiceableFees() {
  return get(
    `SELECT COALESCE(SUM(fee_cents), 0) AS total, COUNT(*) AS n
     FROM fees WHERE status = 'charged' AND payer = 'poster'`
  );
}

export const pipelineFor = (userId) =>
  all(
    `SELECT p.*, o.title, o.org, o.category, o.value_cents, o.deadline_at, o.url,
            f.fee_cents, f.waived_reason, f.payer, f.status AS fee_status
     FROM pipeline p
     JOIN opportunities o ON o.id = p.opportunity_id
     LEFT JOIN fees f ON f.pipeline_id = p.id AND f.status != 'reversed'
     WHERE p.user_id = ?
     ORDER BY
       CASE p.status WHEN 'won' THEN 0 WHEN 'applied' THEN 1 WHEN 'saved' THEN 2 ELSE 3 END,
       p.updated_at DESC`,
    userId
  );

/* --------------------------------------------------------------------- plans */

export function changePlan(userId, planId) {
  const plan = PLANS[planId];
  if (!plan) throw new Error('Unknown plan.');

  return transact(() => {
    run(`UPDATE users SET plan = ?, plan_since = datetime('now') WHERE id = ?`, planId, userId);

    if (plan.monthlyCents > 0) {
      const period = new Date().toISOString().slice(0, 7);
      if (!get('SELECT id FROM subscription_charges WHERE user_id = ? AND period = ?', userId, period)) {
        run(
          `INSERT INTO subscription_charges (id, user_id, plan, amount_cents, period)
           VALUES (?,?,?,?,?)`,
          shortId('sub'), userId, planId, plan.monthlyCents, period
        );
        // Charged to their card, so it enters the books as an external debit
        // matched by a platform credit -- the same shape as any other payment.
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

/* ----------------------------------------------------------------- reporting */

export function memberStats(userId) {
  const wins = get(
    `SELECT COUNT(*) AS n, COALESCE(SUM(realized_cents),0) AS realized
     FROM pipeline WHERE user_id = ? AND status = 'won'`,
    userId
  );
  const paid = get(
    `SELECT COALESCE(SUM(fee_cents),0) AS total
     FROM fees WHERE user_id = ? AND payer = 'member' AND status = 'charged'`,
    userId
  );
  const applied = get(
    `SELECT COUNT(*) AS n FROM pipeline WHERE user_id = ? AND status IN ('applied','won','lost')`,
    userId
  );
  const referrals = get('SELECT COUNT(*) AS n FROM users WHERE referred_by = ?', userId);

  return {
    wins: wins.n,
    realizedCents: wins.realized,
    feesPaidCents: paid.total,
    netGainCents: wins.realized - paid.total,
    applied: applied.n,
    referralCount: referrals.n,
    referralEarningsCents: balanceCents(userId),
  };
}

/** What the business earned, and where it came from. */
export function platformStats() {
  const revenue = get(
    `SELECT COALESCE(SUM(amount_cents),0) AS total FROM ledger WHERE account = 'platform'`
  );
  const byKind = all(
    `SELECT kind, COALESCE(SUM(amount_cents),0) AS total, COUNT(*) AS n
     FROM ledger WHERE account = 'platform' GROUP BY kind ORDER BY total DESC`
  );
  const byCategory = all(
    `SELECT category, COUNT(*) AS n,
            COALESCE(SUM(platform_net_cents),0) AS total,
            COALESCE(SUM(realized_cents),0) AS realized
     FROM fees WHERE status = 'charged'
     GROUP BY category ORDER BY total DESC`
  );
  const realized = get(
    `SELECT COALESCE(SUM(realized_cents),0) AS total, COUNT(*) AS n
     FROM fees WHERE status IN ('charged','waived')`
  );
  const members = get(`SELECT COUNT(*) AS n FROM users WHERE role = 'member'`);
  const paying = get(`SELECT COUNT(*) AS n FROM users WHERE plan != 'free'`);
  const mrr = all(`SELECT plan, COUNT(*) AS n FROM users WHERE plan != 'free' GROUP BY plan`)
    .reduce((sum, row) => sum + (PLANS[row.plan]?.monthlyCents ?? 0) * row.n, 0);
  const waived = get(
    `SELECT COALESCE(SUM(realized_cents),0) AS realized, COUNT(*) AS n
     FROM fees WHERE status = 'waived'`
  );
  const opportunities = get('SELECT COUNT(*) AS n FROM opportunities');

  const outstanding = outstandingFees();
  const invoiceable = invoiceableFees();

  return {
    revenueCents: revenue.total,
    uncollectedCents: outstanding.total,
    uncollectedCount: outstanding.n,
    invoiceableCents: invoiceable.total,
    invoiceableCount: invoiceable.n,
    revenueByKind: byKind,
    revenueByCategory: byCategory,
    memberRealizedCents: realized.total,
    winCount: realized.n,
    memberCount: members.n,
    payingMemberCount: paying.n,
    conversionBps: members.n > 0 ? Math.round((paying.n / members.n) * 10000) : 0,
    mrrCents: mrr,
    waivedCount: waived.n,
    waivedRealizedCents: waived.realized,
    opportunityCount: opportunities.n,
    // Revenue as a share of what members actually collected through us.
    shareOfMemberGainBps:
      realized.total > 0 ? Math.round((revenue.total / realized.total) * 10000) : 0,
  };
}

export const recentFees = (limit = 30) =>
  all(
    `SELECT f.*, o.title, u.name AS member_name
     FROM fees f
     JOIN opportunities o ON o.id = f.opportunity_id
     JOIN users u ON u.id = f.user_id
     ORDER BY f.created_at DESC LIMIT ?`,
    limit
  );

export const listOpportunities = (limit = 100) =>
  all('SELECT * FROM opportunities ORDER BY posted_at DESC LIMIT ?', limit);

export { formatCents };
