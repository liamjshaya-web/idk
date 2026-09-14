import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  splitSale, applyBps, processingFee, comparePlans, bestPlanFor,
  parsePriceToCents, formatCents, PLANS, MIN_PRICE_CENTS,
  PROCESSING_FIXED_CENTS, REFERRAL_SHARE_BPS,
} from '../src/money.js';

test('applyBps rounds half away from zero', () => {
  assert.equal(applyBps(100, 1000), 10);      // 10% of $1.00
  assert.equal(applyBps(1, 5000), 1);         // 0.5c rounds up to 1c
  assert.equal(applyBps(3, 5000), 2);         // 1.5c rounds up to 2c
  assert.equal(applyBps(0, 1000), 0);
  assert.equal(applyBps(-100, 1000), -10);
});

test('applyBps rejects non-integer cents', () => {
  assert.throws(() => applyBps(10.5, 1000), TypeError);
  assert.throws(() => applyBps(NaN, 1000), TypeError);
});

test('processing fee is percentage plus fixed', () => {
  assert.equal(processingFee(10000), 290 + PROCESSING_FIXED_CENTS);
  assert.equal(processingFee(100), 3 + PROCESSING_FIXED_CENTS);
});

test('a sale accounts for every cent, across the whole price range', () => {
  for (let gross = MIN_PRICE_CENTS; gross <= 200_00; gross += 7) {
    for (const planId of Object.keys(PLANS)) {
      for (const hasReferrer of [false, true]) {
        const s = splitSale({ grossCents: gross, planId, hasReferrer });
        assert.equal(
          s.processingCents + s.platformFeeCents + s.creatorEarningsCents,
          s.grossCents,
          `gross ${gross} plan ${planId} referrer ${hasReferrer}`
        );
        assert.equal(s.referralBonusCents + s.platformNetCents, s.platformFeeCents);
        assert.ok(s.creatorEarningsCents >= 0);
        assert.ok(s.platformNetCents >= 0);
        assert.ok(Number.isInteger(s.creatorEarningsCents));
      }
    }
  }
});

test('a sale accounts for every cent at large amounts', () => {
  for (const gross of [1000_00, 5000_00, 50_000_00, 100_000_00]) {
    const s = splitSale({ grossCents: gross, planId: 'free', hasReferrer: true });
    assert.equal(s.processingCents + s.platformFeeCents + s.creatorEarningsCents, gross);
    assert.equal(s.referralBonusCents + s.platformNetCents, s.platformFeeCents);
  }
});

test('the platform fee is charged on net, not gross', () => {
  const s = splitSale({ grossCents: 10000, planId: 'free' });
  const net = 10000 - s.processingCents;
  assert.equal(s.platformFeeCents, Math.floor((net * 1000 + 5000) / 10000));
  // Charging on gross would be 1000; charging on net is less. Creator's favour.
  assert.ok(s.platformFeeCents < 1000);
});

test('a cheaper plan always leaves the creator more per sale', () => {
  const free = splitSale({ grossCents: 5000, planId: 'free' });
  const pro = splitSale({ grossCents: 5000, planId: 'pro' });
  const scale = splitSale({ grossCents: 5000, planId: 'scale' });
  assert.ok(pro.creatorEarningsCents > free.creatorEarningsCents);
  assert.ok(scale.creatorEarningsCents > pro.creatorEarningsCents);
});

test('a referral reduces platform net but never the creator earnings', () => {
  const plain = splitSale({ grossCents: 5000, planId: 'free', hasReferrer: false });
  const referred = splitSale({ grossCents: 5000, planId: 'free', hasReferrer: true });
  assert.equal(plain.creatorEarningsCents, referred.creatorEarningsCents);
  assert.ok(referred.platformNetCents < plain.platformNetCents);
  assert.equal(referred.referralBonusCents, applyBps(plain.platformFeeCents, REFERRAL_SHARE_BPS));
});

test('an unknown plan falls back to the default take rate', () => {
  const unknown = splitSale({ grossCents: 5000, planId: 'enterprise-lol' });
  const free = splitSale({ grossCents: 5000, planId: 'free' });
  assert.equal(unknown.platformFeeCents, free.platformFeeCents);
});

test('sales below the minimum are refused', () => {
  assert.throws(() => splitSale({ grossCents: 99 }), RangeError);
  assert.throws(() => splitSale({ grossCents: 0 }), RangeError);
});

test('bestPlanFor picks free at low volume and scale at high volume', () => {
  assert.equal(bestPlanFor(2900, 1).plan.id, 'free');
  assert.equal(bestPlanFor(2900, 500).plan.id, 'scale');
});

test('comparePlans nets out the monthly fee', () => {
  const rows = comparePlans(10000, 1);
  const pro = rows.find((r) => r.plan.id === 'pro');
  assert.equal(
    pro.monthlyEarningsCents,
    pro.perSaleEarningsCents - PLANS.pro.monthlyCents
  );
});

test('price parsing handles the ways people type money', () => {
  assert.equal(parsePriceToCents('29'), 2900);
  assert.equal(parsePriceToCents('29.99'), 2999);
  assert.equal(parsePriceToCents('$1,299.50'), 129950);
  assert.equal(parsePriceToCents(19.99), 1999);
  assert.ok(Number.isNaN(parsePriceToCents('free')));
  assert.ok(Number.isNaN(parsePriceToCents('')));
});

test('formatCents renders money the way a human reads it', () => {
  assert.equal(formatCents(0), '$0.00');
  assert.equal(formatCents(5), '$0.05');
  assert.equal(formatCents(123456789), '$1,234,567.89');
  assert.equal(formatCents(-2500), '-$25.00');
  assert.equal(formatCents(2500, { withSign: true }), '+$25.00');
});
