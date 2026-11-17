import { issueCheckInCode } from '../../../../lib/check-in';
import { getMemberAccess } from '../../../../lib/member-access';
import { memberApiError, memberRequestBody, privateJson } from '../../../../lib/member-api';
import { getStaff } from '../../../../lib/staff-auth';
import { findBranchForMember, requireBranchStaff } from '../../../../lib/branch-access';

export const runtime = 'nodejs';

export async function POST(request: Request) {
  try {
    const { memberId, memberPortal } = await memberRequestBody(request);
    if (typeof memberId !== 'string') return privateJson({ error: 'Selecciona un socio.' }, 400);
    const staff = memberPortal === true ? null : await getStaff(request);
    if (!staff) {
      const owner = await getMemberAccess(request);
      if (!owner) return privateJson({ error: 'Abre el enlace que te envió recepción.' }, 401);
      if (owner !== memberId) return privateJson({ error: 'El enlace corresponde a otro socio.' }, 403);
    }
    const branchId = staff ? (await requireBranchStaff(request, staff)).branchId : await findBranchForMember(memberId);
    if (!branchId) return privateJson({ error: 'No encontramos a este socio.' }, 404);
    return privateJson(await issueCheckInCode(memberId, branchId));
  } catch (error) {
    return memberApiError(error);
  }
}
