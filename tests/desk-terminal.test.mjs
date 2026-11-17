import assert from 'node:assert/strict';
import { createHmac, randomUUID } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import test from 'node:test';
import { fixtureOrigin, request, staffLogin } from './fixtures.mjs';

const base = fixtureOrigin();
const paths = {
  branches: '/api/staff/branches',
  accounts: '/api/staff/accounts',
  cash: '/api/staff/cash',
  demo: '/api/demo',
  clip: '/api/clip/terminal',
  point: '/api/point/terminal',
  pending: '/api/staff/terminal-pending',
};
const approvalFile = process.env.GYM_TEST_DESK_APPROVAL_FILE;
const pointSecret = 'desk-terminal-point-fixture-secret';

async function json(path, options = {}, status = 200) {
  const response = await request(base, path, options);
  const body = await response.json();
  assert.equal(response.status, status, path + ' ' + JSON.stringify(body));
  return body;
}

function pointWebhook(id) {
  const orderId = 'ORD' + id.replaceAll('-', '').toUpperCase();
  const ts = Math.floor(Date.now() / 1000);
  const requestId = randomUUID();
  const signature = createHmac('sha256', pointSecret)
    .update(`id:${orderId};request-id:${requestId};ts:${ts};`).digest('hex');
  return {
    path: '/api/point/webhook?type=order&data.id=' + orderId,
    options: {
      body: { type: 'order', action: 'order.processed', data: { id: orderId } },
      headers: { 'x-request-id': requestId, 'x-signature': `ts=${ts},v1=${signature}` },
    },
  };
}

function clipWebhook(id) {
  const key = createHmac('sha256', 'desk-terminal-clip-fixture-secret-long')
    .update('clip-pinpad:' + id).digest('hex');
  return {
    path: '/api/clip/webhook?attempt=' + id,
    key,
    options: {
      body: { id: 'pinpad-' + id, origin: 'pinpad-payments-api', event_type: 'PINPAD_INTENT_STATUS_CHANGED' },
    },
  };
}

test('branch-scoped terminal checkout excludes duplicate charges and records confirmed card money at cut', async (t) => {
  assert.ok(approvalFile, 'Use a disposable local app with the desk terminal provider fixture.');
  const previous = readFileSync(approvalFile, 'utf8');
  t.after(() => writeFileSync(approvalFile, previous));
  writeFileSync(approvalFile, 'waiting');

  const { cookie } = await staffLogin(base);
  const admin = { cookie, headers: { origin: base } };
  const { branches: [main] } = await json(paths.branches, admin);
  const marker = randomUUID();
  const { branch } = await json(paths.branches, { ...admin, body: { name: 'Prueba de terminal ' + marker } }, 201);
  const credentials = { email: marker + '@example.test', password: randomUUID() };
  await json(paths.accounts, {
    ...admin, body: { ...credentials, name: 'Recepción de prueba', role: 'staff', branchId: branch.id },
  }, 201);
  const other = await staffLogin(base, credentials);
  const wrongBranch = { cookie: other.cookie, headers: { origin: base, 'x-gym-branch': main.id } };
  const { settings } = await json(paths.demo, admin);
  await json(paths.cash, { ...admin, body: { action: 'open', openingAmount: 2000 } });

  async function addMember() {
    const email = randomUUID() + '@example.test';
    const { result: { memberId } } = await json(paths.demo, { ...admin, body: { action: 'signup', name: 'Socio de prueba', email } });
    for (const action of ['approve', 'enroll']) {
      await json(paths.demo, { ...admin, body: { action, memberId } });
    }
    return memberId;
  }

  async function assertAccess(memberId, allowed) {
    const { result } = await json(paths.demo, { ...admin, body: { action: 'scan', memberId } });
    assert.equal(result.allowed, allowed);
  }

  const memberId = await addMember();
  await json(paths.pending, {}, 401);
  await json(paths.pending, wrongBranch, 403);
  for (const provider of ['point', 'clip']) {
    await json(paths[provider], { body: { memberId } }, 401);
    await json(paths[provider], { ...wrongBranch, body: { memberId } }, 403);
  }

  const start = (provider, id) => request(base, paths[provider], { ...admin, body: { memberId: id } });
  const providers = ['clip', 'point'];
  const attempts = await Promise.all(providers.map((provider) => start(provider, memberId)));
  const winnerIndex = attempts.findIndex((response) => response.ok);
  const winner = providers[winnerIndex];
  const loser = providers[1 - winnerIndex];
  const receipts = await Promise.all(attempts.map((response) => response.json()));
  assert.ok(winner, JSON.stringify(receipts));
  assert.equal(attempts[1 - winnerIndex].status, 409, JSON.stringify(receipts));
  const attempt = receipts[winnerIndex];
  assert.ok(attempt.id);
  assert.equal(attempt.status, 'pending');
  assert.equal(attempt.amount, settings.price);
  assert.equal((await json(paths[winner] + '?memberId=' + memberId, admin)).attempt.id, attempt.id);
  const retry = await start(winner, memberId);
  assert.equal(retry.ok, true);
  assert.equal((await retry.json()).id, attempt.id);
  await json(paths.demo, { ...admin, body: { action: 'pay', memberId, method: 'cash' } }, 409);
  await assertAccess(memberId, false);
  assert.equal((await json(paths.cash, admin)).open.totals.terminal, 0);

  // The other provider can take a separate member while a first member awaits terminal approval.
  const secondMember = await addMember();
  const terminalBusy = await start(winner, secondMember);
  assert.equal(terminalBusy.status, 409);
  const secondResponse = await start(loser, secondMember);
  const second = await secondResponse.json();
  assert.equal(secondResponse.ok, true, JSON.stringify(second));
  assert.ok(second.id);
  assert.equal(second.status, 'pending');
  assert.equal(second.amount, settings.price);
  await assertAccess(secondMember, false);

  const pending = await request(base, paths.pending, admin);
  assert.equal(pending.status, 200);
  assert.equal(pending.headers.get('cache-control'), 'no-store');
  const { items } = await pending.json();
  assert.deepEqual(items.map(({ createdAt, ...item }) => {
    assert.ok(Number.isFinite(Date.parse(createdAt)));
    return item;
  }), [
    { id: attempt.id, memberId, memberName: 'Socio de prueba', provider: winner, amount: settings.price, status: 'pending' },
    { id: second.id, memberId: secondMember, memberName: 'Socio de prueba', provider: loser, amount: settings.price, status: 'pending' },
  ]);
  assert.deepEqual(await json(paths.pending, { cookie: other.cookie }), { items: [] });
  assert.deepEqual(await json(paths.pending, { ...admin, headers: { 'x-gym-branch': branch.id } }), { items: [] });

  const pointId = winner === 'point' ? attempt.id : second.id;
  const point = pointWebhook(pointId);
  const clip = clipWebhook(winner === 'clip' ? attempt.id : second.id);
  await json(point.path, { body: point.options.body }, 401);
  await json(clip.path, clip.options, 401);

  writeFileSync(approvalFile, 'all');
  await Promise.all([
    ...Array.from({ length: 10 }, () => json(point.path, point.options)),
    ...Array.from({ length: 10 }, () => json(clip.path + '&key=' + clip.key, clip.options)),
    ...Array.from({ length: 10 }, () => json(paths[winner], { ...admin, body: { memberId, id: attempt.id } })),
    ...Array.from({ length: 10 }, () => json(paths[loser], { ...admin, body: { memberId: secondMember, id: second.id } })),
  ]);
  for (const [provider, member] of [[winner, memberId], [loser, secondMember]]) {
    const { attempt: charge } = await json(paths[provider] + '?memberId=' + member, admin);
    assert.equal(charge.status, 'paid');
  }
  await assertAccess(memberId, true);
  await assertAccess(secondMember, true);
  assert.deepEqual(await json(paths.pending, admin), { items: [] });

  const { payments } = await json(paths.demo, admin);
  const confirmed = payments.filter((payment) => [memberId, secondMember].includes(payment.memberId));
  assert.deepEqual(confirmed.map(({ method }) => method).sort(), ['clip', 'mercadopago_point']);
  assert.ok(confirmed.every(({ amount, applied }) => amount === settings.price && applied === true));
  const { open } = await json(paths.cash, admin);
  assert.deepEqual(open.totals, { cash: 0, transfer: 0, terminal: settings.price * 2, online: 0 });
  const closed = await json(paths.cash, { ...admin, body: { action: 'close', shiftId: open.id, countedAmount: 2000 } });
  assert.deepEqual(closed.history.find(({ id }) => id === open.id).totals, open.totals);
});
