import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import { demoGymId as gym } from './branch-schema';
import { DemoError } from './domain';
import { calendarDate, expirationAfterPaidThroughDate, shiftDays } from './domain-calendar';
import { createMemberLink } from './member-access';
import { transact } from './storage';
import type { Staff } from './staff-auth';

const batchSize = 12;
const leaseMs = 120_000;
const reminderLeadDays = 3;
const memberIdPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const statusDate = new Intl.DateTimeFormat('es-MX', { dateStyle: 'long', timeZone: 'America/Matamoros' });

type ReminderState = 'accepted' | 'retry' | 'rejected' | 'uncertain' | 'cancelled';
type SendResult = { state: ReminderState; detail?: string; providerId?: string };
type WhatsAppConfig = {
  token: string; numberId: string; name: string; language: string; version: string; origin: string;
};
type Claim = {
  id: string; lease_id: string; branch_id: string; member_id: string; attempts: number;
};
type Dispatch = {
  name: string; phone: string; paid_through_date: string;
};

function configuredSecret() {
  const secret = process.env.WHATSAPP_JOB_SECRET?.trim();
  return secret && secret.length >= 32 ? secret : null;
}

function whatsappConfig(): WhatsAppConfig | null {
  const token = process.env.WHATSAPP_ACCESS_TOKEN?.trim();
  const numberId = process.env.WHATSAPP_PHONE_NUMBER_ID?.trim();
  const name = process.env.WHATSAPP_TEMPLATE_NAME?.trim();
  const language = process.env.WHATSAPP_TEMPLATE_LANGUAGE?.trim();
  const version = process.env.WHATSAPP_GRAPH_VERSION?.trim();
  const base = process.env.APP_BASE_URL ?? process.env.RENDER_EXTERNAL_URL;
  if (!configuredSecret() || !token || !numberId || !/^\d{6,24}$/.test(numberId)
    || !name || !/^[a-z0-9_]{1,128}$/.test(name) || !language || !/^[a-z]{2,3}(?:_[A-Z]{2})?$/.test(language)
    || !version || !/^v\d{1,3}\.0$/.test(version) || !base) return null;
  try {
    const url = new URL(base);
    if (url.protocol !== 'https:' || url.username || url.password) return null;
    return { token, numberId, name, language, version, origin: url.origin };
  } catch {
    return null;
  }
}

export function validWhatsappJobAuthorization(request: Request) {
  const secret = configuredSecret();
  const authorization = request.headers.get('authorization');
  if (!secret || !authorization?.startsWith('Bearer ')) return false;
  const desired = createHash('sha256').update(secret).digest();
  const received = createHash('sha256').update(authorization.slice(7)).digest();
  return timingSafeEqual(desired, received);
}

export async function getWhatsappSettings(branchId: string, rawSearch = '') {
  const search = rawSearch.trim().slice(0, 100);
  return transact(async (db) => {
    const [setting] = await db.query<{ enabled: boolean }>(
      'SELECT enabled FROM demo_whatsapp_settings WHERE gym_id = $1 AND branch_id = $2', [gym, branchId],
    );
    const contacts = await db.query<{ id: string; name: string; phone: string; consented: boolean }>(`
      SELECT m.id, m.name, c.phone, w.phone IS NOT NULL AS consented
      FROM demo_members m
      JOIN demo_member_contacts c ON c.gym_id = m.gym_id AND c.member_id = m.id
      LEFT JOIN demo_whatsapp_consents w ON w.gym_id = c.gym_id AND w.member_id = c.member_id AND w.phone = c.phone
      WHERE m.gym_id = $1 AND m.branch_id = $2
        AND ($3 = '' OR position(lower($3) IN lower(m.name)) > 0 OR position($3 IN c.phone) > 0)
      ORDER BY m.name, m.id LIMIT 25`, [gym, branchId, search]);
    const recent = await db.query<{
      id: string; memberName: string; paidThroughDate: string; state: string; updatedAt: string; detail: string | null;
    }>(`
      SELECT r.id, m.name AS "memberName", r.paid_through_date::text AS "paidThroughDate",
        r.state, r.updated_at AS "updatedAt", r.detail
      FROM demo_whatsapp_reminders r
      JOIN demo_members m ON m.gym_id = r.gym_id AND m.id = r.member_id AND m.branch_id = r.branch_id
      WHERE r.gym_id = $1 AND r.branch_id = $2
      ORDER BY r.updated_at DESC, r.id LIMIT 12`, [gym, branchId]);
    return { enabled: setting?.enabled ?? false, configured: Boolean(whatsappConfig()), contacts, recent };
  });
}

export async function getWhatsappContact(branchId: string, memberId: string) {
  if (!memberIdPattern.test(memberId)) throw new DemoError('El socio no es válido.');
  const [contact] = await transact((db) => db.query<{ phone: string | null; consented: boolean }>(`
    SELECT c.phone, w.phone IS NOT NULL AS consented
    FROM demo_members m
    LEFT JOIN demo_member_contacts c ON c.gym_id = m.gym_id AND c.member_id = m.id
    LEFT JOIN demo_whatsapp_consents w ON w.gym_id = c.gym_id AND w.member_id = c.member_id AND w.phone = c.phone
    WHERE m.gym_id = $1 AND m.branch_id = $2 AND m.id = $3`, [gym, branchId, memberId]));
  if (!contact) throw new DemoError('No encontramos a este socio.', 404);
  return contact;
}

export async function updateWhatsappSettings(branchId: string, staff: Staff, change: Record<string, unknown>) {
  if (typeof change.enabled === 'boolean' && change.memberId === undefined) {
    if (staff.role !== 'admin') throw new DemoError('Solo administración puede activar los recordatorios.', 403);
    if (change.enabled && !whatsappConfig()) throw new DemoError('Configura WhatsApp para activar los recordatorios.', 409);
    await transact((db) => db.query(`
      INSERT INTO demo_whatsapp_settings (gym_id, branch_id, enabled) VALUES ($1, $2, $3)
      ON CONFLICT (gym_id, branch_id) DO UPDATE SET enabled = EXCLUDED.enabled`, [gym, branchId, change.enabled]));
    return { enabled: change.enabled };
  }

  const { memberId, consented } = change;
  if (typeof memberId !== 'string' || !memberIdPattern.test(memberId) || typeof consented !== 'boolean') {
    throw new DemoError('Elige un socio y registra su permiso.');
  }
  const evidence = typeof change.evidence === 'string' ? change.evidence.trim() : '';
  if (consented && (evidence.length < 2 || evidence.length > 250)) {
    throw new DemoError('Indica dónde quedó registrado el permiso, con un máximo de 250 caracteres.');
  }

  return transact(async (db) => {
    const [member] = await db.query<{ id: string }>(
      'SELECT id FROM demo_members WHERE gym_id = $1 AND branch_id = $2 AND id = $3 FOR UPDATE', [gym, branchId, memberId],
    );
    if (!member) throw new DemoError('No encontramos a este socio.', 404);
    if (!consented) {
      await db.query('DELETE FROM demo_whatsapp_consents WHERE gym_id = $1 AND member_id = $2', [gym, memberId]);
      return { consented };
    }
    const [contact] = await db.query<{ phone: string }>(
      'SELECT phone FROM demo_member_contacts WHERE gym_id = $1 AND member_id = $2 FOR UPDATE', [gym, memberId],
    );
    if (!contact) throw new DemoError('Guarda primero el número de WhatsApp del socio.', 409);
    if (contact.phone !== change.phone) throw new DemoError('El número cambió. Vuelve a revisar el permiso.', 409);
    await db.query(`
      INSERT INTO demo_whatsapp_consents (gym_id, member_id, phone, consented_by, evidence)
      VALUES ($1, $2, $3, $4, $5)
      ON CONFLICT (gym_id, member_id) DO UPDATE SET phone = EXCLUDED.phone,
        consented_by = EXCLUDED.consented_by, evidence = EXCLUDED.evidence, consented_at = CURRENT_TIMESTAMP`,
    [gym, memberId, contact.phone, staff.id, evidence]);
    return { consented };
  });
}

async function claimReminders(now: Date) {
  const horizon = expirationAfterPaidThroughDate(calendarDate(shiftDays(now, reminderLeadDays)));
  if (!horizon) throw new Error('Invalid WhatsApp date range');
  const at = now.toISOString();
  const leaseUntil = new Date(now.getTime() + leaseMs).toISOString();
  const lease = randomUUID();
  return transact(async (db) => {
    await db.query(`
      UPDATE demo_whatsapp_reminders
      SET state = 'uncertain', lease_id = NULL, lease_until = NULL, next_retry_at = NULL,
        updated_at = $2, detail = 'Meta pudo haber recibido el mensaje. Revisa antes de enviarlo de nuevo.'
      WHERE gym_id = $1 AND state = 'sending' AND lease_until <= $2`, [gym, at]);
    const candidates = await db.query<{ member_id: string; branch_id: string; paid_through_at: Date | string; paid_through_date: string }>(`
      SELECT m.id AS member_id, m.branch_id, m.paid_through AS paid_through_at,
        ((m.paid_through - INTERVAL '1 millisecond') AT TIME ZONE 'America/Matamoros')::date::text AS paid_through_date
      FROM demo_members m
      JOIN demo_whatsapp_settings s ON s.gym_id = m.gym_id AND s.branch_id = m.branch_id AND s.enabled
      JOIN demo_whatsapp_consents w ON w.gym_id = m.gym_id AND w.member_id = m.id
      JOIN demo_member_contacts c ON c.gym_id = w.gym_id AND c.member_id = w.member_id AND c.phone = w.phone
      LEFT JOIN demo_whatsapp_reminders r ON r.gym_id = m.gym_id AND r.member_id = m.id AND r.paid_through_date =
        ((m.paid_through - INTERVAL '1 millisecond') AT TIME ZONE 'America/Matamoros')::date
      WHERE m.gym_id = $1 AND m.approved AND m.paid_through > $2 AND m.paid_through <= $3
        AND (r.id IS NULL OR (r.state = 'leased' AND r.lease_until <= $2)
          OR (r.state = 'retry' AND r.next_retry_at <= $2))
      ORDER BY m.paid_through, m.id LIMIT $4 FOR UPDATE OF m SKIP LOCKED`,
    [gym, at, horizon.toISOString(), batchSize]);
    const claims: Claim[] = [];
    for (const candidate of candidates) {
      const [claim] = await db.query<Claim>(`
        INSERT INTO demo_whatsapp_reminders AS r
          (id, gym_id, branch_id, member_id, paid_through_at, paid_through_date, state, lease_id, lease_until, updated_at)
        VALUES ($1,$2,$3,$4,$5,$6,'leased',$7,$8,$9)
        ON CONFLICT (gym_id, member_id, paid_through_date) DO UPDATE SET state = 'leased',
          paid_through_at = EXCLUDED.paid_through_at, branch_id = EXCLUDED.branch_id,
          lease_id = EXCLUDED.lease_id, lease_until = EXCLUDED.lease_until,
          next_retry_at = NULL, updated_at = EXCLUDED.updated_at
        WHERE (r.state = 'leased' AND r.lease_until <= EXCLUDED.updated_at)
          OR (r.state = 'retry' AND r.next_retry_at <= EXCLUDED.updated_at)
        RETURNING id, lease_id, branch_id, member_id, attempts`,
      [randomUUID(), gym, candidate.branch_id, candidate.member_id, candidate.paid_through_at,
        candidate.paid_through_date, lease, leaseUntil, at]);
      if (claim) claims.push(claim);
    }
    return claims;
  });
}

async function beginSend(claim: Claim, now: Date) {
  const at = now.toISOString();
  return transact(async (db) => {
    const [recipient] = await db.query<Dispatch>(`
      SELECT m.name, c.phone, r.paid_through_date::text
      FROM demo_whatsapp_reminders r
      JOIN demo_whatsapp_settings s ON s.gym_id = r.gym_id AND s.branch_id = r.branch_id AND s.enabled
      JOIN demo_members m ON m.gym_id = r.gym_id AND m.id = r.member_id AND m.branch_id = r.branch_id
        AND m.approved AND m.paid_through = r.paid_through_at AND m.paid_through > $4
      JOIN demo_whatsapp_consents w ON w.gym_id = m.gym_id AND w.member_id = m.id
      JOIN demo_member_contacts c ON c.gym_id = w.gym_id AND c.member_id = w.member_id AND c.phone = w.phone
      WHERE r.gym_id = $1 AND r.id = $2 AND r.lease_id = $3 AND r.state = 'leased' AND r.lease_until > $4
      FOR UPDATE OF r`, [gym, claim.id, claim.lease_id, at]);
    if (!recipient) {
      await db.query(`
        UPDATE demo_whatsapp_reminders SET state = 'cancelled', lease_id = NULL, lease_until = NULL, updated_at = $4,
          detail = 'Cambió la vigencia, el permiso o la configuración antes del envío.'
        WHERE gym_id = $1 AND id = $2 AND lease_id = $3 AND state = 'leased'`, [gym, claim.id, claim.lease_id, at]);
      return null;
    }
    await db.query(`
      UPDATE demo_whatsapp_reminders SET state = 'sending', attempts = attempts + 1,
        lease_until = $5, updated_at = $4 WHERE gym_id = $1 AND id = $2 AND lease_id = $3`,
    [gym, claim.id, claim.lease_id, at, new Date(now.getTime() + leaseMs).toISOString()]);
    return recipient;
  });
}

async function sendReminder(config: WhatsAppConfig, recipient: Dispatch, link: string, transport: typeof fetch): Promise<SendResult> {
  const token = new URL(link, config.origin).searchParams.get('acceso');
  if (!token) return { state: 'rejected', detail: 'No se encontró el enlace del socio.' };
  const name = recipient.name.replace(/\s+/g, ' ').trim();
  const due = statusDate.format(new Date(recipient.paid_through_date + 'T12:00:00Z'));
  let response: Response;
  try {
    response = await transport('https://graph.facebook.com/' + config.version + '/' + config.numberId + '/messages', {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(7000),
      headers: { Authorization: 'Bearer ' + config.token, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        to: recipient.phone.slice(1),
        type: 'template',
        template: {
          name: config.name,
          language: { code: config.language },
          components: [
            { type: 'body', parameters: [{ type: 'text', text: name }, { type: 'text', text: due }] },
            { type: 'button', sub_type: 'url', index: '0', parameters: [{ type: 'text', text: token }] },
          ],
        },
      }),
    });
  } catch {
    return { state: 'uncertain', detail: 'No llegó una respuesta de Meta. Revisa antes de enviarlo de nuevo.' };
  }
  if (response.status === 429) return { state: 'retry', detail: 'Meta limitó temporalmente el envío.' };
  if (response.status >= 500) return { state: 'uncertain', detail: 'Meta devolvió un error y pudo haber recibido el mensaje.' };
  if (!response.ok) return { state: 'rejected', detail: 'Meta rechazó el envío. Revisa la plantilla y el número.' };
  const data = await response.json().catch(() => null) as { messages?: { id?: unknown }[] } | null;
  const id = data?.messages?.[0]?.id;
  if (typeof id !== 'string' || !id || id.length > 200) {
    return { state: 'uncertain', detail: 'Meta no devolvió el identificador del mensaje.' };
  }
  return { state: 'accepted', providerId: id };
}

async function finishReminder(claim: Claim, result: SendResult, now: Date) {
  const retryAt = result.state === 'retry' && claim.attempts < 2
    ? new Date(now.getTime() + (5 * 60_000 * 2 ** claim.attempts)).toISOString()
    : null;
  const state = result.state === 'retry' && !retryAt ? 'rejected' : result.state;
  await transact((db) => db.query(`
    UPDATE demo_whatsapp_reminders SET state = $4, detail = $5, provider_id = $6,
      next_retry_at = $7, lease_id = NULL, lease_until = NULL, updated_at = $8
    WHERE gym_id = $1 AND id = $2 AND lease_id = $3 AND state = 'sending'`,
  [gym, claim.id, claim.lease_id, state, result.detail ?? null, result.providerId ?? null, retryAt, now.toISOString()]));
  return state;
}

export async function processWhatsappReminders({ now = new Date(), transport = fetch }: { now?: Date; transport?: typeof fetch } = {}) {
  const config = whatsappConfig();
  if (!config) throw new DemoError('El envío automático de WhatsApp todavía no está configurado.', 503);
  const claims = await claimReminders(now);
  const summary = { claimed: claims.length, accepted: 0, retry: 0, rejected: 0, uncertain: 0, cancelled: 0 };
  for (let start = 0; start < claims.length; start += 4) {
    const outcomes = await Promise.all(claims.slice(start, start + 4).map(async (claim) => {
      const recipient = await beginSend(claim, now);
      if (!recipient) return 'cancelled' as const;
      let link: string | null;
      try {
        link = await createMemberLink(claim.member_id, claim.branch_id);
      } catch {
        return finishReminder(claim, { state: 'retry', detail: 'No se pudo preparar el enlace.' }, now);
      }
      const result = link ? await sendReminder(config, recipient, link, transport)
        : { state: 'cancelled' as const, detail: 'La ficha del socio cambió antes del envío.' };
      return finishReminder(claim, result, now);
    }));
    for (const outcome of outcomes) summary[outcome]++;
  }
  return summary;
}
