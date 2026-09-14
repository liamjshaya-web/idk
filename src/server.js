import { createServer } from 'node:http';
import { basename } from 'node:path';

import { get, run, verifyLedger } from './db.js';
import {
  createUser, authenticate, startSession, userForSession, endSession,
  validateSignup, purgeExpiredSessions, SESSION_COOKIE,
} from './auth.js';
import * as store from './store.js';
import * as match from './match.js';
import {
  parseAmountToCents, successFee, CATEGORIES, PLANS, formatCents, timeUntil,
} from './money.js';
import { createRouter, readForm, fieldList, parseCookies } from './lib/router.js';
import * as views from './views/pages.js';
import { opportunityDetail } from './views/opportunity.js';
import { adminPage } from './views/admin.js';

const PORT = Number(process.env.PORT ?? 3000);
const router = createRouter();

/* ------------------------------------------------------------------ helpers */

function send(res, status, body, headers = {}) {
  const payload = Buffer.from(String(body));
  res.writeHead(status, {
    'content-type': 'text/html; charset=utf-8',
    'content-length': payload.length,
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'same-origin',
    ...headers,
  });
  res.end(payload);
}

const sendJson = (res, status, data) =>
  send(res, status, JSON.stringify(data), { 'content-type': 'application/json; charset=utf-8' });

function redirect(res, location, cookie) {
  const headers = { location };
  if (cookie) headers['set-cookie'] = cookie;
  res.writeHead(303, headers);
  res.end();
}

const sessionCookie = (value, expires) =>
  `${SESSION_COOKIE}=${value}; Path=/; HttpOnly; SameSite=Lax; Expires=${new Date(expires).toUTCString()}`;
const clearCookie = () => `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`;

const flashFrom = (url) => {
  const ok = url.searchParams.get('ok');
  const err = url.searchParams.get('err');
  if (err) return { kind: 'error', message: err };
  if (ok) return { kind: 'ok', message: ok };
  return null;
};
const withFlash = (path, kind, message) =>
  `${path}${path.includes('?') ? '&' : '?'}${kind}=${encodeURIComponent(message)}`;

const originOf = (req) =>
  `${req.headers['x-forwarded-proto'] ?? 'http'}://${req.headers.host ?? `localhost:${PORT}`}`;

function requireUser(ctx) {
  if (!ctx.user) {
    redirect(ctx.res, withFlash('/login', 'err', 'Sign in first.'));
    return false;
  }
  return true;
}

function notFound(res, user) {
  send(res, 404, views.messagePage({
    user, title: 'Not here',
    message: 'That page does not exist.',
    action: { href: '/', label: 'Go home' },
  }));
}

/* ------------------------------------------------------------------- public */

router.get('/', ({ res, user }) => {
  // Show the soonest-closing open opportunities as a public sample.
  const sample = store.listOpportunities(200)
    .filter((o) => o.deadline_at && Date.parse(o.deadline_at + 'Z') > Date.now())
    .sort((a, b) => Date.parse(a.deadline_at) - Date.parse(b.deadline_at))
    .slice(0, 4);
  send(res, 200, views.landingPage({ user, sample, stats: store.platformStats() }));
});

router.get('/pricing', ({ res, user }) => send(res, 200, views.pricingPage({ user })));
router.get('/how-we-charge', ({ res, user }) => send(res, 200, views.howWeChargePage({ user })));

router.get('/signup', ({ res, url }) =>
  send(res, 200, views.authPage({ mode: 'signup', flash: flashFrom(url), referral: url.searchParams.get('ref') })));
router.get('/login', ({ res, url }) =>
  send(res, 200, views.authPage({ mode: 'login', flash: flashFrom(url) })));

router.post('/signup', async ({ req, res }) => {
  const form = await readForm(req);
  const errors = validateSignup(form);
  if (errors.length) return redirect(res, withFlash('/signup', 'err', errors[0]));

  let user;
  try {
    user = createUser({ ...form, referralCode: form.referral || null });
  } catch (err) {
    return redirect(res, withFlash('/signup', 'err', err.message));
  }
  const session = startSession(user.id);
  redirect(res, withFlash('/profile', 'ok', 'Tell us what you do so we can match you.'),
    sessionCookie(session.value, session.expires));
});

router.post('/login', async ({ req, res }) => {
  const form = await readForm(req);
  const user = authenticate(form.email, form.password);
  if (!user) return redirect(res, withFlash('/login', 'err', 'Wrong email or password.'));
  const session = startSession(user.id);
  redirect(res, '/feed', sessionCookie(session.value, session.expires));
});

router.post('/logout', ({ res, sessionToken }) => {
  endSession(sessionToken);
  redirect(res, '/', clearCookie());
});

/* -------------------------------------------------------------------- member */

router.get('/feed', (ctx) => {
  if (!requireUser(ctx)) return;
  const { res, user, url } = ctx;
  const category = url.searchParams.get('category');
  send(res, 200, views.feedPage({
    user,
    opportunities: match.feedFor(user.id, { planId: user.plan, category }),
    closingSoon: match.closingSoonFor(user.id, { planId: user.plan }),
    locked: match.lockedFor(user.id, { planId: user.plan, limit: 20 }),
    category,
    flash: flashFrom(url),
    stats: store.memberStats(user.id),
  }));
});

router.get('/missed', (ctx) => {
  if (!requireUser(ctx)) return;
  const { res, user, url } = ctx;
  send(res, 200, views.missedPage({
    user,
    missed: match.missedFor(user.id, { planId: user.plan }),
    locked: match.lockedFor(user.id, { planId: user.plan, limit: 8 }),
    flash: flashFrom(url),
  }));
});

router.get('/pipeline', (ctx) => {
  if (!requireUser(ctx)) return;
  send(ctx.res, 200, views.pipelinePage({
    user: ctx.user,
    rows: store.pipelineFor(ctx.user.id),
    stats: store.memberStats(ctx.user.id),
    flash: flashFrom(ctx.url),
  }));
});

router.get('/profile', (ctx) => {
  if (!requireUser(ctx)) return;
  send(ctx.res, 200, views.profilePage({
    user: ctx.user,
    tags: store.profileTags(ctx.user.id),
    categories: store.profileCategories(ctx.user.id),
    flash: flashFrom(ctx.url),
    origin: originOf(ctx.req),
    stats: store.memberStats(ctx.user.id),
  }));
});

router.post('/profile', async (ctx) => {
  if (!requireUser(ctx)) return;
  const body = await readForm(ctx.req);
  const categories = fieldList(body, 'categories');
  const minValue = parseAmountToCents(body.min_value);

  try {
    store.updateProfile(ctx.user.id, {
      headline: body.headline,
      location: body.location,
      remoteOk: body.remote_ok === '1',
      minValueCents: Number.isNaN(minValue) ? 0 : minValue,
      tags: body.tags,
      categories,
    });
    redirect(ctx.res, withFlash('/feed', 'ok', 'Profile saved. Your feed has been rematched.'));
  } catch (err) {
    redirect(ctx.res, withFlash('/profile', 'err', err.message));
  }
});

router.get('/o/:id', (ctx) => {
  if (!requireUser(ctx)) return;
  const { res, user, params } = ctx;
  const opportunity = store.findOpportunity(params.id);
  if (!opportunity) return notFound(res, user);

  // An opportunity a member's plan has not unlocked yet stays locked, even by
  // direct URL -- otherwise the delay would be trivially bypassable.
  const matched = get(
    'SELECT * FROM matches WHERE user_id = ? AND opportunity_id = ?', user.id, opportunity.id
  );
  const plan = PLANS[user.plan] ?? PLANS.free;
  const unlockAt = Date.parse(opportunity.posted_at + 'Z') + plan.delayHours * 3600_000;
  if (matched && Date.now() < unlockAt) {
    return send(res, 402, views.messagePage({
      user,
      title: 'Not unlocked yet',
      message: `Your ${plan.name} plan shows this ${plan.delayHours} hours after it was posted. Pro removes the delay.`,
      action: { href: '/pricing', label: 'See plans' },
    }));
  }

  if (matched && !matched.seen_at) {
    run(`UPDATE matches SET seen_at = datetime('now') WHERE user_id = ? AND opportunity_id = ?`,
      user.id, opportunity.id);
  }

  const category = CATEGORIES[opportunity.category];
  const pipeline = get(
    'SELECT * FROM pipeline WHERE user_id = ? AND opportunity_id = ?', user.id, opportunity.id
  );

  // Tell the member the fee before they commit, not after.
  const preview = successFee({ categoryId: opportunity.category, realizedCents: opportunity.value_cents || 0 });
  const feePreview = preview.waivedReason
    ? `We charge nothing on this. ${preview.waivedReason}`
    : preview.payer === 'poster'
      ? `If you win this, ${opportunity.org || 'the employer'} pays our fee, not you.`
      : `If you collect ${formatCents(opportunity.value_cents)}, our fee is ${formatCents(preview.feeCents)}.`;

  send(res, 200, opportunityDetail({
    opportunity, tags: store.tagsFor(opportunity.id), pipeline, feePreview,
  }));
});

router.post('/o/:id/track', async (ctx) => {
  if (!requireUser(ctx)) return;
  const form = await readForm(ctx.req);
  const realized = parseAmountToCents(form.realized);

  try {
    const result = store.setPipelineStatus({
      userId: ctx.user.id,
      opportunityId: ctx.params.id,
      status: form.status,
      realizedCents: Number.isNaN(realized) ? 0 : realized,
    });
    let message = 'Saved.';
    if (result.status === 'won' && result.realized_cents > 0) {
      const fee = get(`SELECT * FROM fees WHERE pipeline_id = ? AND status = 'charged'`, result.id);
      if (fee && fee.payer === 'member' && fee.fee_cents > 0) {
        // Collection is outside the pipeline transaction on purpose: a declined
        // card must not roll back the member's recorded win.
        const collected = await store.collectFee(fee.id);
        message = collected.ok
          ? `Recorded. Our fee of ${formatCents(fee.fee_cents)} has been charged.`
          : `Recorded. We could not charge your card (${collected.error}) — the fee stays owed.`;
      } else {
        message = 'Congratulations — recorded, and there is no fee on this one.';
      }
    }
    redirect(ctx.res, withFlash(`/o/${ctx.params.id}`, 'ok', message));
  } catch (err) {
    redirect(ctx.res, withFlash(`/o/${ctx.params.id}`, 'err', err.message));
  }
});

router.post('/plan', async (ctx) => {
  if (!requireUser(ctx)) return;
  const form = await readForm(ctx.req);
  try {
    store.changePlan(ctx.user.id, form.plan);
    redirect(ctx.res, withFlash('/feed', 'ok',
      `You are on ${PLANS[form.plan].name}. ${PLANS[form.plan].delayHours ? '' : 'No more delay.'}`));
  } catch (err) {
    redirect(ctx.res, withFlash('/pricing', 'err', err.message));
  }
});

/* --------------------------------------------------------------------- admin */

function requireAdmin(ctx) {
  if (!requireUser(ctx)) return false;
  if (ctx.user.role !== 'admin') {
    send(ctx.res, 403, views.messagePage({
      user: ctx.user, title: 'Not your dashboard',
      message: 'This page is for the platform owner.',
      action: { href: '/feed', label: 'Your feed' },
    }));
    return false;
  }
  return true;
}

router.get('/admin', (ctx) => {
  if (!requireAdmin(ctx)) return;
  send(ctx.res, 200, adminPage({
    user: ctx.user,
    stats: store.platformStats(),
    fees: store.recentFees(30),
    integrity: verifyLedger(),
    flash: flashFrom(ctx.url),
  }));
});

router.post('/admin/fees/:id/reverse', (ctx) => {
  if (!requireAdmin(ctx)) return;
  try {
    store.reverseFee(ctx.params.id);
    redirect(ctx.res, withFlash('/admin', 'ok', 'Fee reversed and the ledger updated.'));
  } catch (err) {
    redirect(ctx.res, withFlash('/admin', 'err', err.message));
  }
});

router.get('/healthz', ({ res }) => sendJson(res, 200, { ok: true, ledger: verifyLedger().balanced }));

/* ----------------------------------------------------------------- plumbing */

export const server = createServer(async (req, res) => {
  const url = new URL(req.url, originOf(req));
  const cookies = parseCookies(req.headers.cookie);
  const sessionToken = cookies[SESSION_COOKIE];
  const user = userForSession(sessionToken);

  const route = router.match(req.method, url.pathname);
  if (!route) return notFound(res, user);

  try {
    await route.handler({ req, res, url, params: route.params, user, sessionToken });
  } catch (err) {
    console.error('[tipoff]', req.method, url.pathname, err);
    if (!res.headersSent) {
      send(res, 500, views.messagePage({
        user, title: 'Something broke',
        message: 'That did not work. Nothing was charged.',
        action: { href: '/', label: 'Go home' },
      }));
    } else {
      res.end();
    }
  }
});

if (process.argv[1] && import.meta.url.endsWith(basename(process.argv[1]))) {
  purgeExpiredSessions();
  setInterval(purgeExpiredSessions, 6 * 3600_000).unref();
  server.listen(PORT, () => console.log(`Tipoff running at http://localhost:${PORT}`));
}
