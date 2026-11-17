import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import { isIP } from 'node:net';
import { demoGymId as gym } from './branch-schema';
import { DemoError, recordProviderPayment } from './domain';
import { recordPaymentIssue } from './pilot-payments';
import { transact } from './storage';

const sandbox = 'https://sandbox-api.openpay.mx/v1/';
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const chargeId = /^[a-z0-9]{8,64}$/i;

export function speiConfig() {
  const merchant = process.env.OPENPAY_SANDBOX_MERCHANT_ID?.trim();
  const key = process.env.OPENPAY_SANDBOX_PRIVATE_KEY?.trim();
  const user = process.env.OPENPAY_WEBHOOK_USER?.trim();
  const password = process.env.OPENPAY_WEBHOOK_PASSWORD?.trim();
  if (!merchant || !/^[a-z0-9]{8,64}$/i.test(merchant) || !key || !/^sk_[a-z0-9_]{12,100}$/i.test(key)
    || !user || !/^[a-z0-9_.-]{3,80}$/i.test(user) || !password || password.length < 16 || password.length > 160) return null;
  return { merchant, key, user, password };
}

type Config = NonNullable<ReturnType<typeof speiConfig>>;

type Charge = {
  id?: string;
  order_id?: string;
  status?: string;
  method?: string;
  operation_type?: string;
  transaction_type?: string;
  amount?: number;
  currency?: string;
  payment_method?: { type?: string; clabe?: string; name?: string; bank?: string };
};

type BankDetails = { clabe: string; reference: string; bank: string };
export type SpeiInstructions = BankDetails & { amount: number; dueAt: string };

interface Order {
  id: string;
  member_id: string;
  amount: number;
  expected_paid_through: string | null;
  provider_charge_id: string | null;
  payment_instructions: BankDetails | null;
  expires_at: Date | string;
}

export function isSpeiMemberId(value: unknown): value is string {
  return typeof value === 'string' && uuid.test(value);
}

const basic = (user: string, password: string) => 'Basic ' + Buffer.from(`${user}:${password}`).toString('base64');

export function isSpeiWebhookAuthorized(request: Request, config: Config) {
  const header = request.headers.get('authorization');
  if (!header || header.length > 360 || !/^Basic [A-Za-z0-9+/=]+$/i.test(header)) return false;
  const hash = (value: string) => createHash('sha256').update(value).digest();
  return timingSafeEqual(hash(header.slice(6)), hash(basic(config.user, config.password).slice(6)));
}

async function openpay<T>(config: Config, path: string, body?: object, forwardedFor?: string): Promise<T> {
  const ip = forwardedFor?.split(',')[0]?.trim();
  try {
    const response = await fetch(sandbox + config.merchant + path, {
      method: body ? 'POST' : 'GET',
      body: body ? JSON.stringify(body) : undefined,
      headers: {
        Authorization: basic(config.key, ''),
        ...(body ? { 'Content-Type': 'application/json' } : {}),
        ...(ip && isIP(ip) ? { 'X-Forwarded-For': ip } : {}),
      },
      redirect: 'error',
      cache: 'no-store',
      signal: AbortSignal.timeout(7000),
    });
    if (response.ok) return await response.json() as T;
  } catch {
    // Keep provider response contents out of the browser and app logs.
  }
  throw new DemoError('Openpay de prueba no respondió. Inténtalo de nuevo.', 503);
}

function priceInCents(amount: number | undefined) {
  if (typeof amount !== 'number' || amount <= 0) return null;
  const cents = Math.round(amount * 100);
  return Number.isSafeInteger(cents) && Math.abs(cents - amount * 100) < 0.00001 ? cents : null;
}

function matchesOrder(charge: Charge, orderId: string) {
  return charge.order_id === orderId && typeof charge.id === 'string' && chargeId.test(charge.id)
    && charge.method === 'bank_account' && charge.operation_type === 'in' && charge.transaction_type === 'charge'
    && charge.currency === 'MXN';
}

function readBankDetails(charge: Charge): BankDetails | null {
  const details = charge.payment_method;
  return details?.type === 'bank_transfer' && typeof details.clabe === 'string' && /^\d{18}$/.test(details.clabe)
    && typeof details.name === 'string' && /^[a-z0-9]{1,40}$/i.test(details.name)
    && typeof details.bank === 'string' && details.bank.trim().length > 0 && details.bank.length <= 90
    ? { clabe: details.clabe, reference: details.name, bank: details.bank.trim() } : null;
}

export async function createSpeiInstructions(config: Config, memberId: string, branchId: string, forwardedFor?: string) {
  const { order, retry } = await transact(async (db) => {
    await db.query('SELECT id FROM demo_gyms WHERE id = $1 FOR UPDATE', [gym]);
    const [member] = await db.query<{ approved: boolean; enrolled: boolean; price: number; paid_through: Date | string | null }>(`
      SELECT m.approved, m.enrolled, g.price, m.paid_through
      FROM demo_members m JOIN demo_gyms g ON g.id = m.gym_id
      WHERE m.gym_id = $1 AND m.branch_id = $2 AND m.id = $3`, [gym, branchId, memberId]);
    if (!member) throw new DemoError('Socio no disponible en esta sucursal.', 404);
    if (!member.approved || !member.enrolled) throw new DemoError('Recepción debe registrar tu huella antes del pago.', 409);
    const previousExpiry = member.paid_through === null ? null : new Date(member.paid_through).toISOString();
    const [pending] = await db.query<Order & { creating: boolean }>(`
      SELECT *, creating_until > CURRENT_TIMESTAMP AS creating FROM demo_spei_orders
      WHERE gym_id = $1 AND branch_id = $2 AND member_id = $3 AND merchant_id = $4
        AND amount = $5 AND expected_paid_through IS NOT DISTINCT FROM $6::text
        AND expires_at > CURRENT_TIMESTAMP
      ORDER BY expires_at DESC LIMIT 1`, [gym, branchId, memberId, config.merchant, member.price, previousExpiry]);
    if (pending) {
      if (pending.payment_instructions) return { order: pending, retry: false };
      if (pending.creating) throw new DemoError('La referencia se está preparando. Inténtalo en unos segundos.', 409);
      await db.query("UPDATE demo_spei_orders SET creating_until = CURRENT_TIMESTAMP + INTERVAL '20 seconds' WHERE id = $1", [pending.id]);
      return { order: pending, retry: true };
    }
    const [order] = await db.query<Order>(`
      INSERT INTO demo_spei_orders
        (id, gym_id, branch_id, member_id, merchant_id, amount, expected_paid_through, expires_at, creating_until)
      VALUES ($1, $2, $3, $4, $5, $6, $7, CURRENT_TIMESTAMP + INTERVAL '2 days', CURRENT_TIMESTAMP + INTERVAL '20 seconds')
      RETURNING *`, [randomUUID(), gym, branchId, memberId, config.merchant, member.price, previousExpiry]);
    return { order, retry: false };
  });

  const dueAt = new Date(order.expires_at).toISOString();
  if (order.payment_instructions) return { ...order.payment_instructions, amount: order.amount, dueAt };

  // Recover the identical order if the provider accepted a previous POST whose response was lost.
  const existing = retry ? await openpay<Charge[]>(config, `/charges?order_id=${order.id}&limit=2`) : [];
  if (!Array.isArray(existing)) throw new DemoError('Openpay devolvió una respuesta inesperada.', 502);
  const charge = existing.find((item) => item?.order_id === order.id) ?? await openpay<Charge>(config, '/charges', {
    method: 'bank_account', amount: order.amount / 100, currency: 'MXN', description: 'Renovación de membresía',
    order_id: order.id, due_date: dueAt,
  }, forwardedFor);
  if (!charge || !matchesOrder(charge, order.id) || priceInCents(charge.amount) !== order.amount) {
    throw new DemoError('Openpay devolvió una respuesta inesperada.', 502);
  }
  if (charge.status === 'completed') {
    await reconcileSpeiPayment(config, order.id, charge.id);
    throw new DemoError('La transferencia ya se confirmó. Actualiza tu membresía.', 409);
  }
  const details = charge.status === 'in_progress' && readBankDetails(charge);
  if (!details) throw new DemoError('No se pudo generar la referencia SPEI.', 502);
  const [saved] = await transact((db) => db.query(`
    UPDATE demo_spei_orders SET payment_instructions = $2::jsonb, provider_charge_id = $3
    WHERE id = $1 AND (provider_charge_id IS NULL OR provider_charge_id = $3) RETURNING id`,
  [order.id, JSON.stringify(details), charge.id]));
  if (!saved) throw new DemoError('No se pudo guardar la referencia SPEI.', 409);
  return { ...details, amount: order.amount, dueAt };
}

export async function reconcileSpeiPayment(config: Config, orderId: unknown, providerId: unknown) {
  if (!isSpeiMemberId(orderId) || typeof providerId !== 'string' || !chargeId.test(providerId)) return 'ignored';
  const [order] = await transact((db) => db.query<Order>(`
    SELECT o.* FROM demo_spei_orders o
    JOIN demo_members m ON m.gym_id = o.gym_id AND m.branch_id = o.branch_id AND m.id = o.member_id
    WHERE o.id = $1 AND o.gym_id = $2 AND o.merchant_id = $3`, [orderId, gym, config.merchant]));
  if (!order || (order.provider_charge_id !== null && order.provider_charge_id !== providerId)) return 'ignored';
  const charge = await openpay<Charge>(config, '/charges/' + providerId);
  if (!charge || !matchesOrder(charge, order.id) || charge.id !== providerId || charge.status !== 'completed') return 'ignored';

  const providerReference = 'openpay:spei:' + config.merchant + ':' + providerId;
  const amount = priceInCents(charge.amount);
  if (amount === null) return 'ignored';
  const review = async () => {
    await recordPaymentIssue({ id: providerReference + ':amount', memberId: order.member_id, kind: 'unapplied', amount,
      detail: 'Openpay confirmó un SPEI con un importe distinto al de la membresía.' });
    return 'review';
  };
  if (amount !== order.amount) return review();
  try {
    const result = await recordProviderPayment({ memberId: order.member_id, expectedPaidThrough: order.expected_paid_through,
      amount, provider: 'spei', providerReference });
    if ('ignored' in result) return 'ignored';
    return result.applied ? 'confirmed' : 'review';
  } catch (error) {
    // The price or eligibility may change after a reference has already been issued.
    if (error instanceof DemoError && error.status === 409) return review();
    throw error;
  }
}

export async function saveSpeiWebhookCode(config: Config, value: unknown) {
  if (typeof value !== 'string' || !/^[a-z0-9]{4,64}$/i.test(value)) return;
  await transact((db) => db.query(`
    INSERT INTO demo_spei_webhook_setup (merchant_id, code, expires_at)
    VALUES ($1, $2, CURRENT_TIMESTAMP + INTERVAL '15 minutes')
    ON CONFLICT (merchant_id) DO UPDATE SET code = EXCLUDED.code, expires_at = EXCLUDED.expires_at`, [config.merchant, value]));
}

export async function getSpeiWebhookCode(config: Config) {
  const [setup] = await transact((db) => db.query<{ code: string }>(`
    SELECT code FROM demo_spei_webhook_setup WHERE merchant_id = $1 AND expires_at > CURRENT_TIMESTAMP`, [config.merchant]));
  return setup?.code ?? null;
}
