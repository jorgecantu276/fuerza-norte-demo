import { randomUUID } from 'node:crypto';
import { demoGymId as gym } from './branch-schema';
import { DemoError } from './domain';
import { shiftDays } from './domain-calendar';
import { transact, type DatabaseSession } from './storage';

const idPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const localClock = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'America/Matamoros', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});

type BookingStatus = 'reserved' | 'waitlisted';
type DateValue = string | Date;
type ClassRecord = { id: string; name: string; starts_at: DateValue; capacity: number };
type MemberAccess = { approved: boolean; enrolled: boolean; paid_through: DateValue | null };

export type ClassSummary = {
  id: string; name: string; startsAt: string; capacity: number; remaining: number; waiting: number;
  booking: BookingStatus | null; position: number | null; canBook: boolean;
};

export type ClassRoster = { id: string; name: string; status: BookingStatus }[];

function requireId(value: unknown, label: string) {
  if (typeof value !== 'string' || !idPattern.test(value)) throw new DemoError(`${label} no válido.`);
  return value;
}

function parseLocalStart(input: unknown): Date {
  if (typeof input !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(input)) {
    throw new DemoError('Elige una fecha y hora para la clase.');
  }
  const wall = Date.parse(`${input}Z`);
  if (!Number.isFinite(wall)) throw new DemoError('Elige una fecha y hora válida.');
  const clockAt = (date: Date) => localClock.format(date).replace(' ', 'T');
  const offsets = new Set([-12, 12].map((hours) => {
    const anchor = wall + hours * 3_600_000;
    return Date.parse(`${clockAt(new Date(anchor))}Z`) - anchor;
  }));
  const choices = [...offsets].map((offset) => new Date(wall - offset))
    .filter((candidate) => clockAt(candidate) === input);
  if (choices.length !== 1) throw new DemoError('Elige una hora sin ambigüedad en el horario de Matamoros.');
  return choices[0];
}

async function gymTime(db: DatabaseSession) {
  const [gymRow] = await db.query<{ clock_days: number }>('SELECT clock_days FROM demo_gyms WHERE id = $1', [gym]);
  return shiftDays(new Date(), gymRow?.clock_days ?? 0);
}

async function getClass(db: DatabaseSession, branchId: string, classId: string, lock = false) {
  const [session] = await db.query<ClassRecord>(
    `SELECT id, name, starts_at, capacity FROM demo_classes
     WHERE gym_id = $1 AND branch_id = $2 AND id = $3 AND cancelled_at IS NULL${lock ? ' FOR UPDATE' : ''}`,
    [gym, branchId, classId],
  );
  if (!session) throw new DemoError('No encontramos la clase en esta sucursal.', 404);
  return session;
}

async function classMember(db: DatabaseSession, branchId: string, memberId: string) {
  const [member] = await db.query<MemberAccess>(
    'SELECT approved, enrolled, paid_through FROM demo_members WHERE gym_id = $1 AND branch_id = $2 AND id = $3',
    [gym, branchId, memberId],
  );
  if (!member) throw new DemoError('No encontramos al socio en esta sucursal.', 404);
  return member;
}

function eligible(member: MemberAccess, startsAt: DateValue) {
  return member.approved && member.enrolled && member.paid_through !== null
    && new Date(member.paid_through) > new Date(startsAt);
}

export async function listClasses(branchId: string, requestedMemberId?: unknown) {
  const memberId = requestedMemberId === undefined ? null : requireId(requestedMemberId, 'Socio');
  return transact(async (db) => {
    const now = await gymTime(db);
    const member = memberId ? await classMember(db, branchId, memberId) : null;
    const rows = await db.query<ClassRecord & {
      reserved: number; waiting: number; booking: BookingStatus | null; position: number | null;
    }>(`
      SELECT c.id, c.name, c.starts_at, c.capacity, own.status AS booking, counts.reserved, counts.waiting,
        CASE WHEN own.status = 'waitlisted' THEN counts.position ELSE NULL END AS position
      FROM demo_classes c
      LEFT JOIN demo_class_bookings own ON own.gym_id = c.gym_id AND own.branch_id = c.branch_id
        AND own.class_id = c.id AND own.member_id = $4::uuid
      CROSS JOIN LATERAL (
        SELECT COUNT(*) FILTER (WHERE status = 'reserved')::int AS reserved,
          COUNT(*) FILTER (WHERE status = 'waitlisted')::int AS waiting,
          COUNT(*) FILTER (WHERE status = 'waitlisted' AND queue_order <= own.queue_order)::int AS position
        FROM demo_class_bookings WHERE gym_id = c.gym_id AND branch_id = c.branch_id AND class_id = c.id
      ) counts
      WHERE c.gym_id = $1 AND c.branch_id = $2 AND c.starts_at > $3 AND c.cancelled_at IS NULL
      ORDER BY c.starts_at, c.id LIMIT 100`,
    [gym, branchId, now.toISOString(), memberId]);
    const classes: ClassSummary[] = rows.map((row) => ({
      id: row.id, name: row.name, startsAt: new Date(row.starts_at).toISOString(), capacity: row.capacity,
      remaining: row.capacity - row.reserved, waiting: row.waiting, booking: row.booking,
      position: row.position, canBook: member !== null && eligible(member, row.starts_at),
    }));
    return { classes, now: now.toISOString() };
  });
}

export async function scheduleClass(branchId: string, input: Record<string, unknown>) {
  const name = typeof input.name === 'string' ? input.name.trim() : '';
  if (!name || name.length > 80) throw new DemoError('Escribe un nombre de hasta 80 caracteres.');
  const startsAt = parseLocalStart(input.startsAt);
  const capacity = input.capacity;
  if (typeof capacity !== 'number' || !Number.isInteger(capacity) || capacity < 1 || capacity > 100) {
    throw new DemoError('El cupo debe estar entre 1 y 100 lugares.');
  }
  return transact(async (db) => {
    if (startsAt <= await gymTime(db)) throw new DemoError('La clase debe comenzar en el futuro.');
    const id = randomUUID();
    await db.query(
      'INSERT INTO demo_classes (gym_id, branch_id, id, name, starts_at, capacity) VALUES ($1, $2, $3, $4, $5, $6)',
      [gym, branchId, id, name, startsAt.toISOString(), capacity],
    );
    return { id };
  });
}

export async function cancelClass(branchId: string, classIdValue: unknown) {
  const classId = requireId(classIdValue, 'Clase');
  return transact(async (db) => {
    const session = await getClass(db, branchId, classId, true);
    const now = await gymTime(db);
    if (new Date(session.starts_at) <= now) throw new DemoError('La clase ya comenzó.', 409);
    await db.query(
      'UPDATE demo_classes SET cancelled_at = $4 WHERE gym_id = $1 AND branch_id = $2 AND id = $3',
      [gym, branchId, classId, now.toISOString()],
    );
    return { ok: true };
  });
}

export async function classRoster(branchId: string, classIdValue: unknown) {
  const classId = requireId(classIdValue, 'Clase');
  return transact(async (db) => {
    await getClass(db, branchId, classId);
    const roster = await db.query<ClassRoster[number]>(`
      SELECT m.id, m.name, b.status
      FROM demo_class_bookings b JOIN demo_members m ON m.gym_id = b.gym_id AND m.id = b.member_id
        AND m.branch_id = b.branch_id
      WHERE b.gym_id = $1 AND b.branch_id = $2 AND b.class_id = $3
      ORDER BY b.status, b.queue_order`, [gym, branchId, classId]);
    return { roster };
  });
}

async function fillSeats(db: DatabaseSession, branchId: string, session: ClassRecord) {
  const scope = [gym, branchId, session.id];
  const [totals] = await db.query<{ reserved: number }>(`
    SELECT COUNT(*)::int AS reserved FROM demo_class_bookings
    WHERE gym_id = $1 AND branch_id = $2 AND class_id = $3 AND status = 'reserved'`, scope);
  const remaining = session.capacity - totals.reserved;
  if (remaining <= 0) return 0;

  const promoted = await db.query<{ member_id: string }>(`
    UPDATE demo_class_bookings SET status = 'reserved'
    WHERE gym_id = $1 AND branch_id = $2 AND class_id = $3 AND member_id IN (
      SELECT b.member_id FROM demo_class_bookings b
      JOIN demo_members m ON m.gym_id = b.gym_id AND m.id = b.member_id AND m.branch_id = b.branch_id
      WHERE b.gym_id = $1 AND b.branch_id = $2 AND b.class_id = $3 AND b.status = 'waitlisted'
        AND m.approved AND m.enrolled AND m.paid_through > $4
      ORDER BY b.queue_order LIMIT $5
    ) RETURNING member_id`,
  [...scope, new Date(session.starts_at).toISOString(), remaining]);
  return remaining - promoted.length;
}

export async function changeBooking(branchId: string, requestedMemberId: unknown, classIdValue: unknown, action: 'book' | 'cancel') {
  const classId = requireId(classIdValue, 'Clase');
  const memberId = requireId(requestedMemberId, 'Socio');
  return transact(async (db) => {
    // Every booking mutation takes the same class lock before checking capacity or changing queue order.
    const session = await getClass(db, branchId, classId, true);
    const now = await gymTime(db);
    if (new Date(session.starts_at) <= now) throw new DemoError('La clase ya comenzó.', 409);
    const member = await classMember(db, branchId, memberId);
    const scope = [gym, branchId, classId, memberId];
    if (action === 'cancel') {
      await db.query('DELETE FROM demo_class_bookings WHERE gym_id = $1 AND branch_id = $2 AND class_id = $3 AND member_id = $4', scope);
      await fillSeats(db, branchId, session);
      return { booking: null };
    }

    if (!eligible(member, session.starts_at)) throw new DemoError('Necesitas una membresía vigente el día de la clase.', 409);
    const remaining = await fillSeats(db, branchId, session);
    const [current] = await db.query<{ status: BookingStatus }>(
      'SELECT status FROM demo_class_bookings WHERE gym_id = $1 AND branch_id = $2 AND class_id = $3 AND member_id = $4', scope,
    );
    if (current) return { booking: current.status };
    const status = remaining > 0 ? 'reserved' : 'waitlisted';
    await db.query(`INSERT INTO demo_class_bookings (gym_id, branch_id, class_id, member_id, status)
      VALUES ($1, $2, $3, $4, $5)`, [...scope, status]);
    return { booking: status };
  });
}
