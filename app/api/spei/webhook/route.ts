import { memberApiError, memberRequestBody, privateJson } from '@/lib/member-api';
import { getSpeiWebhookCode, isSpeiWebhookAuthorized, reconcileSpeiPayment, saveSpeiWebhookCode, speiConfig } from '@/lib/spei';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const config = speiConfig();
  if (!config) return privateJson({ error: 'SPEI de prueba no está configurado.' }, 503);
  if (!isSpeiWebhookAuthorized(request, config)) return privateJson({ error: 'No autorizado.' }, 401);
  try {
    return privateJson({ code: await getSpeiWebhookCode(config) });
  } catch (error) {
    return memberApiError(error);
  }
}

export async function POST(request: Request) {
  const config = speiConfig();
  if (!config) return privateJson({ error: 'SPEI de prueba no está configurado.' }, 503);
  if (!isSpeiWebhookAuthorized(request, config)) return privateJson({ error: 'No autorizado.' }, 401);
  try {
    const { type, transaction, verification_code } = await memberRequestBody(request);
    if (type === 'verification') {
      await saveSpeiWebhookCode(config, verification_code);
    } else if (type === 'charge.succeeded' && transaction && typeof transaction === 'object') {
      const charge = transaction as Record<string, unknown>;
      const status = await reconcileSpeiPayment(config, charge.order_id, charge.id);
      return privateJson({ received: true, status });
    }
    return privateJson({ received: true });
  } catch (error) {
    return memberApiError(error);
  }
}
