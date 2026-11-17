import { getDemoState, runDemoAction } from '../../../lib/domain';
import { memberApiError, memberRequestBody, privateJson } from '../../../lib/member-api';
import { getStaff } from '../../../lib/staff-auth';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  try {
    if (!await getStaff(request)) return privateJson({ error: 'Inicia sesión para abrir recepción.' }, 401);
    return privateJson(await getDemoState());
  } catch (error) {
    return memberApiError(error);
  }
}

export async function POST(request: Request) {
  try {
    const staff = await getStaff(request);
    if (!staff) return privateJson({ error: 'Inicia sesión para abrir recepción.' }, 401);
    const input = await memberRequestBody(request);
    if (staff.role !== 'admin' && (input.action === 'reset' || input.action === 'settings')) {
      return privateJson({ error: 'Solo un administrador puede realizar esta acción.' }, 403);
    }
    return privateJson(await runDemoAction(input));
  } catch (error) {
    return memberApiError(error);
  }
}
