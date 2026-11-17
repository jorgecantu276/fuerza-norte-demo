import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { demoGymId } from './branch-schema';
import { memberFromToken } from './member-access';
import { StaffAuthError } from './staff-auth';
import { transact } from './storage';

const tokenPattern = /^[A-Za-z0-9_-]{43}$/;
const sessionLifetime = 30 * 24 * 60 * 60 * 1000;
const digest = (value: string) => createHash('sha256').update(value).digest('hex');

export function mobileBearer(request: Request) {
  const authorization = request.headers.get('authorization');
  const match = authorization && /^Bearer ([A-Za-z0-9_-]{43})$/i.exec(authorization);
  return match ? match[1] : null;
}

export async function getMobileMemberId(request: Request) {
  const token = mobileBearer(request);
  if (!token) return null;
  const [session] = await transact((db) => db.query<{ member_id: string }>(`
    SELECT session.member_id FROM demo_mobile_sessions session
    WHERE session.token_hash = $1 AND session.gym_id = $2 AND session.revoked_at IS NULL
      AND session.expires_at > CURRENT_TIMESTAMP
      AND NOT EXISTS (
        SELECT 1 FROM demo_member_deletion_requests deletion
        WHERE deletion.gym_id = session.gym_id AND deletion.member_id = session.member_id
      )`, [digest(token), demoGymId]));
  return session?.member_id ?? null;
}

export async function authenticateMobileMember(request: Request) {
  const token = mobileBearer(request);
  if (!token) throw new StaffAuthError('Inicia sesión con el enlace de tu gimnasio.', 401);
  const [context] = await transact((db) => db.query<{ member_id: string; branch_id: string }>(`
    SELECT member.id AS member_id, member.branch_id
    FROM demo_mobile_sessions session
    JOIN demo_members member ON (member.gym_id, member.id) = (session.gym_id, session.member_id)
    WHERE session.token_hash = $1 AND session.gym_id = $2 AND session.revoked_at IS NULL
      AND session.expires_at > CURRENT_TIMESTAMP
      AND NOT EXISTS (
        SELECT 1 FROM demo_member_deletion_requests deletion
        WHERE deletion.gym_id = member.gym_id AND deletion.member_id = member.id
      )`, [digest(token), demoGymId]));
  if (!context) throw new StaffAuthError('Tu sesión terminó. Pide un nuevo enlace en recepción.', 401);
  return { memberId: context.member_id, branchId: context.branch_id };
}

export async function createMobileSession(input: Record<string, unknown>) {
  const invite = input.inviteToken;
  if (typeof invite !== 'string' || !tokenPattern.test(invite)) {
    throw new StaffAuthError('Pega el enlace de acceso que te envió recepción.', 400);
  }
  const memberId = await memberFromToken(invite);
  if (!memberId) throw new StaffAuthError('El enlace venció. Pide uno nuevo en recepción.', 401);
  const token = randomBytes(32).toString('base64url');
  const expiresAt = new Date(Date.now() + sessionLifetime).toISOString();
  await transact(async (db) => {
    // Lock the member to serialize simultaneous invitation redemption and deletion requests.
    const [member] = await db.query('SELECT id FROM demo_members WHERE gym_id = $1 AND id = $2 FOR UPDATE', [demoGymId, memberId]);
    if (!member) throw new StaffAuthError('No encontramos tu membresía.', 401);
    const [link] = await db.query('SELECT token_hash FROM demo_member_links WHERE gym_id = $1 AND member_id = $2 AND token_hash = $3 AND expires_at > CURRENT_TIMESTAMP', [demoGymId, memberId, digest(invite)]);
    if (!link) throw new StaffAuthError('El enlace venció. Pide uno nuevo en recepción.', 401);
    const [deletion] = await db.query('SELECT id FROM demo_member_deletion_requests WHERE gym_id = $1 AND member_id = $2', [demoGymId, memberId]);
    if (deletion) throw new StaffAuthError('Tu solicitud de eliminación está en proceso. Contacta a tu gimnasio.', 409);
    const [previous] = await db.query('SELECT token_hash FROM demo_mobile_sessions WHERE invite_hash = $1', [digest(invite)]);
    if (previous) throw new StaffAuthError('Este enlace ya se usó en la app. Pide uno nuevo en recepción.', 409);
    await db.query(`INSERT INTO demo_mobile_sessions (token_hash, invite_hash, gym_id, member_id, expires_at)
      VALUES ($1,$2,$3,$4,$5)`, [digest(token), digest(invite), demoGymId, memberId, expiresAt]);
  });
  return { token, expiresAt };
}

export async function revokeMobileSession(request: Request) {
  await authenticateMobileMember(request);
  await transact((db) => db.query('UPDATE demo_mobile_sessions SET revoked_at = CURRENT_TIMESTAMP WHERE token_hash = $1 AND gym_id = $2', [digest(mobileBearer(request)!), demoGymId]));
  return { ok: true };
}

export async function requestMemberDeletion(request: Request) {
  const { memberId } = await authenticateMobileMember(request);
  return transact(async (db) => {
    await db.query('SELECT id FROM demo_members WHERE gym_id = $1 AND id = $2 FOR UPDATE', [demoGymId, memberId]);
    const [deletion] = await db.query<{ id: string }>(`INSERT INTO demo_member_deletion_requests (id, gym_id, member_id)
      VALUES ($1,$2,$3) ON CONFLICT (gym_id, member_id) DO UPDATE SET member_id = EXCLUDED.member_id RETURNING id`, [randomUUID(), demoGymId, memberId]);
    await db.query('UPDATE demo_mobile_sessions SET revoked_at = CURRENT_TIMESTAMP WHERE gym_id = $1 AND member_id = $2', [demoGymId, memberId]);
    await db.query('DELETE FROM demo_member_links WHERE gym_id = $1 AND member_id = $2', [demoGymId, memberId]);
    await db.query('DELETE FROM demo_check_in_codes WHERE gym_id = $1 AND member_id = $2', [demoGymId, memberId]);
    return { requestId: deletion.id, status: 'requested' as const };
  });
}
