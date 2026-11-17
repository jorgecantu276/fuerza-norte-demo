import { authenticateMobileMember, createMobileSession, revokeMobileSession } from '@/lib/mobile-auth';
import { mobileApiError, mobileJson, readMobileJson } from '@/lib/mobile-api';
import { assertStaffMutationOrigin } from '@/lib/staff-auth';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  try {
    return mobileJson(await createMobileSession(await readMobileJson(request)), 201);
  } catch (error) {
    return mobileApiError(error);
  }
}

export async function GET(request: Request) {
  try {
    return mobileJson(await authenticateMobileMember(request));
  } catch (error) {
    return mobileApiError(error);
  }
}

export async function DELETE(request: Request) {
  try {
    assertStaffMutationOrigin(request);
    return mobileJson(await revokeMobileSession(request));
  } catch (error) {
    return mobileApiError(error);
  }
}
