const CENTS_PER_DOLLAR = 100;
const MS_PER_SECOND = 1_000;
const SECONDS_PER_MINUTE = 60;

/**
 * Prices are always US dollars, formatted the way the viewer's locale writes
 * numbers. `locale` is only passed by tests; the browser's locale is the default.
 */
export function formatMoney(cents: number, locale?: string): string {
  return new Intl.NumberFormat(locale, { style: 'currency', currency: 'USD' }).format(
    cents / CENTS_PER_DOLLAR,
  );
}

/** A date and time in the viewer's own time zone, with the zone named so it is unambiguous. */
export function formatEventDate(iso: string, locale?: string, timeZone?: string): string {
  return new Intl.DateTimeFormat(locale, {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    timeZoneName: 'short',
    timeZone,
  }).format(new Date(iso));
}

/** Remaining time as m:ss. A partial second counts as a whole one, so 0:00 means the time is up. */
export function formatCountdown(remainingMs: number): string {
  const totalSeconds = Math.max(0, Math.ceil(remainingMs / MS_PER_SECOND));
  const minutes = Math.floor(totalSeconds / SECONDS_PER_MINUTE);
  const seconds = totalSeconds % SECONDS_PER_MINUTE;
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}
