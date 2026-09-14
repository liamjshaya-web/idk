import { mockGateway } from './mock.js';
import { createStripeGateway } from './stripe.js';

/**
 * One switch decides whether real money moves. Everything upstream -- the
 * ledger, the split, the dashboards -- is identical either way, so the day you
 * add a Stripe key nothing else in the codebase has to change.
 */
export function selectGateway(env = process.env) {
  const key = env.STRIPE_SECRET_KEY;
  if (key && key.startsWith('sk_')) return createStripeGateway(key);
  return mockGateway;
}

export const gateway = selectGateway();
export { mockGateway, createStripeGateway };
