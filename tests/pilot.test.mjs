import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import Stripe from 'stripe';
import { fixtureOrigin, request, staffLogin } from './fixtures.mjs';

const base = fixtureOrigin();
const paths = {
  demo: '/api/demo',
  cash: '/api/staff/cash',
  renewals: '/api/staff/renewals',
  memberLink: '/api/member/link',
  member: '/api/member',
  issueCode: '/api/member/check-in',
  scanCode: '/api/staff/check-in',
  issues: '/api/staff/payment-issues',
  mercadoPago: '/api/mercadopago/checkout',
};

async function json(path, options = {}, status = 200) {
  const response = await request(base, path, options);
  const body = await response.json();
  assert.equal(response.status, status, JSON.stringify(body));
  return body;
}

test('renewal queue, cash shifts, entry history and payment exceptions', async () => {
  for (const path of [paths.cash, paths.renewals, paths.scanCode, paths.issues]) {
    await json(path, {}, 401);
  }
  const owner = await staffLogin(base);
  const staff = { cookie: owner.cookie };
  const post = (path, body) => json(path, { ...staff, body });
  const { state } = await post(paths.demo, { action: 'reset' });

  const overdue = state.members.find(({ status }) => status === 'expired');
  assert.ok(overdue);
  const worklist = await json(paths.renewals, staff);
  const renewal = worklist.items.find(({ id }) => id === overdue.id);
  assert.equal(renewal.status, 'overdue');
  assert.ok(renewal.days < 0);
  await json(paths.renewals, { ...staff, method: 'PATCH', body: { memberId: renewal.id, phone: '+52 868 123 4567' } });
  const updated = (await json(paths.renewals, staff)).items.find(({ id }) => id === renewal.id);
  assert.equal(updated.phone, '+528681234567');

  const shifts = await Promise.all([1, 2].map(() => request(base, paths.cash, {
    ...staff, body: { action: 'open', openingAmount: 10_000 },
  })));
  assert.deepEqual(shifts.map(({ status }) => status).sort(), [200, 409]);
  const { open } = await json(paths.cash, staff);
  assert.equal(open.expectedAmount, 10_000);
  await post(paths.demo, { action: 'pay', memberId: overdue.id, method: 'cash' });
  await post(paths.demo, { action: 'pass', name: 'Visita de caja', method: 'transfer' });
  const status = (await json(paths.cash, staff)).open;
  assert.equal(status.expectedAmount, 55_000);
  assert.equal(status.totals.cash, 45_000);
  assert.equal(status.totals.transfer, 12_000);
  const closing = await post(paths.cash, { action: 'close', shiftId: open.id, countedAmount: 54_500 });
  assert.equal(closing.open, null);
  const closed = closing.history.find(({ id }) => id === open.id);
  assert.equal(closed.difference, -500);
  assert.equal(closed.expectedAmount, 55_000);
  await post(paths.demo, { action: 'pass', name: 'Visita después del corte', method: 'cash' });
  assert.equal((await json(paths.cash, staff)).history.find(({ id }) => id === open.id).totals.cash, 45_000);

  // A member link grants access to just that member's check-in code.
  const active = state.members.find(({ status }) => status === 'active');
  assert.ok(active);
  const { url } = await post(paths.memberLink, { memberId: active.id });
  const token = new URL(url, base).searchParams.get('acceso');
  const memberResponse = await request(base, paths.member, { body: { action: 'exchange', token } });
  assert.equal(memberResponse.status, 200);
  const memberCookie = memberResponse.headers.get('set-cookie').split(';')[0];
  await json(paths.issueCode, { cookie: memberCookie, body: { memberId: overdue.id, memberPortal: true } }, 403);
  const live = await json(paths.issueCode, { cookie: memberCookie, body: { memberId: active.id, memberPortal: true } });
  const lifetime = Date.parse(live.expiresAt) - Date.now();
  assert.ok(lifetime > 85_000 && lifetime < 95_000, 'short-lived code expires after about 90 seconds');
  const attempts = await Promise.all([1, 2].map(() => post(paths.scanCode, { code: live.code })));
  assert.equal(attempts.filter(({ allowed }) => allowed).length, 1);
  assert.equal(attempts.find(({ allowed }) => !allowed).memberId, undefined, 'a used QR does not disclose a member id');
  const checkIns = (await json(paths.scanCode, staff)).items;
  assert.equal(checkIns.length, 1);
  assert.equal(checkIns[0].memberName, active.name);
  assert.equal(checkIns[0].memberId, active.id);
  assert.equal(checkIns[0].method, 'qr');

  assert.equal((await post(paths.demo, { action: 'scan', memberId: active.id })).result.allowed, true);
  const afterFingerprint = (await json(paths.scanCode, staff)).items;
  assert.equal(afterFingerprint.length, 2);
  assert.equal(afterFingerprint.find(({ method }) => method === 'fingerprint')?.memberId, active.id);

  for (let scan = 0; scan < 14; scan += 1) {
    assert.equal((await post(paths.demo, { action: 'scan', memberId: active.id })).result.allowed, true);
  }
  const latestCheckIns = (await json(paths.scanCode, staff)).items;
  assert.equal(latestCheckIns.length, 15);
  assert.ok(latestCheckIns.every(({ method }) => method === 'fingerprint'));
  assert.deepEqual((await json(`${paths.scanCode}?method=qr`, staff)).items, checkIns);
  await json(`${paths.scanCode}?method=invalid`, staff, 400);

  const notEnrolled = state.members.find((member) => member.status === 'approved' && !member.enrolled);
  await json(paths.issueCode, { ...staff, body: { memberId: notEnrolled.id } }, 409);
  const beforeExpiration = await post(paths.issueCode, { memberId: active.id });
  await post(paths.demo, { action: 'advance', days: 90 });
  const deniedQr = await post(paths.scanCode, { code: beforeExpiration.code });
  assert.equal(deniedQr.allowed, false);
  assert.equal(deniedQr.reason, 'membership_expired');
  assert.equal(deniedQr.memberId, active.id);
  assert.equal(deniedQr.memberName, active.name);
  assert.equal((await post(paths.demo, { action: 'scan', memberId: active.id })).result.allowed, false);
  assert.deepEqual((await json(paths.scanCode, staff)).items, latestCheckIns);
  await json(paths.issueCode, { ...staff, body: { memberId: active.id } }, 409);

  // Model a renewal whose response body was lost after the server recorded the payment.
  await post(paths.demo, { action: 'settings', billing: 'rolling' });
  await post(paths.cash, { action: 'open', openingAmount: 10_000 });
  const renewalPayment = { memberId: active.id, method: 'cash', operationId: randomUUID() };
  await json(paths.renewals, { body: renewalPayment }, 401);
  const lostReceipt = await request(base, paths.renewals, { ...staff, body: renewalPayment });
  assert.equal(lostReceipt.status, 200);
  await lostReceipt.body.cancel();

  const afterRenewal = await json(paths.demo, staff);
  const renewed = afterRenewal.members.find(({ id }) => id === active.id);
  assert.equal(renewed.status, 'active');
  const renewalDays = (Date.parse(renewed.paidThrough) - Date.parse(afterRenewal.now)) / 86_400_000;
  assert.ok(renewalDays > 27 && renewalDays < 32, 'one rolling month was added');

  const retries = await Promise.all(Array.from({ length: 5 }, () => post(paths.renewals, renewalPayment)));
  const { paymentId } = retries[0];
  assert.ok(paymentId);
  for (const retry of retries) {
    assert.equal(retry.paymentId, paymentId);
    assert.equal(retry.replayed, true);
  }
  await json(paths.renewals, { ...staff, body: { ...renewalPayment, method: 'transfer' } }, 409);

  const afterRetries = await json(paths.demo, staff);
  assert.equal(afterRetries.members.find(({ id }) => id === active.id).paidThrough, renewed.paidThrough);
  const existingPayments = new Set(state.payments.map(({ id }) => id));
  const newPayments = afterRetries.payments.filter((payment) => payment.memberId === active.id && !existingPayments.has(payment.id));
  assert.deepEqual(newPayments.map(({ id, amount, method }) => ({ id, amount, method })), [
    { id: paymentId, amount: state.settings.price, method: 'cash' },
  ]);
  assert.ok(!(await json(paths.renewals, staff)).items.some(({ id }) => id === active.id));
  const renewalShift = (await json(paths.cash, staff)).open;
  assert.equal(renewalShift.totals.cash, state.settings.price);
  assert.equal(renewalShift.expectedAmount, 10_000 + state.settings.price);
  assert.equal(renewalShift.totals.transfer, 0);
  assert.equal((await post(paths.demo, { action: 'scan', memberId: active.id })).result.allowed, true);
  const renewedQr = await post(paths.issueCode, { memberId: active.id });
  assert.equal((await post(paths.scanCode, { code: renewedQr.code })).allowed, true);

  // Stripe is exercised with a signed synthetic event. Nothing is sent upstream.
  const stripe = new Stripe('sk_test_local_integration_fixture');
  const secret = process.env.GYM_TEST_STRIPE_WEBHOOK_SECRET ?? 'whsec_local_integration_fixture';
  const metadata = { integration: 'gym-membership-demo', memberId: active.id };
  const event = {
    id: 'evt_' + randomUUID(),
    type: 'invoice.payment_failed',
    livemode: false,
    data: { object: {
      id: 'in_' + randomUUID(),
      amount_due: 45_000,
      currency: 'mxn',
      billing_reason: 'subscription_cycle',
      parent: { type: 'subscription_details', subscription_details: { subscription: 'sub_fixture', metadata } },
    } },
  };
  const send = (payload) => {
    const body = JSON.stringify(payload);
    return fetch(new URL('/api/stripe/webhook', base), {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'stripe-signature': stripe.webhooks.generateTestHeaderString({ payload: body, secret }) },
      body,
    });
  };
  assert.equal((await send(event)).status, 200);
  assert.equal((await send(event)).status, 200);
  for (const [type, data] of [
    ['charge.refunded', { amount_refunded: 10_000, metadata }],
    ['charge.dispute.created', { amount: 20_000, charge: { metadata } }],
  ]) {
    const issueEvent = { ...event, id: randomUUID(), type, data: { object: { id: randomUUID(), currency: 'mxn', ...data } } };
    assert.equal((await send(issueEvent)).status, 200);
  }
  const reported = (await json(paths.issues, staff)).items;
  assert.deepEqual(reported.map(({ kind }) => kind).sort(), ['dispute', 'failed', 'refund']);
  const failed = (await json(paths.issues, staff)).items.filter(({ kind, memberName }) => kind === 'failed' && memberName === active.name);
  assert.equal(failed.length, 1);
  await json(paths.issues, { ...staff, method: 'PATCH', body: { id: failed[0].id, resolved: true } });
  assert.ok((await json(paths.issues, staff)).items.find(({ id }) => id === failed[0].id).resolved);

  assert.deepEqual(await json(paths.mercadoPago), { enabled: false }, 'isolated fixtures do not use Mercado Pago credentials');
  await post(paths.demo, { action: 'reset' });
});
