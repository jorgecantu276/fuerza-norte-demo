import { requireBranchStaff } from '@/lib/branch-access';
import { listPendingDeskTerminals } from '@/lib/desk-terminal';
import { memberApiError, privateJson } from '@/lib/member-api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  try {
    const { branchId } = await requireBranchStaff(request);
    return privateJson({ items: await listPendingDeskTerminals(branchId) });
  } catch (error) {
    return memberApiError(error);
  }
}
