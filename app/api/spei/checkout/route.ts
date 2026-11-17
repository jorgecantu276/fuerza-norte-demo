import { findBranchForMember, requireBranchStaff } from '@/lib/branch-access';
import { DemoError } from '@/lib/domain';
import { getMemberAccess } from '@/lib/member-access';
import { memberApiError, memberRequestBody, privateJson } from '@/lib/member-api';
import { createSpeiInstructions, isSpeiMemberId, speiConfig } from '@/lib/spei';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export function GET() {
  return privateJson({ enabled: Boolean(speiConfig()) });
}

export async function POST(request: Request) {
  try {
    const { memberId, memberPortal } = await memberRequestBody(request);
    if (!isSpeiMemberId(memberId)) throw new DemoError('Selecciona el socio.');
    let branchId;
    if (memberPortal === true) {
      if (await getMemberAccess(request) !== memberId) {
        throw new DemoError('Abre el enlace que te envió recepción.', 401);
      }
      branchId = await findBranchForMember(memberId);
      if (!branchId) throw new DemoError('Socio no disponible.', 404);
    } else {
      ({ branchId } = await requireBranchStaff(request));
    }
    const config = speiConfig();
    if (!config) throw new DemoError('SPEI de prueba no está configurado.', 503);
    return privateJson(await createSpeiInstructions(config, memberId, branchId, request.headers.get('x-forwarded-for') ?? undefined));
  } catch (error) {
    return memberApiError(error);
  }
}
