/**
 * Tipoff - revenue engine.
 *
 * Every amount is an integer number of cents. Never a float.
 *
 * The platform earns three ways:
 *   1. Subscriptions      - access to opportunities the moment they appear
 *   2. Success fees       - a share of what a member actually collects
 *   3. Poster placement   - employers pay when a member they hired came from us
 *
 * Only (1) is unconditionally safe everywhere. See FEE_POLICY below: who is
 * allowed to be charged a success fee, and how much, is a regulated question
 * and the answer differs by category and jurisdiction.
 */

/* ------------------------------------------------------------------- plans */

/**
 * The free tier is deliberately delayed rather than crippled. Members see
 * everything -- just late enough that time-sensitive opportunities can close
 * first. That delay is the entire reason to upgrade, and the app is honest
 * about it rather than hiding it.
 */
export const PLANS = {
  free: {
    id: 'free',
    name: 'Free',
    monthlyCents: 0,
    delayHours: 72,
    matchLimit: 5,
    seats: 1,
    blurb: 'See everything, three days late.',
    features: ['All categories', 'Weekly digest', 'Missed-opportunity report'],
  },
  pro: {
    id: 'pro',
    name: 'Pro',
    monthlyCents: 2900,
    delayHours: 0,
    matchLimit: Infinity,
    seats: 1,
    blurb: 'Everything the moment it lands.',
    features: ['Zero delay', 'Unlimited matches', 'Instant alerts', 'Deadline reminders'],
  },
  agency: {
    id: 'agency',
    name: 'Agency',
    monthlyCents: 9900,
    delayHours: 0,
    matchLimit: Infinity,
    seats: 5,
    blurb: 'For teams chasing opportunities together.',
    features: ['Everything in Pro', '5 seats', 'Shared pipeline', 'API access'],
  },
};

export const DEFAULT_PLAN = 'free';

/* ------------------------------------------------------- opportunity types */

/**
 * Fee policy per category.
 *
 * `payer` is the important field, and it is a legal question, not a pricing one:
 *
 *   'poster' - the organisation posting pays on a successful hire. This is the
 *              ordinary recruitment model and is what jobs and gigs use. Charging
 *              a *work-seeker* a fee for finding them work is prohibited or
 *              tightly restricted in many places (in the UK, the Employment
 *              Agencies Act 1973; in the US, a number of states regulate or ban
 *              it outright). So we never charge the member for those.
 *
 *   'member' - the member pays out of money they would not otherwise have had.
 *              Used for recovered funds and awards. Still regulated: finder's
 *              fees for unclaimed property are capped by statute in many US
 *              states (often 10%) and can require registration. Caps below are
 *              deliberately conservative; `SUCCESS_FEES_ENABLED` can switch them
 *              off entirely per deployment.
 *
 * None of this is legal advice. Confirm both before charging in a new market.
 */
export const CATEGORIES = {
  job: {
    id: 'job',
    label: 'Job',
    payer: 'poster',
    feeBps: 1200,           // 12% of first-year salary, invoiced to the employer
    capCents: 2_000_000,    // $20,000
    valueLabel: 'Salary',
    note: 'Employer-paid. Members are never charged for finding work.',
  },
  gig: {
    id: 'gig',
    label: 'Freelance gig',
    payer: 'poster',
    feeBps: 800,
    capCents: 500_000,
    valueLabel: 'Contract value',
    note: 'Client-paid on contract award.',
  },
  grant: {
    id: 'grant',
    label: 'Grant',
    payer: 'member',
    feeBps: 400,
    capCents: 250_000,      // $2,500
    valueLabel: 'Award',
    note: 'Charged only on money actually received.',
  },
  refund: {
    id: 'refund',
    label: 'Money you are owed',
    payer: 'member',
    feeBps: 1000,
    capCents: 50_000,       // $500 - inside typical statutory finder-fee caps
    valueLabel: 'Amount recovered',
    note: 'Finder-style fee. Capped, and subject to local limits.',
  },
  benefit: {
    id: 'benefit',
    label: 'Benefit or rebate',
    payer: 'member',
    feeBps: 0,              // Never charge someone for claiming a benefit.
    capCents: 0,
    valueLabel: 'Annual value',
    note: 'Always free. Charging for benefits access is predatory and often illegal.',
  },
  opencall: {
    id: 'opencall',
    label: 'Open call',
    payer: 'member',
    feeBps: 400,
    capCents: 100_000,
    valueLabel: 'Prize or fee',
    note: 'Charged only on a won award.',
  },
};

/**
 * Master switch. With success fees off, the platform runs on subscriptions
 * alone -- which is the configuration to launch with in any market whose rules
 * you have not checked yet.
 */
export const SUCCESS_FEES_ENABLED = process.env.TIPOFF_SUCCESS_FEES !== 'off';

/** Payment processing on money we actually collect, passed through at cost. */
export const PROCESSING_PERCENT_BPS = 290;
export const PROCESSING_FIXED_CENTS = 30;

/** A member who refers another earns this share of our fee on their wins. */
export const REFERRAL_SHARE_BPS = 1000;
export const REFERRAL_WINDOW_DAYS = 365;

/* --------------------------------------------------------------- arithmetic */

/** Multiply cents by basis points, rounding half away from zero. */
export function applyBps(cents, bps) {
  assertInt(cents, 'cents');
  assertInt(bps, 'bps');
  const sign = cents < 0 ? -1 : 1;
  return sign * Math.floor((Math.abs(cents) * bps + 5000) / 10000);
}

export function processingFee(grossCents) {
  assertInt(grossCents, 'grossCents');
  return applyBps(grossCents, PROCESSING_PERCENT_BPS) + PROCESSING_FIXED_CENTS;
}

/**
 * What the platform charges when a member actually collects something.
 *
 * Returns the whole picture, including *why* a fee is zero, because "we did not
 * charge you for this" is a thing the product should be able to say out loud.
 *
 * @param {object} opts
 * @param {string} opts.categoryId
 * @param {number} opts.realizedCents      what the member actually received
 * @param {boolean} [opts.hasReferrer]
 * @param {boolean} [opts.posterBillable]  whether a poster-paid category has an
 *   actual paying poster behind it. Aggregated listings do not: nobody agreed to
 *   our terms, so there is nobody to invoice, and booking the fee anyway would
 *   put revenue on the dashboard that can never be collected.
 */
export function successFee({
  categoryId, realizedCents, hasReferrer = false, posterBillable = true,
}) {
  assertInt(realizedCents, 'realizedCents');
  if (realizedCents < 0) throw new RangeError('realized value cannot be negative');

  const category = CATEGORIES[categoryId];
  if (!category) throw new RangeError(`unknown category: ${categoryId}`);

  let feeCents = 0;
  let waivedReason = null;

  if (!SUCCESS_FEES_ENABLED) {
    waivedReason = 'Success fees are disabled on this deployment.';
  } else if (category.feeBps === 0) {
    waivedReason = category.note;
  } else if (category.payer === 'poster' && !posterBillable) {
    waivedReason = 'Aggregated listing — no poster on our terms to invoice.';
  } else {
    feeCents = applyBps(realizedCents, category.feeBps);
    if (category.capCents !== null && feeCents > category.capCents) {
      feeCents = category.capCents;
      waivedReason = `Capped at ${formatCents(category.capCents)}.`;
    }
  }

  // We only ever take a share of money the member actually has.
  if (feeCents > realizedCents) feeCents = realizedCents;

  const processingCents = feeCents > 0 ? processingFee(feeCents) : 0;
  const referralBonusCents = hasReferrer ? applyBps(feeCents, REFERRAL_SHARE_BPS) : 0;
  const platformNetCents = feeCents - processingCents - referralBonusCents;

  const result = {
    realizedCents,
    feeCents,
    processingCents,
    referralBonusCents,
    platformNetCents,
    memberKeepsCents: realizedCents - feeCents,
    payer: category.payer,
    categoryId,
    waivedReason,
  };
  assertFeeBalanced(result);
  return result;
}

/**
 * Every cent of a fee is either processing, a referral bonus, or ours.
 * Proven over the whole value range in test/money.test.js.
 */
export function assertFeeBalanced(fee) {
  const parts = fee.processingCents + fee.referralBonusCents + fee.platformNetCents;
  if (parts !== fee.feeCents) {
    throw new Error(
      `unbalanced fee: ${fee.feeCents} != processing ${fee.processingCents} + ` +
      `referral ${fee.referralBonusCents} + net ${fee.platformNetCents} (= ${parts})`
    );
  }
  if (fee.memberKeepsCents + fee.feeCents !== fee.realizedCents) {
    throw new Error('member share and fee do not reconstruct the realized amount');
  }
  if (fee.memberKeepsCents < 0) throw new Error('fee exceeded what the member received');
}

/**
 * The number that drives upgrades: what a plan's delay actually costs.
 *
 * An opportunity is missed-because-of-delay when it closed before this plan
 * would ever have shown it. This is computed from real rows, never estimated,
 * because an inflated number here is a lie that a member can check.
 */
export function wouldHaveMissed({ postedAt, deadlineAt, planId }) {
  const plan = PLANS[planId] ?? PLANS[DEFAULT_PLAN];
  if (!deadlineAt) return false;
  const visibleAt = Date.parse(postedAt) + plan.delayHours * 3600_000;
  return Date.parse(deadlineAt) < visibleAt;
}

/** When a plan would first show a given opportunity. */
export function visibleAt(postedAt, planId) {
  const plan = PLANS[planId] ?? PLANS[DEFAULT_PLAN];
  return new Date(Date.parse(postedAt) + plan.delayHours * 3600_000);
}

export function isVisibleNow(postedAt, planId, now = Date.now()) {
  return visibleAt(postedAt, planId).getTime() <= now;
}

/* ------------------------------------------------------------- presentation */

export function parseAmountToCents(input) {
  if (typeof input === 'number') return Math.round(input * 100);
  const cleaned = String(input ?? '').replace(/[^0-9.]/g, '');
  if (cleaned === '' || !/^\d*\.?\d*$/.test(cleaned)) return NaN;
  const value = Number.parseFloat(cleaned);
  return Number.isFinite(value) ? Math.round(value * 100) : NaN;
}

export function formatCents(cents, { withSign = false } = {}) {
  const n = Number(cents) || 0;
  const sign = n < 0 ? '-' : withSign && n > 0 ? '+' : '';
  const abs = Math.abs(n);
  return `${sign}$${Math.floor(abs / 100).toLocaleString('en-US')}.${String(abs % 100).padStart(2, '0')}`;
}

/** Compact money for dense lists: $48K, $1.2M. */
export function formatCompact(cents) {
  const dollars = Math.round((Number(cents) || 0) / 100);
  if (dollars >= 1_000_000) return `$${(dollars / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`;
  if (dollars >= 1_000) return `$${Math.round(dollars / 1_000)}K`;
  return `$${dollars.toLocaleString('en-US')}`;
}

export function formatBps(bps) {
  const pct = bps / 100;
  return `${Number.isInteger(pct) ? pct : pct.toFixed(1)}%`;
}

/** "in 4 hours", "in 3 days", "closed" - deadlines are the whole product. */
export function timeUntil(deadlineAt, now = Date.now()) {
  if (!deadlineAt) return { text: 'No deadline', urgent: false, closed: false };
  const ms = Date.parse(deadlineAt) - now;
  if (ms <= 0) return { text: 'Closed', urgent: false, closed: true };
  const hours = ms / 3600_000;
  if (hours < 1) return { text: `${Math.max(1, Math.round(ms / 60_000))} min left`, urgent: true, closed: false };
  if (hours < 48) return { text: `${Math.round(hours)}h left`, urgent: true, closed: false };
  const days = Math.round(hours / 24);
  return { text: `${days}d left`, urgent: days <= 7, closed: false };
}

function assertInt(value, label) {
  if (!Number.isInteger(value)) {
    throw new TypeError(`${label} must be an integer number of cents, got ${value}`);
  }
}
