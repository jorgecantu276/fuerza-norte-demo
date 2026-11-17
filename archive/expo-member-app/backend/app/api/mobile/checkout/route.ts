import { DemoError, getMemberPortalState } from '@/lib/domain';
import { mobileApiError, mobileJson, readMobileJson } from '@/lib/mobile-api';
import { authenticateMobileMember } from '@/lib/mobile-auth';
import { createMercadoPagoCheckout, mercadoPagoConfig } from '@/lib/pilot-payments';
import { createStripeMemberCheckout } from '@/lib/stripe-checkout';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  try {
    const { memberId, branchId } = await authenticateMobileMember(request);
    const { provider, mode = 'once' } = await readMobileJson(request);
    if ((provider !== 'stripe' && provider !== 'mercadopago')
      || (mode !== 'once' && mode !== 'subscription' && mode !== 'cancel')) {
      throw new DemoError('Selecciona la forma de pago y el tipo de renovación.');
    }
    if (provider === 'stripe') {
      const response = await createStripeMemberCheckout({
        memberId, branchId, mode, staffPreview: false, mobileReturn: true, requestUrl: request.url,
      });
      response.headers.set('Cache-Control', 'no-store');
      return response;
    }
    if (mode !== 'once') throw new DemoError('Mercado Pago admite el pago de una mensualidad.', 400);
    const config = mercadoPagoConfig();
    if (!config) throw new DemoError('Mercado Pago no está disponible en este gimnasio.', 503);
    const state = await getMemberPortalState(memberId, branchId);
    const member = state.members[0];
    if (!member || member.status === 'pending' || !member.enrolled) {
      throw new DemoError('Recepción debe completar tu registro antes de renovar.', 409);
    }
    const url = await createMercadoPagoCheckout(config, member.id, state.settings.price, member.paidThrough, true, true);
    return mobileJson({ url });
  } catch (cause) {
    return mobileApiError(cause);
  }
}
