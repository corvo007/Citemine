/**
 * The calendar day of an instant in this machine's time zone, as YYYY-MM-DD. A record's access date
 * names the user's day: `toISOString().slice(0, 10)` is the UTC day, a day early for a user in Tokyo
 * before 09:00.
 */
export function localDate(at: Date = new Date()): string {
  const pad = (value: number): string => String(value).padStart(2, "0");
  return `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}`;
}
