/**
 * Layer 2 global proxy wrapper for `globalThis.fetch` (daemon process only).
 *
 * Covers transports that bypass `HttpClient.ts` (Impit):
 *   - LLM SDKs (`openai`, `@anthropic-ai/sdk`, `@google/genai@1.45.0` which calls bare `fetch`)
 *   - `HttpClient` NODE_EXTRA_CA_CERTS fallback (`fetchWithNodeTls`)
 *   - Settings URL checks, Mixpanel, and RunUpload
 *
 * When disabled, delegates directly to the original `globalThis.fetch` without altering behavior.
 * When enabled, evaluates `isBypassedUrl()` per request so loopback, Zotero (:23119), local vLLM,
 * and private IPs never hit the proxy.
 */

import { ProxyAgent, Socks5ProxyAgent, type Dispatcher } from "undici";
import { isBypassedUrl, isSocks5ProxyUrl, normalizeProxyUrlForImpit, type GlobalProxySetting } from "@/Lib/Proxy";

type FetchWithDispatcher = (
  input: string | URL | globalThis.Request,
  init?: RequestInit & { dispatcher?: Dispatcher },
) => Promise<globalThis.Response>;

let installed = false;
let originalFetch: FetchWithDispatcher | null = null;
let activeSetting: GlobalProxySetting | null = null;
let activeDispatcher: Dispatcher | null = null;

function createDispatcher(proxyUrl: string): Dispatcher {
  if (isSocks5ProxyUrl(proxyUrl)) {
    // undici Socks5ProxyAgent accepts socks5:// / socks:// (not socks5h://) and resolves DNS remotely.
    return new Socks5ProxyAgent(normalizeProxyUrlForImpit(proxyUrl));
  }
  return new ProxyAgent(proxyUrl);
}

function closeDispatcher(dispatcher: Dispatcher | null): void {
  if (dispatcher == null) return;
  void dispatcher.close().catch(() => undefined);
}

function extractUrl(input: string | URL | globalThis.Request): string {
  if (typeof input === "string") return input;
  if (input instanceof URL) return input.toString();
  return input.url;
}

/** Install the hot-swappable `globalThis.fetch` proxy wrapper once in the daemon process. */
export function installGlobalFetchProxy(): void {
  if (installed) return;
  installed = true;
  originalFetch = globalThis.fetch.bind(globalThis) as FetchWithDispatcher;
  const nativeFetch = originalFetch;

  const wrapped: FetchWithDispatcher = (input, init) => {
    const setting = activeSetting;
    const dispatcher = activeDispatcher;
    if (setting == null || dispatcher == null || !setting.enabled || init?.dispatcher != null) {
      return nativeFetch(input, init);
    }
    const targetUrl = extractUrl(input);
    if (isBypassedUrl(targetUrl, setting.bypass)) {
      return nativeFetch(input, init);
    }
    return nativeFetch(input, { ...init, dispatcher });
  };

  globalThis.fetch = wrapped as typeof globalThis.fetch;
}

/** Hot-swap the active proxy dispatcher. Passing disabled or empty URL restores direct/env behavior. */
export function setGlobalFetchProxy(proxy: GlobalProxySetting | null | undefined): void {
  const prev = activeDispatcher;
  const trimmed = proxy?.url.trim() ?? "";
  if (proxy == null || !proxy.enabled || trimmed.length === 0) {
    activeSetting = null;
    activeDispatcher = null;
    closeDispatcher(prev);
    return;
  }
  const lower = trimmed.toLowerCase();
  // undici supports http:, https:, socks5:, socks5h: (not socks4:).
  if (
    !lower.startsWith("http://") &&
    !lower.startsWith("https://") &&
    !lower.startsWith("socks5://") &&
    !lower.startsWith("socks5h://")
  ) {
    activeSetting = null;
    activeDispatcher = null;
    closeDispatcher(prev);
    return;
  }
  activeSetting = {
    enabled: true,
    url: trimmed,
    bypass: proxy.bypass ?? [],
  };
  activeDispatcher = createDispatcher(trimmed);
  closeDispatcher(prev);
}

export function getGlobalFetchProxy(): GlobalProxySetting | null {
  return activeSetting;
}
