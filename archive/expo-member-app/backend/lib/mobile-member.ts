import { demoGymId } from './branch-schema';
import { memberStatus } from './domain';
import { paidThroughDate, shiftDays } from './domain-calendar';
import { mercadoPagoConfig } from './pilot-payments';
import { speiConfig } from './spei';
import { StaffAuthError } from './staff-auth';
import { isStripeConfigured } from './stripe';
import { transact } from './storage';

type MemberRow = {
  id: string; name: string; email: string; approved: boolean; enrolled: boolean;
  paid_through: Date | string | null; access_until: Date | string | null;
};

export function mobileMemberOverview(memberId: string, branchId: string) {
  return transact(async (db) => {
    const [gym] = await db.query<{ clock_days: number; price: number }>('SELECT clock_days, price FROM demo_gyms WHERE id = $1 FOR SHARE', [demoGymId]);
    if (!gym) throw new StaffAuthError('No encontramos tu gimnasio.', 404);
    const [member] = await db.query<MemberRow>(`SELECT member.id, member.name, member.email, member.approved,
      member.enrolled, member.paid_through, access.access_until
      FROM demo_members member LEFT JOIN demo_access access
        ON (access.gym_id, access.branch_id, access.member_id) = (member.gym_id, member.branch_id, member.id)
      WHERE member.gym_id = $1 AND member.branch_id = $2 AND member.id = $3`, [demoGymId, branchId, memberId]);
    if (!member) throw new StaffAuthError('No encontramos tu membresía.', 404);
    const [branch] = await db.query<{ id: string; name: string }>('SELECT id, name FROM demo_branches WHERE gym_id = $1 AND id = $2', [demoGymId, branchId]);
    const payments = await db.query<{ id: string; amount: number; method: string; created_at: Date | string; applied: boolean }>(`SELECT id, amount, method, created_at, applied FROM demo_payments
      WHERE gym_id = $1 AND branch_id = $2 AND member_id = $3
      ORDER BY created_at DESC, id DESC LIMIT 30`, [demoGymId, branchId, memberId]);
    const [deletion] = await db.query('SELECT id FROM demo_member_deletion_requests WHERE gym_id = $1 AND member_id = $2', [demoGymId, memberId]);
    const now = shiftDays(new Date(), gym.clock_days);
    return {
      member: {
        id: member.id, name: member.name, email: member.email, status: memberStatus(member, now), enrolled: member.enrolled,
        paidThrough: member.paid_through ? new Date(member.paid_through).toISOString() : null,
        paidThroughDate: member.paid_through ? paidThroughDate(new Date(member.paid_through)) : null,
        accessUntil: member.access_until ? new Date(member.access_until).toISOString() : null,
      },
      branch, now: now.toISOString(), price: gym.price,
      payments: payments.map((payment) => ({
        id: payment.id, amount: payment.amount, method: payment.method,
        createdAt: new Date(payment.created_at).toISOString(), applied: payment.applied,
      })),
      providers: { stripe: isStripeConfigured(), mercadopago: Boolean(mercadoPagoConfig()), spei: Boolean(speiConfig()) },
      accountDeletionRequested: Boolean(deletion),
    };
  });
}
