import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';

export type Session = { token: string; expiresAt: string };
export type PendingPayment = { url: string; paidThrough: string | null };
const key = 'fuerzanorte.member.session';
const paymentKey = 'fuerzanorte.member.pending-payment';

export async function loadSession(): Promise<Session | null> {
  const raw = Platform.OS === 'web' ? window.sessionStorage.getItem(key) : await SecureStore.getItemAsync(key);
  if (!raw) return null;
  try {
    const value = JSON.parse(raw);
    if (typeof value.token === 'string' && typeof value.expiresAt === 'string'
      && Date.parse(value.expiresAt) > Date.now()) return value;
  } catch { /* A damaged local session is replaced by signing in again. */ }
  await clearSession();
  return null;
}

export function saveSession(session: Session): Promise<void> {
  if (Platform.OS === 'web') {
    window.sessionStorage.setItem(key, JSON.stringify(session));
    return Promise.resolve();
  }
  return SecureStore.setItemAsync(key, JSON.stringify(session));
}

export function clearSession(): Promise<void> {
  if (Platform.OS === 'web') {
    window.sessionStorage.removeItem(key);
    window.sessionStorage.removeItem(paymentKey);
    return Promise.resolve();
  }
  return Promise.all([SecureStore.deleteItemAsync(key), SecureStore.deleteItemAsync(paymentKey)]).then(() => undefined);
}

export async function loadPendingPayment(session: Session): Promise<PendingPayment | null> {
  const raw = Platform.OS === 'web' ? window.sessionStorage.getItem(paymentKey) : await SecureStore.getItemAsync(paymentKey);
  if (!raw) return null;
  try {
    const value = JSON.parse(raw);
    if (value.sessionToken === session.token && typeof value.url === 'string' && new URL(value.url).protocol === 'https:'
      && (value.paidThrough === null || (typeof value.paidThrough === 'string' && Number.isFinite(Date.parse(value.paidThrough))))) {
      return { url: value.url, paidThrough: value.paidThrough };
    }
  } catch { /* Invalid pending data is removed before starting another checkout. */ }
  await clearPendingPayment();
  return null;
}

export function savePendingPayment(session: Session, payment: PendingPayment): Promise<void> {
  const value = JSON.stringify({ sessionToken: session.token, ...payment });
  if (Platform.OS === 'web') {
    window.sessionStorage.setItem(paymentKey, value);
    return Promise.resolve();
  }
  return SecureStore.setItemAsync(paymentKey, value);
}

export function clearPendingPayment(): Promise<void> {
  if (Platform.OS === 'web') {
    window.sessionStorage.removeItem(paymentKey);
    return Promise.resolve();
  }
  return SecureStore.deleteItemAsync(paymentKey);
}
