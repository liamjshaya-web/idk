import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  applyBps, processingFee, successFee, wouldHaveMissed, visibleAt, isVisibleNow,
  parseAmountToCents, formatCents, formatCompact, timeUntil,
  CATEGORIES, PLANS, REFERRAL_SHARE_BPS,
} from '../src/money.js';

test('applyBps rounds half away from zero', () => {
  assert.equal(applyBps(100, 1000), 10);
  assert.equal(applyBps(1, 5000), 1);
  assert.equal(applyBps(3, 5000), 2);
  assert.equal(applyBps(-100, 1000), -10);
  assert.throws(() => applyBps(1.5, 100), TypeError);
});

test('processing is percentage plus fixed', () => {
  assert.equal(processingFee(10000), 290 + 30);
});

test('every fee accounts for every cent, across categories and values', () => {
  for (const categoryId of Object.keys(CATEGORIES)) {
    for (let realized = 0; realized <= 500_00; realized += 137) {
      for (const hasReferrer of [false, true]) {
        const fee = successFee({ categoryId, realizedCents: realized, hasReferrer });
        assert.equal(
          fee.processingCents + fee.referralBonusCents + fee.platformNetCents,
          fee.feeCents,
          `${categoryId} @ ${realized}`
        );
        assert.equal(fee.memberKeepsCents + fee.feeCents, fee.realizedCents);
        assert.ok(fee.memberKeepsCents >= 0);
        assert.ok(fee.feeCents >= 0);
      }
    }
  }
});

test('fees are capped and the cap is reported', () => {
  const huge = successFee({ categoryId: 'refund', realizedCents: 10_000_00 });
  assert.equal(huge.feeCents, CATEGORIES.refund.capCents);
  assert.match(huge.waivedReason, /Capped/);
});

test('benefits are never charged for', () => {
  const fee = successFee({ categoryId: 'benefit', realizedCents: 500_00 });
  assert.equal(fee.feeCents, 0);
  assert.equal(fee.memberKeepsCents, 500_00);
  assert.match(fee.waivedReason, /predatory/);
});

test('job and gig fees are billed to the poster, never the member', () => {
  for (const categoryId of ['job', 'gig']) {
    assert.equal(CATEGORIES[categoryId].payer, 'poster');
    const fee = successFee({ categoryId, realizedCents: 50_000_00 });
    assert.equal(fee.payer, 'poster');
  }
});

test('a poster-paid fee is waived when there is no poster to invoice', () => {
  const aggregated = successFee({ categoryId: 'job', realizedCents: 80_000_00, posterBillable: false });
  assert.equal(aggregated.feeCents, 0);
  assert.match(aggregated.waivedReason, /Aggregated/);

  const posted = successFee({ categoryId: 'job', realizedCents: 80_000_00, posterBillable: true });
  assert.ok(posted.feeCents > 0);
});

test('a referral takes its share out of our margin, not the member\'s money', () => {
  const plain = successFee({ categoryId: 'refund', realizedCents: 200_00 });
  const referred = successFee({ categoryId: 'refund', realizedCents: 200_00, hasReferrer: true });
  assert.equal(plain.memberKeepsCents, referred.memberKeepsCents);
  assert.equal(referred.referralBonusCents, applyBps(plain.feeCents, REFERRAL_SHARE_BPS));
  assert.ok(referred.platformNetCents < plain.platformNetCents);
});

test('a fee never exceeds what the member received', () => {
  for (const categoryId of Object.keys(CATEGORIES)) {
    for (const realized of [0, 1, 50, 100]) {
      const fee = successFee({ categoryId, realizedCents: realized });
      assert.ok(fee.feeCents <= realized, `${categoryId} @ ${realized}`);
    }
  }
});

test('an unknown category is refused rather than charged at a default rate', () => {
  assert.throws(() => successFee({ categoryId: 'nonsense', realizedCents: 100 }), RangeError);
});

test('negative realized amounts are refused', () => {
  assert.throws(() => successFee({ categoryId: 'refund', realizedCents: -100 }), RangeError);
});

/* ------------------------------------------------------- the delay mechanic */

const iso = (msFromNow) => new Date(Date.now() + msFromNow).toISOString();

test('a paid plan can never miss anything to a delay', () => {
  for (const planId of ['pro', 'agency']) {
    assert.equal(PLANS[planId].delayHours, 0);
    assert.equal(
      wouldHaveMissed({ postedAt: iso(-5 * 3600_000), deadlineAt: iso(-1000), planId }),
      false
    );
  }
});

test('free members miss what closes inside their delay window', () => {
  // Posted 5 days ago, closed 4 days ago: a 72h delay would have revealed it
  // 2 days ago, which is after it closed.
  assert.equal(
    wouldHaveMissed({
      postedAt: iso(-5 * 86400_000), deadlineAt: iso(-4 * 86400_000), planId: 'free',
    }),
    true
  );
  // Posted 10 days ago, closed yesterday: visible after 3 days, plenty of time.
  assert.equal(
    wouldHaveMissed({
      postedAt: iso(-10 * 86400_000), deadlineAt: iso(-1 * 86400_000), planId: 'free',
    }),
    false
  );
});

test('an opportunity with no deadline is never missed', () => {
  assert.equal(wouldHaveMissed({ postedAt: iso(-9e7), deadlineAt: null, planId: 'free' }), false);
});

test('visibility respects the plan delay', () => {
  const posted = iso(-1 * 3600_000); // one hour ago
  assert.equal(isVisibleNow(posted, 'pro'), true);
  assert.equal(isVisibleNow(posted, 'free'), false);
  assert.equal(
    visibleAt(posted, 'free').getTime() - Date.parse(posted),
    PLANS.free.delayHours * 3600_000
  );
});

/* ------------------------------------------------------------- presentation */

test('amount parsing handles the ways people type money', () => {
  assert.equal(parseAmountToCents('2400'), 240000);
  assert.equal(parseAmountToCents('$1,299.50'), 129950);
  assert.equal(parseAmountToCents(19.99), 1999);
  assert.ok(Number.isNaN(parseAmountToCents('')));
});

test('money formats the way a human reads it', () => {
  assert.equal(formatCents(0), '$0.00');
  assert.equal(formatCents(123456789), '$1,234,567.89');
  assert.equal(formatCents(-2500), '-$25.00');
  assert.equal(formatCompact(8_500_000), '$85K');
  assert.equal(formatCompact(250_000_000), '$2.5M');
  assert.equal(formatCompact(42_00), '$42');
});

test('deadlines read as urgency', () => {
  const now = Date.now();
  assert.equal(timeUntil(new Date(now - 1000).toISOString(), now).closed, true);
  assert.equal(timeUntil(new Date(now + 30 * 60_000).toISOString(), now).urgent, true);
  assert.equal(timeUntil(new Date(now + 20 * 86400_000).toISOString(), now).urgent, false);
  assert.equal(timeUntil(null).text, 'No deadline');
});
