import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const scratch = mkdtempSync(join(tmpdir(), 'tipoff-match-'));
process.env.TIPOFF_DATA_DIR = scratch;
process.env.TIPOFF_DB = join(scratch, 'm.db');

const { createUser } = await import('../src/auth.js');
const store = await import('../src/store.js');
const match = await import('../src/match.js');
const { verifyLedger, balanceCents, get, all } = await import('../src/db.js');

after(() => rmSync(scratch, { recursive: true, force: true }));

const ago = (h) => new Date(Date.now() - h * 3600_000).toISOString().slice(0, 19).replace('T', ' ');
const ahead = (h) => new Date(Date.now() + h * 3600_000).toISOString().slice(0, 19).replace('T', ' ');

let member, referrer, employer;

before(() => {
  referrer = createUser({ email: 'ref@t.dev', password: 'password123', name: 'Referrer' });
  member = createUser({
    email: 'm@t.dev', password: 'password123', name: 'Member', referralCode: referrer.referral_code,
  });
  employer = createUser({ email: 'emp@t.dev', password: 'password123', name: 'Employer' });
  store.updateProfile(member.id, {
    headline: 'Designer', location: 'Manchester', remoteOk: true, minValueCents: 0,
    tags: 'motion-design, branding', categories: ['grant', 'gig', 'refund', 'benefit', 'job'],
  });
});

test('matching scores on tag overlap and explains itself', () => {
  const hit = store.createOpportunity({
    category: 'gig', title: 'Motion work', org: 'Studio', valueCents: 100_000,
    remote: true, postedAt: ago(200), deadlineAt: ahead(200), tags: 'motion-design, branding',
  });
  const matched = get(
    'SELECT * FROM matches WHERE user_id = ? AND opportunity_id = ?', member.id, hit.id
  );
  assert.ok(matched, 'a strongly overlapping opportunity should match');
  assert.ok(matched.score >= match.MATCH_THRESHOLD);
  assert.match(matched.reasons, /motion-design/);
});

test('an unrelated opportunity does not match', () => {
  const miss = store.createOpportunity({
    category: 'job', title: 'Welding apprenticeship', org: 'Foundry', valueCents: 100_000,
    remote: false, location: 'Aberdeen', postedAt: ago(200), deadlineAt: ahead(200),
    tags: 'welding, fabrication',
  });
  assert.equal(
    get('SELECT * FROM matches WHERE user_id = ? AND opportunity_id = ?', member.id, miss.id),
    undefined
  );
});

test('a value below the member\'s floor is excluded', () => {
  store.updateProfile(member.id, {
    headline: 'Designer', location: 'Manchester', remoteOk: true, minValueCents: 500_00,
    tags: 'motion-design, branding', categories: ['gig'],
  });
  const cheap = store.createOpportunity({
    category: 'gig', title: 'Tiny job', org: 'Someone', valueCents: 100_00,
    remote: true, postedAt: ago(200), deadlineAt: ahead(200), tags: 'motion-design, branding',
  });
  assert.equal(
    get('SELECT * FROM matches WHERE user_id = ? AND opportunity_id = ?', member.id, cheap.id),
    undefined
  );
  // Restore a permissive profile for the remaining tests.
  store.updateProfile(member.id, {
    headline: 'Designer', location: 'Manchester', remoteOk: true, minValueCents: 0,
    tags: 'motion-design, branding', categories: ['grant', 'gig', 'refund', 'benefit', 'job'],
  });
});

test('the free plan delay hides recent opportunities from the feed', () => {
  const fresh = store.createOpportunity({
    category: 'gig', title: 'Posted an hour ago', org: 'Fresh', valueCents: 200_000,
    remote: true, postedAt: ago(1), deadlineAt: ahead(300), tags: 'motion-design',
  });

  const freeFeed = match.feedFor(member.id, { planId: 'free' }).map((o) => o.id);
  const proFeed = match.feedFor(member.id, { planId: 'pro' }).map((o) => o.id);

  assert.ok(!freeFeed.includes(fresh.id), 'free plan must not see a 1-hour-old post');
  assert.ok(proFeed.includes(fresh.id), 'pro plan must see it immediately');

  const locked = match.lockedFor(member.id, { planId: 'free' }).map((o) => o.id);
  assert.ok(locked.includes(fresh.id), 'it should appear as locked instead');
  assert.deepEqual(match.lockedFor(member.id, { planId: 'pro' }), []);
});

test('the missed report counts only what the delay actually cost', () => {
  // Closed inside the 72h window: genuinely missed by a free member.
  store.createOpportunity({
    category: 'grant', title: 'Closed too fast', org: 'Trust', valueCents: 300_000,
    remote: true, postedAt: ago(40), deadlineAt: ago(10), tags: 'motion-design, branding',
  });
  // Open for three weeks before closing: a free member had ample time.
  store.createOpportunity({
    category: 'grant', title: 'Closed slowly', org: 'Trust', valueCents: 300_000,
    remote: true, postedAt: ago(500), deadlineAt: ago(10), tags: 'motion-design, branding',
  });

  const free = match.missedFor(member.id, { planId: 'free' });
  const titles = free.opportunities.map((o) => o.title);
  assert.ok(titles.includes('Closed too fast'));
  assert.ok(!titles.includes('Closed slowly'), 'a slow close is not the delay\'s fault');
  assert.equal(free.totalValueCents, 300_000);

  // The core promise of the paid tier.
  assert.equal(match.missedFor(member.id, { planId: 'pro' }).count, 0);
});

test('rebuilding matches is idempotent and preserves the original match date', () => {
  const before = all('SELECT * FROM matches WHERE user_id = ?', member.id);
  match.rebuildMatches(member.id);
  const after = all('SELECT * FROM matches WHERE user_id = ?', member.id);
  assert.equal(before.length, after.length);
  assert.deepEqual(before.map((m) => m.created_at).sort(), after.map((m) => m.created_at).sort());
});

/* ------------------------------------------------------------------- money */

test('winning a member-paid category charges a balanced fee', () => {
  const refund = store.createOpportunity({
    category: 'refund', title: 'Overpaid rates', org: 'Council', valueCents: 120_000,
    postedAt: ago(200), deadlineAt: ahead(200), tags: 'motion-design, branding',
  });
  store.setPipelineStatus({
    userId: member.id, opportunityId: refund.id, status: 'won', realizedCents: 120_000,
  });

  const fee = get('SELECT * FROM fees WHERE opportunity_id = ?', refund.id);
  assert.equal(fee.payer, 'member');
  assert.equal(fee.fee_cents, 12_000); // 10% of $1,200
  assert.equal(fee.status, 'charged');
  assert.equal(balanceCents(referrer.id), fee.referral_bonus_cents);
  assert.ok(verifyLedger().balanced);
});

test('winning a benefit is recorded but never charged', () => {
  const benefit = store.createOpportunity({
    category: 'benefit', title: 'Council tax discount', org: 'Council', valueCents: 60_000,
    postedAt: ago(200), deadlineAt: ahead(200), tags: 'motion-design',
  });
  store.setPipelineStatus({
    userId: member.id, opportunityId: benefit.id, status: 'won', realizedCents: 60_000,
  });
  const fee = get('SELECT * FROM fees WHERE opportunity_id = ?', benefit.id);
  assert.equal(fee.fee_cents, 0);
  assert.equal(fee.status, 'waived');
  assert.match(fee.waived_reason, /predatory/);
  assert.ok(verifyLedger().balanced);
});

test('an aggregated job win bills nobody, a posted one bills the employer', () => {
  const aggregated = store.createOpportunity({
    category: 'job', title: 'Scraped role', org: 'Elsewhere', valueCents: 5_000_000,
    remote: true, postedAt: ago(200), deadlineAt: ahead(200), tags: 'motion-design',
  });
  store.setPipelineStatus({
    userId: member.id, opportunityId: aggregated.id, status: 'won', realizedCents: 5_000_000,
  });
  const aggFee = get('SELECT * FROM fees WHERE opportunity_id = ?', aggregated.id);
  assert.equal(aggFee.fee_cents, 0);
  assert.match(aggFee.waived_reason, /Aggregated/);

  const posted = store.createOpportunity({
    category: 'job', title: 'Posted role', org: 'Employer Ltd', valueCents: 5_000_000,
    remote: true, postedAt: ago(200), deadlineAt: ahead(200), tags: 'motion-design',
    postedBy: employer.id,
  });
  store.setPipelineStatus({
    userId: member.id, opportunityId: posted.id, status: 'won', realizedCents: 5_000_000,
  });
  const postedFee = get('SELECT * FROM fees WHERE opportunity_id = ?', posted.id);
  assert.ok(postedFee.fee_cents > 0);
  assert.equal(postedFee.payer, 'poster');
  // The member is never debited for a poster-paid fee.
  const memberDebits = all(
    `SELECT * FROM ledger WHERE fee_id = ? AND account = 'member'`, postedFee.id
  );
  assert.equal(memberDebits.length, 0);
  assert.ok(verifyLedger().balanced);
});

test('re-marking an already-charged win does not charge twice', () => {
  const opp = store.createOpportunity({
    category: 'refund', title: 'Double charge test', org: 'Council', valueCents: 90_000,
    postedAt: ago(200), deadlineAt: ahead(200), tags: 'motion-design',
  });
  store.setPipelineStatus({
    userId: member.id, opportunityId: opp.id, status: 'won', realizedCents: 90_000,
  });
  store.setPipelineStatus({
    userId: member.id, opportunityId: opp.id, status: 'won', realizedCents: 90_000,
  });
  assert.equal(all('SELECT * FROM fees WHERE opportunity_id = ?', opp.id).length, 1);
  assert.ok(verifyLedger().balanced);
});

test('a win with no realized amount is tracked but not charged', () => {
  const opp = store.createOpportunity({
    category: 'refund', title: 'Won but unpaid yet', org: 'Council', valueCents: 90_000,
    postedAt: ago(200), deadlineAt: ahead(200), tags: 'motion-design',
  });
  store.setPipelineStatus({ userId: member.id, opportunityId: opp.id, status: 'won' });
  assert.equal(all('SELECT * FROM fees WHERE opportunity_id = ?', opp.id).length, 0);
});

test('reversing a fee unwinds every party', () => {
  const fee = get(`SELECT * FROM fees WHERE payer = 'member' AND status = 'charged' LIMIT 1`);
  const revenueBefore = store.platformStats().revenueCents;
  const referrerBefore = balanceCents(referrer.id);

  store.reverseFee(fee.id);

  assert.equal(store.platformStats().revenueCents, revenueBefore - fee.platform_net_cents);
  assert.equal(balanceCents(referrer.id), referrerBefore - fee.referral_bonus_cents);
  assert.ok(verifyLedger().balanced);
  assert.throws(() => store.reverseFee(fee.id), /already reversed/);
});

test('subscriptions bill once per month and balance', () => {
  store.changePlan(member.id, 'pro');
  store.changePlan(member.id, 'agency');
  assert.equal(all('SELECT * FROM subscription_charges WHERE user_id = ?', member.id).length, 1);
  assert.ok(verifyLedger().balanced);
});

test('member stats reconstruct net gain', () => {
  const stats = store.memberStats(member.id);
  assert.equal(stats.netGainCents, stats.realizedCents - stats.feesPaidCents);
  assert.ok(stats.wins > 0);
});

test('the books balance after everything', () => {
  const result = verifyLedger();
  assert.ok(result.balanced, JSON.stringify(result));
});

/* --------------------------------------------------------------- collection */

test('a member fee is assessed and then collected separately', async () => {
  const opp = store.createOpportunity({
    category: 'refund', title: 'Collectable refund', org: 'Council', valueCents: 200_000,
    postedAt: ago(300), deadlineAt: ahead(300), tags: 'motion-design, branding',
  });
  store.setPipelineStatus({
    userId: member.id, opportunityId: opp.id, status: 'won', realizedCents: 200_000,
  });
  const fee = get('SELECT * FROM fees WHERE opportunity_id = ?', opp.id);

  // Assessed but not yet collected: that is a receivable, not revenue.
  assert.equal(fee.collected_cents, 0);
  assert.ok(store.platformStats().uncollectedCents >= fee.fee_cents);

  const result = await store.collectFee(fee.id);
  assert.equal(result.ok, true);

  const after = get('SELECT * FROM fees WHERE id = ?', fee.id);
  assert.equal(after.collected_cents, fee.fee_cents);
  assert.ok(after.collection_ref);

  // Collecting twice does not double-charge.
  const again = await store.collectFee(fee.id);
  assert.equal(again.alreadyCollected, true);
});

test('a declined card leaves the fee owed rather than losing it', async () => {
  const decliner = createUser({
    email: 'decline@t.dev', password: 'password123', name: 'Declines',
  });
  store.updateProfile(decliner.id, {
    headline: 'x', location: '', remoteOk: true, minValueCents: 0,
    tags: 'motion-design', categories: ['refund'],
  });
  const opp = store.createOpportunity({
    category: 'refund', title: 'Uncollectable', org: 'Council', valueCents: 150_000,
    postedAt: ago(300), deadlineAt: ahead(300), tags: 'motion-design',
  });
  store.setPipelineStatus({
    userId: decliner.id, opportunityId: opp.id, status: 'won', realizedCents: 150_000,
  });
  const fee = get('SELECT * FROM fees WHERE opportunity_id = ? AND user_id = ?', opp.id, decliner.id);

  const result = await store.collectFee(fee.id);
  assert.equal(result.ok, false);

  const after = get('SELECT * FROM fees WHERE id = ?', fee.id);
  assert.equal(after.collected_cents, 0);
  assert.match(after.collection_error, /declined/i);
  assert.equal(after.status, 'charged', 'the fee is still owed, not written off');
});

test('poster-paid fees are invoiced, not card-charged', async () => {
  const fee = get(`SELECT * FROM fees WHERE payer = 'poster' AND fee_cents > 0 LIMIT 1`);
  const result = await store.collectFee(fee.id);
  assert.equal(result.ok, false);
  assert.match(result.error, /invoiced/);
});
