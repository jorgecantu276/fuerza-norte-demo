import Stripe from 'stripe';

export const stripeIntegration = 'gym-membership-demo';

export function isStripeConfigured() {
  return /^(sk|rk)_test_/.test(process.env.STRIPE_SECRET_KEY ?? '')
    && /^whsec_.+/.test(process.env.STRIPE_WEBHOOK_SECRET ?? '');
}

export function getStripe() {
  const key = process.env.STRIPE_SECRET_KEY;
  return key && isStripeConfigured() ? new Stripe(key, { maxNetworkRetries: 2 }) : null;
}

export function stripeObjectId(value: string | { id: string } | null | undefined) {
  return typeof value === 'string' ? value : value?.id;
}

export function stripeMetadata(memberId: string, extra: Record<string, string> = {}) {
  return { integration: stripeIntegration, memberId, ...extra };
}
