import { afterEach, describe, expect, it, vi } from 'vitest';
import { fileSize, hostOf, longDate, shortDate } from './format';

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
