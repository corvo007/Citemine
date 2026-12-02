/**
 * The daemon's environment cut down to what it uses. A native crash report (crashpad minidump) carries
 * the whole process environment and cannot be cleaned before it is sent, and a user's shell often holds
 * keys for other programs (OPENAI_API_KEY, AWS_*). The daemon reads the CiteMine secrets it needs at
 * start (Server.ts takes CITEMINE_API_KEY into the settings), then this keeps only the variables below,
 * before crash reporting starts. Child processes started later inherit the same cut-down environment.
 */

/** Exact names kept: the system, locale, proxy and Node runtime variables the daemon and its libraries read. */
const KEEP = new Set([
  "PATH",
  "Path",
  "HOME",
  "USER",
  "USERNAME",
  "LOGNAME",
  "SHELL",
  "TMPDIR",
  "TMP",
  "TEMP",
  "LANG",
  "LANGUAGE",
  "TZ",
  "TERM",
  "COLORTERM",
  "NO_COLOR",
  "FORCE_COLOR",
  "SystemRoot",
  "SYSTEMROOT",
  "windir",
  "ComSpec",
  "PATHEXT",
  "APPDATA",
  "LOCALAPPDATA",
  "PROGRAMDATA",
  "ProgramData",
  "ProgramFiles",
  "ProgramFiles(x86)",
  "CommonProgramFiles",
  "USERPROFILE",
  "HOMEDRIVE",
  "HOMEPATH",
  "NUMBER_OF_PROCESSORS",
  "PROCESSOR_ARCHITECTURE",
  "OS",
  "XDG_CONFIG_HOME",
  "XDG_DATA_HOME",
  "XDG_CACHE_HOME",
  "XDG_RUNTIME_DIR",
  "DISPLAY",
  "WAYLAND_DISPLAY",
  "XDG_CONFIG_DIRS",
  "XDG_DATA_DIRS",
  "VK_DRIVER_FILES",
  "VK_ADD_DRIVER_FILES",
  "VK_ICD_FILENAMES",
  "LD_LIBRARY_PATH",
  "DYLD_LIBRARY_PATH",
  "SSL_CERT_FILE",
  "SSL_CERT_DIR",
  "NODE_EXTRA_CA_CERTS",
  "NODE_OPTIONS",
  "NODE_ENV",
  "NODE_USE_ENV_PROXY",
  "UV_THREADPOOL_SIZE",
  "PORT",
  "LOG_LEVEL",
  "TRACE",
  "CI",
  "DO_NOT_TRACK",
  "TSX_TSCONFIG_PATH",
]);

/** Prefixes kept: CiteMine's own settings (secrets among them removed below) and locale categories. */
const KEEP_PREFIX = ["CITEMINE_", "LC_", "ORT_", "OMP_", "MKL_"];

/** CiteMine variables that hold a credential: moved out of the environment, read through `envSecret`. */
const SECRET = new Set(["CITEMINE_API_KEY", "CITEMINE_AUTH_TOKEN", "CITEMINE_BBT_TOKEN", "CITEMINE_OPENFDA_API_KEY"]);

const moved: Record<string, string> = {};

/**
 * A CiteMine secret by name: from the environment, or, once the daemon trimmed it, from where the trim
 * put it. Code that reads one of the SECRET variables reads it through here.
 */
export function envSecret(name: string): string | undefined {
  return process.env[name] ?? moved[name];
}

/** Proxy addresses stay (downloads go through them); a user:password inside one does not. */
const PROXY = [
  "HTTP_PROXY",
  "HTTPS_PROXY",
  "ALL_PROXY",
  "NO_PROXY",
  "http_proxy",
  "https_proxy",
  "all_proxy",
  "no_proxy",
];

function withoutCredentials(url: string): string {
  return url.replace(/^([a-z][a-z0-9+.-]*:\/\/)[^@/]+@/i, "$1");
}

/**
 * The variables trimEnvironment removes or rewrites. Deleting a variable from process.env drops the
 * pointer but leaves the bytes where the process received them, which a minidump captures: these
 * values are overwritten natively first (Lib/Native/CrashReporting scrubNativeEnvironment).
 */
export function environmentToTrim(env: NodeJS.ProcessEnv = process.env): string[] {
  return Object.keys(env).filter((name) => {
    const value = env[name];
    if (PROXY.includes(name)) return value != null && withoutCredentials(value) !== value;
    if (SECRET.has(name)) return true;
    return !KEEP.has(name) && !KEEP_PREFIX.some((prefix) => name.startsWith(prefix));
  });
}

/** Trim the process environment in place; returns the names removed (for the startup log, never values). */
export function trimEnvironment(env: NodeJS.ProcessEnv = process.env): string[] {
  const removed: string[] = [];
  for (const name of Object.keys(env)) {
    const value = env[name];
    if (PROXY.includes(name)) {
      if (value != null && withoutCredentials(value) !== value) env[name] = withoutCredentials(value);
      continue;
    }
    if (SECRET.has(name)) {
      if (value != null && value.length > 0) moved[name] = value;
      delete env[name];
      removed.push(name);
      continue;
    }
    if (KEEP.has(name) || KEEP_PREFIX.some((prefix) => name.startsWith(prefix))) continue;
    delete env[name];
    removed.push(name);
  }
  return removed;
}
