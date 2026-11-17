import { createBranch, staffBranchChoices } from '../../../../lib/branch-access';
import { memberApiError, memberRequestBody, privateJson } from '../../../../lib/member-api';
import { getStaff, requireStaffAdmin } from '../../../../lib/staff-auth';

export const runtime = 'nodejs';

export async function GET(request: Request) {
  try {
    const staff = await getStaff(request);
    if (!staff) return privateJson({ error: 'Inicia sesión para ver las sucursales.' }, 401);
    return privateJson({ branches: await staffBranchChoices(staff) });
  } catch (error) {
    return memberApiError(error);
  }
}

export async function POST(request: Request) {
  try {
    await requireStaffAdmin(request);
    const { name } = await memberRequestBody(request);
    return privateJson({ branch: await createBranch(name) }, 201);
  } catch (error) {
    return memberApiError(error);
  }
}
