import { randomUUID } from 'node:crypto';
import { defaultBranchId, demoGymId } from './branch-schema';
import { getDemoState } from './domain';
import { getStaff, StaffAuthError, type Staff } from './staff-auth';
import { transact } from './storage';

export interface Branch { id: string; name: string }
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export function staffBranchChoices(staff: Staff) {
  const read = () => transact((db) => db.query<Branch>(
    'SELECT b.id, b.name FROM demo_branches b LEFT JOIN demo_staff_branches s '
    + 'ON s.gym_id = b.gym_id AND s.branch_id = b.id AND s.staff_id = $2 '
    + 'WHERE b.gym_id = $1 AND ($3::boolean OR s.staff_id IS NOT NULL) '
    + 'ORDER BY (b.id = $4) DESC, b.name, b.id',
    [demoGymId, staff.id, staff.role === 'admin', defaultBranchId],
  ));
  return read().then(async (branches) => {
    if (branches.length || staff.role !== 'admin') return branches;
    await getDemoState();
    return read();
  });
}

export async function requireBranchStaff(request: Request, authenticated?: Staff) {
  const staff = authenticated ?? await getStaff(request);
  if (!staff) throw new StaffAuthError('Inicia sesión para continuar.', 401);
  const branches = await staffBranchChoices(staff);
  const selected = request.headers.get('x-gym-branch');
  const branch = selected === null ? branches[0] : branches.find(({ id }) => id === selected);
  if (!branch) throw new StaffAuthError('Tu cuenta no tiene acceso a esta sucursal.', 403);
  return { staff, branchId: branch.id };
}

export async function findBranchForMember(memberId: string) {
  if (!uuid.test(memberId)) return null;
  const [member] = await transact((db) => db.query<{ branch_id: string }>(
    'SELECT branch_id FROM demo_members WHERE gym_id = $1 AND id = $2', [demoGymId, memberId],
  ));
  return member?.branch_id ?? null;
}

export async function createBranch(value: unknown) {
  const name = typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : '';
  if (name.length < 2 || name.length > 80) throw new StaffAuthError('Escribe un nombre de 2 a 80 caracteres.', 400);
  await getDemoState();
  return transact(async (db) => {
    await db.query('SELECT id FROM demo_gyms WHERE id = $1 FOR UPDATE', [demoGymId]);
    const [existing] = await db.query(
      'SELECT id FROM demo_branches WHERE gym_id = $1 AND lower(name) = lower($2)', [demoGymId, name],
    );
    if (existing) throw new StaffAuthError('Ya existe una sucursal con ese nombre.', 409);
    const [branch] = await db.query<Branch>(
      'INSERT INTO demo_branches (gym_id, id, name) VALUES ($1,$2,$3) RETURNING id, name',
      [demoGymId, 'branch-' + randomUUID(), name],
    );
    return branch;
  });
}
