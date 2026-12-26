import { addDays, daysBetween, localDate, weekdayIndex } from '@core/dates';

const WD = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const WD_LONG = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export const weekdayShort = (day: string) => WD[weekdayIndex(day)];
export const weekdayLong = (day: string) => WD_LONG[weekdayIndex(day)];
export const monthDay = (day: string) => `${MON[+day.slice(5, 7) - 1]} ${+day.slice(8, 10)}`;

export function clock(at: string | number, tz: string): string {
  return new Date(at).toLocaleTimeString('en-US', { timeZone: tz, hour: 'numeric', minute: '2-digit' }).replace(':00', '').replace(' ', ' ');
}

/** "Today", "Tomorrow", "Yesterday", "Fri", "Fri, Dec 12" — relative to today. */
export function dayLabel(day: string, today: string, opts: { long?: boolean } = {}): string {
  const g = daysBetween(today, day);
  if (g === 0) return 'Today';
  if (g === 1) return 'Tomorrow';
  if (g === -1) return 'Yesterday';
  if (g > 1 && g < 7) return opts.long ? weekdayLong(day) : weekdayShort(day);
  return `${weekdayShort(day)}, ${monthDay(day)}`;
}

export function dueText(a: { due_at: string | null; due_date: string | null }, today: string, tz: string): string {
  if (a.due_at) { const d = localDate(a.due_at, tz); return `${dayLabel(d, today)} ${clock(a.due_at, tz)}`; }
  if (a.due_date) return dayLabel(a.due_date, today);
  return 'No due date';
}

export function ago(at: string | null, now: number): string {
  if (!at) return 'never';
  const m = Math.round((now - +new Date(at)) / 6e4);
  if (m < 1) return 'just now';
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} hr ago`;
  const d = Math.round(h / 24);
  return d === 1 ? 'yesterday' : `${d} days ago`;
}

export function mins(m: number | null | undefined): string {
  if (!m) return '–';
  return m < 60 ? `${m} min` : m % 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m / 60}h`;
}

export function pct(x: number | null | undefined, dp = 1): string { return x == null ? '–' : `${Number(x.toFixed(dp))}%`; }
export function num(x: number | null | undefined): string { return x == null ? '–' : String(Number(Number(x).toFixed(2))); }

/** "America/New_York" as people write it: "New York (America)". */
export const zoneName = (z: string) => { const [area, ...rest] = z.replace(/_/g, ' ').split('/'); return rest.length ? `${rest.reverse().join(', ')} (${area})` : area; };

export const todayIn = (now: number, tz: string) => localDate(now, tz);
export { addDays, daysBetween, localDate };

export function greeting(now: number, tz: string): string {
  const h = +new Date(now).toLocaleString('en-US', { timeZone: tz, hour: 'numeric', hourCycle: 'h23' });
  return h < 5 ? 'Good night' : h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
}
