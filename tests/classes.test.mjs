import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { fixtureOrigin, request, staffLogin } from './fixtures.mjs';

const origin = fixtureOrigin();
const staffClasses = '/api/staff/classes';
const memberClasses = '/api/member/classes';

async function json(path, options = {}, status = 200) {
  const response = await request(origin, path, options);
  const payload = await response.json();
  assert.equal(response.status, status, JSON.stringify(payload));
  return payload;
}

async function addActiveMember(staff) {
  const email = `${randomUUID()}@example.test`;
  const { result: { memberId: id } } = await json('/api/demo', { ...staff, body: { action: 'signup', name: `Socio ${email.slice(0, 8)}`, email } });
  for (const action of ['approve', 'enroll', 'pay']) {
    await json('/api/demo', { ...staff, body: { action, memberId: id, method: 'cash' } });
  }
  return id;
}

test('class capacity, FIFO promotion, member token and branch boundaries', async () => {
  const owner = await staffLogin(origin);
  const staff = { cookie: owner.cookie };
  await json(staffClasses, {}, 401);
  await json(memberClasses, {}, 401);
  const { now } = await json(staffClasses, staff);
  const tomorrow = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Matamoros', dateStyle: 'short' })
    .format(new Date(Date.parse(now) + 86_400_000));
  const startsAt = `${tomorrow}T12:00`;
  const { branch } = await json('/api/staff/branches', { ...staff, body: { name: `Salón ${randomUUID().slice(0, 8)}` } }, 201);
  const otherStaff = { ...staff, headers: { 'x-gym-branch': branch.id } };
  const { id: otherClass } = await json(staffClasses, {
    ...otherStaff, body: { action: 'schedule', name: 'Clase de otra sucursal', startsAt, capacity: 2 },
  }, 201);
  const { id: classId } = await json(staffClasses, {
    ...staff, body: { action: 'schedule', name: 'Fuerza', startsAt, capacity: 1 },
  }, 201);
  assert.equal((await json(staffClasses, staff)).classes.some(({ id }) => id === otherClass), false);
  await json(`${staffClasses}?classId=${classId}`, otherStaff, 404);
  await json(staffClasses, { ...otherStaff, body: { action: 'cancel', classId } }, 404);

  const members = [];
  for (let index = 0; index < 3; index++) members.push(await addActiveMember(staff));
  const book = (memberId, action = 'book') => json(memberClasses, {
    ...staff, body: { memberId, classId, action, memberPortal: false },
  });
  const getBooking = async (memberId) => {
    const { classes } = await json(`${memberClasses}?memberId=${memberId}&memberPortal=false`, staff);
    return classes.find(({ id }) => id === classId);
  };
  const attempts = await Promise.all(members.flatMap((id) => Array.from({ length: 4 }, async () => [id, (await book(id)).booking])));
  const results = members.map((id) => {
    const states = new Set(attempts.filter(([member]) => member === id).map(([, status]) => status));
    assert.equal(states.size, 1, 'retries return the same reservation status');
    return [...states][0];
  });
  assert.deepEqual([...results].sort(), ['reserved', 'waitlisted', 'waitlisted']);
  const reserved = members.find((id, index) => results[index] === 'reserved');
  const queue = (await Promise.all(members.filter((id) => id !== reserved).map(async (id) => ({
    id, position: (await getBooking(id)).position,
  })))).sort((a, b) => a.position - b.position);
  assert.deepEqual(queue.map(({ position }) => position), [1, 2]);
  assert.equal((await book(queue[0].id)).booking, 'waitlisted');
  assert.equal((await json(`${staffClasses}?classId=${classId}`, staff)).roster.length, 3);
  await book(reserved, 'cancel');
  assert.equal((await getBooking(queue[0].id)).booking, 'reserved');
  assert.equal((await getBooking(queue[1].id)).position, 1);
  assert.equal((await getBooking(queue[0].id)).remaining, 0);

  const { url } = await json('/api/member/link', { ...staff, body: { memberId: queue[0].id } });
  const access = new URL(url, origin).searchParams.get('acceso');
  const exchange = await request(origin, '/api/member', { body: { action: 'exchange', token: access } });
  assert.equal(exchange.status, 200);
  const member = { cookie: exchange.headers.get('set-cookie').split(';')[0] };
  const scoped = (await json(memberClasses, member)).classes.find(({ id }) => id === classId);
  assert.equal(scoped.booking, 'reserved');
  await json(`${memberClasses}?memberId=${queue[1].id}`, member, 403);
  await json(memberClasses, { ...member, body: { classId: otherClass, action: 'book' } }, 404);

  const state = await json('/api/demo', staff);
  const expired = state.members.find(({ status }) => status === 'expired');
  assert.ok(expired);
  await json(memberClasses, { ...staff, body: { memberId: expired.id, classId, action: 'book', memberPortal: false } }, 409);
  await json(staffClasses, { ...staff, body: { action: 'cancel', classId } });
  assert.equal((await json(memberClasses, member)).classes.some(({ id }) => id === classId), false);
});
