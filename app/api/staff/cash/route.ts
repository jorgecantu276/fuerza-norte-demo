import { changeCashShift, getCashState } from '@/lib/frontdesk-ops';
import { memberApiError, privateJson } from '@/lib/member-api';
import { getStaff, readStaffJson } from '@/lib/staff-auth';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  try {
    if (!await getStaff(request)) return privateJson({ error: 'Inicia sesión para consultar la caja.' }, 401);
    return privateJson(await getCashState());
  } catch (error) {
    return memberApiError(error);
  }
}

export async function POST(request: Request) {
  try {
    const staff = await getStaff(request);
    if (!staff) return privateJson({ error: 'Inicia sesión para operar la caja.' }, 401);
    return privateJson(await changeCashShift(await readStaffJson(request), staff.id));
  } catch (error) {
    return memberApiError(error);
  }
}
