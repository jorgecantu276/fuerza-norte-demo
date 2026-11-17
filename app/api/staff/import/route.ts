import { DemoError, importMembersFromCsv } from '@/lib/domain';
import { requireBranchStaff } from '@/lib/branch-access';
import { MemberCsvError, memberCsvByteLimit } from '@/lib/member-import';
import { assertStaffMutationOrigin, StaffAuthError } from '@/lib/staff-auth';

export const runtime = 'nodejs';

// JSON strings may encode an input byte as a six-character Unicode escape.
const requestByteLimit = memberCsvByteLimit * 6 + 128;

function reply(body: unknown, status = 200) {
  return Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });
}

async function readPayload(request: Request): Promise<unknown> {
  if (request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json') {
    throw new DemoError('Envía el archivo en formato JSON.', 415);
  }
  const reader = request.body?.getReader();
  if (!reader) throw new DemoError('Selecciona un archivo CSV.');
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let size = 0;
  let text = '';
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > requestByteLimit) {
        await reader.cancel().catch(() => {});
        throw new DemoError('El CSV supera los 256 KB.', 413);
      }
      text += decoder.decode(value, { stream: true });
    }
    return JSON.parse(text + decoder.decode()) as unknown;
  } catch (error) {
    if (error instanceof DemoError) throw error;
    throw new DemoError('El archivo debe estar codificado en UTF-8 y enviarse como JSON válido.');
  } finally {
    reader.releaseLock();
  }
}

export async function POST(request: Request) {
  try {
    assertStaffMutationOrigin(request);
    const { branchId } = await requireBranchStaff(request);
    const body = await readPayload(request);
    if (body === null || typeof body !== 'object' || !('csv' in body) || typeof body.csv !== 'string'
      || !('mode' in body) || (body.mode !== 'preview' && body.mode !== 'apply')) {
      throw new DemoError('Selecciona un archivo CSV y una acción válida.');
    }
    return reply(await importMembersFromCsv(body.csv, body.mode, branchId));
  } catch (error) {
    if (error instanceof DemoError || error instanceof MemberCsvError || error instanceof StaffAuthError) {
      return reply({ error: error.message }, error.status);
    }
    console.error('Member CSV import failed', error instanceof Error ? error.name : 'Unknown error');
    return reply({ error: 'No se pudo importar el archivo. Inténtalo de nuevo.' }, 500);
  }
}
