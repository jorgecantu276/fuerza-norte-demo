import { memberApiError, memberRequestBody, privateJson } from '@/lib/member-api';
import { getPaymentIssues, resolvePaymentIssue } from '@/lib/pilot-payments';
import { getStaff, requireStaffAdmin } from '@/lib/staff-auth';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  try {
    if (!await getStaff(request)) return privateJson({ error: 'Inicia sesión para consultar las incidencias.' }, 401);
    return privateJson({ items: await getPaymentIssues() });
  } catch (error) {
    return memberApiError(error);
  }
}

export async function PATCH(request: Request) {
  try {
    await requireStaffAdmin(request);
    const { id, resolved } = await memberRequestBody(request);
    if (typeof id !== 'string' || !id || id.length > 200 || resolved !== true) {
      return privateJson({ error: 'Selecciona la incidencia que quieres resolver.' }, 400);
    }
    if (!await resolvePaymentIssue(id)) return privateJson({ error: 'No encontramos la incidencia.' }, 404);
    return privateJson({ ok: true });
  } catch (error) {
    return memberApiError(error);
  }
}
