import { randomUUID } from 'node:crypto';
import { defaultBranchId } from './branch-schema';
import { recordCheckIn } from './check-in-records';
import { ensureNoDeskTerminal, type DeskTerminalProvider } from './desk-terminal';
import { fixedEnd, localDay, paidThroughDate, rollingEnd, sameLocalDate, shiftDays } from './domain-calendar';
import { normalizeMemberEmail, normalizeMemberName, parseMemberCsv, type MemberImportRow } from './member-import';
import { transact, type DatabaseSession } from './storage';
import { isStripeConfigured } from './stripe';

const gym = 'matamoros-demo';

const dayPassPrice = 12_000;
const deskMethods = ['cash', 'transfer', 'terminal', 'online_demo'] as const;
const memberIdFormat = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
type DeskMethod = typeof deskMethods[number];
type PaymentProvider = 'stripe' | 'mercadopago' | 'spei' | DeskTerminalProvider;
type Billing = 'rolling' | 'fixed';
type MemberStatus = 'pending' | 'approved' | 'active' | 'expired';
type Timestamp = Date | string;

interface GymSettings {
  billing: Billing;
  fixed_day: number;
  price: number;
  clock_days: number;
}

interface Member {
  branch_id: string;
  id: string;
  name: string;
  email: string;
  approved: boolean;
  enrolled: boolean;
  paid_through: Timestamp | null;
  rolling_day: number | null;
}

interface ActionContext {
  branchId: string;
  db: DatabaseSession;
  now: Date;
  settings: GymSettings;
}

export class DemoError extends Error {
  constructor(message: string, public readonly status = 400) {
    super(message);
    this.name = 'DemoError';
  }
}

function iso(value: Timestamp | null): string | null {
  return value === null ? null : new Date(value).toISOString();
}

export function memberStatus(member: Pick<Member, 'approved' | 'enrolled' | 'paid_through'>, now: Date): MemberStatus {
  if (!member.approved) return 'pending';
  if (!member.enrolled || !member.paid_through) return 'approved';
  return new Date(member.paid_through) > now ? 'active' : 'expired';
}

function memberView(member: Member, now: Date, accessUntil: Timestamp | null = null) {
  return {
    id: member.id,
    name: member.name,
    email: member.email,
    status: memberStatus(member, now),
    enrolled: member.enrolled,
    paidThrough: iso(member.paid_through),
    paidThroughDate: member.paid_through ? paidThroughDate(new Date(member.paid_through)) : null,
    accessUntil: iso(accessUntil),
  };
}

function object(value: unknown): Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new DemoError('La solicitud no es válida.');
  }
  return value as Record<string, unknown>;
}

function nameField(value: unknown): string {
  const name = normalizeMemberName(value);
  if (!name) throw new DemoError('Escribe un nombre de 2 a 100 caracteres.');
  return name;
}

function emailField(value: unknown): string {
  const email = normalizeMemberEmail(value);
  if (!email) throw new DemoError('Escribe un correo electrónico válido.');
  return email;
}

function identifier(value: unknown): string {
  if (typeof value !== 'string' || !memberIdFormat.test(value)) {
    throw new DemoError('El identificador no es válido.');
  }
  return value;
}

function deskMethod(value: unknown): DeskMethod {
  if (typeof value !== 'string' || !deskMethods.includes(value as DeskMethod)) {
    throw new DemoError('Elige una forma de pago válida.');
  }
  return value as DeskMethod;
}

function integer(value: unknown, minimum: number, maximum: number, message: string): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < minimum || value > maximum) {
    throw new DemoError(message);
  }
  return value;
}

type GymLock = 'FOR UPDATE' | 'FOR SHARE';

async function gymSettings(db: DatabaseSession, lock?: GymLock): Promise<GymSettings | undefined> {
  const [settings] = await db.query<GymSettings>(
    `SELECT billing, fixed_day, price, clock_days FROM demo_gyms WHERE id = $1 ${lock ?? ''}`,
    [gym],
  );
  return settings;
}

async function prepare(db: DatabaseSession, lock: GymLock = 'FOR UPDATE', branchId = defaultBranchId): Promise<ActionContext> {
  let settings = await gymSettings(db, lock);
  if (!settings) {
    const [created] = await db.query<{ id: string }>(
      'INSERT INTO demo_gyms (id) VALUES ($1) ON CONFLICT DO NOTHING RETURNING id', [gym],
    );
    if (created) {
      await db.query('INSERT INTO demo_branches (gym_id, id) VALUES ($1, $2)', [gym, defaultBranchId]);
      await seed(db, defaultBranchId);
    }
    settings = await gymSettings(db, lock);
  }
  if (!settings) throw new Error('Demo settings could not be initialized.');
  return { db, settings, branchId, now: shiftDays(new Date(), settings.clock_days) };
}

async function seed(db: DatabaseSession, branchId: string) {
  const now = new Date();
  const samples = [
    { name: 'Sofía Martínez', email: 'sofia@example.com', approved: false, enrolled: false, expires: null, age: 0 },
    { name: 'Daniel Hernández', email: 'daniel@example.com', approved: true, enrolled: false, expires: null, age: 1 },
    { name: 'Mariana García', email: 'mariana@example.com', approved: true, enrolled: true, expires: shiftDays(now, 12), age: 18 },
    { name: 'Luis Rodríguez', email: 'luis@example.com', approved: true, enrolled: true, expires: shiftDays(now, -3), age: 34 },
  ];
  for (const sample of samples) {
    const id = randomUUID();
    const createdAt = shiftDays(now, -sample.age);
    await db.query(`
      INSERT INTO demo_members (gym_id, branch_id, id, name, email, approved, enrolled, paid_through, rolling_day, created_at)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
    [gym, branchId, id, sample.name, sample.email, sample.approved, sample.enrolled, sample.expires?.toISOString() ?? null,
      sample.expires ? localDay(sample.expires) : null, createdAt.toISOString()]);
    if (sample.expires) {
      await addPayment(db, branchId, { memberId: id, amount: 45_000, method: 'cash', now: createdAt });
    }
  }
  await syncAccess(db, branchId);
}

async function publicState(db: DatabaseSession, branchId: string, settings?: GymSettings) {
  settings ??= await gymSettings(db);
  if (!settings) throw new Error('Demo settings are missing.');
  const now = shiftDays(new Date(), settings.clock_days);
  const [device] = await db.query<{ device_online: boolean }>(
    'SELECT device_online FROM demo_branches WHERE gym_id = $1 AND id = $2', [gym, branchId],
  );
  if (!device) throw new DemoError('No encontramos esta sucursal.', 404);
  const members = await db.query<Member & { access_until: Timestamp | null }>(`
    SELECT m.id, m.name, m.email, m.approved, m.enrolled, m.paid_through, a.access_until
    FROM demo_members m LEFT JOIN demo_access a
      ON a.gym_id = m.gym_id AND a.branch_id = m.branch_id AND a.member_id = m.id
    WHERE m.gym_id = $1 AND m.branch_id = $2 ORDER BY m.created_at DESC, m.id`, [gym, branchId]);
  const payments = await db.query<{
    id: string; member_id: string | null; visitor_name: string | null; amount: number;
    method: string; created_at: Timestamp; applied: boolean;
  }>(`
    SELECT p.id, p.member_id, v.name AS visitor_name, p.amount, p.method, p.created_at, p.applied
    FROM demo_payments p LEFT JOIN demo_passes v ON v.gym_id = p.gym_id AND v.id = p.pass_id
    WHERE p.gym_id = $1 AND p.branch_id = $2 ORDER BY p.created_at DESC, p.id`, [gym, branchId]);
  const passes = await db.query<{
    id: string; name: string; amount: number; checked_in: boolean; created_at: Timestamp;
  }>(`
    SELECT id, name, amount, checked_in, created_at FROM demo_passes
    WHERE gym_id = $1 AND branch_id = $2 ORDER BY created_at DESC, id`, [gym, branchId]);

  return {
    now: now.toISOString(),
    members: members.map((member) => memberView(member, now, member.access_until)),
    payments: payments.map((payment) => ({
      id: payment.id, memberId: payment.member_id, visitorName: payment.visitor_name, amount: payment.amount,
      method: payment.method, createdAt: new Date(payment.created_at).toISOString(), applied: payment.applied,
    })),
    passes: passes.map((pass) => ({
      id: pass.id, name: pass.name, amount: pass.amount, checkedIn: pass.checked_in,
      createdAt: new Date(pass.created_at).toISOString(),
    })),
    settings: { billing: settings.billing, fixedDay: settings.fixed_day, price: settings.price },
    dayPassPrice,
    deviceOnline: device.device_online,
    stripeEnabled: isStripeConfigured(),
  };
}

async function lookupMember(db: DatabaseSession, id: string, branchId?: string): Promise<Member | undefined> {
  const [member] = await db.query<Member>(`
    SELECT id, branch_id, name, email, approved, enrolled, paid_through, rolling_day FROM demo_members
    WHERE gym_id = $1 AND ($2::text IS NULL OR branch_id = $2) AND id = $3`, [gym, branchId ?? null, id]);
  return member;
}

async function findMember(db: DatabaseSession, id: string, branchId?: string) {
  const member = await lookupMember(db, id, branchId);
  if (!member) throw new DemoError('No encontramos a este miembro.', 404);
  return member;
}

async function syncAccess(db: DatabaseSession, branchId: string, memberId?: string) {
  // The simulator checks this applied copy even when its connection to the app is down.
  await db.query(`
    INSERT INTO demo_access (gym_id, branch_id, member_id, access_until)
    SELECT m.gym_id, m.branch_id, m.id, m.paid_through FROM demo_members m
    JOIN demo_branches b ON b.gym_id = m.gym_id AND b.id = m.branch_id
    WHERE m.gym_id = $1 AND m.branch_id = $2 AND b.device_online
      AND m.approved AND m.enrolled AND m.paid_through IS NOT NULL
      AND ($3::uuid IS NULL OR m.id = $3)
    ON CONFLICT (gym_id, branch_id, member_id) DO UPDATE SET access_until = EXCLUDED.access_until`,
  [gym, branchId, memberId ?? null]);
}

async function scan(db: DatabaseSession, branchId: string, member: Member, now: Date) {
  const [access] = await db.query<{ access_until: Timestamp }>(`
    SELECT access_until FROM demo_access WHERE gym_id = $1 AND branch_id = $2 AND member_id = $3`,
  [gym, branchId, member.id]);
  if (!member.enrolled) return { allowed: false, message: 'Huella sin registrar' };
  if (!access) return { allowed: false, message: 'Acceso pendiente de activación' };
  if (new Date(access.access_until) <= now) {
    if (memberStatus(member, now) === 'active') return { allowed: false, message: 'Renovación pendiente de sincronizar' };
    return { allowed: false, message: 'Membresía vencida' };
  }
  return { allowed: true, message: 'Acceso permitido' };
}

async function addPayment(db: DatabaseSession, branchId: string, payment: {
  memberId?: string; passId?: string; providerReference?: string; amount: number;
  method: DeskMethod | PaymentProvider; now: Date; applied?: boolean;
}) {
  const paymentId = randomUUID();
  await db.query(`
    INSERT INTO demo_payments (gym_id, branch_id, id, member_id, pass_id, provider_reference, amount, method, created_at, applied, cash_shift_id)
    VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10,
      (SELECT id FROM demo_cash_shifts WHERE gym_id = $1 AND branch_id = $2 AND closed_at IS NULL))`,
  [gym, branchId, paymentId, payment.memberId ?? null, payment.passId ?? null, payment.providerReference ?? null,
    payment.amount, payment.method, payment.now.toISOString(), payment.applied ?? true]);
  return paymentId;
}

function localExpiry(context: ActionContext, member: Member) {
  const paidThrough = member.paid_through ? new Date(member.paid_through) : null;
  const prepaid = paidThrough && paidThrough >= context.now;
  const from = prepaid ? paidThrough : context.now;
  if (context.settings.billing === 'fixed') {
    return { expiry: fixedEnd(from, context.settings.fixed_day), anchor: null };
  }
  const anchor = prepaid ? member.rolling_day ?? localDay(from) : localDay(from);
  return { expiry: rollingEnd(from, anchor), anchor };
}

async function updatePaidThrough(db: DatabaseSession, branchId: string, memberId: string, expiry: Date, anchor: number | null) {
  await db.query(`UPDATE demo_members SET paid_through = $4, rolling_day = $5
    WHERE gym_id = $1 AND branch_id = $2 AND id = $3`, [gym, branchId, memberId, expiry.toISOString(), anchor]);
  await syncAccess(db, branchId, memberId);
}

async function recordDeskPayment(context: ActionContext, member: Member, method: DeskMethod, providerReference?: string) {
  if (!member.approved) throw new DemoError('La solicitud requiere aprobación antes del pago.', 409);
  await ensureNoDeskTerminal(context.db, member.branch_id, member.id);
  const { expiry, anchor } = localExpiry(context, member);
  const paymentId = await addPayment(context.db, member.branch_id, {
    memberId: member.id, amount: context.settings.price, method, now: context.now, providerReference,
  });
  await updatePaidThrough(context.db, member.branch_id, member.id, expiry, anchor);
  return paymentId;
}

export async function recordManualRenewal(input: Record<string, unknown>, branchId: string) {
  const memberId = identifier(input.memberId).toLowerCase();
  const operationId = identifier(input.operationId).toLowerCase();
  const method = deskMethod(input.method);
  if (method === 'online_demo') throw new DemoError('Elige una forma de pago válida.');
  const reference = 'desk:renewal:' + operationId;

  return transact(async (db) => {
    const context = await prepare(db, 'FOR UPDATE', branchId);
    const [previous] = await db.query<{
      id: string; branch_id: string; member_id: string | null; method: DeskMethod;
    }>(`
      SELECT id, branch_id, member_id, method FROM demo_payments
      WHERE gym_id = $1 AND provider_reference = $2`, [gym, reference]);
    if (previous) {
      if (previous.branch_id !== branchId || previous.member_id !== memberId || previous.method !== method) {
        throw new DemoError('Este identificador ya se usó para otro pago.', 409);
      }
      return { paymentId: previous.id, replayed: true };
    }

    const member = await findMember(db, memberId, branchId);
    const paymentId = await recordDeskPayment(context, member, method, reference);
    return { paymentId, replayed: false };
  });
}

async function signupMember({ db, now, branchId }: ActionContext, nameValue: unknown, emailValue: unknown) {
  const name = nameField(nameValue);
  const email = emailField(emailValue);
  const [member] = await db.query<{ id: string }>(`
    INSERT INTO demo_members (gym_id, branch_id, id, name, email, created_at)
    VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT (gym_id, branch_id, email) DO NOTHING RETURNING id`,
  [gym, branchId, randomUUID(), name, email, now.toISOString()]);
  if (!member) throw new DemoError('Ya existe un registro con este correo.', 409);
  return { memberId: member.id };
}

async function runAction(context: ActionContext, body: Record<string, unknown>, staffId?: string) {
  const { db, now, settings, branchId } = context;
  switch (body.action) {
    case 'signup':
      return signupMember(context, body.name, body.email);
    case 'approve': {
      const member = await findMember(db, identifier(body.memberId), branchId);
      await db.query('UPDATE demo_members SET approved = true WHERE gym_id = $1 AND branch_id = $2 AND id = $3',
        [gym, branchId, member.id]);
      break;
    }
    case 'enroll': {
      const member = await findMember(db, identifier(body.memberId), branchId);
      if (!member.approved) throw new DemoError('Aprueba al miembro antes de registrar su huella.', 409);
      await db.query('UPDATE demo_members SET enrolled = true WHERE gym_id = $1 AND branch_id = $2 AND id = $3',
        [gym, branchId, member.id]);
      await syncAccess(db, branchId, member.id);
      break;
    }
    case 'pay':
      await recordDeskPayment(context, await findMember(db, identifier(body.memberId), branchId), deskMethod(body.method));
      break;
    case 'scan': {
      const member = await findMember(db, identifier(body.memberId), branchId);
      const result = await scan(db, branchId, member, now);
      if (result.allowed && staffId) await recordCheckIn(db, branchId, member.id, staffId, now, 'fingerprint');
      return result;
    }
    case 'advance': {
      const days = integer(body.days, 1, 365, 'Elige entre 1 y 365 días.');
      if (settings.clock_days + days > 3_650) throw new DemoError('Reinicia la demo para volver a la fecha actual.', 409);
      await db.query('UPDATE demo_gyms SET clock_days = clock_days + $2 WHERE id = $1', [gym, days]);
      break;
    }
    case 'connection':
      if (typeof body.online !== 'boolean') throw new DemoError('Selecciona un estado de conexión válido.');
      await db.query('UPDATE demo_branches SET device_online = $3 WHERE gym_id = $1 AND id = $2', [gym, branchId, body.online]);
      if (body.online) await syncAccess(db, branchId);
      break;
    case 'reset':
      await ensureNoDeskTerminal(db, branchId);
      await db.query('DELETE FROM demo_members WHERE gym_id = $1 AND branch_id = $2', [gym, branchId]);
      await db.query('DELETE FROM demo_passes WHERE gym_id = $1 AND branch_id = $2', [gym, branchId]);
      await db.query('DELETE FROM demo_cash_shifts WHERE gym_id = $1 AND branch_id = $2', [gym, branchId]);
      await db.query('DELETE FROM demo_classes WHERE gym_id = $1 AND branch_id = $2', [gym, branchId]);
      if (branchId === defaultBranchId) {
        await db.query(
          `UPDATE demo_gyms SET clock_days = 0, billing = 'rolling', fixed_day = 1 WHERE id = $1
           AND NOT EXISTS (SELECT 1 FROM demo_branches WHERE gym_id = $1 AND id <> $2)`, [gym, branchId],
        );
        await seed(db, branchId);
      }
      await db.query('UPDATE demo_branches SET device_online = true WHERE gym_id = $1 AND id = $2', [gym, branchId]);
      await syncAccess(db, branchId);
      break;
    case 'settings': {
      if (body.billing !== 'rolling' && body.billing !== 'fixed') throw new DemoError('Selecciona un ciclo de cobro válido.');
      const day = body.billing === 'fixed'
        ? integer(body.fixedDay, 1, 28, 'El día de corte debe estar entre 1 y 28.')
        : settings.fixed_day;
      await db.query('UPDATE demo_gyms SET billing = $2, fixed_day = $3 WHERE id = $1', [gym, body.billing, day]);
      break;
    }
    case 'pass': {
      const name = nameField(body.name);
      const method = deskMethod(body.method);
      const passId = randomUUID();
      await db.query(`INSERT INTO demo_passes (gym_id, branch_id, id, name, amount, created_at)
        VALUES ($1, $2, $3, $4, $5, $6)`, [gym, branchId, passId, name, dayPassPrice, now.toISOString()]);
      await addPayment(db, branchId, { passId, amount: dayPassPrice, now, method });
      return { passId };
    }
    case 'checkIn': {
      const passId = identifier(body.passId);
      const [pass] = await db.query<{ checked_in: boolean; created_at: Timestamp }>(`
        SELECT checked_in, created_at FROM demo_passes WHERE gym_id = $1 AND branch_id = $2 AND id = $3`,
      [gym, branchId, passId]);
      if (!pass) throw new DemoError('Pase no encontrado.', 404);
      if (pass.checked_in) throw new DemoError('Este pase ya se usó.', 409);
      if (!sameLocalDate(now, new Date(pass.created_at))) throw new DemoError('Este pase venció al terminar el día.', 409);
      await db.query('UPDATE demo_passes SET checked_in = true WHERE gym_id = $1 AND branch_id = $2 AND id = $3',
        [gym, branchId, passId]);
      break;
    }
    default:
      throw new DemoError('Acción desconocida.');
  }
  return undefined;
}

export async function getDemoState(branchId = defaultBranchId) {
  return transact(async (db) => {
    const { settings } = await prepare(db, 'FOR SHARE');
    return publicState(db, branchId, settings);
  });
}

async function memberPortalState({ db, now, settings }: ActionContext, memberId?: string, branchId?: string) {
  const member = memberId ? await findMember(db, identifier(memberId), branchId) : undefined;
  return {
    now: now.toISOString(),
    members: member ? [memberView(member, now)] : [],
    payments: [],
    passes: [],
    settings: { billing: settings.billing, fixedDay: settings.fixed_day, price: settings.price },
    dayPassPrice,
    deviceOnline: false,
    stripeEnabled: isStripeConfigured(),
  };
}

export async function getMemberPortalState(memberId?: string, branchId?: string) {
  return transact(async (db) => memberPortalState(await prepare(db, 'FOR SHARE'), memberId, branchId));
}

export async function submitMemberSignup(body: { name?: unknown; email?: unknown }) {
  return transact(async (db) => signupMember(await prepare(db), body.name, body.email));
}

export async function applyMemberDemoPayment(memberId: string) {
  return transact(async (db) => {
    const context = await prepare(db);
    if (isStripeConfigured()) throw new DemoError('Usa Stripe Sandbox para pagar esta membresía.', 409);
    const member = await findMember(db, identifier(memberId));
    if (!member.enrolled) throw new DemoError('Recepción debe registrar tu huella antes del pago.', 409);
    await recordDeskPayment(context, member, 'online_demo');
    return memberPortalState(context, memberId);
  });
}

export async function importMembersFromCsv(csv: string, mode: 'preview' | 'apply', branchId = defaultBranchId) {
  const rows = parseMemberCsv(csv);
  return transact(async (db) => {
    const { now } = await prepare(db, mode === 'apply' ? 'FOR UPDATE' : 'FOR SHARE');
    const eligible = rows.filter((row) => row.status === 'ready');
    const matches = await db.query<{ email: string }>(
      'SELECT lower(email) AS email FROM demo_members WHERE gym_id = $1 AND branch_id = $2 AND lower(email) = ANY($3::text[])',
      [gym, branchId, eligible.map((row) => row.email)],
    );
    const existing = new Set(matches.map(({ email }) => email));
    markExistingImports(eligible, existing);

    const pending = eligible.filter((row) => row.status === 'ready');
    const invalid = rows.filter((row) => row.status === 'invalid').length;
    let imported = 0;
    if (mode === 'apply' && invalid === 0 && pending.length > 0) {
      const records = pending.map((row) => ({
        id: randomUUID(),
        name: row.name,
        email: row.email,
        paid_through: row.expiry?.toISOString() ?? null,
        rolling_day: row.expiry ? localDay(row.expiry) : null,
      }));
      const inserted = await db.query<{ email: string }>(`
        INSERT INTO demo_members
          (gym_id, branch_id, id, name, email, approved, enrolled, paid_through, rolling_day, created_at)
        SELECT $1::text, $2::text, source.id, source.name, source.email, true, false,
          source.paid_through, source.rolling_day, $3::timestamptz
        FROM jsonb_to_recordset($4::jsonb)
          AS source(id uuid, name text, email text, paid_through timestamptz, rolling_day int)
        ON CONFLICT (gym_id, branch_id, email) DO NOTHING RETURNING email`,
      [gym, branchId, now.toISOString(), JSON.stringify(records)]);
      imported = inserted.length;
      const insertedEmails = new Set(inserted.map(({ email }) => email));
      markExistingImports(pending, new Set(pending.filter((row) => !insertedEmails.has(row.email)).map((row) => row.email)));
    }
    return {
      rows: rows.map(({ line, name, email, paidThroughDate, status, message }) =>
        ({ line, name, email, paidThroughDate, status, ...(message ? { message } : {}) })),
      summary: {
        ready: rows.filter((row) => row.status === 'ready').length,
        existing: rows.filter((row) => row.status === 'existing').length,
        invalid,
        imported,
      },
    };
  });
}

function markExistingImports(rows: MemberImportRow[], existing: Set<string>) {
  for (const row of rows) {
    if (existing.has(row.email)) {
      row.status = 'existing';
      row.message = 'Este correo ya está registrado. Se conservará su ficha actual.';
    }
  }
}

export async function runDemoAction(input: unknown, branchId = defaultBranchId, staffId?: string) {
  const body = object(input);
  return transact(async (db) => {
    const context = await prepare(db, 'FOR UPDATE', branchId);
    const result = await runAction(context, body, staffId);
    const changesSettings = body.action === 'advance' || body.action === 'reset' || body.action === 'settings';
    return { state: await publicState(db, branchId, changesSettings ? undefined : context.settings), result };
  });
}

type ProviderPaymentResult = { duplicate: boolean; applied: boolean } | { ignored: 'missing_member' };

export async function recordProviderPayment(payment: {
  memberId: string;
  providerReference: string;
  amount: number;
  provider?: PaymentProvider;
  paidThrough?: string;
  expectedPaidThrough?: string | null;
}, session?: DatabaseSession): Promise<ProviderPaymentResult> {
  const { memberId } = payment;
  if (!memberIdFormat.test(memberId)) return { ignored: 'missing_member' };
  if (typeof payment.providerReference !== 'string' || payment.providerReference.length === 0 || payment.providerReference.length > 300) {
    throw new DemoError('La referencia de pago no es válida.');
  }
  const invoiceEnd = payment.paidThrough === undefined ? null : new Date(payment.paidThrough);
  if (invoiceEnd && !Number.isFinite(invoiceEnd.valueOf())) throw new DemoError('La vigencia del pago no es válida.');

  async function record(db: DatabaseSession): Promise<ProviderPaymentResult> {
    const context = await prepare(db);
    const [previous] = await db.query<{ applied: boolean }>(
      'SELECT applied FROM demo_payments WHERE gym_id = $1 AND provider_reference = $2', [gym, payment.providerReference],
    );
    if (previous) return { duplicate: true, applied: previous.applied };

    const member = await lookupMember(db, memberId);
    if (!member) return { ignored: 'missing_member' };
    if (!member.approved || payment.amount !== context.settings.price) {
      throw new DemoError('El pago no coincide con la membresía.', 409);
    }

    const { expiry, anchor } = invoiceEnd === null
      ? localExpiry(context, member)
      : { expiry: invoiceEnd, anchor: member.rolling_day ?? localDay(invoiceEnd) };
    const current = iso(member.paid_through);
    const expectedMatches = payment.expectedPaidThrough === undefined || payment.expectedPaidThrough === current;
    const newer = expiry > context.now && (current === null || expiry > new Date(current));
    const applied = expectedMatches && newer;
    await addPayment(db, member.branch_id, { ...payment, memberId, method: payment.provider ?? 'stripe', now: context.now, applied });
    if (payment.providerReference.startsWith('stripe:invoice:')) {
      const invoiceId = payment.providerReference.slice('stripe:invoice:'.length);
      await db.query('UPDATE demo_payment_issues SET resolved = true WHERE gym_id = $1 AND id = $2',
        [gym, 'stripe:failed:' + invoiceId]);
    }
    if (applied) await updatePaidThrough(db, member.branch_id, memberId, expiry, anchor);
    return { duplicate: false, applied };
  }

  return session ? record(session) : transact(record);
}
