'use client';

import {
  Activity, ArrowRight, ArrowUpRight, CalendarDays, Check, ChevronDown,
  CircleAlert, Clock3, CreditCard, Fingerprint, LayoutDashboard, Link2, LoaderCircle,
  LockKeyhole, Plus, RotateCcw, Search, Settings, Ticket, UserRound, UsersRound, Wifi, WifiOff, X, Zap,
} from 'lucide-react';
import { type FormEvent, useEffect, useState } from 'react';

type Status = 'pending' | 'approved' | 'active' | 'expired';
type Member = {
  id: string; name: string; email: string; status: Status; enrolled: boolean;
  paidThrough: string | null; accessUntil: string | null; autopay?: boolean;
};
type Payment = {
  id: string; memberId: string | null; visitorName: string | null;
  amount: number; method: string; createdAt: string; applied?: boolean;
};
type Pass = { id: string; name: string; amount: number; checkedIn: boolean; createdAt: string };
type DemoState = {
  now: string; members: Member[]; payments: Payment[]; passes: Pass[];
  settings: { billing: 'rolling' | 'fixed'; fixedDay: number; price: number };
  stripeEnabled: boolean; deviceOnline: boolean; dayPassPrice: number;
};
type Section = 'overview' | 'members' | 'payments' | 'passes' | 'settings';
type View = 'staff' | 'portal';
type Scan = { allowed: boolean; message: string; memberId: string };
type Dialog = 'signup' | 'reset' | null;

const sections = [
  { id: 'overview', label: 'Resumen', icon: LayoutDashboard },
  { id: 'members', label: 'Socios', icon: UsersRound },
  { id: 'payments', label: 'Pagos', icon: CreditCard },
  { id: 'passes', label: 'Pases de día', icon: Ticket },
  { id: 'settings', label: 'Configuración', icon: Settings },
] as const;

const statusLabels: Record<Status, string> = {
  active: 'Activa', pending: 'Por aprobar', approved: 'Aprobada', expired: 'Vencida',
};
const methodLabels: Record<string, string> = {
  cash: 'Efectivo', transfer: 'Transferencia', terminal: 'Terminal',
  online_demo: 'Pago simulado', stripe: 'Stripe', stripe_subscription: 'Stripe · recurrente',
};
const moneyFormat = new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' });
const dateFormat = new Intl.DateTimeFormat('es-MX', {
  day: 'numeric', month: 'short', year: 'numeric', timeZone: 'America/Matamoros',
});
const longDateFormat = new Intl.DateTimeFormat('es-MX', {
  weekday: 'long', day: 'numeric', month: 'long', timeZone: 'America/Matamoros',
});
const money = (value: number) => moneyFormat.format(value / 100);
const dateText = (value: string | null) => {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.valueOf())) return value;
  return dateFormat.format(date);
};
const initials = (name: string) => name.split(/\s+/).slice(0, 2).map((word) => word[0]).join('').toUpperCase();
const defaultMemberId = (members: Member[]) =>
  members.find((member) => member.status === 'active')?.id ?? members[0]?.id ?? '';

function StatusPill({ status }: { status: Status }) {
  return <span className={`status status-${status}`}><i />{statusLabels[status]}</span>;
}

async function request<T>(url: string, data?: Record<string, unknown>): Promise<T> {
  const response = await fetch(url, data ? {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data),
  } : { cache: 'no-store' });
  const body = await response.json();
  if (!response.ok) throw new Error(body.error ?? 'No se pudo completar la acción.');
  return body as T;
}

function PaymentMethod({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  return (
    <select value={value} onChange={(event) => onChange(event.target.value)} aria-label="Método de pago">
      <option value="cash">Efectivo</option>
      <option value="transfer">Transferencia</option>
      <option value="terminal">Terminal</option>
    </select>
  );
}

export default function Home() {
  const [state, setState] = useState<DemoState | null>(null);
  const [view, setView] = useState<View>('staff');
  const [section, setSection] = useState<Section>('overview');
  const [memberId, setMemberId] = useState('');
  const [search, setSearch] = useState('');
  const [method, setMethod] = useState('cash');
  const [passMethod, setPassMethod] = useState('cash');
  const [passName, setPassName] = useState('');
  const [signupName, setSignupName] = useState('');
  const [signupEmail, setSignupEmail] = useState('');
  const [billing, setBilling] = useState<'rolling' | 'fixed'>('rolling');
  const [fixedDay, setFixedDay] = useState(1);
  const [busy, setBusy] = useState(false);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [scan, setScan] = useState<Scan | null>(null);
  const [notice, setNotice] = useState<{ text: string; error?: boolean } | null>(null);
  const [loadError, setLoadError] = useState('');
  const [simulatedAutopay, setSimulatedAutopay] = useState<string[]>([]);

  async function load() {
    try {
      const demo = await request<DemoState>('/api/demo');
      setState(demo);
      setMemberId((current) => demo.members.some((member) => member.id === current) ? current : defaultMemberId(demo.members));
      setBilling(demo.settings.billing);
      setFixedDay(demo.settings.fixedDay);
      setLoadError('');
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : 'No se pudo cargar la demo.');
    }
  }

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get('vista') === 'socio') setView('portal');
    setMemberId(params.get('miembro') ?? '');
    const payment = params.get('pago') ?? params.get('payment');
    const refresh = window.setTimeout(() => void load(), 0);
    if (payment === 'confirmando' || payment === 'success') {
      setNotice({ text: 'Confirmando el pago con Stripe.' });
      const followUps = [1500, 3200, 6000].map((delay) => window.setTimeout(() => void load(), delay));
      return () => [refresh, ...followUps].forEach((timer) => window.clearTimeout(timer));
    }
    if (payment === 'cancel' || payment === 'cancelado') setNotice({ text: 'Saliste del proceso de pago.' });
    return () => window.clearTimeout(refresh);
  }, []);

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(null), 5000);
    return () => window.clearTimeout(timer);
  }, [notice]);

  const member = state?.members.find((candidate) => candidate.id === memberId) ??
    state?.members.find((candidate) => candidate.status === 'active') ?? state?.members[0];
  const isMemberEnrolled = Boolean(member?.enrolled);
  const autopay = Boolean(member?.autopay || (member && simulatedAutopay.includes(member.id)));

  function chooseMember(id: string) {
    setMemberId(id);
    setScan(null);
    if (view === 'portal') {
      const url = new URL(window.location.href);
      url.searchParams.set('miembro', id);
      window.history.replaceState({}, '', url);
    }
  }

  function changeView(next: View) {
    setView(next);
    setNotice(null);
    const url = new URL(window.location.href);
    if (next === 'portal') {
      url.searchParams.set('vista', 'socio');
      if (member) url.searchParams.set('miembro', member.id);
    } else {
      url.searchParams.delete('vista');
      url.searchParams.delete('miembro');
    }
    url.searchParams.delete('pago');
    url.searchParams.delete('payment');
    window.history.replaceState({}, '', url);
  }

  async function act(action: string, fields: Record<string, unknown> = {}, success?: string) {
    setBusy(true);
    setNotice(null);
    try {
      const response = await request<{ state: DemoState; result?: unknown }>('/api/demo', { action, ...fields });
      setState(response.state);
      if (success) setNotice({ text: success });
      return response;
    } catch (error) {
      setNotice({ text: error instanceof Error ? error.message : 'No se pudo completar la acción.', error: true });
      return null;
    } finally {
      setBusy(false);
    }
  }

  async function submitSignup(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const email = signupEmail.trim();
    const response = await act('signup', { name: signupName.trim(), email }, 'Solicitud registrada.');
    if (!response) return;
    const added = response.state.members.find((candidate) => candidate.email.toLowerCase() === email.toLowerCase());
    if (added) chooseMember(added.id);
    setSignupName('');
    setSignupEmail('');
    setDialog(null);
  }

  async function copyLink() {
    if (!member) return;
    const link = new URL(window.location.origin);
    link.searchParams.set('vista', 'socio');
    link.searchParams.set('miembro', member.id);
    try {
      await navigator.clipboard.writeText(link.toString());
      setNotice({ text: 'Enlace del socio copiado.' });
    } catch {
      window.prompt('Copia el enlace del socio', link.toString());
    }
  }

  async function onlinePayment(mode: 'once' | 'subscription' | 'cancel') {
    if (!member || !state) return;
    if (!state.stripeEnabled) {
      if (mode === 'cancel') {
        setSimulatedAutopay((members) => members.filter((id) => id !== member.id));
        setNotice({ text: 'Cobro automático simulado desactivado.' });
        return;
      }
      const result = await act('pay', { memberId: member.id, method: 'online_demo' },
        mode === 'subscription' ? 'Primer cobro automático simulado registrado.' : 'Pago de prueba registrado.');
      if (result && mode === 'subscription') setSimulatedAutopay((members) => [...members, member.id]);
      return;
    }
    setBusy(true);
    setNotice(null);
    try {
      const result = await request<{ url?: string; ok?: boolean }>('/api/checkout', { memberId: member.id, mode });
      if (result.url) {
        window.location.assign(result.url);
        return;
      }
      if (result.ok && mode === 'cancel') {
        await load();
        setNotice({ text: 'Se detuvieron los próximos cobros.' });
      }
    } catch (error) {
      setNotice({ text: error instanceof Error ? error.message : 'El pago no pudo iniciarse.', error: true });
    } finally {
      setBusy(false);
    }
  }

  async function scanMember() {
    if (!member) return;
    const response = await act('scan', { memberId: member.id });
    if (response?.result) setScan({ ...(response.result as Omit<Scan, 'memberId'>), memberId: member.id });
  }

  async function advanceTime(days: number) {
    const response = await act('advance', { days }, 'Reloj de la demo actualizado.');
    if (response) setScan(null);
  }

  async function toggleConnection() {
    if (!state) return;
    const online = !state.deviceOnline;
    const response = await act('connection', { online }, online ? 'Lector conectado. Accesos sincronizados.' : 'Lector sin conexión.');
    if (response) setScan(null);
  }

  function advanceToExpiry() {
    if (!member?.accessUntil || !state) return;
    const diff = Date.parse(member.accessUntil) - Date.parse(state.now);
    const days = Math.min(365, Math.max(1, Math.ceil(diff / 86_400_000)));
    void advanceTime(days);
  }

  async function submitPass(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const response = await act('pass', { name: passName.trim(), method: passMethod }, 'Pase pagado.');
    if (response) setPassName('');
  }

  async function resetDemo() {
    const response = await act('reset', {}, 'La demo se reinició.');
    if (!response) return;
    setBilling(response.state.settings.billing);
    setFixedDay(response.state.settings.fixedDay);
    setMemberId(defaultMemberId(response.state.members));
    setScan(null);
    setSimulatedAutopay([]);
    setDialog(null);
  }

  const signupForm = (
    <form className="stack" onSubmit={submitSignup}>
      <label>Nombre completo<input required maxLength={100} autoComplete="name" value={signupName} onChange={(event) => setSignupName(event.target.value)} placeholder="Nombre y apellidos" /></label>
      <label>Correo electrónico<input required type="email" autoComplete="email" value={signupEmail} onChange={(event) => setSignupEmail(event.target.value)} placeholder="nombre@correo.mx" /></label>
      <button className="button button-primary" disabled={busy} type="submit">Enviar solicitud <ArrowRight size={16} /></button>
    </form>
  );

  const memberSelector = member && state && (
    <label className="selector-label">Socio
      <span className="select-wrap">
        <select value={member.id} onChange={(event) => chooseMember(event.target.value)}>
          {state.members.map((candidate) => <option key={candidate.id} value={candidate.id}>{candidate.name}</option>)}
        </select>
        <ChevronDown size={16} aria-hidden />
      </span>
    </label>
  );

  const currentScan = scan?.memberId === member?.id ? scan : null;
  const memberReady = member && member.enrolled && member.status !== 'pending';
  const expiryIsFuture = Boolean(member?.accessUntil && state && Date.parse(member.accessUntil) > Date.parse(state.now));
  const syncPending = Boolean(memberReady && member.paidThrough && member.paidThrough !== member.accessUntil);
  const canStartAutopay = !state?.stripeEnabled || (state.settings.billing === 'rolling' && member?.status !== 'active');

  const doorCard = state && (
    <section className="card door-card" aria-labelledby="door-title">
      <div className="door-heading">
        <h2 id="door-title">Lector simulado</h2>
        <Fingerprint size={23} strokeWidth={1.6} />
      </div>
      <button className={`device-toggle ${state.deviceOnline ? '' : 'is-offline'}`} disabled={busy} onClick={toggleConnection}
        aria-label={state.deviceOnline ? 'Desconectar lector' : 'Conectar lector'}>
        {state.deviceOnline ? <Wifi size={14} /> : <WifiOff size={14} />}{state.deviceOnline ? 'Lector conectado' : 'Lector sin conexión'}
      </button>
      {memberSelector}
      <button className="button button-signal" onClick={scanMember} disabled={busy || !member}><Fingerprint size={18} /> Simular huella</button>
      <div className={`door-result ${currentScan ? currentScan.allowed ? 'door-allowed' : 'door-denied' : ''}`} role="status" aria-live="polite">
        {currentScan ? (currentScan.allowed ? <Check size={18} /> : <LockKeyhole size={18} />) : <Activity size={18} />}
        <div><strong>{currentScan ? currentScan.allowed ? 'Acceso permitido' : 'Acceso denegado' : 'En espera de una lectura'}</strong>
        {currentScan?.message && !currentScan.allowed && <small>{currentScan.message}</small>}</div>
      </div>
      {syncPending && <p className="sync-note"><Clock3 size={13} /> Renovación pendiente de sincronizar</p>}
      <div className="door-clock">
        <div><Clock3 size={16} /><span>Reloj de la demo</span><strong>{dateText(state.now)}</strong></div>
        <div className="clock-actions">
          <button onClick={() => advanceTime(1)} disabled={busy}>+1 día</button>
          <button onClick={advanceToExpiry} disabled={busy || !expiryIsFuture}>Ir al vencimiento <ArrowUpRight size={13} /></button>
        </div>
      </div>
    </section>
  );

  const memberCard = member && state && (
    <section className="card detail-card" aria-labelledby="member-title">
      <div className="card-heading"><h2 id="member-title">Ficha del socio</h2></div>
      <div className="detail-person"><span className="avatar avatar-large">{initials(member.name)}</span><div><strong>{member.name}</strong><small>{member.email}</small></div></div>
      <dl className="detail-list">
        <div><dt>Estado</dt><dd><StatusPill status={member.status} /></dd></div>
        <div><dt>Huella simulada</dt><dd>{isMemberEnrolled ? 'Registrada' : 'Sin registrar'}</dd></div>
        <div><dt>Vigente hasta</dt><dd>{dateText(member.paidThrough)}</dd></div>
      </dl>
      {member.status === 'pending' && <button className="button button-primary" disabled={busy} onClick={() => act('approve', { memberId: member.id }, 'Solicitud aprobada.')}><Check size={16} /> Aprobar solicitud</button>}
      {member.status !== 'pending' && !member.enrolled && <button className="button button-primary" disabled={busy} onClick={() => act('enroll', { memberId: member.id }, 'Huella simulada registrada.')}><Fingerprint size={17} /> Registrar huella simulada</button>}
      {memberReady && (
        <div className="payment-fields">
          <PaymentMethod value={method} onChange={setMethod} />
          <button className="button button-primary" disabled={busy} onClick={() => act('pay', { memberId: member.id, method }, 'Pago registrado.')}><Plus size={16} /> Registrar pago</button>
        </div>
      )}
      {member.status !== 'pending' && <button className="text-button copy-link" onClick={copyLink}><Link2 size={16} /> Copiar enlace del socio</button>}
    </section>
  );

  const memberTable = state && (
    <section className="card table-card">
      <div className="card-heading table-heading">
        <h2>Socios <span className="list-count">{state.members.length}</span></h2>
        <label className="search-field"><Search size={16} /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Buscar socio" aria-label="Buscar socio" /></label>
      </div>
      <div className="table-scroll">
        <table>
          <thead><tr><th scope="col">Socio</th><th scope="col">Membresía</th><th scope="col">Vigencia</th><th scope="col"><span className="sr-only">Seleccionar</span></th></tr></thead>
          <tbody>
            {state.members.filter((candidate) => `${candidate.name} ${candidate.email}`.toLocaleLowerCase('es-MX').includes(search.trim().toLocaleLowerCase('es-MX'))).map((candidate) => (
              <tr key={candidate.id} className={candidate.id === member?.id ? 'is-selected' : ''}>
                <td><button className="person-button" aria-pressed={candidate.id === member?.id} onClick={() => chooseMember(candidate.id)}><span className="avatar" aria-hidden>{initials(candidate.name)}</span><span><strong>{candidate.name}</strong><small>{candidate.email}</small></span></button></td>
                <td><StatusPill status={candidate.status} /></td>
                <td className="table-date">{dateText(candidate.paidThrough)}</td>
                <td><button className="icon-button table-arrow" onClick={() => chooseMember(candidate.id)} aria-label={`Ver ficha de ${candidate.name}`}><ArrowUpRight size={17} /></button></td>
              </tr>
            ))}
            {!state.members.some((candidate) => `${candidate.name} ${candidate.email}`.toLocaleLowerCase('es-MX').includes(search.trim().toLocaleLowerCase('es-MX'))) && <tr><td colSpan={4} className="empty-state">No hay socios que coincidan.</td></tr>}
          </tbody>
        </table>
      </div>
    </section>
  );

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand"><span className="brand-mark"><Zap size={23} fill="currentColor" strokeWidth={1.7} /></span><div><strong>FUERZA NORTE</strong><small>MATAMOROS, TAM.</small></div></div>
        <nav aria-label="Navegación del gimnasio" className="sidebar-nav">
          {sections.map(({ id, label, icon: Icon }) => (
            <button key={id} className={view === 'staff' && section === id ? 'active' : ''} aria-current={view === 'staff' && section === id ? 'page' : undefined} aria-label={label} onClick={() => { if (view !== 'staff') changeView('staff'); setSection(id); }} title={label}><Icon size={18} strokeWidth={1.8} /><span>{label}</span></button>
          ))}
        </nav>
        <div className="sidebar-footer">
          <div className="sidebar-demo"><i /> Entorno de demostración</div>
          <button onClick={() => setDialog('reset')} disabled={!state || busy} title="Reiniciar demo"><RotateCcw size={16} /> Reiniciar demo</button>
        </div>
      </aside>
      <div className="workspace">
        <header className="topbar">
          <div className="topbar-current"><span>Fuerza Norte</span><span className="topbar-divider">/</span><strong>{view === 'portal' ? 'Portal del socio' : 'Sucursal Matamoros'}</strong></div>
          <div className="view-toggle" aria-label="Cambiar vista">
            <button className={view === 'staff' ? 'is-current' : ''} aria-pressed={view === 'staff'} onClick={() => changeView('staff')}><LayoutDashboard size={15} /> Recepción</button>
            <button className={view === 'portal' ? 'is-current' : ''} aria-pressed={view === 'portal'} onClick={() => changeView('portal')}><UserRound size={15} /> Portal del socio</button>
          </div>
        </header>
        <main>
          {!state && (
            <div className="card initial-status" role="status">
              {loadError ? <><CircleAlert size={24} /><p>{loadError}</p><button className="button button-primary" onClick={load}>Volver a intentar</button></> : <><LoaderCircle className="spin" size={25} /><p>Cargando el gimnasio…</p></>}
            </div>
          )}
          {state && view === 'staff' && (
            <>
              <div className="page-heading">
                <div><div className="page-date"><CalendarDays size={15} /> {longDateFormat.format(new Date(state.now))}</div>
                  <h1>{section === 'overview' ? 'Panel de recepción' : sections.find((item) => item.id === section)?.label}</h1>
                </div>
                {(section === 'overview' || section === 'members') && <button className="button button-primary" onClick={() => setDialog('signup')}><Plus size={18} /> Nuevo socio</button>}
              </div>
              {section === 'overview' && (
                <dl className="stats">
                  <div><dt>Socios activos</dt><dd>{state.members.filter((candidate) => candidate.status === 'active').length}</dd></div>
                  <div><dt>Por aprobar</dt><dd>{state.members.filter((candidate) => candidate.status === 'pending').length}</dd></div>
                  <div><dt>Total cobrado</dt><dd>{money(state.payments.reduce((total, payment) => total + payment.amount, 0))}</dd></div>
                </dl>
              )}
              {(section === 'overview' || section === 'members') && (
                <div className="dashboard-grid workbench">{memberTable}<aside className="inspector" aria-label="Acceso y ficha del socio">{doorCard}{memberCard}</aside></div>
              )}
              {section === 'payments' && (
                <div className="dashboard-grid">
                  <section className="card table-card">
                    <div className="card-heading table-heading"><div><h2>Historial de pagos</h2><p>Pagos en línea y en recepción.</p></div><span className="stat-icon"><CreditCard size={20} /></span></div>
                    <div className="table-scroll"><table><thead><tr><th>Persona</th><th>Método</th><th>Fecha</th><th>Importe</th></tr></thead><tbody>
                      {state.payments.map((payment) => <tr key={payment.id}><td><strong>{state.members.find((candidate) => candidate.id === payment.memberId)?.name ?? payment.visitorName ?? 'Pase de día'}</strong></td><td>{methodLabels[payment.method] ?? payment.method}</td><td>{dateText(payment.createdAt)}</td><td><strong>{money(payment.amount)}</strong>{payment.applied === false && <span className="payment-note">Requiere revisión</span>}</td></tr>)}
                      {!state.payments.length && <tr><td className="empty-state" colSpan={4}>Todavía no hay pagos.</td></tr>}
                    </tbody></table></div>
                  </section>
                  <div className="content-column">{memberSelector && <div className="card simple-card">{memberSelector}</div>}{memberCard}</div>
                </div>
              )}
              {section === 'passes' && (
                <div className="dashboard-grid">
                  <section className="card table-card">
                    <div className="card-heading table-heading"><div><h2>Visitas</h2><p>Registra el ingreso y abre la puerta desde recepción.</p></div><span className="stat-icon stat-green"><Ticket size={20} /></span></div>
                    <div className="table-scroll"><table><thead><tr><th>Visitante</th><th>Importe</th><th>Ingreso</th></tr></thead><tbody>
                      {state.passes.map((pass) => <tr key={pass.id}><td><strong>{pass.name}</strong></td><td>{money(pass.amount)}</td><td>{pass.checkedIn ? <span className="status status-active"><i /> Registrado</span> : <button className="button button-secondary compact" disabled={busy} onClick={() => act('checkIn', { passId: pass.id }, 'Entrada registrada.')}><Check size={14} /> Registrar ingreso</button>}</td></tr>)}
                      {!state.passes.length && <tr><td className="empty-state" colSpan={3}>Todavía no hay pases registrados.</td></tr>}
                    </tbody></table></div>
                  </section>
                  <section className="card simple-card"><div className="card-heading"><h2>Nuevo pase de día</h2><strong>{money(state.dayPassPrice)} MXN</strong></div><form className="stack" onSubmit={submitPass}><label>Nombre del visitante<input required maxLength={100} value={passName} onChange={(event) => setPassName(event.target.value)} placeholder="Nombre y apellidos" /></label><label>Método de pago<PaymentMethod value={passMethod} onChange={setPassMethod} /></label><button className="button button-primary" disabled={busy} type="submit"><Plus size={16} /> Registrar pase</button></form></section>
                </div>
              )}
              {section === 'settings' && (
                <section className="card simple-card settings-card">
                  <h2>Facturación de membresías</h2>
                  <form className="stack" onSubmit={(event) => { event.preventDefault(); void act('settings', { billing, fixedDay }, 'Configuración guardada.'); }}>
                    <label>Fecha de renovación<select value={billing} onChange={(event) => setBilling(event.target.value as 'rolling' | 'fixed')}><option value="rolling">Según la fecha de alta</option><option value="fixed">Día fijo de cada mes</option></select></label>
                    {billing === 'fixed' && <label>Día de cobro<input required type="number" min={1} max={28} value={fixedDay} onChange={(event) => setFixedDay(Number(event.target.value))} /></label>}
                    <div className="settings-price"><span>Mensualidad</span><strong>{money(state.settings.price)} MXN</strong></div>
                    <button className="button button-primary" type="submit" disabled={busy}><Check size={16} /> Guardar cambios</button>
                  </form>
                </section>
              )}
            </>
          )}
          {state && view === 'portal' && (
            <div className="portal">
              <div className="page-heading"><div><h1>Mi membresía</h1><p>Consulta tu vigencia y paga tu próxima mensualidad.</p></div></div>
              <div className="portal-grid">
                <section className="card simple-card portal-membership">
                  <div className="portal-controls">{memberSelector}<button className="icon-button" type="button" onClick={load} aria-label="Actualizar membresía" title="Actualizar membresía"><RotateCcw size={16} /></button></div>
                  {member && <><div className="portal-plan"><span>Plan mensual</span><strong>{money(state.settings.price)} <small>MXN / mes</small></strong></div>
                    <dl className="detail-list"><div><dt>Membresía</dt><dd><StatusPill status={member.status} /></dd></div><div><dt>Vigente hasta</dt><dd>{dateText(member.paidThrough)}</dd></div>
                    {autopay && <div><dt>Cobro automático</dt><dd>{state.stripeEnabled ? 'Activo' : 'Simulado'}</dd></div>}</dl>
                    {member.status === 'pending' ? <div className="inline-note"><Clock3 size={18} /> Recepción revisará tu solicitud.</div> : !member.enrolled ? <div className="inline-note"><Fingerprint size={18} /> Completa el registro de tu huella en recepción.</div> : <div className="stack">
                      <p className="inline-note"><CreditCard size={18} />{state.stripeEnabled ? 'Stripe en modo de prueba.' : 'Pagos simulados para la demostración.'}</p>
                      <button className="button button-primary" disabled={busy} onClick={() => onlinePayment('once')}>Pagar una mensualidad <ArrowRight size={16} /></button>
                      {!autopay && canStartAutopay && <button className="button button-secondary" disabled={busy} onClick={() => onlinePayment('subscription')}>Activar cobro automático</button>}
                      {(autopay || state.stripeEnabled) && <button className="button button-secondary" disabled={busy} onClick={() => onlinePayment('cancel')}>Detener cobros futuros</button>}
                    </div>}
                  </>}
                </section>
                <section className="card simple-card">
                  <span className="stat-icon"><UsersRound size={21} /></span><h2>Solicitar membresía</h2><p>Envíanos tus datos. Recepción revisará tu solicitud y registrará tu huella en el gimnasio.</p>
                  {signupForm}
                </section>
              </div>
            </div>
          )}
        </main>
      </div>
      {notice && <div className={`toast ${notice.error ? 'toast-error' : ''}`} role={notice.error ? 'alert' : 'status'}>{notice.error ? <CircleAlert size={18} /> : <Check size={18} />}<span>{notice.text}</span><button className="icon-button" aria-label="Cerrar aviso" onClick={() => setNotice(null)}><X size={16} /></button></div>}
      {dialog && (
        <div className="dialog-backdrop" onClick={() => { if (!busy) setDialog(null); }}>
          <section className="card dialog" role="dialog" aria-modal="true" aria-labelledby="dialog-title" onClick={(event) => event.stopPropagation()} onKeyDown={(event) => { if (event.key === 'Escape' && !busy) setDialog(null); }}>
            <div className="card-heading"><h2 id="dialog-title">{dialog === 'signup' ? 'Nuevo socio' : 'Reiniciar demo'}</h2><button autoFocus className="icon-button" onClick={() => setDialog(null)} disabled={busy} aria-label="Cerrar ventana"><X size={19} /></button></div>
            {dialog === 'signup' ? signupForm : <><p>Esto restablece los socios, los pagos y el reloj de la demostración.</p><div className="dialog-actions"><button className="button button-secondary" disabled={busy} onClick={() => setDialog(null)}>Cancelar</button><button className="button button-primary" disabled={busy} onClick={resetDemo}><RotateCcw size={16} /> Reiniciar demo</button></div></>}
          </section>
        </div>
      )}
    </div>
  );
}
