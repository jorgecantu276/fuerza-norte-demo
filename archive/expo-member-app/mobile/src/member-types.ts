export type Tab = 'access' | 'classes' | 'membership' | 'account';

export type MemberOverview = {
  now: string;
  member: {
    id: string;
    name: string;
    email: string;
    status: 'pending' | 'approved' | 'active' | 'expired';
    enrolled: boolean;
    paidThrough: string | null;
    paidThroughDate?: string | null;
    accessUntil: string | null;
  };
  branch: { id: string; name: string };
  price: number;
  payments: { id: string; amount: number; method: string; createdAt: string; applied: boolean }[];
  providers: { stripe: boolean; mercadopago: boolean; spei: boolean };
  accountDeletionRequested: boolean;
};

export type MemberClass = {
  id: string;
  name: string;
  startsAt: string;
  capacity: number;
  remaining: number;
  waiting: number;
  booking: 'reserved' | 'waitlisted' | null;
  position: number | null;
  canBook: boolean;
};

export type ClassSchedule = { classes: MemberClass[]; now: string };
export type EntryCode = { code: string; expiresAt: string };

export const money = (cents: number) => new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' }).format(cents / 100);

export function memberDate(value: string | null | undefined) {
  if (!value) return 'Sin fecha de vigencia';
  const date = value.length === 10 ? new Date(value + 'T12:00:00Z') : new Date(value);
  return new Intl.DateTimeFormat('es-MX', { timeZone: 'America/Matamoros', day: 'numeric', month: 'long', year: 'numeric' }).format(date);
}

export function classTime(value: string) {
  return new Intl.DateTimeFormat('es-MX', { timeZone: 'America/Matamoros', weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }).format(new Date(value));
}
