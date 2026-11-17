const assert = require('node:assert/strict');
const { createHmac } = require('node:crypto');
const { readFileSync } = require('node:fs');

const approvalFile = process.env.GYM_TEST_DESK_APPROVAL_FILE;
assert.ok(approvalFile, 'Set GYM_TEST_DESK_APPROVAL_FILE to a scratch file (waiting or all).');

const originalFetch = globalThis.fetch;
const pointOrders = new Map();
const clipPayments = new Map();
const pointSeller = '631920042';
const fixtureOrderId = (reference) => 'ORD' + reference.replaceAll('-', '').toUpperCase();

function approved(id) {
  const mode = readFileSync(approvalFile, 'utf8').trim();
  return mode === 'all' || mode === id;
}

function missing() {
  return Response.json({ error: 'not_found' }, { status: 404 });
}

async function mockPoint(url, request) {
  assert.match(request.headers.get('authorization') ?? '', /^Bearer (?:TEST|APP_USR)-gym-local-fixture$/);
  if (url.pathname === '/users/me') {
    return Response.json({ id: pointSeller, site_id: 'MLM', tags: ['test_user'] });
  }
  if (request.method === 'POST' && url.pathname === '/v1/orders') {
    const order = await request.json();
    assert.equal(order.type, 'point');
    assert.equal(order.config.point.terminal_id, 'NEWLAND_N950__SBX0000001');
    assert.match(order.external_reference, /^[0-9a-f-]{36}$/);
    assert.ok(request.headers.get('x-idempotency-key'));
    const id = fixtureOrderId(order.external_reference);
    pointOrders.set(id, order);
    return Response.json(pointOrder(id, order, false), { status: 201 });
  }
  const id = url.pathname.match(/^\/v1\/orders\/(ORD[A-Z0-9]+)$/)?.[1];
  if (request.method === 'GET' && id) {
    const order = pointOrders.get(id);
    return order ? Response.json(pointOrder(id, order, approved(id))) : missing();
  }
  throw new Error('Unexpected Mercado Pago fixture request: ' + request.method + ' ' + url.pathname);
}

function pointOrder(id, order, paid) {
  const amount = order.transactions.payments[0].amount;
  const status = paid ? 'processed' : 'created';
  const detail = paid ? 'accredited' : 'created';
  return {
    id, type: 'point', external_reference: order.external_reference, user_id: pointSeller,
    country_code: 'MEX', currency: 'MXN', config: order.config, status, status_detail: detail,
    ...(paid && { total_paid_amount: amount }),
    transactions: {
      payments: [{
        id: 'PAY' + id.slice(3), status, status_detail: detail, amount,
        ...(paid && { paid_amount: amount }),
      }],
    },
  };
}

async function mockClip(url, request) {
  assert.equal(request.headers.get('authorization'), 'Basic ' + Buffer.from('fixture-clip-key:fixture-clip-secret').toString('base64'));
  if (request.method === 'POST' && url.pathname === '/f2f/pinpad/v1/payment') {
    const payment = await request.json();
    assert.match(payment.reference, /^[0-9a-f-]{36}$/);
    assert.equal(payment.serial_number_pos, 'P8220724000042');
    assert.equal(payment.preferences.is_tip_enabled, false);
    assert.equal(payment.preferences.is_split_payment_enabled, false);
    const callback = new URL(payment.webhook_url);
    assert.equal(callback.pathname, '/api/clip/webhook');
    assert.equal(callback.searchParams.get('attempt'), payment.reference);
    const key = createHmac('sha256', 'desk-terminal-clip-fixture-secret-long').update('clip-pinpad:' + payment.reference).digest('hex');
    assert.equal(callback.searchParams.get('key'), key);
    const id = 'pinpad-' + payment.reference;
    assert.equal(clipPayments.has(id), false, 'Clip does not provide request idempotency');
    clipPayments.set(id, payment);
    return Response.json({
      pinpad_request_id: id, reference: payment.reference, amount: String(payment.amount),
      serial_number_pos: payment.serial_number_pos,
    });
  }
  if (request.method === 'GET' && url.pathname === '/f2f/pinpad/v1/payment') {
    const id = url.searchParams.get('pinpadRequestId');
    const payment = clipPayments.get(id);
    if (!payment) return missing();
    const paid = approved(id);
    return Response.json({
      pinpad_request_id: id, reference: payment.reference, amount: String(payment.amount),
      amount_paid: paid ? String(payment.amount) : '0.00', tip_amount: '0.00',
      serial_number_pos: payment.serial_number_pos,
      status: paid ? 'COMPLETED' : 'PENDING',
      ...(paid && {
        detail: { results: [{
          id: id.slice(7), transaction_id: id.slice(7), type: 'pos', status: 'approved',
          amount: Number(payment.amount), paid_amount: Number(payment.amount), amount_refunded: 0,
          currency: 'MXN', device: { id: payment.serial_number_pos },
        }] },
      }),
    });
  }
  throw new Error('Unexpected Clip fixture request: ' + request.method + ' ' + url.pathname);
}

globalThis.fetch = async (input, init) => {
  const url = new URL(input instanceof Request ? input.url : input);
  if (['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)) return originalFetch(input, init);
  const request = new Request(input, init);
  if (url.origin === 'https://api.mercadopago.com') return mockPoint(url, request);
  if (url.origin === 'https://api.payclip.io') return mockClip(url, request);
  throw new Error('Blocked outbound request from desk terminal fixture: ' + url.hostname);
};
