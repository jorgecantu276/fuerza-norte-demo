import { demoGymId } from './branch-schema';
import { StaffAuthError } from './staff-auth';
import type { DatabaseSession } from './storage';

export type DeskTerminalProvider = 'clip' | 'mercadopago_point';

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
