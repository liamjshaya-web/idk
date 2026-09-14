/**
 * Stripe adapter, written against the REST API directly so the project keeps
 * zero dependencies. Set STRIPE_SECRET_KEY to switch the platform onto it.
 *
 * This uses Stripe Connect with `application_fee_amount`: the buyer's money
 * lands in the creator's connected account and Stripe routes the platform fee
 * to you automatically. Crucially, the fee we send is the one computed by
 * src/money.js, so the ledger and Stripe always agree on the split.
 *
 * Before going live you still need to: create a Stripe platform account, turn
 * on Connect, run creators through Express onboarding to collect their payout
 * details, and store the resulting `acct_...` id in users.payout_handle.
 */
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

async function stripeRequest(path, body, secretKey) {
  const response = await fetch(`${API}${path}`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${secretKey}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: form(body),
  });
  const json = await response.json();
  if (!response.ok) {
    throw new Error(json?.error?.message ?? `Stripe returned ${response.status}`);
  }
  return json;
}

export function createStripeGateway(secretKey) {
  return {
    id: 'stripe',
    label: 'Stripe',
    live: true,

    /**
     * @param {object} opts
     * @param {number} opts.amountCents          what the buyer pays
     * @param {number} opts.applicationFeeCents  the platform's cut, from splitSale()
     * @param {string} opts.connectedAccountId   the creator's acct_... id
     */
    async charge({ amountCents, applicationFeeCents, connectedAccountId, buyerEmail, description, paymentMethodId }) {
      if (!connectedAccountId) {
        return { ok: false, error: 'This creator has not finished payout setup yet.' };
      }
      try {
        const intent = await stripeRequest('/payment_intents', {
          amount: amountCents,
          currency: 'usd',
          confirm: 'true',
          payment_method: paymentMethodId,
          receipt_email: buyerEmail,
          description,
          application_fee_amount: applicationFeeCents,
          transfer_data: { destination: connectedAccountId },
          automatic_payment_methods: { enabled: 'true', allow_redirects: 'never' },
        }, secretKey);

        if (intent.status !== 'succeeded') {
          return { ok: false, error: `Payment ${intent.status}.` };
        }
        return { ok: true, reference: intent.id, amountCents, buyerEmail, description };
      } catch (err) {
        return { ok: false, error: err.message };
      }
    },

    async payout({ amountCents, destination }) {
      // With Connect + application fees, creator funds already sit in their own
      // Stripe account and Stripe pays them out on its own schedule. This path
      // exists for platforms that hold funds and push payouts themselves.
      try {
        const transfer = await stripeRequest('/transfers', {
          amount: amountCents,
          currency: 'usd',
          destination,
        }, secretKey);
        return { ok: true, reference: transfer.id, amountCents, destination };
      } catch (err) {
        return { ok: false, error: err.message };
      }
    },
  };
}
