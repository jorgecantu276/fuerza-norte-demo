import { requireBranchStaff } from '@/lib/branch-access';
import { DemoError } from '@/lib/domain';
import { memberApiError, memberRequestBody, privateJson } from '@/lib/member-api';
import { isPointCheckoutId, refreshPointCheckout, restorePointCheckout, startPointCheckout } from '@/lib/point';
import { pointConfig } from '@/lib/point-provider';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  try {
    const { branchId } = await requireBranchStaff(request);
    const config = pointConfig();
    const memberId = new URL(request.url).searchParams.get('memberId');
    const enabled = config?.branchId === branchId;
    if (memberId === null) return privateJson({ enabled });
    if (!isPointCheckoutId(memberId)) throw new DemoError('Selecciona al socio.');
    return privateJson({ enabled, attempt: enabled ? await restorePointCheckout(config, memberId) : null });
  } catch (error) {
    return memberApiError(error);
  }
}

export async function POST(request: Request) {
  try {
    const { branchId } = await requireBranchStaff(request);
    const { memberId, id } = await memberRequestBody(request);
    if (!isPointCheckoutId(memberId) || (id !== undefined && !isPointCheckoutId(id))) {
      throw new DemoError('Selecciona al socio y verifica el cobro.');
    }
    const config = pointConfig();
    if (!config || config.branchId !== branchId) throw new DemoError('Mercado Pago Point no está configurado en esta sucursal.', 503);
    return privateJson(id === undefined
      ? await startPointCheckout(config, memberId)
      : await refreshPointCheckout(config, memberId, id));
  } catch (error) {
    return memberApiError(error);
  }
}
