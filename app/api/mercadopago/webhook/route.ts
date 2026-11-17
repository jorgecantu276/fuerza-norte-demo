import { privateJson } from '@/lib/member-api';
import { mercadoPagoConfig, reconcileMercadoPagoPayment, signedMercadoPagoPaymentId } from '@/lib/pilot-payments';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  const config = mercadoPagoConfig();
  if (!config) return privateJson({ error: 'Mercado Pago de prueba no está configurado.' }, 503);
  const id = signedMercadoPagoPaymentId(request, config.webhookSecret);
  if (!id) return privateJson({ error: 'La firma de Mercado Pago no es válida.' }, 401);
  try {
    await reconcileMercadoPagoPayment(config, id);
    return privateJson({ received: true });
  } catch (error) {
    console.error('No se pudo procesar una notificación de Mercado Pago.', error instanceof Error ? error.name : 'Error');
    return privateJson({ error: 'No se pudo verificar el pago.' }, 500);
  }
}
