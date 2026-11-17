import { changeBooking, listClasses } from '@/lib/classes';
import { findBranchForMember, requireBranchStaff } from '@/lib/branch-access';
import { DemoError } from '@/lib/domain';
import { getMemberAccess } from '@/lib/member-access';
import { memberApiError, memberRequestBody, privateJson } from '@/lib/member-api';

export const runtime = 'nodejs';

async function memberContext(request: Request, requestedId: unknown, staffPreview: boolean) {
  if (staffPreview) {
    const { branchId } = await requireBranchStaff(request);
    if (typeof requestedId !== 'string' || !requestedId) throw new DemoError('Selecciona un socio.');
    return { memberId: requestedId, branchId };
  }
  const memberId = await getMemberAccess(request);
  if (!memberId) throw new DemoError('Abre el enlace que te envió recepción.', 401);
  if (requestedId != null && requestedId !== memberId) throw new DemoError('El enlace corresponde a otro socio.', 403);
  const branchId = await findBranchForMember(memberId);
  if (!branchId) throw new DemoError('No encontramos al socio.', 404);
  return { memberId, branchId };
}

export async function GET(request: Request) {
  try {
    const params = new URL(request.url).searchParams;
    const { branchId, memberId } = await memberContext(request, params.get('memberId'), params.get('memberPortal') === 'false');
    return privateJson(await listClasses(branchId, memberId));
  } catch (error) {
    return memberApiError(error);
  }
}

export async function POST(request: Request) {
  try {
    const input = await memberRequestBody(request);
    if (input.action !== 'book' && input.action !== 'cancel') return privateJson({ error: 'Elige una acción válida.' }, 400);
    const { branchId, memberId } = await memberContext(request, input.memberId, input.memberPortal === false);
    return privateJson(await changeBooking(branchId, memberId, input.classId, input.action));
  } catch (error) {
    return memberApiError(error);
  }
}
