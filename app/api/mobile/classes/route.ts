import { changeBooking, listClasses } from '@/lib/classes';
import { mobileApiError, mobileJson, readMobileJson } from '@/lib/mobile-api';
import { authenticateMobileMember } from '@/lib/mobile-auth';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  try {
    const { memberId, branchId } = await authenticateMobileMember(request);
    return mobileJson(await listClasses(branchId, memberId));
  } catch (error) {
    return mobileApiError(error);
  }
}

export async function POST(request: Request) {
  try {
    const { memberId, branchId } = await authenticateMobileMember(request);
    const input = await readMobileJson(request);
    if (input.action !== 'book' && input.action !== 'cancel') return mobileJson({ error: 'Elige reservar o cancelar la clase.' }, 400);
    return mobileJson(await changeBooking(branchId, memberId, input.classId, input.action));
  } catch (error) {
    return mobileApiError(error);
  }
}
