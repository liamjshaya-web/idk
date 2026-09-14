/**
 * Collecting money.
 *
 * Two things get charged: subscriptions (monthly, to the member's card) and
 * member-paid success fees (one-off, when they tell us they collected
 * something). Poster-paid placement fees are invoiced, not card-charged, and
 * are out of scope here.
 *
 * The ledger records what is *owed* the moment a fee is assessed. This module
 * records what was actually *collected*. Those are different facts and the
 * difference is your receivables -- so they are kept as separate columns rather
 * than one hopeful number.
 */
import { shortId } from './lib/ids.js';

const API = 'https://api.stripe.com/v1';

function form(params, prefix = '') {
  const parts = [];
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null) continue;
    const name = prefix ? `${prefix}[${key}]` : key;
    if (typeof value === 'object') parts.push(form(value, name));
    else parts.push(`${encodeURIComponent(name)}=${encodeURIComponent(value)}`);
  }
  return parts.filter(Boolean).join('&');
}

/** Test gateway. Declines anything from an address containing "decline". */
export const mockGateway = {
  id: 'mock',
  label: 'Test payments (no real money moves)',
  live: false,
  async charge({ amountCents, description, customerEmail }) {
    if (String(customerEmail ?? '').includes('decline')) {
      return { ok: false, error: 'Card declined.' };
    }
    if (!Number.isInteger(amountCents) || amountCents <= 0) {
      return { ok: false, error: 'Nothing to charge.' };
    }
    return { ok: true, reference: shortId('mockch', 12), amountCents, description };
  },
};

export function createStripeGateway(secretKey) {
  return {
    id: 'stripe',
    label: 'Stripe',
    live: true,
    async charge({ amountCents, description, customerEmail, paymentMethodId, customerId }) {
      try {
        const response = await fetch(`${API}/payment_intents`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${secretKey}`,
            'Content-Type': 'application/x-www-form-urlencoded',
          },
          body: form({
            amount: amountCents,
            currency: 'usd',
            confirm: 'true',
            customer: customerId,
            payment_method: paymentMethodId,
            receipt_email: customerEmail,
            description,
            off_session: 'true',
            automatic_payment_methods: { enabled: 'true', allow_redirects: 'never' },
          }),
        });
        const intent = await response.json();
        if (!response.ok) return { ok: false, error: intent?.error?.message ?? `Stripe ${response.status}` };
        if (intent.status !== 'succeeded') return { ok: false, error: `Payment ${intent.status}.` };
        return { ok: true, reference: intent.id, amountCents, description };
      } catch (err) {
        return { ok: false, error: err.message };
      }
    },
  };
}

/** One switch decides whether real money moves. */
export function selectGateway(env = process.env) {
  const key = env.STRIPE_SECRET_KEY;
  return key && key.startsWith('sk_') ? createStripeGateway(key) : mockGateway;
}

export const gateway = selectGateway();
