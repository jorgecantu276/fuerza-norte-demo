import { requireBranchStaff } from '@/lib/branch-access';
import { clipConfig, createClipCheckout, findClipCheckout, isClipAttemptId, reconcileClipCheckout } from '@/lib/clip';
import { DemoError } from '@/lib/domain';
import { memberApiError, memberRequestBody, privateJson } from '@/lib/member-api';

export const runtime = 'nodejs';

export async function GET(request: Request) {
  try {
    const { branchId } = await requireBranchStaff(request);
    const memberId = new URL(request.url).searchParams.get('memberId');
    const enabled = Boolean(clipConfig()?.terminals.has(branchId));
    if (memberId === null) return privateJson({ enabled });
    if (!isClipAttemptId(memberId)) throw new DemoError('Selecciona al socio.');
    return privateJson({ enabled, attempt: enabled ? await findClipCheckout(branchId, memberId) : null });
  } catch (error) {
    return memberApiError(error);
  }
}

export async function POST(request: Request) {
  try {
    const { branchId } = await requireBranchStaff(request);
    const { memberId, id } = await memberRequestBody(request);
    if (!isClipAttemptId(memberId) || (id !== undefined && !isClipAttemptId(id))) throw new DemoError('Selecciona al socio y el cobro.');
    const config = clipConfig();
    if (!config) throw new DemoError('Clip no está configurado.', 503);
    return privateJson(id === undefined ? await createClipCheckout(config, branchId, memberId)
      : await reconcileClipCheckout(config, branchId, memberId, id));
  } catch (error) {
    return memberApiError(error);
  }
}
