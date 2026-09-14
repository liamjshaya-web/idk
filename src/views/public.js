import { html, raw } from '../lib/html.js';
import { layout, BRAND, logoMark, money } from './layout.js';
import { PLANS, splitSale, formatCents, formatBps, PROCESSING_PERCENT_BPS, PROCESSING_FIXED_CENTS } from '../money.js';

export function landingPage({ user, products }) {
  const example = splitSale({ grossCents: 4900, planId: 'free' });

  const body = html`
  <div class="hero">
    <div class="eyebrow">${BRAND.promise}</div>
    <h1>Sell your work. Keep ninety percent of it.</h1>
    <p class="lede">
      ${BRAND.name} hosts your digital products, takes the payment, delivers the file,
      and pays you. We charge ${formatBps(PLANS.free.takeRateBps)} — and less than that
      as you grow. No monthly fee to start.
    </p>
    <div class="row" style="margin-top:26px">
      <a class="btn accent" href="/signup">Start selling free</a>
      <a class="btn ghost" href="/browse">See what people are selling</a>
    </div>
  </div>

  <section style="padding-top:0">
    <div class="grid cols-2" style="align-items:start">
      <div>
        <h2>Every cent, shown to you</h2>
        <p class="muted">
          Most platforms bury the split. Here is exactly what happens when someone
          buys a $49 product on the free plan:
        </p>
        <div class="split" style="margin-top:14px">
          <div class="line total"><span>Buyer pays</span><span class="num">${money(example.grossCents)}</span></div>
          <div class="line"><span>Card processing (${formatBps(PROCESSING_PERCENT_BPS)} + ${formatCents(PROCESSING_FIXED_CENTS)}, at cost)</span><span class="num">−${money(example.processingCents)}</span></div>
          <div class="line"><span>${BRAND.name} fee (${formatBps(example.takeRateBps)})</span><span class="num">−${money(example.platformFeeCents)}</span></div>
          <div class="line yours total"><span>You receive</span><span class="num">${money(example.creatorEarningsCents)}</span></div>
        </div>
        <p class="hint" style="margin-top:10px">
          We pass processing through at cost. We do not mark it up and call it a platform fee.
        </p>
      </div>
      <div class="stack">
        ${[
          ['Upload anything', 'PDFs, presets, templates, code, audio, courses. One file, one price, one link.'],
          ['Paid in seconds', 'Buyers check out on a hosted page. Your balance updates the moment it clears.'],
          ['Withdraw whenever', 'No 30-day hold. Clear $10 and you can take it out.'],
          ['Bring a friend, earn on it', 'Refer another creator and earn a share of our fee on their sales for a year.'],
        ].map(([title, text]) => html`
          <div class="card">
            <h3>${title}</h3>
            <p class="muted small" style="margin:0">${text}</p>
          </div>`)}
      </div>
    </div>
  </section>

  ${products.length ? html`
  <section>
    <div class="row between" style="margin-bottom:16px">
      <h2 style="margin:0">Selling right now</h2>
      <a class="small" href="/browse">Browse all →</a>
    </div>
    <div class="grid cols-3">
      ${products.slice(0, 6).map(productCard)}
    </div>
  </section>` : ''}

  <section>
    <div class="card" style="text-align:center;padding:44px 24px">
      ${logoMark(40)}
      <h2 style="margin-top:14px">It costs nothing to find out if this works</h2>
      <p class="muted" style="max-width:44ch;margin:0 auto 20px">
        Free plan, no card required. You only ever pay us when you get paid.
      </p>
      <a class="btn accent" href="/signup">Create your store</a>
    </div>
  </section>`;

  return layout({ title: null, user, body });
}

export function productCard(product) {
  return html`
  <a class="card" href="/p/${product.id}" style="text-decoration:none;display:block">
    <div class="row between" style="margin-bottom:8px">
      <span class="tag">${product.creator_name}</span>
      <strong class="num">${money(product.price_cents)}</strong>
    </div>
    <h3 style="margin-bottom:6px">${product.title}</h3>
    <p class="muted small" style="margin:0">${product.summary || 'No description yet.'}</p>
    ${product.sales_count > 0
      ? html`<div class="small muted" style="margin-top:10px">${product.sales_count} sold</div>`
      : ''}
  </a>`;
}

export function browsePage({ user, products, query }) {
  const body = html`
  <section>
    <h1>Browse</h1>
    <form method="get" action="/browse" class="row" style="margin:18px 0 26px">
      <input type="search" name="q" placeholder="Search products" value="${query ?? ''}" style="max-width:340px">
      <button class="btn ghost" type="submit">Search</button>
    </form>
    ${products.length
      ? html`<div class="grid cols-3">${products.map(productCard)}</div>`
      : html`<div class="card"><p class="muted" style="margin:0">
            Nothing here yet. ${''}<a href="/signup">Be the first to sell something.</a>
          </p></div>`}
  </section>`;
  return layout({ title: 'Browse', user, body });
}

export function productPage({ user, product, flash }) {
  const body = html`
  <section class="narrow" style="margin:0 auto">
    <div class="eyebrow">by ${product.creator_name}</div>
    <h1>${product.title}</h1>
    <p class="lede">${product.summary}</p>

    <div class="card" style="margin:22px 0">
      <div class="row between">
        <div>
          <div class="muted small">Price</div>
          <div style="font-size:30px;font-weight:700" class="num">${money(product.price_cents)}</div>
        </div>
        <a class="btn accent" href="/p/${product.id}/buy">Buy now</a>
      </div>
      ${product.file_name ? html`
        <div class="small muted" style="margin-top:14px;border-top:1px solid var(--line);padding-top:12px">
          Instant download · ${product.file_name} · ${formatSize(product.file_size)}
        </div>` : ''}
    </div>

    ${product.description ? html`
      <div style="white-space:pre-wrap">${product.description}</div>` : ''}
  </section>`;
  return layout({ title: product.title, user, body, flash });
}

export function checkoutPage({ user, product, flash, gatewayLabel, isLive }) {
  const body = html`
  <section class="narrow" style="margin:0 auto">
    <a class="small muted" href="/p/${product.id}">← back</a>
    <h1 style="margin-top:12px">Checkout</h1>

    <div class="card" style="margin:18px 0">
      <div class="row between">
        <div>
          <strong>${product.title}</strong>
          <div class="muted small">by ${product.creator_name}</div>
        </div>
        <strong class="num" style="font-size:20px">${money(product.price_cents)}</strong>
      </div>
    </div>

    ${!isLive ? html`
      <div class="flash ok" style="background:#FFF8E1;border-color:#F0E2B6;color:#7A5C00">
        <strong>Test mode.</strong> No real money moves. Any 16 digits work;
        a number ending in <code>0002</code> simulates a decline.
      </div>` : ''}

    <form method="post" action="/p/${product.id}/buy" class="card">
      <div class="field">
        <label for="buyer_email">Email — where we send the download</label>
        <input id="buyer_email" name="buyer_email" type="email" required
               value="${user?.email ?? ''}" placeholder="you@example.com">
      </div>
      <div class="field">
        <label for="card_number">Card number</label>
        <input id="card_number" name="card_number" inputmode="numeric" required
               placeholder="4242 4242 4242 4242" autocomplete="cc-number">
        <div class="hint">Processed by ${gatewayLabel}.</div>
      </div>
      <button class="btn accent" type="submit" style="width:100%">
        Pay ${money(product.price_cents)}
      </button>
    </form>
  </section>`;
  return layout({ title: `Buy ${product.title}`, user, body, flash });
}

export function receiptPage({ user, product, order, downloadToken }) {
  const body = html`
  <section class="narrow" style="margin:0 auto;text-align:center">
    <div style="font-size:44px">✓</div>
    <h1>You're all set</h1>
    <p class="lede" style="margin:0 auto 24px">
      ${product.title} is yours. We also emailed the link to ${order.buyer_email}.
    </p>
    <a class="btn accent" href="/download/${downloadToken}">Download ${product.file_name ?? 'your file'}</a>
    <div class="card" style="margin-top:28px;text-align:left">
      <div class="row between small"><span class="muted">Order</span><span class="num">${order.id}</span></div>
      <div class="row between small"><span class="muted">Paid</span><span class="num">${money(order.gross_cents)}</span></div>
      <div class="row between small"><span class="muted">Link expires</span><span>in 30 days, 10 downloads</span></div>
    </div>
  </section>`;
  return layout({ title: 'Thank you', user, body });
}

export function pricingPage({ user }) {
  const body = html`
  <section>
    <div class="eyebrow">Pricing</div>
    <h1>The more you sell, the less we take.</h1>
    <p class="lede">
      Every plan includes the whole platform. The only difference is our cut —
      and a monthly fee that buys the cut down. Move the numbers below and see
      which one leaves you with more.
    </p>

    <div class="grid cols-3" style="margin:32px 0">
      ${Object.values(PLANS).map((plan) => html`
        <div class="card pricing-card ${plan.id === 'pro' ? 'featured' : ''}">
          <!-- The badge slot is reserved in every card so the rate numbers
               line up across the row whether or not a card is badged. -->
          <div style="height:22px">
            ${plan.id === 'pro' ? html`<span class="tag accent">Most popular</span>` : ''}
          </div>
          <div style="min-height:64px">
            <h3 style="margin-bottom:2px">${plan.name}</h3>
            <div class="muted small">${plan.blurb}</div>
          </div>
          <div class="rate">${formatBps(plan.takeRateBps)}</div>
          <div class="muted small" style="margin-top:-8px">
            per sale${plan.monthlyCents ? ` + ${formatCents(plan.monthlyCents)}/mo` : ' · no monthly fee'}
          </div>
          <ul>${plan.features.map((f) => html`<li>${f}</li>`)}</ul>
          <a class="btn ${plan.id === 'pro' ? 'accent' : 'ghost'}" href="/signup" style="margin-top:auto">
            ${plan.monthlyCents ? `Choose ${plan.name}` : 'Start free'}
          </a>
        </div>`)}
    </div>

    <div class="card">
      <h2>Which plan pays you the most?</h2>
      <p class="muted small">Enter your price and how many you expect to sell a month.</p>
      <div class="row" style="margin:16px 0">
        <div style="flex:1;min-width:150px">
          <label for="calc-price">Price per sale</label>
          <input id="calc-price" type="number" min="1" step="1" value="49">
        </div>
        <div style="flex:1;min-width:150px">
          <label for="calc-qty">Sales per month</label>
          <input id="calc-qty" type="number" min="1" step="1" value="40">
        </div>
      </div>
      <table id="calc-table">
        <thead><tr>
          <th>Plan</th><th class="right">Our cut</th>
          <th class="right">Monthly fee</th><th class="right">You keep</th>
        </tr></thead>
        <tbody></tbody>
      </table>
    </div>
  </section>

  <script>${raw(calculatorScript())}</script>`;

  return layout({ title: 'Pricing', user, body });
}

/** The calculator runs client-side but uses the exact same arithmetic as the
 *  server's money.js, so the number a creator is quoted is the number they get. */
function calculatorScript() {
  const plans = JSON.stringify(
    Object.values(PLANS).map((p) => ({ id: p.id, name: p.name, bps: p.takeRateBps, monthly: p.monthlyCents }))
  );
  return `
(function(){
  var PLANS = ${plans};
  var PCT = ${PROCESSING_PERCENT_BPS}, FIX = ${PROCESSING_FIXED_CENTS};
  var price = document.getElementById('calc-price');
  var qty = document.getElementById('calc-qty');
  var body = document.querySelector('#calc-table tbody');
  function bps(c, b){ var s = c < 0 ? -1 : 1; return s * Math.floor((Math.abs(c)*b + 5000)/10000); }
  function fmt(c){
    var sign = c < 0 ? '-' : '';
    c = Math.abs(c);
    return sign + '$' + Math.floor(c/100).toLocaleString('en-US') + '.' + String(c%100).padStart(2,'0');
  }
  function render(){
    var gross = Math.round((parseFloat(price.value)||0) * 100);
    var n = Math.max(0, parseInt(qty.value, 10) || 0);
    if (gross < 100) { body.innerHTML = '<tr><td colspan="4" class="muted">Minimum price is $1.00</td></tr>'; return; }
    var rows = PLANS.map(function(p){
      var proc = bps(gross, PCT) + FIX;
      var net = gross - proc;
      var fee = bps(net, p.bps);
      var keepEach = net - fee;
      return { p: p, fees: fee*n + p.monthly, keep: keepEach*n - p.monthly };
    });
    var best = rows.reduce(function(a,b){ return b.keep > a.keep ? b : a; });
    body.innerHTML = rows.map(function(r){
      var win = r === best;
      return '<tr' + (win ? ' style="background:#F7FBE9"' : '') + '>'
        + '<td><strong>' + r.p.name + '</strong>' + (win ? ' <span class="tag accent">Best for you</span>' : '') + '</td>'
        + '<td class="right">' + (r.p.bps/100) + '%</td>'
        + '<td class="right">' + (r.p.monthly ? fmt(r.p.monthly) : '—') + '</td>'
        + '<td class="right"><strong>' + fmt(r.keep) + '</strong></td>'
        + '</tr>';
    }).join('');
  }
  price.addEventListener('input', render);
  qty.addEventListener('input', render);
  render();
})();`;
}

export function authPage({ mode, flash, referral }) {
  const isSignup = mode === 'signup';
  const body = html`
  <section class="narrow" style="margin:0 auto;max-width:420px">
    <h1>${isSignup ? 'Start selling' : 'Welcome back'}</h1>
    <p class="muted">
      ${isSignup
        ? html`Free plan, no card. You keep ${formatBps(10000 - PLANS.free.takeRateBps)} of every sale.`
        : 'Sign in to your store.'}
    </p>
    ${referral ? html`<div class="flash ok">You were invited by a ${BRAND.name} creator.</div>` : ''}
    <form method="post" action="${isSignup ? '/signup' : '/login'}" class="card" style="margin-top:18px">
      ${isSignup ? html`
        <div class="field">
          <label for="name">Your name or brand</label>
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
        ${isSignup ? 'Create my store' : 'Sign in'}
      </button>
    </form>
    <p class="small muted" style="text-align:center;margin-top:16px">
      ${isSignup
        ? html`Already selling? <a href="/login">Sign in</a>`
        : html`New here? <a href="/signup">Start selling</a>`}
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

export function formatSize(bytes) {
  const n = Number(bytes) || 0;
  if (n < 1024) return `${n} B`;
  if (n < 1024 ** 2) return `${(n / 1024).toFixed(0)} KB`;
  return `${(n / 1024 ** 2).toFixed(1)} MB`;
}
