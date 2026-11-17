import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import Stripe from 'stripe';

assert.ok(process.env.GYM_TEST_URL, 'Set GYM_TEST_URL to an isolated loopback demo with synthetic Stripe credentials. This script inserts fixtures.');
const base = new URL(process.env.GYM_TEST_URL);
assert.ok(['http:', 'https:'].includes(base.protocol) && ['localhost', '127.0.0.1', '[::1]'].includes(base.hostname)
  && !base.username && !base.password, 'GYM_TEST_URL must be a loopback HTTP(S) origin.');
const levels = (process.env.GYM_STRESS_LEVELS ?? '10,25,50').split(',').map(Number);
assert.ok(levels.length <= 8 && levels.every((level) => Number.isInteger(level) && level >= 1 && level <= 100),
  'GYM_STRESS_LEVELS must contain 1–8 comma-separated concurrency levels between 1 and 100.');

const secret = process.env.GYM_TEST_STRIPE_WEBHOOK_SECRET ?? 'whsec_local_integration_fixture';
const stripe = new Stripe('sk_test_local_integration_fixture');
const runId = randomUUID().slice(0, 8);
const started = performance.now();
const allMetrics = [];
let fixtureNumber = 0;

function demo(action, fields = {}) {
  return { name: action, path: '/api/demo', body: { action, ...fields }, status: 200 };
}

function stateRequest() {
  return { name: 'state', path: '/api/demo', status: 200 };
}

function webhook(type, object, valid = true) {
  const payload = JSON.stringify({ id: `evt_${randomUUID()}`, object: 'event', type, livemode: false, data: { object } });
  const signature = stripe.webhooks.generateTestHeaderString({ payload, secret: valid ? secret : 'whsec_rejected_stress_fixture' });
  return { name: valid ? type : 'rejected signature', path: '/api/stripe/webhook', payload, signature, status: valid ? 200 : 400 };
}

async function send(spec) {
  const headers = {};
  if (spec.body || spec.payload) headers['content-type'] = 'application/json';
  if (spec.signature) headers['stripe-signature'] = spec.signature;
  if (!spec.signature && process.env.GYM_TEST_ACCESS_TOKEN) {
    headers.authorization = `Basic ${Buffer.from(`demo:${process.env.GYM_TEST_ACCESS_TOKEN}`).toString('base64')}`;
  }
  const body = spec.payload ?? (spec.body ? JSON.stringify(spec.body) : undefined);
  const requestStarted = performance.now();
  try {
    const response = await fetch(new URL(spec.path, base), {
      method: body ? 'POST' : 'GET', headers, body, redirect: 'error', signal: AbortSignal.timeout(10_000),
    });
    const data = await response.json();
    return { ...spec, actual: response.status, ms: performance.now() - requestStarted, data };
  } catch (error) {
    return { ...spec, actual: 'network', ms: performance.now() - requestStarted, data: { error: error.message } };
  }
}

function summarize(label, metrics) {
  const times = metrics.map(({ ms }) => ms).sort((left, right) => left - right);
  const percentile = (fraction) => times[Math.ceil(times.length * fraction) - 1].toFixed(1);
  const counts = {};
  for (const { actual } of metrics) counts[actual] = (counts[actual] ?? 0) + 1;
  const unexpected = metrics.filter(({ status, actual }) => status !== actual);
  console.log(`${label}: ${metrics.length} requests | p50 ${percentile(0.5)} ms | p95 ${percentile(0.95)} ms | HTTP ${JSON.stringify(counts)} | unexpected ${unexpected.length}`);
  for (const { name, status, actual, data } of unexpected.slice(0, 6)) {
    console.error(`  ${name}: expected ${status}, received ${actual}${data.error ? ` (${data.error})` : ''}`);
  }
  assert.equal(unexpected.length, 0, `${label} had unexpected responses`);
}

async function stage(label, specs, concurrency) {
  const metrics = [];
  for (let offset = 0; offset < specs.length; offset += concurrency) {
    metrics.push(...await Promise.all(specs.slice(offset, offset + concurrency).map(send)));
  }
  allMetrics.push(...metrics);
  summarize(label, metrics);
  return metrics;
}

async function required(spec) {
  const result = await send(spec);
  assert.equal(result.actual, spec.status, `${spec.name}: ${result.data.error ?? 'unexpected status'}`);
  return result.data;
}

async function createMember() {
  const number = ++fixtureNumber;
  const email = `stress-${runId}-${number}@example.test`;
  const signup = await required(demo('signup', { name: `Socio de prueba ${number}`, email }));
  const member = signup.state.members.find((candidate) => candidate.email === email);
  assert.ok(member, 'fixture member persisted');
  await required(demo('approve', { memberId: member.id }));
  await required(demo('enroll', { memberId: member.id }));
  return member.id;
}

function invoice(memberId, amount, end) {
  return {
    id: `in_${randomUUID()}`,
    billing_reason: 'subscription_cycle',
    status: 'paid',
    currency: 'mxn',
    amount_paid: amount,
    parent: {
      type: 'subscription_details',
      subscription_details: { subscription: 'sub_fixture', metadata: { integration: 'gym-membership-demo', memberId } },
    },
    lines: {
      has_more: false,
      data: [{ parent: { type: 'subscription_item_details', subscription_item_details: { proration: false } }, period: { end } }],
    },
  };
}

const initial = await required(stateRequest());
assert.equal(initial.stripeEnabled, true, 'Start the isolated server with synthetic STRIPE_SECRET_KEY and STRIPE_WEBHOOK_SECRET.');
assert.equal(initial.deviceOnline, true, 'Start the stress test with the simulated door online.');

for (const level of levels) {
  const [renewingId, rejectedId, ...invoiceIds] = await Promise.all(Array.from({ length: 6 }, createMember));
  const baseline = await required(demo('pay', { memberId: renewingId, method: 'cash' }));
  const prior = baseline.state.members.find(({ id }) => id === renewingId).paidThrough;
  const amount = baseline.state.settings.price;
  const periodEnd = Math.ceil(Date.parse(baseline.state.now) / 1000) + 90 * 86_400;
  const recurring = invoiceIds.map((id, index) => ({
    id,
    newer: invoice(id, amount, periodEnd + index * 86_400),
    older: invoice(id, amount, periodEnd - 30 * 86_400 + index * 86_400),
  }));

  const oneTime = {
    mode: 'payment', payment_status: 'paid', currency: 'mxn', amount_total: amount,
    payment_intent: `pi_${randomUUID()}`,
    metadata: { integration: 'gym-membership-demo', memberId: renewingId, expectedPaidThrough: prior },
  };
  const paidEvents = [webhook('checkout.session.completed', oneTime), webhook('checkout.session.async_payment_succeeded', oneTime)];
  await stage(`${level} concurrent duplicate one-time renewals`, Array.from({ length: level }, (_, index) => paidEvents[index % 2]), level);

  const current = recurring.map(({ newer }) => webhook('invoice.paid', newer));
  await stage(`${level} concurrent invoice confirmations`, Array.from({ length: Math.max(level, current.length) }, (_, index) => current[index % current.length]), level);

  const stale = recurring.map(({ older }) => webhook('invoice.paid', older));
  const rejected = webhook('invoice.paid', invoice(rejectedId, amount, periodEnd), false);
  const mix = [
    ...stale,
    ...Array.from({ length: Math.max(2, level) }, (_, index) => [
      stateRequest(), demo('scan', { memberId: recurring[index % recurring.length].id }), rejected,
      stale[index % stale.length], demo('pass', { name: `Visita de prueba ${runId} ${level} ${index}`, method: 'terminal' }),
    ][index % 5]),
  ];
  const mixed = await stage(`${level} concurrent mixed requests`, mix, level);
  for (const result of mixed) {
    if (result.name === 'scan') assert.equal(result.data.result.allowed, true);
  }

  const final = await required(stateRequest());
  const paymentRows = (memberId) => final.payments.filter((payment) => payment.memberId === memberId && payment.method === 'stripe');
  const member = (id) => final.members.find((candidate) => candidate.id === id);
  assert.equal(paymentRows(renewingId).length, 1, 'duplicate checkout events must record a single renewal');
  assert.equal(paymentRows(renewingId)[0].applied, true);
  const extension = Date.parse(member(renewingId).paidThrough) - Date.parse(prior);
  assert.ok(extension >= 27 * 86_400_000 && extension <= 32 * 86_400_000,
    'the repeated payment must add only one monthly period, allowing for different month lengths and daylight saving');
  assert.equal(member(renewingId).accessUntil, member(renewingId).paidThrough);
  assert.equal(paymentRows(rejectedId).length, 0, 'signature rejection must leave membership and payments untouched');
  assert.equal(member(rejectedId).paidThrough, null);
  for (const { id, newer } of recurring) {
    const expected = new Date(newer.lines.data[0].period.end * 1000).toISOString();
    assert.equal(member(id).paidThrough, expected, 'stale invoice must not shorten paid-through date');
    assert.equal(member(id).accessUntil, expected, 'device must retain the latest authorization');
    assert.equal(paymentRows(id).length, 2, 'each distinct invoice must be logged once despite duplicates');
    assert.equal(paymentRows(id).filter(({ applied }) => applied).length, 1, 'only the newer invoice may alter access');
  }
  for (const result of mixed) {
    if (result.name === 'pass') assert.ok(final.passes.some((pass) => pass.name === result.body.name));
  }
  console.log(`  Verified 1 one-time renewal, ${recurring.length} latest invoice deadlines and ${stale.length} stale rows never applied.`);
}

summarize('Total', allMetrics);
console.log(`Finished in ${((performance.now() - started) / 1000).toFixed(2)} seconds. Fixture prefix: stress-${runId}.`);
