/**
 * impit reports a failed connection as Rust's debug dump of it: a dozen lines that name the address
 * (errors never show it, user 12-03) and none of the codes Node's own errors carry, so the retry and
 * acquisition classifiers took a refused connection for an unknown failure. The message becomes its
 * first line, the failure's kind and the system's reason, with the code Node would give; the error
 * keeps its class, and the dump stays as its cause, for the log.
 */

/** The Rust I/O error kinds, as the codes Node gives the same failure. */
const OS_KIND_CODES: Record<string, string> = {
  ConnectionRefused: "ECONNREFUSED",
  ConnectionReset: "ECONNRESET",
  ConnectionAborted: "ECONNABORTED",
  TimedOut: "ETIMEDOUT",
  HostUnreachable: "EHOSTUNREACH",
  NetworkUnreachable: "ENETUNREACH",
};

export function compactImpitError(err: unknown): unknown {
  if (!(err instanceof Error)) return err;
  const [summary, dump] = err.message.split("\nReason: ", 2);
  if (summary == null || dump == null) return err;
  const kind = /Error\(\s*"([^"]+)"/.exec(dump)?.[1];
  const reason = [...dump.matchAll(/\b(?:message|error): "((?:[^"\\]|\\.)*)"/g)].at(-1)?.[1];
  const osKind = [...dump.matchAll(/\bkind: (\w+)/g)]
    .map((match) => match[1] ?? "")
    .find((name) => name in OS_KIND_CODES);
  const code = kind === "dns error" ? "ENOTFOUND" : osKind != null ? OS_KIND_CODES[osKind] : undefined;
  const detail = [kind, reason].filter((part) => part != null && part !== "").join(", ");
  if (detail === "" && code == null) return err;
  const compact: Error = Object.assign(Object.create(Object.getPrototypeOf(err)), err);
  compact.message = `${summary.replace(/\.$/, "")}: ${detail}${code != null ? ` (${code})` : ""}`;
  compact.stack = err.stack;
  compact.cause = err;
  return compact;
}
