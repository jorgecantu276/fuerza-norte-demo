import { clipConfig, isClipWebhookAuthorized, reconcileClipWebhook } from '@/lib/clip';
import { memberApiError, memberRequestBody, privateJson } from '@/lib/member-api';

export const runtime = 'nodejs';

export async function POST(request: Request) {
  try {
    const config = clipConfig();
    if (!config) return privateJson({ error: 'Clip no está configurado.' }, 503);
    const params = new URL(request.url).searchParams;
    const attemptId = params.get('attempt');
    if (!isClipWebhookAuthorized(config, attemptId, params.get('key'))) return privateJson({ error: 'No autorizado.' }, 401);
    await reconcileClipWebhook(config, attemptId, await memberRequestBody(request));
    return privateJson({ received: true });
  } catch (error) {
    return memberApiError(error);
  }
}
