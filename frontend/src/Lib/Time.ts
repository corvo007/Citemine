/**
 * Epoch milliseconds of a server timestamp, NaN when it does not parse. createdAt is SQLite's
 * "YYYY-MM-DD HH:MM:SS" (UTC, no T/Z); completedAt is full ISO with Z. Normalizing to a
 * spec-compliant ISO string keeps parsing engine-independent.
 */
export function parseServerTime(value: string): number {
  const iso = value.includes("T") ? value : value.replace(" ", "T");
  return new Date(iso.endsWith("Z") ? iso : `${iso}Z`).getTime();
}
