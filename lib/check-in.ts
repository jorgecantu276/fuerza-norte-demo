import { createHash, randomBytes } from 'node:crypto';
import { defaultBranchId } from './branch-schema';
import { recordCheckIn, type CheckInMethod } from './check-in-records';
import { DemoError } from './domain';
import { shiftDays } from './domain-calendar';
import { transact, type DatabaseSession } from './storage';

const gym = 'matamoros-demo';

const codeDurationMs = 90_000;
const memberIdFormat = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const codeFormat = /^FNQR1:[A-Za-z0-9_-]{32}$/;

type CheckInMember = { id: string; name: string; approved: boolean; enrolled: boolean; paid_through: string | Date | null };

const eligibilityMessages = {
  incomplete_registration: 'Completa el registro con recepción.',
  membership_expired: 'La membresía no está vigente.',
};
type EligibilityReason = keyof typeof eligibilityMessages;
type UnrecognizedCodeReason = 'invalid_code' | 'expired_or_used_code' | 'member_not_found';

export type CheckInResult =
  | { allowed: true; message: string; memberName: string }
  | { allowed: false; message: string; reason: UnrecognizedCodeReason }
  | { allowed: false; message: string; reason: EligibilityReason; memberId: string; memberName: string };

function digest(code: string) {
  return createHash('sha256').update(code).digest('hex');
}

async function currentGymTime(db: DatabaseSession) {
  // Serialize with membership writes so a QR scan sees the same eligibility as a concurrent renewal or reset.
  const [row] = await db.query<{ clock_days: number }>(
    'SELECT clock_days FROM demo_gyms WHERE id = $1 FOR UPDATE', [gym],
  );
  return shiftDays(new Date(), row?.clock_days ?? 0);
}

function checkEligibility(member: CheckInMember, now: Date): EligibilityReason | null {
  if (!member.approved || !member.enrolled) return 'incomplete_registration';
  return member.paid_through && new Date(member.paid_through) > now ? null : 'membership_expired';
}

export async function issueCheckInCode(memberId: string, branchId = defaultBranchId) {
  if (!memberIdFormat.test(memberId)) throw new DemoError('No encontramos a este socio.', 404);
  return transact(async (db) => {
    const now = await currentGymTime(db);
    const [member] = await db.query<CheckInMember>(
      'SELECT id, name, approved, enrolled, paid_through FROM demo_members WHERE gym_id = $1 AND branch_id = $2 AND id = $3',
      [gym, branchId, memberId],
    );
    if (!member) throw new DemoError('No encontramos a este socio.', 404);
    const reason = checkEligibility(member, now);
    if (reason) throw new DemoError(eligibilityMessages[reason], 409);

    const code = 'FNQR1:' + randomBytes(24).toString('base64url');
    const expiresAt = new Date(Date.now() + codeDurationMs).toISOString();
    await db.query(
      'DELETE FROM demo_check_in_codes WHERE gym_id = $1 AND branch_id = $2 AND (member_id = $3 OR expires_at <= CURRENT_TIMESTAMP)',
      [gym, branchId, memberId],
    );
    await db.query(
      'INSERT INTO demo_check_in_codes (token_hash, gym_id, branch_id, member_id, expires_at) VALUES ($1,$2,$3,$4,$5)',
      [digest(code), gym, branchId, memberId, expiresAt],
    );
    return { code, expiresAt };
  });
}

export async function redeemCheckInCode(input: unknown, staffId: string, branchId = defaultBranchId): Promise<CheckInResult> {
  const code = typeof input === 'string' && input.length <= 128 ? input.trim() : '';
  if (!codeFormat.test(code)) return { allowed: false, reason: 'invalid_code', message: 'El código QR no es válido.' };

  return transact(async (db) => {
    const now = await currentGymTime(db);
    const [record] = await db.query<{ member_id: string }>(
      'DELETE FROM demo_check_in_codes WHERE gym_id = $1 AND branch_id = $2 AND token_hash = $3 '
      + 'AND expires_at > CURRENT_TIMESTAMP RETURNING member_id',
      [gym, branchId, digest(code)],
    );
    if (!record) return { allowed: false, reason: 'expired_or_used_code', message: 'El código QR venció o ya se usó.' };
    const [member] = await db.query<CheckInMember>(
      'SELECT id, name, approved, enrolled, paid_through FROM demo_members WHERE gym_id = $1 AND branch_id = $2 AND id = $3',
      [gym, branchId, record.member_id],
    );
    if (!member) return { allowed: false, reason: 'member_not_found', message: 'No encontramos a este socio.' };
    const reason = checkEligibility(member, now);
    if (reason) return {
      allowed: false, reason, message: eligibilityMessages[reason], memberId: member.id, memberName: member.name,
    };

    await recordCheckIn(db, branchId, member.id, staffId, now, 'qr');
    return { allowed: true, message: 'Entrada registrada', memberName: member.name };
  });
}

export async function recentCheckIns(branchId = defaultBranchId, method: CheckInMethod | null = null) {
  const records = await transact((db) => db.query<{
    id: string; member_id: string; member_name: string; checked_in_at: string | Date; method: CheckInMethod;
  }>(
    'SELECT c.id, c.member_id, m.name AS member_name, c.checked_in_at, c.method FROM demo_check_ins c '
    + 'JOIN demo_members m ON m.gym_id = c.gym_id AND m.id = c.member_id '
    + 'WHERE c.gym_id = $1 AND c.branch_id = $2 AND ($3::text IS NULL OR c.method = $3) '
    + 'ORDER BY c.checked_in_at DESC LIMIT 15',
    [gym, branchId, method],
  ));
  return { items: records.map((record) => ({
    id: record.id,
    memberId: record.member_id,
    memberName: record.member_name,
    checkedInAt: new Date(record.checked_in_at).toISOString(),
    method: record.method,
  })) };
}
