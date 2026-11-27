import type { DaemonLogEntry } from "@/Types/Daemon";

/** Format a structured daemon log entry into a single readable text line. */
export function formatDaemonLogEntry(entry: DaemonLogEntry): string {
  const parts: string[] = [];
  if (entry.time != null) parts.push(`[${entry.time}]`);
  parts.push(`[${entry.level.toUpperCase()}]`);
  if (entry.module != null) parts.push(`[${entry.module}]`);
  parts.push(entry.message);
  return parts.join(" ");
}
