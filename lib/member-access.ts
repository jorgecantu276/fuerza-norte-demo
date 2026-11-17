import { createHash, randomBytes } from 'node:crypto';
import { transact } from './storage';

const gym = 'matamoros-demo';
import { defaultBranchId } from './branch-schema';
const memberCookie = 'fuerzanorte_member';
const lifetimeSeconds = 7 * 24 * 60 * 60;
const tokenFormat = /^[A-Za-z0-9_-]{43}$/;
const memberIdFormat = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

function hash(token: string) {
  return createHash('sha256').update(token).digest('hex');
}

export async function createMemberLink(memberId: unknown, branchId = defaultBranchId) {
  if (typeof memberId !== 'string' || !memberIdFormat.test(memberId)) return null;
  const token = randomBytes(32).toString('base64url');
  const expiresAt = new Date(Date.now() + lifetimeSeconds * 1000).toISOString();
  const rows = await transact(async (db) => {
    await db.query('DELETE FROM demo_member_links WHERE expires_at <= CURRENT_TIMESTAMP');
    return db.query<{ member_id: string }>(
      'INSERT INTO demo_member_links (token_hash, gym_id, member_id, expires_at) '
      + 'SELECT $1, gym_id, id, $2 FROM demo_members WHERE gym_id = $3 AND branch_id = $4 AND id = $5 '
      + 'RETURNING member_id',
      [hash(token), expiresAt, gym, branchId, memberId],
    );
  });
  return rows.length ? '/?vista=socio&acceso=' + token : null;
}

export async function memberFromToken(token: unknown) {
  if (typeof token !== 'string' || !tokenFormat.test(token)) return null;
  const [link] = await transact((db) => db.query<{ member_id: string }>(
    'SELECT member_id FROM demo_member_links WHERE token_hash = $1 AND gym_id = $2 AND expires_at > CURRENT_TIMESTAMP',
    [hash(token), gym],
  ));
  return link?.member_id ?? null;
}

export function getMemberAccess(request: Request) {
  const cookie = request.headers.get('cookie')?.split(';').map((entry) => entry.trim())
    .find((entry) => entry.startsWith(memberCookie + '='))?.slice(memberCookie.length + 1);
  return memberFromToken(cookie);
}

export function memberCookieHeader(request: Request, token: string) {
  const origin = process.env.APP_BASE_URL || process.env.RENDER_EXTERNAL_URL || request.url;
  const secure = new URL(origin).protocol === 'https:' ? '; Secure' : '';
  return memberCookie + '=' + token + '; Path=/; Max-Age=' + lifetimeSeconds + '; HttpOnly; SameSite=Lax' + secure;
}
