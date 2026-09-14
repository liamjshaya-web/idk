/** Escape for interpolation into HTML text or a quoted attribute. */
export function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** Marks a string as already-safe HTML so `html` will not escape it again. */
export class Safe {
  constructor(value) { this.value = String(value); }
  toString() { return this.value; }
}
export const raw = (value) => new Safe(value);

/**
 * Tagged template that escapes every interpolation by default. Arrays are
 * joined, Safe values pass through, everything else is escaped. This is the
 * only way templates in this project produce HTML, so an un-escaped value has
 * to be opted into deliberately with raw().
 */
export function html(strings, ...values) {
  let out = strings[0];
  for (let i = 0; i < values.length; i++) {
    out += render(values[i]) + strings[i + 1];
  }
  return new Safe(out);
}

function render(value) {
  if (value instanceof Safe) return value.value;
  if (Array.isArray(value)) return value.map(render).join('');
  if (value === null || value === undefined || value === false) return '';
  return escapeHtml(value);
}
