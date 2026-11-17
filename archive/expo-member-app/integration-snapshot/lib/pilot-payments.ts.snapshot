import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { DemoError, recordProviderPayment } from './domain';
import { transact, type DatabaseSession } from './storage';

import { defaultBranchId } from './branch-schema';

const gym = 'matamoros-demo';
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const paymentIdFormat = /^\d{1,24}$/;
const mercadoPagoApi = 'https://api.mercadopago.com';

export function mercadoPagoConfig() {
  const token = process.env.MERCADOPAGO_TEST_ACCESS_TOKEN?.trim();
  const sellerId = process.env.MERCADOPAGO_TEST_SELLER_ID?.trim();
  const webhookSecret = process.env.MERCADOPAGO_WEBHOOK_SECRET?.trim();
  const base = process.env.APP_BASE_URL || process.env.RENDER_EXTERNAL_URL;
  if (!token || !/^(APP_USR|TEST)-[A-Za-z0-9_-]{8,}$/.test(token)
    || !sellerId || !paymentIdFormat.test(sellerId) || !webhookSecret || !base) return null;
  try {
    const site = new URL(base);
    if (site.protocol !== 'https:' || site.username || site.password) return null;
    return { token, sellerId, webhookSecret, origin: site.origin };
  } catch {
    return null;
  }
}

type MercadoPagoConfig = NonNullable<ReturnType<typeof mercadoPagoConfig>>;
type PaymentResponse = {
  id?: string | number;
  collector_id?: string | number;
  live_mode?: boolean;
  currency_id?: string;
  external_reference?: string;
  status?: string;
  transaction_amount?: number;
  transaction_amount_refunded?: number;
};

async function mercadoPagoRequest<T>(config: MercadoPagoConfig, path: string, body?: object): Promise<T> {
  const response = await fetch(mercadoPagoApi + path, {
    method: body ? 'POST' : 'GET',
    body: body ? JSON.stringify(body) : undefined,
    headers: {
      Authorization: 'Bearer ' + config.token,
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    redirect: 'error',
    cache: 'no-store',
    signal: AbortSignal.timeout(7000),
  });
  if (!response.ok) throw new Error('Mercado Pago API returned ' + response.status);
  return await response.json() as T;
}

interface PaymentAttempt {
  id: string;
  member_id: string;
  expected_paid_through: string | null;
  amount: number;
  collector_id: string;
  checkout_url: string | null;
  member_portal: boolean;
  mobile_return: boolean;
}

export async function getMercadoPagoAttempt(attemptId: string) {
  if (!uuid.test(attemptId)) return undefined;
  const [attempt] = await transact((db) => db.query<PaymentAttempt>(
    'SELECT id, member_id, expected_paid_through, amount, collector_id, checkout_url, member_portal, mobile_return '
    + 'FROM demo_payment_attempts WHERE gym_id = $1 AND id = $2', [gym, attemptId],
  ));
  return attempt;
}

export async function createMercadoPagoCheckout(
  config: MercadoPagoConfig,
  memberId: string,
  amount: number,
  expectedPaidThrough: string | null,
  memberPortal: boolean,
  mobileReturn = false,
) {
  const seller = await mercadoPagoRequest<{ id?: string | number; site_id?: string; tags?: string[] }>(config, '/users/me');
  if (String(seller.id) !== config.sellerId || seller.site_id !== 'MLM'
    || !Array.isArray(seller.tags) || !seller.tags.includes('test_user')) {
    throw new DemoError('Mercado Pago requiere un vendedor de prueba de México.', 503);
  }

  const expires = new Date(Date.now() + 30 * 60 * 1000);
  const { attempt, created } = await transact(async (db) => {
    await db.query('SELECT id FROM demo_gyms WHERE id = $1 FOR UPDATE', [gym]);
    const [pending] = await db.query<PaymentAttempt>(
      'SELECT id, member_id, expected_paid_through, amount, collector_id, checkout_url, member_portal, mobile_return '
      + 'FROM demo_payment_attempts WHERE gym_id = $1 AND member_id = $2 '
      + 'AND expected_paid_through IS NOT DISTINCT FROM $3::text AND amount = $4 '
      + 'AND collector_id = $5 AND member_portal = $6 AND expires_at > CURRENT_TIMESTAMP '
      + 'ORDER BY expires_at DESC LIMIT 1',
      [gym, memberId, expectedPaidThrough, amount, config.sellerId, memberPortal],
    );
    if (pending) {
      if (pending.mobile_return !== mobileReturn) {
        throw new DemoError('Ya tienes un enlace de pago abierto en otro dispositivo. Termina ese pago o espera a que venza.', 409);
      }
      return { attempt: pending, created: false };
    }
    const [attempt] = await db.query<PaymentAttempt>(
      'INSERT INTO demo_payment_attempts '
      + '(id, gym_id, member_id, expected_paid_through, amount, collector_id, expires_at, member_portal, mobile_return) '
      + 'VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *',
      [randomUUID(), gym, memberId, expectedPaidThrough, amount, config.sellerId, expires.toISOString(), memberPortal, mobileReturn],
    );
    return { attempt, created: true };
  });
  if (attempt.checkout_url) return attempt.checkout_url;
  if (!created) throw new DemoError('Hay un enlace de Mercado Pago en preparación. Inténtalo de nuevo.', 409);

  try {
    const returnUrl = new URL(mobileReturn ? '/member/payment-return' : '/api/mercadopago/return', config.origin);
    if (!mobileReturn) returnUrl.searchParams.set('attempt', attempt.id);
    const backUrl = returnUrl.toString();
    const preference = await mercadoPagoRequest<{ init_point?: string; collector_id?: string | number }>(config, '/checkout/preferences', {
      external_reference: attempt.id,
      items: [{ id: 'monthly-membership', title: 'Renovación de membresía', quantity: 1, unit_price: amount / 100, currency_id: 'MXN' }],
      back_urls: { success: backUrl, pending: backUrl, failure: backUrl },
      auto_return: 'approved',
      expires: true,
      expiration_date_to: expires.toISOString(),
    });
    if (String(preference.collector_id) !== config.sellerId || !preference.init_point) throw new Error('Unexpected checkout response');
    const checkoutUrl = new URL(preference.init_point);
    const knownHosts = ['mercadopago.com.mx', 'www.mercadopago.com.mx', 'mercadopago.com', 'www.mercadopago.com'];
    if (checkoutUrl.protocol !== 'https:' || checkoutUrl.username || checkoutUrl.password || checkoutUrl.port
      || !knownHosts.includes(checkoutUrl.hostname)) throw new Error('Unexpected checkout URL');
    await transact((db) => db.query('UPDATE demo_payment_attempts SET checkout_url = $3 WHERE gym_id = $1 AND id = $2',
      [gym, attempt.id, checkoutUrl.toString()]));
    return checkoutUrl.toString();
  } catch (error) {
    await transact((db) => db.query('UPDATE demo_payment_attempts SET expires_at = CURRENT_TIMESTAMP WHERE gym_id = $1 AND id = $2', [gym, attempt.id]));
    throw error;
  }
}

export function signedMercadoPagoPaymentId(request: Request, secret: string, now = Date.now()) {
  const params = new URL(request.url).searchParams;
  const topic = params.get('type');
  if (topic && topic !== 'payment') return null;
  const paymentId = params.get('data.id');
  const requestId = request.headers.get('x-request-id');
  const pieces = new Map(request.headers.get('x-signature')?.split(',').map((entry) => {
    const [key, value] = entry.split('=');
    return [key.trim(), value?.trim()];
  }));
  const timestamp = pieces.get('ts');
  const signature = pieces.get('v1');
  if (!paymentId || !paymentIdFormat.test(paymentId) || !requestId || !/^[\w.-]{1,200}$/.test(requestId)
    || !timestamp || !/^\d{10}(?:\d{3})?$/.test(timestamp)
    || !signature || !/^[a-f0-9]{64}$/i.test(signature)) return null;
  const eventTime = Number(timestamp) * (timestamp.length === 10 ? 1000 : 1);
  if (Math.abs(now - eventTime) > 10 * 60 * 1000) return null;
  const manifest = 'id:' + paymentId + ';request-id:' + requestId + ';ts:' + timestamp + ';';
  const expected = createHmac('sha256', secret).update(manifest).digest();
  return timingSafeEqual(expected, Buffer.from(signature, 'hex')) ? paymentId : null;
}

function cents(value: number | undefined) {
  if (typeof value !== 'number' || value < 0) return null;
  const rounded = Math.round(value * 100);
  return Number.isSafeInteger(rounded) && Math.abs(value * 100 - rounded) < 0.00001 ? rounded : null;
}

export async function reconcileMercadoPagoPayment(config: MercadoPagoConfig, paymentId: string, expectedAttemptId?: string) {
  if (!paymentIdFormat.test(paymentId)) return 'ignored';
  const payment = await mercadoPagoRequest<PaymentResponse>(config, '/v1/payments/' + paymentId);
  if (String(payment.id) !== paymentId || String(payment.collector_id) !== config.sellerId
    || payment.live_mode !== false || payment.currency_id !== 'MXN'
    || !payment.external_reference || (expectedAttemptId && payment.external_reference !== expectedAttemptId)) return 'ignored';
  const attempt = await getMercadoPagoAttempt(payment.external_reference);
  if (!attempt || attempt.collector_id !== config.sellerId) return 'ignored';

  const amount = cents(payment.transaction_amount);
  const id = 'mercadopago:payment:' + paymentId;
  if (amount !== attempt.amount) {
    if (amount && payment.status === 'approved') {
      await recordPaymentIssue({
        id: id + ':amount', memberId: attempt.member_id, kind: 'unapplied', amount,
        detail: 'Mercado Pago aprobó un importe distinto al de la renovación.',
      });
      return 'review';
    }
    return 'review';
  }
  const refunded = cents(payment.transaction_amount_refunded);
  if ((refunded && refunded > 0) || payment.status === 'refunded' || payment.status === 'charged_back') {
    const dispute = payment.status === 'charged_back';
    await recordPaymentIssue({
      id: id + (dispute ? ':dispute' : ':refund'), memberId: attempt.member_id,
      kind: dispute ? 'dispute' : 'refund', amount: dispute ? amount : refunded || amount,
      detail: dispute ? 'Mercado Pago registró un contracargo.' : 'Mercado Pago registró una devolución.',
    });
    return 'ignored';
  }
  if (payment.status === 'rejected' || payment.status === 'cancelled') {
    await recordPaymentIssue({
      id: id + ':failed', memberId: attempt.member_id, kind: 'failed', amount,
      detail: 'Mercado Pago rechazó o canceló el cobro.',
    });
    return 'rejected';
  }
  if (payment.status !== 'approved') return 'pending';
  const settlement = await recordProviderPayment({
    memberId: attempt.member_id, provider: 'mercadopago', providerReference: id, amount,
    expectedPaidThrough: attempt.expected_paid_through,
  });
  if ('ignored' in settlement) return 'ignored';
  return settlement.applied ? 'confirmed' : 'review';
}

type IssueKind = 'failed' | 'refund' | 'dispute' | 'unapplied';

export async function findMemberForStripePayment(paymentIntentId: string) {
  const [payment] = await transact((db) => db.query<{ member_id: string }>(
    'SELECT member_id FROM demo_payments WHERE gym_id = $1 AND provider_reference = $2',
    [gym, 'stripe:payment_intent:' + paymentIntentId],
  ));
  return payment?.member_id;
}

export async function recordPaymentIssue(issue: {
  id: string;
  memberId: string;
  skipIfPaymentReference?: string;
  kind: IssueKind;
  amount: number;
  detail: string;
  createdAt?: Date;
}, session?: DatabaseSession) {
  if (!Number.isSafeInteger(issue.amount) || issue.amount <= 0 || issue.amount > 2_147_483_647) return;
  if (!uuid.test(issue.memberId)) return;
  const insert = async (db: DatabaseSession) => {
    await db.query('SELECT id FROM demo_gyms WHERE id = $1 FOR UPDATE', [gym]);
    await db.query(
      'INSERT INTO demo_payment_issues (gym_id,id,kind,member_id,amount,created_at,detail) '
      + 'SELECT $1,$2,$3,m.id,$5,$6,$7 FROM demo_members m WHERE m.gym_id = $1 '
      + 'AND m.id = $4 AND NOT EXISTS (SELECT 1 FROM demo_payments p WHERE p.gym_id = $1 AND p.provider_reference = $8) '
      + 'ON CONFLICT (gym_id,id) DO UPDATE SET amount = EXCLUDED.amount, created_at = EXCLUDED.created_at, '
      + 'detail = EXCLUDED.detail, resolved = false WHERE demo_payment_issues.kind <> \'failed\' '
      + 'AND demo_payment_issues.amount < EXCLUDED.amount',
      [gym, issue.id, issue.kind, issue.memberId, issue.amount, (issue.createdAt ?? new Date()).toISOString(), issue.detail,
        issue.skipIfPaymentReference ?? null],
    );
  };
  await (session ? insert(session) : transact(insert));
}

export async function getPaymentIssues(branchId = defaultBranchId) {
  return transact((db) => db.query<{
    id: string; kind: IssueKind; memberName: string; amount: number; createdAt: Date | string; detail: string; resolved: boolean;
  }>(
    'SELECT i.id,i.kind,m.name AS "memberName",i.amount,i.created_at AS "createdAt",i.detail,i.resolved '
    + 'FROM demo_payment_issues i JOIN demo_members m ON m.gym_id = i.gym_id AND m.id = i.member_id WHERE i.gym_id = $1 AND m.branch_id = $2 '
    + 'UNION ALL '
    + 'SELECT \'unapplied:\' || p.id,\'unapplied\',m.name,p.amount,p.created_at,'
    + '\'El cobro se registró sin ampliar la vigencia. Revisa el periodo o si ya se cobró por otro medio.\',r.payment_id IS NOT NULL '
    + 'FROM demo_payments p JOIN demo_members m ON m.gym_id = p.gym_id AND m.id = p.member_id '
    + 'LEFT JOIN demo_payment_issue_reviews r ON r.gym_id = p.gym_id AND r.payment_id = p.id '
    + 'WHERE p.gym_id = $1 AND p.branch_id = $2 AND NOT p.applied ORDER BY "createdAt" DESC LIMIT 200', [gym, branchId],
  ));
}

export async function resolvePaymentIssue(id: string, branchId = defaultBranchId) {
  return transact(async (db) => {
    if (id.startsWith('unapplied:')) {
      const paymentId = id.slice('unapplied:'.length);
      if (!uuid.test(paymentId)) return false;
      const rows = await db.query<{ payment_id: string }>(
        'INSERT INTO demo_payment_issue_reviews (gym_id,payment_id) '
        + 'SELECT gym_id,id FROM demo_payments WHERE gym_id = $1 AND id = $2 AND branch_id = $3 AND NOT applied '
        + 'ON CONFLICT (gym_id,payment_id) DO UPDATE SET payment_id = EXCLUDED.payment_id RETURNING payment_id',
        [gym, paymentId, branchId],
      );
      return rows.length > 0;
    }
    const rows = await db.query('UPDATE demo_payment_issues i SET resolved = true WHERE i.gym_id = $1 AND i.id = $2 AND EXISTS (SELECT 1 FROM demo_members m WHERE m.gym_id = i.gym_id AND m.id = i.member_id AND m.branch_id = $3) RETURNING i.id', [gym, id, branchId]);
    return rows.length > 0;
  });
}
