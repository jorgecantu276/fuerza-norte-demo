import { createHash, randomBytes, randomUUID, scrypt, timingSafeEqual } from 'node:crypto';
import { defaultBranchId } from './branch-schema';
import { transact, type DatabaseSession } from './storage';

export type Staff = { id: string; name: string; email: string; role: 'admin' | 'staff' };
export type StaffAccount = Staff & { enabled: boolean; branchId?: string | null };
type StaffCredential = StaffAccount & { password_hash: string };

const gym = 'matamoros-demo';
const cookieName = 'fuerzanorte_staff';
const sessionSeconds = 12 * 60 * 60;
const maxJsonBytes = 8 * 1024;
const passwordOptions = { N: 2 ** 15, r: 8, p: 3, maxmem: 64 * 1024 * 1024 };
const dummySalt = randomBytes(16);
const tokenPattern = /^[A-Za-z0-9_-]{43}$/;
const uuidPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export class StaffAuthError extends Error {
  constructor(message: string, public readonly status: number) {
    super(message);
    this.name = 'StaffAuthError';
  }
}

function emailValue(value: unknown) {
  if (typeof value !== 'string') return null;
  const email = value.trim().toLowerCase();
  return email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : null;
}

function nameValue(value: unknown) {
  if (typeof value !== 'string') return null;
  const name = value.trim().replace(/\s+/g, ' ');
  return name.length >= 2 && name.length <= 100 ? name : null;
}

function passwordValue(value: unknown) {
  if (typeof value !== 'string' || value.length > 256) return null;
  const length = [...value].length;
  return length >= 12 && length <= 128 ? value : null;
}

function sessionToken(request: Request) {
  const token = request.headers.get('cookie')?.split(';')
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${cookieName}=`))
    ?.slice(cookieName.length + 1);
  return token && tokenPattern.test(token) ? token : null;
}

function digest(value: string) {
  return createHash('sha256').update(value).digest('hex');
}

function secureCookie(request: Request) {
  return process.env.RENDER === 'true' || process.env.APP_BASE_URL?.startsWith('https://')
    || new URL(request.url).protocol === 'https:';
}

export function staffCookie(request: Request, token = '') {
  return [
    `${cookieName}=${token}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${token ? sessionSeconds : 0}`,
    ...(secureCookie(request) ? ['Secure'] : []),
  ].join('; ');
}

function derivePassword(password: string, salt: Buffer) {
  return new Promise<Buffer>((resolve, reject) => {
    scrypt(password, salt, 32, passwordOptions, (error, key) => {
      if (error) reject(error);
      else resolve(key);
    });
  });
}

async function hashPassword(password: string) {
  const salt = randomBytes(16);
  const hash = await derivePassword(password, salt);
  return `scrypt-v1:${salt.toString('hex')}:${hash.toString('hex')}`;
}

async function verifyPassword(password: string, storedHash?: string) {
  const match = /^scrypt-v1:([a-f0-9]{32}):([a-f0-9]{64})$/.exec(storedHash ?? '');
  const salt = match ? Buffer.from(match[1], 'hex') : dummySalt;
  const key = await derivePassword(password, salt);
  return match !== null && timingSafeEqual(key, Buffer.from(match[2], 'hex'));
}

async function findCredential(db: DatabaseSession, email: string) {
  const [account] = await db.query<StaffCredential>(`
    SELECT id, name, email, role, enabled, password_hash
    FROM demo_staff_accounts WHERE gym_id = $1 AND email = $2`, [gym, email]);
  return account;
}

async function claimAttempt(db: DatabaseSession, bucket: string, seconds: number, limit: number) {
  const [attempt] = await db.query<{ attempts: number }>(`
    INSERT INTO demo_staff_login_windows AS w (gym_id, bucket, started_at, attempts)
    VALUES ($1, $2, CURRENT_TIMESTAMP, 1)
    ON CONFLICT (gym_id, bucket) DO UPDATE SET
      started_at = CASE WHEN w.started_at <= CURRENT_TIMESTAMP - $3 * INTERVAL '1 second'
        THEN CURRENT_TIMESTAMP ELSE w.started_at END,
      attempts = CASE WHEN w.started_at <= CURRENT_TIMESTAMP - $3 * INTERVAL '1 second'
        THEN 1 ELSE w.attempts + 1 END
    WHERE w.started_at <= CURRENT_TIMESTAMP - $3 * INTERVAL '1 second' OR w.attempts < $4
    RETURNING attempts`, [gym, bucket, seconds, limit]);
  return attempt !== undefined;
}

async function insertAccount(db: DatabaseSession, input: Omit<Staff, 'id'>, hash: string) {
  const [account] = await db.query<StaffAccount>(`
    INSERT INTO demo_staff_accounts (gym_id, id, name, email, role, password_hash)
    VALUES ($1, $2, $3, $4, $5, $6)
    ON CONFLICT (gym_id, email) DO NOTHING
    RETURNING id, name, email, role, enabled`,
  [gym, randomUUID(), input.name, input.email, input.role, hash]);
  return account;
}

async function provisionInitialAdmin(email: string) {
  const expectedEmail = emailValue(process.env.STAFF_ADMIN_EMAIL);
  if (email !== expectedEmail) return;
  const password = passwordValue(process.env.STAFF_ADMIN_PASSWORD);
  if (password === null) return;
  const accountExists = await transact(async (db) => {
    const [existing] = await db.query<{ id: string }>(
      'SELECT id FROM demo_staff_accounts WHERE gym_id = $1 LIMIT 1', [gym],
    );
    return existing !== undefined;
  });
  if (accountExists) return;
  const hash = await hashPassword(password);
  await transact(async (db) => {
    // The global rate bucket already exists by the time a login reaches bootstrap.
    await db.query("SELECT bucket FROM demo_staff_login_windows WHERE gym_id = $1 AND bucket = 'global' FOR UPDATE", [gym]);
    const [existing] = await db.query<{ id: string }>(
      'SELECT id FROM demo_staff_accounts WHERE gym_id = $1 LIMIT 1', [gym],
    );
    if (!existing) {
      await insertAccount(db, { name: nameValue(process.env.STAFF_ADMIN_NAME) ?? 'Administración', email, role: 'admin' }, hash);
    }
  });
}

export async function getStaff(request: Request): Promise<Staff | null> {
  const token = sessionToken(request);
  if (!token) return null;
  return transact(async (db) => {
    const [staff] = await db.query<Staff>(`
      SELECT a.id, a.name, a.email, a.role
      FROM demo_staff_sessions s
      JOIN demo_staff_accounts a ON a.gym_id = s.gym_id AND a.id = s.staff_id
      WHERE s.gym_id = $1 AND s.token_hash = $2 AND s.expires_at > CURRENT_TIMESTAMP AND a.enabled`,
    [gym, digest(token)]);
    return staff ?? null;
  });
}

export async function signInStaff(request: Request, input: Record<string, unknown>) {
  const email = emailValue(input.email);
  const password = passwordValue(input.password);
  if (!email || !password) throw new StaffAuthError('Revisa tu correo y contraseña.', 401);

  const attempt = await transact(async (db) => {
    if (!await claimAttempt(db, 'global', 60, 30)) return { allowed: false };
    const account = await findCredential(db, email);
    const allowed = account ? await claimAttempt(db, account.id, 600, 8) : true;
    return { allowed, account };
  });
  if (!attempt.allowed) throw new StaffAuthError('Demasiados intentos. Espera unos minutos y vuelve a intentarlo.', 429);
  let account = attempt.account;
  if (account === undefined) {
    await provisionInitialAdmin(email);
    account = await transact((db) => findCredential(db, email));
  }

  const verified = await verifyPassword(password, account?.password_hash);
  if (!verified || !account?.enabled) throw new StaffAuthError('Revisa tu correo y contraseña.', 401);

  const token = randomBytes(32).toString('base64url');
  const previousToken = sessionToken(request);
  const staff = await transact(async (db) => {
    const [active] = await db.query<Staff>(`
      SELECT id, name, email, role FROM demo_staff_accounts
      WHERE gym_id = $1 AND id = $2 AND enabled FOR UPDATE`, [gym, account.id]);
    if (!active) throw new StaffAuthError('Revisa tu correo y contraseña.', 401);
    await db.query('DELETE FROM demo_staff_sessions WHERE gym_id = $1 AND expires_at <= CURRENT_TIMESTAMP', [gym]);
    if (previousToken) {
      await db.query('DELETE FROM demo_staff_sessions WHERE gym_id = $1 AND token_hash = $2', [gym, digest(previousToken)]);
    }
    await db.query(`
      INSERT INTO demo_staff_sessions (gym_id, staff_id, token_hash, expires_at)
      VALUES ($1, $2, $3, CURRENT_TIMESTAMP + $4 * INTERVAL '1 second')`,
    [gym, active.id, digest(token), sessionSeconds]);
    await db.query('DELETE FROM demo_staff_login_windows WHERE gym_id = $1 AND bucket = $2', [gym, active.id]);
    return active;
  });
  return { staff, token };
}

export async function signOutStaff(request: Request) {
  const token = sessionToken(request);
  if (token) {
    await transact((db) => db.query('DELETE FROM demo_staff_sessions WHERE gym_id = $1 AND token_hash = $2', [gym, digest(token)]));
  }
}

export async function requireStaffAdmin(request: Request): Promise<Staff> {
  const staff = await getStaff(request);
  if (!staff) throw new StaffAuthError('Inicia sesión para continuar.', 401);
  if (staff.role !== 'admin') throw new StaffAuthError('Solo administración puede gestionar cuentas.', 403);
  return staff;
}

export async function listStaffAccounts() {
  return transact((db) => db.query<StaffAccount>(`
    SELECT a.id, a.name, a.email, a.role, a.enabled, b.branch_id AS "branchId"
    FROM demo_staff_accounts a LEFT JOIN demo_staff_branches b ON b.gym_id = a.gym_id AND b.staff_id = a.id
    WHERE a.gym_id = $1 ORDER BY a.role, a.name, a.email`, [gym]));
}

export async function createStaffAccount(input: Record<string, unknown>) {
  const name = nameValue(input.name);
  const email = emailValue(input.email);
  const password = passwordValue(input.password);
  const role = input.role;
  if (!name) throw new StaffAuthError('Escribe un nombre de 2 a 100 caracteres.', 400);
  if (!email) throw new StaffAuthError('Escribe un correo electrónico válido.', 400);
  if (!password) throw new StaffAuthError('Usa una contraseña de 12 a 128 caracteres.', 400);
  if (role !== 'admin' && role !== 'staff') throw new StaffAuthError('Elige un rol válido.', 400);
  const hash = await hashPassword(password);
  return transact(async (db) => {
    const branchId = typeof input.branchId === 'string' && input.branchId ? input.branchId : defaultBranchId;
    if (role === 'staff') await verifyBranch(db, branchId);
    const account = await insertAccount(db, { name, email, role }, hash);
    if (!account) throw new StaffAuthError('Ya existe una cuenta con este correo.', 409);
    if (role === 'staff') await assignBranch(db, account.id, branchId);
    return { ...account, branchId: role === 'staff' ? branchId : null };
  });
}

async function verifyBranch(db: DatabaseSession, branchId: string) {
  const [branch] = await db.query('SELECT id FROM demo_branches WHERE gym_id = $1 AND id = $2', [gym, branchId]);
  if (!branch) throw new StaffAuthError('Selecciona una sucursal válida.', 400);
}

function assignBranch(db: DatabaseSession, id: string, branchId: string) {
  return db.query(
    'INSERT INTO demo_staff_branches (gym_id, staff_id, branch_id) VALUES ($1,$2,$3) '
    + 'ON CONFLICT (gym_id, staff_id) DO UPDATE SET branch_id = EXCLUDED.branch_id',
    [gym, id, branchId],
  );
}

export async function setStaffAccountBranch(input: Record<string, unknown>) {
  const { id, branchId } = input;
  if (typeof id !== 'string' || !uuidPattern.test(id) || typeof branchId !== 'string') {
    throw new StaffAuthError('Selecciona una cuenta y una sucursal válidas.', 400);
  }
  return transact(async (db) => {
    await verifyBranch(db, branchId);
    const [account] = await db.query<StaffAccount>(
      "SELECT id, name, email, role, enabled FROM demo_staff_accounts WHERE gym_id = $1 AND id = $2 AND role = 'staff' FOR UPDATE",
      [gym, id],
    );
    if (!account) throw new StaffAuthError('Selecciona una cuenta de recepción.', 404);
    await assignBranch(db, id, branchId);
    return { ...account, branchId };
  });
}

export async function setStaffAccountEnabled(input: Record<string, unknown>) {
  const { id, enabled } = input;
  if (typeof id !== 'string' || !uuidPattern.test(id) || typeof enabled !== 'boolean') {
    throw new StaffAuthError('Selecciona una cuenta válida.', 400);
  }
  return transact(async (db) => {
    const [account] = await db.query<StaffAccount>(`
      UPDATE demo_staff_accounts SET enabled = $3
      WHERE gym_id = $1 AND id = $2 AND role = 'staff'
      RETURNING id, name, email, role, enabled`, [gym, id, enabled]);
    if (!account) throw new StaffAuthError('Selecciona una cuenta de recepción.', 404);
    if (!enabled) {
      await db.query('DELETE FROM demo_staff_sessions WHERE gym_id = $1 AND staff_id = $2', [gym, id]);
    }
    return account;
  });
}

export function assertStaffMutationOrigin(request: Request) {
  const site = request.headers.get('sec-fetch-site');
  if (site && site !== 'same-origin' && site !== 'none') {
    throw new StaffAuthError('La solicitud no proviene de esta aplicación.', 403);
  }
  const origin = request.headers.get('origin');
  if (!origin) return;
  const host = request.headers.get('host');
  const requestUrl = new URL(request.url);
  // Next can give route handlers an internal localhost URL even when the browser uses 127.0.0.1.
  const hostOrigin = host && /^[a-z0-9.\-:[\]]+$/i.test(host) ? requestUrl.protocol + '//' + host : null;
  const configured = [process.env.APP_BASE_URL, process.env.RENDER_EXTERNAL_URL].filter(Boolean);
  const origins = (configured.length ? configured : [request.url, hostOrigin])
    .flatMap((value) => {
      if (!value) return [];
      try { return [new URL(value).origin]; } catch { return []; }
    });
  if (!origins.includes(origin)) {
    throw new StaffAuthError('La solicitud no proviene de esta aplicación.', 403);
  }
}

export async function readStaffJson(request: Request): Promise<Record<string, unknown>> {
  assertStaffMutationOrigin(request);
  if (request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json') {
    throw new StaffAuthError('Envía un objeto JSON válido.', 415);
  }
  if (!request.body) throw new StaffAuthError('La solicitud no es válida.', 400);
  const reader = request.body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let body = '';
  let bytes = 0;
  try {
    for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) {
      bytes += chunk.value.byteLength;
      if (bytes > maxJsonBytes) {
        await reader.cancel().catch(() => {});
        throw new StaffAuthError('La solicitud es demasiado grande.', 413);
      }
      body += decoder.decode(chunk.value, { stream: true });
    }
    const value: unknown = JSON.parse(body + decoder.decode());
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid JSON object');
    return value as Record<string, unknown>;
  } catch (error) {
    if (error instanceof StaffAuthError) throw error;
    throw new StaffAuthError('La solicitud no es válida.', 400);
  } finally {
    reader.releaseLock();
  }
}
