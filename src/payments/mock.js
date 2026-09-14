import { shortId } from '../lib/ids.js';

/**
 * Test gateway. Approves everything except a card number ending 0002, so the
 * decline path can be exercised without a network or an account.
 */
export const mockGateway = {
  id: 'mock',
  label: 'Test checkout (no real money moves)',
  live: false,

  async charge({ amountCents, buyerEmail, cardNumber, description }) {
    const digits = String(cardNumber ?? '').replace(/\D/g, '');
    if (digits.length < 12) {
      return { ok: false, error: 'Enter a card number (any 16 digits work in test mode).' };
    }
    if (digits.endsWith('0002')) {
      return { ok: false, error: 'Card declined. Try a number not ending in 0002.' };
    }
    return {
      ok: true,
      reference: shortId('mockch', 12),
      amountCents,
      buyerEmail,
      description,
    };
  },

  async payout({ amountCents, destination }) {
    return { ok: true, reference: shortId('mockpo', 12), amountCents, destination };
  },
};
