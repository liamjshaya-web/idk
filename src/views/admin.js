import { html } from '../lib/html.js';
import { layout, statTile, money } from './layout.js';
import { CATEGORIES, formatBps, formatCompact, SUCCESS_FEES_ENABLED } from '../money.js';

const KIND_LABELS = {
  platform_revenue: 'Success & placement fees',
  subscription: 'Subscriptions',
  platform_revenue_reversed: 'Reversed fees',
};

export function adminPage({ user, stats, fees, integrity, flash }) {
  const body = html`
  <section style="padding-top:28px">
    <div class="row between" style="margin-bottom:6px">
      <h1 style="margin:0">Platform</h1>
      <span class="tag ${SUCCESS_FEES_ENABLED ? 'accent' : 'good'}">
        ${SUCCESS_FEES_ENABLED ? 'Success fees on' : 'Subscriptions only'}
      </span>
    </div>
    <p class="muted">What the business earned, and what members earned to produce it.</p>

    <div class="grid cols-3" style="margin:20px 0">
      ${statTile('Platform revenue', money(stats.revenueCents), 'Subscriptions + fees, net of reversals')}
      ${statTile('MRR', money(stats.mrrCents), `${stats.payingMemberCount} paying members`)}
      ${statTile('Free → paid', formatBps(stats.conversionBps), `of ${stats.memberCount} members`)}
      ${statTile('Members collected', money(stats.memberRealizedCents), `${stats.winCount} wins`)}
      ${statTile('Our share of that', formatBps(stats.shareOfMemberGainBps), 'Revenue ÷ member gains')}
      ${statTile('Opportunities', String(stats.opportunityCount), 'In the catalogue')}
      ${statTile('Uncollected', money(stats.uncollectedCents),
        `${stats.uncollectedCount} member fee(s) owed but not charged`,
        { alarm: stats.uncollectedCents > 0 })}
      ${statTile('To invoice', money(stats.invoiceableCents),
        `${stats.invoiceableCount} poster fee(s) awaiting an invoice`)}
    </div>

    <div class="grid cols-2">
      <div class="card">
        <h2>Where revenue comes from</h2>
        ${stats.revenueByKind.length ? html`
        <table>
          <thead><tr><th>Source</th><th class="right">Count</th><th class="right">Revenue</th></tr></thead>
          <tbody>
            ${stats.revenueByKind.map((r) => html`
            <tr>
              <td>${KIND_LABELS[r.kind] ?? r.kind}</td>
              <td class="right num muted">${r.n}</td>
              <td class="right num"><strong>${money(r.total)}</strong></td>
            </tr>`)}
          </tbody>
        </table>` : html`<p class="muted" style="margin:0">No revenue yet.</p>`}

        ${stats.revenueByCategory.length ? html`
          <h3 style="margin-top:22px">By category</h3>
          <table>
            <thead><tr><th>Category</th><th class="right">Wins</th>
              <th class="right">Members got</th><th class="right">We got</th></tr></thead>
            <tbody>
              ${stats.revenueByCategory.map((r) => html`
              <tr>
                <td>${CATEGORIES[r.category]?.label ?? r.category}</td>
                <td class="right num muted">${r.n}</td>
                <td class="right num muted">${formatCompact(r.realized)}</td>
                <td class="right num"><strong>${money(r.total)}</strong></td>
              </tr>`)}
            </tbody>
          </table>` : ''}
      </div>

      <div class="card">
        <h2>Ledger integrity</h2>
        <p class="muted small">
          Every fee writes entries that sum to zero, and so does the whole table.
          Checked live against the database on each load.
        </p>
        ${integrity.balanced
          ? html`<div class="flash ok" style="margin:0">Balanced. Every cent is accounted for.</div>`
          : html`<div class="flash err" style="margin:0">
              <strong>Out of balance by ${money(integrity.drift)}.</strong>
              ${integrity.offendingFees.length} fee(s) affected.
            </div>`}

        <h3 style="margin-top:22px">Fees we chose not to charge</h3>
        <p class="muted small" style="margin:0">
          ${stats.waivedCount} wins worth ${formatCompact(stats.waivedRealizedCents)} went through
          with no fee — benefits and rebates, which are free by policy.
        </p>
      </div>
    </div>

    <div class="card" style="margin-top:20px">
      <h2>Recent outcomes</h2>
      ${fees.length ? html`
      <table>
        <thead><tr>
          <th>Opportunity</th><th>Member</th><th class="right">They got</th>
          <th class="right">Our fee</th><th>Payer</th><th class="right"></th>
        </tr></thead>
        <tbody>
          ${fees.map((f) => html`
          <tr style="${f.status === 'reversed' ? 'opacity:.5' : ''}">
            <td>${f.title}<div class="muted small">${CATEGORIES[f.category]?.label}</div></td>
            <td class="muted small">${f.member_name}</td>
            <td class="right num">${money(f.realized_cents)}</td>
            <td class="right num">
              ${f.fee_cents ? html`<strong>${money(f.platform_net_cents)}</strong>`
                : html`<span class="tag good">waived</span>`}
            </td>
            <td class="small muted">${f.fee_cents ? f.payer : (f.waived_reason ?? '')}</td>
            <td class="right">
              ${f.status === 'charged' && f.fee_cents > 0 ? html`
              <form method="post" action="/admin/fees/${f.id}/reverse" style="margin:0"
                    onsubmit="return confirm('Reverse this fee?')">
                <button class="btn danger sm" type="submit">Reverse</button>
              </form>` : ''}
            </td>
          </tr>`)}
        </tbody>
      </table>` : html`<p class="muted" style="margin:0">No outcomes recorded yet.</p>`}
    </div>
  </section>`;

  return layout({ title: 'Admin', user, body, flash });
}
