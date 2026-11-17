import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { fixtureOrigin, request, staffLogin } from './fixtures.mjs';

const base = fixtureOrigin();
const paths = {
  demo: '/api/demo',
  accounts: '/api/staff/accounts',
  imports: '/api/staff/import',
  member: '/api/member',
  link: '/api/member/link',
  session: '/api/staff/session',
  checkout: '/api/checkout',
};

async function json(path, options = {}, expected = 200) {
  const response = await request(base, path, options);
  const data = await response.json();
  assert.equal(response.status, expected, JSON.stringify(data));
  return data;
}

test('staff permissions, atomic CSV import and scoped member links', async () => {
  await json(paths.demo, {}, 401);
  await json(paths.imports, { body: { mode: 'preview', csv: '' } }, 401);
  const publicState = await json(paths.member);
  assert.deepEqual(publicState.members, []);
  assert.deepEqual(publicState.payments, []);
  assert.deepEqual(publicState.passes, []);

  const owner = await staffLogin(base);
  assert.equal(owner.staff.role, 'admin');
  assert.match(owner.setCookie, /HttpOnly/i);
  assert.match(owner.setCookie, /SameSite=Lax/i);
  const admin = { cookie: owner.cookie };

  const receptionistEmail = 'reception-' + randomUUID() + '@example.test';
  const receptionistPassword = 'Test-only-' + randomUUID();
  const { account } = await json(paths.accounts, {
    ...admin,
    body: { name: 'Recepción de prueba', email: receptionistEmail, password: receptionistPassword, role: 'staff' },
  }, 201);
  const receptionist = await staffLogin(base, { email: receptionistEmail, password: receptionistPassword });
  assert.equal(receptionist.staff.id, account.id);
  assert.equal(receptionist.staff.role, 'staff');
  const desk = { cookie: receptionist.cookie };
  await json(paths.accounts, desk, 403);
  await json(paths.demo, { ...desk, body: { action: 'settings', billing: 'rolling' } }, 403);
  await json(paths.demo, { ...desk, body: { action: 'reset' } }, 403);

  const state = await json(paths.demo, desk);
  const email = 'csv-' + randomUUID() + '@example.test';
  const dateFormat = new Intl.DateTimeFormat('sv-SE', { dateStyle: 'short', timeZone: 'America/Matamoros' });
  const lastDay = new Date(Date.parse(state.now) + 10 * 86400000);
  const paidThroughDate = dateFormat.format(lastDay);
  const nextDay = dateFormat.format(new Date(lastDay.getTime() + 86400000));
  const existing = state.members.find((member) => member.enrolled);
  assert.ok(existing);
  const csv = '\uFEFFnombre;correo;vigente_hasta\n'
    + '"García, Renata";' + email.toUpperCase() + ';' + paidThroughDate + '\r\n'
    + 'Intento de modificar;' + existing.email + ';' + paidThroughDate + '\r\n';
  const send = (mode, input = csv) => json(paths.imports, { ...desk, body: { mode, csv: input } });
  const preview = await send('preview');
  assert.deepEqual(preview.summary, { ready: 1, existing: 1, invalid: 0, imported: 0 });
  assert.deepEqual(preview.rows.map(({ line }) => line), [2, 3]);
  assert.ok(!(await json(paths.demo, desk)).members.some((member) => member.email === email));

  const invalid = await send('apply', csv + 'Fecha inválida;bad-date@example.test;2026-02-30\r\n');
  assert.equal(invalid.summary.invalid, 1);
  assert.equal(invalid.summary.imported, 0);
  assert.ok(!(await json(paths.demo, desk)).members.some((member) => member.email === email));

  const duplicate = await send('preview', csv + 'Repetido;' + email + ';' + paidThroughDate + '\r\n');
  assert.ok(duplicate.summary.invalid > 0);

  const both = await Promise.all([send('apply'), send('apply')]);
  assert.equal(both.reduce((total, result) => total + result.summary.imported, 0), 1);
  const after = await json(paths.demo, desk);
  assert.equal(after.payments.length, state.payments.length, 'import does not create synthetic sales');
  const sameExisting = after.members.find(({ id }) => id === existing.id);
  assert.equal(sameExisting.paidThrough, existing.paidThrough);
  assert.equal(sameExisting.name, existing.name);
  const member = after.members.find((entry) => entry.email === email);
  assert.equal(member.name, 'García, Renata');
  assert.equal(member.paidThroughDate, paidThroughDate);
  assert.equal(dateFormat.format(new Date(member.paidThrough)), nextDay);
  assert.equal(member.enrolled, false);
  assert.equal(member.accessUntil, null);
  const scan = () => json(paths.demo, { ...desk, body: { action: 'scan', memberId: member.id } });
  assert.equal((await scan()).result.allowed, false);
  await json(paths.demo, { ...desk, body: { action: 'enroll', memberId: member.id } });
  assert.equal((await scan()).result.allowed, true);

  await json(paths.link, { body: { memberId: member.id } }, 401);
  const { url } = await json(paths.link, { ...desk, body: { memberId: member.id } });
  const token = new URL(url, base).searchParams.get('acceso');
  const memberSession = await request(base, paths.member, { body: { action: 'exchange', token } });
  assert.equal(memberSession.status, 200);
  const memberCookie = memberSession.headers.get('set-cookie').split(';')[0];
  const portal = { cookie: memberCookie };
  const mine = await json(paths.member, portal);
  assert.deepEqual(mine.members.map(({ id }) => id), [member.id]);
  assert.deepEqual(mine.payments, []);
  assert.deepEqual(mine.passes, []);
  await json(paths.demo, portal, 401);
  await json(paths.checkout, {
    cookie: owner.cookie + '; ' + memberCookie,
    body: { mode: 'cancel', memberId: existing.id, memberPortal: true },
  }, 403);
  await json(paths.member, {
    ...portal,
    body: { action: 'exchange', token },
    headers: { origin: 'https://unrelated.example.test' },
  }, 403);

  await json(paths.accounts, { ...admin, method: 'PATCH', body: { id: account.id, enabled: false } });
  await json(paths.demo, desk, 401);
  await json(paths.session, { ...admin, method: 'DELETE' });
  await json(paths.demo, admin, 401);
});
