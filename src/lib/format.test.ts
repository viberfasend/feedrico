import { afterEach, describe, expect, it, vi } from 'vitest';
import { fileSize, formatCount, hostOf, longDate, mediumDate, mediumDateTime, shortDate } from './format';

const shell = import.meta.glob(
  ['./components/ArticleList.svelte', './components/Sidebar.svelte', './components/Reader.svelte', './components/{layouts,reader}/*.svelte'],
  { query: '?raw', import: 'default', eager: true },
);

describe('shortDate', () => {
  const now = new Date(2026, 10, 7, 15, 0, 0);
  const at = (d: Date) => Math.floor(d.getTime() / 1000);

  it('shows the time for today', () => {
    expect(shortDate(at(new Date(2026, 10, 7, 9, 5)), now)).toMatch(/09.05|9.05/);
  });
  it('says Yesterday', () => {
    expect(shortDate(at(new Date(2026, 10, 6, 23, 0)), now)).toBe('Yesterday');
  });
  it('adds the year for older dates', () => {
    expect(shortDate(at(new Date(2024, 0, 2)), now)).toMatch(/2024/);
  });
});

describe('longDate', () => {
  const at = (d: Date) => Math.floor(d.getTime() / 1000);
  const date = at(new Date(2026, 10, 14, 21, 3));

  it('follows a fixed 24-hour cycle', () => {
    expect(longDate(date, 'h23')).toBe('Saturday, 14 November 2026 at 21:03');
  });
  it('follows a fixed 12-hour cycle', () => {
    expect(longDate(date, 'h12')).toBe('Saturday, 14 November 2026 at 09:03 pm');
  });
});

describe('UI language', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.resetModules();
  });
  it('formats every date in en-GB, whatever the OS locale', async () => {
    const spy = vi.spyOn(Intl, 'DateTimeFormat');
    vi.resetModules();
    const { shortDate, longDate } = await import('./format');
    longDate(1_700_000_000);
    shortDate(1_700_000_000);
    // Ignore the one probe that reads the OS hour cycle (it passes `undefined` on purpose).
    const locales = spy.mock.calls
      .filter(([, opts]) => !(opts && Object.keys(opts).length === 1 && 'hour' in opts))
      .map(([locale]) => locale);
    expect(locales.length).toBeGreaterThan(0);
    expect(locales.every((l) => l === 'en-GB')).toBe(true);
  });

  // Bug (#108 follow-up): the list header said "10.630 Articles" on a German system, because
  // `toLocaleString()` groups digits by the OS locale. An English reader sees a decimal there.
  it('groups digits the English way, whatever the OS locale', () => {
    expect(formatCount(10_630)).toBe('10,630');
    expect(formatCount(7)).toBe('7');
  });
  it('writes dates in chips and tooltips in English', () => {
    const at = Math.floor(new Date(2026, 9, 7, 9, 5).getTime() / 1000);
    expect(mediumDate(at)).toBe('7 Oct 2026');
    expect(mediumDateTime(at)).toMatch(/^7 Oct 2026, 0?9:05/);
  });
  // The shell and the reader must go through format.ts; a bare toLocale…String() follows the OS.
  it.each(Object.entries(shell))('%s never formats with the OS locale', (_name, source) => {
    expect(source).not.toMatch(/\.toLocale(Date|Time)?String\(/);
  });
});

describe('helpers', () => {
  it('extracts hosts', () => {
    expect(hostOf('https://www.example.org/a')).toBe('example.org');
    expect(hostOf('nope')).toBe('');
  });
  it('formats sizes', () => {
    expect(fileSize(1536)).toBe('1.5 KB');
    expect(fileSize(null)).toBe('');
  });
});
