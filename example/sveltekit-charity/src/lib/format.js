const dates = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
const days = new Intl.DateTimeFormat('en-GB', { weekday: 'short', timeZone: 'UTC' });
const pounds = new Intl.NumberFormat('en-GB', { style: 'currency', currency: 'GBP', maximumFractionDigits: 0 });

/** '2026-12-16' → '16 December 2026' */
export const longDate = (iso) => (iso ? dates.format(new Date(`${iso}T00:00:00Z`)) : '');
/** '2026-12-16' → { day: '16', month: 'Dec', weekday: 'Wed' } for calendar badges. */
export function badge(iso) {
  const d = new Date(`${iso}T00:00:00Z`);
  return { day: String(d.getUTCDate()), month: d.toLocaleString('en-GB', { month: 'short', timeZone: 'UTC' }), weekday: days.format(d) };
}
export const money = (n) => pounds.format(Number(n) || 0);
/** Today as YYYY-MM-DD, to split upcoming events from past ones. */
export const today = () => new Date().toISOString().slice(0, 10);
