import os from "node:os";
import type { ErrorEvent, StackFrame } from "@sentry/node";
import { createLogRedactor, type LogRedactor } from "@/Lib/Server/LogRedaction";
import { log } from "@/Lib/Logger";

/**
 * Cleaning for what leaves the machine in a crash report. Error messages and stack traces are the only
 * free text telemetry sends, so each goes through here: home directories become `~` (a user name is
 * often a real name), stack frame paths become `app:///` relative ones, and credentials are redacted
 * by the configured values and the log redaction patterns.
 */

const MAX_TEXT = 4000;

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Any user's home directory on the three systems, and this user's whatever its form. */
function homePatterns(): RegExp[] {
  const home = os.homedir();
  const own =
    home.length > 1
      ? [new RegExp(escapeRegExp(home), "gi"), new RegExp(escapeRegExp(home.replace(/\\/g, "/")), "gi")]
      : [];
  return [...own, /\/Users\/[^/\s"'`]+/g, /\/home\/[^/\s"'`]+/g, /[A-Za-z]:[\\/]+Users[\\/]+[^\\/\s"'`]+/gi];
}

let secretsProvider: () => readonly string[] = () => [];

/**
 * The configured credentials, read when a report is cleaned (the settings can change). Set by the daemon
 * after the database opens; before that only the patterns apply.
 */
export function setScrubSecrets(provider: () => readonly string[]): void {
  secretsProvider = provider;
}

function redactor(): LogRedactor {
  let secrets: readonly string[] = [];
  try {
    secrets = secretsProvider();
  } catch (err) {
    // The database is closing (a crash at shutdown): the patterns alone still apply.
    log.warn({ module: "Telemetry", err }, "Configured credentials unreadable; crash report redacted by patterns only");
  }
  return createLogRedactor(secrets);
}

/**
 * A URL keeps its host and loses its path and query: a publisher URL carries the DOI or title of the
 * paper being read, which says what the user works on.
 */
const URL_PATH = /\b(https?:\/\/[A-Za-z0-9.-]+(?::\d+)?)(\/[^\s"'`<>)\]]*)/g;

export function scrubText(text: string, redact: LogRedactor = redactor()): string {
  let clean = redact(text).replace(URL_PATH, (_url, origin: string, path: string) =>
    path === "/" ? origin : `${origin}/…`,
  );
  for (const pattern of homePatterns()) clean = clean.replace(pattern, "~");
  return clean.length > MAX_TEXT ? `${clean.slice(0, MAX_TEXT)}…` : clean;
}

/** `app:///Lib/Server/App.ts` for the app's own code, `node_modules/<pkg>/…` for a dependency. */
function framePath(path: string): string {
  const unix = path.replace(/\\/g, "/");
  const dependency = unix.lastIndexOf("/node_modules/");
  if (dependency >= 0) return unix.slice(dependency + 1);
  for (const marker of ["/src/", "/dist/", "/dist-sea/", "/dist-release/"]) {
    const at = unix.lastIndexOf(marker);
    if (at >= 0) return `app:///${unix.slice(at + marker.length)}`;
  }
  const base = unix.slice(unix.lastIndexOf("/") + 1);
  return unix.startsWith("node:") ? unix : `app:///${base}`;
}

function scrubFrame(frame: StackFrame): StackFrame {
  const { vars: _vars, pre_context: _pre, context_line: _line, post_context: _post, ...rest } = frame;
  return {
    ...rest,
    ...(frame.filename != null && { filename: framePath(frame.filename) }),
    ...(frame.abs_path != null && { abs_path: framePath(frame.abs_path) }),
    ...(frame.module != null && { module: scrubText(frame.module) }),
  };
}

/** Sentry `beforeSend`: what may describe the person or their work is removed, the rest cleaned. */
export function scrubEvent(event: ErrorEvent): ErrorEvent {
  const redact = redactor();
  const {
    request: _request,
    user: _user,
    extra: _extra,
    server_name: _server,
    breadcrumbs: _breadcrumbs,
    ...rest
  } = event;
  const contexts = { ...rest.contexts };
  delete contexts["device"];
  delete contexts["culture"];
  delete contexts["cloud_resource"];
  // No tracing is used, so the trace IDs Sentry attaches link nothing.
  delete contexts["trace"];
  return {
    ...rest,
    contexts,
    ...(rest.message != null && { message: scrubText(rest.message, redact) }),
    ...(rest.logentry != null && {
      logentry: { ...rest.logentry, message: scrubText(rest.logentry.message ?? "", redact), params: [] },
    }),
    ...(rest.exception?.values != null && {
      exception: {
        ...rest.exception,
        values: rest.exception.values.map((value) => ({
          ...value,
          ...(value.value != null && { value: scrubText(value.value, redact) }),
          ...(value.stacktrace?.frames != null && {
            stacktrace: { ...value.stacktrace, frames: value.stacktrace.frames.map(scrubFrame) },
          }),
        })),
      },
    }),
  };
}
