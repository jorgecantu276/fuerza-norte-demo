import { randomUUID } from 'node:crypto';
import { demoGymId as gym } from './branch-schema';
import { claimDeskTerminal, releaseDeskTerminal } from './desk-terminal';
import { DemoError, recordProviderPayment } from './domain';
import { recordPaymentIssue } from './pilot-payments';
import {
  isPointOrderId, pointAmount, pointOrderIdentity, pointPayment, pointRequest, PointRequestError, verifyPointSeller,
  type PointConfig, type PointOrder,
} from './point-provider';
import { transact, type DatabaseSession } from './storage';

type Status = 'pending' | 'paid' | 'review' | 'failed' | 'cancelled';

interface Attempt {
  id: string;
  branch_id: string;
  member_id: string;
  amount: number;
  expected_paid_through: string | null;
  provider_order_id: string | null;
  provider_payment_id: string | null;
  status: Status;
  requires_terminal: boolean;
}

export function isPointCheckoutId(value: unknown): value is string {
  return typeof value === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value);
}

function checkout(attempt: Attempt) {
  const { id, amount, status } = attempt;
  return { id, amount, status, ...(attempt.requires_terminal ? { requiresTerminal: true } : {}) };
}

function claim(attempt: Attempt) {
  return { branchId: attempt.branch_id, memberId: attempt.member_id, provider: 'mercadopago_point' as const, attemptId: attempt.id };
}

function scope(config: PointConfig) {
  return [gym, config.branchId, config.sellerId, config.terminal, config.live];
}

const scopedAttempts = `
  FROM demo_point_attempts WHERE gym_id = $1 AND branch_id = $2 AND seller_id = $3
    AND terminal_id = $4 AND live = $5`;

async function readAttempt(config: PointConfig, memberId: string, id: string | null = null) {
  const [attempt] = await transact((db) => db.query<Attempt>(`
    SELECT * ${scopedAttempts} AND member_id = $6 AND ($7::uuid IS NULL OR id = $7)
    ORDER BY (status = 'pending') DESC, created_at DESC, id DESC LIMIT 1`, [...scope(config), memberId, id]));
  return attempt;
}

export async function restorePointCheckout(config: PointConfig, memberId: string) {
  const attempt = await readAttempt(config, memberId);
  return attempt ? checkout(attempt) : null;
}

function lockGym(db: DatabaseSession) {
  return db.query('SELECT id FROM demo_gyms WHERE id = $1 FOR UPDATE', [gym]);
}

async function updateStatus(db: DatabaseSession, attempt: Attempt, status: Status, requiresTerminal = false) {
  const [updated] = await db.query<Attempt>(`
    UPDATE demo_point_attempts SET status = $2, requires_terminal = $3, updated_at = CURRENT_TIMESTAMP
    WHERE id = $1 AND (status = 'pending' OR (status = 'paid' AND $2 = 'review'))
    RETURNING *`, [attempt.id, status, requiresTerminal]);
  if (updated && status !== 'pending') await releaseDeskTerminal(db, claim(updated));
  const [current] = updated ? [updated] : await db.query<Attempt>('SELECT * FROM demo_point_attempts WHERE id = $1', [attempt.id]);
  if (!current) throw new DemoError('No se encontró el cobro de Mercado Pago Point.', 404);
  return checkout(current);
}

async function associateOrder(db: DatabaseSession, attempt: Attempt, orderId: string, paymentId: string) {
  const [saved] = await db.query<Attempt>(`
    UPDATE demo_point_attempts SET provider_order_id = $2, provider_payment_id = $3
    WHERE id = $1 AND (provider_order_id IS NULL OR provider_order_id = $2)
      AND (provider_payment_id IS NULL OR provider_payment_id = $3) RETURNING *`, [attempt.id, orderId, paymentId]);
  return saved;
}

async function applyPointOrder(config: PointConfig, orderId: string, order: PointOrder, attempt: Attempt) {
  const payment = pointPayment(order);
  if (!pointOrderIdentity(config, order) || order.id !== orderId || order.external_reference !== attempt.id || !payment) {
    throw new DemoError('Mercado Pago Point devolvió un cobro que no coincide con la solicitud.', 502);
  }
  return transact(async (db) => {
    await lockGym(db);
    const saved = await associateOrder(db, attempt, orderId, payment.id);
    if (!saved) throw new DemoError('Mercado Pago Point devolvió un cobro que no coincide con la solicitud.', 502);

    const reference = 'mercadopago_point:order:' + (config.live ? 'live:' : 'test:') + orderId;
    const refunded = pointAmount(payment.refunded_amount) ?? 0;
    if (order.status === 'refunded' || order.status_detail === 'partially_refunded' || payment.status === 'refunded' || refunded > 0) {
      await recordPaymentIssue({
        id: reference + ':refund', memberId: saved.member_id, kind: 'refund', amount: refunded || saved.amount,
        detail: 'Mercado Pago Point registró una devolución. Concilia el importe en el portal del proveedor.',
      }, db);
      return updateStatus(db, saved, 'review');
    }
    if (saved.status !== 'pending') return checkout(saved);
    if (order.status === 'canceled' || order.status === 'expired') return updateStatus(db, saved, 'cancelled');
    if (order.status === 'failed') {
      if (payment.status_detail === 'in_review') return updateStatus(db, saved, 'pending', true);
      await recordPaymentIssue({
        id: reference + ':failed', memberId: saved.member_id, kind: 'failed', amount: saved.amount,
        detail: 'Mercado Pago Point rechazó el cobro.',
      }, db);
      return updateStatus(db, saved, 'failed');
    }
    if (order.status !== 'processed') {
      return updateStatus(db, saved, 'pending', order.status === 'action_required');
    }
    if (!['processed', 'accredited'].includes(order.status_detail ?? '')
      || payment.status !== 'processed' || payment.status_detail !== 'accredited') return checkout(saved);

    const paid = pointAmount(payment.paid_amount);
    const review = async () => {
      await recordPaymentIssue({
        id: reference + ':terms', memberId: saved.member_id, kind: 'unapplied', amount: paid || saved.amount,
        detail: 'El cobro de Mercado Pago Point requiere revisar su importe o la membresía.',
      }, db);
      return updateStatus(db, saved, 'review');
    };
    if (pointAmount(payment.amount) !== saved.amount || paid !== saved.amount
      || (order.total_paid_amount !== undefined && pointAmount(order.total_paid_amount) !== saved.amount)) return review();
    try {
      const result = await recordProviderPayment({
        memberId: saved.member_id, amount: saved.amount, expectedPaidThrough: saved.expected_paid_through,
        provider: 'mercadopago_point', providerReference: reference,
      }, db);
      return updateStatus(db, saved, 'ignored' in result || !result.applied ? 'review' : 'paid');
    } catch (error) {
      if (error instanceof DemoError && error.status === 409) return review();
      throw error;
    }
  });
}

async function createProviderOrder(config: PointConfig, attempt: Attempt, firstPost: boolean) {
  let order: PointOrder;
  try {
    // The local attempt ID is reused as Mercado Pago's idempotency key after a lost response.
    order = await pointRequest<PointOrder>(config, '/v1/orders', attempt);
  } catch (error) {
    if (firstPost && error instanceof PointRequestError
      && ([400, 401, 403, 404].includes(error.upstreamStatus ?? 0) || error.upstreamCode === 'already_queued_order_for_terminal')) {
      const updated = await transact(async (db) => {
        await lockGym(db);
        return updateStatus(db, attempt, 'failed');
      });
      if (updated.status !== 'failed') return updated;
      if (error.upstreamCode === 'already_queued_order_for_terminal') {
        throw new DemoError('La terminal tiene un cobro en curso. Termínalo en la terminal antes de intentar de nuevo.', 409);
      }
    }
    throw error;
  }
  const payment = pointPayment(order);
  if (!pointOrderIdentity(config, order) || order.external_reference !== attempt.id || !payment) {
    throw new DemoError('No se pudo confirmar la orden creada. Consulta el estado antes de intentar otro cobro.', 502);
  }
  if (order.status !== 'created') {
    const current = await pointRequest<PointOrder>(config, '/v1/orders/' + order.id);
    return applyPointOrder(config, order.id, current, attempt);
  }
  if (pointAmount(payment.amount) !== attempt.amount) {
    throw new DemoError('No se pudo confirmar el importe de la orden. Revisa el cobro en Mercado Pago Point.', 502);
  }
  const saved = await transact((db) => associateOrder(db, attempt, order.id, payment.id));
  if (!saved) throw new DemoError('No se pudo guardar el cobro de Mercado Pago Point.', 409);
  return checkout(saved);
}

export async function startPointCheckout(config: PointConfig, memberId: string) {
  await verifyPointSeller(config);
  const [active] = await transact((db) => db.query<Attempt>(`
    SELECT * ${scopedAttempts}
    AND status = 'pending' AND member_id <> $6 AND provider_order_id IS NOT NULL`, [...scope(config), memberId]));
  if (active?.provider_order_id) {
    const order = await pointRequest<PointOrder>(config, '/v1/orders/' + active.provider_order_id);
    await applyPointOrder(config, active.provider_order_id, order, active);
  }
  const { attempt, fresh } = await transact(async (db) => {
    await lockGym(db);
    const [member] = await db.query<{ approved: boolean; enrolled: boolean; price: number; paid_through: Date | string | null }>(`
      SELECT m.approved, m.enrolled, g.price, m.paid_through
      FROM demo_members m JOIN demo_gyms g ON g.id = m.gym_id
      WHERE m.gym_id = $1 AND m.branch_id = $2 AND m.id = $3`, [gym, config.branchId, memberId]);
    if (!member) throw new DemoError('No se encontró al socio en esta sucursal.', 404);
    if (!member.approved || !member.enrolled) throw new DemoError('Aprueba al socio y registra su huella para cobrar.', 409);
    const [pending] = await db.query<Attempt>(`
      SELECT * ${scopedAttempts} AND member_id = $6
      AND (status = 'pending' OR (status IN ('paid','review') AND updated_at > CURRENT_TIMESTAMP - INTERVAL '2 minutes'))
      ORDER BY (status = 'pending') DESC, created_at DESC LIMIT 1`, [...scope(config), memberId]);
    if (pending) return { attempt: pending, fresh: false };
    const [blocked] = await db.query(`
      SELECT id FROM demo_point_attempts WHERE gym_id = $1 AND terminal_id = $2 AND status = 'pending'`,
    [gym, config.terminal]);
    if (blocked) throw new DemoError('La terminal tiene un cobro en curso. Verifica ese cobro antes de iniciar otro.', 409);
    const [attempt] = await db.query<Attempt>(`
      INSERT INTO demo_point_attempts
        (id, gym_id, branch_id, seller_id, terminal_id, live, member_id, amount, expected_paid_through, creating_until)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,CURRENT_TIMESTAMP + INTERVAL '10 seconds') RETURNING *`,
    [randomUUID(), ...scope(config), memberId, member.price, member.paid_through && new Date(member.paid_through).toISOString()]);
    await claimDeskTerminal(db, claim(attempt));
    return { attempt, fresh: true };
  });
  return fresh ? createProviderOrder(config, attempt, true) : checkout(attempt);
}

export async function refreshPointCheckout(config: PointConfig, memberId: string, id: string) {
  const attempt = await readAttempt(config, memberId, id);
  if (!attempt) throw new DemoError('No se encontró el cobro de Mercado Pago Point.', 404);
  if (attempt.status !== 'pending') return checkout(attempt);
  if (attempt.provider_order_id) {
    const order = await pointRequest<PointOrder>(config, '/v1/orders/' + attempt.provider_order_id);
    return applyPointOrder(config, attempt.provider_order_id, order, attempt);
  }

  await verifyPointSeller(config);
  const [leased] = await transact((db) => db.query<Attempt>(`
    UPDATE demo_point_attempts SET creating_until = CURRENT_TIMESTAMP + INTERVAL '10 seconds'
    WHERE id = $1 AND status = 'pending' AND provider_order_id IS NULL AND creating_until <= CURRENT_TIMESTAMP
      AND created_at > CURRENT_TIMESTAMP - INTERVAL '20 hours' RETURNING *`, [attempt.id]));
  return leased ? createProviderOrder(config, leased, false) : checkout((await readAttempt(config, memberId, id)) ?? attempt);
}

export async function reconcilePointWebhook(config: PointConfig, orderId: string) {
  if (!isPointOrderId(orderId)) return;
  let order: PointOrder;
  try {
    order = await pointRequest<PointOrder>(config, '/v1/orders/' + orderId);
  } catch (error) {
    if (error instanceof PointRequestError && error.upstreamStatus === 404) return;
    throw error;
  }
  if (!pointOrderIdentity(config, order) || order.id !== orderId || !isPointCheckoutId(order.external_reference)) return;
  const [attempt] = await transact((db) => db.query<Attempt>(`
    SELECT * ${scopedAttempts} AND id = $6`, [...scope(config), order.external_reference]));
  if (attempt) await applyPointOrder(config, orderId, order, attempt);
}
