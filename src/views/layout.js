import { html, raw } from '../lib/html.js';
import { formatCents } from '../money.js';

export const BRAND = {
  name: 'Ninety',
  tagline: 'You keep 90%. We keep the lights on.',
  promise: 'The marketplace that takes the smallest cut it can afford to.',
};

/** Logo mark: a nine drawn as a coin with a slice taken out. */
export const logoMark = (size = 28) => raw(`
<svg width="${size}" height="${size}" viewBox="0 0 32 32" fill="none" aria-hidden="true">
  <circle cx="16" cy="16" r="15" fill="var(--ink)"/>
  <path d="M16 1a15 15 0 0 1 13.0 7.5L16 16z" fill="var(--accent)"/>
  <text x="16" y="22" text-anchor="middle" font-family="ui-sans-serif,system-ui,sans-serif"
        font-size="15" font-weight="700" fill="var(--paper)">9</text>
</svg>`);

const STYLES = `
:root{
  --ink:#0E1111; --ink-soft:#3A4142; --muted:#6B7576; --line:#E4E1DA;
  --paper:#FBFAF7; --card:#FFFFFF; --accent:#C6F24E; --accent-deep:#8FBE0F;
  --good:#0F7B4F; --bad:#B3261E; --radius:12px;
  --shadow:0 1px 2px rgba(14,17,17,.05), 0 8px 24px -12px rgba(14,17,17,.15);
  color-scheme:light;
}
*{box-sizing:border-box}
body{margin:0;background:var(--paper);color:var(--ink);
  font:15px/1.55 ui-sans-serif,system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;
  -webkit-font-smoothing:antialiased}
a{color:inherit}
h1,h2,h3{line-height:1.15;letter-spacing:-.02em;margin:0 0 .4em}
h1{font-size:clamp(28px,4.5vw,44px);font-weight:700}
h2{font-size:clamp(20px,2.6vw,26px);font-weight:650}
h3{font-size:16px;font-weight:650}
p{margin:0 0 1em}
.wrap{max-width:1060px;margin:0 auto;padding-inline:20px}
.narrow{max-width:600px}
.num{font-variant-numeric:tabular-nums;font-feature-settings:"tnum"}

header.site{border-bottom:1px solid var(--line);background:var(--paper);
  position:sticky;top:0;z-index:20}
header.site .bar{display:flex;align-items:center;gap:18px;height:60px}
.brand{display:flex;align-items:center;gap:9px;font-weight:680;letter-spacing:-.02em;
  font-size:17px;text-decoration:none}
header.site nav{margin-left:auto;display:flex;align-items:center;gap:6px;flex-wrap:wrap}
header.site nav a{padding:7px 11px;border-radius:8px;text-decoration:none;
  color:var(--ink-soft);font-weight:520;font-size:14px}
header.site nav a:hover{background:#EFEDE7;color:var(--ink)}

.btn{display:inline-flex;align-items:center;justify-content:center;gap:7px;
  padding:9px 16px;border-radius:9px;border:1px solid var(--ink);background:var(--ink);
  color:var(--paper);font:inherit;font-weight:600;font-size:14px;text-decoration:none;
  cursor:pointer;transition:transform .06s ease, opacity .15s ease}
.btn:hover{opacity:.88}
.btn:active{transform:translateY(1px)}
.btn.accent{background:var(--accent);border-color:var(--accent);color:var(--ink)}
.btn.ghost{background:transparent;color:var(--ink);border-color:var(--line)}
.btn.ghost:hover{background:#EFEDE7;opacity:1}
.btn.danger{background:transparent;border-color:var(--line);color:var(--bad)}
.btn.sm{padding:6px 11px;font-size:13px}
.btn:disabled{opacity:.45;cursor:not-allowed}

.card{background:var(--card);border:1px solid var(--line);border-radius:var(--radius);
  padding:20px;box-shadow:var(--shadow)}
.grid{display:grid;gap:16px}
.cols-2{grid-template-columns:repeat(auto-fit,minmax(260px,1fr))}
.cols-3{grid-template-columns:repeat(auto-fit,minmax(280px,1fr))}
.row{display:flex;gap:12px;align-items:center;flex-wrap:wrap}
.between{justify-content:space-between}
.stack{display:grid;gap:14px}
.muted{color:var(--muted)}
.small{font-size:13px}
.eyebrow{font-size:12px;font-weight:640;letter-spacing:.09em;text-transform:uppercase;
  color:var(--muted);margin-bottom:10px}

.stat{background:var(--card);border:1px solid var(--line);border-radius:var(--radius);padding:16px 18px}
.stat .label{font-size:12.5px;color:var(--muted);font-weight:540;margin-bottom:6px}
.stat .value{font-size:26px;font-weight:680;letter-spacing:-.03em;
  font-variant-numeric:tabular-nums}
.stat .foot{font-size:12.5px;color:var(--muted);margin-top:4px}

label{display:block;font-size:13px;font-weight:600;margin-bottom:5px}
input,textarea,select{width:100%;padding:9px 11px;border:1px solid var(--line);
  border-radius:9px;background:var(--card);font:inherit;color:var(--ink)}
input:focus,textarea:focus,select:focus{outline:2px solid var(--ink);outline-offset:-1px;border-color:var(--ink)}
textarea{min-height:100px;resize:vertical}
.field{margin-bottom:14px}
.hint{font-size:12.5px;color:var(--muted);margin-top:5px}

table{width:100%;border-collapse:collapse;font-size:14px}
th{text-align:left;font-size:12px;text-transform:uppercase;letter-spacing:.06em;
  color:var(--muted);font-weight:620;padding:9px 10px;border-bottom:1px solid var(--line)}
td{padding:11px 10px;border-bottom:1px solid var(--line);vertical-align:middle}
tr:last-child td{border-bottom:0}
td.right,th.right{text-align:right;font-variant-numeric:tabular-nums}

.tag{display:inline-block;padding:2.5px 8px;border-radius:100px;font-size:11.5px;
  font-weight:620;background:#EFEDE7;color:var(--ink-soft)}
.tag.live{background:#DFF3E4;color:var(--good)}
.tag.draft{background:#F2EFE6;color:#8A6D1F}
.tag.accent{background:var(--accent);color:var(--ink)}

.flash{padding:11px 14px;border-radius:9px;margin-bottom:16px;font-size:14px;font-weight:520}
.flash.err{background:#FDECEA;color:var(--bad);border:1px solid #F5C6C2}
.flash.ok{background:#E6F4EC;color:var(--good);border:1px solid #BFE3CE}

.split{border:1px solid var(--line);border-radius:var(--radius);overflow:hidden}
.split .line{display:flex;justify-content:space-between;padding:10px 14px;font-size:14px;
  border-bottom:1px solid var(--line);font-variant-numeric:tabular-nums}
.split .line:last-child{border-bottom:0}
.split .line.total{background:#F4F2EC;font-weight:660}
.split .line.yours{background:#F7FBE9}

footer.site{border-top:1px solid var(--line);margin-top:56px;padding:28px 0 44px;
  color:var(--muted);font-size:13px}
section{padding:52px 0}
.hero{padding:76px 0 60px}
.hero h1{max-width:14ch}
.lede{font-size:clamp(16px,2vw,19px);color:var(--ink-soft);max-width:52ch}
.pricing-card{display:flex;flex-direction:column;gap:12px}
.pricing-card .rate{font-size:38px;font-weight:700;letter-spacing:-.03em;
  font-variant-numeric:tabular-nums}
.pricing-card.featured{border-color:var(--ink);box-shadow:0 0 0 2px var(--ink)}
.pricing-card ul{margin:0;padding-left:18px;color:var(--ink-soft);font-size:14px}
.pricing-card li{margin-bottom:5px}
@media (max-width:640px){
  header.site .bar{height:auto;padding:12px 0;flex-wrap:wrap}
  .hero{padding:48px 0 36px}
  section{padding:36px 0}
  table{font-size:13px}
  td,th{padding:8px 6px}
}
`;

export function layout({ title, user, body, flash, wide = false }) {
  const nav = user
    ? html`
        <a href="/browse">Browse</a>
        <a href="/dashboard">Dashboard</a>
        <a href="/dashboard/earnings">Earnings</a>
        ${user.role === 'admin' ? html`<a href="/admin">Admin</a>` : ''}
        <form method="post" action="/logout" style="margin:0">
          <button class="btn ghost sm" type="submit">Sign out</button>
        </form>`
    : html`
        <a href="/browse">Browse</a>
        <a href="/pricing">Pricing</a>
        <a href="/login">Sign in</a>
        <a class="btn accent sm" href="/signup">Start selling</a>`;

  return html`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title ? `${title} · ${BRAND.name}` : `${BRAND.name} — ${BRAND.tagline}`}</title>
<meta name="description" content="${BRAND.promise}">
<style>${raw(STYLES)}</style>
</head>
<body>
<header class="site">
  <div class="wrap bar">
    <a class="brand" href="/">${logoMark(26)} ${BRAND.name}</a>
    <nav>${nav}</nav>
  </div>
</header>
<main class="wrap ${wide ? '' : ''}" style="padding-top:8px">
  ${flash ? html`<div class="flash ${flash.kind === 'error' ? 'err' : 'ok'}">${flash.message}</div>` : ''}
  ${body}
</main>
<footer class="site">
  <div class="wrap row between">
    <div>${BRAND.name} — ${BRAND.tagline}</div>
    <div class="row" style="gap:16px">
      <a href="/pricing">Pricing</a>
      <a href="/browse">Browse</a>
      <a href="/signup">Sell something</a>
    </div>
  </div>
</footer>
</body>
</html>`;
}

export function statTile(label, value, foot) {
  return html`<div class="stat">
    <div class="label">${label}</div>
    <div class="value">${value}</div>
    ${foot ? html`<div class="foot">${foot}</div>` : ''}
  </div>`;
}

export const money = (cents) => formatCents(cents);
