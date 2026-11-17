import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import Stripe from 'stripe';

import { fixtureOrigin, staffLogin } from './fixtures.mjs';

const base = fixtureOrigin();
let cookie;
const endpoint = new URL('/api/demo', base);
const webhook = new URL('/api/stripe/webhook', base);
const webhookSecret = process.env.GYM_TEST_STRIPE_WEBHOOK_SECRET ?? 'whsec_local_integration_fixture';
const stripe = new Stripe('sk_test_local_integration_fixture');

async function action(action, fields) {
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie },
    body: JSON.stringify({ action, ...fields }),
  });
  const data = await response.json();
  assert.ok(response.ok, JSON.stringify(data));
  return data.state;
}

async function readState() {
  const response = await fetch(endpoint, { cache: 'no-store', headers: { cookie } });
  assert.ok(response.ok);
  return response.json();
}

function event(type, object) {
  return { id: `evt_${randomUUID()}`, object: 'event', type, livemode: false, data: { object } };
}

function sendEvent(event, secret = webhookSecret) {
  const payload = JSON.stringify(event);
  return fetch(webhook, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'stripe-signature': stripe.webhooks.generateTestHeaderString({ payload, secret }),
    },
    body: payload,
  });
}

test('Stripe Sandbox reconciles signed MXN payments exactly once', async () => {
  ({ cookie } = await staffLogin(base));
  const email = `stripe-fixture-${randomUUID()}@example.test`;
  const signup = await action('signup', { name: 'Socio de prueba Stripe', email });
  const memberId = signup.members.find((member) => member.email === email).id;
  await action('approve', { memberId });
  const state = await action('enroll', { memberId });
  assert.equal(state.stripeEnabled, true, 'start the test app with STRIPE_SECRET_KEY and STRIPE_WEBHOOK_SECRET fixture values');

  const metadata = { integration: 'gym-membership-demo', memberId, expectedPaidThrough: '' };
  const fixture = {
    mode: 'payment',
    payment_status: 'paid',
    currency: 'mxn',
    metadata,
    payment_intent: `pi_${randomUUID()}`,
    amount_total: state.settings.price,
  };

  const completed = event('checkout.session.completed', fixture);
  assert.equal((await sendEvent(completed, 'whsec_wrong_fixture')).status, 400);
  assert.equal((await sendEvent({ ...completed, livemode: true })).status, 400);
  const unpaid = event('checkout.session.completed', { ...fixture, payment_status: 'unpaid' });
  assert.equal((await sendEvent(unpaid)).status, 200);
  assert.equal((await readState()).payments.filter((payment) => payment.memberId === memberId).length, 0);
  assert.equal((await sendEvent(completed)).status, 200);
  assert.equal((await sendEvent(event('checkout.session.async_payment_succeeded', fixture))).status, 200);

  const paidState = await readState();
  assert.equal(paidState.members.find((member) => member.id === memberId).status, 'active');
  assert.equal(paidState.payments.filter((payment) => payment.memberId === memberId).length, 1);

  const end = Math.ceil(Date.parse(state.now) / 1000) + 60 * 86_400;
  const invoice = event('invoice.paid', {
    id: `in_${randomUUID()}`,
    status: 'paid',
    currency: 'mxn',
    billing_reason: 'subscription_cycle',
    amount_paid: state.settings.price,
    parent: { type: 'subscription_details', subscription_details: { subscription: 'sub_fixture', metadata } },
    lines: {
      has_more: false,
      data: [{ parent: { type: 'subscription_item_details', subscription_item_details: { proration: false } }, period: { end } }],
    },
  });

  assert.equal((await sendEvent(invoice)).status, 200);
  assert.equal((await sendEvent(invoice)).status, 200);
  const renewedState = await readState();
  assert.equal(renewedState.members.find((member) => member.id === memberId).paidThrough, new Date(end * 1000).toISOString());
  assert.equal(renewedState.payments.filter((payment) => payment.memberId === memberId).length, 2);
});
