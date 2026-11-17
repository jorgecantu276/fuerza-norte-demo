import { listRenewals, setRenewalPhone } from '@/lib/frontdesk-ops';
import { memberApiError, privateJson } from '@/lib/member-api';
import { getStaff, readStaffJson } from '@/lib/staff-auth';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  try {
    if (!await getStaff(request)) return privateJson({ error: 'Inicia sesión para ver las renovaciones.' }, 401);
    return privateJson(await listRenewals());
  } catch (error) {
    return memberApiError(error);
  }
}

export async function PATCH(request: Request) {
  try {
    if (!await getStaff(request)) return privateJson({ error: 'Inicia sesión para guardar el teléfono.' }, 401);
    return privateJson(await setRenewalPhone(await readStaffJson(request)));
  } catch (error) {
    return memberApiError(error);
  }
}
