import { demoGymId } from './branch-schema';
import { StaffAuthError } from './staff-auth';
import { transact, type DatabaseSession } from './storage';

export type DeskTerminalProvider = 'clip' | 'mercadopago_point';

export type PendingDeskTerminal = {
  id: string;
  memberId: string;
  memberName: string;
  provider: 'clip' | 'point';
  amount: number;
  status: 'pending';
  requiresTerminal?: boolean;
  createdAt: string;
};

export function clipNeedsTerminal(status: string, hasProviderId: boolean, createdAt: Date) {
  return status === 'review'
    || (status === 'pending' && !hasProviderId && createdAt.valueOf() < Date.now() - 15_000);
}

export async function listPendingDeskTerminals(branchId: string): Promise<PendingDeskTerminal[]> {
  const rows = await transact((db) => db.query<{
    id: string;
    member_id: string;
    member_name: string;
    provider: DeskTerminalProvider;
    amount: number;
    created_at: Date | string;
    clip_status: string | null;
    clip_has_provider_id: boolean;
    point_requires_terminal: boolean | null;
  }>(`
    SELECT claim.attempt_id AS id, claim.member_id, member.name AS member_name, claim.provider,
      COALESCE(clip.amount, point.amount) AS amount,
      COALESCE(clip.created_at, point.created_at) AS created_at,
      clip.status AS clip_status, clip.provider_id IS NOT NULL AS clip_has_provider_id,
      point.requires_terminal AS point_requires_terminal
    FROM demo_desk_terminal_claims claim
    JOIN demo_members member
      ON (member.gym_id, member.branch_id, member.id) = (claim.gym_id, claim.branch_id, claim.member_id)
    LEFT JOIN demo_clip_attempts clip
      ON claim.provider = 'clip' AND clip.finished_at IS NULL
      AND (clip.gym_id, clip.branch_id, clip.member_id, clip.id) =
          (claim.gym_id, claim.branch_id, claim.member_id, claim.attempt_id)
    LEFT JOIN demo_point_attempts point
      ON claim.provider = 'mercadopago_point' AND point.status = 'pending'
      AND (point.gym_id, point.branch_id, point.member_id, point.id) =
          (claim.gym_id, claim.branch_id, claim.member_id, claim.attempt_id)
    WHERE claim.gym_id = $1 AND claim.branch_id = $2 AND (clip.id IS NOT NULL OR point.id IS NOT NULL)
    ORDER BY created_at, id`, [demoGymId, branchId]));

  return rows.map((row) => {
    const createdAt = new Date(row.created_at);
    const requiresTerminal = row.clip_status !== null
      ? clipNeedsTerminal(row.clip_status, row.clip_has_provider_id, createdAt)
      : row.point_requires_terminal;
    return {
      id: row.id,
      memberId: row.member_id,
      memberName: row.member_name,
      provider: row.provider === 'clip' ? 'clip' : 'point',
      amount: row.amount,
      status: 'pending',
      ...(requiresTerminal ? { requiresTerminal } : {}),
      createdAt: createdAt.toISOString(),
    };
  });
}

type DeskTerminalClaim = {
  branchId: string;
  memberId: string;
  provider: DeskTerminalProvider;
  attemptId: string;
};

export async function claimDeskTerminal(db: DatabaseSession, claim: DeskTerminalClaim) {
  const [result] = await db.query(`
    INSERT INTO demo_desk_terminal_claims (gym_id, branch_id, member_id, provider, attempt_id)
    VALUES ($1, $2, $3, $4, $5)
    ON CONFLICT (gym_id, member_id) DO UPDATE SET attempt_id = EXCLUDED.attempt_id
    WHERE demo_desk_terminal_claims.branch_id = EXCLUDED.branch_id
      AND demo_desk_terminal_claims.provider = EXCLUDED.provider
      AND demo_desk_terminal_claims.attempt_id = EXCLUDED.attempt_id
    RETURNING attempt_id`, [demoGymId, claim.branchId, claim.memberId, claim.provider, claim.attemptId]);
  if (!result) throw new StaffAuthError('Este socio ya tiene un cobro pendiente. Consulta su estado antes de volver a cobrar.', 409);
}

export async function releaseDeskTerminal(db: DatabaseSession, claim: DeskTerminalClaim) {
  await db.query(`
    DELETE FROM demo_desk_terminal_claims
    WHERE gym_id = $1 AND branch_id = $2 AND member_id = $3 AND provider = $4 AND attempt_id = $5`,
  [demoGymId, claim.branchId, claim.memberId, claim.provider, claim.attemptId]);
}

export async function ensureNoDeskTerminal(db: DatabaseSession, branchId: string, memberId?: string) {
  const [pending] = await db.query(`
    SELECT 1 FROM demo_desk_terminal_claims WHERE gym_id = $1 AND branch_id = $2
    AND ($3::uuid IS NULL OR member_id = $3) LIMIT 1`, [demoGymId, branchId, memberId ?? null]);
  if (pending) throw new StaffAuthError('Consulta el estado de los cobros pendientes en terminal antes de continuar.', 409);
}
