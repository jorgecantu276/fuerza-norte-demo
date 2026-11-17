import { recentCheckIns, redeemCheckInCode } from '../../../../lib/check-in';
import { memberApiError, memberRequestBody, privateJson } from '../../../../lib/member-api';
import { getStaff } from '../../../../lib/staff-auth';

export const runtime = 'nodejs';

export async function GET(request: Request) {
  try {
    if (!await getStaff(request)) return privateJson({ error: 'Inicia sesión para ver las entradas.' }, 401);
    return privateJson(await recentCheckIns());
  } catch (error) {
    return memberApiError(error);
  }
}

export async function POST(request: Request) {
  try {
    const staff = await getStaff(request);
    if (!staff) return privateJson({ error: 'Inicia sesión para registrar entradas.' }, 401);
    const { code } = await memberRequestBody(request);
    return privateJson(await redeemCheckInCode(code, staff.id));
  } catch (error) {
    return memberApiError(error);
  }
}
