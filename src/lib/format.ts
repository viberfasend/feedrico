/** The UI is English-only for now; the future UI translation changes this one place. */
export const UI_LOCALE = 'en-GB';
type HourCycle = 'h12' | 'h23';
/** The OS's 12/24-hour preference, read once. */
const osCycle = new Intl.DateTimeFormat(undefined, { hour: 'numeric' }).resolvedOptions().hourCycle;
const osHourCycle: HourCycle = osCycle === 'h12' || osCycle === 'h11' ? 'h12' : 'h23';

const TIME: Intl.DateTimeFormatOptions = { hour: '2-digit', minute: '2-digit' };
const FULL: Intl.DateTimeFormatOptions = { dateStyle: 'full', timeStyle: 'short' };

// Module level for the OS hour cycle: list rows call shortDate thousands of times.
const time = new Intl.DateTimeFormat(UI_LOCALE, { ...TIME, hourCycle: osHourCycle });
const dayMonth = new Intl.DateTimeFormat(UI_LOCALE, { day: 'numeric', month: 'short' });
const full = new Intl.DateTimeFormat(UI_LOCALE, { ...FULL, hourCycle: osHourCycle });
const medium = new Intl.DateTimeFormat(UI_LOCALE, { dateStyle: 'medium' });
const mediumTime = new Intl.DateTimeFormat(UI_LOCALE, {
  dateStyle: 'medium',
  timeStyle: 'short',
  hourCycle: osHourCycle,
});
const count = new Intl.NumberFormat(UI_LOCALE);
const withYear = new Intl.DateTimeFormat(UI_LOCALE, {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
});

/** Only a caller asking for another hour cycle pays for another formatter. */
function atCycle(
  options: Intl.DateTimeFormatOptions,
  cycle: HourCycle,
  base: Intl.DateTimeFormat,
): Intl.DateTimeFormat {
  return cycle === osHourCycle ? base : new Intl.DateTimeFormat(UI_LOCALE, { ...options, hourCycle: cycle });
}

/** Compact Article Date for list rows: "14:05", "Yesterday", "7 Nov", "7 Nov 2024". */
export function shortDate(unixSeconds: number, now = new Date(), hourCycle = osHourCycle): string {
  const date = new Date(unixSeconds * 1000);
  const startOfToday = new Date(now);
  startOfToday.setHours(0, 0, 0, 0);
  const dayMs = 86_400_000;
  if (date >= startOfToday) return atCycle(TIME, hourCycle, time).format(date);
  if (date.getTime() >= startOfToday.getTime() - dayMs) return 'Yesterday';
  if (date.getFullYear() === now.getFullYear()) return dayMonth.format(date);
  return withYear.format(date);
}

export function longDate(unixSeconds: number, hourCycle = osHourCycle): string {
  return atCycle(FULL, hourCycle, full).format(new Date(unixSeconds * 1000));
}

/** A date on its own, in chips and sentences: "7 Nov 2026". */
export function mediumDate(unixSeconds: number): string {
  return medium.format(new Date(unixSeconds * 1000));
}

/** A date with its time, for tooltips: "7 Nov 2026, 14:05". */
export function mediumDateTime(unixSeconds: number): string {
  return mediumTime.format(new Date(unixSeconds * 1000));
}

/** A number for reading: "10,630". Never "10.630", which reads as a decimal in an English UI. */
export function formatCount(n: number): string {
  return count.format(n);
}

export function hostOf(url: string | null | undefined): string {
  if (!url) return '';
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
}

export function fileSize(bytes: number | null): string {
  if (!bytes) return '';
  const units = ['B', 'KB', 'MB', 'GB'];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit++;
  }
  return `${value.toFixed(unit === 0 ? 0 : 1)} ${units[unit]}`;
}
