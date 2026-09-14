import { html, raw } from '../lib/html.js';
import { layout, statTile, money, BRAND } from './layout.js';
import { formatSize } from './public.js';
import {
  PLANS, formatBps, formatCents, MIN_PAYOUT_CENTS, PAYOUT_FEE_CENTS,
  splitSale, bestPlanFor, REFERRAL_SHARE_BPS,
} from '../money.js';

export function dashboardPage({ user, products, stats, flash, origin }) {
  const plan = PLANS[user.plan] ?? PLANS.free;

  // If a cheaper-net plan exists at this creator's current volume, say so. An
  // upgrade that genuinely pays for itself is the easiest revenue to earn.
  let upgrade = null;
  if (stats.orders > 0) {
    const avgPrice = Math.round(stats.gross / stats.orders);
    const best = bestPlanFor(avgPrice, stats.orders);
    if (best.plan.id !== plan.id) {
      const current = splitSale({ grossCents: avgPrice, planId: plan.id });
      const delta = best.monthlyEarningsCents - (current.creatorEarningsCents * stats.orders - plan.monthlyCents);
      if (delta > 0) upgrade = { plan: best.plan, deltaCents: delta };
    }
  }

  const body = html`
  <section style="padding-top:28px">
    <div class="row between" style="margin-bottom:22px">
      <div>
        <div class="eyebrow" style="margin-bottom:4px">Your store</div>
        <h1 style="margin:0">${user.name}</h1>
      </div>
      <a class="btn accent" href="/dashboard/products/new">New product</a>
    </div>

    <div class="grid cols-3" style="margin-bottom:22px">
      ${statTile('Available to withdraw', money(stats.balance),
        stats.balance >= MIN_PAYOUT_CENTS ? 'Ready to pay out' : `Minimum ${formatCents(MIN_PAYOUT_CENTS)}`)}
      ${statTile('Earned all time', money(stats.earned), `${stats.orders} ${stats.orders === 1 ? 'sale' : 'sales'}`)}
      ${statTile('Your plan', plan.name, `${formatBps(plan.takeRateBps)} per sale`)}
    </div>

    ${upgrade ? html`
      <div class="card" style="border-color:var(--ink);margin-bottom:22px">
        <div class="row between">
          <div>
            <strong>You'd keep ${money(upgrade.deltaCents)} more per month on ${upgrade.plan.name}.</strong>
            <div class="muted small">Based on your current volume, after the monthly fee.</div>
          </div>
          <form method="post" action="/dashboard/plan" style="margin:0">
            <input type="hidden" name="plan" value="${upgrade.plan.id}">
            <button class="btn accent sm" type="submit">Switch to ${upgrade.plan.name}</button>
          </form>
        </div>
      </div>` : ''}

    <div class="card">
      <div class="row between" style="margin-bottom:12px">
        <h2 style="margin:0">Products</h2>
        <span class="muted small">${products.length} total</span>
      </div>
      ${products.length ? html`
      <table>
        <thead><tr>
          <th>Product</th><th class="right">Price</th><th class="right">Sold</th>
          <th>Status</th><th class="right">Actions</th>
        </tr></thead>
        <tbody>
          ${products.map((p) => html`
          <tr>
            <td>
              <strong>${p.title}</strong>
              <div class="muted small">${p.file_name ? `${p.file_name} · ${formatSize(p.file_size)}` : 'No file uploaded'}</div>
            </td>
            <td class="right num">${money(p.price_cents)}</td>
            <td class="right num">${p.sales_count}</td>
            <td>${p.published
                  ? html`<span class="tag live">Live</span>`
                  : html`<span class="tag draft">Draft</span>`}</td>
            <td class="right">
              <div class="row" style="justify-content:flex-end;gap:6px">
                <a class="btn ghost sm" href="/dashboard/products/${p.id}">Edit</a>
                ${p.published ? html`<a class="btn ghost sm" href="/p/${p.id}">View</a>` : ''}
              </div>
            </td>
          </tr>`)}
        </tbody>
      </table>`
      : html`<p class="muted" style="margin:0">
          No products yet. <a href="/dashboard/products/new">Add your first one</a> — it takes about a minute.
        </p>`}
    </div>

    <div class="card" style="margin-top:22px">
      <h2>Invite creators, earn on their sales</h2>
      <p class="muted small">
        Anyone who joins ${BRAND.name} with your link earns you
        ${formatBps(REFERRAL_SHARE_BPS)} of our fee on everything they sell for a year.
        It costs them nothing.
      </p>
      <div class="row" style="margin-top:12px">
        <input readonly value="${origin}/signup?ref=${user.referral_code}"
               id="ref-link" style="max-width:420px" onclick="this.select()">
        <button class="btn ghost sm" type="button"
          onclick="navigator.clipboard.writeText(document.getElementById('ref-link').value);this.textContent='Copied'">
          Copy
        </button>
      </div>
      <div class="row" style="gap:26px;margin-top:14px">
        <div><div class="muted small">Creators referred</div><strong class="num">${stats.referralCount}</strong></div>
        <div><div class="muted small">Referral earnings</div><strong class="num">${money(stats.referralEarnings)}</strong></div>
      </div>
    </div>
  </section>`;

  return layout({ title: 'Dashboard', user, body, flash });
}

export function productFormPage({ user, product, flash, uploadTarget }) {
  const isNew = !product;
  const body = html`
  <section class="narrow" style="margin:0 auto;padding-top:28px">
    <a class="small muted" href="/dashboard">← dashboard</a>
    <h1 style="margin-top:12px">${isNew ? 'New product' : product.title}</h1>

    <form method="post" action="${isNew ? '/dashboard/products/new' : `/dashboard/products/${product.id}`}" class="card">
      <div class="field">
        <label for="title">Title</label>
        <input id="title" name="title" required value="${product?.title ?? ''}"
               placeholder="e.g. 40 Lightroom presets for film looks">
      </div>
      <div class="field">
        <label for="summary">One-line summary</label>
        <input id="summary" name="summary" maxlength="200" value="${product?.summary ?? ''}"
               placeholder="What a buyer gets, in one sentence.">
      </div>
      <div class="field">
        <label for="price">Price (USD)</label>
        <input id="price" name="price" required inputmode="decimal"
               value="${product ? (product.price_cents / 100).toFixed(2) : '29.00'}">
        <div class="hint" id="take-hint"></div>
      </div>
      <div class="field">
        <label for="description">Full description</label>
        <textarea id="description" name="description"
                  placeholder="What's included, who it's for, what they can do with it.">${product?.description ?? ''}</textarea>
      </div>
      ${!isNew ? html`
      <div class="field">
        <label class="row" style="gap:8px;align-items:center">
          <input type="checkbox" name="published" value="1" style="width:auto"
                 ${product.published ? raw('checked') : ''}>
          <span>Published — visible in Browse and available to buy</span>
        </label>
        ${!product.file_path ? html`<div class="hint">Upload a file first; a product with no file can't be published.</div>` : ''}
      </div>` : ''}
      <button class="btn accent" type="submit">${isNew ? 'Create product' : 'Save changes'}</button>
    </form>

    ${!isNew ? html`
    <div class="card" style="margin-top:18px">
      <h3>File</h3>
      <p class="muted small">
        ${product.file_name
          ? html`Current file: <strong>${product.file_name}</strong> (${formatSize(product.file_size)}). Uploading replaces it.`
          : 'Buyers download this file after paying.'}
      </p>
      <input type="file" id="file-input" style="border:0;padding-left:0">
      <div id="upload-status" class="hint"></div>
      <script>${raw(uploadScript(uploadTarget))}</script>
    </div>

    <form method="post" action="/dashboard/products/${product.id}/delete" style="margin-top:18px"
          onsubmit="return confirm('Delete this product? Past buyers keep their downloads.')">
      <button class="btn danger sm" type="submit">Delete product</button>
    </form>` : ''}
  </section>

  <script>${raw(takeHintScript(user.plan))}</script>`;

  return layout({ title: isNew ? 'New product' : 'Edit product', user, body, flash });
}

/** Uploads raw bytes with a PUT so the server needs no multipart parser. */
function uploadScript(target) {
  return `
(function(){
  var input = document.getElementById('file-input');
  var status = document.getElementById('upload-status');
  if (!input) return;
  input.addEventListener('change', async function(){
    var file = input.files && input.files[0];
    if (!file) return;
    if (file.size > 50 * 1024 * 1024) { status.textContent = 'File is larger than the 50 MB limit.'; return; }
    status.textContent = 'Uploading ' + file.name + '...';
    try {
      var res = await fetch(${JSON.stringify(target)}, {
        method: 'PUT',
        headers: { 'x-file-name': encodeURIComponent(file.name), 'content-type': 'application/octet-stream' },
        body: file
      });
      var data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || 'Upload failed');
      status.textContent = 'Uploaded ' + data.fileName + '. Reloading...';
      setTimeout(function(){ location.reload(); }, 600);
    } catch (err) {
      status.textContent = err.message;
    }
  });
})();`;
}

/** Live "you keep X" hint under the price field. Same math as the server. */
function takeHintScript(planId) {
  const plan = PLANS[planId] ?? PLANS.free;
  return `
(function(){
  var price = document.getElementById('price');
  var hint = document.getElementById('take-hint');
  if (!price || !hint) return;
  function bps(c,b){ return Math.floor((c*b + 5000)/10000); }
  function fmt(c){ return '$' + Math.floor(c/100).toLocaleString('en-US') + '.' + String(c%100).padStart(2,'0'); }
  function render(){
    var gross = Math.round((parseFloat(price.value)||0)*100);
    if (gross < 100) { hint.textContent = 'Minimum price is $1.00.'; return; }
    var proc = bps(gross, 290) + 30;
    var net = gross - proc;
    var fee = bps(net, ${plan.takeRateBps});
    hint.textContent = 'You keep ' + fmt(net - fee) + ' per sale on the ${plan.name} plan '
      + '(' + fmt(proc) + ' processing, ' + fmt(fee) + ' our fee).';
  }
  price.addEventListener('input', render);
  render();
})();`;
}

export function earningsPage({ user, stats, orders, payouts, flash }) {
  const plan = PLANS[user.plan] ?? PLANS.free;
  const canPayOut = stats.balance >= MIN_PAYOUT_CENTS;

  const body = html`
  <section style="padding-top:28px">
    <h1>Earnings</h1>

    <div class="grid cols-3" style="margin:20px 0">
      ${statTile('Available', money(stats.balance), 'Withdrawable now')}
      ${statTile('Gross sales', money(stats.gross), `${stats.orders} orders`)}
      ${statTile(`Fees paid (${formatBps(plan.takeRateBps)})`, money(stats.fees), 'To keep the platform running')}
    </div>

    <div class="card">
      <h2>Withdraw</h2>
      ${canPayOut ? html`
        <p class="muted small">
          You'll receive ${money(stats.balance - PAYOUT_FEE_CENTS)}
          after the ${formatCents(PAYOUT_FEE_CENTS)} transfer fee.
        </p>
        <form method="post" action="/dashboard/payout" class="row" style="margin-top:12px">
          <input name="destination" required placeholder="Bank account, PayPal, or wallet"
                 value="${user.payout_handle ?? ''}" style="max-width:340px">
          <button class="btn accent" type="submit">Withdraw ${money(stats.balance - PAYOUT_FEE_CENTS)}</button>
        </form>`
      : html`
        <p class="muted small" style="margin:0">
          You need ${formatCents(MIN_PAYOUT_CENTS)} to withdraw.
          You're ${money(Math.max(0, MIN_PAYOUT_CENTS - stats.balance))} away.
        </p>`}
    </div>

    <div class="card" style="margin-top:20px">
      <h2>Sales</h2>
      ${orders.length ? html`
      <table>
        <thead><tr>
          <th>Product</th><th>Buyer</th><th class="right">Paid</th>
          <th class="right">Fees</th><th class="right">You kept</th><th>When</th>
        </tr></thead>
        <tbody>
          ${orders.map((o) => html`
          <tr style="${o.status === 'refunded' ? 'opacity:.5' : ''}">
            <td>${o.title}${o.status === 'refunded' ? html` <span class="tag">refunded</span>` : ''}</td>
            <td class="muted small">${maskEmail(o.buyer_email)}</td>
            <td class="right num">${money(o.gross_cents)}</td>
            <td class="right num muted">${money(o.processing_cents + o.platform_fee_cents)}</td>
            <td class="right num"><strong>${money(o.creator_earnings_cents)}</strong></td>
            <td class="muted small">${o.created_at}</td>
          </tr>`)}
        </tbody>
      </table>`
      : html`<p class="muted" style="margin:0">No sales yet.</p>`}
    </div>

    ${payouts.length ? html`
    <div class="card" style="margin-top:20px">
      <h2>Withdrawals</h2>
      <table>
        <thead><tr><th>ID</th><th>To</th><th class="right">Fee</th><th class="right">Received</th><th>When</th></tr></thead>
        <tbody>
          ${payouts.map((p) => html`
          <tr>
            <td class="num small">${p.id}</td>
            <td class="muted small">${p.destination}</td>
            <td class="right num muted">${money(p.fee_cents)}</td>
            <td class="right num"><strong>${money(p.amount_cents)}</strong></td>
            <td class="muted small">${p.created_at}</td>
          </tr>`)}
        </tbody>
      </table>
    </div>` : ''}

    <div class="card" style="margin-top:20px">
      <h2>Plan</h2>
      <div class="grid cols-3" style="margin-top:12px">
        ${Object.values(PLANS).map((p) => html`
          <div class="card pricing-card ${p.id === user.plan ? 'featured' : ''}" style="box-shadow:none">
            <div class="row between">
              <h3 style="margin:0">${p.name}</h3>
              ${p.id === user.plan ? html`<span class="tag accent">Current</span>` : ''}
            </div>
            <div class="rate" style="font-size:28px">${formatBps(p.takeRateBps)}</div>
            <div class="muted small" style="margin-top:-8px">
              ${p.monthlyCents ? `${formatCents(p.monthlyCents)}/month` : 'No monthly fee'}
            </div>
            ${p.id === user.plan ? '' : html`
              <form method="post" action="/dashboard/plan" style="margin-top:auto">
                <input type="hidden" name="plan" value="${p.id}">
                <button class="btn ghost sm" type="submit" style="width:100%">Switch to ${p.name}</button>
              </form>`}
          </div>`)}
      </div>
    </div>
  </section>`;

  return layout({ title: 'Earnings', user, body, flash });
}

function maskEmail(email) {
  const [name, domain] = String(email).split('@');
  if (!domain) return email;
  const shown = name.slice(0, 2);
  return `${shown}${'•'.repeat(Math.max(1, name.length - 2))}@${domain}`;
}
