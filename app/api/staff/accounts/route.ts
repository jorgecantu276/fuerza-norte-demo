import {
  createStaffAccount, listStaffAccounts, readStaffJson, requireStaffAdmin, setStaffAccountBranch, setStaffAccountEnabled, StaffAuthError,
} from '../../../../lib/staff-auth';
import { staffBranchChoices } from '../../../../lib/branch-access';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function respond(body: unknown, status = 200) {
  return Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });
}

function failure(error: unknown) {
  if (error instanceof StaffAuthError) return respond({ error: error.message }, error.status);
  console.error('Staff account request failed', error instanceof Error ? error.name : 'Error');
  return respond({ error: 'No se pudo completar la solicitud. Inténtalo de nuevo.' }, 500);
}

export async function GET(request: Request) {
  try {
    await requireStaffAdmin(request);
    return respond({ accounts: await listStaffAccounts() });
  } catch (error) {
    return failure(error);
  }
}

export async function POST(request: Request) {
  try {
    const staff = await requireStaffAdmin(request);
    await staffBranchChoices(staff);
    const account = await createStaffAccount(await readStaffJson(request));
    return respond({ account }, 201);
  } catch (error) {
    return failure(error);
  }
}

export async function PATCH(request: Request) {
  try {
    await requireStaffAdmin(request);
    const input = await readStaffJson(request);
    const account = 'branchId' in input ? await setStaffAccountBranch(input) : await setStaffAccountEnabled(input);
    return respond({ account });
  } catch (error) {
    return failure(error);
  }
}
