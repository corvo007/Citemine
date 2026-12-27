/**
 * Safe config-file primitives for local AI assistant configs, modeled on yetone/magpie (MIT)
 * and neondatabase/add-mcp:
 *   - UTF-8 BOM & CRLF preservation (Windows editors / PowerShell)
 *   - Comment- and formatting-preserving JSONC edits via `jsonc-parser` (handles comment-only
 *     files, trailing-comma single-key deletion, duplicate keys, and indentation detection)
 *   - Dangling symlink chain resolution (lstat + readlink) and hardlink-safe in-place writes
 *   - Centralized backups under `<installDir>/mcp-backups/<clientId>/` (0600, rotated to 20)
 *   - Non-blocking async Claude Code `proper-lockfile` compatible mkdir lock (`<realpath>.lock`)
 */

import {
  chmodSync,
  closeSync,
  copyFileSync,
  existsSync,
  ftruncateSync,
  fsyncSync,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  rmSync,
  rmdirSync,
  statSync,
  utimesSync,
  writeSync,
} from "node:fs";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import {
  applyEdits,
  findNodeAtLocation,
  modify,
  parse as parseJsonc,
  parseTree,
  stripComments,
  type FormattingOptions,
  type ParseError,
} from "jsonc-parser/lib/esm/main.js";
import { z } from "zod";
import { writeFileAtomicSync } from "@/Lib/Fs/AtomicWrite";
import { resolveInstallDir } from "@/Lib/Paths";

const UTF8_BOM = "\uFEFF";
const MAX_SYMLINK_HOPS = 40;
const MAX_BACKUPS_PER_CLIENT = 20;
const CLAUDE_LOCK_STALE_MS = 10_000;
const CLAUDE_LOCK_WAIT_MS = 15_000;
const CLAUDE_LOCK_POLL_MS = 80;
const CLAUDE_LOCK_TOUCH_MS = 2_000;

const jsonRecordSchema = z.record(z.string(), z.unknown());

/**
 * Resolves a symlink chain (including dangling symlinks whose target does not exist yet)
 * so dotfiles symlinks are never overwritten with a regular file.
 */
export function resolveWriteTarget(filePath: string): string {
  let current = filePath;
  for (let hop = 0; hop < MAX_SYMLINK_HOPS; hop++) {
    try {
      const stat = lstatSync(current);
      if (!stat.isSymbolicLink()) return current;
      const linkTarget = readlinkSync(current);
      current = isAbsolute(linkTarget) ? linkTarget : resolve(dirname(current), linkTarget);
    } catch {
      return current;
    }
  }
  return current;
}

export interface TextFileSnapshot {
  exists: boolean;
  hasBom: boolean;
  allCrlf: boolean;
  text: string;
}

export function readTextSnapshot(filePath: string): TextFileSnapshot {
  if (!existsSync(filePath)) {
    return { exists: false, hasBom: false, allCrlf: false, text: "" };
  }
  const raw = readFileSync(filePath, "utf8");
  const hasBom = raw.startsWith(UTF8_BOM);
  const text = hasBom ? raw.slice(1) : raw;
  const lfCount = (text.match(/\n/g) ?? []).length;
  const crlfCount = (text.match(/\r\n/g) ?? []).length;
  return { exists: true, hasBom, allCrlf: lfCount > 0 && lfCount === crlfCount, text };
}

function applyOriginalLineEndings(next: string, snapshot: TextFileSnapshot): string {
  let out = next;
  if (snapshot.allCrlf) {
    out = out.replace(/\r\n/g, "\n").replace(/\n/g, "\r\n");
  }
  return snapshot.hasBom && !out.startsWith(UTF8_BOM) ? `${UTF8_BOM}${out}` : out;
}

function backupTimestamp(date = new Date()): string {
  const pad = (n: number, len = 2) => String(n).padStart(len, "0");
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}-${pad(date.getMilliseconds(), 3)}`;
}

function createCentralBackup(targetPath: string, clientId: string, backupRoot?: string): string | null {
  if (!existsSync(targetPath)) return null;
  const dir = join(backupRoot ?? join(resolveInstallDir(), "mcp-backups"), clientId);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const base = basename(targetPath);
  const stamp = backupTimestamp();
  let candidate = join(dir, `${base}.backup-${stamp}`);
  for (let seq = 1; existsSync(candidate); seq++) {
    candidate = join(dir, `${base}.backup-${stamp}-${seq}`);
  }
  copyFileSync(targetPath, candidate);
  try {
    chmodSync(candidate, 0o600);
  } catch {
    /* chmod may be a no-op on Windows */
  }
  // Rotate old backups for this client, keeping the most recent MAX_BACKUPS_PER_CLIENT copies.
  try {
    const prefix = `${base}.backup-`;
    const entries = readdirSync(dir)
      .filter((name) => name.startsWith(prefix))
      .sort();
    const excess = entries.length - MAX_BACKUPS_PER_CLIENT;
    for (let i = 0; i < excess; i++) {
      const oldName = entries[i];
      if (oldName != null) rmSync(join(dir, oldName), { force: true });
    }
  } catch {
    /* rotation failure should not fail the user's write */
  }
  return candidate;
}

function writeInPlacePreservingHardlinks(targetPath: string, data: string): void {
  const fd = openSync(targetPath, "r+");
  try {
    const buf = Buffer.from(data, "utf8");
    writeSync(fd, buf, 0, buf.byteLength, 0);
    ftruncateSync(fd, buf.byteLength);
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
}

export interface AtomicWriteResult {
  wrote: boolean;
  backupPath: string | null;
}

export interface ConfigWriteOptions {
  clientId: string;
  /** Default POSIX mode when creating a brand-new sensitive config (e.g. 0o600 for ~/.claude.json). */
  defaultNewMode?: number;
  /** Optional backup root override for isolated tests. */
  backupRoot?: string;
}

/**
 * Writes `nextText` to `filePath` safely: resolves dangling symlinks, preserves hardlinks,
 * preserves BOM/CRLF and existing permissions, backs up to centralized `mcp-backups/`,
 * and skips writing when content is unchanged.
 */
export function writeConfigAtomic(
  filePath: string,
  nextText: string,
  snapshot: TextFileSnapshot,
  opts: ConfigWriteOptions,
): AtomicWriteResult {
  const target = resolveWriteTarget(filePath);
  const finalBytes = applyOriginalLineEndings(nextText, snapshot);

  if (existsSync(target)) {
    const currentBytes = readFileSync(target, "utf8");
    if (currentBytes === finalBytes) {
      return { wrote: false, backupPath: null };
    }
  }

  const backupPath = createCentralBackup(target, opts.clientId, opts.backupRoot);
  if (existsSync(target)) {
    const st = statSync(target);
    if (st.nlink > 1) {
      writeInPlacePreservingHardlinks(target, finalBytes);
      return { wrote: true, backupPath };
    }
    writeFileAtomicSync(target, finalBytes, { mode: st.mode & 0o777 });
    return { wrote: true, backupPath };
  }

  writeFileAtomicSync(target, finalBytes, opts.defaultNewMode != null ? { mode: opts.defaultNewMode } : {});
  return { wrote: true, backupPath };
}

/** Parses a JSON/JSONC object (comments, comment-only files, and trailing commas allowed). */
export function parseJsoncObject(text: string): Record<string, unknown> {
  if (stripComments(text).trim().length === 0) return {};
  const errors: ParseError[] = [];
  const parsed: unknown = parseJsonc(text, errors, { allowTrailingComma: true });
  if (errors.length > 0) {
    throw new Error(`Invalid JSON/JSONC syntax (error code ${errors[0]?.error ?? "unknown"})`);
  }
  return jsonRecordSchema.parse(parsed);
}

function detectFormatting(text: string): FormattingOptions {
  const tabMatch = /\n(\t+)\S/.exec(text);
  if (tabMatch != null) return { tabSize: 2, insertSpaces: false, eol: "\n" };
  const spaceMatch = /\n( +)\S/.exec(text);
  const spaces = spaceMatch?.[1]?.length ?? 2;
  const tabSize = spaces >= 4 ? 4 : 2;
  return { tabSize, insertSpaces: true, eol: "\n" };
}

function hasDuplicateKeysAtPath(text: string, containerPath: (string | number)[]): boolean {
  const tree = parseTree(text);
  if (tree == null) return false;
  const node = containerPath.length === 0 ? tree : findNodeAtLocation(tree, containerPath);
  if (node == null || node.type !== "object" || node.children == null) return false;
  const seen = new Set<string>();
  for (const prop of node.children) {
    const key = prop.children?.[0]?.value;
    if (typeof key === "string") {
      if (seen.has(key)) return true;
      seen.add(key);
    }
  }
  return false;
}

/**
 * Surgically sets or deletes JSON paths in a JSON/JSONC document while preserving comments,
 * key ordering, and original indentation. Handles comment-only files, duplicate keys, and
 * jsonc-parser's single-key trailing-comma deletion bug (`{ , }`).
 */
export function patchJsoncPaths(
  originalText: string,
  operations: ReadonlyArray<{ path: (string | number)[]; value: unknown }>,
): string {
  const parsedRoot = parseJsoncObject(originalText);
  const formattingOptions = detectFormatting(originalText);
  let text = stripComments(originalText).trim().length === 0 ? "{}\n" : originalText;

  for (const op of operations) {
    const parentPath = op.path.slice(0, -1);
    // If the target container has duplicate keys, rewrite the whole container cleanly so JSON.parse sees our value.
    if (hasDuplicateKeysAtPath(text, parentPath)) {
      const latestRoot = parseJsoncObject(text);
      let cursor: Record<string, unknown> = latestRoot;
      for (const seg of parentPath) {
        const key = String(seg);
        const child = jsonRecordSchema.safeParse(cursor[key]);
        if (child.success) {
          cursor = { ...child.data };
        } else {
          cursor = {};
        }
      }
      const leafKey = String(op.path[op.path.length - 1]);
      if (op.value === undefined) {
        delete cursor[leafKey];
      } else {
        cursor[leafKey] = op.value;
      }
      text = applyEdits(text, modify(text, parentPath, cursor, { formattingOptions }));
      continue;
    }

    const next = applyEdits(text, modify(text, op.path, op.value, { formattingOptions }));
    // Guard against jsonc-parser leaving `{ , }` when deleting the only key of an object with a trailing comma.
    if (op.value === undefined) {
      try {
        parseJsoncObject(next);
        text = next;
      } catch {
        const containerObj = { ...parsedRoot };
        let parentObj: Record<string, unknown> = containerObj;
        for (const seg of parentPath) {
          const parsedChild = jsonRecordSchema.safeParse(parentObj[String(seg)]);
          parentObj = parsedChild.success ? { ...parsedChild.data } : {};
        }
        delete parentObj[String(op.path[op.path.length - 1])];
        text = applyEdits(text, modify(text, parentPath, parentObj, { formattingOptions }));
      }
    } else {
      text = next;
    }
  }

  if (!text.endsWith("\n")) text += "\n";
  parseJsoncObject(text);
  return text;
}

function delay(ms: number): Promise<void> {
  return new Promise((resolveDelay) => setTimeout(resolveDelay, ms));
}

/**
 * Non-blocking async Claude Code `proper-lockfile` compatible mkdir lock (`<realpath>.lock`),
 * keeping the Node.js event loop responsive while waiting and touching the lock every 2s.
 */
export async function withClaudeConfigLock<T>(configPath: string, fn: () => T | Promise<T>): Promise<T> {
  const target = resolveWriteTarget(configPath);
  const parent = dirname(target);
  if (!existsSync(parent)) return fn();

  const lockDir = `${target}.lock`;
  const deadline = Date.now() + CLAUDE_LOCK_WAIT_MS;
  let acquired = false;

  while (!acquired) {
    try {
      mkdirSync(lockDir);
      acquired = true;
    } catch (err) {
      const code = err instanceof Error && "code" in err ? err.code : undefined;
      if (code !== "EEXIST") throw err;
      try {
        const ageMs = Date.now() - statSync(lockDir).mtimeMs;
        if (ageMs > CLAUDE_LOCK_STALE_MS) {
          rmdirSync(lockDir);
          continue;
        }
      } catch {
        continue;
      }
      if (Date.now() >= deadline) {
        throw new Error("Claude Code is currently saving its settings; please try again in a moment.");
      }
      await delay(CLAUDE_LOCK_POLL_MS);
    }
  }

  const touchTimer = setInterval(() => {
    try {
      const now = new Date();
      utimesSync(lockDir, now, now);
    } catch {
      /* ignore */
    }
  }, CLAUDE_LOCK_TOUCH_MS);
  touchTimer.unref();

  try {
    return await fn();
  } finally {
    clearInterval(touchTimer);
    try {
      rmdirSync(lockDir);
    } catch {
      /* ignore if already removed */
    }
  }
}
