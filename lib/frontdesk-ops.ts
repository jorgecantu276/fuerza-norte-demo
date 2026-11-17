import { randomUUID } from 'node:crypto';
import { defaultBranchId } from './branch-schema';
import { DemoError, getDemoState } from './domain';
import { calendarDate, expirationAfterPaidThroughDate, paidThroughDate, shiftDays } from './domain-calendar';
import { transact, type DatabaseSession } from './storage';

const gym = 'matamoros-demo';

const uuidPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const dayMilliseconds = 86_400_000;

async function branchTransaction<T>(
  write: boolean,
  operation: (db: DatabaseSession, clockDays: number) => Promise<T>,
): Promise<T> {
  const run = () => transact(async (db) => {
    const [settings] = await db.query<{ clock_days: number }>(
      'SELECT clock_days FROM demo_gyms WHERE id = $1 ' + (write ? 'FOR UPDATE' : 'FOR SHARE'), [gym],
    );
    return settings ? { value: await operation(db, settings.clock_days) } : null;
  });

  const current = await run();
  if (current) return current.value;
  await getDemoState();
  const seeded = await run();
  if (!seeded) throw new Error('No se pudo inicializar la sucursal.');
  return seeded.value;
}

function identifier(value: unknown) {
  if (typeof value !== 'string' || !uuidPattern.test(value)) {
    throw new DemoError('El identificador no es válido.');
  }
  return value;
}

function normalizePhone(value: unknown) {
  if (value === null || (typeof value === 'string' && !value.trim())) return null;
  if (typeof value !== 'string' || value.length > 40) {
    throw new DemoError('Escribe el teléfono con +52 o +1 y diez dígitos.');
  }
  const phone = value.trim().replace(/[\s()-]/g, '');
  if (!/^\+(?:52[0-9]{10}|1[0-9]{10})$/.test(phone)) {
    throw new DemoError('Escribe el teléfono con +52 o +1 y diez dígitos.');
  }
  return phone;
}

export async function setRenewalPhone(input: Record<string, unknown>, branchId = defaultBranchId) {
  const memberId = identifier(input.memberId);
  const phone = normalizePhone(input.phone);
  return branchTransaction(true, async (db) => {
    const [member] = await db.query<{ id: string; phone: string | null }>(
      'SELECT m.id, c.phone FROM demo_members m LEFT JOIN demo_member_contacts c ON c.gym_id = m.gym_id AND c.member_id = m.id WHERE m.gym_id = $1 AND m.branch_id = $2 AND m.id = $3', [gym, branchId, memberId],
    );
    if (!member) throw new DemoError('No encontramos a este socio.', 404);
    if (member.phone !== phone) {
      await db.query('DELETE FROM demo_whatsapp_consents WHERE gym_id = $1 AND member_id = $2', [gym, member.id]);
    }
    if (phone === null) {
      await db.query('DELETE FROM demo_member_contacts WHERE gym_id = $1 AND member_id = $2', [gym, member.id]);
    } else {
      await db.query(`
        INSERT INTO demo_member_contacts (gym_id, member_id, phone) VALUES ($1, $2, $3)
        ON CONFLICT (gym_id, member_id) DO UPDATE SET phone = EXCLUDED.phone`, [gym, member.id, phone]);
    }
    return { phone };
  });
}

export function listRenewals(branchId = defaultBranchId) {
  return branchTransaction(false, async (db, clockDays) => {
    const now = shiftDays(new Date(), clockDays);
    const today = Date.parse(calendarDate(now));
    const horizon = expirationAfterPaidThroughDate(calendarDate(shiftDays(now, 7)));
    if (!horizon) throw new Error('No se pudo calcular la fecha de renovación.');
    const rows = await db.query<{
      id: string; name: string; email: string; phone: string | null; paid_through: Date | string;
    }>(`
      SELECT m.id, m.name, m.email, c.phone, m.paid_through
      FROM demo_members m
      LEFT JOIN demo_member_contacts c ON c.gym_id = m.gym_id AND c.member_id = m.id
      WHERE m.gym_id = $1 AND m.branch_id = $2 AND m.approved AND m.paid_through <= $3
      ORDER BY m.paid_through, m.name, m.id`, [gym, branchId, horizon.toISOString()]);

    return {
      items: rows.map(({ id, name, email, phone, paid_through }) => {
        const end = new Date(paid_through);
        const date = paidThroughDate(end);
        return {
          id, name, email, phone, paidThroughDate: date,
          status: end <= now ? 'overdue' as const : 'due' as const,
          days: (Date.parse(date) - today) / dayMilliseconds,
        };
      }),
    };
  });
}

type CashTotals = { cash: number; transfer: number; terminal: number; online: number };
type CashSnapshot = { totals: CashTotals; unapplied: number };
interface Shift {
  id: string;
  opened_at: Date | string;
  opening_amount: number;
  closed_at: Date | string | null;
  counted_amount: number | null;
  snapshot: CashSnapshot | null;
}

async function cashSnapshot(db: DatabaseSession, id: string, branchId: string): Promise<CashSnapshot> {
  const [sums] = await db.query<Record<keyof CashTotals | 'unapplied', string>>(`
    SELECT
      COALESCE(SUM(amount) FILTER (WHERE applied AND method = 'cash'), 0)::text AS cash,
      COALESCE(SUM(amount) FILTER (WHERE applied AND method = 'transfer'), 0)::text AS transfer,
      COALESCE(SUM(amount) FILTER (WHERE applied AND method IN ('terminal', 'clip', 'mercadopago_point')), 0)::text AS terminal,
      COALESCE(SUM(amount) FILTER (WHERE applied AND method IN ('online_demo', 'stripe', 'mercadopago', 'spei')), 0)::text AS online,
      COALESCE(SUM(amount) FILTER (WHERE NOT applied), 0)::text AS unapplied
    FROM demo_payments WHERE cash_shift_id = $1 AND gym_id = $2 AND branch_id = $3`, [id, gym, branchId]);
  return {
    totals: {
      cash: Number(sums.cash), transfer: Number(sums.transfer), terminal: Number(sums.terminal), online: Number(sums.online),
    },
    unapplied: Number(sums.unapplied),
  };
}

function shiftSummary(shift: Shift, snapshot: CashSnapshot) {
  return {
    id: shift.id,
    openedAt: new Date(shift.opened_at).toISOString(),
    openingAmount: shift.opening_amount,
    expectedAmount: shift.opening_amount + snapshot.totals.cash,
    ...snapshot,
  };
}

async function cashState(db: DatabaseSession, branchId: string) {
  const shifts = await db.query<Shift>(`
    SELECT id, opened_at, opening_amount, closed_at, counted_amount, snapshot
    FROM demo_cash_shifts WHERE gym_id = $1 AND branch_id = $2
    ORDER BY closed_at DESC NULLS FIRST, id DESC LIMIT 21`, [gym, branchId]);
  const active = shifts.find((shift) => shift.closed_at === null);
  return {
    open: active ? shiftSummary(active, await cashSnapshot(db, active.id, branchId)) : null,
    history: shifts.flatMap((shift) => {
      if (shift.closed_at === null || shift.counted_amount === null || shift.snapshot === null) return [];
      const summary = shiftSummary(shift, shift.snapshot);
      return [{
        ...summary,
        closedAt: new Date(shift.closed_at).toISOString(),
        countedAmount: shift.counted_amount,
        difference: shift.counted_amount - summary.expectedAmount,
      }];
    }).slice(0, 20),
  };
}

export function getCashState(branchId = defaultBranchId) {
  return branchTransaction(false, (db) => cashState(db, branchId));
}

function cents(value: unknown) {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value > 2_147_483_647) {
    throw new DemoError('Escribe un importe válido en centavos.');
  }
  return value;
}

export function changeCashShift(input: Record<string, unknown>, staffId: string, branchId = defaultBranchId) {
  if (input.action === 'open') {
    const openingAmount = cents(input.openingAmount);
    return branchTransaction(true, async (db) => {
      const [open] = await db.query<{ id: string }>(
        'SELECT id FROM demo_cash_shifts WHERE gym_id = $1 AND branch_id = $2 AND closed_at IS NULL', [gym, branchId],
      );
      if (open) throw new DemoError('La caja ya está abierta.', 409);
      await db.query(`
        INSERT INTO demo_cash_shifts (id, gym_id, branch_id, opened_by, opening_amount) VALUES ($1, $2, $3, $4, $5)`,
      [randomUUID(), gym, branchId, staffId, openingAmount]);
      return cashState(db, branchId);
    });
  }
  if (input.action !== 'close') throw new DemoError('Elige abrir o cerrar la caja.');

  const shiftId = identifier(input.shiftId);
  const countedAmount = cents(input.countedAmount);
  return branchTransaction(true, async (db) => {
    const [shift] = await db.query<{ closed_at: Date | string | null; counted_amount: number | null }>(
      'SELECT closed_at, counted_amount FROM demo_cash_shifts WHERE id = $1 AND gym_id = $2 AND branch_id = $3',
      [shiftId, gym, branchId],
    );
    if (!shift) throw new DemoError('Actualiza la página para abrir la caja actual.', 409);
    if (shift.closed_at !== null) {
      if (shift.counted_amount !== countedAmount) throw new DemoError('Este corte ya está cerrado.', 409);
      return cashState(db, branchId);
    }

    const snapshot = await cashSnapshot(db, shiftId, branchId);
    await db.query(`
      UPDATE demo_cash_shifts
      SET closed_at = clock_timestamp(), closed_by = $4, counted_amount = $5, snapshot = $6::jsonb
      WHERE id = $1 AND gym_id = $2 AND branch_id = $3`, [shiftId, gym, branchId, staffId, countedAmount, JSON.stringify(snapshot)]);
    return cashState(db, branchId);
  });
}
