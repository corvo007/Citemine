/** SQLite's datetime('now') is UTC written without a zone ("YYYY-MM-DD HH:MM:SS"); null when unreadable. */
export function sqliteUtcMs(value: string): number | null {
  const ms = Date.parse(`${value.replace(" ", "T")}Z`);
  return Number.isFinite(ms) ? ms : null;
}
