import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { demoGymId as gym } from './branch-schema';
import { claimDeskTerminal, releaseDeskTerminal } from './desk-terminal';
import { DemoError, recordProviderPayment } from './domain';
import { transact, type DatabaseSession } from './storage';

const endpoint = 'https://api.payclip.io/f2f/pinpad/v1/payment';
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const serialFormat = /^[a-z0-9-]{6,48}$/i;
const providerIdFormat = /^pinpad-[a-z0-9-]{12,64}$/i;
const webhookSignatureFormat = /^[a-f0-9]{64}$/;

type Status = 'pending' | 'paid' | 'review' | 'failed' | 'cancelled';
type Attempt = {
  id: string;
  branch_id: string;
  member_id: string;
  terminal_serial: string;
  provider_id: string | null;
  expected_paid_through: string | null;
  amount: number;
  status: Status;
  created_at: Date | string;
  finished_at: Date | string | null;
};

export function clipConfig() {
  if (process.env.CLIP_PINPAD_LIVE_ENABLED !== 'true') return null;
  const token = process.env.CLIP_PINPAD_BASIC_TOKEN?.trim().replace(/^Basic +/i, '');
  const secret = process.env.CLIP_PINPAD_WEBHOOK_SECRET;
  const site = process.env.APP_BASE_URL || process.env.RENDER_EXTERNAL_URL;
  if (!token || !/^[a-z0-9+/]{8,320}={0,2}$/i.test(token)
    || !secret || secret.length < 32 || secret.length > 256 || !site) return null;
  const credential = Buffer.from(token, 'base64').toString('utf8');
  if (!/^[^:\s]+:[^:\s]+$/.test(credential) || credential.startsWith('test_')) return null;
  try {
    const url = new URL(site);
    if (url.protocol !== 'https:' || url.username || url.password) return null;
    const mapping: unknown = JSON.parse(process.env.CLIP_PINPAD_TERMINALS || '{}');
    if (!mapping || typeof mapping !== 'object' || Array.isArray(mapping)) return null;
    const terminals = new Map<string, string>();
    for (const [branch, serial] of Object.entries(mapping)) {
      if (!/^[a-z0-9-]{1,80}$/i.test(branch) || typeof serial !== 'string' || !serialFormat.test(serial)) return null;
      terminals.set(branch, serial);
    }
    if (terminals.size === 0 || new Set([...terminals.values()].map((serial) => serial.toUpperCase())).size !== terminals.size) return null;
    return { token, secret, terminals, origin: url.origin };
  } catch {
    return null;
  }
}

type Config = NonNullable<ReturnType<typeof clipConfig>>;
type PinPadCharge = {
  status?: string;
  amount?: unknown;
  paid_amount?: unknown;
  amount_refunded?: unknown;
  currency?: string;
  type?: string;
  transaction_id?: string;
  device?: { id?: string };
};
type PinPadPayment = {
  pinpad_request_id?: string;
  pinpadRequestId?: string;
  reference?: string;
  serial_number_pos?: string;
  status?: string;
  amount?: unknown;
  amount_paid?: unknown;
  tip_amount?: unknown;
  detail?: { results?: PinPadCharge[]; pages?: { total_results?: number } };
};

export function isClipAttemptId(value: unknown): value is string {
  return typeof value === 'string' && uuid.test(value);
}

function isProviderId(value: unknown): value is string {
  return typeof value === 'string' && providerIdFormat.test(value);
}

function webhookDigest(config: Config, id: string) {
  return createHmac('sha256', config.secret).update('clip-pinpad:' + id).digest();
}

export function isClipWebhookAuthorized(config: Config, id: unknown, key: unknown): id is string {
  return isClipAttemptId(id) && typeof key === 'string' && webhookSignatureFormat.test(key)
    && timingSafeEqual(webhookDigest(config, id), Buffer.from(key, 'hex'));
}

function cents(value: unknown) {
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  const decimal = String(value);
  if (!/^\d{1,9}(\.\d{1,2})?$/.test(decimal)) return null;
  const amount = Math.round(Number(decimal) * 100);
  return Number.isSafeInteger(amount) ? amount : null;
}

function view(attempt: Attempt) {
  const unanswered = attempt.status === 'pending' && !attempt.provider_id
    && new Date(attempt.created_at).valueOf() < Date.now() - 15_000;
  const requiresTerminal = !attempt.finished_at && (unanswered || attempt.status === 'review');
  return {
    id: attempt.id, status: requiresTerminal ? 'pending' as const : attempt.status, amount: attempt.amount,
    ...(requiresTerminal ? { requiresTerminal } : {}),
  };
}

function claim(attempt: Attempt) {
  return { branchId: attempt.branch_id, memberId: attempt.member_id, provider: 'clip' as const, attemptId: attempt.id };
}

function findAttempt(id: string, scope?: { branchId: string; memberId: string }) {
  return transact(async (db) => {
    const [attempt] = scope
      ? await db.query<Attempt>(
        'SELECT * FROM demo_clip_attempts WHERE gym_id = $1 AND id = $2 AND branch_id = $3 AND member_id = $4',
        [gym, id, scope.branchId, scope.memberId],
      )
      : await db.query<Attempt>('SELECT * FROM demo_clip_attempts WHERE gym_id = $1 AND id = $2', [gym, id]);
    return attempt;
  });
}

export async function findClipCheckout(branchId: string, memberId: string) {
  const [attempt] = await transact((db) => db.query<Attempt>(
    'SELECT * FROM demo_clip_attempts WHERE gym_id = $1 AND branch_id = $2 AND member_id = $3 '
    + 'ORDER BY (finished_at IS NULL) DESC, created_at DESC LIMIT 1', [gym, branchId, memberId],
  ));
  return attempt ? view(attempt) : null;
}

async function reserveCheckout(terminal: string, branchId: string, memberId: string) {
  return transact(async (db) => {
    await db.query('SELECT id FROM demo_gyms WHERE id = $1 FOR UPDATE', [gym]);
    const [member] = await db.query<{ approved: boolean; enrolled: boolean; paid_through: Date | string | null; price: number }>(
      'SELECT m.approved, m.enrolled, m.paid_through, g.price FROM demo_members m JOIN demo_gyms g ON g.id = m.gym_id '
      + 'WHERE m.gym_id = $1 AND m.branch_id = $2 AND m.id = $3', [gym, branchId, memberId],
    );
    if (!member) throw new DemoError('No se encontró al socio.', 404);
    if (!member.approved) throw new DemoError('Aprueba al socio antes de cobrar.', 409);
    if (!member.enrolled) throw new DemoError('Registra la huella del socio antes de cobrar.', 409);

    const [existing] = await db.query<Attempt>(
      'SELECT * FROM demo_clip_attempts WHERE gym_id = $1 AND branch_id = $2 AND member_id = $3 '
      + "AND (finished_at IS NULL OR (status IN ('paid','review') AND finished_at > CURRENT_TIMESTAMP - interval '2 minutes')) "
      + 'ORDER BY (finished_at IS NULL) DESC, created_at DESC LIMIT 1',
      [gym, branchId, memberId],
    );
    if (existing) return { attempt: existing, created: false };
    const [busy] = await db.query('SELECT id FROM demo_clip_attempts WHERE terminal_serial = $1 AND finished_at IS NULL', [terminal]);
    if (busy) throw new DemoError('Hay un cobro pendiente en esta terminal Clip.', 409);

    const id = randomUUID();
    await claimDeskTerminal(db, { branchId, memberId, provider: 'clip', attemptId: id });
    const expected = member.paid_through === null ? null : new Date(member.paid_through).toISOString();
    const [attempt] = await db.query<Attempt>(
      'INSERT INTO demo_clip_attempts (id,gym_id,branch_id,member_id,amount,expected_paid_through,terminal_serial) '
      + 'VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *', [id, gym, branchId, memberId, member.price, expected, terminal],
    );
    return { attempt, created: true };
  });
}

async function saveStatus(db: DatabaseSession, attempt: Attempt, status: Status, finished: boolean) {
  // A callback can complete the attempt while the create request is still returning.
  const [updated] = await db.query<Attempt>(
    'UPDATE demo_clip_attempts SET status = $2, finished_at = CASE WHEN $3 THEN CURRENT_TIMESTAMP ELSE NULL END '
    + 'WHERE id = $1 AND finished_at IS NULL RETURNING *', [attempt.id, status, finished],
  );
  if (updated && finished) await releaseDeskTerminal(db, claim(updated));
  if (updated) return view(updated);
  const [current] = await db.query<Attempt>('SELECT * FROM demo_clip_attempts WHERE id = $1', [attempt.id]);
  return view(current ?? attempt);
}

function setStatus(attempt: Attempt, status: Status, finished: boolean) {
  return transact((db) => saveStatus(db, attempt, status, finished));
}

async function bindProviderId(attempt: Attempt, id: string) {
  const [updated] = await transact((db) => db.query<Attempt>(
    'UPDATE demo_clip_attempts SET provider_id = $2 WHERE id = $1 AND (provider_id IS NULL OR provider_id = $2) RETURNING *',
    [attempt.id, id],
  ));
  return updated;
}

function requestClip(config: Config, target: URL | string, body?: object) {
  return fetch(target, {
    method: body ? 'POST' : 'GET',
    headers: {
      Authorization: 'Basic ' + config.token,
      ...(body ? { 'Content-Type': 'application/json' } : { 'Pinpad-Include-Detail': 'true' }),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
    cache: 'no-store',
    redirect: 'error',
    signal: AbortSignal.timeout(7000),
  });
}

export async function createClipCheckout(config: Config, branchId: string, memberId: string) {
  const terminal = config.terminals.get(branchId);
  if (!terminal) throw new DemoError('Clip no está configurado en esta sucursal.', 503);
  const { attempt, created } = await reserveCheckout(terminal, branchId, memberId);
  if (!created) return view(attempt);
  const callback = new URL('/api/clip/webhook', config.origin);
  callback.searchParams.set('attempt', attempt.id);
  callback.searchParams.set('key', webhookDigest(config, attempt.id).toString('hex'));
  let payment: PinPadPayment | null;
  try {
    const response = await requestClip(config, endpoint, {
      amount: (attempt.amount / 100).toFixed(2),
      reference: attempt.id,
      serial_number_pos: terminal,
      webhook_url: callback.toString(),
      preferences: {
        is_tip_enabled: false, is_msi_enabled: false, is_mci_enabled: false,
        is_dcc_enabled: false, is_retry_enabled: false, is_split_payment_enabled: false,
      },
    });
    if (!response.ok) {
      if (response.status === 401 || response.status === 403) return setStatus(attempt, 'failed', true);
      if (response.status === 400) {
        const rejection = await response.json().catch(() => null) as { code?: string } | null;
        if (rejection?.code === 'ERR10_04' || rejection?.code === 'ERROR_BODY_STRUCTURE') return setStatus(attempt, 'failed', true);
      }
      return setStatus(attempt, 'review', false);
    }
    payment = await response.json() as PinPadPayment;
  } catch {
    payment = null;
  }
  const id = payment?.pinpad_request_id ?? payment?.pinpadRequestId;
  if (!isProviderId(id) || payment?.reference !== attempt.id || cents(payment.amount) !== attempt.amount
    || payment.serial_number_pos !== terminal) return setStatus(attempt, 'review', false);
  const bound = await bindProviderId(attempt, id);
  return bound ? view(bound) : setStatus(attempt, 'review', false);
}

function confirmedCharge(payment: PinPadPayment, attempt: Attempt) {
  if (cents(payment.amount_paid) !== attempt.amount || cents(payment.tip_amount) !== 0) return false;
  const results = payment.detail?.results;
  if (!Array.isArray(results) || (payment.detail?.pages?.total_results ?? results.length) !== results.length) return false;
  const approved = results.filter((charge) => charge?.status === 'approved');
  if (approved.length !== 1) return false;
  const [charge] = approved;
  return charge.type === 'pos' && charge.currency === 'MXN' && charge.device?.id === attempt.terminal_serial
    && cents(charge.amount) === attempt.amount && cents(charge.paid_amount) === attempt.amount
    && cents(charge.amount_refunded) === 0 && isClipAttemptId(charge.transaction_id);
}

async function reconcile(config: Config, original: Attempt, id: string) {
  if (original.finished_at || (original.provider_id && original.provider_id !== id)) return view(original);
  const target = new URL(endpoint);
  target.searchParams.set('pinpadRequestId', id);
  let payment: PinPadPayment;
  try {
    const response = await requestClip(config, target);
    if (!response.ok) throw new Error('Clip request failed');
    payment = await response.json() as PinPadPayment;
  } catch {
    throw new DemoError('Clip no respondió. Consulta el cobro de nuevo.', 503);
  }
  if ((payment?.pinpad_request_id ?? payment?.pinpadRequestId) !== id || payment.reference !== original.id
    || cents(payment.amount) !== original.amount
    || (payment.serial_number_pos !== undefined && payment.serial_number_pos !== original.terminal_serial)) return view(original);

  const attempt = original.provider_id ? original : await bindProviderId(original, id);
  if (!attempt || attempt.finished_at) return view(attempt ?? original);
  switch (payment.status) {
    case 'CANCELED':
    case 'CANCELLED':
    case 'REJECTED': {
      const results = payment.detail?.results;
      if ((payment.amount_paid !== undefined && cents(payment.amount_paid) !== 0)
        || (results !== undefined && (!Array.isArray(results) || results.some((charge) => charge?.status === 'approved')))) {
        return setStatus(attempt, 'review', false);
      }
      return setStatus(attempt, payment.status === 'REJECTED' ? 'failed' : 'cancelled', true);
    }
    case 'APPROVED':
    case 'COMPLETED': {
      if (!confirmedCharge(payment, attempt)) return setStatus(attempt, 'review', false);
      return transact(async (db) => {
        await db.query('SELECT id FROM demo_gyms WHERE id = $1 FOR UPDATE', [gym]);
        const [current] = await db.query<Attempt>('SELECT * FROM demo_clip_attempts WHERE id = $1 FOR UPDATE', [attempt.id]);
        if (!current || current.finished_at) return view(current ?? attempt);
        const result = await recordProviderPayment({
          memberId: current.member_id, expectedPaidThrough: current.expected_paid_through,
          amount: current.amount, provider: 'clip', providerReference: 'clip:pinpad:' + id,
        }, db);
        return saveStatus(db, current, 'applied' in result && result.applied ? 'paid' : 'review', true);
      });
    }
    default:
      return view(attempt);
  }
}

export async function reconcileClipCheckout(config: Config, branchId: string, memberId: string, id: string) {
  const attempt = await findAttempt(id, { branchId, memberId });
  if (!attempt) throw new DemoError('No se encontró el cobro.', 404);
  return attempt.provider_id ? reconcile(config, attempt, attempt.provider_id) : view(attempt);
}

export async function reconcileClipWebhook(config: Config, attemptId: string, event: Record<string, unknown>) {
  const { id, origin, event_type: type } = event;
  if (!isProviderId(id) || origin !== 'pinpad-payments-api' || type !== 'PINPAD_INTENT_STATUS_CHANGED') return;
  const attempt = await findAttempt(attemptId);
  if (attempt) await reconcile(config, attempt, id);
}
