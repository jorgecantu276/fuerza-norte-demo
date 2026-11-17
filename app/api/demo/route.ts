import { getDemoState, runDemoAction } from '../../../lib/domain';
import { memberApiError, memberRequestBody, privateJson } from '../../../lib/member-api';
import { requireBranchStaff } from '../../../lib/branch-access';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  try {
    const { branchId } = await requireBranchStaff(request);
    return privateJson(await getDemoState(branchId));
  } catch (error) {
    return memberApiError(error);
  }
}

export async function POST(request: Request) {
  try {
    const { staff, branchId } = await requireBranchStaff(request);
    const input = await memberRequestBody(request);
    if (staff.role !== 'admin' && ['reset', 'settings', 'advance'].includes(String(input.action))) {
      return privateJson({ error: 'Solo un administrador puede realizar esta acción.' }, 403);
    }
    return privateJson(await runDemoAction(input, branchId, staff.id));
  } catch (error) {
    return memberApiError(error);
  }
}
