import { memberApiError, privateJson } from '@/lib/member-api';
import { reconcilePointWebhook } from '@/lib/point';
import { pointConfig, signedPointOrderId } from '@/lib/point-provider';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  const config = pointConfig();
  if (!config?.webhookSecret) return privateJson({ error: 'Falta configurar las notificaciones de Mercado Pago Point.' }, 503);
  const orderId = signedPointOrderId(request, config.webhookSecret);
  if (!orderId) return privateJson({ error: 'Firma inválida.' }, 401);
  try {
    await reconcilePointWebhook(config, orderId);
    return privateJson({ received: true });
  } catch (error) {
    return memberApiError(error);
  }
}
