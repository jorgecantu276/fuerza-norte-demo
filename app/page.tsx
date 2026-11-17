'use client';

import {
  ArrowLeft, ArrowRight, ArrowUpRight, CalendarDays, Check, CircleAlert, Clock3, CreditCard,
  FileUp, Fingerprint, Link2, LoaderCircle, LogOut, Plus, RotateCcw, Settings, Ticket,
  UsersRound, Wallet, Wifi, WifiOff, X, Zap,
} from 'lucide-react';
import { type FormEvent, useEffect, useRef, useState } from 'react';
import { activeBranch, MemberImport, request, RequestError, setActiveBranch, StaffAccounts, StaffLogin, type Branch, type Staff } from './staff-panels';
import { CashClosing, MemberQr, PaymentInbox, RenewalQueue, StaffQrCheckIn } from './pilot-panels';
import { MemberClasses, StaffClasses } from './class-panels';
import WhatsAppSettings, { MemberWhatsApp } from './whatsapp-settings';
import { SpeiPanel } from './spei-panel';
import { DeskCheckout, PaymentMethod } from './desk-checkout';
import { dateText, MemberDirectory, MemberInspector, paidDateText, StatusPill, type GymMember } from './reception';

type Payment = {
  id: string; memberId: string | null; visitorName: string | null;
  amount: number; method: string; createdAt: string; applied?: boolean;
};
type Pass = { id: string; name: string; amount: number; checkedIn: boolean; createdAt: string };
type DemoState = {
  now: string; members: GymMember[]; payments: Payment[]; passes: Pass[];
  settings: { billing: 'rolling' | 'fixed'; fixedDay: number; price: number };
  stripeEnabled: boolean; deviceOnline: boolean; dayPassPrice: number;
};
type Section = 'members' | 'renewals' | 'passes' | 'import' | 'classes' | 'cash' | 'payments' | 'issues' | 'settings';
type View = 'staff' | 'portal';
type Scan = { allowed: boolean; message: string; memberId: string };
type Dialog = 'signup' | 'reset' | null;

const sections = [
  { id: 'members', label: 'Recepción', icon: UsersRound },
  { id: 'classes', label: 'Clases', icon: CalendarDays },
  { id: 'cash', label: 'Caja', icon: Wallet },
  { id: 'settings', label: 'Configuración', icon: Settings },
] as const;

const receptionTabs = [
  { id: 'members', label: 'Socios' }, { id: 'renewals', label: 'Renovaciones' }, { id: 'passes', label: 'Pases de día' },
] as const;
const cashTabs = [
  { id: 'cash', label: 'Turno' }, { id: 'payments', label: 'Pagos' }, { id: 'issues', label: 'Incidencias' },
] as const;

const methodLabels: Record<string, string> = {
  cash: 'Efectivo', transfer: 'Transferencia', terminal: 'Terminal',
  online_demo: 'Pago simulado', stripe: 'Stripe', stripe_subscription: 'Stripe · recurrente', mercadopago: 'Mercado Pago', spei: 'SPEI',
  clip: 'Clip', mercadopago_point: 'Mercado Pago Point',
};
const moneyFormat = new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' });
const longDateFormat = new Intl.DateTimeFormat('es-MX', {
  weekday: 'long', day: 'numeric', month: 'long', timeZone: 'America/Matamoros',
});
const money = (value: number) => moneyFormat.format(value / 100);

export default function Home() {
  const [staff, setStaff] = useState<Staff | null | undefined>(undefined);
  const [branches, setBranches] = useState<Branch[]>([]);
  const [branchId, setBranchId] = useState('');
  const [staffState, setStaffState] = useState<DemoState | null>(null);
  const [memberState, setMemberState] = useState<DemoState | null>(null);
  const [view, setView] = useState<View>('staff');
  const [publicPortal, setPublicPortal] = useState(false);
  const [section, setSection] = useState<Section>('members');
  const [memberId, setMemberId] = useState('');
  const staffLoad = useRef(0);
  const accessButton = useRef<HTMLButtonElement>(null);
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
  const staffWorkspace = staff && view === 'staff';
  const admin = staff?.role === 'admin';
  const visibleSections = sections.filter(({ id }) => id !== 'settings' || admin);
  const group = section === 'import' || receptionTabs.some(({ id }) => id === section) ? 'members'
    : cashTabs.some(({ id }) => id === section) ? 'cash' : section;
  const tabs = group === 'members' ? receptionTabs : group === 'cash' ? cashTabs : null;
  const branchName = branches.find(({ id }) => id === branchId)?.name ?? 'Sucursal Matamoros';

  async function load(source: 'staff' | 'member', initialMemberId?: string) {
    const branch = activeBranch();
    const revision = source === 'staff' ? ++staffLoad.current : 0;
    const stale = () => source === 'staff' && (branch !== activeBranch() || revision !== staffLoad.current);
    try {
      const demo = await request<DemoState>(source === 'staff' ? '/api/demo' : '/api/member');
      if (stale()) return;
      if (source === 'member') {
        setMemberState(demo);
      } else {
        setStaffState(demo);
        setMemberId((current) => {
          const selected = initialMemberId ?? current;
          return demo.members.some((member) => member.id === selected) ? selected : '';
        });
        setBilling(demo.settings.billing);
        setFixedDay(demo.settings.fixedDay);
      }
      setLoadError('');
    } catch (error) {
      if (stale()) return;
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

  const member = memberPortal ? state?.members[0] : state?.members.find((candidate) => candidate.id === memberId);
  const autopay = Boolean(member?.autopay || (member && simulatedAutopay.includes(member.id)));

  function chooseMember(id: string) {
    setMemberId(id);
    setScan(null);
  }

  function openMember(id: string) {
    chooseMember(id);
    if (!id) return;
    window.requestAnimationFrame(() => {
      const profile = document.getElementById('member-inspector');
      profile?.focus({ preventScroll: true });
      if (window.matchMedia('(max-width: 780px)').matches) profile?.scrollIntoView({ block: 'start', behavior: 'instant' });
    });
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
    setSection('members');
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
    setSection('members');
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
    const branch = activeBranch();
    ++staffLoad.current;
    setBusy(true);
    setNotice(null);
    try {
      const response = await request<{ state: DemoState; result?: unknown }>('/api/demo', { action, ...fields });
      if (branch !== activeBranch()) return null;
      ++staffLoad.current;
      setStaffState(response.state);
      if (action === 'pay') setScan(null);
      if (success) setNotice({ text: success });
      return response;
    } catch (error) {
      if (branch !== activeBranch()) return null;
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
    if (added) {
      setSection('members');
      openMember(added.id);
    }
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

  function openScannedMember(id: string) {
    setSection('members');
    openMember(id);
  }

  function handleDeskPayment(id: string, result: 'paid' | 'review') {
    if (branchId !== activeBranch()) return;
    setScan((current) => current?.memberId === id ? null : current);
    void load('staff');
    if (result === 'paid') window.requestAnimationFrame(() => {
      if (accessButton.current?.dataset.memberId === id) accessButton.current.focus();
    });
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
    setMemberId('');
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

  const currentScan = scan?.memberId === member?.id ? scan : null;
  const memberReady = member && member.enrolled && member.status !== 'pending';
  const expiryIsFuture = Boolean(member?.accessUntil && state && Date.parse(member.accessUntil) > Date.parse(state.now));
  const syncPending = Boolean(memberReady && member.paidThrough && member.paidThrough !== member.accessUntil);
  const canStartAutopay = !state?.stripeEnabled || (state.settings.billing === 'rolling' && member?.status !== 'active');

  const selectedMember = member && state && <>
    <div className="member-actions">
      {member.status === 'pending' && <button className="button button-primary" disabled={busy}
        onClick={() => void act('approve', { memberId: member.id }, 'Solicitud aprobada.')}><Check size={16} /> Aprobar solicitud</button>}
      {member.status !== 'pending' && !member.enrolled && <button className="button button-primary" disabled={busy}
        onClick={() => void act('enroll', { memberId: member.id }, 'Huella simulada registrada.')}><Fingerprint size={16} /> Registrar huella simulada</button>}
    </div>
    {memberReady && <>
      <section className="desk-access" aria-label="Entrada del socio">
        <button className="button button-secondary" ref={accessButton} data-member-id={member.id}
          onClick={() => void scanMember()} disabled={busy}><Fingerprint size={17} /> Validar entrada con huella</button>
        {currentScan && <div className={`door-result ${currentScan.allowed ? 'door-allowed' : 'door-denied'}`} role="status">
          {currentScan.allowed ? <Check size={16} /> : <CircleAlert size={16} />}
          <div><strong>{currentScan.allowed ? 'Acceso permitido' : 'Acceso denegado'}</strong>
            {!currentScan.allowed && <small>{currentScan.message}</small>}</div>
        </div>}
        {syncPending && <p className="sync-note"><Clock3 size={13} /> Renovación pendiente de sincronizar.</p>}
      </section>
      <section className="member-actions" aria-labelledby="renewal-heading">
        <h3 id="renewal-heading">{member.paidThrough ? 'Renovar membresía' : 'Activar membresía'}</h3>
        <DeskCheckout key={`${branchId}:${member.id}`} branchId={branchId} memberId={member.id} amount={state.settings.price} busy={busy}
          onPaymentResult={(result) => handleDeskPayment(member.id, result)}
          onSessionExpired={() => { if (branchId === activeBranch()) clearStaffSession(); }} />
      </section>
    </>}
    {member.status !== 'pending' && <details key={'whatsapp:' + member.id} className="optional-panel member-contact">
      <summary>WhatsApp</summary>
      <MemberWhatsApp memberId={member.id} name={member.name} paidThroughDate={member.paidThroughDate} />
    </details>}
    {member.status !== 'pending' && <div className="member-links">
      <button className="text-button" type="button" onClick={() => changeView('portal')} disabled={busy}>Ver portal <ArrowUpRight size={14} /></button>
      <button className="text-button" type="button" onClick={() => void copyLink()} disabled={busy}><Link2 size={15} /> Copiar enlace</button>
    </div>}
  </>;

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
            {staffWorkspace ? <>{branches.length > 1 ? <select className="branch-picker" value={branchId} disabled={busy || !staffState}
              aria-label="Sucursal" onChange={(event) => switchBranch(event.target.value)}>
              {branches.map((branch) => <option key={branch.id} value={branch.id}>{branch.name}</option>)}
            </select> : <strong>{branchName}</strong>}</> : <strong>{staff && view === 'portal' && !memberPortal ? 'Vista del socio' : 'Fuerza Norte'}</strong>}
          </div>
          {view === 'portal' && <button className="text-button" type="button" onClick={() => changeView('staff')}>
            {staff && !memberPortal && <ArrowLeft size={15} />}{staff ? 'Volver a recepción' : 'Acceso del personal'}
          </button>}
          {view === 'staff' && staff === null && <button className="text-button" type="button" onClick={() => changeView('portal')}>Solicitar membresía <ArrowUpRight size={15} /></button>}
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
                  <h1>{section === 'import' ? 'Importar socios' : sections.find((item) => item.id === group)?.label}</h1>
                </div>
                {section === 'members' && (
                  <div className="page-actions">
                    <button className="button button-secondary" onClick={() => setSection('import')}><FileUp size={16} /> Importar CSV</button>
                    <button className="button button-primary" onClick={() => setDialog('signup')}><Plus size={18} /> Nuevo socio</button>
                  </div>
                )}
                {section === 'import' && <button className="button button-secondary" onClick={() => setSection('members')}>Volver a socios</button>}
              </div>
              {group === 'members' && section !== 'import' && <div className="reception-toolbar">
                <div className="card reception-qr"><StaffQrCheckIn key={branchId} onOpenMember={openScannedMember} /></div>
              </div>}
              {tabs && section !== 'import' && <nav className="reception-tabs" aria-label={group === 'members' ? 'Recepción' : 'Caja'}>
                {tabs.map(({ id, label }) => <button key={id} type="button" aria-current={section === id ? 'page' : undefined}
                  onClick={() => setSection(id)}>{label}</button>)}
              </nav>}
              {(section === 'members' || section === 'renewals') && (
                <div className="desk-workspace">
                  {section === 'members'
                    ? <MemberDirectory key={branchId} members={state.members} selectedId={member?.id} onSelect={openMember} />
                    : <RenewalQueue key={branchId} selectedMemberId={member?.id} onOpenMember={openMember} revision={state.payments.length} />}
                  <MemberInspector member={member}>{selectedMember}</MemberInspector>
                </div>
              )}
              {section === 'import' && <MemberImport key={branchId} onImported={() => load('staff')} />}
              {section === 'classes' && <StaffClasses key={branchId} branchId={branchId} />}
              {section === 'cash' && <CashClosing key={branchId} onOpenIssues={() => setSection('issues')} />}
              {section === 'issues' && <PaymentInbox key={branchId} canResolve={admin} />}
              {section === 'payments' && (
                <section className="card table-card" aria-labelledby="payments-title">
                  <div className="table-heading"><h2 id="payments-title">Historial de pagos</h2></div>
                  <div className="table-scroll"><table><thead><tr><th scope="col">Persona</th><th scope="col">Método</th><th scope="col">Fecha</th><th scope="col">Importe</th></tr></thead><tbody>
                    {state.payments.map((payment) => {
                      const payer = state.members.find((candidate) => candidate.id === payment.memberId);
                      return <tr key={payment.id}>
                        <td>{payer ? <button type="button" className="text-button"
                          onClick={() => { setSection('members'); openMember(payer.id); }}>{payer.name}</button>
                          : <strong>{payment.visitorName ?? 'Pase de día'}</strong>}</td>
                        <td>{methodLabels[payment.method] ?? payment.method}</td>
                        <td>{dateText(payment.createdAt)}</td>
                        <td><strong>{money(payment.amount)}</strong>{payment.applied === false && <button
                          className="text-button payment-note" onClick={() => setSection('issues')}>Requiere revisión</button>}</td>
                      </tr>;
                    })}
                    {!state.payments.length && <tr><td className="empty-state" colSpan={4}>Todavía no hay pagos.</td></tr>}
                  </tbody></table></div>
                </section>
              )}
              {section === 'passes' && (
                <div className="dashboard-grid">
                  <section className="card table-card">
                    <div className="table-heading"><h2>Visitas</h2></div>
                    <div className="table-scroll"><table><thead><tr><th>Visitante</th><th>Importe</th><th>Ingreso</th></tr></thead><tbody>
                      {state.passes.map((pass) => <tr key={pass.id}><td><strong>{pass.name}</strong></td><td>{money(pass.amount)}</td><td>{pass.checkedIn ? <span className="status status-active"><i /> Registrado</span> : <button className="button button-secondary compact" disabled={busy} onClick={() => act('checkIn', { passId: pass.id }, 'Entrada registrada.')}><Check size={14} /> Registrar ingreso</button>}</td></tr>)}
                      {!state.passes.length && <tr><td className="empty-state" colSpan={3}>Todavía no hay pases registrados.</td></tr>}
                    </tbody></table></div>
                  </section>
                  <section className="card simple-card"><div className="card-heading"><h2><Ticket size={17} aria-hidden /> Nuevo pase de día</h2><strong>{money(state.dayPassPrice)} MXN</strong></div><form className="stack" onSubmit={submitPass}><label>Nombre del visitante<input required maxLength={100} value={passName} onChange={(event) => setPassName(event.target.value)} placeholder="Nombre y apellidos" /></label><label>Método de pago<PaymentMethod value={passMethod} onChange={setPassMethod} /></label><button className="button button-primary" disabled={busy} type="submit"><Plus size={16} /> Registrar pase</button></form></section>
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
                  <WhatsAppSettings key={branchId} admin={admin} />
                  <details className="card simple-card settings-card demo-settings">
                    <summary>Simulador de acceso</summary>
                    <div className="stack">
                      <button className="button button-secondary" type="button" disabled={busy} onClick={toggleConnection}>
                        {state.deviceOnline ? <Wifi size={16} /> : <WifiOff size={16} />}
                        {state.deviceOnline ? 'Desconectar lector simulado' : 'Conectar lector simulado'}
                      </button>
                      <div className="settings-price"><span>Fecha de prueba</span><strong>{dateText(state.now)}</strong></div>
                      <div className="page-actions">
                        <button className="button button-secondary" onClick={() => void advanceTime(1)} disabled={busy}>Avanzar un día</button>
                        <button className="button button-secondary" onClick={advanceToExpiry} disabled={busy || !expiryIsFuture}>Ir al vencimiento</button>
                      </div>
                      <button className="text-button" onClick={() => setDialog('reset')} disabled={busy}><RotateCcw size={15} /> Reiniciar datos de la demo</button>
                    </div>
                  </details>
                </div>
              )}
            </>
          )}
          {state && view === 'portal' && (
            <div className="portal">
              {member ? <>
                <div className="page-heading"><h1>Mi membresía</h1></div>
                <div className="portal-grid">
                  {member.status === 'active' && member.enrolled && <section className="card simple-card portal-entry">
                    <MemberQr key={member.id} memberId={member.id} memberPortal={memberPortal} />
                  </section>}
                  <section className="card simple-card portal-membership">
                    <div className="portal-controls">
                      <div className="portal-name"><h2>{member.name}</h2></div>
                      <button className="icon-button" type="button" onClick={() => void load(memberPortal ? 'member' : 'staff')} aria-label="Actualizar membresía" title="Actualizar membresía"><RotateCcw size={16} /></button>
                    </div>
                    <dl className="detail-list">
                      <div><dt>Estado</dt><dd><StatusPill status={member.status} /></dd></div>
                      {member.paidThrough && <div><dt>Vigente hasta</dt><dd>{paidDateText(member)}</dd></div>}
                      {autopay && <div><dt>Cobro automático</dt><dd>{state.stripeEnabled ? 'Activo' : 'Simulado'}</dd></div>}
                    </dl>
                    {member.status === 'pending' ? <div className="inline-note"><Clock3 size={18} /> Recepción revisará tu solicitud.</div> : !member.enrolled ? <div className="inline-note"><Fingerprint size={18} /> Completa el registro de tu huella en recepción.</div> : mercadoPagoEnabled === null ? <p role="status">Cargando formas de pago…</p> : <div className="stack">
                      <div className="settings-price"><span>Mensualidad</span><strong>{money(state.settings.price)} MXN</strong></div>
                      <p className="field-hint">{state.stripeEnabled || mercadoPagoEnabled ? 'Pagos en modo de prueba.' : 'Pagos simulados para la demostración.'}</p>
                      {(state.stripeEnabled || !mercadoPagoEnabled) && <>
                        <button className="button button-primary" disabled={busy} onClick={() => onlinePayment('once')}>{mercadoPagoEnabled ? 'Pagar con Stripe' : 'Pagar una mensualidad'} <ArrowRight size={16} /></button>
                      </>}
                      {mercadoPagoEnabled && !autopay && <button className="button button-secondary" disabled={busy} onClick={() => void mercadoPagoPayment()}><Wallet size={16} /> Pagar con Mercado Pago</button>}
                      <SpeiPanel key={member.id} memberId={member.id} memberPortal={memberPortal} branchId={branchId} />
                      {(state.stripeEnabled || !mercadoPagoEnabled) && <>
                        {!autopay && canStartAutopay && <button className="text-button" disabled={busy} onClick={() => onlinePayment('subscription')}>Activar cobro automático</button>}
                        {(autopay || state.stripeEnabled) && <button className="text-button" disabled={busy} onClick={() => onlinePayment('cancel')}>Detener cobros futuros</button>}
                      </>}
                    </div>}
                  </section>
                </div>
                <div className="portal-classes"><MemberClasses key={branchId + ':' + member.id} memberId={member.id} memberPortal={memberPortal} /></div>
              </> : <>
                <div className="page-heading"><h1>Solicitar membresía</h1></div>
                <section className="card simple-card settings-card">
                  <p>Completa tus datos. Si ya eres socio, abre el enlace que te dio recepción.</p>
                  {signupForm}
                </section>
              </>}
            </div>
          )}
        </main>
      </div>
      {notice && <div className={`toast ${notice.error ? 'toast-error' : ''}`} role={notice.error ? 'alert' : 'status'}>{notice.error ? <CircleAlert size={18} /> : <Check size={18} />}<span>{notice.text}</span><button className="icon-button" aria-label="Cerrar aviso" onClick={() => setNotice(null)}><X size={16} /></button></div>}
      {dialog && (
        <div className="dialog-backdrop" onClick={() => { if (!busy) setDialog(null); }}>
          <section className="card dialog" role="dialog" aria-modal="true" aria-labelledby="dialog-title" onClick={(event) => event.stopPropagation()} onKeyDown={(event) => { if (event.key === 'Escape' && !busy) setDialog(null); }}>
            <div className="card-heading"><h2 id="dialog-title">{dialog === 'signup' ? 'Nuevo socio' : 'Reiniciar demo'}</h2><button autoFocus className="icon-button" onClick={() => setDialog(null)} disabled={busy} aria-label="Cerrar ventana"><X size={19} /></button></div>
            {dialog === 'signup' ? signupForm : <><p>Se restablecerán los datos de esta sucursal.</p><div className="dialog-actions"><button className="button button-secondary" disabled={busy} onClick={() => setDialog(null)}>Cancelar</button><button className="button button-primary" disabled={busy} onClick={resetDemo}><RotateCcw size={16} /> Reiniciar demo</button></div></>}
          </section>
        </div>
      )}
    </div>
  );
}
