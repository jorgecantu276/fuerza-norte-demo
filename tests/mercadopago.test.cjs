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
const originalFetch = globalThis.fetch;

const hooks = registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.startsWith('@/')) {
      return nextResolve(join(root, specifier.slice(2) + '.ts'), context);
    }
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
        compilerOptions: {
          target: ts.ScriptTarget.ES2022,
          module: ts.ModuleKind.CommonJS,
          esModuleInterop: true,
        },
      }).outputText,
      shortCircuit: true,
    };
  },
});

const tempRoot = resolve(tmpdir());
const tempPrefix = 'fuerza-norte-payment-test-';
const testData = mkdtempSync(join(tempRoot, tempPrefix));
delete process.env.DATABASE_URL;
delete process.env.RENDER;
process.env.DEMO_DATA_DIR = testData;
process.env.STAFF_ADMIN_EMAIL = 'pay-qa@example.test';
process.env.STAFF_ADMIN_PASSWORD = 'local-qa-password-2026!';
process.env.STRIPE_SECRET_KEY = 'sk_test_local_integration_fixture';
process.env.STRIPE_WEBHOOK_SECRET = 'whsec_stripe_fixture_key';
process.env.MERCADOPAGO_TEST_ACCESS_TOKEN = 'APP_USR-mpfixture';
process.env.MERCADOPAGO_TEST_SELLER_ID = '12345';
process.env.MERCADOPAGO_WEBHOOK_SECRET = 'mp-fixture-key';
process.env.APP_BASE_URL = 'https://app.example.test';

after(async () => {
  globalThis.fetch = originalFetch;
  hooks.deregister();
  const database = await globalThis.matamorosDemoDatabase;
  await database?.close();
  assert.equal(dirname(resolve(testData)), tempRoot);
  assert.ok(basename(testData).startsWith(tempPrefix));
  await rm(testData, { recursive: true, force: true });
});

const { getDemoState } = load('./lib/domain.ts');
const staffSession = load('./app/api/staff/session/route.ts');
const mpCheckout = load('./app/api/mercadopago/checkout/route.ts');
const mpWebhook = load('./app/api/mercadopago/webhook/route.ts');
const mpReturn = load('./app/api/mercadopago/return/route.ts');
const staffIssues = load('./app/api/staff/payment-issues/route.ts');
const stripeWebhook = load('./app/api/stripe/webhook/route.ts');
const mobileSession = load('./app/api/mobile/session/route.ts');
const mobileCheckout = load('./app/api/mobile/checkout/route.ts');
const { createMemberLink } = load('./lib/member-access.ts');
const { getMercadoPagoAttempt } = load('./lib/pilot-payments.ts');
const Stripe = load('stripe');

const remotePayments = new Map();
const preferences = [];
let sellerTags = ['test_user'];
globalThis.fetch = async (url, options) => {
  assert.equal(options.headers.Authorization, 'Bearer APP_USR-mpfixture');
  if (url === 'https://api.mercadopago.com/users/me') {
    return Response.json({ id: 12345, site_id: 'MLM', tags: sellerTags });
  }
  if (url === 'https://api.mercadopago.com/checkout/preferences') {
    preferences.push(JSON.parse(options.body));
    return Response.json({ collector_id: 12345, init_point: 'https://www.mercadopago.com.mx/checkout/v1/redirect?pref_id=fixture' });
  }
  if (url.startsWith('https://api.mercadopago.com/v1/payments/')) {
    const result = remotePayments.get(url.split('/').at(-1));
    return result ? Response.json(result) : new Response('', { status: 404 });
  }
  throw Error('Unexpected outbound request to ' + url);
};

function req(path, body, cookie, method) {
  return new Request('https://app.example.test' + path, {
    method: method ?? (body ? 'POST' : 'GET'),
    headers: { ...(body ? {'content-type':'application/json'} : {}), ...(cookie ? { cookie } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
}
function notifyMp(id, secret = process.env.MERCADOPAGO_WEBHOOK_SECRET) {
  const requestId = randomUUID();
  const ts = String(Math.floor(Date.now() / 1000));
  const hmac = createHmac('sha256', secret).update('id:'+id+';request-id:'+requestId+';ts:'+ts+';').digest('hex');
  return mpWebhook.POST(new Request('https://app.example.test/api/mercadopago/webhook?type=payment&data.id='+id, {
    method:'POST', headers:{ 'x-request-id':requestId, 'x-signature':'ts='+ts+',v1='+hmac },
  }));
}
const stripe = new Stripe('sk_test_local_integration_fixture');
function notifyStripe(type, object) {
  const payload = JSON.stringify({ id:'evt_' + randomUUID(), type, livemode:false, data:{object} });
  const header = stripe.webhooks.generateTestHeaderString({payload,secret:process.env.STRIPE_WEBHOOK_SECRET});
  return stripeWebhook.POST(new Request('https://app.example.test/api/stripe/webhook', {
    method:'POST',headers:{'stripe-signature':header},body:payload,
  }));
}
test('Mercado Pago reconciles scoped MXN renewals and surfaces payment exceptions', async () => {
  assert.deepEqual(await mpCheckout.GET().json(), {enabled:true});
  const login = await staffSession.POST(req('/api/staff/session', {email:process.env.STAFF_ADMIN_EMAIL,password:process.env.STAFF_ADMIN_PASSWORD}));
  assert.equal(login.status,200,(await login.clone().json()).error);
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const before = await getDemoState();
  const member = before.members.find((row) => row.status === 'active');
  const checkout = (body) => mpCheckout.POST(req('/api/mercadopago/checkout',body,cookie));
  assert.equal((await checkout({memberId:member.id,memberPortal:true})).status,401);
  sellerTags = ['real_user'];
  assert.equal((await checkout({memberId:member.id})).status,503);
  assert.equal(preferences.length,0);
  sellerTags = ['test_user'];
  const checkoutResponse = await checkout({memberId:member.id});
  assert.equal(checkoutResponse.status,200,(await checkoutResponse.clone().json()).error);
  assert.match((await checkoutResponse.json()).url,/mercadopago\.com\.mx/);
  assert.equal((await checkout({memberId:member.id})).status,200);
  assert.equal(preferences.length,1);
  const preference = preferences[0];
  assert.equal(preference.items[0].currency_id,'MXN');
  assert.equal(preference.items[0].unit_price,450);
  const id = '23456';
  const payment = { id:Number(id), collector_id:12345, currency_id:'MXN', status:'approved',
    transaction_amount:450, external_reference:preference.external_reference, live_mode:false };
  remotePayments.set(id,{...payment,live_mode:true});
  assert.equal((await notifyMp(id)).status,200);
  assert.equal((await getDemoState()).payments.length,before.payments.length);
  remotePayments.set(id,payment);
  assert.equal((await notifyMp(id,'invalid')).status,401);
  const responses = await Promise.all([notifyMp(id), notifyMp(id)]);
  assert.deepEqual(responses.map(x=>x.status),[200,200]);
  const paid = await getDemoState();
  assert.equal(paid.payments.filter(x=>x.method==='mercadopago').length,1);
  assert.ok(paid.members.find(x=>x.id===member.id).paidThrough > member.paidThrough);
  remotePayments.set('23457',{...payment,id:23457});
  const repeatPayment = await mpReturn.GET(req('/api/mercadopago/return?attempt='+preference.external_reference+'&payment_id=23457',null,cookie));
  assert.equal(repeatPayment.status,303);
  assert.match(repeatPayment.headers.get('location'),/pago=revision/);
  assert.equal((await getDemoState()).members.find(x=>x.id===member.id).paidThrough,paid.members.find(x=>x.id===member.id).paidThrough);
  const metadata = { integration:'gym-membership-demo',memberId:member.id };
  assert.equal((await notifyStripe('invoice.payment_failed', {
    id:'in_fixture', amount_due:45000,currency:'mxn',billing_reason:'subscription_cycle',
    parent:{type:'subscription_details',subscription_details:{metadata,subscription:'sub_local'}},
  })).status,200);
  assert.equal((await notifyStripe('charge.refunded', {
    id:'ch_fixture', amount_refunded:5000,currency:'mxn',metadata,
  })).status,200);
  assert.equal((await notifyStripe('charge.dispute.created', {
    id:'dp_fixture', amount:45000,currency:'mxn',charge:{metadata},
  })).status,200);
  const issues = (await (await staffIssues.GET(req('/api/staff/payment-issues',null,cookie))).json()).items;
  assert.deepEqual(issues.map(x=>x.kind).sort(),['dispute','failed','refund','unapplied']);
  assert.equal((await staffIssues.PATCH(req('/api/staff/payment-issues',{id:issues.find(x=>x.kind==='unapplied').id,resolved:true},cookie,'PATCH'))).status,200);
  assert.ok((await (await staffIssues.GET(req('/api/staff/payment-issues',null,cookie))).json()).items.find(x=>x.kind==='unapplied').resolved);
});

test('native Mercado Pago checkout uses the authenticated member and one fixed return flow', async () => {
  const state = await getDemoState();
  const member = state.members.find((row) => row.status === 'expired');
  const otherMember = state.members.find((row) => row.id !== member.id);
  const link = await createMemberLink(member.id);
  const inviteToken = new URL(link, 'https://app.example.test').searchParams.get('acceso');
  const login = await mobileSession.POST(req('/api/mobile/session', { inviteToken }));
  assert.equal(login.status, 201);
  const { token } = await login.json();
  const beforePreferences = preferences.length;

  function native(body, bearer = token) {
    return mobileCheckout.POST(new Request('https://app.example.test/api/mobile/checkout', {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(bearer ? { authorization: 'Bearer ' + bearer } : {}) },
      body: JSON.stringify(body),
    }));
  }

  assert.equal((await native({ provider: 'mercadopago', memberId: member.id }, null)).status, 401);
  assert.equal((await native({ provider: 'unknown' })).status, 400);
  assert.equal((await native({ provider: 'mercadopago', mode: 'subscription' })).status, 400);
  assert.equal((await native({ provider: 'mercadopago', mode: 'cancel' })).status, 400);
  assert.equal(preferences.length, beforePreferences);

  const first = await native({ provider: 'mercadopago', mode: 'once', memberId: otherMember.id, mobileReturn: 'https://evil.example' });
  assert.equal(first.status, 200, (await first.clone().json()).error);
  assert.equal(first.headers.get('cache-control'), 'no-store');
  const { url } = await first.json();
  const preference = preferences.at(-1);
  const attempt = await getMercadoPagoAttempt(preference.external_reference);
  assert.equal(attempt.member_id, member.id);
  assert.equal(attempt.mobile_return, true);
  assert.deepEqual(preference.back_urls, {
    success: 'https://app.example.test/member/payment-return',
    pending: 'https://app.example.test/member/payment-return',
    failure: 'https://app.example.test/member/payment-return',
  });
  const repeated = await native({ provider: 'mercadopago', mode: 'once' });
  assert.equal(repeated.status, 200);
  assert.deepEqual(await repeated.json(), { url });
  assert.equal(preferences.length, beforePreferences + 1);

  const webConflict = await mpCheckout.POST(req('/api/mercadopago/checkout', {
    memberId: member.id, memberPortal: true,
  }, 'fuerzanorte_member=' + inviteToken));
  assert.equal(webConflict.status, 409);
  assert.equal(preferences.length, beforePreferences + 1);
});
