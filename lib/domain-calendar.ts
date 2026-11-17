const clock = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'America/Matamoros',
  year: 'numeric', month: 'numeric', day: 'numeric',
  hour: 'numeric', minute: 'numeric', second: 'numeric', hourCycle: 'h23',
});

function localParts(date: Date) {
  const pieces = Object.fromEntries(clock.formatToParts(date).map(({ type, value }) => [type, Number(value)]));
  return {
    year: pieces.year, month: pieces.month, day: pieces.day,
    hour: pieces.hour, minute: pieces.minute, second: pieces.second,
    millisecond: date.getUTCMilliseconds(),
  };
}

type LocalDate = ReturnType<typeof localParts>;

function wallTime(parts: LocalDate) {
  return Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second, parts.millisecond);
}

function dateInMatamoros(parts: LocalDate): Date {
  const target = wallTime(parts);
  const first = target - (wallTime(localParts(new Date(target))) - target);
  const second = first + target - wallTime(localParts(new Date(first)));
  // At a spring-forward gap use the later instant if neither candidate has the requested wall time.
  const corrected = wallTime(localParts(new Date(second))) === target ? second : Math.max(first, second);
  return new Date(corrected);
}

export function localDay(date: Date): number {
  return localParts(date).day;
}

export function calendarDate(date: Date): string {
  const { year, month, day } = localParts(date);
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

export function paidThroughDate(expiry: Date): string {
  return calendarDate(new Date(expiry.getTime() - 1));
}

export function expirationAfterPaidThroughDate(value: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (year < 1000 || month < 1 || month > 12 || day < 1 || day > new Date(Date.UTC(year, month, 0)).getUTCDate()) {
    return null;
  }
  return dateInMatamoros({ year, month, day: day + 1, hour: 0, minute: 0, second: 0, millisecond: 0 });
}

export function sameLocalDate(first: Date, second: Date): boolean {
  const a = localParts(first);
  const b = localParts(second);
  return a.year === b.year && a.month === b.month && a.day === b.day;
}

export function rollingEnd(from: Date, anchor: number): Date {
  const parts = localParts(from);
  const { year, month } = normalizedMonth(parts.year, parts.month + 1);
  const maxDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return dateInMatamoros({ ...parts, year, month, day: Math.min(maxDay, anchor) });
}

export function fixedEnd(from: Date, day: number): Date {
  const parts = localParts(from);
  const { year, month } = normalizedMonth(parts.year, parts.month + Number(parts.day >= day));
  return dateInMatamoros({ year, month, day, hour: 0, minute: 0, second: 0, millisecond: 0 });
}

export function shiftDays(date: Date, days: number): Date {
  if (days === 0) return date;
  const parts = localParts(date);
  return dateInMatamoros({ ...parts, day: parts.day + days });
}

function normalizedMonth(year: number, month: number) {
  const first = new Date(Date.UTC(year, month - 1, 1));
  return { year: first.getUTCFullYear(), month: first.getUTCMonth() + 1 };
}
