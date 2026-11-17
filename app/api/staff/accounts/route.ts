import {
  createStaffAccount, listStaffAccounts, readStaffJson, requireStaffAdmin, setStaffAccountEnabled, StaffAuthError,
} from '../../../../lib/staff-auth';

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
    await requireStaffAdmin(request);
    const account = await createStaffAccount(await readStaffJson(request));
    return respond({ account }, 201);
  } catch (error) {
    return failure(error);
  }
}

export async function PATCH(request: Request) {
  try {
    await requireStaffAdmin(request);
    const account = await setStaffAccountEnabled(await readStaffJson(request));
    return respond({ account });
  } catch (error) {
    return failure(error);
  }
}
