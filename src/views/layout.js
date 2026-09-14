import { html, raw } from '../lib/html.js';
import { formatCents } from '../money.js';

export const BRAND = {
  name: 'Tipoff',
  tagline: 'The opportunities you never hear about.',
  promise: 'Jobs, grants, gigs and money you are owed — before the deadline, not after.',
};

/** Logo: a signal going out. Three arcs radiating from a filled point. */
export const logoMark = (size = 28) => raw(`
<svg width="${size}" height="${size}" viewBox="0 0 32 32" fill="none" aria-hidden="true">
  <circle cx="16" cy="16" r="15" fill="var(--ink)"/>
  <circle cx="11" cy="16" r="3" fill="var(--accent)"/>
  <path d="M16.5 10.5a7 7 0 0 1 0 11" stroke="var(--paper)" stroke-width="2" stroke-linecap="round"/>
  <path d="M20.5 7.5a12 12 0 0 1 0 17" stroke="var(--accent)" stroke-width="2" stroke-linecap="round"/>
</svg>`);

const STYLES = `
:root{
  --ink:#12151C; --ink-soft:#3C4351; --muted:#6E7686; --line:#E3E3DE;
  --paper:#FAFAF7; --card:#FFFFFF; --accent:#F5A524; --accent-soft:#FEF3DD;
  --good:#0E7C52; --good-soft:#E3F4EB; --bad:#C0392B; --bad-soft:#FCEBE9;
  --radius:12px; --shadow:0 1px 2px rgba(18,21,28,.05), 0 8px 24px -14px rgba(18,21,28,.2);
  color-scheme:light;
}
*{box-sizing:border-box}
body{margin:0;background:var(--paper);color:var(--ink);
  font:15px/1.55 ui-sans-serif,system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;
  -webkit-font-smoothing:antialiased}
a{color:inherit}
h1,h2,h3{line-height:1.15;letter-spacing:-.022em;margin:0 0 .4em}
h1{font-size:clamp(28px,4.5vw,44px);font-weight:700}
h2{font-size:clamp(20px,2.6vw,26px);font-weight:650}
h3{font-size:16px;font-weight:650}
p{margin:0 0 1em}
.wrap{max-width:1080px;margin:0 auto;padding-inline:20px}
.narrow{max-width:620px}
.num{font-variant-numeric:tabular-nums;font-feature-settings:"tnum"}

header.site{border-bottom:1px solid var(--line);background:var(--paper);position:sticky;top:0;z-index:20}
header.site .bar{display:flex;align-items:center;gap:18px;height:60px}
.brand{display:flex;align-items:center;gap:9px;font-weight:680;letter-spacing:-.02em;
  font-size:17px;text-decoration:none}
header.site nav{margin-left:auto;display:flex;align-items:center;gap:4px;flex-wrap:wrap}
header.site nav a{padding:7px 11px;border-radius:8px;text-decoration:none;
  color:var(--ink-soft);font-weight:520;font-size:14px}
header.site nav a:hover{background:#EFEEE8;color:var(--ink)}

.btn{display:inline-flex;align-items:center;justify-content:center;gap:7px;padding:9px 16px;
  border-radius:9px;border:1px solid var(--ink);background:var(--ink);color:var(--paper);
  font:inherit;font-weight:600;font-size:14px;text-decoration:none;cursor:pointer;
  transition:transform .06s ease,opacity .15s ease}
.btn:hover{opacity:.88}
.btn:active{transform:translateY(1px)}
.btn.accent{background:var(--accent);border-color:var(--accent);color:var(--ink)}
.btn.ghost{background:transparent;color:var(--ink);border-color:var(--line)}
.btn.ghost:hover{background:#EFEEE8;opacity:1}
.btn.danger{background:transparent;border-color:var(--line);color:var(--bad)}
.btn.sm{padding:6px 11px;font-size:13px}

.card{background:var(--card);border:1px solid var(--line);border-radius:var(--radius);
  padding:20px;box-shadow:var(--shadow)}
.grid{display:grid;gap:16px}
.cols-2{grid-template-columns:repeat(auto-fit,minmax(300px,1fr))}
.cols-3{grid-template-columns:repeat(auto-fit,minmax(290px,1fr))}
.row{display:flex;gap:12px;align-items:center;flex-wrap:wrap}
.between{justify-content:space-between}
.stack{display:grid;gap:14px}
.muted{color:var(--muted)}
.small{font-size:13px}
.eyebrow{font-size:12px;font-weight:640;letter-spacing:.09em;text-transform:uppercase;
  color:var(--muted);margin-bottom:10px}

.stat{background:var(--card);border:1px solid var(--line);border-radius:var(--radius);padding:16px 18px}
.stat .label{font-size:12.5px;color:var(--muted);font-weight:540;margin-bottom:6px}
.stat .value{font-size:26px;font-weight:680;letter-spacing:-.03em;font-variant-numeric:tabular-nums}
.stat .foot{font-size:12.5px;color:var(--muted);margin-top:4px}
.stat.alarm{border-color:var(--bad);background:var(--bad-soft)}
.stat.alarm .value{color:var(--bad)}

label{display:block;font-size:13px;font-weight:600;margin-bottom:5px}
input,textarea,select{width:100%;padding:9px 11px;border:1px solid var(--line);border-radius:9px;
  background:var(--card);font:inherit;color:var(--ink)}
input:focus,textarea:focus,select:focus{outline:2px solid var(--ink);outline-offset:-1px;border-color:var(--ink)}
textarea{min-height:90px;resize:vertical}
.field{margin-bottom:14px}
.hint{font-size:12.5px;color:var(--muted);margin-top:5px}

table{width:100%;border-collapse:collapse;font-size:14px}
th{text-align:left;font-size:12px;text-transform:uppercase;letter-spacing:.06em;color:var(--muted);
  font-weight:620;padding:9px 10px;border-bottom:1px solid var(--line)}
td{padding:11px 10px;border-bottom:1px solid var(--line);vertical-align:middle}
tr:last-child td{border-bottom:0}
td.right,th.right{text-align:right;font-variant-numeric:tabular-nums}

.tag{display:inline-block;padding:2.5px 8px;border-radius:100px;font-size:11.5px;font-weight:620;
  background:#EFEEE8;color:var(--ink-soft)}
.tag.accent{background:var(--accent-soft);color:#8A5A00}
.tag.good{background:var(--good-soft);color:var(--good)}
.tag.bad{background:var(--bad-soft);color:var(--bad)}
.tag.urgent{background:var(--bad);color:#fff}

.flash{padding:11px 14px;border-radius:9px;margin-bottom:16px;font-size:14px;font-weight:520}
.flash.err{background:var(--bad-soft);color:var(--bad);border:1px solid #F3C8C3}
.flash.ok{background:var(--good-soft);color:var(--good);border:1px solid #BFE3CE}

/* An opportunity in a list. The deadline is the loudest thing on the row. */
.opp{display:block;background:var(--card);border:1px solid var(--line);border-radius:var(--radius);
  padding:16px 18px;text-decoration:none;transition:border-color .12s ease}
.opp:hover{border-color:var(--ink)}
.opp .top{display:flex;justify-content:space-between;gap:12px;align-items:baseline;margin-bottom:6px}
.opp .title{font-weight:640;font-size:16px;letter-spacing:-.015em}
.opp .org{color:var(--muted);font-size:13px}
.opp .value{font-weight:680;font-variant-numeric:tabular-nums;white-space:nowrap}
.opp .meta{display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-top:10px;font-size:12.5px}
.opp.closed{opacity:.55}
.opp.locked{border-style:dashed;background:#F6F5F1}

.deadline{font-weight:620;font-size:12.5px}
.deadline.urgent{color:var(--bad)}
.deadline.closed{color:var(--muted)}

footer.site{border-top:1px solid var(--line);margin-top:56px;padding:28px 0 44px;
  color:var(--muted);font-size:13px}
section{padding:48px 0}
.hero{padding:72px 0 52px}
.hero h1{max-width:15ch}
.lede{font-size:clamp(16px,2vw,19px);color:var(--ink-soft);max-width:54ch}
.pricing-card{display:flex;flex-direction:column;gap:12px}
.pricing-card .rate{font-size:34px;font-weight:700;letter-spacing:-.03em;font-variant-numeric:tabular-nums}
.pricing-card.featured{border-color:var(--ink);box-shadow:0 0 0 2px var(--ink)}
.pricing-card ul{margin:0;padding-left:18px;color:var(--ink-soft);font-size:14px}
.pricing-card li{margin-bottom:5px}

@media (max-width:640px){
  header.site .bar{height:auto;padding:12px 0;flex-wrap:wrap}
  .hero{padding:44px 0 32px}
  section{padding:34px 0}
  table{font-size:13px}
  td,th{padding:8px 6px}
  .opp .top{flex-direction:column;gap:2px}
}
`;

export function layout({ title, user, body, flash }) {
  const nav = user
    ? html`
        <a href="/feed">Feed</a>
        <a href="/missed">Missed</a>
        <a href="/pipeline">Pipeline</a>
        <a href="/profile">Profile</a>
        ${user.role === 'admin' ? html`<a href="/admin">Admin</a>` : ''}
        <form method="post" action="/logout" style="margin:0">
          <button class="btn ghost sm" type="submit">Sign out</button>
        </form>`
    : html`
        <a href="/pricing">Pricing</a>
        <a href="/login">Sign in</a>
        <a class="btn accent sm" href="/signup">Find what you're missing</a>`;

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
<main class="wrap" style="padding-top:8px">
  ${flash ? html`<div class="flash ${flash.kind === 'error' ? 'err' : 'ok'}">${flash.message}</div>` : ''}
  ${body}
</main>
<footer class="site">
  <div class="wrap row between">
    <div>${BRAND.name} — ${BRAND.tagline}</div>
    <div class="row" style="gap:16px">
      <a href="/pricing">Pricing</a>
      <a href="/how-we-charge">How we charge</a>
      <a href="/signup">Sign up</a>
    </div>
  </div>
</footer>
</body>
</html>`;
}

export function statTile(label, value, foot, { alarm = false } = {}) {
  return html`<div class="stat ${alarm ? 'alarm' : ''}">
    <div class="label">${label}</div>
    <div class="value">${value}</div>
    ${foot ? html`<div class="foot">${foot}</div>` : ''}
  </div>`;
}

export const money = (cents) => formatCents(cents);
