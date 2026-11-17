import { demoGymId } from '@/lib/branch-schema';
import { memberApiError, privateJson } from '@/lib/member-api';
import { requireStaffAdmin } from '@/lib/staff-auth';
import { transact } from '@/lib/storage';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  try {
    await requireStaffAdmin(request);
    const requests = await transact((db) => db.query<{
      id: string; memberId: string; memberName: string; memberEmail: string; branchId: string; requestedAt: string;
    }>(`SELECT deletion.id, deletion.member_id AS "memberId", member.name AS "memberName",
      member.email AS "memberEmail", member.branch_id AS "branchId", deletion.requested_at AS "requestedAt"
      FROM demo_member_deletion_requests deletion JOIN demo_members member
        ON (member.gym_id, member.id) = (deletion.gym_id, deletion.member_id)
      WHERE deletion.gym_id = $1 AND deletion.completed_at IS NULL
      ORDER BY deletion.requested_at LIMIT 100`, [demoGymId]));
    return privateJson({ requests });
  } catch (error) {
    return memberApiError(error);
  }
}
