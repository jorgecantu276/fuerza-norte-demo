import { mobileApiError, mobileJson } from '@/lib/mobile-api';
import { requestMemberDeletion } from '@/lib/mobile-auth';
import { assertStaffMutationOrigin } from '@/lib/staff-auth';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function DELETE(request: Request) {
  try {
    assertStaffMutationOrigin(request);
    return mobileJson(await requestMemberDeletion(request), 202);
  } catch (error) {
    return mobileApiError(error);
  }
}
