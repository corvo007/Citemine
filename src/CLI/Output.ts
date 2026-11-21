/** Terminal output and argument helpers shared by the CLI commands. */

import "dotenv/config";

// ─── ANSI colors ───

export const C = "\x1b[36m"; // cyan
export const G = "\x1b[32m"; // green
export const Y = "\x1b[33m"; // yellow
export const R = "\x1b[31m"; // red
export const B = "\x1b[1m"; // bold
export const D = "\x1b[2m"; // dim
export const X = "\x1b[0m"; // reset

// ─── Output helpers ───

export function out(text: string): void {
  process.stdout.write(text + "\n");
}

export function die(msg: string): never {
  process.stderr.write(`Error: ${msg}\n`);
  process.exit(1);
}

// ─── Utility ───

/**
 * A write names its library: there is no current library to fall back on (2026-10-31). Reads that
 * take --library limit themselves to it and otherwise span every library.
 */
export function requireLibrary(library: string | undefined, what: string): string {
  if (library == null || library.trim().length === 0)
    die(`--library <id> is required: the library ${what} (citemine library list)`);
  return library.trim();
}

/** Parse a string value into appropriate JS type. */
export function parseValue(v: string): unknown {
  if (v === "true") return true;
  if (v === "false") return false;
  if (v === "null") return null;
  const n = Number(v);
  if (!isNaN(n) && v.trim().length > 0) return n;
  return v;
}

/** Deep-set a dot-path key: "a.b.c" → obj.a.b.c = value */
export function deepSet(obj: Record<string, unknown>, path: string, value: unknown): void {
  const keys = path.split(".");
  let cur: Record<string, unknown> = obj;
  for (let i = 0; i < keys.length - 1; i++) {
    const k = keys[i] as string;
    if (cur[k] == null || typeof cur[k] !== "object") cur[k] = {};
    cur = cur[k] as Record<string, unknown>;
  }
  cur[keys[keys.length - 1] as string] = value;
}
