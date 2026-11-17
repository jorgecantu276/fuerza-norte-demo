import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { fixtureOrigin, request, staffLogin } from './fixtures.mjs';

const base = fixtureOrigin();

async function json(path, options = {}, status = 200) {
  const response = await request(base, path, options);
  const payload = await response.json();
  assert.equal(response.status, status, `${path} ${JSON.stringify(payload)}`);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  return payload;
}

test('native member sessions scope classes, QR and payment history and revoke account access', async () => {
  const owner = await staffLogin(base);
  const staff = { cookie: owner.cookie, headers: { origin: base } };
  const demo = (action, fields = {}) => json('/api/demo', { ...staff, body: { action, ...fields } });
  const { state } = await demo('reset');
  const active = state.members.find(({ status }) => status === 'active');
  const expired = state.members.find(({ status }) => status === 'expired');
  assert.ok(active && expired);

  for (const path of ['/api/mobile/me', '/api/mobile/session', '/api/mobile/classes']) {
    await json(path, {}, 401);
    await json(path, staff, 401);
  }
  await json('/api/mobile/check-in', { body: {} }, 401);
  await json('/api/mobile/session', { body: { inviteToken: 'invalid' } }, 400);
  await json('/api/mobile/session', { body: { inviteToken: 'x'.repeat(43) } }, 401);

  async function invite(memberId) {
    const { url } = await json('/api/member/link', { ...staff, body: { memberId } });
    return new URL(url, base).searchParams.get('acceso');
  }
  async function session(memberId) {
    const inviteToken = await invite(memberId);
    const credentials = await json('/api/mobile/session', { body: { inviteToken } }, 201);
    return { headers: { authorization: `Bearer ${credentials.token}` } };
  }

  const inviteToken = await invite(active.id);
  const exchange = await Promise.all([1, 2].map(() => request(base, '/api/mobile/session', { body: { inviteToken } })));
  assert.deepEqual(exchange.map(({ status }) => status).sort(), [201, 409]);
  const accepted = exchange.find(({ status }) => status === 201);
  const credentials = await accepted.json();
  assert.match(credentials.token, /^[A-Za-z0-9_-]{43}$/);
  assert.ok(Date.parse(credentials.expiresAt) > Date.now() + 29 * 86_400_000);
  const member = { headers: { authorization: `Bearer ${credentials.token}` } };
  await json('/api/mobile/session', { headers: { origin: 'https://foreign.example' }, body: { inviteToken } }, 403);

  const initial = await json('/api/mobile/me', member);
  assert.equal(initial.member.id, active.id);
  assert.equal(initial.branch.id, 'matamoros-centro');
  assert.equal(initial.member.status, 'active');
  assert.ok(initial.payments.length > 0);
  const ownPaymentIds = state.payments.filter(({ memberId }) => memberId === active.id).map(({ id }) => id).sort();
  assert.deepEqual(initial.payments.map(({ id }) => id).sort(), ownPaymentIds);
  assert.ok(initial.payments.every(({ amount, createdAt }) => amount > 0 && Number.isFinite(Date.parse(createdAt))));
  assert.deepEqual(Object.keys(initial.providers).sort(), ['mercadopago', 'spei', 'stripe']);
  assert.equal(initial.accountDeletionRequested, false);

  const { result: { memberId: secondId } } = await demo('signup', { name: 'Socio móvil dos', email: `${randomUUID()}@example.test` });
  for (const action of ['approve', 'enroll', 'pay']) await demo(action, { memberId: secondId, method: 'cash' });
  const second = await session(secondId);
  const tomorrow = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Matamoros', dateStyle: 'short' })
    .format(new Date(Date.parse(initial.now) + 86_400_000));
  const { id: classId } = await json('/api/staff/classes', {
    ...staff, body: { action: 'schedule', name: 'Clase móvil', startsAt: `${tomorrow}T12:00`, capacity: 1 },
  }, 201);
  const { branch } = await json('/api/staff/branches', { ...staff, body: { name: `Móvil ${randomUUID().slice(0, 8)}` } }, 201);
  const { id: otherClassId } = await json('/api/staff/classes', {
    cookie: owner.cookie, headers: { origin: base, 'x-gym-branch': branch.id },
    body: { action: 'schedule', name: 'Clase de otra sucursal', startsAt: `${tomorrow}T12:00`, capacity: 1 },
  }, 201);
  const scoped = { headers: { ...member.headers, 'x-gym-branch': branch.id } };
  assert.equal((await json(`/api/mobile/me?memberId=${secondId}`, scoped)).member.id, active.id);
  const classes = await json(`/api/mobile/classes?memberId=${secondId}`, scoped);
  assert.ok(classes.classes.some(({ id }) => id === classId));
  assert.ok(classes.classes.every(({ id }) => id !== otherClassId));
  await json('/api/mobile/classes', { ...member, body: { action: 'book', classId: otherClassId } }, 404);
  await json('/api/mobile/classes', { ...member, body: { action: 'book', classId, memberId: secondId } });
  assert.equal((await json('/api/mobile/classes', member)).classes.find(({ id }) => id === classId).booking, 'reserved');
  assert.equal((await json('/api/mobile/classes', second)).classes.find(({ id }) => id === classId).booking, null);
  await json('/api/mobile/classes', { ...second, body: { action: 'book', classId } });
  assert.equal((await json('/api/mobile/classes', second)).classes.find(({ id }) => id === classId).booking, 'waitlisted');
  await json('/api/mobile/classes', { ...member, body: { action: 'cancel', classId } });
  assert.equal((await json('/api/mobile/classes', second)).classes.find(({ id }) => id === classId).booking, 'reserved');

  const expiredSession = await session(expired.id);
  await json('/api/mobile/check-in', { ...expiredSession, body: {} }, 409);
  const code = await json('/api/mobile/check-in', { ...scoped, body: { memberId: secondId } });
  const remaining = Date.parse(code.expiresAt) - Date.now();
  assert.ok(remaining > 85_000 && remaining <= 90_000);
  assert.equal((await json('/api/staff/check-in', { ...staff, body: { code: code.code } })).memberName, active.name);
  assert.equal((await json('/api/staff/check-in', { ...staff, body: { code: code.code } })).allowed, false);
  const beforeExpiry = await json('/api/mobile/check-in', { ...member, body: {} });
  await demo('advance', { days: 90 });
  await json('/api/mobile/check-in', { ...member, body: {} }, 409);
  assert.equal((await json('/api/staff/check-in', { ...staff, body: { code: beforeExpiry.code } })).reason, 'membership_expired');
  assert.equal((await json('/api/mobile/me', member)).member.status, 'expired');
  await demo('pay', { memberId: active.id, method: 'cash' });
  assert.equal((await json('/api/mobile/me', member)).member.status, 'active');

  await json('/api/mobile/session', { ...second, method: 'DELETE' });
  await json('/api/mobile/me', second, 401);
  await json('/api/mobile/classes', second, 401);
  assert.equal((await json('/api/mobile/me', member)).member.id, active.id);

  const additionalDevice = await session(active.id);
  const deletionCode = await json('/api/mobile/check-in', { ...member, body: {} });
  const webResponse = await request(base, '/api/member', { body: { action: 'exchange', token: inviteToken } });
  assert.equal(webResponse.status, 200);
  const webCookie = webResponse.headers.get('set-cookie').split(';')[0];
  const deletion = await json('/api/mobile/account', { ...member, method: 'DELETE' }, 202);
  assert.equal(deletion.status, 'requested');
  assert.match(deletion.requestId, /^[0-9a-f-]{36}$/);
  await json('/api/mobile/me', member, 401);
  await json('/api/mobile/me', additionalDevice, 401);
  const webState = await json('/api/member', { cookie: webCookie });
  assert.equal(webState.members.length, 0);
  const deniedCode = await json('/api/staff/check-in', { ...staff, body: { code: deletionCode.code } });
  assert.equal(deniedCode.allowed, false);
  assert.equal(deniedCode.reason, 'expired_or_used_code');
  await json('/api/mobile/session', { body: { inviteToken } }, 401);
  const pending = await json('/api/staff/member-deletions', staff);
  const ownRequest = pending.requests.find(({ id }) => id === deletion.requestId);
  assert.equal(ownRequest.memberId, active.id);
  assert.equal(ownRequest.branchId, 'matamoros-centro');
  await json('/api/staff/member-deletions', {}, 401);
  await json('/api/staff/member-deletions', { headers: member.headers }, 401);
  const branchAccount = { email: `${randomUUID()}@example.test`, password: randomUUID() };
  await json('/api/staff/accounts', { ...staff, body: { ...branchAccount, name: 'Recepción móvil', role: 'staff', branchId: branch.id } }, 201);
  const receptionist = await staffLogin(base, branchAccount);
  await json('/api/staff/member-deletions', { cookie: receptionist.cookie }, 403);
});
