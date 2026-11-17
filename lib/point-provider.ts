import { createHmac, timingSafeEqual } from 'node:crypto';
import { defaultBranchId } from './branch-schema';
import { DemoError } from './domain';

const api = 'https://api.mercadopago.com';
const numericId = /^\d{1,24}$/;
const terminalId = /^[A-Za-z0-9][A-Za-z0-9_-]{2,63}$/;
const orderId = /^ORD[A-Z0-9]{16,64}$/;

export function pointConfig() {
  const live = process.env.MERCADOPAGO_POINT_LIVE_ENABLED === 'true';
  const token = (live ? process.env.MERCADOPAGO_POINT_LIVE_ACCESS_TOKEN : process.env.MERCADOPAGO_POINT_TEST_ACCESS_TOKEN)?.trim();
  const sellerId = (live ? process.env.MERCADOPAGO_POINT_LIVE_SELLER_ID : process.env.MERCADOPAGO_POINT_TEST_SELLER_ID)?.trim();
  const terminal = process.env.MERCADOPAGO_POINT_TERMINAL_ID?.trim();
  const branchId = process.env.MERCADOPAGO_POINT_BRANCH_ID?.trim() || defaultBranchId;
  const webhookSecret = process.env.MERCADOPAGO_POINT_WEBHOOK_SECRET?.trim() || undefined;
  if (!token || !(live ? /^APP_USR-[\w-]{8,}$/ : /^(APP_USR|TEST)-[\w-]{8,}$/).test(token)
    || !sellerId || !numericId.test(sellerId) || !terminal || !terminalId.test(terminal)) return null;
  return { live, token, sellerId, terminal, branchId, webhookSecret };
}

export type PointConfig = NonNullable<ReturnType<typeof pointConfig>>;

type PointPayment = {
  id?: string;
  amount?: string;
  paid_amount?: string;
  refunded_amount?: string;
  status?: string;
  status_detail?: string;
};

export type PointOrder = {
  id: string;
  user_id?: number | string;
  type?: string;
  external_reference?: string;
  status?: string;
  status_detail?: string;
  processing_mode?: string;
  live_mode?: boolean;
  currency?: string;
  country_code?: string;
  total_paid_amount?: string;
  config?: { point?: { terminal_id?: string } };
  transactions?: { payments?: PointPayment[] };
};

export function isPointOrderId(value: unknown): value is string {
  return typeof value === 'string' && orderId.test(value);
}

export function pointPayment(order: PointOrder | null | undefined) {
  const payments = order?.transactions?.payments;
  if (!Array.isArray(payments) || payments.length !== 1) return;
  const payment = payments[0];
  if (!payment || typeof payment.id !== 'string' || !/^PAY[A-Z0-9]{16,64}$/.test(payment.id)) return;
  return { ...payment, id: payment.id };
}

export function pointAmount(value: string | undefined) {
  if (typeof value !== 'string' || !/^\d{1,10}(?:\.\d{1,2})?$/.test(value)) return null;
  const [whole, fraction = ''] = value.split('.');
  return Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
}

export function pointOrderIdentity(config: PointConfig, order: PointOrder) {
  return order && isPointOrderId(order.id) && order.type === 'point' && String(order.user_id) === config.sellerId
    && order.currency === 'MXN' && order.country_code === 'MEX'
    && order.config?.point?.terminal_id === config.terminal
    && (order.processing_mode === undefined || order.processing_mode === 'automatic')
    && (order.live_mode === undefined || order.live_mode === config.live);
}

export class PointRequestError extends DemoError {
  constructor(public readonly upstreamStatus?: number, public readonly upstreamCode?: string) {
    super('Mercado Pago Point no respondió como se esperaba. Verifica el estado antes de volver a cobrar.', 503);
  }
}

export async function pointRequest<T>(config: PointConfig, path: string, order?: { id: string; amount: number }): Promise<T> {
  const headers = new Headers({ Authorization: 'Bearer ' + config.token });
  if (order) {
    headers.set('Content-Type', 'application/json');
    headers.set('X-Idempotency-Key', order.id);
  }
  try {
    const response = await fetch(api + path, {
      method: order ? 'POST' : 'GET',
      body: order ? JSON.stringify({
        type: 'point',
        external_reference: order.id,
        expiration_time: 'PT5M',
        transactions: { payments: [{ amount: (order.amount / 100).toFixed(2) }] },
        config: { point: { terminal_id: config.terminal } },
        description: 'Renovación de membresía',
      }) : undefined,
      headers,
      redirect: 'error',
      cache: 'no-store',
      signal: AbortSignal.timeout(6500),
    });
    if (response.ok) return await response.json() as T;
    const body = await response.json().catch(() => null) as { errors?: { code?: string }[] } | null;
    throw new PointRequestError(response.status, body?.errors?.[0]?.code);
  } catch (error) {
    if (error instanceof PointRequestError) throw error;
    throw new PointRequestError();
  }
}

export async function verifyPointSeller(config: PointConfig) {
  const seller = await pointRequest<{ id?: number | string; site_id?: string; tags?: string[] }>(config, '/users/me');
  if (String(seller?.id) !== config.sellerId || seller.site_id !== 'MLM' || !Array.isArray(seller.tags)
    || seller.tags.includes('test_user') === config.live) {
    throw new DemoError('La cuenta de Mercado Pago Point no coincide con el modo y vendedor configurados.', 503);
  }
}

export function signedPointOrderId(request: Request, secret: string, now = Date.now()) {
  const query = new URL(request.url).searchParams;
  const ids = query.getAll('data.id');
  const id = ids[0];
  const type = query.get('type');
  const requestId = request.headers.get('x-request-id');
  const signature = request.headers.get('x-signature') ?? '';
  if (ids.length !== 1 || !isPointOrderId(id) || (type !== null && type !== 'order')
    || !requestId || !/^[\w.-]{1,200}$/.test(requestId) || signature.length > 256) return null;
  const parts = new URLSearchParams(signature.split(',').map((part) => part.trim()).join('&'));
  const timestamp = parts.get('ts');
  const digest = parts.get('v1');
  if (parts.getAll('ts').length !== 1 || parts.getAll('v1').length !== 1
    || !timestamp || !/^\d{10}(?:\d{3})?$/.test(timestamp) || !digest || !/^[a-f0-9]{64}$/i.test(digest)) return null;
  const millis = Number(timestamp) * (timestamp.length === 10 ? 1000 : 1);
  if (Math.abs(now - millis) > 5 * 60_000) return null;
  const manifest = 'id:' + id + ';request-id:' + requestId + ';ts:' + timestamp + ';';
  return timingSafeEqual(createHmac('sha256', secret).update(manifest).digest(), Buffer.from(digest, 'hex')) ? id : null;
}
