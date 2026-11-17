import { DemoError } from './domain';
import { StaffAuthError } from './staff-auth';

export { readStaffJson as memberRequestBody } from './staff-auth';

export function privateJson(data: unknown, status = 200, headers?: HeadersInit) {
  const resultHeaders = new Headers(headers);
  resultHeaders.set('Cache-Control', 'no-store');
  return Response.json(data, { status, headers: resultHeaders });
}

export function memberApiError(error: unknown) {
  if (error instanceof DemoError || error instanceof StaffAuthError) return privateJson({ error: error.message }, error.status);
  console.error('App API failed', error instanceof Error ? error.name : 'Unknown error');
  return privateJson({ error: 'No se pudo completar la solicitud. Inténtalo de nuevo.' }, 500);
}
