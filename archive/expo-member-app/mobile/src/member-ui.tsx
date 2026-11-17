import { type ComponentProps, type ReactNode } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';

export const palette = {
  page: '#f6f5f1', surface: '#fffefa', ink: '#262722', muted: '#62655e', line: '#ddddd3',
  gold: '#9b7226', wash: '#eeeadc', green: '#316646', greenWash: '#e7eee4', red: '#a33c30',
};

export function Action({ children, onPress, disabled, secondary, destructive, icon }: {
  children: string;
  onPress: () => void;
  disabled?: boolean;
  secondary?: boolean;
  destructive?: boolean;
  icon?: ComponentProps<typeof Ionicons>['name'];
}) {
  return <Pressable accessibilityRole="button" accessibilityState={{ disabled: Boolean(disabled) }} disabled={disabled}
    onPress={onPress} style={({ pressed }) => [ui.action, secondary && ui.secondary, destructive && ui.destructive,
      disabled && ui.disabled, pressed && ui.pressed]}>
    {icon && <Ionicons name={icon} size={19} color={secondary ? palette.ink : '#fff'} />}
    <Text style={[ui.actionText, secondary && ui.secondaryText]}>{children}</Text>
  </Pressable>;
}

export function Panel({ children }: { children: ReactNode }) {
  return <View style={ui.panel}>{children}</View>;
}

export function Busy({ label = 'Cargando tu membresía…' }: { label?: string }) {
  return <View style={ui.busy}><ActivityIndicator color={palette.gold} /><Text style={ui.muted}>{label}</Text></View>;
}

export const ui = StyleSheet.create({
  page: { flex: 1, backgroundColor: palette.page },
  content: { width: '100%', maxWidth: 1100, alignSelf: 'center', padding: 20, gap: 18, paddingBottom: 30 },
  title: { fontSize: 29, fontWeight: '700', letterSpacing: -0.8, color: palette.ink },
  heading: { fontSize: 20, fontWeight: '700', color: palette.ink, letterSpacing: -0.3 },
  text: { fontSize: 16, lineHeight: 23, color: palette.ink },
  muted: { fontSize: 14, lineHeight: 21, color: palette.muted },
  caption: { fontSize: 12, fontWeight: '600', color: palette.muted, letterSpacing: 0.8, textTransform: 'uppercase' },
  panel: { padding: 20, backgroundColor: palette.surface, borderWidth: 1, borderColor: palette.line, borderRadius: 10, gap: 14 },
  action: { minHeight: 49, paddingHorizontal: 18, paddingVertical: 12, borderRadius: 7, backgroundColor: palette.ink,
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
  actionText: { color: '#fff', fontWeight: '600', fontSize: 15, textAlign: 'center', flexShrink: 1 },
  secondary: { backgroundColor: palette.page, borderWidth: 1, borderColor: palette.line },
  secondaryText: { color: palette.ink },
  destructive: { backgroundColor: palette.red },
  disabled: { opacity: 0.45 },
  pressed: { opacity: 0.7 },
  busy: { flex: 1, minHeight: 150, alignItems: 'center', justifyContent: 'center', gap: 12 },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 14 },
  stack: { gap: 12 },
  columns: { flexDirection: 'row', alignItems: 'flex-start', gap: 18 },
  column: { flex: 1, gap: 18 },
  divider: { height: 1, backgroundColor: palette.line },
  error: { backgroundColor: '#faeae5', padding: 14, borderRadius: 7, gap: 8 },
  errorText: { color: palette.red, fontSize: 14, lineHeight: 21 },
  success: { color: palette.green, fontSize: 14, lineHeight: 21 },
  input: { borderWidth: 1, borderColor: palette.line, backgroundColor: palette.surface, borderRadius: 7,
    minHeight: 52, padding: 14, fontSize: 16, color: palette.ink },
});
