/**
 * Builds a believable catalogue with opportunities spread across the last 30
 * days, some already closed. That spread is what makes the missed-opportunity
 * report meaningful: on a free plan, some of these genuinely closed inside the
 * 72-hour delay window.
 */
import { rmSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const dataDir = process.env.TIPOFF_DATA_DIR ?? join(import.meta.dirname, '..', 'data');
const dbPath = process.env.TIPOFF_DB ?? join(dataDir, 'tipoff.db');
for (const suffix of ['', '-wal', '-shm']) {
  if (existsSync(dbPath + suffix)) rmSync(dbPath + suffix);
}

const { createUser } = await import('../src/auth.js');
const store = await import('../src/store.js');
const { rebuildMatches, missedFor } = await import('../src/match.js');
const { verifyLedger, run } = await import('../src/db.js');
const { formatCents, formatCompact, formatBps } = await import('../src/money.js');

const now = Date.now();
const daysAgo = (d) => new Date(now - d * 86400_000).toISOString().slice(0, 19).replace('T', ' ');
const daysAhead = (d) => new Date(now + d * 86400_000).toISOString().slice(0, 19).replace('T', ' ');
const hoursAgo = (h) => new Date(now - h * 3600_000).toISOString().slice(0, 19).replace('T', ' ');
const hoursAhead = (h) => new Date(now + h * 3600_000).toISOString().slice(0, 19).replace('T', ' ');

const admin = createUser({
  email: 'owner@tipoff.test', password: 'ownerpass1', name: 'Platform Owner', role: 'admin',
});
run("UPDATE users SET role = 'admin' WHERE id = ?", admin.id);

/* --------------------------------------------------------------- the members */

const mara = createUser({ email: 'mara@tipoff.test', password: 'password123', name: 'Mara Vance' });
store.updateProfile(mara.id, {
  headline: 'Freelance motion designer',
  location: 'Manchester',
  remoteOk: true,
  minValueCents: 50_000,
  tags: 'motion-design, after-effects, branding, video, animation',
  categories: ['gig', 'grant', 'opencall', 'refund', 'benefit'],
});

const dev = createUser({
  email: 'dev@tipoff.test', password: 'password123', name: 'Dev Okafor',
  referralCode: mara.referral_code,
});
store.updateProfile(dev.id, {
  headline: 'Backend engineer',
  location: 'London',
  remoteOk: true,
  minValueCents: 200_000,
  tags: 'typescript, node, postgres, api, backend',
  categories: ['job', 'gig'],
});
store.changePlan(dev.id, 'pro');

/* -------------------------------------------------------- the catalogue ---- */

// [category, title, org, value, tags, postedAt, deadlineAt, remote, location]
const CATALOGUE = [
  // Closed inside a free member's 72h blind spot - these become the missed report.
  ['grant', 'Creative Freelancer Development Grant', 'Arts Council',
    240_000, 'motion-design, branding, video', daysAgo(9), daysAgo(7), 1, ''],
  ['opencall', 'Title sequence commission — indie feature', 'Northern Film Fund',
    450_000, 'motion-design, after-effects, animation', daysAgo(12), daysAgo(11), 1, ''],
  ['gig', 'Brand refresh animation, 6 weeks', 'Halcyon Studio',
    720_000, 'motion-design, branding, after-effects', daysAgo(6), daysAgo(5), 1, ''],
  ['refund', 'Overpaid business rates 2021–23', 'Manchester City Council',
    118_000, 'branding, motion-design', daysAgo(20), daysAgo(19), 0, 'Manchester'],
  ['grant', 'Small studio equipment fund', 'Creative Industries Trust',
    150_000, 'video, animation', daysAgo(15), daysAgo(14), 1, ''],

  // Closed, but slowly enough that a free member could have seen them.
  ['gig', 'Explainer video series, 4 parts', 'Ledgerly',
    380_000, 'motion-design, video', daysAgo(24), daysAgo(2), 1, ''],

  // Open now, posted long enough ago to be visible on every plan.
  ['benefit', 'Council tax single-person discount', 'Local Authority',
    62_000, 'branding, motion-design, typescript', daysAgo(10), daysAhead(60), 0, 'Manchester'],
  ['gig', 'Motion system for a fintech rebrand', 'Northwind',
    950_000, 'motion-design, branding, animation', daysAgo(5), daysAhead(9), 1, ''],
  ['job', 'Senior Backend Engineer', 'Cartwheel',
    8_500_000, 'typescript, node, postgres, api', daysAgo(8), daysAhead(14), 1, 'London'],
  ['job', 'Platform Engineer (Node/Postgres)', 'Bellwether',
    7_200_000, 'node, postgres, backend, api', daysAgo(6), daysAhead(21), 1, ''],
  ['grant', 'Digital skills bursary', 'Tech Futures',
    300_000, 'typescript, node, motion-design', daysAgo(11), daysAhead(30), 1, ''],
  ['refund', 'Unclaimed pension pot — 2016 employer', 'Pension Tracing',
    412_000, 'typescript, node, motion-design, branding', daysAgo(13), daysAhead(120), 0, ''],

  // Closing very soon - drives the urgency panel.
  ['opencall', 'Motion design open call — festival idents', 'Sheffield DocFest',
    280_000, 'motion-design, animation, after-effects', daysAgo(4), hoursAhead(30), 1, ''],
  ['gig', 'API integration contract, 3 months', 'Ravenscourt',
    1_450_000, 'typescript, node, api, backend', daysAgo(3), hoursAhead(52), 1, ''],

  // Posted in the last few hours: locked for free members right now.
  ['gig', 'Animated data explainers, ongoing retainer', 'Clearwater',
    640_000, 'motion-design, video, animation', hoursAgo(5), daysAhead(11), 1, ''],
  ['job', 'Staff Engineer, Payments', 'Tessellate',
    11_000_000, 'typescript, node, postgres, backend', hoursAgo(9), daysAhead(18), 1, 'London'],
  ['grant', 'Regional creative recovery fund', 'GM Combined Authority',
    500_000, 'motion-design, branding, video', hoursAgo(20), daysAhead(6), 0, 'Manchester'],
];

for (const [category, title, org, value, tags, postedAt, deadlineAt, remote, location] of CATALOGUE) {
  store.createOpportunity({
    category, title, org,
    summary: `${org} — ${title}.`,
    detail: `Full details and the application form are on the ${org} site.`,
    url: 'https://example.org/opportunity',
    valueCents: value,
    location, remote,
    postedAt, deadlineAt,
    source: 'seed',
    tags,
  });
}

// Matches are written as opportunities are created, but rebuild explicitly so
// the seed does not depend on creation order.
rebuildMatches(mara.id);
rebuildMatches(dev.id);

/* ------------------------------------------------------------------ outcomes */

// Mara recovered a pension pot (member-paid fee) and claimed a benefit (free).
const pension = store.listOpportunities(200).find((o) => o.title.startsWith('Unclaimed pension'));
store.setPipelineStatus({
  userId: mara.id, opportunityId: pension.id, status: 'won', realizedCents: 412_000,
});
const benefit = store.listOpportunities(200).find((o) => o.category === 'benefit');
store.setPipelineStatus({
  userId: mara.id, opportunityId: benefit.id, status: 'won', realizedCents: 62_000,
});

// Dev landed a job - billed to the employer, never to Dev.
const job = store.listOpportunities(200).find((o) => o.title === 'Senior Backend Engineer');
store.setPipelineStatus({
  userId: dev.id, opportunityId: job.id, status: 'won', realizedCents: 8_500_000,
});
store.setPipelineStatus({
  userId: dev.id,
  opportunityId: store.listOpportunities(200).find((o) => o.title.startsWith('API integration')).id,
  status: 'applied',
});

// Collect the member-paid fee, so the seeded state shows the full path rather
// than leaving revenue sitting permanently in receivables.
const { get } = await import('../src/db.js');
const pensionFee = get(
  `SELECT id FROM fees WHERE payer = 'member' AND status = 'charged' AND fee_cents > 0`
);
if (pensionFee) {
  const collected = await store.collectFee(pensionFee.id);
  if (!collected.ok) console.warn('seed: fee collection failed —', collected.error);
}

/* -------------------------------------------------------------------- report */

const stats = store.platformStats();
const integrity = verifyLedger();
const maraMissed = missedFor(mara.id, { planId: 'free' });
const devMissed = missedFor(dev.id, { planId: 'pro' });

console.log(`
Seeded Tipoff
  ${CATALOGUE.length} opportunities, 2 members, ${stats.winCount} recorded outcomes

  Platform revenue      ${formatCents(stats.revenueCents)}
  MRR                   ${formatCents(stats.mrrCents)}
  Members collected     ${formatCents(stats.memberRealizedCents)}
  Our share of that     ${formatBps(stats.shareOfMemberGainBps)}
  Waived on principle   ${stats.waivedCount} win(s), ${formatCompact(stats.waivedRealizedCents)}
  Uncollected           ${formatCents(stats.uncollectedCents)}
  Awaiting invoice      ${formatCents(stats.invoiceableCents)}
  Ledger                ${integrity.balanced ? 'balanced' : 'OUT OF BALANCE by ' + integrity.drift}

  Mara (free plan) missed ${maraMissed.count} matched opportunities
    worth ${formatCompact(maraMissed.totalValueCents)} to the 72h delay.
  Dev (Pro) missed ${devMissed.count} - a paid plan has no delay to miss things in.

Sign in
  owner@tipoff.test / ownerpass1   platform dashboard
  mara@tipoff.test  / password123  free plan, has a missed report
  dev@tipoff.test   / password123  Pro plan
`);
