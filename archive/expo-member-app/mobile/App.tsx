import { type ComponentRef, useCallback, useEffect, useRef, useState } from 'react';
import { AppState, KeyboardAvoidingView, Platform, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import * as Linking from 'expo-linking';
import * as WebBrowser from 'expo-web-browser';
import { Ionicons } from '@expo/vector-icons';
import { api, ApiError } from './src/api';
import { clearPendingPayment, clearSession, loadPendingPayment, loadSession, savePendingPayment, saveSession, type Session } from './src/session';
import { AccessScreen, AccountScreen, ClassesScreen, InvitationScreen, MembershipScreen } from './src/member-screens';
import { Action, Busy, palette, ui } from './src/member-ui';
import { type ClassSchedule, type EntryCode, type MemberClass, type MemberOverview, type Tab } from './src/member-types';

const tabs = [
  { id: 'access', label: 'Mi acceso', icon: 'qr-code-outline' },
  { id: 'classes', label: 'Clases', icon: 'calendar-outline' },
  { id: 'membership', label: 'Membresía', icon: 'card-outline' },
  { id: 'account', label: 'Cuenta', icon: 'person-outline' },
] as const;

function invitationToken(value: string) {
  const text = value.trim();
  if (/^[A-Za-z0-9_-]{43}$/.test(text)) return text;
  try {
    const url = new URL(text);
    const token = url.searchParams.get('acceso') ?? url.searchParams.get('token');
    return token && /^[A-Za-z0-9_-]{43}$/.test(token) ? token : null;
  } catch {
    return null;
  }
}

function errorText(error: unknown) {
  return error instanceof Error ? error.message : 'No pudimos conectar con tu gimnasio. Inténtalo de nuevo.';
}

export default function App() {
  return <SafeAreaProvider><MemberApp /></SafeAreaProvider>;
}

function MemberApp() {
  const { width } = useWindowDimensions();
  const wide = width >= 760;
  const [session, setSession] = useState<Session | null>(null);
  const sessionRef = useRef<Session | null>(null);
  const [booting, setBooting] = useState(true);
  const [tab, setTab] = useState<Tab>('access');
  const [data, setData] = useState<MemberOverview | null>(null);
  const [schedule, setSchedule] = useState<ClassSchedule | null>(null);
  const [code, setCode] = useState<EntryCode | null>(null);
  const [secondsLeft, setSecondsLeft] = useState(0);
  const [busy, setBusy] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [awaitingPayment, setAwaitingPayment] = useState(false);
  const [paymentUrl, setPaymentUrl] = useState<string | null>(null);
  const paymentBaseline = useRef<{ paidThrough: string | null } | null>(null);
  const working = useRef(false);
  const refreshingRef = useRef(false);
  const mounted = useRef(true);
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null);

  const forgetSession = useCallback(async () => {
    sessionRef.current = null;
    setSession(null);
    setData(null);
    setSchedule(null);
    setCode(null);
    setAwaitingPayment(false);
    setPaymentUrl(null);
    paymentBaseline.current = null;
    setTab('access');
    await clearSession();
  }, []);

  const reportError = useCallback(async (cause: unknown) => {
    if (!mounted.current) return;
    setCode(null);
    if (cause instanceof ApiError && cause.status === 401) {
      await forgetSession();
      setError('Tu sesión terminó. Abre un enlace nuevo de recepción para volver a entrar.');
      return;
    }
    setError(errorText(cause));
  }, [forgetSession]);

  const refresh = useCallback(async (current = sessionRef.current) => {
    if (!current || refreshingRef.current) return;
    refreshingRef.current = true;
    setRefreshing(true);
    try {
      const results = await Promise.allSettled([
        api<MemberOverview>('/api/mobile/me', current.token),
        api<ClassSchedule>('/api/mobile/classes', current.token),
      ]);
      if (!mounted.current || sessionRef.current?.token !== current.token) return;
      const [overview, classes] = results;
      const failure = results.find((result) => result.status === 'rejected' && result.reason instanceof ApiError && result.reason.status === 401);
      if (failure?.status === 'rejected') throw failure.reason;
      if (overview.status === 'rejected') throw overview.reason;
      setData(overview.value);
      if (overview.value.member.status !== 'active' || !overview.value.member.enrolled) setCode(null);
      if (paymentBaseline.current && overview.value.member.paidThrough !== paymentBaseline.current.paidThrough) {
        await clearPendingPayment();
        setAwaitingPayment(false);
        setPaymentUrl(null);
        paymentBaseline.current = null;
        setNotice('Tu membresía ya está actualizada.');
      }
      if (classes.status === 'fulfilled') {
        setSchedule(classes.value);
        setError('');
      } else {
        setError('Tu membresía está actualizada. No se pudieron consultar las clases. Desliza hacia abajo para volver a intentar.');
      }
    } catch (cause) {
      if (sessionRef.current?.token === current.token) await reportError(cause);
    } finally {
      refreshingRef.current = false;
      if (mounted.current) setRefreshing(false);
    }
  }, [reportError]);

  const connect = useCallback(async (value: string) => {
    if (working.current) return;
    const token = invitationToken(value);
    if (!token) {
      setError('Pega el enlace completo que te compartió recepción.');
      return;
    }
    if (sessionRef.current) {
      setNotice('Ya tienes una sesión abierta. Para cambiar de cuenta, cierra la sesión desde Cuenta.');
      return;
    }
    working.current = true;
    setBusy(true);
    setError('');
    try {
      const created = await api<Session>('/api/mobile/session', null, { inviteToken: token });
      await saveSession(created);
      if (!mounted.current) return;
      sessionRef.current = created;
      setSession(created);
      await refresh(created);
    } catch (cause) {
      await reportError(cause);
    } finally {
      working.current = false;
      if (mounted.current) setBusy(false);
    }
  }, [refresh, reportError]);

  useEffect(() => {
    mounted.current = true;
    let active = true;
    async function start() {
      try {
        const saved = await loadSession();
        if (!active) return;
        if (saved && Date.parse(saved.expiresAt) > Date.now()) {
          sessionRef.current = saved;
          setSession(saved);
          const pending = await loadPendingPayment(saved);
          if (pending) {
            paymentBaseline.current = { paidThrough: pending.paidThrough };
            setPaymentUrl(pending.url);
            setAwaitingPayment(true);
          }
          await refresh(saved);
        } else {
          await clearSession();
        }
        const initialUrl = await Linking.getInitialURL();
        if (active && initialUrl && invitationToken(initialUrl)) await connect(initialUrl);
      } catch (cause) {
        if (active) setError(errorText(cause));
      } finally {
        if (active) setBooting(false);
      }
    }
    void start();
    const deepLinks = Linking.addEventListener('url', ({ url }) => {
      if (invitationToken(url)) void connect(url);
      else if (url.startsWith('fuerza-norte://payment-return')) void refresh();
    });
    const lifecycle = AppState.addEventListener('change', (state) => {
      setCode(null);
      if (state === 'active') void refresh();
    });
    return () => {
      active = false;
      mounted.current = false;
      deepLinks.remove();
      lifecycle.remove();
    };
  }, [connect, refresh]);

  useEffect(() => {
    if (!code) {
      setSecondsLeft(0);
      return;
    }
    const tick = () => {
      const remaining = Math.max(0, Math.ceil((Date.parse(code.expiresAt) - Date.now()) / 1000));
      setSecondsLeft(remaining);
      if (!remaining) setCode(null);
    };
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [code]);

  useEffect(() => {
    if (!awaitingPayment) return;
    const timer = setInterval(() => {
      if (AppState.currentState === 'active') void refresh();
    }, 10_000);
    return () => clearInterval(timer);
  }, [awaitingPayment, refresh]);

  function changeTab(next: Tab) {
    setTab(next);
    setError('');
    setNotice('');
    if (next !== 'access') setCode(null);
    scroll.current?.scrollTo({ y: 0, animated: false });
  }

  async function perform(action: (current: Session) => Promise<void>) {
    const current = sessionRef.current;
    if (!current || working.current) return;
    working.current = true;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await action(current);
    } catch (cause) {
      if (sessionRef.current?.token === current.token) await reportError(cause);
    } finally {
      working.current = false;
      if (mounted.current) setBusy(false);
    }
  }

  function generateCode() {
    void perform(async (current) => {
      setCode(null);
      const received = await api<EntryCode>('/api/mobile/check-in', current.token, {});
      if (sessionRef.current?.token === current.token && AppState.currentState === 'active') setCode(received);
    });
  }

  function changeBooking(item: MemberClass) {
    void perform(async (current) => {
      const result = await api<{ booking: 'reserved' | 'waitlisted' | null }>('/api/mobile/classes', current.token, { classId: item.id, action: item.booking ? 'cancel' : 'book' });
      if (sessionRef.current?.token !== current.token) return;
      await refresh(current);
      setNotice(result.booking === null ? 'Tu reserva se canceló.' : result.booking === 'reserved' ? 'Tu lugar está reservado.' : 'Ya estás en la lista de espera.');
    });
  }

  function pay(provider: 'stripe' | 'mercadopago') {
    void perform(async (current) => {
      const payment = await api<{ url: string }>('/api/mobile/checkout', current.token, { provider, mode: 'once' });
      const url = new URL(payment.url);
      if (url.protocol !== 'https:') throw new Error('El enlace de pago no está disponible. Consulta con recepción.');
      paymentBaseline.current = { paidThrough: data?.member.paidThrough ?? null };
      setAwaitingPayment(true);
      setPaymentUrl(url.toString());
      await savePendingPayment(current, { url: url.toString(), paidThrough: data?.member.paidThrough ?? null });
      await WebBrowser.openBrowserAsync(url.toString());
      if (sessionRef.current?.token === current.token) await refresh(current);
    });
  }

  function resumePayment() {
    if (!paymentUrl) return;
    void perform(async (current) => {
      await WebBrowser.openBrowserAsync(paymentUrl);
      if (sessionRef.current?.token === current.token) await refresh(current);
    });
  }

  function logout() {
    void perform(async (current) => {
      await api('/api/mobile/session', current.token, undefined, 'DELETE');
      await forgetSession();
    });
  }

  function deleteAccount() {
    void perform(async (current) => {
      await api('/api/mobile/account', current.token, undefined, 'DELETE');
      await forgetSession();
      setNotice('El gimnasio recibió tu solicitud de eliminación.');
    });
  }

  function openPage(url: string | undefined) {
    if (!url || !url.startsWith('https://')) {
      setNotice('Consulta a recepción para recibir esta información.');
      return;
    }
    void WebBrowser.openBrowserAsync(url).catch((cause: unknown) => setError(errorText(cause)));
  }

  if (booting) return <SafeAreaView style={ui.page}><StatusBar style="dark" /><Busy /></SafeAreaView>;

  return <SafeAreaView style={ui.page} edges={['top', 'left', 'right', 'bottom']}>
    <StatusBar style="dark" />
    {session && <View style={styles.header}>
      <View style={styles.headerInner}><Text style={styles.brand}>FUERZA NORTE</Text><Text numberOfLines={1} style={ui.muted}>{data?.branch.name ?? 'Tu gimnasio'}</Text></View>
    </View>}
    <KeyboardAvoidingView style={styles.body} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView ref={scroll} contentContainerStyle={ui.content} keyboardShouldPersistTaps="handled"
        refreshControl={session ? <RefreshControl refreshing={refreshing} tintColor={palette.gold} onRefresh={() => void refresh()} /> : undefined}>
        {session && <View style={ui.stack}><Text style={ui.title}>{tabs.find((item) => item.id === tab)?.label}</Text>
          {tab === 'access' && data && <Text style={ui.text}>Hola, {data.member.name.split(' ')[0]}.</Text>}</View>}
        {error && session ? <View style={ui.error} accessibilityRole="alert"><Text style={ui.errorText}>{error}</Text><Action secondary disabled={refreshing || busy} onPress={() => void refresh()}>Volver a intentar</Action></View> : null}
        {notice ? <Text accessibilityLiveRegion="polite" style={ui.success}>{notice}</Text> : null}
        {!session ? <InvitationScreen busy={busy} error={error} onConnect={(value) => void connect(value)} />
          : !data ? <View style={ui.stack}>{!error && <Busy />}<Action secondary disabled={busy} onPress={logout}>Cerrar sesión</Action></View>
          : tab === 'access' ? <AccessScreen data={data} wide={wide} code={code} secondsLeft={secondsLeft} busy={busy || refreshing} onGenerate={generateCode} onTab={changeTab} classes={schedule?.classes ?? []} />
          : tab === 'classes' ? <ClassesScreen classes={schedule?.classes ?? []} loaded={Boolean(schedule)} busy={busy || refreshing} onChange={changeBooking} />
          : tab === 'membership' ? <MembershipScreen data={data} wide={wide} busy={busy || refreshing} awaitingPayment={awaitingPayment}
            onPay={pay} onCheckPayment={() => void refresh()} onResumePayment={paymentUrl ? resumePayment : undefined} />
          : <AccountScreen data={data} busy={busy} onLogout={logout} onDelete={deleteAccount}
            onPrivacy={() => openPage(process.env.EXPO_PUBLIC_PRIVACY_URL)} onSupport={() => openPage(process.env.EXPO_PUBLIC_SUPPORT_URL)} />}
      </ScrollView>
    </KeyboardAvoidingView>
    {session && <View style={styles.navigation} accessibilityRole="tablist">
      {tabs.map((item) => <Pressable key={item.id} accessibilityRole="tab" accessibilityState={{ selected: tab === item.id }} accessibilityLabel={item.label}
        onPress={() => changeTab(item.id)} style={({ pressed }) => [styles.navItem, pressed && ui.pressed]}>
        <Ionicons name={item.icon} size={23} color={tab === item.id ? palette.ink : palette.muted} />
        <Text style={[styles.navLabel, tab === item.id && styles.navSelected]}>{item.label}</Text>
      </Pressable>)}
    </View>}
  </SafeAreaView>;
}

const styles = StyleSheet.create({
  body: { flex: 1 },
  header: { borderBottomWidth: 1, borderBottomColor: palette.line, backgroundColor: palette.surface, paddingHorizontal: 20, paddingVertical: 14 },
  headerInner: { width: '100%', maxWidth: 1060, alignSelf: 'center', gap: 3 },
  brand: { color: palette.ink, fontWeight: '800', letterSpacing: 1.2, fontSize: 12 },
  navigation: { flexDirection: 'row', backgroundColor: palette.surface, borderTopWidth: 1, borderTopColor: palette.line, paddingVertical: 8, paddingHorizontal: 8 },
  navItem: { flex: 1, minHeight: 52, alignItems: 'center', justifyContent: 'center', gap: 4 },
  navLabel: { fontSize: 11, color: palette.muted },
  navSelected: { color: palette.ink, fontWeight: '700' },
});
