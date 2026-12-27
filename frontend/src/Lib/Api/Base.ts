const SERVER_URL_STORAGE_KEY = "citemine.serverUrl";
const AUTH_TOKEN_STORAGE_KEY = "citemine.authToken";

/**
 * A browser that blocks site storage throws on every access: the page then talks to its own origin
 * without a token, as if nothing was saved, and says why in the console.
 */
function readStorage(key: string): string {
  if (typeof window === "undefined") return "";
  try {
    return window.localStorage.getItem(key)?.trim() ?? "";
  } catch (err) {
    if (!(err instanceof DOMException)) throw err;
    console.warn(`Site storage is unavailable, so the saved server connection cannot be read: ${err.message}`);
    return "";
  }
}

/** Throws when the browser blocks site storage: the connection form reports it instead of losing the token. */
function writeStorage(key: string, value: string): void {
  if (typeof window === "undefined") return;
  if (value.length > 0) window.localStorage.setItem(key, value);
  else window.localStorage.removeItem(key);
}

export function normalizeServerBase(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, "");
  if (trimmed.length === 0) return "";
  const url = new URL(trimmed);
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
    throw new Error("Invalid server URL");
  }
  return trimmed;
}

export function getStoredServerUrl(): string {
  return readStorage(SERVER_URL_STORAGE_KEY).replace(/\/+$/, "");
}

export function getStoredAuthToken(): string {
  return readStorage(AUTH_TOKEN_STORAGE_KEY);
}

export function saveConnectionConfig(config: { serverUrl: string; authToken: string }): void {
  writeStorage(SERVER_URL_STORAGE_KEY, normalizeServerBase(config.serverUrl));
  writeStorage(AUTH_TOKEN_STORAGE_KEY, config.authToken.trim());
}

export function clearConnectionConfig(): void {
  writeStorage(SERVER_URL_STORAGE_KEY, "");
  writeStorage(AUTH_TOKEN_STORAGE_KEY, "");
}

export function hasCustomConnection(): boolean {
  return getStoredServerUrl().length > 0 || getStoredAuthToken().length > 0;
}

export function authHeaders(token = getStoredAuthToken()): Record<string, string> {
  return token.length > 0 ? { Authorization: `Bearer ${token}` } : {};
}

export function resolveApiBase(): string {
  const stored = getStoredServerUrl();
  if (stored.length > 0) return stored;

  const explicit = import.meta.env.VITE_API_BASE;
  if (typeof explicit === "string" && explicit.length > 0) return explicit.replace(/\/$/, "");

  if (typeof window === "undefined") return "http://127.0.0.1:3000";
  if (window.location.protocol === "file:") return "http://127.0.0.1:3000";

  return "";
}

export function apiUrl(path: string): string {
  const normalized = path.startsWith("/") ? path : `/${path}`;
  return `${resolveApiBase()}${normalized}`;
}
