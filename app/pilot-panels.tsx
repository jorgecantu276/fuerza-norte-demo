'use client';

import {
  Check, CircleAlert, Clock3, Copy, QrCode, Receipt, RotateCcw, Wallet, X,
} from 'lucide-react';
import { type FormEvent, useEffect, useRef, useState } from 'react';
import type { CheckInResult } from '../lib/check-in';
import { request } from './staff-panels';

const currency = new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' });
const dayFormat = new Intl.DateTimeFormat('es-MX', {
  day: 'numeric', month: 'short', year: 'numeric', timeZone: 'America/Matamoros',
});
const timeFormat = new Intl.DateTimeFormat('es-MX', {
  dateStyle: 'short', timeStyle: 'short', timeZone: 'America/Matamoros',
});
const clockFormat = new Intl.DateTimeFormat('es-MX', {
  hour: '2-digit', minute: '2-digit', timeZone: 'America/Matamoros',
});

const money = (cents: number) => currency.format(cents / 100);

function errorMessage(error: unknown, fallback: string) {
  return error instanceof Error ? error.message : fallback;
}

function usePanelData<T>(url: string, dataRevision?: number) {
  const [revision, setRevision] = useState(0);
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    void request<T>(url).then((result) => {
      if (active) {
        setData(result);
        setError('');
      }
    }).catch((cause: unknown) => {
      if (active) setError(errorMessage(cause, 'No se pudo cargar la información.'));
    }).finally(() => {
      if (active) setLoading(false);
    });
    return () => { active = false; };
  }, [url, revision, dataRevision]);

  function reload() {
    setError('');
    setLoading(true);
    setRevision((current) => current + 1);
  }

  return { data, setData, error, loading, reload };
}

function RefreshButton({ label, onClick, disabled }: { label: string; onClick: () => void; disabled: boolean }) {
  return <button type="button" className="icon-button" aria-label={label} title={label} onClick={onClick} disabled={disabled}><RotateCcw size={16} aria-hidden /></button>;
}

type RenewalItem = {
  id: string;
  name: string;
  email: string;
  paidThroughDate: string;
  status: 'due' | 'overdue';
  days: number;
};
type Renewals = { items: RenewalItem[] };
type RenewalFilter = 'all' | RenewalItem['status'];

function renewalTiming(item: RenewalItem) {
  if (item.days === 0) return 'Vence hoy';
  if (item.days === 1) return 'Vence mañana';
  if (item.days === -1) return 'Venció ayer';
  if (item.days > 0) return 'Vence en ' + item.days + ' días';
  return 'Venció hace ' + Math.abs(item.days) + ' días';
}

export function RenewalQueue({ onOpenMember, selectedMemberId, revision }: {
  onOpenMember: (id: string) => void;
  selectedMemberId?: string;
  revision?: number;
}) {
  const { data, error, loading, reload } = usePanelData<Renewals>('/api/staff/renewals', revision);
  const [filter, setFilter] = useState<RenewalFilter>('all');
  const items = data?.items ?? [];
  const filtered = items.filter((item) => filter === 'all' || item.status === filter);
  const due = items.filter((item) => item.status === 'due').length;

  return (
    <section className="card table-card" aria-labelledby="renewals-title">
      <div className="card-heading table-heading">
        <div><h2 id="renewals-title">Vencimientos</h2><p>Membresías vencidas o que vencen en los próximos 7 días.</p></div>
        <RefreshButton label="Actualizar vencimientos" onClick={reload} disabled={loading} />
      </div>
      <div className="pilot-toolbar">
        <label>Mostrar
          <select value={filter} onChange={(event) => setFilter(event.target.value as RenewalFilter)}>
            <option value="all">Todas ({items.length})</option><option value="due">Por vencer ({due})</option><option value="overdue">Vencidas ({items.length - due})</option>
          </select>
        </label>
        {error && <p className="form-error" role="alert">{error}</p>}
      </div>
      <div className="table-scroll"><table className="pilot-table">
        <thead><tr><th scope="col">Socio</th><th scope="col">Vigencia</th></tr></thead>
        <tbody>
          {filtered.map((item) => (
            <tr key={item.id} className={item.id === selectedMemberId ? 'is-selected' : undefined}>
              <td>
                <button className="person-button" type="button" aria-label={'Abrir ficha de ' + item.name}
                  aria-pressed={selectedMemberId === undefined ? undefined : item.id === selectedMemberId} onClick={() => onOpenMember(item.id)}>
                  <span><strong>{item.name}</strong><small>{item.email}</small></span>
                </button>
              </td>
              <td><span className={'status ' + (item.status === 'overdue' ? 'status-expired' : 'status-pending')}><i />{renewalTiming(item)}</span><small>{dayFormat.format(new Date(item.paidThroughDate + 'T12:00:00Z'))}</small></td>
            </tr>
          ))}
          {!filtered.length && <tr><td className="empty-state" colSpan={2}>{loading ? 'Cargando vencimientos…' : error ? 'No hay datos disponibles.' : 'No hay socios en esta lista.'}</td></tr>}
        </tbody>
      </table></div>
    </section>
  );
}

const issueLabels: Record<string, string> = {
  failed: 'Cobro fallido', refund: 'Reembolso', dispute: 'Contracargo', unapplied: 'Pago sin aplicar',
};

type PaymentIssue = {
  id: string;
  kind: string;
  memberName: string | null;
  amount: number | null;
  createdAt: string;
  detail: string;
  resolved: boolean;
};
type PaymentIssues = { items: PaymentIssue[] };

export function PaymentInbox({ canResolve }: { canResolve: boolean }) {
  const { data, setData, error: loadError, loading, reload } = usePanelData<PaymentIssues>('/api/staff/payment-issues');
  const [active, setActive] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [showResolved, setShowResolved] = useState(false);
  const items = data?.items ?? [];
  const visible = items.filter((item) => showResolved || !item.resolved);

  async function resolveIssue(id: string) {
    setActive(id);
    setError('');
    try {
      await request('/api/staff/payment-issues', { id, resolved: true }, 'PATCH');
      setData((current) => current ? { items: current.items.map((item) => item.id === id ? { ...item, resolved: true } : item) } : current);
    } catch (cause) {
      setError(errorMessage(cause, 'No se pudo marcar la incidencia como revisada.'));
    } finally {
      setActive(null);
    }
  }

  return (
    <section className="card simple-card pilot-inbox" aria-labelledby="issues-title">
      <div className="card-heading">
        <div><h2 id="issues-title">Incidencias de pago</h2><p>{items.filter((item) => !item.resolved).length} por revisar</p></div>
        <RefreshButton label="Actualizar incidencias" onClick={reload} disabled={loading || Boolean(active)} />
      </div>
      <label className="pilot-check"><input type="checkbox" checked={showResolved} onChange={(event) => setShowResolved(event.target.checked)} /> Mostrar revisadas</label>
      {(error || loadError) && <p className="form-error" role="alert">{error || loadError}</p>}
      {!visible.length ? <p className="pilot-empty">{loading ? 'Cargando incidencias…' : loadError ? 'No hay datos disponibles.' : 'No hay incidencias en esta vista.'}</p> :
        <ul className="pilot-issues">{visible.map((item) => (
          <li key={item.id}>
            <div className="pilot-issue-title"><CircleAlert size={16} aria-hidden /><strong>{issueLabels[item.kind] ?? 'Incidencia de pago'}</strong>{item.amount !== null && <span>{money(item.amount)}</span>}</div>
            <p>{item.memberName ?? 'Socio sin identificar'} · {timeFormat.format(new Date(item.createdAt))}</p>
            <p>{item.detail}</p>
            {item.resolved ? <span className="status status-active"><Check size={13} /> Revisada</span> :
              canResolve && <button type="button" className="text-button" disabled={Boolean(active)} onClick={() => void resolveIssue(item.id)}><Check size={14} /> Marcar como revisada</button>}
          </li>
        ))}</ul>}
    </section>
  );
}

type TenderTotals = { cash: number; transfer: number; terminal: number; online: number };
type Shift = { id: string; openedAt: string; openingAmount: number; expectedAmount: number; totals: TenderTotals; unapplied?: number };
type ClosedShift = Shift & { closedAt: string; countedAmount: number; difference: number };
type CashState = { open: Shift | null; history: ClosedShift[] };

function parseCashAmount(amount: string) {
  const value = amount.trim();
  if (!/^\d+(?:[.,]\d{1,2})?$/.test(value)) return null;
  const [whole, fraction = ''] = value.split(/[.,]/);
  const cents = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
  return Number.isSafeInteger(cents) ? cents : null;
}

function TenderSummary({ totals }: { totals: TenderTotals }) {
  return <dl className="detail-list pilot-totals">
    <div><dt>Efectivo</dt><dd>{money(totals.cash)}</dd></div>
    <div><dt>Transferencia</dt><dd>{money(totals.transfer)}</dd></div>
    <div><dt>Terminal</dt><dd>{money(totals.terminal)}</dd></div>
    <div><dt>En línea</dt><dd>{money(totals.online)}</dd></div>
  </dl>;
}

export function CashClosing({ onOpenIssues }: { onOpenIssues?: () => void }) {
  const { data, setData, error: loadError, loading, reload } = usePanelData<CashState>('/api/staff/cash');
  const [value, setValue] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const shift = data?.open;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!data) return;
    const amount = parseCashAmount(value);
    if (amount === null) {
      setError('Escribe un importe en pesos con hasta dos decimales.');
      return;
    }
    setBusy(true);
    setNotice('');
    setError('');
    try {
      const result = await request<CashState>('/api/staff/cash', shift
        ? { action: 'close', shiftId: shift.id, countedAmount: amount }
        : { action: 'open', openingAmount: amount });
      setData(result);
      setValue('');
      setNotice(shift ? 'Corte guardado.' : 'Caja abierta.');
    } catch (cause) {
      setError(errorMessage(cause, 'No se pudo actualizar la caja.'));
    } finally {
      setBusy(false);
    }
  }

  return <div className="dashboard-grid cash-layout">
    <section className="card simple-card" aria-labelledby="cash-turn-title">
      <div className="card-heading">
        <div><h2 id="cash-turn-title">{shift ? 'Turno abierto' : data ? 'Caja cerrada' : 'Turno de caja'}</h2>{shift && <p>Desde {timeFormat.format(new Date(shift.openedAt))}</p>}</div>
        <RefreshButton label="Actualizar caja" onClick={reload} disabled={loading || busy} />
      </div>
      {shift && <>
        <dl className="detail-list pilot-totals">
          <div><dt>Fondo inicial</dt><dd>{money(shift.openingAmount)}</dd></div>
          <div className="cash-expected"><dt>Efectivo esperado</dt><dd>{money(shift.expectedAmount)}</dd></div>
        </dl>
        <TenderSummary totals={shift.totals} />
        {Boolean(shift.unapplied) && <div className="inline-note">
          <CircleAlert size={16} aria-hidden /> <span>{money(shift.unapplied ?? 0)} en pagos por revisar.</span>
          {onOpenIssues && <button className="text-button" type="button" onClick={onOpenIssues}>Ver incidencias</button>}
        </div>}
      </>}
      {(error || loadError) && <p className="form-error" role="alert">{error || loadError}</p>}
      {notice && <p role="status">{notice}</p>}
      {data ? <form className="stack" onSubmit={(event) => void submit(event)}>
        <label>{shift ? 'Efectivo contado (MXN)' : 'Fondo inicial (MXN)'}
          <input type="text" inputMode="decimal" value={value} maxLength={13} onChange={(event) => setValue(event.target.value)} placeholder="0.00" required disabled={busy} />
        </label>
        <button className="button button-primary" type="submit" disabled={busy || loading}><Wallet size={17} /> {shift ? 'Cerrar turno y guardar corte' : 'Abrir turno'}</button>
      </form> : loading && <p role="status">Cargando caja…</p>}
    </section>
    <section className="card table-card" aria-labelledby="cash-history-title">
      <div className="card-heading table-heading"><h2 id="cash-history-title">Cortes anteriores</h2><span className="stat-icon"><Receipt size={18} /></span></div>
      <div className="table-scroll"><table className="pilot-table">
        <thead><tr><th scope="col">Cierre</th><th scope="col">Esperado</th><th scope="col">Contado</th><th scope="col">Diferencia</th></tr></thead>
        <tbody>
          {data?.history.map((entry) => <tr key={entry.id}><td><strong>{timeFormat.format(new Date(entry.closedAt))}</strong><small>Fondo inicial {money(entry.openingAmount)}</small></td><td>{money(entry.expectedAmount)}</td><td>{money(entry.countedAmount)}</td><td><strong className={entry.difference < 0 ? 'status-expired' : ''}>{money(entry.difference)}</strong></td></tr>)}
          {!data?.history.length && <tr><td colSpan={4} className="empty-state">{loading ? 'Cargando cortes…' : loadError ? 'No hay datos disponibles.' : 'Todavía no hay cortes.'}</td></tr>}
        </tbody>
      </table></div>
    </section>
  </div>;
}

type CheckInCode = { code: string; expiresAt: string };
type VisibleCode = CheckInCode & { image: string };

export function MemberQr({ memberId, memberPortal }: { memberId: string; memberPortal: boolean }) {
  const [pass, setPass] = useState<VisibleCode | null>(null);
  const [expired, setExpired] = useState(false);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!pass) return;
    const timer = window.setTimeout(() => {
      setPass(null);
      setExpired(true);
    }, Math.max(0, Date.parse(pass.expiresAt) - Date.now()));
    return () => window.clearTimeout(timer);
  }, [pass]);

  async function generate() {
    setBusy(true);
    setError('');
    setExpired(false);
    setCopied(false);
    setPass(null);
    try {
      const { code, expiresAt } = await request<CheckInCode>('/api/member/check-in', { memberId, memberPortal });
      const { toDataURL } = await import('qrcode');
      const image = await toDataURL(code, { width: 200, margin: 2 });
      setPass({ code, expiresAt, image });
    } catch (cause) {
      setError(errorMessage(cause, 'No se pudo generar el código de entrada.'));
    } finally {
      setBusy(false);
    }
  }

  async function copyCode() {
    if (!pass) return;
    try {
      await navigator.clipboard.writeText(pass.code);
      setCopied(true);
    } catch {
      setError('Selecciona y copia el código desde el campo.');
    }
  }

  return <div className="member-qr">
    <h2>Entrada con QR</h2>
    <p>Muestra el código en recepción. Se puede usar una vez.</p>
    <button className="button button-secondary" type="button" disabled={busy} onClick={() => void generate()}><QrCode size={18} />{busy ? 'Generando…' : pass ? 'Generar otro código' : 'Generar código de entrada'}</button>
    {expired && <p role="status">El código venció. Genera uno nuevo para entrar.</p>}
    {error && <p className="form-error" role="alert">{error}</p>}
    {pass && <div className="member-qr-pass">
      {/* This data URL is generated from the short-lived code in the browser. */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={pass.image} width={200} height={200} alt="Código QR de entrada" />
      <p><Clock3 size={14} /> Vence a las {clockFormat.format(new Date(pass.expiresAt))}</p>
      <div className="member-qr-code"><label>Código de entrada<input readOnly value={pass.code} onFocus={(event) => event.currentTarget.select()} /></label>
        <button type="button" className="icon-button" title="Copiar código de entrada" aria-label="Copiar código de entrada" onClick={() => void copyCode()}><Copy size={16} /></button></div>
      {copied && <p role="status">Código copiado.</p>}
    </div>}
  </div>;
}

type RecentCheckIn = { id: string; memberName: string; checkedInAt: string };

const qrDenialHint: Partial<Record<Extract<CheckInResult, { allowed: false }>['reason'], string>> = {
  invalid_code: 'Pídele al socio que muestre su QR de entrada.',
  expired_or_used_code: 'Pídele al socio que genere otro QR de entrada.',
  member_not_found: 'Busca al socio por nombre para revisar su ficha.',
};

export function StaffQrCheckIn({ onOpenMember }: { onOpenMember?: (memberId: string) => void }) {
  const { data, reload } = usePanelData<{ items: RecentCheckIn[] }>('/api/staff/check-in?method=qr');
  const input = useRef<HTMLInputElement>(null);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<CheckInResult | null>(null);
  const [error, setError] = useState('');
  const recent = data?.items.slice(0, 3) ?? [];
  const deniedMember = result && 'memberId' in result ? result : null;
  const nextStep = result && !result.allowed ? qrDenialHint[result.reason] : null;

  async function checkIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const value = code.trim();
    if (busy || !value) return;
    input.current?.focus();
    setBusy(true);
    setError('');
    setResult(null);
    try {
      const received = await request<CheckInResult>('/api/staff/check-in', { code: value });
      setResult(received);
      setCode('');
      if (received.allowed) reload();
    } catch (cause) {
      setError(errorMessage(cause, 'No se pudo verificar el código.'));
    } finally {
      setBusy(false);
    }
  }

  return <div className="staff-qr">
    <form className="staff-qr-form" onSubmit={(event) => void checkIn(event)}>
      <label className="staff-qr-input">Código QR<input ref={input} value={code} maxLength={256} onChange={(event) => setCode(event.target.value)}
        placeholder="Escanea o pega el código" autoComplete="off" autoCapitalize="none" spellCheck={false} readOnly={busy} required /></label>
      <button className="button button-secondary" type="submit" disabled={busy || !code.trim()}>Validar entrada</button>
    </form>
    {error && <div className="staff-qr-result is-denied" role="alert"><CircleAlert size={16} aria-hidden />{error}</div>}
    {result && <div className={'staff-qr-result ' + (result.allowed ? 'is-allowed' : 'is-denied')} role="status">
      {result.allowed ? <Check size={16} aria-hidden /> : <X size={16} aria-hidden />}
      <div>
        <strong>{result.message}</strong>
        {'memberName' in result && <small>{result.memberName}</small>}
        {nextStep && <small>{nextStep}</small>}
        {deniedMember && onOpenMember && (
          <button type="button" className="text-button" onClick={() => onOpenMember(deniedMember.memberId)}>
            {deniedMember.reason === 'membership_expired' ? 'Renovar' : 'Ver ficha'}
          </button>
        )}
      </div>
    </div>}
    {recent.length > 0 && <details className="staff-qr-history">
      <summary>Entradas recientes con QR</summary>
      <ul>{recent.map((entry) => <li key={entry.id}><span>{entry.memberName}</span><time dateTime={entry.checkedInAt}>{timeFormat.format(new Date(entry.checkedInAt))}</time></li>)}</ul>
    </details>}
  </div>;
}
