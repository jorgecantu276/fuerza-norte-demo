import { randomUUID } from 'node:crypto';
import { demoGymId } from './branch-schema';
import type { DatabaseSession } from './storage';

export type CheckInMethod = 'qr' | 'fingerprint';

export async function recordCheckIn(
  db: DatabaseSession,
  branchId: string,
  memberId: string,
  staffId: string,
  checkedInAt: Date,
  method: CheckInMethod,
) {
  await db.query(
    'INSERT INTO demo_check_ins (id, gym_id, branch_id, member_id, staff_id, checked_in_at, method) VALUES ($1,$2,$3,$4,$5,$6,$7)',
    [randomUUID(), demoGymId, branchId, memberId, staffId, checkedInAt.toISOString(), method],
  );
}
