const assert = require('node:assert/strict');
const { existsSync, mkdtempSync, readFileSync } = require('node:fs');
const { rm } = require('node:fs/promises');
const { registerHooks } = require('node:module');
const { tmpdir } = require('node:os');
const { join, resolve } = require('node:path');
const { after, test } = require('node:test');
const { fileURLToPath } = require('node:url');
const ts = require('typescript');

const root = resolve(__dirname, '..');
const testData = mkdtempSync(join(tmpdir(), 'fuerza-norte-whatsapp-test-'));
const hooks = registerHooks({
  resolve(specifier, context, next) {
    if (specifier.startsWith('@/')) return next(join(root, specifier.slice(2) + '.ts'), context);
    if (specifier.startsWith('.') && context.parentURL?.endsWith('.ts') && !specifier.endsWith('.ts')) {
      const source = new URL(specifier + '.ts', context.parentURL);
      if (existsSync(source)) return next(fileURLToPath(source), context);
    }
    return next(specifier, context);
  },
  load(url, context, next) {
    if (!url.startsWith('file:') || !url.endsWith('.ts')) return next(url, context);
    return {
      format: 'commonjs',
      source: ts.transpileModule(readFileSync(fileURLToPath(url), 'utf8'), {
        compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, esModuleInterop: true },
      }).outputText,
      shortCircuit: true,
    };
  },
});

delete process.env.DATABASE_URL;
delete process.env.RENDER;
process.env.DEMO_DATA_DIR = testData;
process.env.STAFF_ADMIN_EMAIL = 'whatsapp-qa@example.test';
process.env.STAFF_ADMIN_PASSWORD = 'whatsapp-qa-password-2026';
process.env.WHATSAPP_ACCESS_TOKEN = 'local-whatsapp-test-token';
process.env.WHATSAPP_PHONE_NUMBER_ID = '123456789';
process.env.WHATSAPP_TEMPLATE_NAME = 'membership_renewal';
process.env.WHATSAPP_TEMPLATE_LANGUAGE = 'es_MX';
process.env.WHATSAPP_GRAPH_VERSION = 'v27.0';
process.env.WHATSAPP_JOB_SECRET = 'local-test-job-secret-0123456789012345';
process.env.APP_BASE_URL = 'https://fuerza-norte.example.test';

after(async () => {
  hooks.deregister();
  const database = await globalThis.matamorosDemoDatabase;
  await database?.close();
  assert.equal(resolve(testData, '..'), resolve(tmpdir()));
  await rm(testData, { recursive: true, force: true });
});

const { getDemoState } = require('../lib/domain.ts');
const { demoGymId, defaultBranchId } = require('../lib/branch-schema.ts');
const { createBranch } = require('../lib/branch-access.ts');
const { setRenewalPhone } = require('../lib/frontdesk-ops.ts');
const { memberFromToken } = require('../lib/member-access.ts');
const { transact } = require('../lib/storage.ts');
const { getWhatsappSettings, processWhatsappReminders, updateWhatsappSettings } = require('../lib/whatsapp.ts');
const sessionRoute = require('../app/api/staff/session/route.ts');
const jobRoute = require('../app/api/jobs/whatsapp/route.ts');
const settingsRoute = require('../app/api/staff/whatsapp/route.ts');

const origin = process.env.APP_BASE_URL;
const now = new Date('2032-11-16T16:00:00Z');
const due = '2032-11-18T06:00:00Z';
const mexico = '+528681234567';
const us = '+19565550123';

function request(path, options) {
  return new Request(origin + path, options);
}

test('scopes consent to a branch and number, and sends one reminder for each upcoming term', async () => {
  const blocked = await jobRoute.POST(request('/api/jobs/whatsapp', {
    method: 'POST', headers: { authorization: 'Bearer wrong' },
  }));
  assert.equal(blocked.status, 401);

  const { members } = await getDemoState();
  const response = await sessionRoute.POST(request('/api/staff/session', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: process.env.STAFF_ADMIN_EMAIL, password: process.env.STAFF_ADMIN_PASSWORD }),
  }));
  assert.equal(response.status, 200);
  const { staff } = await response.json();
  const cookie = response.headers.get('set-cookie').split(';')[0];
  const callSettings = (method, branch, input, query = '') => settingsRoute[method](request('/api/staff/whatsapp' + query, {
    method, headers: { cookie, 'x-gym-branch': branch, ...(input ? {'content-type':'application/json'} : {}) },
    body: input ? JSON.stringify(input) : undefined,
  }));

  assert.equal((await settingsRoute.GET(request('/api/staff/whatsapp'))).status, 401);
  const initial = await (await callSettings('GET', defaultBranchId)).json();
  assert.equal(initial.enabled, false);
  assert.equal(initial.configured, true);
  const other = await createBranch('Sucursal de prueba');
  const [first, second, third] = members;
  const profile = (branch, id) => callSettings('GET', branch, undefined, '?memberId=' + encodeURIComponent(id));
  assert.deepEqual(await (await profile(defaultBranchId, first.id)).json(), { phone: null, consented: false });

  await transact(async (db) => {
    await db.query('UPDATE demo_members SET approved = true, paid_through = $2 WHERE gym_id = $1 AND id = ANY($3::uuid[])',
      [demoGymId, due, [first.id, second.id, third.id]]);
    await db.query('UPDATE demo_members SET branch_id = $3 WHERE gym_id = $1 AND id = $2', [demoGymId, third.id, other.id]);
    await db.query('INSERT INTO demo_member_contacts (gym_id, member_id, phone) VALUES ($1,$2,$5),($1,$3,$6),($1,$4,$5)',
      [demoGymId, first.id, second.id, third.id, mexico, us]);
  });
  assert.equal((await callSettings('PATCH', defaultBranchId, { memberId: third.id, consented: true, phone: mexico, evidence: 'Ficha de alta' })).status, 404);
  assert.equal((await callSettings('PATCH', defaultBranchId, { memberId: first.id, consented: true, phone: us, evidence: 'Ficha de alta' })).status, 409);
  assert.equal((await callSettings('PATCH', defaultBranchId, { memberId: first.id, consented: true, phone: mexico, evidence: 'Ficha de alta' })).status, 200);
  assert.equal((await callSettings('PATCH', other.id, { memberId: third.id, consented: true, phone: mexico, evidence: 'Ficha de alta' })).status, 200);
  assert.deepEqual(await (await profile(defaultBranchId, first.id)).json(), { phone: mexico, consented: true });
  assert.equal((await profile(defaultBranchId, third.id)).status, 404);
  assert.equal((await profile(defaultBranchId, 'bad-id')).status, 400);
  assert.equal((await callSettings('PATCH', defaultBranchId, { enabled: true })).status, 200);
  await assert.rejects(updateWhatsappSettings(defaultBranchId, { ...staff, role: 'staff' }, { enabled: false }), { status: 403 });

  const messages = [];
  const transport = async (url, options) => {
    assert.equal(url, 'https://graph.facebook.com/v27.0/123456789/messages');
    messages.push(JSON.parse(options.body));
    return Response.json({ messages: [{ id: 'wamid.qa' }] });
  };
  const runs = await Promise.all([
    processWhatsappReminders({ now, transport }),
    processWhatsappReminders({ now, transport }),
  ]);
  assert.equal(runs.reduce((total, item) => total + item.accepted, 0), 1);
  assert.equal(messages.length, 1, 'disabled branch and unconsented member do not receive a message');
  assert.equal(messages[0].to, mexico.slice(1));
  assert.equal(messages[0].template.components[0].parameters[0].text, first.name);
  assert.equal(await memberFromToken(messages[0].template.components[1].parameters[0].text), first.id);
  assert.equal((await getWhatsappSettings(defaultBranchId)).recent[0].state, 'accepted');
  assert.equal((await processWhatsappReminders({ now, transport })).claimed, 0);

  // When a saved number changes, returning to its former value must not restore consent.
  await setRenewalPhone({ memberId: first.id, phone: us });
  await setRenewalPhone({ memberId: first.id, phone: mexico });
  assert.equal((await getWhatsappSettings(defaultBranchId)).contacts.find(({ id }) => id === first.id).consented, false);

  // Meta rate limits explicitly, so the job can later retry. Ambiguous send outcomes are never retried.
  assert.equal((await callSettings('PATCH', defaultBranchId, { memberId: second.id, consented: true, phone: us, evidence: 'Alta electrónica' })).status, 200);
  assert.equal((await processWhatsappReminders({ now, transport: async () => new Response(null, { status: 429 }) })).retry, 1);
  assert.equal((await processWhatsappReminders({ now, transport })).claimed, 0);
  const retryAt = new Date(now.getTime() + 6 * 60_000);
  assert.equal((await processWhatsappReminders({ now: retryAt, transport: async () => { throw new Error('fixture lost response'); } })).uncertain, 1);
  assert.equal((await processWhatsappReminders({ now: new Date(now.getTime() + 30 * 60_000), transport })).claimed, 0);
  assert.equal((await getWhatsappSettings(defaultBranchId)).recent.some((item) => item.state === 'uncertain'), true);
  assert.equal((await callSettings('PATCH', defaultBranchId, { memberId: second.id, consented: false })).status, 200);
});
