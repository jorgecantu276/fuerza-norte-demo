import { requireBranchStaff } from '@/lib/branch-access';
import { memberApiError, memberRequestBody, privateJson } from '@/lib/member-api';
import { getWhatsappSettings, updateWhatsappSettings } from '@/lib/whatsapp';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  try {
    const { branchId } = await requireBranchStaff(request);
    return privateJson(await getWhatsappSettings(branchId, new URL(request.url).searchParams.get('q') ?? ''));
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
