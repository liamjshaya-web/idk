import { html, raw } from '../lib/html.js';
import { layout, BRAND, logoMark, statTile, money } from './layout.js';
import { opportunityRow } from './opportunity.js';
import {
  PLANS, CATEGORIES, formatCents, formatCompact, formatBps,
  SUCCESS_FEES_ENABLED, timeUntil,
} from '../money.js';

/* ------------------------------------------------------------------ landing */

export function landingPage({ user, sample, stats }) {
  const body = html`
  <div class="hero">
    <div class="eyebrow">${BRAND.promise}</div>
    <h1>Most of what you qualify for, you never hear about.</h1>
    <p class="lede">
      Jobs, freelance contracts, grants, rebates and money you are already owed —
      all of it has a deadline, and most of it closes before it ever reaches you.
      ${BRAND.name} watches for the ones that fit you and tells you while there is
      still time to act.
    </p>
    <div class="row" style="margin-top:26px">
      <a class="btn accent" href="/signup">See what you're missing</a>
      <a class="btn ghost" href="/pricing">How it works</a>
    </div>
    ${stats.opportunityCount > 0 ? html`
      <p class="muted small" style="margin-top:18px">
        Tracking ${stats.opportunityCount} open opportunities right now.
      </p>` : ''}
  </div>

  <section style="padding-top:0">
    <div class="grid cols-2" style="align-items:start">
      <div>
        <h2>The problem is timing, not eligibility</h2>
        <p class="muted">
          People rarely miss out because they did not qualify. They miss out
          because they found out on day nine of a seven-day window. So the thing
          we sell is not listings — it is the head start.
        </p>
        <div class="card" style="margin-top:16px;border-color:var(--bad)">
          <div class="eyebrow" style="margin-bottom:6px;color:var(--bad)">What that looks like</div>
          <p class="small" style="margin:0">
            A £2,400 training grant open for five days. A council tax rebate you
            had eleven months to claim. A contract renewal posted on a Friday and
            filled by Tuesday. None of these were hard to win. They were hard to
            <em>notice</em>.
          </p>
        </div>
      </div>
      <div class="stack">
        ${[
          ['Tell us what you do', 'Skills, location, and what you would actually say yes to. Two minutes.'],
          ['We match and timestamp', 'Every opportunity is scored against your profile and dated the moment it appears.'],
          ['You get it in time', 'Paid plans see everything instantly. Free plans see it three days later — which is often too late, and we show you exactly when it was.'],
          ['We earn when you do', 'A share of what you actually collect. Nothing when you collect nothing.'],
        ].map(([title, text], i) => html`
          <div class="card">
            <div class="row" style="gap:10px;align-items:flex-start">
              <span class="tag accent">${i + 1}</span>
              <div>
                <h3 style="margin-bottom:4px">${title}</h3>
                <p class="muted small" style="margin:0">${text}</p>
              </div>
            </div>
          </div>`)}
      </div>
    </div>
  </section>

  <section>
    <h2>What we look for</h2>
    <p class="muted" style="max-width:52ch">
      Six categories. Not all of them cost you anything — see
      <a href="/how-we-charge">how we charge</a>.
    </p>
    <div class="grid cols-3" style="margin-top:20px">
      ${Object.values(CATEGORIES).map((c) => html`
        <div class="card">
          <div class="row between" style="margin-bottom:6px">
            <h3 style="margin:0">${c.label}</h3>
            ${c.feeBps === 0
              ? html`<span class="tag good">Always free</span>`
              : html`<span class="tag">${c.payer === 'poster' ? 'They pay' : formatBps(c.feeBps)}</span>`}
          </div>
          <p class="muted small" style="margin:0">${c.note}</p>
        </div>`)}
    </div>
  </section>

  ${sample.length ? html`
  <section>
    <h2>Closing soon</h2>
    <p class="muted small">A sample of what is live right now.</p>
    <div class="stack" style="margin-top:16px">${sample.map((o) => opportunityRow(o))}</div>
  </section>` : ''}

  <section>
    <div class="card" style="text-align:center;padding:44px 24px">
      ${logoMark(40)}
      <h2 style="margin-top:14px">Find out what you missed last month</h2>
      <p class="muted" style="max-width:46ch;margin:0 auto 20px">
        Sign up free and we will show you the opportunities that closed before you
        heard about them. That report costs nothing.
      </p>
      <a class="btn accent" href="/signup">Show me</a>
    </div>
  </section>`;

  return layout({ title: null, user, body });
}

/* ------------------------------------------------------------------- missed */

/**
 * The conversion engine. Everything here is a real matched row that really
 * closed, so every claim is clickable and checkable.
 */
export function missedPage({ user, missed, locked, flash }) {
  const plan = PLANS[user.plan] ?? PLANS.free;
  const onFree = plan.delayHours > 0;

  const body = html`
  <section style="padding-top:28px">
    <h1>What you missed</h1>
    <p class="lede">
      Opportunities we matched to you that closed
      ${onFree
        ? html`before your ${plan.delayHours}-hour delay would have shown them.`
        : html`in the last ${missed.sinceDays} days.`}
    </p>

    ${onFree ? html`
      <div class="grid cols-3" style="margin:22px 0">
        ${statTile('Missed in 30 days', String(missed.count),
          'Matched to you, closed before you could see them', { alarm: missed.count > 0 })}
        ${statTile('Combined value', formatCompact(missed.totalValueCents), 'Total value of what closed')}
        ${statTile('Your delay', `${plan.delayHours}h`, `${plan.name} plan`)}
      </div>

      ${missed.count > 0 ? html`
        <div class="card" style="border-color:var(--ink);margin-bottom:22px">
          <div class="row between">
            <div>
              <strong>Pro would have shown you all ${missed.count} of these in time.</strong>
              <div class="muted small">
                ${formatCents(PLANS.pro.monthlyCents)}/month. Every one of the rows below
                is a real match that really closed — open any of them and check.
              </div>
            </div>
            <form method="post" action="/plan" style="margin:0">
              <input type="hidden" name="plan" value="pro">
              <button class="btn accent" type="submit">Remove the delay</button>
            </form>
          </div>
        </div>` : ''}
    ` : html`
      <div class="flash ok" style="margin:22px 0">
        You are on ${plan.name}, so nothing is held back from you. This page stays
        empty as long as that is true.
      </div>`}

    ${missed.opportunities.length ? html`
      <div class="stack">
        ${missed.opportunities.map((o) => html`
          <a class="opp closed" href="/o/${o.id}">
            <div class="top">
              <div>
                <div class="title">${o.title}</div>
                <div class="org">${o.org}</div>
              </div>
              <div class="value">${o.value_cents ? money(o.value_cents) : '—'}</div>
            </div>
            <div class="meta">
              <span class="tag">${CATEGORIES[o.category].label}</span>
              <span class="tag bad">Closed before you saw it</span>
              <span class="muted">posted ${o.posted_at} · closed ${o.deadline_at}</span>
            </div>
          </a>`)}
      </div>`
      : html`<div class="card"><p class="muted" style="margin:0">
          Nothing matched-and-missed in the last ${missed.sinceDays} days.
          ${onFree ? 'Add more to your profile so we can match you to more.' : ''}
        </p></div>`}

    ${locked.length ? html`
      <h2 style="margin-top:34px">Open right now, hidden from you</h2>
      <p class="muted small">These are live and matched to you. Your plan has not unlocked them yet.</p>
      <div class="stack" style="margin-top:14px">
        ${locked.map((o) => opportunityRow(o, { locked: true, planId: user.plan }))}
      </div>` : ''}
  </section>`;

  return layout({ title: 'Missed', user, body, flash });
}

/* --------------------------------------------------------------------- feed */

export function feedPage({ user, opportunities, closingSoon, locked, category, flash, stats }) {
  const plan = PLANS[user.plan] ?? PLANS.free;

  const body = html`
  <section style="padding-top:28px">
    <div class="row between" style="margin-bottom:6px">
      <h1 style="margin:0">Your feed</h1>
      <span class="tag ${plan.delayHours ? '' : 'good'}">
        ${plan.delayHours ? `${plan.name} · ${plan.delayHours}h delay` : `${plan.name} · live`}
      </span>
    </div>
    <p class="muted">${opportunities.length} open and matched to you.</p>

    ${closingSoon.length ? html`
      <div class="card" style="border-color:var(--bad);margin:20px 0">
        <div class="eyebrow" style="color:var(--bad);margin-bottom:10px">
          Closing within 72 hours — you have not acted on these
        </div>
        <div class="stack">
          ${closingSoon.slice(0, 3).map((o) => html`
            <a class="row between" href="/o/${o.id}" style="text-decoration:none;gap:10px">
              <span><strong>${o.title}</strong> <span class="muted small">${o.org}</span></span>
              <span class="deadline urgent">${timeUntil(o.deadline_at).text}</span>
            </a>`)}
        </div>
      </div>` : ''}

    <div class="row" style="margin:20px 0">
      <a class="btn ${category ? 'ghost' : ''} sm" href="/feed">All</a>
      ${Object.values(CATEGORIES).map((c) => html`
        <a class="btn ${category === c.id ? '' : 'ghost'} sm" href="/feed?category=${c.id}">${c.label}</a>`)}
    </div>

    ${opportunities.length
      ? html`<div class="stack">${opportunities.map((o) => opportunityRow(o))}</div>`
      : html`<div class="card"><p class="muted" style="margin:0">
          Nothing matched yet. <a href="/profile">Fill in your profile</a> —
          skills and categories are what we match on.
        </p></div>`}

    ${locked.length ? html`
      <div class="card" style="margin-top:24px;background:#F6F5F1">
        <div class="row between">
          <div>
            <strong>${locked.length} more matched to you, not yet unlocked.</strong>
            <div class="muted small">
              Worth ${formatCompact(locked.reduce((s, o) => s + o.value_cents, 0))} combined.
              Your ${plan.delayHours}-hour delay is still running on them.
            </div>
          </div>
          <a class="btn accent sm" href="/missed">See them</a>
        </div>
      </div>` : ''}
  </section>`;

  return layout({ title: 'Feed', user, body, flash });
}

/* ----------------------------------------------------------------- pipeline */

export function pipelinePage({ user, rows, stats, flash }) {
  const body = html`
  <section style="padding-top:28px">
    <h1>Pipeline</h1>
    <p class="lede">What you have gone after, and what came of it.</p>

    <div class="grid cols-3" style="margin:22px 0">
      ${statTile('Collected through us', money(stats.realizedCents), `${stats.wins} wins`)}
      ${statTile('Our fees', money(stats.feesPaidCents), 'What you paid us')}
      ${statTile('Net gain', money(stats.netGainCents), 'Money you would not otherwise have')}
    </div>

    ${rows.length ? html`
      <div class="card">
        <table>
          <thead><tr>
            <th>Opportunity</th><th>Status</th>
            <th class="right">Collected</th><th class="right">Our fee</th>
          </tr></thead>
          <tbody>
            ${rows.map((r) => html`
            <tr>
              <td>
                <a href="/o/${r.opportunity_id}" style="font-weight:600">${r.title}</a>
                <div class="muted small">${r.org} · ${CATEGORIES[r.category].label}</div>
              </td>
              <td><span class="tag ${r.status === 'won' ? 'good' : r.status === 'lost' ? 'bad' : ''}">${r.status}</span></td>
              <td class="right num">${r.realized_cents ? money(r.realized_cents) : '—'}</td>
              <td class="right num">
                ${r.fee_status === 'waived' || r.fee_cents === 0
                  ? html`<span class="tag good">no fee</span>`
                  : r.fee_cents
                    ? (r.payer === 'poster'
                        ? html`<span class="muted small">billed to them</span>`
                        : money(r.fee_cents))
                    : '—'}
              </td>
            </tr>`)}
          </tbody>
        </table>
      </div>`
      : html`<div class="card"><p class="muted" style="margin:0">
          Nothing tracked yet. Open anything in <a href="/feed">your feed</a> and mark it saved.
        </p></div>`}
  </section>`;

  return layout({ title: 'Pipeline', user, body, flash });
}

/* ------------------------------------------------------------------ profile */

export function profilePage({ user, tags, categories, flash, origin, stats }) {
  const body = html`
  <section class="narrow" style="margin:0 auto;padding-top:28px">
    <h1>Profile</h1>
    <p class="muted">This is what we match on. The more specific it is, the fewer useless matches you get.</p>

    <form method="post" action="/profile" class="card" style="margin-top:18px">
      <div class="field">
        <label for="headline">What you do</label>
        <input id="headline" name="headline" value="${user.headline}"
               placeholder="Freelance motion designer">
      </div>
      <div class="field">
        <label for="tags">Skills and interests, comma separated</label>
        <input id="tags" name="tags" value="${tags.join(', ')}"
               placeholder="motion-design, after-effects, branding">
        <div class="hint">These are matched against opportunity tags. Three to ten works best.</div>
      </div>
      <div class="field">
        <label>Categories to follow</label>
        <div class="row" style="gap:14px;margin-top:6px">
          ${Object.values(CATEGORIES).map((c) => html`
            <label class="row small" style="gap:6px;font-weight:500;margin:0">
              <input type="checkbox" name="categories" value="${c.id}" style="width:auto"
                     ${categories.includes(c.id) ? raw('checked') : ''}>
              ${c.label}
            </label>`)}
        </div>
        <div class="hint">Leave all unchecked to see everything.</div>
      </div>
      <div class="row">
        <div style="flex:1;min-width:160px">
          <label for="location">Location</label>
          <input id="location" name="location" value="${user.location}" placeholder="Manchester">
        </div>
        <div style="flex:1;min-width:160px">
          <label for="min_value">Minimum worth bothering with</label>
          <input id="min_value" name="min_value" inputmode="decimal"
                 value="${user.min_value_cents ? (user.min_value_cents / 100).toFixed(0) : ''}"
                 placeholder="500">
        </div>
      </div>
      <div class="field" style="margin-top:14px">
        <label class="row small" style="gap:8px;font-weight:500">
          <input type="checkbox" name="remote_ok" value="1" style="width:auto"
                 ${user.remote_ok ? raw('checked') : ''}>
          Include remote opportunities
        </label>
      </div>
      <button class="btn accent" type="submit">Save and rematch</button>
    </form>

    <div class="card" style="margin-top:18px">
      <h3>Invite someone</h3>
      <p class="muted small">
        If someone you invite collects something, you earn ${formatBps(1000)} of our fee on it
        for a year. It costs them nothing.
      </p>
      <div class="row" style="margin-top:10px">
        <input readonly id="ref" value="${origin}/signup?ref=${user.referral_code}" onclick="this.select()">
        <button class="btn ghost sm" type="button"
          onclick="navigator.clipboard.writeText(document.getElementById('ref').value);this.textContent='Copied'">
          Copy
        </button>
      </div>
      <div class="row" style="gap:24px;margin-top:14px">
        <div><div class="muted small">Invited</div><strong class="num">${stats.referralCount}</strong></div>
        <div><div class="muted small">Earned</div><strong class="num">${money(stats.referralEarningsCents)}</strong></div>
      </div>
    </div>
  </section>`;

  return layout({ title: 'Profile', user, body, flash });
}

/* ------------------------------------------------------------------ pricing */

export function pricingPage({ user }) {
  const body = html`
  <section>
    <div class="eyebrow">Pricing</div>
    <h1>Pay for the head start, not the listings.</h1>
    <p class="lede">
      Every plan sees every opportunity. The only thing that changes is
      <em>when</em> — and for anything with a deadline, when is everything.
    </p>

    <div class="grid cols-3" style="margin:32px 0">
      ${Object.values(PLANS).map((plan) => html`
        <div class="card pricing-card ${plan.id === 'pro' ? 'featured' : ''}">
          <div style="height:22px">
            ${plan.id === 'pro' ? html`<span class="tag accent">Most popular</span>` : ''}
          </div>
          <div style="min-height:58px">
            <h3 style="margin-bottom:2px">${plan.name}</h3>
            <div class="muted small">${plan.blurb}</div>
          </div>
          <div class="rate">
            ${plan.monthlyCents ? formatCents(plan.monthlyCents) : 'Free'}
            ${plan.monthlyCents ? html`<span style="font-size:15px;font-weight:500" class="muted">/mo</span>` : ''}
          </div>
          <div class="row" style="gap:6px;margin-top:-6px">
            ${plan.delayHours
              ? html`<span class="tag bad">${plan.delayHours}h delay</span>`
              : html`<span class="tag good">No delay</span>`}
          </div>
          <ul>${plan.features.map((f) => html`<li>${f}</li>`)}</ul>
          <a class="btn ${plan.id === 'pro' ? 'accent' : 'ghost'}"
             href="${user ? '#' : '/signup'}" style="margin-top:auto"
             ${user ? raw(`onclick="document.getElementById('plan-${plan.id}').submit();return false"`) : ''}>
            ${user && user.plan === plan.id ? 'Current plan' : `Choose ${plan.name}`}
          </a>
          ${user ? html`
            <form method="post" action="/plan" id="plan-${plan.id}" style="display:none">
              <input type="hidden" name="plan" value="${plan.id}">
            </form>` : ''}
        </div>`)}
    </div>

    <div class="card">
      <h2>And a share of what you collect</h2>
      <p class="muted small" style="max-width:60ch">
        On top of the subscription, we take a percentage when you actually receive
        money through something we found you. Never before. The rate depends on the
        category, and two of them are free forever —
        <a href="/how-we-charge">here is the whole table</a>.
      </p>
    </div>
  </section>`;

  return layout({ title: 'Pricing', user, body });
}

/* ------------------------------------------------------------ how we charge */

export function howWeChargePage({ user }) {
  const body = html`
  <section class="narrow" style="margin:0 auto">
    <div class="eyebrow">Fees</div>
    <h1>How we charge</h1>
    <p class="lede">
      The whole table, including the cases where we charge nothing and why.
    </p>

    ${!SUCCESS_FEES_ENABLED ? html`
      <div class="flash ok" style="margin:20px 0">
        Success fees are switched off on this deployment. Subscriptions only.
      </div>` : ''}

    <div class="card" style="margin:24px 0">
      <table>
        <thead><tr>
          <th>Category</th><th class="right">Fee</th><th class="right">Cap</th><th>Who pays</th>
        </tr></thead>
        <tbody>
          ${Object.values(CATEGORIES).map((c) => html`
          <tr>
            <td><strong>${c.label}</strong><div class="muted small">${c.note}</div></td>
            <td class="right num">${c.feeBps ? formatBps(c.feeBps) : html`<span class="tag good">Free</span>`}</td>
            <td class="right num muted">${c.feeBps && c.capCents ? formatCents(c.capCents) : '—'}</td>
            <td>${c.payer === 'poster'
              ? html`<span class="tag">The employer</span>`
              : c.feeBps ? html`<span class="tag accent">You</span>` : html`<span class="tag good">Nobody</span>`}</td>
          </tr>`)}
        </tbody>
      </table>
    </div>

    <h2>Three rules we hold ourselves to</h2>
    <div class="stack">
      ${[
        ['We never charge you to find work.',
         'Jobs and freelance gigs are billed to the organisation that hired you, not to you. Charging a work-seeker a fee for finding them work is banned or heavily restricted in a lot of places, and it should be.'],
        ['We never charge for benefits.',
         'If you are entitled to a rebate, a benefit or a refund from a public body, claiming it is free here and always will be. Taking a cut of someone’s benefits is predatory.'],
        ['We only charge on money you actually received.',
         'Not on money you were offered, or applied for, or might get. You tell us what landed; we take our share of that and nothing else. If it falls through, the fee reverses.'],
      ].map(([title, text]) => html`
        <div class="card">
          <h3>${title}</h3>
          <p class="muted small" style="margin:0">${text}</p>
        </div>`)}
    </div>

    <p class="muted small" style="margin-top:24px">
      Fee caps and who may be charged are regulated and vary by country and, in
      the US, by state. The rates above are set conservatively; check the rules in
      any new market before charging in it.
    </p>
  </section>`;

  return layout({ title: 'How we charge', user, body });
}

/* --------------------------------------------------------------------- auth */

export function authPage({ mode, flash, referral }) {
  const isSignup = mode === 'signup';
  const body = html`
  <section class="narrow" style="margin:0 auto;max-width:430px">
    <h1>${isSignup ? 'Find what you’re missing' : 'Welcome back'}</h1>
    <p class="muted">
      ${isSignup
        ? 'Free account. We will show you what closed before you heard about it.'
        : 'Sign in to your feed.'}
    </p>
    ${referral ? html`<div class="flash ok">You were invited by a ${BRAND.name} member.</div>` : ''}
    <form method="post" action="${isSignup ? '/signup' : '/login'}" class="card" style="margin-top:18px">
      ${isSignup ? html`
        <div class="field">
          <label for="name">Your name</label>
          <input id="name" name="name" required autocomplete="name">
        </div>` : ''}
      <div class="field">
        <label for="email">Email</label>
        <input id="email" name="email" type="email" required autocomplete="email">
      </div>
      <div class="field">
        <label for="password">Password</label>
        <input id="password" name="password" type="password" required minlength="8"
               autocomplete="${isSignup ? 'new-password' : 'current-password'}">
        ${isSignup ? html`<div class="hint">At least 8 characters.</div>` : ''}
      </div>
      ${referral ? html`<input type="hidden" name="referral" value="${referral}">` : ''}
      <button class="btn accent" type="submit" style="width:100%">
        ${isSignup ? 'Create my account' : 'Sign in'}
      </button>
    </form>
    <p class="small muted" style="text-align:center;margin-top:16px">
      ${isSignup
        ? html`Already have an account? <a href="/login">Sign in</a>`
        : html`New here? <a href="/signup">Sign up free</a>`}
    </p>
  </section>`;
  return layout({ title: isSignup ? 'Sign up' : 'Sign in', body, flash });
}

export function messagePage({ user, title, message, action }) {
  const body = html`
  <section class="narrow" style="margin:0 auto;text-align:center">
    <h1>${title}</h1>
    <p class="lede" style="margin:0 auto 22px">${message}</p>
    ${action ? html`<a class="btn ghost" href="${action.href}">${action.label}</a>` : ''}
  </section>`;
  return layout({ title, user, body });
}
