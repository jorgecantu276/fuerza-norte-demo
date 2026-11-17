import { requireBranchStaff } from '@/lib/branch-access';
import { memberApiError, memberRequestBody, privateJson } from '@/lib/member-api';
import { getWhatsappContact, getWhatsappSettings, updateWhatsappSettings } from '@/lib/whatsapp';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  try {
    const { branchId } = await requireBranchStaff(request);
    const query = new URL(request.url).searchParams;
    const memberId = query.get('memberId');
    return privateJson(await (memberId === null
      ? getWhatsappSettings(branchId, query.get('q') ?? '')
      : getWhatsappContact(branchId, memberId)));
  } catch (error) {
    return memberApiError(error);
  }
}

export async function PATCH(request: Request) {
  try {
    const { branchId, staff } = await requireBranchStaff(request);
    return privateJson(await updateWhatsappSettings(branchId, staff, await memberRequestBody(request)));
  } catch (error) {
    return memberApiError(error);
  }
}
