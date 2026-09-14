/**
 * Matching, and the missed-opportunity report.
 *
 * The report is the reason this product converts, so it is built out of
 * recorded rows rather than estimates: an opportunity only counts as "missed"
 * if we actually matched it to the member, it actually closed, and their plan's
 * delay meant they could not have seen it in time. A member can click through
 * to every single one and check.
 */
import { all, get, run } from './db.js';
import { PLANS, DEFAULT_PLAN, wouldHaveMissed, visibleAt } from './money.js';

/** Minimum score to be worth telling someone about. */
export const MATCH_THRESHOLD = 30;

/**
 * Score one opportunity against one member's profile, 0-100, with the reasons
 * spelled out. The reasons are shown in the UI: a match a member does not
 * understand is a match they do not trust.
 */
export function scoreOpportunity({ user, userTags, userCategories, opportunity, opportunityTags }) {
  const reasons = [];
  let score = 0;

  // Tag overlap is the strongest signal.
  const memberTags = new Set(userTags.map((t) => t.toLowerCase()));
  const oppTags = opportunityTags.map((t) => t.toLowerCase());
  const shared = oppTags.filter((t) => memberTags.has(t));
  if (shared.length) {
    score += Math.min(50, shared.length * 20);
    reasons.push(`Matches your ${shared.slice(0, 3).join(', ')}`);
  }

  // An explicitly followed category is a strong intent signal on its own.
  if (userCategories.includes(opportunity.category)) {
    score += 25;
    reasons.push(`You follow ${opportunity.category} opportunities`);
  } else if (userCategories.length > 0) {
    // Following some categories but not this one is a deliberate exclusion.
    score -= 20;
  }

  // Location.
  if (opportunity.remote && user.remote_ok) {
    score += 15;
    reasons.push('Remote');
  } else if (
    opportunity.location && user.location &&
    opportunity.location.toLowerCase().includes(user.location.toLowerCase())
  ) {
    score += 20;
    reasons.push(`In ${opportunity.location}`);
  } else if (opportunity.location && !opportunity.remote && user.location) {
    score -= 15;
  }

  // A stated minimum is a filter, not a preference. Someone who says "nothing
  // under $500" does not want a $100 job shown to them because it otherwise
  // scored well -- so this excludes outright rather than deducting points.
  if (user.min_value_cents > 0 && opportunity.value_cents < user.min_value_cents) {
    return { score: 0, reasons: 'Below your minimum value' };
  }
  if (user.min_value_cents > 0) score += 10;

  return { score: Math.max(0, Math.min(100, score)), reasons: reasons.join(' · ') };
}

/** Profile for one member, in the shape scoreOpportunity expects. */
export function loadProfile(userId) {
  const user = get('SELECT * FROM users WHERE id = ?', userId);
  if (!user) return null;
  return {
    user,
    userTags: all('SELECT tag FROM user_tags WHERE user_id = ?', userId).map((r) => r.tag),
    userCategories: all('SELECT category FROM user_categories WHERE user_id = ?', userId).map((r) => r.category),
  };
}

/**
 * Score every opportunity against a member and persist the ones that clear the
 * threshold. Idempotent: re-running updates scores without duplicating rows or
 * losing the original match time, which the missed report depends on.
 */
export function rebuildMatches(userId) {
  const profile = loadProfile(userId);
  if (!profile) return 0;

  const opportunities = all('SELECT * FROM opportunities');
  const tagsByOpp = new Map();
  for (const row of all('SELECT opportunity_id, tag FROM opportunity_tags')) {
    if (!tagsByOpp.has(row.opportunity_id)) tagsByOpp.set(row.opportunity_id, []);
    tagsByOpp.get(row.opportunity_id).push(row.tag);
  }

  let written = 0;
  for (const opportunity of opportunities) {
    const { score, reasons } = scoreOpportunity({
      ...profile,
      opportunity,
      opportunityTags: tagsByOpp.get(opportunity.id) ?? [],
    });
    if (score < MATCH_THRESHOLD) {
      run('DELETE FROM matches WHERE user_id = ? AND opportunity_id = ? AND seen_at IS NULL',
        userId, opportunity.id);
      continue;
    }
    run(
      `INSERT INTO matches (user_id, opportunity_id, score, reasons, created_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(user_id, opportunity_id)
       DO UPDATE SET score = excluded.score, reasons = excluded.reasons`,
      userId, opportunity.id, score, reasons,
      // A match is dated from when the opportunity was posted, not from when we
      // happened to run this. Otherwise a late rebuild would erase the very
      // delay the missed report exists to measure.
      opportunity.posted_at
    );
    written++;
  }
  return written;
}

/** Match a newly-added opportunity against every member. */
export function matchOpportunityToEveryone(opportunityId) {
  const opportunity = get('SELECT * FROM opportunities WHERE id = ?', opportunityId);
  if (!opportunity) return 0;
  const opportunityTags = all(
    'SELECT tag FROM opportunity_tags WHERE opportunity_id = ?', opportunityId
  ).map((r) => r.tag);

  let written = 0;
  for (const { id } of all(`SELECT id FROM users WHERE role = 'member'`)) {
    const profile = loadProfile(id);
    if (!profile) continue;
    const { score, reasons } = scoreOpportunity({ ...profile, opportunity, opportunityTags });
    if (score < MATCH_THRESHOLD) continue;
    run(
      `INSERT INTO matches (user_id, opportunity_id, score, reasons, created_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(user_id, opportunity_id) DO UPDATE SET score = excluded.score`,
      id, opportunityId, score, reasons, opportunity.posted_at
    );
    written++;
  }
  return written;
}

/**
 * The member's feed: matched opportunities their plan can see right now.
 *
 * The delay is applied in SQL against posted_at so it is impossible for a view
 * to accidentally leak an opportunity the member has not paid to see yet.
 */
export function feedFor(userId, { planId, limit = 60, category = null, includeClosed = false } = {}) {
  const plan = PLANS[planId] ?? PLANS[DEFAULT_PLAN];
  const params = [userId, `-${plan.delayHours} hours`];

  let sql = `
    SELECT o.*, m.score, m.reasons, p.status AS pipeline_status
    FROM matches m
    JOIN opportunities o ON o.id = m.opportunity_id
    LEFT JOIN pipeline p ON p.opportunity_id = o.id AND p.user_id = m.user_id
    WHERE m.user_id = ?
      AND o.posted_at <= datetime('now', ?)`;

  if (!includeClosed) sql += ` AND (o.deadline_at IS NULL OR o.deadline_at > datetime('now'))`;
  if (category) { sql += ' AND o.category = ?'; params.push(category); }

  sql += ` ORDER BY
             CASE WHEN o.deadline_at IS NULL THEN 1 ELSE 0 END,
             o.deadline_at ASC,
             m.score DESC
           LIMIT ?`;
  params.push(limit);

  return all(sql, ...params);
}

/**
 * What this member's plan delay actually cost them: matched opportunities that
 * closed before their plan would have revealed them.
 *
 * On a paid plan with no delay this is empty by construction, which is the
 * point -- the number a member is shown is the number their upgrade removes.
 */
export function missedFor(userId, { planId, sinceDays = 30 } = {}) {
  const plan = PLANS[planId] ?? PLANS[DEFAULT_PLAN];

  const candidates = all(
    `SELECT o.*, m.score, m.reasons
     FROM matches m
     JOIN opportunities o ON o.id = m.opportunity_id
     WHERE m.user_id = ?
       AND o.deadline_at IS NOT NULL
       AND o.deadline_at <= datetime('now')
       AND o.posted_at >= datetime('now', ?)
     ORDER BY o.value_cents DESC`,
    userId, `-${sinceDays} days`
  );

  const missed = candidates.filter((o) =>
    wouldHaveMissed({ postedAt: o.posted_at, deadlineAt: o.deadline_at, planId: plan.id })
  );

  return {
    plan,
    sinceDays,
    opportunities: missed,
    count: missed.length,
    totalValueCents: missed.reduce((sum, o) => sum + o.value_cents, 0),
    // What an upgrade would have recovered: everything the delay hid that a
    // zero-delay plan would have shown in time.
    recoverableCount: missed.length,
  };
}

/** Opportunities closing soon that the member has not acted on. */
export function closingSoonFor(userId, { planId, hours = 72 } = {}) {
  const plan = PLANS[planId] ?? PLANS[DEFAULT_PLAN];
  return all(
    `SELECT o.*, m.score, m.reasons
     FROM matches m
     JOIN opportunities o ON o.id = m.opportunity_id
     LEFT JOIN pipeline p ON p.opportunity_id = o.id AND p.user_id = m.user_id
     WHERE m.user_id = ?
       AND o.posted_at <= datetime('now', ?)
       AND o.deadline_at IS NOT NULL
       AND o.deadline_at > datetime('now')
       AND o.deadline_at <= datetime('now', ?)
       AND p.id IS NULL
     ORDER BY o.deadline_at ASC`,
    userId, `-${plan.delayHours} hours`, `+${hours} hours`
  );
}

/** Opportunities a free member cannot see yet - shown locked, to convert. */
export function lockedFor(userId, { planId, limit = 5 } = {}) {
  const plan = PLANS[planId] ?? PLANS[DEFAULT_PLAN];
  if (plan.delayHours === 0) return [];
  return all(
    `SELECT o.id, o.category, o.value_cents, o.deadline_at, o.posted_at, m.score
     FROM matches m
     JOIN opportunities o ON o.id = m.opportunity_id
     WHERE m.user_id = ?
       AND o.posted_at > datetime('now', ?)
       AND (o.deadline_at IS NULL OR o.deadline_at > datetime('now'))
     ORDER BY m.score DESC, o.value_cents DESC
     LIMIT ?`,
    userId, `-${plan.delayHours} hours`, limit
  );
}

export { visibleAt };
