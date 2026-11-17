import { DemoError, getDemoState, runDemoAction } from '../../../lib/domain';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function response(data: unknown, status = 200) {
  return Response.json(data, { status, headers: { 'Cache-Control': 'no-store' } });
}

function errorResponse(error: unknown) {
  if (error instanceof DemoError) return response({ error: error.message }, error.status);
  console.error('Demo API failed', error);
  return response({ error: 'No se pudo completar la acción. Inténtalo de nuevo.' }, 500);
}

export async function GET() {
  try {
    return response(await getDemoState());
  } catch (error) {
    return errorResponse(error);
  }
}

export async function POST(request: Request) {
  let input: unknown;
  try {
    input = await request.json();
  } catch {
    return response({ error: 'La solicitud no es válida.' }, 400);
  }

  try {
    return response(await runDemoAction(input));
  } catch (error) {
    return errorResponse(error);
  }
}
