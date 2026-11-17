import { createMemberLink } from '../../../../lib/member-access';
import { memberApiError, memberRequestBody, privateJson } from '../../../../lib/member-api';
import { getStaff } from '../../../../lib/staff-auth';

export const runtime = 'nodejs';

export async function POST(request: Request) {
  try {
    if (!await getStaff(request)) return privateJson({ error: 'Inicia sesión para compartir un enlace.' }, 401);
    const { memberId } = await memberRequestBody(request);
    const url = await createMemberLink(memberId);
    if (!url) return privateJson({ error: 'No encontramos a este socio.' }, 404);
    return privateJson({ url });
  } catch (error) {
    return memberApiError(error);
  }
}
