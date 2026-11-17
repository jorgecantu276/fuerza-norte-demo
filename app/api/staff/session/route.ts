import {
  assertStaffMutationOrigin, getStaff, readStaffJson, signInStaff, signOutStaff, staffCookie, StaffAuthError,
} from '../../../../lib/staff-auth';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function respond(body: unknown, status = 200, cookie?: string) {
  const headers = new Headers({ 'Cache-Control': 'no-store' });
  if (cookie) headers.set('Set-Cookie', cookie);
  return Response.json(body, { status, headers });
}

function failure(error: unknown) {
  if (error instanceof StaffAuthError) return respond({ error: error.message }, error.status);
  console.error('Staff session failed', error instanceof Error ? error.name : 'Error');
  return respond({ error: 'No se pudo completar la solicitud. Inténtalo de nuevo.' }, 500);
}

export async function GET(request: Request) {
  try {
    return respond({ staff: await getStaff(request) });
  } catch (error) {
    return failure(error);
  }
}

export async function POST(request: Request) {
  try {
    const { staff, token } = await signInStaff(request, await readStaffJson(request));
    return respond({ staff }, 200, staffCookie(request, token));
  } catch (error) {
    return failure(error);
  }
}

export async function DELETE(request: Request) {
  try {
    assertStaffMutationOrigin(request);
    await signOutStaff(request);
    return respond({ staff: null }, 200, staffCookie(request));
  } catch (error) {
    return failure(error);
  }
}
