import { recentCheckIns, redeemCheckInCode } from '../../../../lib/check-in';
import { memberApiError, memberRequestBody, privateJson } from '../../../../lib/member-api';
import { requireBranchStaff } from '../../../../lib/branch-access';

export const runtime = 'nodejs';

export async function GET(request: Request) {
  try {
    const { branchId } = await requireBranchStaff(request);
    const method = new URL(request.url).searchParams.get('method');
    if (method !== null && method !== 'qr' && method !== 'fingerprint') {
      return privateJson({ error: 'El método de entrada no es válido.' }, 400);
    }
    return privateJson(await recentCheckIns(branchId, method));
  } catch (error) {
    return memberApiError(error);
  }
}

export async function POST(request: Request) {
  try {
    const { staff, branchId } = await requireBranchStaff(request);
    const { code } = await memberRequestBody(request);
    return privateJson(await redeemCheckInCode(code, staff.id, branchId));
  } catch (error) {
    return memberApiError(error);
  }
}
