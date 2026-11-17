'use client';

import { ArrowRight, Download, FileUp, LockKeyhole, UserRoundPlus } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';

export type Staff = { id: string; name: string; email: string; role: 'admin' | 'staff' };
export type Branch = { id: string; name: string };

export const activeBranch = () => typeof window === 'undefined' ? null : window.sessionStorage.getItem('fuerza-norte-branch');
export function setActiveBranch(branchId: string | null) {
  if (branchId) window.sessionStorage.setItem('fuerza-norte-branch', branchId);
  else window.sessionStorage.removeItem('fuerza-norte-branch');
}

export class RequestError extends Error {
  constructor(message: string, public readonly status: number) {
    super(message);
    this.name = 'RequestError';
  }
}

export async function request<T>(url: string, data?: Record<string, unknown>, method = data ? 'POST' : 'GET', signal?: AbortSignal): Promise<T> {
  const headers = new Headers();
  const branchId = activeBranch();
  if (branchId) headers.set('x-gym-branch', branchId);
  if (data) headers.set('Content-Type', 'application/json');
  const response = await fetch(url, {
    method,
    signal,
    cache: 'no-store',
    headers,
    body: data ? JSON.stringify(data) : undefined,
  });
  const body = await response.json().catch(() => null);
  if (!response.ok) {
    throw new RequestError(body?.error ?? 'No se pudo completar la solicitud.', response.status);
  }
  return body as T;
}

export function StaffLogin({ onLogin }: { onLogin: (staff: Staff) => void }) {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function login(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    setBusy(true);
    setError('');
    try {
      const { staff } = await request<{ staff: Staff }>('/api/staff/session', {
        email: fields.get('email'),
        password: fields.get('password'),
      });
      onLogin(staff);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'No se pudo iniciar sesión.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card simple-card login-card">
      <span className="stat-icon"><LockKeyhole size={21} aria-hidden /></span>
      <h1>Acceso del personal</h1>
      <form className="stack" onSubmit={login}>
        <label>Correo electrónico<input type="email" name="email" autoComplete="username" maxLength={254} required /></label>
        <label>Contraseña<input type="password" name="password" autoComplete="current-password" maxLength={128} required /></label>
        {error && <p className="form-error" role="alert">{error}</p>}
        <button className="button button-primary" disabled={busy} type="submit">{busy ? 'Iniciando sesión…' : 'Iniciar sesión'} <ArrowRight size={16} /></button>
      </form>
    </section>
  );
}

const roles = { admin: 'Administración', staff: 'Recepción' } as const;
type StaffAccount = Staff & { enabled: boolean; branchId?: string | null };

export function StaffAccounts({ branches }: { branches: Branch[] }) {
  const [accounts, setAccounts] = useState<StaffAccount[] | null>(null);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let active = true;
    void request<{ accounts: StaffAccount[] }>('/api/staff/accounts').then((result) => {
      if (active) setAccounts(result.accounts);
    }).catch((cause) => {
      if (active) setError(cause instanceof Error ? cause.message : 'No se pudieron cargar las cuentas.');
    });
    return () => { active = false; };
  }, []);

  async function createAccount(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const fields = new FormData(form);
    setBusy(true);
    setError('');
    setStatus('');
    try {
      const { account } = await request<{ account: StaffAccount }>('/api/staff/accounts', Object.fromEntries(fields));
      setAccounts((current) => [...(current ?? []), account]);
      form.reset();
      setStatus('Cuenta creada.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'No se pudo crear la cuenta.');
    } finally {
      setBusy(false);
    }
  }

  async function updateAccount(account: StaffAccount, branchId?: string) {
    setBusy(true);
    setStatus('');
    setError('');
    try {
      const { account: updated } = await request<{ account: StaffAccount }>('/api/staff/accounts', {
        id: account.id,
        ...(branchId ? { branchId } : { enabled: !account.enabled }),
      }, 'PATCH');
      setAccounts((current) => current?.map((person) => person.id === updated.id ? { ...person, ...updated } : person) ?? []);
      setStatus(branchId ? 'Sucursal actualizada.' : updated.enabled ? 'Cuenta habilitada.' : 'Cuenta deshabilitada.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'No se pudo actualizar la cuenta.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="dashboard-grid staff-accounts">
      <section className="card table-card">
        <div className="card-heading table-heading"><h2>Cuentas del personal</h2></div>
        <div className="table-scroll"><table>
          <thead><tr><th scope="col">Nombre</th><th scope="col">Correo</th><th scope="col">Rol</th><th scope="col">Acceso</th></tr></thead>
          <tbody>
            {accounts?.map((account) => (
              <tr key={account.id}>
                <td><strong>{account.name}</strong></td><td>{account.email}</td>
                <td>{roles[account.role]}{account.role === 'staff' && <select className="staff-branch-field" aria-label={'Sucursal de ' + account.name}
                  disabled={busy} value={account.branchId ?? ''} onChange={(event) => void updateAccount(account, event.target.value)}>
                  {branches.map((branch) => <option key={branch.id} value={branch.id}>{branch.name}</option>)}
                </select>}</td>
                <td>{account.role === 'admin' ? 'Habilitado' : <button
                  type="button" className="text-button" disabled={busy} onClick={() => void updateAccount(account)}
                  aria-label={`${account.enabled ? 'Deshabilitar' : 'Habilitar'} cuenta de ${account.name}`}
                >{account.enabled ? 'Deshabilitar' : 'Habilitar'}</button>}</td>
              </tr>
            ))}
            {accounts?.length === 0 && <tr><td colSpan={4} className="empty-state">Todavía no hay cuentas.</td></tr>}
            {!accounts && !error && <tr><td colSpan={4} className="empty-state">Cargando cuentas…</td></tr>}
          </tbody>
        </table></div>
      </section>
      <section className="card simple-card">
        <h2>Nueva cuenta</h2>
        <form className="stack" onSubmit={createAccount}>
          <label>Nombre<input name="name" autoComplete="off" maxLength={100} minLength={2} required /></label>
          <label>Correo electrónico<input name="email" type="email" autoComplete="off" maxLength={254} required /></label>
          <label>Rol<select name="role" defaultValue="staff"><option value="staff">Recepción</option><option value="admin">Administración</option></select></label>
          <label>Sucursal de recepción<select name="branchId" required>{branches.map((branch) => <option key={branch.id} value={branch.id}>{branch.name}</option>)}</select></label>
          <label>Contraseña<input name="password" type="password" autoComplete="new-password" minLength={12} maxLength={128} required /><small className="field-hint">Mínimo 12 caracteres.</small></label>
          {error && <p className="form-error" role="alert">{error}</p>}
          {status && <p role="status">{status}</p>}
          <button className="button button-primary" disabled={busy} type="submit"><UserRoundPlus size={16} /> {busy ? 'Creando cuenta…' : 'Crear cuenta'}</button>
        </form>
      </section>
    </div>
  );
}

type ImportRow = {
  line: number; name: string; email: string; paidThroughDate: string | null;
  status: 'ready' | 'existing' | 'invalid'; message?: string;
};
type ImportResult = {
  rows: ImportRow[];
  summary: { ready: number; existing: number; invalid: number; imported: number };
};
const rowLabel = { ready: 'Listo', existing: 'Ya existe', invalid: 'Revisar' } as const;
const sampleCsv = 'data:text/csv;charset=utf-8,' + encodeURIComponent('\ufeffnombre,correo,vigente_hasta\r\nLucía Morales,lucia@example.com,2026-12-31\r\nAndrés Ruiz,andres@example.com,\r\n');

export function MemberImport({ onImported }: { onImported: () => Promise<void> }) {
  const [file, setFile] = useState<File | null>(null);
  const [csv, setCsv] = useState('');
  const [preview, setPreview] = useState<ImportResult | null>(null);
  const [complete, setComplete] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  function selectFile(next: File | null) {
    setFile(next);
    setCsv('');
    setPreview(null);
    setComplete(false);
    setError('');
  }

  async function importCsv(mode: 'preview' | 'apply') {
    if (!file || busy) return;
    setBusy(true);
    setError('');
    try {
      let content = csv;
      if (mode === 'preview') {
        setPreview(null);
        setComplete(false);
        setCsv('');
        if (file.size > 256 * 1024) throw new Error('El archivo supera los 256 KB.');
        try {
          content = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer());
        } catch {
          throw new Error('Guarda el archivo en formato CSV UTF-8.');
        }
        setCsv(content);
      }
      const result = await request<ImportResult>('/api/staff/import', { csv: content, mode });
      setPreview(result);
      if (mode === 'apply' && result.summary.invalid === 0) {
        setComplete(true);
        if (result.summary.imported > 0) await onImported();
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'No se pudo leer el archivo.');
    } finally {
      setBusy(false);
    }
  }

  const canImport = !complete && preview && preview.summary.ready > 0 && preview.summary.invalid === 0;

  return (
    <section className="card simple-card csv-panel" aria-labelledby="csv-heading">
      <div className="card-heading">
        <h2 id="csv-heading">Archivo de socios</h2>
        <a className="text-button" href={sampleCsv} download="plantilla-socios.csv"><Download size={16} /> Descargar plantilla</a>
      </div>
      <p>Usa las columnas nombre, correo y vigente_hasta. Escribe la fecha como AAAA-MM-DD o déjala vacía si el socio no tiene un periodo pagado.</p>
      <form className="csv-controls" onSubmit={(event) => { event.preventDefault(); void importCsv('preview'); }}>
        <label className="csv-file">
          Archivo CSV
          <input className="sr-only" aria-label="Archivo CSV" type="file" name="members-csv" accept=".csv,text/csv" disabled={busy}
            onChange={(event) => selectFile(event.target.files?.[0] ?? null)} />
          <span className="csv-file-display">
            <strong>Seleccionar archivo</strong>
            <span>{file?.name ?? 'Sin archivo'}</span>
          </span>
        </label>
        <button className="button button-secondary" type="submit" disabled={busy || !file}><FileUp size={16} /> Revisar archivo</button>
      </form>
      {error && <p className="form-error" role="alert">{error}</p>}
      {preview && (
        <div className="csv-preview">
          <p role="status">
            {complete ? <><strong>{preview.summary.imported}</strong> {preview.summary.imported === 1 ? 'socio importado' : 'socios importados'}.</> :
              <><strong>{preview.summary.ready}</strong> {preview.summary.ready === 1 ? 'listo para importar' : 'listos para importar'}.</>}
            {' '}<strong>{preview.summary.existing}</strong> {preview.summary.existing === 1 ? 'ya existe' : 'ya existen'}.{' '}
            <strong>{preview.summary.invalid}</strong> con errores.
          </p>
          {!complete && preview.summary.invalid > 0 && <p className="form-error">Corrige las filas marcadas y vuelve a revisar el archivo.</p>}
          <div className="table-scroll csv-preview-table" tabIndex={0} aria-label="Resultado de la revisión del CSV">
            <table><thead><tr><th scope="col">Fila</th><th scope="col">Socio</th><th scope="col">Vigente hasta</th><th scope="col">Resultado</th></tr></thead>
              <tbody>{preview.rows.map((row, index) => (
                <tr key={`${row.line}-${index}`}>
                  <td>{row.line}</td>
                  <td><strong>{row.name || '—'}</strong>{row.email && <small>{row.email}</small>}</td>
                  <td>{row.paidThroughDate ?? '—'}</td>
                  <td><strong>{complete && row.status === 'ready' ? 'Importado' : rowLabel[row.status]}</strong>{row.message && <small>{row.message}</small>}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
          {canImport && <div className="csv-confirm">
            <p>Registra la huella simulada de cada socio en recepción para habilitar su acceso.</p>
            <button className="button button-primary" disabled={busy} onClick={() => void importCsv('apply')}>Importar {preview.summary.ready} {preview.summary.ready === 1 ? 'socio' : 'socios'}</button>
          </div>}
        </div>
      )}
    </section>
  );
}
