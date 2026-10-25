/** A fetch or stream stopped by its AbortController — the page left, not a failure to report. */
export function isAbortLike(err: unknown): boolean {
  return (err instanceof DOMException || err instanceof Error) && err.name === "AbortError";
}

/** The message of a caught error, for showing to the user. */
export function readError(err: unknown): string {
  if (err instanceof Error) return err.message;
  return String(err);
}
