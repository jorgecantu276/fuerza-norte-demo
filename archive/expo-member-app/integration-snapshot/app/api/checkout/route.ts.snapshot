import { requireBranchStaff } from '@/lib/branch-access';
import { getMemberAccess } from '@/lib/member-access';
import { memberApiError, memberRequestBody, privateJson } from '@/lib/member-api';
import { getStaff } from '@/lib/staff-auth';
import { createStripeMemberCheckout } from '@/lib/stripe-checkout';

export const runtime = 'nodejs';

export async function POST(request: Request) {
  try {
    const { memberId, mode, memberPortal } = await memberRequestBody(request);
    if (typeof memberId !== 'string' || !memberId || (mode !== 'once' && mode !== 'subscription' && mode !== 'cancel')) {
      return privateJson({ error: 'Selecciona el socio y el tipo de pago.' }, 400);
    }
    const staff = memberPortal === true ? null : await getStaff(request);
    if (!staff) {
      const allowedMember = await getMemberAccess(request);
      if (!allowedMember) return privateJson({ error: 'Abre el enlace que te envió recepción.' }, 401);
      if (allowedMember !== memberId) return privateJson({ error: 'El enlace corresponde a otro socio.' }, 403);
    }
    const branchId = staff ? (await requireBranchStaff(request, staff)).branchId : undefined;
    return createStripeMemberCheckout({ memberId, mode, branchId, staffPreview: Boolean(staff), requestUrl: request.url });
  } catch (cause) {
    return memberApiError(cause);
  }
}
