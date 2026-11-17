import { recordManualRenewal } from '@/lib/domain';
import { listRenewals, setRenewalPhone } from '@/lib/frontdesk-ops';
import { memberApiError, privateJson } from '@/lib/member-api';
import { readStaffJson } from '@/lib/staff-auth';
import { requireBranchStaff } from '@/lib/branch-access';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  try {
    const { branchId } = await requireBranchStaff(request);
    return privateJson(await listRenewals(branchId));
  } catch (error) {
    return memberApiError(error);
  }
}

export async function POST(request: Request) {
  try {
    const { branchId } = await requireBranchStaff(request);
    return privateJson(await recordManualRenewal(await readStaffJson(request), branchId));
  } catch (error) {
    return memberApiError(error);
  }
}

export async function PATCH(request: Request) {
  try {
    const { branchId } = await requireBranchStaff(request);
    return privateJson(await setRenewalPhone(await readStaffJson(request), branchId));
  } catch (error) {
    return memberApiError(error);
  }
}
