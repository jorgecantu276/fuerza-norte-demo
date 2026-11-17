const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { existsSync, mkdtempSync, readFileSync } = require('node:fs');
const { rm } = require('node:fs/promises');
const { registerHooks } = require('node:module');
const { tmpdir } = require('node:os');
const { basename, dirname, join, resolve } = require('node:path');
const { after, test } = require('node:test');
const { fileURLToPath } = require('node:url');
const ts = require('typescript');

const root = resolve(__dirname, '..');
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
      shortCircuit: true,
      source: ts.transpileModule(readFileSync(fileURLToPath(url), 'utf8'), {
        compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, esModuleInterop: true },
      }).outputText,
    };
  },
});

const tempRoot = resolve(tmpdir());
const prefix = 'fuerza-norte-clip-test-';
const testData = mkdtempSync(join(tempRoot, prefix));
const origin = 'https://clip-terminal.example.test';
const token = Buffer.from('fixture-clip-key:fixture-clip-secret').toString('base64');
const serial = 'P8220724000042';
const adminEmail = 'clip@example.test';
const adminPassword = 'clip-staff-fixture-password';
delete process.env.DATABASE_URL;
delete process.env.RENDER;
delete process.env.CLIP_PINPAD_LIVE_ENABLED;
Object.assign(process.env, {
  DEMO_DATA_DIR: testData,
  APP_BASE_URL: origin,
  STAFF_ADMIN_EMAIL: adminEmail,
  STAFF_ADMIN_PASSWORD: adminPassword,
  CLIP_PINPAD_BASIC_TOKEN: 'Basic ' + token,
  CLIP_PINPAD_TERMINALS: JSON.stringify({ 'matamoros-centro': serial }),
  CLIP_PINPAD_WEBHOOK_SECRET: 'clip-fixture-only-webhook-secret-2026',
});

const originalFetch = globalThis.fetch;
after(async () => {
  globalThis.fetch = originalFetch;
  hooks.deregister();
  await (await globalThis.matamorosDemoDatabase)?.close();
  assert.equal(dirname(resolve(testData)), tempRoot);
  assert.ok(basename(testData).startsWith(prefix));
  await rm(testData, { recursive: true, force: true });
});

const { getDemoState, recordProviderPayment, runDemoAction } = require('../lib/domain.ts');
const { ensureNoDeskTerminal } = require('../lib/desk-terminal.ts');
const { defaultBranchId } = require('../lib/branch-schema.ts');
const { transact } = require('../lib/storage.ts');
const staffSession = require('../app/api/staff/session/route.ts');
const terminal = require('../app/api/clip/terminal/route.ts');
const webhook = require('../app/api/clip/webhook/route.ts');

const providerAttempts = new Map();
let delivery = 'ok';
globalThis.fetch = async (input, options) => {
  const url = new URL(input);
  assert.equal(url.origin + url.pathname, 'https://api.payclip.io/f2f/pinpad/v1/payment');
  assert.equal(options.headers.Authorization, 'Basic ' + token);
  if (options.method === 'POST') {
    const body = JSON.parse(options.body);
    assert.equal(body.amount, '450.00');
    assert.equal(body.serial_number_pos, serial);
    assert.equal(body.preferences.is_dcc_enabled, false);
    if (delivery === 'offline') return Response.json({ code: 'ERR10_04' }, { status: 400 });
    const providerId = 'pinpad-' + randomUUID();
    providerAttempts.set(providerId, {
      webhook: body.webhook_url,
      response: {
        pinpad_request_id: providerId, reference: body.reference, serial_number_pos: serial,
        amount: '450.00', amount_paid: '0.00', tip_amount: '0.00', status: 'PENDING',
      },
    });
    if (delivery === 'lost') throw new Error('Synthetic transport failure after provider creation');
    return Response.json(providerAttempts.get(providerId).response);
  }
  assert.equal(options.headers['Pinpad-Include-Detail'], 'true');
  const attempt = providerAttempts.get(url.searchParams.get('pinpadRequestId'));
  return attempt ? Response.json(attempt.response) : Response.json({}, { status: 404 });
};

function jsonRequest(url, body, headers) {
  return new Request(url, {
    method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body),
  });
}

async function response(responsePromise, status = 200) {
  const reply = await responsePromise;
  const body = await reply.json();
  assert.equal(reply.status, status, JSON.stringify(body));
  return body;
}

test('Clip withholds access on an uncertain result and reconciles a lost create through its authenticated callback', async () => {
  const login = await staffSession.POST(jsonRequest(origin + '/api/staff/session', { email: adminEmail, password: adminPassword }));
  assert.equal(login.status, 200);
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const terminalUrl = origin + '/api/clip/terminal';
  const submit = (body, status) => response(terminal.POST(jsonRequest(terminalUrl, body, { cookie, origin })), status);
  const scope = (memberId) => new Request(terminalUrl + (memberId ? '?memberId=' + memberId : ''), { headers: { cookie } });
  const addMember = async () => {
    const { result: { memberId } } = await runDemoAction({
      action: 'signup', name: 'Socio de prueba', email: randomUUID() + '@example.test',
    });
    await runDemoAction({ action: 'approve', memberId });
    await runDemoAction({ action: 'enroll', memberId });
    return memberId;
  };
  const memberId = await addMember();
  const another = await addMember();
  assert.deepEqual(await response(terminal.GET(scope(memberId))), { enabled: false, attempt: null });
  await submit({ memberId }, 503);
  process.env.CLIP_PINPAD_LIVE_ENABLED = 'true';
  assert.deepEqual(await response(terminal.GET(scope())), { enabled: true });

  delivery = 'offline';
  assert.equal((await submit({ memberId })).status, 'failed');
  await transact((db) => ensureNoDeskTerminal(db, defaultBranchId, memberId));

  delivery = 'lost';
  const uncertain = await submit({ memberId });
  assert.deepEqual(await response(terminal.GET(scope(memberId))), { enabled: true, attempt: uncertain });
  assert.equal(uncertain.status, 'pending');
  assert.equal(uncertain.requiresTerminal, true);
  await submit({ memberId: another }, 409);
  assert.equal((await submit({ memberId })).id, uncertain.id);
  assert.equal(providerAttempts.size, 1);

  const [[providerId, pinpad]] = providerAttempts;
  const event = { id: providerId, origin: 'pinpad-payments-api', event_type: 'PINPAD_INTENT_STATUS_CHANGED' };
  const notify = () => response(webhook.POST(jsonRequest(pinpad.webhook, event)));
  const forgedUrl = new URL(pinpad.webhook);
  forgedUrl.searchParams.set('key', '0'.repeat(64));
  await response(webhook.POST(jsonRequest(forgedUrl, event)), 401);
  await notify();

  Object.assign(pinpad.response, {
    status: 'COMPLETED',
    amount_paid: '450.00',
    detail: { results: [{
      status: 'approved', amount: 450, paid_amount: 450, amount_refunded: 0, currency: 'USD',
      type: 'pos', device: { id: serial }, transaction_id: randomUUID(),
    }] },
  });
  const checkoutStatus = () => submit({ memberId, id: uncertain.id });
  assert.equal((await checkoutStatus()).requiresTerminal, true);
  const assertAccess = async (allowed) => assert.equal((await runDemoAction({ action: 'scan', memberId })).result.allowed, allowed);
  await assertAccess(false);

  const charge = pinpad.response.detail.results[0];
  charge.currency = 'MXN';
  charge.device.id = 'WRONG-READER';
  assert.equal((await checkoutStatus()).requiresTerminal, true);
  charge.device.id = serial;
  const results = await Promise.all([checkoutStatus(), notify(), checkoutStatus(), notify()]);
  assert.equal(results[0].status, 'paid');
  await assertAccess(true);
  assert.equal((await getDemoState()).payments.filter((payment) => payment.memberId === memberId && payment.method === 'clip').length, 1);
  assert.equal((await submit({ memberId })).id, uncertain.id);
  assert.equal(providerAttempts.size, 1);

  delivery = 'ok';
  const open = await submit({ memberId: another });
  const cancellation = [...providerAttempts.values()].find(({ response }) => response.reference === open.id);
  cancellation.response.status = 'CANCELED';
  assert.equal((await submit({ memberId: another, id: open.id })).status, 'cancelled');
  await transact((db) => ensureNoDeskTerminal(db, defaultBranchId, another));

  const stale = await submit({ memberId: another });
  const paidElsewhere = await recordProviderPayment({
    memberId: another, providerReference: 'stripe:fixture:' + randomUUID(), amount: stale.amount,
  });
  assert.equal(paidElsewhere.applied, true);
  const confirmedLate = [...providerAttempts.values()].find(({ response }) => response.reference === stale.id);
  Object.assign(confirmedLate.response, {
    status: 'COMPLETED', amount_paid: '450.00',
    detail: { results: [{ ...charge, transaction_id: randomUUID() }] },
  });
  const review = await submit({ memberId: another, id: stale.id });
  assert.equal(review.status, 'review');
  assert.equal(review.requiresTerminal, undefined);
  await transact((db) => ensureNoDeskTerminal(db, defaultBranchId, another));
  const [clipPayment] = (await getDemoState()).payments.filter((payment) => payment.memberId === another && payment.method === 'clip');
  assert.equal(clipPayment.applied, false);
});
