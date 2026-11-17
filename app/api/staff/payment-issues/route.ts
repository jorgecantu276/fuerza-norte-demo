import { memberApiError, memberRequestBody, privateJson } from '@/lib/member-api';
import { getPaymentIssues, resolvePaymentIssue } from '@/lib/pilot-payments';
import { requireStaffAdmin } from '@/lib/staff-auth';
import { requireBranchStaff } from '@/lib/branch-access';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  try {
    const { branchId } = await requireBranchStaff(request);
    return privateJson({ items: await getPaymentIssues(branchId) });
  } catch (error) {
    return memberApiError(error);
  }
}

export async function PATCH(request: Request) {
  try {
    const staff = await requireStaffAdmin(request);
    const { branchId } = await requireBranchStaff(request, staff);
    const { id, resolved } = await memberRequestBody(request);
    if (typeof id !== 'string' || !id || id.length > 200 || resolved !== true) {
      return privateJson({ error: 'Selecciona la incidencia que quieres resolver.' }, 400);
    }
    if (!await resolvePaymentIssue(id, branchId)) return privateJson({ error: 'No encontramos la incidencia.' }, 404);
    return privateJson({ ok: true });
  } catch (error) {
    return memberApiError(error);
  }
}
