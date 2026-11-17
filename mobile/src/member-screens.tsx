import { useState } from 'react';
import { Modal, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import QRCode from 'react-native-qrcode-svg';
import { Ionicons } from '@expo/vector-icons';
import { Action, Panel, palette, ui } from './member-ui';
import { classTime, memberDate, money, type EntryCode, type MemberClass, type MemberOverview, type Tab } from './member-types';

export function InvitationScreen({ busy, error, onConnect }: { busy: boolean; error: string; onConnect: (value: string) => void }) {
  const [invite, setInvite] = useState('');
  return <View style={styles.invitation}>
    <View style={styles.brand}><Ionicons name="flash" size={26} color={palette.gold} /><Text style={styles.brandName}>FUERZA NORTE</Text></View>
    <Text style={ui.title}>Acceso de socios</Text>
    <Text style={ui.text}>Accede con el enlace que te compartió recepción. Aquí encontrarás tu membresía, tu entrada y tus clases.</Text>
    <View style={ui.stack}>
      <Text style={ui.caption}>Enlace de acceso</Text>
      <TextInput accessibilityLabel="Enlace de acceso" style={ui.input} placeholder="Pega tu enlace aquí" placeholderTextColor={palette.muted}
        autoCapitalize="none" autoCorrect={false} value={invite} onChangeText={setInvite} editable={!busy}
        textContentType="oneTimeCode" onSubmitEditing={() => { if (invite.trim()) onConnect(invite); }} />
      <Action disabled={busy || !invite.trim()} onPress={() => onConnect(invite)}>{busy ? 'Conectando…' : 'Entrar a mi gimnasio'}</Action>
      {error ? <Text accessibilityRole="alert" style={ui.errorText}>{error}</Text> : null}
      <Text style={ui.muted}>Si tu enlace venció, pide uno nuevo en recepción.</Text>
    </View>
  </View>;
}

export function AccessScreen({ data, wide, code, secondsLeft, busy, onGenerate, onTab, classes }: {
  data: MemberOverview;
  wide: boolean;
  code: EntryCode | null;
  secondsLeft: number;
  busy: boolean;
  onGenerate: () => void;
  onTab: (tab: Tab) => void;
  classes: MemberClass[];
}) {
  const { member } = data;
  const active = member.status === 'active' && member.enrolled;
  const registered = member.status !== 'pending' && member.enrolled;
  const nextClass = classes.find((item) => item.booking === 'reserved');
  const access = <Panel>
    <View style={ui.row}><Text style={ui.heading}>Tu entrada</Text><Ionicons name="qr-code-outline" size={24} color={palette.ink} /></View>
    {active ? <>
      <Text style={ui.muted}>Genera tu código al llegar y muéstralo en recepción.</Text>
      {code && secondsLeft > 0 ? <View style={styles.qr}>
        <QRCode value={code.code} size={220} quietZone={12} color="#20221f" backgroundColor="#ffffff" />
        <Text style={ui.muted}>Válido por {secondsLeft} segundos · Un solo uso</Text>
      </View> : <View style={styles.qrEmpty}><Ionicons name="qr-code" size={92} color={palette.line} /><Text style={ui.muted}>Tu código aparecerá aquí.</Text></View>}
      <Action icon="qr-code-outline" disabled={busy} onPress={onGenerate}>{busy ? 'Generando…' : code && secondsLeft > 0 ? 'Generar otro código' : 'Mostrar mi código'}</Action>
    </> : <>
      <Text style={ui.text}>{member.status === 'expired' ? 'Tu membresía venció.' : member.status === 'pending' ? 'Recepción está revisando tu solicitud.' : 'Completa tu registro en recepción.'}</Text>
      <Text style={ui.muted}>{registered ? 'Renueva tu membresía para volver a entrar.' : 'El personal te ayudará a completar tu alta y tu registro de acceso.'}</Text>
      {registered && <Action onPress={() => onTab('membership')}>Renovar membresía</Action>}
    </>}
  </Panel>;
  const details = <View style={wide ? ui.column : ui.stack}>
    <Panel><Text style={ui.caption}>Mi membresía</Text><Text style={styles.membershipState}>{active ? 'Vigente' : member.status === 'expired' ? 'Vencida' : 'Registro pendiente'}</Text>
      {member.paidThrough && <Text style={ui.muted}>Hasta el {memberDate(member.paidThroughDate ?? member.paidThrough)}</Text>}
      <Action secondary onPress={() => onTab('membership')}>Ver mi membresía</Action>
    </Panel>
    <Panel><Text style={ui.caption}>Mi próxima clase</Text>
      {nextClass ? <><Text style={ui.heading}>{nextClass.name}</Text><Text style={ui.text}>{classTime(nextClass.startsAt)}</Text><Text style={ui.success}>Tu lugar está reservado.</Text></>
        : <Text style={ui.muted}>Todavía no tienes una clase reservada.</Text>}
      <Action secondary onPress={() => onTab('classes')}>{nextClass ? 'Ver mis clases' : 'Explorar clases'}</Action>
    </Panel>
  </View>;
  return <View style={wide ? ui.columns : ui.stack}>{wide ? <View style={ui.column}>{access}</View> : access}{details}</View>;
}

function classAvailability(item: MemberClass) {
  if (item.booking === 'reserved') return 'Tienes un lugar';
  if (item.booking === 'waitlisted') return `Lugar ${item.position} en lista de espera`;
  if (!item.canBook) return 'Necesitas una membresía vigente el día de la clase.';
  return item.remaining ? `${item.remaining} ${item.remaining === 1 ? 'lugar disponible' : 'lugares disponibles'}` : 'Cupo lleno';
}

export function ClassesScreen({ classes, busy, onChange, loaded }: { classes: MemberClass[]; busy: boolean; onChange: (item: MemberClass) => void; loaded: boolean }) {
  const [filter, setFilter] = useState<'all' | 'mine'>('all');
  const [cancel, setCancel] = useState<MemberClass | null>(null);
  const visible = classes.filter((item) => filter === 'all' || item.booking);
  return <View style={ui.stack}>
    <View style={styles.classFilters} accessibilityRole="tablist">
      {([{ id: 'all', name: 'Todas las clases' }, { id: 'mine', name: 'Mis reservas' }] as const).map(({ id, name }) =>
        <Pressable key={id} accessibilityRole="tab" accessibilityState={{ selected: filter === id }} onPress={() => setFilter(id)}
          style={[styles.filter, filter === id && styles.activeFilter]}><Text style={[ui.text, filter === id && styles.activeFilterText]}>{name}</Text></Pressable>)}
    </View>
    {visible.map((item) => <Panel key={item.id}>
      <Text style={ui.caption}>{classTime(item.startsAt)}</Text><Text style={ui.heading}>{item.name}</Text>
      <Text style={item.booking ? ui.success : ui.muted}>{classAvailability(item)}</Text>
      {(item.canBook || item.booking) && <Action disabled={busy} secondary={Boolean(item.booking)} onPress={() => item.booking ? setCancel(item) : onChange(item)}>
        {item.booking === 'reserved' ? 'Cancelar reserva' : item.booking === 'waitlisted' ? 'Salir de la lista de espera' : item.remaining ? 'Reservar mi lugar' : 'Unirme a la lista de espera'}
      </Action>}
    </Panel>)}
    {!visible.length && <Panel><Text style={ui.muted}>{!loaded ? 'Cargando clases…' : filter === 'mine' ? 'Todavía no tienes reservas.' : 'El gimnasio todavía no ha programado clases.'}</Text></Panel>}
    <ConfirmDialog visible={Boolean(cancel)} title={cancel?.booking === 'waitlisted' ? '¿Salir de la lista de espera?' : '¿Cancelar tu reserva?'}
      description={cancel ? `${cancel.name} · ${classTime(cancel.startsAt)}` : ''} action="Confirmar" onCancel={() => setCancel(null)}
      onConfirm={() => { if (cancel) onChange(cancel); setCancel(null); }} />
  </View>;
}

const paymentMethod: Record<string, string> = {
  cash: 'Efectivo', transfer: 'Transferencia', terminal: 'Terminal', stripe: 'Tarjeta', stripe_subscription: 'Tarjeta · renovación',
  mercadopago: 'Mercado Pago', mercadopago_point: 'Mercado Pago Point', clip: 'Clip', spei: 'SPEI', online_demo: 'Pago de prueba',
};

export function MembershipScreen({ data, wide, busy, awaitingPayment, onPay, onCheckPayment, onResumePayment }: {
  data: MemberOverview;
  wide: boolean;
  busy: boolean;
  awaitingPayment: boolean;
  onPay: (provider: 'stripe' | 'mercadopago') => void;
  onCheckPayment: () => void;
  onResumePayment?: () => void;
}) {
  const { member, providers } = data;
  const ready = member.status !== 'pending' && member.enrolled;
  const status = { active: 'Vigente', expired: 'Vencida', pending: 'Solicitud por aprobar', approved: 'Registro por completar' }[member.status];
  const membership = <Panel><Text style={ui.caption}>Membresía mensual</Text><Text style={styles.membershipState}>{money(data.price)} MXN</Text>
    <View style={ui.row}><Text style={ui.muted}>Estado</Text><Text style={ui.text}>{status}</Text></View>
    {member.paidThrough && <View style={ui.stack}><Text style={ui.muted}>Vigente hasta</Text><Text style={ui.text}>{memberDate(member.paidThroughDate ?? member.paidThrough)}</Text></View>}
    <View style={ui.divider} />
    {awaitingPayment ? <><Text style={ui.text}>Estamos esperando la confirmación del pago.</Text><Text style={ui.muted}>Puedes volver aquí para consultar el resultado.</Text>
      <Action disabled={busy} secondary onPress={onCheckPayment}>Consultar pago</Action>
      {onResumePayment && <Action disabled={busy} secondary onPress={onResumePayment}>Volver al pago</Action>}
    </>
      : ready ? <>
        {providers.stripe && <Action disabled={busy} onPress={() => onPay('stripe')} icon="card-outline">Pagar con tarjeta</Action>}
        {providers.mercadopago && <Action disabled={busy} secondary={providers.stripe} onPress={() => onPay('mercadopago')}>Pagar con Mercado Pago</Action>}
        {!providers.stripe && !providers.mercadopago && <Text style={ui.muted}>Puedes renovar tu membresía en recepción.</Text>}
      </> : <Text style={ui.muted}>Completa tu registro con recepción para activar los pagos.</Text>}
  </Panel>;
  const history = <Panel><Text style={ui.heading}>Tus pagos</Text>
    {data.payments.length ? data.payments.map((payment) => <View key={payment.id} style={styles.paymentRow}>
      <View style={styles.paymentDescription}><Text style={ui.text}>{paymentMethod[payment.method] ?? 'Pago de membresía'}</Text><Text style={ui.muted}>{memberDate(payment.createdAt)}</Text>
        {!payment.applied && <Text style={styles.review}>Recepción está revisando este pago.</Text>}</View>
      <Text style={ui.text}>{money(payment.amount)}</Text>
    </View>) : <Text style={ui.muted}>Tus pagos aparecerán aquí cuando se confirmen.</Text>}
  </Panel>;
  return <View style={wide ? ui.columns : ui.stack}>{wide ? <><View style={ui.column}>{membership}</View><View style={ui.column}>{history}</View></> : <>{membership}{history}</>}</View>;
}

export function AccountScreen({ data, busy, onLogout, onDelete, onPrivacy, onSupport }: {
  data: MemberOverview; busy: boolean; onLogout: () => void; onDelete: () => void; onPrivacy: () => void; onSupport: () => void;
}) {
  const [deleting, setDeleting] = useState(false);
  return <View style={ui.stack}>
    <Panel><Text style={ui.heading}>{data.member.name}</Text><Text selectable style={ui.text}>{data.member.email}</Text>
      <View style={ui.divider} /><Text style={ui.caption}>Tu gimnasio</Text><Text style={ui.text}>{data.branch.name}</Text></Panel>
    <Panel><Action secondary onPress={onSupport}>Ayuda y contacto</Action><Action secondary onPress={onPrivacy}>Aviso de privacidad</Action>
      <Action disabled={busy} secondary onPress={onLogout}>Cerrar sesión</Action></Panel>
    <Panel><Text style={ui.heading}>Eliminar mi cuenta</Text><Text style={ui.muted}>Puedes solicitar al gimnasio que elimine tu cuenta y tus datos. Recepción dará seguimiento a la solicitud.</Text>
      <Action disabled={busy || data.accountDeletionRequested} secondary onPress={() => setDeleting(true)}>{data.accountDeletionRequested ? 'Solicitud enviada' : 'Solicitar eliminación'}</Action>
    </Panel>
    <ConfirmDialog visible={deleting} title="¿Solicitar la eliminación de tu cuenta?"
      description="Se cerrará tu sesión. Si tienes cobros automáticos activos, pide a recepción que revise su cancelación. El gimnasio procesará tu solicitud."
      action="Enviar solicitud" destructive onCancel={() => setDeleting(false)} onConfirm={() => { setDeleting(false); onDelete(); }} />
  </View>;
}

export function ConfirmDialog({ visible, title, description, action, onCancel, onConfirm, destructive }: {
  visible: boolean; title: string; description: string; action: string; onCancel: () => void; onConfirm: () => void; destructive?: boolean;
}) {
  return <Modal transparent visible={visible} animationType="fade" onRequestClose={onCancel}>
    <View style={styles.modalBackdrop}><View style={styles.modalBody} accessibilityViewIsModal>
      <Text style={ui.heading}>{title}</Text><Text style={ui.text}>{description}</Text>
      <Action destructive={destructive} onPress={onConfirm}>{action}</Action><Action secondary onPress={onCancel}>Volver</Action>
    </View></View>
  </Modal>;
}

const styles = StyleSheet.create({
  invitation: { width: '100%', maxWidth: 470, alignSelf: 'center', gap: 25, paddingVertical: 30 },
  brand: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  brandName: { color: palette.ink, fontSize: 15, fontWeight: '800', letterSpacing: 1 },
  qr: { paddingVertical: 14, alignItems: 'center', gap: 20 },
  qrEmpty: { height: 205, alignItems: 'center', justifyContent: 'center', gap: 16 },
  membershipState: { fontSize: 27, fontWeight: '700', color: palette.ink, letterSpacing: -0.7 },
  classFilters: { flexDirection: 'row', gap: 8 },
  filter: { flex: 1, paddingVertical: 12, paddingHorizontal: 10, borderRadius: 6, borderWidth: 1, borderColor: palette.line, alignItems: 'center' },
  activeFilter: { backgroundColor: palette.ink, borderColor: palette.ink },
  activeFilterText: { color: '#fff', fontWeight: '600' },
  paymentRow: { paddingVertical: 10, borderTopWidth: 1, borderTopColor: palette.line, flexDirection: 'row', alignItems: 'flex-start', gap: 16 },
  paymentDescription: { flex: 1, gap: 3 },
  review: { fontSize: 13, lineHeight: 19, color: palette.gold },
  modalBackdrop: { flex: 1, backgroundColor: '#00000066', padding: 24, justifyContent: 'center', alignItems: 'center' },
  modalBody: { width: '100%', maxWidth: 430, backgroundColor: palette.surface, borderRadius: 12, padding: 24, gap: 18 },
});
