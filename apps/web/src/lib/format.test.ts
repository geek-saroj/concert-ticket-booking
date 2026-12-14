import { describe, expect, it } from 'vitest';
import { formatCountdown, formatEventDate, formatMoney } from './format.ts';

describe('formatMoney', () => {
  it('formats cents as US dollars', () => {
    expect(formatMoney(10_000, 'en-US')).toBe('$100.00');
    expect(formatMoney(1_050, 'en-US')).toBe('$10.50');
  });

  it("keeps the currency in USD but follows the viewer's number format", () => {
    const german = formatMoney(123_456, 'de-DE');

    expect(german).toContain('1.234,56');
    expect(german).toContain('$');
  });
});

describe('formatCountdown', () => {
  it('shows minutes and zero-padded seconds', () => {
    expect(formatCountdown(299_000)).toBe('4:59');
    expect(formatCountdown(60_000)).toBe('1:00');
    expect(formatCountdown(5_000)).toBe('0:05');
  });

  it('rounds a partial second up, so it reads 0:01 until the time is really up', () => {
    expect(formatCountdown(400)).toBe('0:01');
    expect(formatCountdown(299_400)).toBe('5:00');
  });

  it('never goes below zero', () => {
    expect(formatCountdown(0)).toBe('0:00');
    expect(formatCountdown(-3_000)).toBe('0:00');
  });
});

describe('formatEventDate', () => {
  it("shows the concert time in the viewer's own time zone, with the zone named", () => {
    const start = '2027-03-20T00:00:00.000Z';

    const newYork = formatEventDate(start, 'en-US', 'America/New_York');
    const london = formatEventDate(start, 'en-GB', 'Europe/London');

    expect(newYork).toContain('Mar 19, 2027');
    expect(newYork).toContain('8:00');
    expect(newYork).toContain('EDT');
    expect(london).toContain('20 Mar 2027');
    expect(london).toContain('00:00');
  });
});
