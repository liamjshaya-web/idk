import { html } from '../lib/html.js';
import { layout, statTile, money } from './layout.js';
import { formatBps, PLANS } from '../money.js';

const KIND_LABELS = {
  platform_fee: 'Take rate on sales',
  subscription: 'Plan subscriptions',
  payout_fee: 'Withdrawal fees',
  refund_platform_fee: 'Refunded fees',
};

export function adminPage({ user, stats, orders, integrity, flash, gatewayLabel, isLive }) {
  const body = html`
  <section style="padding-top:28px">
    <div class="row between" style="margin-bottom:6px">
      <h1 style="margin:0">Platform</h1>
      <span class="tag ${isLive ? 'live' : 'draft'}">
        ${isLive ? `Live · ${gatewayLabel}` : 'Test mode · no real money'}
      </span>
    </div>
    <p class="muted">What the business earned, and what it owes.</p>

    <div class="grid cols-3" style="margin:20px 0">
      ${statTile('Platform revenue', money(stats.revenueCents), 'All sources, net of refunds')}
      ${statTile('GMV', money(stats.gmvCents), `${stats.orderCount} orders`)}
      ${statTile('Effective take', formatBps(stats.effectiveTakeBps), 'Revenue ÷ GMV')}
      ${statTile('MRR', money(stats.mrrCents), `${stats.payingCreatorCount} paying creators`)}
      ${statTile('Creators', String(stats.creatorCount), `${stats.payingCreatorCount} on a paid plan`)}
      ${statTile('Owed to creators', money(stats.owedToCreatorsCents), 'Unwithdrawn balances')}
    </div>

    <div class="grid cols-2">
      <div class="card">
        <h2>Where the money comes from</h2>
        ${stats.revenueByKind.length ? html`
        <table>
          <thead><tr><th>Source</th><th class="right">Count</th><th class="right">Revenue</th></tr></thead>
          <tbody>
            ${stats.revenueByKind.map((row) => html`
            <tr>
              <td>${KIND_LABELS[row.kind] ?? row.kind}</td>
              <td class="right num muted">${row.n}</td>
              <td class="right num"><strong>${money(row.total)}</strong></td>
            </tr>`)}
          </tbody>
        </table>`
        : html`<p class="muted" style="margin:0">No revenue yet.</p>`}
      </div>

      <div class="card">
        <h2>Ledger integrity</h2>
        <p class="muted small">
          Every sale writes entries that must sum to zero. This check runs against
          the live database each time you load this page.
        </p>
        ${integrity.balanced
          ? html`<div class="flash ok" style="margin:0">
              Balanced. Every cent is accounted for.
            </div>`
          : html`<div class="flash err" style="margin:0">
              <strong>Out of balance by ${money(integrity.drift)}.</strong>
              ${integrity.offendingOrders.length} order(s) affected:
              ${integrity.offendingOrders.map((o) => o.order_id).join(', ')}
            </div>`}
        <div style="margin-top:14px">
          <div class="muted small">Take rates in effect</div>
          <table style="margin-top:6px">
            <tbody>
              ${Object.values(PLANS).map((p) => html`
              <tr>
                <td>${p.name}</td>
                <td class="right num">${formatBps(p.takeRateBps)}</td>
                <td class="right num muted">${p.monthlyCents ? money(p.monthlyCents) + '/mo' : '—'}</td>
              </tr>`)}
            </tbody>
          </table>
        </div>
      </div>
    </div>

    <div class="card" style="margin-top:20px">
      <h2>Recent orders</h2>
      ${orders.length ? html`
      <table>
        <thead><tr>
          <th>Product</th><th>Creator</th><th class="right">Gross</th>
          <th class="right">Our cut</th><th>Status</th><th class="right"></th>
        </tr></thead>
        <tbody>
          ${orders.map((o) => html`
          <tr style="${o.status === 'refunded' ? 'opacity:.5' : ''}">
            <td>${o.title}</td>
            <td class="muted small">${o.creator_name}</td>
            <td class="right num">${money(o.gross_cents)}</td>
            <td class="right num"><strong>${money(o.platform_net_cents)}</strong></td>
            <td>${o.status === 'refunded'
                  ? html`<span class="tag">refunded</span>`
                  : html`<span class="tag live">paid</span>`}</td>
            <td class="right">
              ${o.status === 'paid' ? html`
              <form method="post" action="/admin/orders/${o.id}/refund" style="margin:0"
                    onsubmit="return confirm('Refund this order? The creator\\'s balance is reduced.')">
                <button class="btn danger sm" type="submit">Refund</button>
              </form>` : ''}
            </td>
          </tr>`)}
        </tbody>
      </table>`
      : html`<p class="muted" style="margin:0">No orders yet.</p>`}
    </div>
  </section>`;

  return layout({ title: 'Admin', user, body, flash });
}
