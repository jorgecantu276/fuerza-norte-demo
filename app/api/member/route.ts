import { applyMemberDemoPayment, DemoError, getMemberPortalState, submitMemberSignup } from '../../../lib/domain';
import { getMemberAccess, memberCookieHeader, memberFromToken } from '../../../lib/member-access';
import { memberApiError, memberRequestBody, privateJson } from '../../../lib/member-api';
import { isStripeConfigured } from '../../../lib/stripe';

export const runtime = 'nodejs';

export async function GET(request: Request) {
  try {
    const memberId = await getMemberAccess(request);
    if (memberId) {
      try {
        return privateJson(await getMemberPortalState(memberId));
      } catch (error) {
        if (!(error instanceof DemoError) || error.status !== 404) throw error;
      }
    }
    return privateJson(await getMemberPortalState());
  } catch (error) {
    return memberApiError(error);
  }
}

export async function POST(request: Request) {
  try {
    const body = await memberRequestBody(request);
    if (body.action === 'signup') {
      try {
        await submitMemberSignup({ name: body.name, email: body.email });
      } catch (error) {
        if (!(error instanceof DemoError) || error.status !== 409) throw error;
      }
      return privateJson({ ok: true });
    }
    if (body.action === 'exchange') {
      const token = body.token;
      if (typeof token !== 'string' || !await memberFromToken(token)) {
        return privateJson({ error: 'El enlace venció o ya no es válido. Pide uno nuevo en recepción.' }, 401);
      }
      return privateJson({ ok: true }, 200, { 'Set-Cookie': memberCookieHeader(request, token) });
    }
    if (body.action === 'pay') {
      const memberId = await getMemberAccess(request);
      if (!memberId) return privateJson({ error: 'Abre el enlace que te envió recepción.' }, 401);
      if (isStripeConfigured()) return privateJson({ error: 'Usa el pago con tarjeta.' }, 409);
      return privateJson({ state: await applyMemberDemoPayment(memberId) });
    }
    return privateJson({ error: 'Acción desconocida.' }, 400);
  } catch (error) {
    return memberApiError(error);
  }
}
