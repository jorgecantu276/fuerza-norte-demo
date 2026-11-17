import { createMemberLink } from '../../../../lib/member-access';
import { memberApiError, memberRequestBody, privateJson } from '../../../../lib/member-api';
import { requireBranchStaff } from '../../../../lib/branch-access';

export const runtime = 'nodejs';

export async function POST(request: Request) {
  try {
    const { branchId } = await requireBranchStaff(request);
    const { memberId } = await memberRequestBody(request);
    const url = await createMemberLink(memberId, branchId);
    if (!url) return privateJson({ error: 'No encontramos a este socio.' }, 404);
    return privateJson({ url });
  } catch (error) {
    return memberApiError(error);
  }
}
