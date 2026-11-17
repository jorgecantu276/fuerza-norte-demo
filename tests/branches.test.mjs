import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { fixtureOrigin, request, staffLogin } from './fixtures.mjs';

const base = fixtureOrigin();
const branchesPath = '/api/staff/branches';
const accountsPath = '/api/staff/accounts';
const demoPath = '/api/demo';

async function json(path, options, status = 200) {
  const response = await request(base, path, options);
  const body = await response.json();
  assert.equal(response.status, status, path + ' ' + JSON.stringify(body));
  return body;
}

test('reception permissions follow the assigned branch on every request', async () => {
  const { cookie } = await staffLogin(base);
  const admin = { cookie, headers: { origin: base } };
  const { branches: [main] } = await json(branchesPath, admin);
  const fixtureId = randomUUID();
  const { branch } = await json(branchesPath, { ...admin, body: { name: 'Norte ' + fixtureId } }, 201);
  const credentials = { email: fixtureId + '@example.test', password: randomUUID() };
  const { account } = await json(accountsPath, {
    ...admin, body: { ...credentials, name: 'Recepción Norte', role: 'staff', branchId: branch.id },
  }, 201);
  const receptionist = await staffLogin(base, credentials);
  const desk = { cookie: receptionist.cookie, headers: { origin: base } };
  const scoped = (session, id) => ({ ...session, headers: { ...session.headers, 'x-gym-branch': id } });
  const mainDesk = scoped(desk, main.id);
  const northAdmin = scoped(admin, branch.id);
  assert.deepEqual((await json(branchesPath, desk)).branches, [branch]);
  assert.equal((await json(demoPath, desk)).members.length, 0);
  const { members: [sample] } = await json(demoPath, admin);
  assert.ok(sample);
  for (const path of [
    demoPath, '/api/staff/cash', '/api/staff/renewals', '/api/staff/classes',
    '/api/staff/payment-issues', '/api/staff/check-in', '/api/staff/whatsapp',
  ]) {
    await json(path, mainDesk, 403);
  }
  const csv = ['nombre,correo,vigente_hasta', 'Socio Norte,' + sample.email + ','].join('\n');
  const importData = { csv, mode: 'apply' };
  await json('/api/staff/import', { ...mainDesk, body: importData }, 403);
  await json('/api/staff/import', { ...desk, body: importData });
  const { members: [member] } = await json(demoPath, desk);
  assert.equal(member.email, sample.email);
  assert.notEqual(member.id, sample.id);
  await json(demoPath, { ...desk, body: { action: 'approve', memberId: sample.id } }, 404);
  await json('/api/member/link', { ...desk, body: { memberId: sample.id } }, 404);
  await json(demoPath, { ...desk, body: { action: 'advance', days: 1 } }, 403);
  assert.equal((await json(demoPath, admin)).members.some(({ id }) => id === member.id), false);

  await json(accountsPath, { ...admin, method: 'PATCH', body: { id: account.id, branchId: main.id } });
  assert.deepEqual((await json(branchesPath, desk)).branches, [main]);
  await json(demoPath, scoped(desk, branch.id), 403);
  assert.equal((await json(demoPath, desk)).members.some(({ id }) => id === sample.id), true);
  await json(demoPath, { ...northAdmin, body: { action: 'reset' } });
  assert.equal((await json(demoPath, northAdmin)).members.length, 0);
  assert.equal((await json(demoPath, admin)).members.some(({ id }) => id === sample.id), true);
});
