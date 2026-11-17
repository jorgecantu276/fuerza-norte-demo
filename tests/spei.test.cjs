const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { existsSync, mkdtempSync, readFileSync } = require('node:fs');
const { rm } = require('node:fs/promises');
const { createRequire, registerHooks } = require('node:module');
const { tmpdir } = require('node:os');
const { basename, dirname, join, resolve } = require('node:path');
const { after, test } = require('node:test');
const { setTimeout: delay } = require('node:timers/promises');
const { fileURLToPath } = require('node:url');

const root = resolve(__dirname, '..');
const load = createRequire(join(root, 'package.json'));
const ts = load('typescript');
const originalFetch = globalThis.fetch;
const hooks = registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.startsWith('@/')) return nextResolve(join(root, specifier.slice(2) + '.ts'), context);
    if (specifier.startsWith('.') && context.parentURL?.endsWith('.ts') && !specifier.endsWith('.ts')) {
      const source = new URL(specifier + '.ts', context.parentURL);
      if (existsSync(source)) return nextResolve(fileURLToPath(source), context);
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (!url.endsWith('.ts') || !url.startsWith('file:')) return nextLoad(url, context);
    const source = readFileSync(fileURLToPath(url), 'utf8');
    return {
      format: 'commonjs',
      source: ts.transpileModule(source, {
        compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, esModuleInterop: true },
      }).outputText,
      shortCircuit: true,
    };
  },
});

const tempRoot = resolve(tmpdir());
const prefix = 'fuerza-norte-spei-test-';
const testData = mkdtempSync(join(tempRoot, prefix));
const origin = 'https://gym.example.test';
const merchant = 'merchantfixture24';
const providerKey = 'sk_fixture_spei_private_key';
const webhookUser = 'spei-fixture';
const webhookPassword = 'fixture-spei-webhook-secret';
const basic = (user, key) => 'Basic ' + Buffer.from(`${user}:${key}`).toString('base64');

delete process.env.DATABASE_URL;
delete process.env.RENDER;
Object.assign(process.env, {
  DEMO_DATA_DIR: testData, APP_BASE_URL: origin,
  STAFF_ADMIN_EMAIL: 'spei@example.test', STAFF_ADMIN_PASSWORD: 'spei-staff-fixture-password',
  OPENPAY_SANDBOX_MERCHANT_ID: merchant, OPENPAY_SANDBOX_PRIVATE_KEY: providerKey,
  OPENPAY_WEBHOOK_USER: webhookUser, OPENPAY_WEBHOOK_PASSWORD: webhookPassword,
});

after(async () => {
  globalThis.fetch = originalFetch;
  hooks.deregister();
  const database = await globalThis.matamorosDemoDatabase;
  await database?.close();
  assert.equal(dirname(resolve(testData)), tempRoot);
  assert.ok(basename(testData).startsWith(prefix));
  await rm(testData, { recursive: true, force: true });
});

const { getDemoState, runDemoAction } = load('./lib/domain.ts');
const { createBranch } = load('./lib/branch-access.ts');
const { createMemberLink } = load('./lib/member-access.ts');
const { transact } = load('./lib/storage.ts');
const { demoGymId, defaultBranchId } = load('./lib/branch-schema.ts');
const staffSession = load('./app/api/staff/session/route.ts');
const checkout = load('./app/api/spei/checkout/route.ts');
const webhook = load('./app/api/spei/webhook/route.ts');

const charges = new Map();
let createCalls = 0;
let loseResponse = false;
globalThis.fetch = async (input, options) => {
  const url = new URL(input);
  assert.equal(url.origin, 'https://sandbox-api.openpay.mx');
  assert.equal(options.headers.Authorization, basic(providerKey, ''));
  assert.equal(options.redirect, 'error');
  const prefix = '/v1/' + merchant + '/charges';
  if (url.pathname === prefix && options.method === 'POST') {
    assert.equal(options.headers['X-Forwarded-For'], '192.0.2.1');
    const create = JSON.parse(options.body);
    assert.equal(create.method, 'bank_account');
    assert.equal(create.amount, 450);
    assert.equal(create.currency, 'MXN');
    assert.equal(create.customer, undefined);
    assert.match(create.order_id, /^[0-9a-f-]{36}$/);
    assert.ok(new Date(create.due_date) > new Date());
    createCalls += 1;
    await delay(25);
    const id = 'trfixture' + createCalls;
    const charge = { ...create, id, status: 'in_progress', operation_type: 'in', transaction_type: 'charge',
      payment_method: { type: 'bank_transfer', bank: 'Banco de prueba', clabe: '000000000000000000', name: 'TESTREF' + createCalls } };
    charges.set(id, charge);
    if (loseResponse) { loseResponse = false; return new Response('', { status: 503 }); }
    return Response.json(charge);
  }
  if (url.pathname === prefix) {
    const expected = url.searchParams.get('order_id');
    return Response.json([...charges.values()].filter((charge) => charge.order_id === expected));
  }
  if (url.pathname.startsWith(prefix + '/')) return Response.json(charges.get(url.pathname.split('/').at(-1)) ?? {});
  throw new Error('Unexpected request to sandbox provider');
};

function request(path, body, extraHeaders = {}) {
  return new Request(origin + path, {
    method: body ? 'POST' : 'GET',
    headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...extraHeaders },
    body: body ? JSON.stringify(body) : undefined,
  });
}

const authHook = { authorization: basic(webhookUser, webhookPassword) };
const notify = (transaction, headers = authHook) => webhook.POST(request('/api/spei/webhook', { type: 'charge.succeeded', transaction }, headers));
const findMember = (state, id) => state.members.find((row) => row.id === id);

test('SPEI scopes reference creation and reconciles only one provider-confirmed MXN payment', async () => {
  delete process.env.OPENPAY_WEBHOOK_PASSWORD;
  assert.deepEqual(await checkout.GET().json(), { enabled: false });
  process.env.OPENPAY_WEBHOOK_PASSWORD = webhookPassword;
  assert.deepEqual(await checkout.GET().json(), { enabled: true });

  const login = await staffSession.POST(request('/api/staff/session', { email: process.env.STAFF_ADMIN_EMAIL, password: process.env.STAFF_ADMIN_PASSWORD }));
  assert.equal(login.status, 200);
  const staffCookie = login.headers.get('set-cookie').split(';')[0];
  const otherBranch = await createBranch('Sucursal Prueba SPEI');
  const before = await getDemoState();
  const member = before.members.find((row) => row.status === 'active');
  const nextMember = before.members.find((row) => row.enrolled && row.id !== member.id);
  const path = '/api/spei/checkout';
  const open = (body, headers) => checkout.POST(request(path, body, { 'x-forwarded-for': '192.0.2.1', ...headers }));
  assert.equal((await open({ memberId: member.id })).status, 401);
  assert.equal((await open({ memberId: member.id, memberPortal: true }, { cookie: staffCookie })).status, 401);
  assert.equal((await open({ memberId: member.id }, { cookie: staffCookie, 'x-gym-branch': otherBranch.id })).status, 404);
  assert.equal(createCalls, 0);

  const link = await createMemberLink(member.id, defaultBranchId);
  const memberCookie = 'fuerzanorte_member=' + new URL(link, origin).searchParams.get('acceso');
  assert.equal((await open({ memberId: nextMember.id, memberPortal: true }, { cookie: memberCookie })).status, 401);
  const portalOpen = () => open({ memberId: member.id, memberPortal: true }, { cookie: memberCookie });
  const replies = await Promise.all(Array.from({ length: 8 }, portalOpen));
  assert.ok(replies.every((reply) => reply.status === 200 || reply.status === 409));
  assert.equal(createCalls, 1);
  const paymentDetails = await replies.find((reply) => reply.status === 200).json();
  assert.equal(paymentDetails.amount, 45000);
  assert.equal(paymentDetails.reference, 'TESTREF1');
  assert.deepEqual(await (await portalOpen()).json(), paymentDetails);
  assert.equal(createCalls, 1);

  const [charge] = charges.values();
  const event = { id: charge.id, order_id: charge.order_id, amount: charge.amount, status: 'completed' };
  assert.equal((await notify(event, {})).status, 401);
  assert.equal((await webhook.GET(request('/api/spei/webhook'))).status, 401);
  assert.equal((await webhook.POST(request('/api/spei/webhook', { type: 'verification', verification_code: 'Verify24' }, authHook))).status, 200);
  assert.deepEqual(await (await webhook.GET(request('/api/spei/webhook', null, authHook))).json(), { code: 'Verify24' });
  assert.equal((await (await notify(event)).json()).status, 'ignored'); // provider says pending
  assert.equal((await (await notify({ ...event, order_id: randomUUID() })).json()).status, 'ignored');
  charges.set(charge.id, { ...charge, status: 'completed', currency: 'USD' });
  assert.equal((await (await notify(event)).json()).status, 'ignored');
  charges.set(charge.id, { ...charge, status: 'completed', amount: 451 });
  assert.equal((await (await notify(event)).json()).status, 'review');
  assert.equal(findMember(await getDemoState(), member.id).paidThrough, member.paidThrough);
  charges.set(charge.id, { ...charge, status: 'completed' });
  const repeated = await Promise.all(Array.from({ length: 16 }, () => notify(event)));
  assert.ok(repeated.every((response) => response.status === 200));
  const paid = await getDemoState();
  assert.equal(paid.payments.filter((row) => row.method === 'spei').length, 1);
  assert.ok(findMember(paid, member.id).paidThrough > member.paidThrough);

  const staffOpen = () => open({ memberId: nextMember.id }, { cookie: staffCookie });
  loseResponse = true;
  assert.equal((await staffOpen()).status, 503);
  assert.equal((await staffOpen()).status, 409);
  await transact((db) => db.query(`UPDATE demo_spei_orders SET creating_until = CURRENT_TIMESTAMP
    WHERE gym_id = $1 AND member_id = $2`, [demoGymId, nextMember.id]));
  assert.equal((await (await staffOpen()).json()).reference, 'TESTREF2');
  assert.equal(createCalls, 2);

  await runDemoAction({ action: 'pay', memberId: nextMember.id, method: 'cash' });
  const afterCash = findMember(await getDemoState(), nextMember.id);
  const lateCharge = [...charges.values()][1];
  charges.set(lateCharge.id, { ...lateCharge, status: 'completed' });
  assert.equal((await (await notify(lateCharge)).json()).status, 'review');
  const afterBoth = await getDemoState();
  assert.equal(findMember(afterBoth, nextMember.id).paidThrough, afterCash.paidThrough);
  assert.ok(afterBoth.payments.some((row) => row.memberId === nextMember.id && row.method === 'spei' && !row.applied));
});
