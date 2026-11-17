import { changeCashShift, getCashState } from '@/lib/frontdesk-ops';
import { memberApiError, privateJson } from '@/lib/member-api';
import { readStaffJson } from '@/lib/staff-auth';
import { requireBranchStaff } from '@/lib/branch-access';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  try {
    const { branchId } = await requireBranchStaff(request);
    return privateJson(await getCashState(branchId));
  } catch (error) {
    return memberApiError(error);
  }
}

export async function POST(request: Request) {
  try {
    const { staff, branchId } = await requireBranchStaff(request);
    return privateJson(await changeCashShift(await readStaffJson(request), staff.id, branchId));
  } catch (error) {
    return memberApiError(error);
  }
}
