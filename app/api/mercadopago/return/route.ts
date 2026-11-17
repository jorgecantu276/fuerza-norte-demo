import { getMemberAccess } from '@/lib/member-access';
import { getMercadoPagoAttempt, mercadoPagoConfig, reconcileMercadoPagoPayment } from '@/lib/pilot-payments';
import { getStaff } from '@/lib/staff-auth';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const config = mercadoPagoConfig();
  const params = new URL(request.url).searchParams;
  const destination = new URL('/', config?.origin ?? request.url);
  destination.searchParams.set('vista', 'socio');
  destination.searchParams.set('modo', 'publico');
  destination.searchParams.set('pago', 'cancelado');
  try {
    const attemptId = params.get('attempt');
    if (config && attemptId) {
      const attempt = await getMercadoPagoAttempt(attemptId);
      const staff = attempt && !attempt.member_portal ? await getStaff(request) : null;
      if (attempt && (staff || await getMemberAccess(request) === attempt.member_id)) {
        if (staff) {
          destination.searchParams.delete('modo');
          destination.searchParams.set('miembro', attempt.member_id);
        }
        const paymentId = params.get('payment_id') ?? params.get('collection_id');
        if (paymentId) {
          const result = await reconcileMercadoPagoPayment(config, paymentId, attempt.id);
          if (result === 'confirmed' || result === 'pending') destination.searchParams.set('pago', 'confirmando');
          if (result === 'review') destination.searchParams.set('pago', 'revision');
        }
      }
    }
  } catch (error) {
    console.error('No se pudo verificar el pago de Mercado Pago.', error instanceof Error ? error.name : 'Error');
  }
  return new Response(null, { status: 303, headers: { Location: destination.toString(), 'Cache-Control': 'no-store' } });
}
