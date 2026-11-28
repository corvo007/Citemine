import type { ErrorEvent } from "@sentry/browser";

/**
 * The page's crash reports cleaned as the daemon cleans its own (src/Lib/Telemetry/Scrub.ts): a page
 * error message can quote a path, a publisher URL or a key. The page cannot know the configured keys,
 * so the common key formats are matched instead.
 */

const HOME = [/\/Users\/[^/\s"'`]+/g, /\/home\/[^/\s"'`]+/g, /[A-Za-z]:[\\/]+Users[\\/]+[^\\/\s"'`]+/gi];
const URL_PATH = /\b(https?:\/\/[A-Za-z0-9.-]+(?::\d+)?)(\/[^\s"'`<>)\]]*)/g;
const KEYS = [
  /\bsk-[A-Za-z0-9_-]{12,}\b/g,
  /\bAIza[0-9A-Za-z_-]{20,}\b/g,
  /\bgh[pousr]_[A-Za-z0-9]{20,}\b/g,
  /\bhf_[A-Za-z0-9]{20,}\b/g,
  /Bearer\s+[A-Za-z0-9._~+/=-]{8,}/gi,
];
const MAX_TEXT = 4000;

export function scrubPageText(text: string): string {
  let clean = text.replace(URL_PATH, (_url, origin: string, path: string) => (path === "/" ? origin : `${origin}/…`));
  for (const pattern of KEYS) clean = clean.replace(pattern, "<redacted>");
  for (const pattern of HOME) clean = clean.replace(pattern, "~");
  return clean.length > MAX_TEXT ? `${clean.slice(0, MAX_TEXT)}…` : clean;
}

export function scrubPageEvent(event: ErrorEvent): ErrorEvent {
  const { request: _request, user: _user, extra: _extra, breadcrumbs: _breadcrumbs, ...rest } = event;
  const contexts = { ...rest.contexts };
  delete contexts["trace"];
  return {
    ...rest,
    contexts,
    ...(rest.message != null && { message: scrubPageText(rest.message) }),
    ...(rest.exception?.values != null && {
      exception: {
        ...rest.exception,
        values: rest.exception.values.map((value) => ({
          ...value,
          ...(value.value != null && { value: scrubPageText(value.value) }),
          ...(value.stacktrace?.frames != null && {
            stacktrace: {
              ...value.stacktrace,
              frames: value.stacktrace.frames.map((frame) => ({
                ...frame,
                ...(frame.filename != null && { filename: scrubPageText(frame.filename) }),
                ...(frame.abs_path != null && { abs_path: scrubPageText(frame.abs_path) }),
              })),
            },
          }),
        })),
      },
    }),
  };
}
