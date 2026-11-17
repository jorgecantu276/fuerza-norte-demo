import { memberApiError, privateJson } from '@/lib/member-api';
import { processWhatsappReminders, validWhatsappJobAuthorization } from '@/lib/whatsapp';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  if (!validWhatsappJobAuthorization(request)) {
    return privateJson({ error: 'Credenciales del programador inválidas.' }, 401);
  }
  try {
    return privateJson(await processWhatsappReminders());
  } catch (error) {
    return memberApiError(error);
  }
}
