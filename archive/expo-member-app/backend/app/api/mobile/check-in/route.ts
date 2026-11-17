import { issueCheckInCode } from '@/lib/check-in';
import { mobileApiError, mobileJson, readMobileJson } from '@/lib/mobile-api';
import { authenticateMobileMember } from '@/lib/mobile-auth';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  try {
    const { memberId, branchId } = await authenticateMobileMember(request);
    await readMobileJson(request);
    return mobileJson(await issueCheckInCode(memberId, branchId));
  } catch (error) {
    return mobileApiError(error);
  }
}
