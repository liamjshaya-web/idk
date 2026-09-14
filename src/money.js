/**
 * Ninety - revenue engine.
 *
 * Every amount in this codebase is an integer number of cents. Never a float.
 * Floats lose fractions of a cent, and fractions of a cent across a million
 * transactions are real money that has to come from somewhere.
 */

/**
 * Plans. The take rate is the lever: creators who earn more upgrade to keep
 * more of each sale, which means the platform captures recurring subscription
 * revenue on top of a (smaller) slice of a much larger volume.
 */
export const PLANS = {
  free: {
    id: 'free',
    name: 'Free',
    monthlyCents: 0,
    takeRateBps: 1000, // 10.0%
    blurb: 'Start selling today. No monthly fee.',
    features: ['Unlimited products', 'Instant payouts', 'Hosted storefront'],
  },
  pro: {
    id: 'pro',
    name: 'Pro',
    monthlyCents: 1900,
    takeRateBps: 500, // 5.0%
    blurb: 'Pays for itself once you clear ~$380/mo in sales.',
    features: ['Everything in Free', 'Custom domain', 'Email capture', 'Discount codes'],
  },
  scale: {
    id: 'scale',
    name: 'Scale',
    monthlyCents: 9900,
    takeRateBps: 200, // 2.0%
    blurb: 'Pays for itself once you clear ~$2,700/mo in sales.',
    features: ['Everything in Pro', 'Affiliate program', 'Priority payouts', 'API access'],
  },
};

export const DEFAULT_PLAN = 'free';

/** Payment processing, passed through at cost. Mirrors standard card pricing. */
export const PROCESSING_PERCENT_BPS = 290; // 2.9%
export const PROCESSING_FIXED_CENTS = 30; // + 30c

/** Flat fee deducted when a creator withdraws their balance. */
export const PAYOUT_FEE_CENTS = 50;

/** A referring creator earns this share of the platform's fee on their
 *  referee's sales, for REFERRAL_WINDOW_DAYS. It costs the platform a slice of
 *  margin and buys creator acquisition that would otherwise cost far more. */
export const REFERRAL_SHARE_BPS = 1000; // 10% of the platform fee
export const REFERRAL_WINDOW_DAYS = 365;

/** Minimum balance a creator can withdraw, so payout fees stay worth charging. */
export const MIN_PAYOUT_CENTS = 1000;

/** Hard floor on a product price. Below this, processing eats the whole sale. */
export const MIN_PRICE_CENTS = 100;
export const MAX_PRICE_CENTS = 100_000_00;

/**
 * Multiply a cent amount by a rate in basis points, rounding half away from
 * zero. Exported because every fee in the system must round identically.
 */
export function applyBps(cents, bps) {
  assertInt(cents, 'cents');
  assertInt(bps, 'bps');
  const sign = cents < 0 ? -1 : 1;
  const magnitude = Math.abs(cents) * bps;
  // Round half up on the magnitude, then restore the sign.
  return sign * Math.floor((magnitude + 5000) / 10000);
}

export function processingFee(grossCents) {
  assertInt(grossCents, 'grossCents');
  return applyBps(grossCents, PROCESSING_PERCENT_BPS) + PROCESSING_FIXED_CENTS;
}

export function takeRateBpsForPlan(planId) {
  const plan = PLANS[planId] ?? PLANS[DEFAULT_PLAN];
  return plan.takeRateBps;
}

/**
 * Split a single sale into its constituent parts.
 *
 * The invariant this function guarantees, and that `test/money.test.js` proves
 * over thousands of cases:
 *
 *   gross = processing + platformFee + creatorEarnings
 *   platformFee = platformNet + referralBonus
 *
 * Not "approximately". Exactly. Every cent is accounted to somebody.
 *
 * @param {object} opts
 * @param {number} opts.grossCents      what the buyer paid
 * @param {string} [opts.planId]        the seller's plan, sets the take rate
 * @param {boolean} [opts.hasReferrer]  whether an active referral applies
 * @returns {{grossCents:number, processingCents:number, platformFeeCents:number,
 *            creatorEarningsCents:number, referralBonusCents:number,
 *            platformNetCents:number, takeRateBps:number}}
 */
export function splitSale({ grossCents, planId = DEFAULT_PLAN, hasReferrer = false }) {
  assertInt(grossCents, 'grossCents');
  if (grossCents < MIN_PRICE_CENTS) {
    throw new RangeError(`sale must be at least ${MIN_PRICE_CENTS} cents, got ${grossCents}`);
  }

  const processingCents = processingFee(grossCents);
  const netCents = grossCents - processingCents;

  const takeRateBps = takeRateBpsForPlan(planId);
  // The platform fee is charged on the net, after processing. Charging on the
  // gross would mean the creator pays our fee on money we never received.
  let platformFeeCents = applyBps(netCents, takeRateBps);

  // Never let fees exceed what actually arrived.
  if (platformFeeCents > netCents) platformFeeCents = netCents;
  if (platformFeeCents < 0) platformFeeCents = 0;

  const creatorEarningsCents = netCents - platformFeeCents;

  const referralBonusCents = hasReferrer ? applyBps(platformFeeCents, REFERRAL_SHARE_BPS) : 0;
  const platformNetCents = platformFeeCents - referralBonusCents;

  const split = {
    grossCents,
    processingCents,
    platformFeeCents,
    creatorEarningsCents,
    referralBonusCents,
    platformNetCents,
    takeRateBps,
  };

  assertBalanced(split);
  return split;
}

/** Throws if a split does not account for every cent. Called on every sale. */
export function assertBalanced(split) {
  const {
    grossCents, processingCents, platformFeeCents,
    creatorEarningsCents, referralBonusCents, platformNetCents,
  } = split;

  const distributed = processingCents + platformFeeCents + creatorEarningsCents;
  if (distributed !== grossCents) {
    throw new Error(
      `unbalanced sale: gross ${grossCents} != processing ${processingCents} + ` +
      `platform ${platformFeeCents} + creator ${creatorEarningsCents} (= ${distributed})`
    );
  }
  if (referralBonusCents + platformNetCents !== platformFeeCents) {
    throw new Error(
      `unbalanced platform fee: ${platformFeeCents} != referral ${referralBonusCents} + ` +
      `net ${platformNetCents}`
    );
  }
  if (creatorEarningsCents < 0 || platformNetCents < 0 || referralBonusCents < 0) {
    throw new Error('split produced a negative component');
  }
}

/**
 * What a creator nets on a sale, per plan. Powers the pricing-page calculator,
 * which is the single most persuasive thing on a creator marketplace.
 */
export function comparePlans(grossCents, monthlySalesCount = 1) {
  return Object.values(PLANS).map((plan) => {
    const per = splitSale({ grossCents, planId: plan.id });
    const monthlyEarnings = per.creatorEarningsCents * monthlySalesCount;
    return {
      plan,
      perSaleEarningsCents: per.creatorEarningsCents,
      monthlyEarningsCents: monthlyEarnings - plan.monthlyCents,
      monthlyFeesCents: per.platformFeeCents * monthlySalesCount + plan.monthlyCents,
    };
  });
}

/** The cheapest plan for a given monthly volume. Used to nudge upgrades. */
export function bestPlanFor(grossCents, monthlySalesCount) {
  const rows = comparePlans(grossCents, monthlySalesCount);
  return rows.reduce((best, row) =>
    row.monthlyEarningsCents > best.monthlyEarningsCents ? row : best
  );
}

export function parsePriceToCents(input) {
  if (typeof input === 'number') return Math.round(input * 100);
  const cleaned = String(input ?? '').replace(/[^0-9.]/g, '');
  if (cleaned === '' || !/^\d*\.?\d*$/.test(cleaned)) return NaN;
  const value = Number.parseFloat(cleaned);
  if (!Number.isFinite(value)) return NaN;
  return Math.round(value * 100);
}

export function formatCents(cents, { withSign = false } = {}) {
  const n = Number(cents) || 0;
  const sign = n < 0 ? '-' : withSign && n > 0 ? '+' : '';
  const abs = Math.abs(n);
  const dollars = Math.floor(abs / 100).toLocaleString('en-US');
  const rest = String(abs % 100).padStart(2, '0');
  return `${sign}$${dollars}.${rest}`;
}

export function formatBps(bps) {
  const pct = bps / 100;
  return `${Number.isInteger(pct) ? pct : pct.toFixed(1)}%`;
}

function assertInt(value, label) {
  if (!Number.isInteger(value)) {
    throw new TypeError(`${label} must be an integer number of cents, got ${value}`);
  }
}
