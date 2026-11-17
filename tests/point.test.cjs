const assert = require('node:assert/strict');
const { createHmac, randomUUID } = require('node:crypto');
const { existsSync, mkdtempSync, readFileSync } = require('node:fs');
const { rm } = require('node:fs/promises');
const { createRequire, registerHooks } = require('node:module');
const { tmpdir } = require('node:os');
const { basename, dirname, join, resolve } = require('node:path');
const { after, test } = require('node:test');
const { fileURLToPath } = require('node:url');

const root = resolve(__dirname, '..');
const load = createRequire(join(root, 'package.json'));
const ts = load('typescript');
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
    return {
      format: 'commonjs',
      source: ts.transpileModule(readFileSync(fileURLToPath(url), 'utf8'), {
        compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, esModuleInterop: true },
      }).outputText,
      shortCircuit: true,
    };
  },
});

const testDirPrefix = 'fuerza-norte-point-';
const dataDir = mkdtempSync(join(tmpdir(), testDirPrefix));
const fetchOriginal = globalThis.fetch;
const origin = 'https://gym.example.test';
const token = 'TEST-mercado-pago-point-fixture';
const liveToken = 'APP_USR-mercado-pago-point-fixture-live';
const sellerId = '619201';
const terminal = 'NEWLAND_N950__SBX0000001';
const secret = 'point-webhook-fixture-secret';
delete process.env.DATABASE_URL;
delete process.env.RENDER;
delete process.env.MERCADOPAGO_POINT_LIVE_ENABLED;
delete process.env.MERCADOPAGO_POINT_BRANCH_ID;
Object.assign(process.env, {
  DEMO_DATA_DIR: dataDir,
  APP_BASE_URL: origin,
  STAFF_ADMIN_EMAIL: 'point@example.test',
  STAFF_ADMIN_PASSWORD: 'point-staff-fixture-password',
  MERCADOPAGO_POINT_TEST_ACCESS_TOKEN: token,
  MERCADOPAGO_POINT_TEST_SELLER_ID: sellerId,
  MERCADOPAGO_POINT_LIVE_ACCESS_TOKEN: liveToken,
  MERCADOPAGO_POINT_LIVE_SELLER_ID: sellerId,
  MERCADOPAGO_POINT_TERMINAL_ID: terminal,
  MERCADOPAGO_POINT_WEBHOOK_SECRET: secret,
});

after(async () => {
  globalThis.fetch = fetchOriginal;
  hooks.deregister();
  await (await globalThis.matamorosDemoDatabase)?.close();
  assert.equal(dirname(resolve(dataDir)), resolve(tmpdir()));
  assert.ok(basename(dataDir).startsWith(testDirPrefix));
  await rm(dataDir, { recursive: true, force: true });
});

const { createBranch } = load('./lib/branch-access.ts');
const { getDemoState, runDemoAction } = load('./lib/domain.ts');
const { getPaymentIssues } = load('./lib/pilot-payments.ts');
const { transact } = load('./lib/storage.ts');
const terminalRoute = load('./app/api/point/terminal/route.ts');
const webhookRoute = load('./app/api/point/webhook/route.ts');
const staffSession = load('./app/api/staff/session/route.ts');

const orders = new Map();
const postedKeys = [];
let loseResponse = false;
let fakeTestSeller = true;
let lookups = 0;
const orderIdFor = (id) => 'ORD' + id.replaceAll('-', '').toUpperCase();

globalThis.fetch = async (input, options) => {
  const url = new URL(input);
  assert.equal(url.origin, 'https://api.mercadopago.com');
  const live = process.env.MERCADOPAGO_POINT_LIVE_ENABLED === 'true';
  assert.equal(options.headers.get('authorization'), 'Bearer ' + (live ? liveToken : token));
  if (url.pathname === '/users/me') {
    return Response.json({ id: sellerId, site_id: 'MLM', tags: fakeTestSeller ? ['test_user'] : [] });
  }
  if (url.pathname === '/v1/orders') {
    const body = JSON.parse(options.body);
    assert.equal(options.method, 'POST');
    assert.equal(body.type, 'point');
    assert.equal(body.config.point.terminal_id, terminal);
    assert.deepEqual(body.transactions.payments, [{ amount: '450.00' }]);
    assert.match(body.external_reference, /^[a-f0-9-]{36}$/);
    assert.equal(body.external_reference, options.headers.get('x-idempotency-key'));
    postedKeys.push(body.external_reference);
    const id = orderIdFor(body.external_reference);
    if (!orders.has(id)) orders.set(id, {
      id, user_id: sellerId, type: 'point', country_code: 'MEX', currency: 'MXN',
      external_reference: body.external_reference, config: body.config, status: 'created',
      transactions: { payments: [{ id: 'PAY' + id.slice(3), amount: '450.00', status: 'created' }] },
    });
    if (loseResponse) {
      loseResponse = false;
      return new Response(null, { status: 503 });
    }
    return Response.json(orders.get(id), { status: 201 });
  }
  lookups += 1;
  const order = orders.get(url.pathname.match(/^\/v1\/orders\/(ORD[A-Z0-9]+)$/)?.[1]);
  return order ? Response.json(order) : new Response(null, { status: 404 });
};

function request(path, body, headers = {}) {
  return new Request(origin + path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { ...(body === undefined ? {} : { 'content-type': 'application/json', origin }), ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

function notify(orderId, { signed = true, when = Date.now() } = {}) {
  const requestId = randomUUID();
  const signature = createHmac('sha256', secret)
    .update('id:' + orderId + ';request-id:' + requestId + ';ts:' + when + ';').digest('hex');
  return webhookRoute.POST(request('/api/point/webhook?type=order&data.id=' + orderId, {
    data: { id: 'ignored' }, // only the signed query and provider lookup determine the order
  }, { 'x-request-id': requestId, 'x-signature': signed ? 'ts=' + when + ',v1=' + signature : 'wrong' }));
}

function setPayment(order, status, detail, extra = {}) {
  const payment = order.transactions.payments[0];
  order.transactions.payments[0] = { ...payment, status, status_detail: detail, ...extra };
}

test('Point scopes terminal checkout, recovers lost creation, and applies one authoritative renewal', async () => {
  const path = '/api/point/terminal';
  assert.equal((await terminalRoute.GET(request(path))).status, 401);
  const login = await staffSession.POST(request('/api/staff/session', {
    email: process.env.STAFF_ADMIN_EMAIL, password: process.env.STAFF_ADMIN_PASSWORD,
  }));
  assert.equal(login.status, 200);
  const headers = { cookie: login.headers.get('set-cookie').split(';')[0] };
  const post = (body, extra) => terminalRoute.POST(request(path, body, { ...headers, ...extra }));
  const get = (memberId, extra) => terminalRoute.GET(request(path + '?memberId=' + memberId, undefined, { ...headers, ...extra }));
  const other = await createBranch('Otra sucursal Point');
  const state = await getDemoState();
  const member = state.members.find(({ status }) => status === 'expired');
  const second = state.members.find(({ status }) => status === 'active');
  assert.deepEqual(await (await get(member.id, { 'x-gym-branch': other.id })).json(), { enabled: false, attempt: null });
  assert.equal((await post({ memberId: member.id }, { 'x-gym-branch': other.id })).status, 503);
  assert.deepEqual(await (await get(member.id)).json(), { enabled: true, attempt: null });

  const replies = await Promise.all(Array.from({ length: 10 }, () => post({ memberId: member.id })));
  assert.ok(replies.every((response) => response.status === 200));
  const attempts = await Promise.all(replies.map((response) => response.json()));
  const [first] = attempts;
  assert.ok(attempts.every(({ id }) => id === first.id));
  assert.deepEqual(first, { id: first.id, status: 'pending', amount: 45000 });
  assert.equal(postedKeys.length, 1);
  assert.equal((await post({ memberId: second.id })).status, 409);
  assert.equal((await post({ memberId: second.id, id: first.id })).status, 404);
  const firstOrder = orders.get(orderIdFor(first.id));
  const checkedBefore = lookups;
  assert.equal((await notify(firstOrder.id, { signed: false })).status, 401);
  assert.equal((await notify(firstOrder.id, { when: Date.now() - 360_001 })).status, 401);
  assert.equal(lookups, checkedBefore);
  firstOrder.status = 'action_required';
  firstOrder.status_detail = 'action_required';
  setPayment(firstOrder, 'action_required', 'check_on_terminal');
  assert.equal((await post({ memberId: member.id, id: first.id })).status, 200);
  assert.equal((await (await get(member.id)).json()).attempt.requiresTerminal, true);
  assert.equal((await getDemoState()).members.find(({ id }) => id === member.id).paidThrough, member.paidThrough);

  firstOrder.status = 'processed';
  firstOrder.status_detail = 'processed';
  setPayment(firstOrder, 'processed', 'accredited', { paid_amount: '450.00' });
  const delivered = await Promise.all(Array.from({ length: 12 }, () => notify(firstOrder.id)));
  assert.ok(delivered.every((response) => response.status === 200));
  const renewed = await getDemoState();
  assert.equal(renewed.payments.filter(({ method }) => method === 'mercadopago_point').length, 1);
  assert.ok(renewed.members.find(({ id }) => id === member.id).paidThrough > member.paidThrough);
  assert.deepEqual(await (await post({ memberId: member.id })).json(), { ...first, status: 'paid' });
  assert.equal(postedKeys.length, 1);

  firstOrder.status_detail = 'partially_refunded';
  setPayment(firstOrder, 'processed', 'accredited', { refunded_amount: '12.00' });
  assert.equal((await notify(firstOrder.id)).status, 200);
  assert.equal((await (await get(member.id)).json()).attempt.status, 'review');
  assert.ok((await getPaymentIssues()).some(({ kind, amount }) => kind === 'refund' && amount === 1200));

  loseResponse = true;
  assert.equal((await post({ memberId: second.id })).status, 503);
  const { attempt: secondAttempt } = await (await get(second.id)).json();
  assert.equal(secondAttempt.status, 'pending');
  await transact((db) => db.query(`
    UPDATE demo_point_attempts SET creating_until = CURRENT_TIMESTAMP - INTERVAL '1 second' WHERE id = $1`, [secondAttempt.id]));
  assert.equal((await (await post({ memberId: second.id, id: secondAttempt.id })).json()).status, 'pending');
  assert.deepEqual(postedKeys, [first.id, secondAttempt.id, secondAttempt.id]);
  assert.equal(orders.size, 2);
  const secondOrder = orders.get(orderIdFor(secondAttempt.id));
  secondOrder.currency = 'USD';
  secondOrder.status = 'processed';
  secondOrder.status_detail = 'accredited';
  setPayment(secondOrder, 'processed', 'accredited', { paid_amount: '449.99' });
  assert.equal((await post({ memberId: second.id, id: secondAttempt.id })).status, 502);
  assert.equal((await (await get(second.id)).json()).attempt.status, 'pending');
  secondOrder.currency = 'MXN';
  assert.equal((await (await post({ memberId: second.id, id: secondAttempt.id })).json()).status, 'review');
  const checked = await getDemoState();
  assert.equal(checked.members.find(({ id }) => id === second.id).paidThrough, second.paidThrough);
  assert.equal(checked.payments.filter(({ method }) => method === 'mercadopago_point').length, 1);

  const third = state.members.find(({ status }) => status === 'approved');
  await runDemoAction({ action: 'enroll', memberId: third.id });
  fakeTestSeller = false;
  assert.equal((await post({ memberId: third.id })).status, 503);
  process.env.MERCADOPAGO_POINT_LIVE_ENABLED = 'true';
  assert.deepEqual(await (await get(member.id)).json(), { enabled: true, attempt: null });
  const liveCheckout = await post({ memberId: third.id });
  assert.equal(liveCheckout.status, 200);
  const liveAttempt = await liveCheckout.json();
  const liveOrder = orders.get(orderIdFor(liveAttempt.id));
  liveOrder.status = 'expired';
  liveOrder.status_detail = 'expired';
  setPayment(liveOrder, 'expired', 'expired');
  assert.equal((await (await post({ memberId: third.id, id: liveAttempt.id })).json()).status, 'cancelled');
});
