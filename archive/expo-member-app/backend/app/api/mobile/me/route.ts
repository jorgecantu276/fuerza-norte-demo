import { mobileApiError, mobileJson } from '@/lib/mobile-api';
import { authenticateMobileMember } from '@/lib/mobile-auth';
import { mobileMemberOverview } from '@/lib/mobile-member';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  try {
    const { memberId, branchId } = await authenticateMobileMember(request);
    return mobileJson(await mobileMemberOverview(memberId, branchId));
  } catch (error) {
    return mobileApiError(error);
  }
}
