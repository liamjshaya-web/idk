import { html } from '../lib/html.js';
import { money } from './layout.js';
import { CATEGORIES, timeUntil, formatCompact, visibleAt } from '../money.js';

/** One row in a feed. The deadline is the loudest element by design. */
export function opportunityRow(opportunity, { locked = false, planId = 'free' } = {}) {
  const category = CATEGORIES[opportunity.category];
  const clock = timeUntil(opportunity.deadline_at);

  if (locked) {
    return html`
    <div class="opp locked">
      <div class="top">
        <div>
          <div class="title muted">${category.label} · ${formatCompact(opportunity.value_cents)}</div>
          <div class="org">Hidden until your plan unlocks it</div>
        </div>
        <a class="btn accent sm" href="/pricing">Unlock</a>
      </div>
      <div class="meta">
        <span class="deadline ${clock.urgent ? 'urgent' : ''}">${clock.text}</span>
        <span class="muted">· visible to you ${visibleAt(opportunity.posted_at, planId).toISOString().slice(0, 16).replace('T', ' ')}</span>
      </div>
    </div>`;
  }

  return html`
  <a class="opp ${clock.closed ? 'closed' : ''}" href="/o/${opportunity.id}">
    <div class="top">
      <div>
        <div class="title">${opportunity.title}</div>
        <div class="org">${opportunity.org}</div>
      </div>
      <div class="value">${opportunity.value_cents ? money(opportunity.value_cents) : '—'}</div>
    </div>
    <div class="meta">
      <span class="tag">${category.label}</span>
      <span class="deadline ${clock.urgent ? 'urgent' : ''} ${clock.closed ? 'closed' : ''}">${clock.text}</span>
      ${opportunity.remote ? html`<span class="tag">Remote</span>`
        : opportunity.location ? html`<span class="muted">${opportunity.location}</span>` : ''}
      ${opportunity.pipeline_status
        ? html`<span class="tag ${opportunity.pipeline_status === 'won' ? 'good' : ''}">${opportunity.pipeline_status}</span>`
        : ''}
      ${opportunity.reasons ? html`<span class="muted">· ${opportunity.reasons}</span>` : ''}
    </div>
  </a>`;
}

export function opportunityDetail({ opportunity, tags, pipeline, feePreview }) {
  const category = CATEGORIES[opportunity.category];
  const clock = timeUntil(opportunity.deadline_at);

  return html`
  <section class="narrow" style="margin:0 auto;padding-top:28px">
    <a class="small muted" href="/feed">← feed</a>
    <div class="row" style="gap:8px;margin:14px 0 8px">
      <span class="tag accent">${category.label}</span>
      <span class="deadline ${clock.urgent ? 'urgent' : ''} ${clock.closed ? 'closed' : ''}">${clock.text}</span>
    </div>
    <h1 style="margin-bottom:4px">${opportunity.title}</h1>
    <p class="muted" style="margin-bottom:18px">${opportunity.org}</p>

    <div class="card">
      <div class="row between">
        <div>
          <div class="muted small">${category.valueLabel}</div>
          <div style="font-size:28px;font-weight:700" class="num">
            ${opportunity.value_cents ? money(opportunity.value_cents) : 'Not stated'}
          </div>
        </div>
        ${opportunity.url ? html`
          <a class="btn accent" href="${opportunity.url}" target="_blank" rel="noopener noreferrer">
            Apply at source
          </a>` : ''}
      </div>
      ${opportunity.summary ? html`<p style="margin:14px 0 0">${opportunity.summary}</p>` : ''}
    </div>

    ${opportunity.detail ? html`
      <div style="white-space:pre-wrap;margin:22px 0">${opportunity.detail}</div>` : ''}

    ${tags.length ? html`
      <div class="row" style="gap:6px;margin:18px 0">
        ${tags.map((t) => html`<span class="tag">${t}</span>`)}
      </div>` : ''}

    <div class="card" style="margin-top:22px">
      <h3>Track this</h3>
      <p class="muted small">
        Tell us what happens. We only ever charge when you actually collect something.
      </p>
      <form method="post" action="/o/${opportunity.id}/track" class="row" style="margin-top:12px">
        <select name="status" style="max-width:150px">
          ${['saved', 'applied', 'won', 'lost'].map((s) => html`
            <option value="${s}" ${pipeline?.status === s ? 'selected' : ''}>${s}</option>`)}
        </select>
        <input name="realized" inputmode="decimal" style="max-width:170px"
               placeholder="Amount received"
               value="${pipeline?.realized_cents ? (pipeline.realized_cents / 100).toFixed(2) : ''}">
        <button class="btn ghost" type="submit">Save</button>
      </form>
      <div class="hint">${feePreview}</div>
    </div>
  </section>`;
}
