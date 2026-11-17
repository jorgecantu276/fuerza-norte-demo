import { requireBranchStaff } from '@/lib/branch-access';
import { DemoError, getMemberPortalState } from '@/lib/domain';
import { getMemberAccess } from '@/lib/member-access';
import { memberApiError, memberRequestBody, privateJson } from '@/lib/member-api';
import { createMercadoPagoCheckout, mercadoPagoConfig } from '@/lib/pilot-payments';
import { getStaff } from '@/lib/staff-auth';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export function GET() {
  return privateJson({ enabled: Boolean(mercadoPagoConfig()) });
}

export async function POST(request: Request) {
  try {
    const { memberId, memberPortal } = await memberRequestBody(request);
    if (typeof memberId !== 'string') throw new DemoError('Selecciona el socio.');
    const staff = memberPortal === true ? null : await getStaff(request);
    if (!staff && await getMemberAccess(request) !== memberId) {
      return privateJson({ error: 'Abre el enlace que te envió recepción.' }, 401);
    }
    const config = mercadoPagoConfig();
    if (!config) return privateJson({ error: 'Mercado Pago de prueba no está configurado.' }, 503);
    const branchId = staff ? (await requireBranchStaff(request, staff)).branchId : undefined;
    const state = await getMemberPortalState(memberId, branchId);
    const member = state.members[0];
    if (!member || member.status === 'pending' || !member.enrolled) {
      return privateJson({ error: 'Recepción debe completar el registro de la huella antes del pago.' }, 409);
    }
    const url = await createMercadoPagoCheckout(config, member.id, state.settings.price, member.paidThrough, !staff);
    return privateJson({ url });
  } catch (error) {
    return memberApiError(error);
  }
}
