import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// Point the database at a throwaway directory before src/db.js is imported.
const scratch = mkdtempSync(join(tmpdir(), 'ninety-test-'));
process.env.NINETY_DATA_DIR = scratch;
process.env.NINETY_DB = join(scratch, 'test.db');

const { balanceCents, verifyLedger, get, all } = await import('../src/db.js');
const { createUser, authenticate, startSession, userForSession, endSession } = await import('../src/auth.js');
const store = await import('../src/store.js');
const { PAYOUT_FEE_CENTS, MIN_PAYOUT_CENTS, splitSale } = await import('../src/money.js');

after(() => rmSync(scratch, { recursive: true, force: true }));

let creator, referrer, product;

before(() => {
  referrer = createUser({ email: 'ref@example.com', password: 'password123', name: 'Referrer' });
  creator = createUser({
    email: 'creator@example.com', password: 'password123', name: 'Creator',
    referralCode: referrer.referral_code,
  });
  product = store.createProduct({
    creatorId: creator.id, title: 'Test Product', summary: 'x', description: 'y', priceCents: 5000,
  });
  store.attachFile(product.id, creator.id, { fileName: 'a.zip', filePath: '/dev/null', fileSize: 10 });
});

test('signup links the referrer', () => {
  assert.equal(creator.referred_by, referrer.id);
  assert.ok(creator.referred_at);
});

test('passwords verify and wrong ones do not', () => {
  assert.ok(authenticate('creator@example.com', 'password123'));
  assert.equal(authenticate('creator@example.com', 'wrong'), null);
  assert.equal(authenticate('nobody@example.com', 'password123'), null);
});

test('email is normalised so case does not create a second account', () => {
  assert.ok(authenticate('CREATOR@Example.com  ', 'password123'));
  assert.throws(() => createUser({ email: 'Creator@example.com', password: 'password123', name: 'Dup' }));
});

test('sessions resolve and can be ended', () => {
  const session = startSession(creator.id);
  assert.equal(userForSession(session.value).id, creator.id);
  endSession(session.value);
  assert.equal(userForSession(session.value), null);
  assert.equal(userForSession(undefined), null);
});

test('a product cannot be published without a file', () => {
  const bare = store.createProduct({ creatorId: creator.id, title: 'No file', priceCents: 1000 });
  assert.throws(() => store.updateProduct(bare.id, creator.id, { published: true }), /Upload a file/);
});

test('a sale credits the creator, the referrer, and the platform exactly', () => {
  const full = store.findProduct(product.id);
  const { order, split } = store.recordSale({
    product: full, buyerEmail: 'buyer@example.com', gateway: 'mock', gatewayRef: 'ch_1',
  });

  const expected = splitSale({ grossCents: 5000, planId: 'free', hasReferrer: true });
  assert.deepEqual(
    { fee: order.platform_fee_cents, earn: order.creator_earnings_cents, bonus: order.referral_bonus_cents },
    { fee: expected.platformFeeCents, earn: expected.creatorEarningsCents, bonus: expected.referralBonusCents }
  );

  assert.equal(balanceCents(creator.id), split.creatorEarningsCents);
  assert.equal(balanceCents(referrer.id), split.referralBonusCents);
  assert.ok(verifyLedger().balanced);
});

test('the sale granted a working download', () => {
  const grant = get('SELECT token FROM downloads ORDER BY rowid DESC LIMIT 1');
  const first = store.redeemDownload(grant.token);
  assert.equal(first.ok, true);
  assert.equal(first.usesLeft, 9);
  assert.equal(store.redeemDownload('not-a-real-token').ok, false);
});

test('the sales counter moved', () => {
  assert.equal(get('SELECT sales_count FROM products WHERE id = ?', product.id).sales_count, 1);
});

test('platform revenue reflects the sale', () => {
  const stats = store.platformStats();
  const order = get('SELECT * FROM orders ORDER BY created_at DESC LIMIT 1');
  assert.equal(stats.gmvCents, 5000);
  assert.equal(stats.revenueCents, order.platform_net_cents);
  assert.equal(stats.owedToCreatorsCents, balanceCents(creator.id) + balanceCents(referrer.id));
});

test('upgrading a plan bills once per month and lowers the take', () => {
  store.changePlan(creator.id, 'pro');
  const charges = all('SELECT * FROM subscription_charges WHERE user_id = ?', creator.id);
  assert.equal(charges.length, 1);
  assert.equal(charges[0].amount_cents, 1900);

  // Switching again in the same month must not double-bill.
  store.changePlan(creator.id, 'scale');
  assert.equal(all('SELECT * FROM subscription_charges WHERE user_id = ?', creator.id).length, 1);

  const full = store.findProduct(product.id);
  const { order } = store.recordSale({
    product: full, buyerEmail: 'buyer2@example.com', gateway: 'mock', gatewayRef: 'ch_2',
  });
  assert.equal(order.take_rate_bps, 200);
  assert.ok(verifyLedger().balanced);
});

test('a payout empties the balance and keeps the fee', () => {
  const before = balanceCents(creator.id);
  assert.ok(before >= MIN_PAYOUT_CENTS, 'need a withdrawable balance for this test');

  const revenueBefore = store.platformStats().revenueCents;
  const payout = store.requestPayout(creator.id, 'bank-123');

  assert.equal(payout.amount_cents, before - PAYOUT_FEE_CENTS);
  assert.equal(balanceCents(creator.id), 0);
  assert.equal(store.platformStats().revenueCents, revenueBefore + PAYOUT_FEE_CENTS);
});

test('a payout below the minimum is refused', () => {
  assert.throws(() => store.requestPayout(creator.id, 'bank-123'), /at least/);
});

test('a refund reverses every party and cannot be applied twice', () => {
  const order = get(`SELECT * FROM orders WHERE status = 'paid' ORDER BY created_at DESC LIMIT 1`);
  const creatorBefore = balanceCents(order.creator_id);
  const revenueBefore = store.platformStats().revenueCents;

  store.refundOrder(order.id);

  assert.equal(balanceCents(order.creator_id), creatorBefore - order.creator_earnings_cents);
  assert.equal(store.platformStats().revenueCents, revenueBefore - order.platform_net_cents);
  assert.equal(get('SELECT status FROM orders WHERE id = ?', order.id).status, 'refunded');
  assert.equal(all('SELECT * FROM downloads WHERE order_id = ?', order.id).length, 0);
  assert.ok(verifyLedger().balanced);

  assert.throws(() => store.refundOrder(order.id), /already refunded/);
});

test('a product with sales is archived rather than deleted', () => {
  assert.equal(store.deleteProduct(product.id, creator.id), 'unpublished');
  assert.ok(get('SELECT id FROM products WHERE id = ?', product.id));
});

test('the books balance after everything', () => {
  const result = verifyLedger();
  assert.ok(result.balanced, JSON.stringify(result));
});
