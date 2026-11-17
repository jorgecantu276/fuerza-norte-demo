'use client';

import {
  Activity, ArrowRight, ArrowUpRight, CalendarDays, Check, ChevronDown,
  CircleAlert, Clock3, CreditCard, FileUp, Fingerprint, LayoutDashboard, Link2, LoaderCircle,
  LockKeyhole, LogOut, Plus, RotateCcw, Search, Settings, Ticket, UserRound, UsersRound, Wallet, Wifi, WifiOff, X, Zap,
} from 'lucide-react';
import { type FormEvent, useEffect, useState } from 'react';
import { activeBranch, MemberImport, request, RequestError, setActiveBranch, StaffAccounts, StaffLogin, type Branch, type Staff } from './staff-panels';
import { CashClosing, MemberQr, PaymentInbox, RenewalQueue, StaffQrCheckIn } from './pilot-panels';
import { MemberClasses, StaffClasses } from './class-panels';
import WhatsAppSettings from './whatsapp-settings';
import { SpeiPanel } from './spei-panel';

type Status = 'pending' | 'approved' | 'active' | 'expired';
type Member = {
  id: string; name: string; email: string; status: Status; enrolled: boolean;
  paidThrough: string | null; paidThroughDate?: string | null; accessUntil: string | null; autopay?: boolean;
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
type Section = 'overview' | 'members' | 'import' | 'classes' | 'payments' | 'renewals' | 'cash' | 'passes' | 'settings';
type View = 'staff' | 'portal';
type Scan = { allowed: boolean; message: string; memberId: string };
type Dialog = 'signup' | 'reset' | null;

const sections = [
  { id: 'overview', label: 'Resumen', icon: LayoutDashboard },
  { id: 'members', label: 'Socios', icon: UsersRound },
  { id: 'payments', label: 'Cobros', icon: CreditCard },
  { id: 'settings', label: 'Configuración', icon: Settings },
] as const;

const memberTabs = [
  { id: 'members', label: 'Socios' }, { id: 'classes', label: 'Clases' }, { id: 'passes', label: 'Pases de día' },
] as const;
const paymentTabs = [
  { id: 'payments', label: 'Pagos' }, { id: 'renewals', label: 'Renovaciones' }, { id: 'cash', label: 'Corte de caja' },
] as const;

const statusLabels: Record<Status, string> = {
  active: 'Activa', pending: 'Por aprobar', approved: 'Aprobada', expired: 'Vencida',
};
const methodLabels: Record<string, string> = {
  cash: 'Efectivo', transfer: 'Transferencia', terminal: 'Terminal',
  online_demo: 'Pago simulado', stripe: 'Stripe', stripe_subscription: 'Stripe · recurrente', mercadopago: 'Mercado Pago', spei: 'SPEI',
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
const paidDateText = (member: Member) => dateText(member.paidThroughDate ? `${member.paidThroughDate}T12:00:00Z` : member.paidThrough);

function StatusPill({ status }: { status: Status }) {
  return <span className={`status status-${status}`}><i />{statusLabels[status]}</span>;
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
  const [staff, setStaff] = useState<Staff | null | undefined>(undefined);
  const [branches, setBranches] = useState<Branch[]>([]);
  const [branchId, setBranchId] = useState('');
  const [staffState, setStaffState] = useState<DemoState | null>(null);
  const [memberState, setMemberState] = useState<DemoState | null>(null);
  const [view, setView] = useState<View>('staff');
  const [publicPortal, setPublicPortal] = useState(false);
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
  const [mercadoPagoEnabled, setMercadoPagoEnabled] = useState<boolean | null>(null);
  const memberPortal = view === 'portal' && (publicPortal || !staff);
  const state = memberPortal ? memberState : staffState;
  const staffWorkspace = staff && !memberPortal;
  const admin = staff?.role === 'admin';
  const visibleSections = sections.filter(({ id }) => id !== 'settings' || admin);
  const group = section === 'import' || memberTabs.some(({ id }) => id === section) ? 'members'
    : paymentTabs.some(({ id }) => id === section) ? 'payments' : section;
  const tabs = group === 'members' ? memberTabs : group === 'payments' ? paymentTabs : null;
  const branchName = branches.find(({ id }) => id === branchId)?.name ?? 'Sucursal Matamoros';

  async function load(source: 'staff' | 'member', initialMemberId?: string) {
    try {
      const demo = await request<DemoState>(source === 'staff' ? '/api/demo' : '/api/member');
      if (source === 'member') {
        setMemberState(demo);
      } else {
        setStaffState(demo);
        setMemberId((current) => {
          const selected = initialMemberId ?? current;
          return demo.members.some((member) => member.id === selected) ? selected : defaultMemberId(demo.members);
        });
        setBilling(demo.settings.billing);
        setFixedDay(demo.settings.fixedDay);
      }
      setLoadError('');
    } catch (error) {
      if (source === 'staff' && error instanceof RequestError && error.status === 401) {
        clearStaffSession();
      } else {
        setLoadError(error instanceof Error ? error.message : 'No se pudo cargar el gimnasio.');
      }
    }
  }

  async function loadStaffBranch(memberId?: string) {
    try {
      const result = await request<{ branches: Branch[] }>('/api/staff/branches');
      setBranches(result.branches);
      const stored = activeBranch();
      const selected = result.branches.find(({ id }) => id === stored) ?? result.branches[0];
      if (!selected) throw new Error('Tu cuenta necesita una sucursal asignada.');
      setActiveBranch(selected.id);
      setBranchId(selected.id);
      await load('staff', memberId);
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : 'No se pudieron cargar las sucursales.');
    }
  }

  function switchBranch(id: string) {
    if (id === branchId) return;
    setActiveBranch(id);
    setBranchId(id);
    setMemberId('');
    setScan(null);
    setNotice(null);
    setSearch('');
    setStaffState(null);
    void load('staff');
  }

  async function addBranch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const name = new FormData(form).get('name');
    setBusy(true);
    try {
      const { branch } = await request<{ branch: Branch }>('/api/staff/branches', { name });
      setBranches((current) => [...current, branch]);
      form.reset();
      setNotice({ text: 'Sucursal creada.' });
    } catch (error) {
      setNotice({ error: true, text: error instanceof Error ? error.message : 'No se pudo crear la sucursal.' });
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    let active = true;
    const timers: number[] = [];
    async function initialize() {
      const url = new URL(window.location.href);
      const token = url.searchParams.get('acceso');
      const portalView = Boolean(token) || url.searchParams.get('vista') === 'socio';
      const separatePortal = Boolean(token) || url.searchParams.get('modo') === 'publico';
      let linkError: string | undefined;
      if (portalView) setView('portal');
      setPublicPortal(separatePortal);
      if (token) {
        url.searchParams.delete('acceso');
        url.searchParams.delete('miembro');
        url.searchParams.set('vista', 'socio');
        url.searchParams.set('modo', 'publico');
        window.history.replaceState({}, '', url);
        try {
          await request('/api/member', { action: 'exchange', token });
        } catch (error) {
          linkError = error instanceof Error ? error.message : 'El enlace del socio no es válido.';
        }
      }
      let session: Staff | null;
      try {
        session = (await request<{ staff: Staff | null }>('/api/staff/session')).staff;
      } catch (error) {
        if (active) {
          setStaff(null);
          setLoadError(error instanceof Error ? error.message : 'No se pudo verificar la sesión.');
        }
        return;
      }
      if (!active) return;
      setStaff(session);
      const source = portalView && (separatePortal || !session) ? 'member' : 'staff';
      if (source === 'staff' && !session) return;
      if (source === 'staff') await loadStaffBranch(url.searchParams.get('miembro') ?? undefined);
      else await load('member');
      if (!active) return;
      if (linkError) setNotice({ text: linkError, error: true });
      const payment = url.searchParams.get('pago') ?? url.searchParams.get('payment');
      if (payment === 'confirmando' || payment === 'success') {
        setNotice({ text: 'Estamos confirmando tu pago.' });
        [1500, 3200, 6000].forEach((delay) => timers.push(window.setTimeout(() => void load(source), delay)));
      }
      if (payment === 'revision') setNotice({ text: 'Recepción tiene que revisar el pago antes de cambiar tu vigencia.' });
      if (payment === 'cancel' || payment === 'cancelado') setNotice({ text: 'Saliste del proceso de pago.' });
    }
    timers.push(window.setTimeout(() => void initialize(), 0));
    return () => {
      active = false;
      timers.forEach((timer) => window.clearTimeout(timer));
    };
  }, []);

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(null), 5000);
    return () => window.clearTimeout(timer);
  }, [notice]);

  useEffect(() => {
    if (view !== 'portal') return;
    let active = true;
    void request<{ enabled: boolean }>('/api/mercadopago/checkout').then(({ enabled }) => {
      if (active) setMercadoPagoEnabled(enabled);
    }).catch(() => {
      if (active) setMercadoPagoEnabled(false);
    });
    return () => { active = false; };
  }, [view]);

  const member = state?.members.find((candidate) => candidate.id === memberId) ??
    state?.members.find((candidate) => candidate.status === 'active') ?? state?.members[0];
  const isMemberEnrolled = Boolean(member?.enrolled);
  const autopay = Boolean(member?.autopay || (member && simulatedAutopay.includes(member.id)));

  function chooseMember(id: string) {
    setMemberId(id);
    setScan(null);
    if (view === 'portal' && !memberPortal) {
      const url = new URL(window.location.href);
      url.searchParams.set('miembro', id);
      window.history.replaceState({}, '', url);
    }
  }

  function changeView(next: View) {
    setView(next);
    setNotice(null);
    setLoadError('');
    const url = new URL(window.location.href);
    if (next === 'portal') {
      url.searchParams.set('vista', 'socio');
      if (staff && member) url.searchParams.set('miembro', member.id);
      if (!staff) {
        url.searchParams.set('modo', 'publico');
        void load('member');
      }
    } else {
      setPublicPortal(false);
      url.searchParams.delete('vista');
      url.searchParams.delete('miembro');
      url.searchParams.delete('modo');
      if (staff && !staffState) void loadStaffBranch();
    }
    url.searchParams.delete('pago');
    url.searchParams.delete('payment');
    window.history.replaceState({}, '', url);
  }

  function clearStaffSession() {
    setActiveBranch(null);
    setBranches([]);
    setBranchId('');
    setStaff(null);
    setStaffState(null);
    setView('staff');
    setPublicPortal(false);
    setSection('overview');
    setDialog(null);
    setMemberId('');
    setScan(null);
    setSimulatedAutopay([]);
    setLoadError('');
    const url = new URL(window.location.href);
    ['vista', 'miembro', 'modo', 'pago', 'payment'].forEach((key) => url.searchParams.delete(key));
    window.history.replaceState({}, '', url);
  }

  function onLogin(session: Staff) {
    setStaff(session);
    setLoadError('');
    setSection('overview');
    void loadStaffBranch();
  }

  async function logout() {
    setBusy(true);
    try {
      await request('/api/staff/session', undefined, 'DELETE');
      clearStaffSession();
      setNotice(null);
    } catch (error) {
      setNotice({ text: error instanceof Error ? error.message : 'No se pudo cerrar la sesión.', error: true });
    } finally {
      setBusy(false);
    }
  }

  async function act(action: string, fields: Record<string, unknown> = {}, success?: string) {
    setBusy(true);
    setNotice(null);
    try {
      const response = await request<{ state: DemoState; result?: unknown }>('/api/demo', { action, ...fields });
      setStaffState(response.state);
      if (success) setNotice({ text: success });
      return response;
    } catch (error) {
      if (error instanceof RequestError && error.status === 401) clearStaffSession();
      setNotice({ text: error instanceof Error ? error.message : 'No se pudo completar la acción.', error: true });
      return null;
    } finally {
      setBusy(false);
    }
  }

  async function submitSignup(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const email = signupEmail.trim();
    if (memberPortal) {
      setBusy(true);
      try {
        await request('/api/member', { action: 'signup', name: signupName.trim(), email });
        setSignupName('');
        setSignupEmail('');
        setNotice({ text: 'Recepción revisará tu solicitud.' });
      } catch (error) {
        setNotice({ text: error instanceof Error ? error.message : 'No se pudo enviar la solicitud.', error: true });
      } finally {
        setBusy(false);
      }
      return;
    }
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
    setBusy(true);
    try {
      const { url } = await request<{ url: string }>('/api/member/link', { memberId: member.id });
      try {
        await navigator.clipboard.writeText(url);
        setNotice({ text: 'Enlace del socio copiado.' });
      } catch {
        window.prompt('Copia el enlace del socio', url);
      }
    } catch (error) {
      if (error instanceof RequestError && error.status === 401) clearStaffSession();
      setNotice({ text: error instanceof Error ? error.message : 'No se pudo crear el enlace.', error: true });
    } finally {
      setBusy(false);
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
      const successMessage = mode === 'subscription' ? 'Primer cobro automático simulado registrado.' : 'Pago de prueba registrado.';
      let result: unknown;
      if (memberPortal) {
        setBusy(true);
        try {
          const response = await request<{ state: DemoState }>('/api/member', { action: 'pay' });
          setMemberState(response.state);
          setNotice({ text: successMessage });
          result = response;
        } catch (error) {
          setNotice({ text: error instanceof Error ? error.message : 'No se pudo registrar el pago.', error: true });
        } finally {
          setBusy(false);
        }
      } else {
        result = await act('pay', { memberId: member.id, method: 'online_demo' }, successMessage);
      }
      if (result && mode === 'subscription') setSimulatedAutopay((members) => [...members, member.id]);
      return;
    }
    setBusy(true);
    setNotice(null);
    try {
      const result = await request<{ url?: string; ok?: boolean }>('/api/checkout', { memberId: member.id, mode, memberPortal });
      if (result.url) {
        window.location.assign(result.url);
        return;
      }
      if (result.ok && mode === 'cancel') {
        await load(memberPortal ? 'member' : 'staff');
        setNotice({ text: 'Se detuvieron los próximos cobros.' });
      }
    } catch (error) {
      setNotice({ text: error instanceof Error ? error.message : 'El pago no pudo iniciarse.', error: true });
    } finally {
      setBusy(false);
    }
  }

  async function mercadoPagoPayment() {
    if (!member) return;
    setBusy(true);
    setNotice(null);
    try {
      const { url } = await request<{ url: string }>('/api/mercadopago/checkout', { memberId: member.id, memberPortal });
      const checkout = new URL(url);
      if (checkout.protocol !== 'https:') throw new Error('El enlace de pago no es seguro.');
      window.location.assign(checkout);
    } catch (error) {
      setNotice({ text: error instanceof Error ? error.message : 'No se pudo abrir Mercado Pago.', error: true });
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
        {admin && <div className="clock-actions">
          <button onClick={() => advanceTime(1)} disabled={busy}>+1 día</button>
          <button onClick={advanceToExpiry} disabled={busy || !expiryIsFuture}>Ir al vencimiento <ArrowUpRight size={13} /></button>
        </div>}
      </div>
      <StaffQrCheckIn />
    </section>
  );

  const memberCard = member && state && (
    <section className="card detail-card" aria-labelledby="member-title">
      <div className="card-heading"><h2 id="member-title">Ficha del socio</h2></div>
      <div className="detail-person"><span className="avatar avatar-large">{initials(member.name)}</span><div><strong>{member.name}</strong><small>{member.email}</small></div></div>
      <dl className="detail-list">
        <div><dt>Estado</dt><dd><StatusPill status={member.status} /></dd></div>
        <div><dt>Huella simulada</dt><dd>{isMemberEnrolled ? 'Registrada' : 'Sin registrar'}</dd></div>
        <div><dt>Vigente hasta</dt><dd>{paidDateText(member)}</dd></div>
      </dl>
      {member.status === 'pending' && <button className="button button-primary" disabled={busy} onClick={() => act('approve', { memberId: member.id }, 'Solicitud aprobada.')}><Check size={16} /> Aprobar solicitud</button>}
      {member.status !== 'pending' && !member.enrolled && <button className="button button-primary" disabled={busy} onClick={() => act('enroll', { memberId: member.id }, 'Huella simulada registrada.')}><Fingerprint size={17} /> Registrar huella simulada</button>}
      {memberReady && (
        <div className="payment-fields">
          <PaymentMethod value={method} onChange={setMethod} />
          <button className="button button-primary" disabled={busy} onClick={() => act('pay', { memberId: member.id, method }, 'Pago registrado.')}><Plus size={16} /> Registrar pago</button>
        </div>
      )}
      {member.status !== 'pending' && <button className="text-button copy-link" onClick={copyLink} disabled={busy}><Link2 size={16} /> Copiar enlace del socio</button>}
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
                <td className="table-date">{paidDateText(candidate)}</td>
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
    <div className={staffWorkspace ? 'app-shell' : 'app-shell public-shell'}>
      {staffWorkspace && <aside className="sidebar">
        <div className="brand"><span className="brand-mark"><Zap size={23} fill="currentColor" strokeWidth={1.7} /></span><div><strong>FUERZA NORTE</strong><small>MATAMOROS, TAM.</small></div></div>
        <nav aria-label="Navegación del gimnasio" className="sidebar-nav">
          {visibleSections.map(({ id, label, icon: Icon }) => {
            const current = view === 'staff' && (group === id);
            return <button key={id} className={current ? 'active' : ''} aria-current={current ? 'page' : undefined} aria-label={label} onClick={() => { if (view !== 'staff') changeView('staff'); setSection(id); }} title={label}><Icon size={18} strokeWidth={1.8} /><span>{label}</span></button>;
          })}
        </nav>
        <div className="sidebar-footer">
          <div className="staff-identity"><strong>{staff.name}</strong><small>{admin ? 'Administración' : 'Recepción'}</small></div>
          <button onClick={logout} disabled={busy} title="Cerrar sesión" aria-label="Cerrar sesión"><LogOut size={16} /> Cerrar sesión</button>
        </div>
      </aside>}
      <div className="workspace">
        <header className="topbar">
          <div className="topbar-current">
            {staffWorkspace ? <><span>Fuerza Norte</span><span className="topbar-divider">/</span>{branches.length > 1 ? <select className="branch-picker" value={branchId} disabled={busy || !staffState}
              aria-label="Sucursal" onChange={(event) => switchBranch(event.target.value)}>
              {branches.map((branch) => <option key={branch.id} value={branch.id}>{branch.name}</option>)}
            </select> : <strong>{branchName}</strong>}</> : <strong>Fuerza Norte</strong>}
          </div>
          <div className="view-toggle" aria-label="Cambiar vista">
            <button className={view === 'staff' ? 'is-current' : ''} aria-pressed={view === 'staff'} onClick={() => changeView('staff')}><LayoutDashboard size={15} /> {staff ? 'Recepción' : 'Personal'}</button>
            <button className={view === 'portal' ? 'is-current' : ''} aria-pressed={view === 'portal'} onClick={() => changeView('portal')}><UserRound size={15} /> Portal del socio</button>
          </div>
        </header>
        <main>
          {staff === null && view === 'staff' && (
            <div className="login-layout">
              {loadError && <p className="form-error" role="alert">{loadError}</p>}
              <StaffLogin onLogin={onLogin} />
            </div>
          )}
          {!state && (staff === undefined || view === 'portal' || staff) && (
            <div className="card initial-status" role="status">
              {loadError ? <><CircleAlert size={24} /><p>{loadError}</p><button className="button button-primary" onClick={() => void (memberPortal ? load('member') : loadStaffBranch())}>Volver a intentar</button></> : <><LoaderCircle className="spin" size={25} /><p>Cargando el gimnasio…</p></>}
            </div>
          )}
          {state && staff && view === 'staff' && (
            <>
              <div className="page-heading">
                <div><div className="page-date"><CalendarDays size={15} /> {longDateFormat.format(new Date(state.now))}</div>
                  <h1>{section === 'overview' ? 'Panel de recepción' : section === 'import' ? 'Importar socios' : tabs?.find((item) => item.id === section)?.label ?? sections.find((item) => item.id === section)?.label}</h1>
                </div>
                {(section === 'overview' || section === 'members') && (
                  <div className="heading-actions">
                    {section === 'members' && <button className="button button-secondary" onClick={() => setSection('import')}><FileUp size={16} /> Importar CSV</button>}
                    <button className="button button-primary" onClick={() => setDialog('signup')}><Plus size={18} /> Nuevo socio</button>
                  </div>
                )}
                {section === 'import' && <button className="button button-secondary" onClick={() => setSection('members')}>Volver a socios</button>}
              </div>
              {tabs && section !== 'import' && <nav className="section-tabs" aria-label={group === 'members' ? 'Socios y clases' : 'Cobros'}>
                {tabs.map(({ id, label }) => <button key={id} type="button" aria-current={section === id ? 'page' : undefined}
                  onClick={() => setSection(id)}>{label}</button>)}
              </nav>}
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
              {section === 'import' && <MemberImport key={branchId} onImported={() => load('staff')} />}
              {section === 'classes' && <StaffClasses key={branchId} branchId={branchId} />}
              {section === 'renewals' && (
                <div className="content-column">
                  <div className="dashboard-grid renewals-layout" key={branchId}><RenewalQueue /><PaymentInbox canResolve={admin} /></div>
                  <details className="card optional-panel">
                    <summary>Recordatorios automáticos por WhatsApp</summary>
                    <WhatsAppSettings key={branchId} admin={admin} />
                  </details>
                </div>
              )}
              {section === 'cash' && <CashClosing key={branchId} />}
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
              {section === 'settings' && admin && (
                <div className="content-column">
                  <section className="card simple-card settings-card">
                    <h2>Sucursales</h2>
                    <form className="stack" onSubmit={addBranch}>
                      <label>Nueva sucursal<input name="name" maxLength={80} minLength={2} required /></label>
                      <button className="button button-secondary" disabled={busy}><Plus size={16} /> Agregar sucursal</button>
                    </form>
                  </section>
                  <details className="optional-panel">
                    <summary>Cuentas del personal</summary>
                    <StaffAccounts branches={branches} />
                  </details>
                  <section className="card simple-card settings-card">
                    <h2>Facturación de membresías</h2>
                    <form className="stack" onSubmit={(event) => { event.preventDefault(); void act('settings', { billing, fixedDay }, 'Configuración guardada.'); }}>
                      <label>Fecha de renovación<select value={billing} onChange={(event) => setBilling(event.target.value as 'rolling' | 'fixed')}><option value="rolling">Según la fecha de alta</option><option value="fixed">Día fijo de cada mes</option></select></label>
                      {billing === 'fixed' && <label>Día de cobro<input required type="number" min={1} max={28} value={fixedDay} onChange={(event) => setFixedDay(Number(event.target.value))} /></label>}
                      <div className="settings-price"><span>Mensualidad</span><strong>{money(state.settings.price)} MXN</strong></div>
                      <button className="button button-primary" type="submit" disabled={busy}><Check size={16} /> Guardar cambios</button>
                    </form>
                  </section>
                  <section className="card simple-card settings-card">
                    <h2>Datos de demostración</h2>
                    <p>Restablece los socios, pagos y reloj de prueba. Las cuentas del personal se conservan.</p>
                    <button className="button button-secondary reset-button" onClick={() => setDialog('reset')} disabled={busy}><RotateCcw size={16} /> Reiniciar demo</button>
                  </section>
                </div>
              )}
            </>
          )}
          {state && view === 'portal' && (
            <div className="portal">
              <div className="page-heading"><div><h1>Mi membresía</h1><p>Consulta tu vigencia y paga tu próxima mensualidad.</p></div></div>
              <div className="portal-grid">
                <section className="card simple-card portal-membership">
                  {member ? <div className="portal-controls">
                    {memberPortal ? <div className="portal-name"><h2>{member.name}</h2></div> : memberSelector}
                    <button className="icon-button" type="button" onClick={() => void load(memberPortal ? 'member' : 'staff')} aria-label="Actualizar membresía" title="Actualizar membresía"><RotateCcw size={16} /></button>
                  </div> : <p>Abre el enlace que te dio recepción para consultar tu membresía.</p>}
                  {member && <><div className="portal-plan"><span>Plan mensual</span><strong>{money(state.settings.price)} <small>MXN / mes</small></strong></div>
                    <dl className="detail-list"><div><dt>Membresía</dt><dd><StatusPill status={member.status} /></dd></div><div><dt>Vigente hasta</dt><dd>{paidDateText(member)}</dd></div>
                    {autopay && <div><dt>Cobro automático</dt><dd>{state.stripeEnabled ? 'Activo' : 'Simulado'}</dd></div>}</dl>
                    {member.status === 'pending' ? <div className="inline-note"><Clock3 size={18} /> Recepción revisará tu solicitud.</div> : !member.enrolled ? <div className="inline-note"><Fingerprint size={18} /> Completa el registro de tu huella en recepción.</div> : mercadoPagoEnabled === null ? <p role="status">Cargando formas de pago…</p> : <div className="stack">
                      <p className="inline-note"><CreditCard size={18} />{state.stripeEnabled || mercadoPagoEnabled ? 'Pagos en modo de prueba.' : 'Pagos simulados para la demostración.'}</p>
                      {(state.stripeEnabled || !mercadoPagoEnabled) && <>
                        <button className="button button-primary" disabled={busy} onClick={() => onlinePayment('once')}>{mercadoPagoEnabled ? 'Pagar con Stripe' : 'Pagar una mensualidad'} <ArrowRight size={16} /></button>
                        {!autopay && canStartAutopay && <button className="button button-secondary" disabled={busy} onClick={() => onlinePayment('subscription')}>Activar cobro automático</button>}
                        {(autopay || state.stripeEnabled) && <button className="button button-secondary" disabled={busy} onClick={() => onlinePayment('cancel')}>Detener cobros futuros</button>}
                      </>}
                      {mercadoPagoEnabled && !autopay && <button className="button button-secondary" disabled={busy} onClick={() => void mercadoPagoPayment()}><Wallet size={16} /> Pagar con Mercado Pago</button>}
                    </div>}
                    {member.enrolled && member.status !== 'pending' && <SpeiPanel key={'spei:' + member.id} memberId={member.id} memberPortal={memberPortal} branchId={branchId} />}
                    {member.status === 'active' && member.enrolled && <MemberQr key={member.id} memberId={member.id} memberPortal={memberPortal} />}
                  </>}
                </section>
                {member ? <MemberClasses key={branchId + ':' + member.id} memberId={member.id} memberPortal={memberPortal} /> : <section className="card simple-card">
                  <span className="stat-icon"><UsersRound size={21} /></span><h2>Solicitar membresía</h2><p>Envíanos tus datos. Recepción revisará tu solicitud y registrará tu huella en el gimnasio.</p>
                  {signupForm}
                </section>}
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
