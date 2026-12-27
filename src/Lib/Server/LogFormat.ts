import type { DaemonLogEntry } from "@/Types/Daemon";

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

function pad3(n: number): string {
  return String(n).padStart(3, "0");
}

/** Format a local timezone offset such as `+09:00` or `-05:00`. */
export function formatTimezoneOffset(date: Date): string {
  const offsetMin = -date.getTimezoneOffset();
  const sign = offsetMin >= 0 ? "+" : "-";
  const abs = Math.abs(offsetMin);
  return `${sign}${pad2(Math.floor(abs / 60))}:${pad2(abs % 60)}`;
}

/** Format a Date as local ISO-8601 with explicit timezone offset, e.g. `2026-11-27T10:49:10.123+09:00`. */
export function formatLocalIsoTimestamp(date: Date, includeMs = true): string {
  const base =
    `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}` +
    `T${pad2(date.getHours())}:${pad2(date.getMinutes())}:${pad2(date.getSeconds())}`;
  const ms = includeMs ? `.${pad3(date.getMilliseconds())}` : "";
  return `${base}${ms}${formatTimezoneOffset(date)}`;
}

/** Format an ISO timestamp for compact display in the user's local timezone (`YYYY-MM-DD HH:mm:ss`). */
export function formatLocalLogTime(raw: string): string {
  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime())) return raw;
  return (
    `${parsed.getFullYear()}-${pad2(parsed.getMonth() + 1)}-${pad2(parsed.getDate())} ` +
    `${pad2(parsed.getHours())}:${pad2(parsed.getMinutes())}:${pad2(parsed.getSeconds())}`
  );
}

/** Format a structured daemon log entry into a single readable text line with local timezone offset. */
export function formatDaemonLogEntry(entry: DaemonLogEntry): string {
  const parts: string[] = [];
  if (entry.time != null) {
    const parsed = new Date(entry.time);
    parts.push(`[${Number.isNaN(parsed.getTime()) ? entry.time : formatLocalIsoTimestamp(parsed)}]`);
  }
  parts.push(`[${entry.level.toUpperCase()}]`);
  if (entry.module != null) parts.push(`[${entry.module}]`);
  parts.push(entry.message);
  return parts.join(" ");
}
