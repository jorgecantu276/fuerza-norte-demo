import { cancelClass, classRoster, listClasses, scheduleClass } from '@/lib/classes';
import { requireBranchStaff } from '@/lib/branch-access';
import { memberApiError, privateJson } from '@/lib/member-api';
import { readStaffJson } from '@/lib/staff-auth';

export const runtime = 'nodejs';

export async function GET(request: Request) {
  try {
    const { branchId } = await requireBranchStaff(request);
    const classId = new URL(request.url).searchParams.get('classId');
    return privateJson(classId === null ? await listClasses(branchId) : await classRoster(branchId, classId));
  } catch (error) {
    return memberApiError(error);
  }
}

export async function POST(request: Request) {
  try {
    const { branchId } = await requireBranchStaff(request);
    const input = await readStaffJson(request);
    if (input.action === 'schedule') return privateJson(await scheduleClass(branchId, input), 201);
    if (input.action === 'cancel') return privateJson(await cancelClass(branchId, input.classId));
    return privateJson({ error: 'Elige una acción válida.' }, 400);
  } catch (error) {
    return memberApiError(error);
  }
}
