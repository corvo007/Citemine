import { createCipheriv, createDecipheriv } from "node:crypto";
import { z } from "zod";

/**
 * Institutional proxy URL decoding (EZproxy, Wengine WebVPN, Astraeus subdomain).
 *
 * - EZproxy-by-hostname serves "www.thieme-connect.de" as "www-thieme--connect-de.<institution>.idm.oclc.org":
 *   "." becomes "-" and a literal "-" becomes "--". Without HttpsHyphens the dotted host is kept as is.
 * - Wengine WebVPN serves "https://www.nature.com/path" as
 *   "https://<gateway>/https/<hex(16-byte-iv)><hex(aes-128-cfb(host))>/path".
 * - Astraeus subdomain proxy serves "https://www.thieme-connect.de/path" as
 *   "https://www-thieme--connect-de-443.<gateway>/path" (same "-" → "--", "." → "-" encoding).
 *
 * Same logic as extensions/citemine-connector/connectorCore.js; the extension cannot import backend code.
 */
export const DEFAULT_WENGINE_KEY = "wrdvpnisthebest!";
export const DEFAULT_WENGINE_IV = "wrdvpnisthebest!";

export const proxyKindSchema = z.enum(["ezproxy", "wengine", "subdomain"]);
export type ProxyKind = z.infer<typeof proxyKindSchema>;

const aes16ByteString = z
  .string()
  .refine((value) => Buffer.byteLength(value, "utf8") === 16, "AES parameter must be 16 bytes");

export const proxyConfigSchema = z.object({
  kind: proxyKindSchema,
  host: z
    .string()
    .max(260)
    .regex(/^[a-z0-9.-]+(?::\d{1,5})?$/u),
  key: aes16ByteString.optional(),
  iv: aes16ByteString.optional(),
  presetId: z.string().max(120).optional(),
  label: z.string().max(200).optional(),
});
export type ProxyConfig = z.infer<typeof proxyConfigSchema>;
export type ProxyInput = ProxyConfig | string | undefined;

const OCLC_EZPROXY_HOST = /^(.+)\.[^.]+\.idm\.oclc\.org$/u;
const WENGINE_PATH = /^\/(https?)(?:-(\d{1,5}))?\/([0-9a-f]{34,})(\/.*)?$/iu;
const SAFE_HOSTNAME = /^[a-z0-9.-]+$/iu;

function toProxyConfig(proxy?: ProxyInput): ProxyConfig | null {
  if (proxy == null || proxy === "") return null;
  if (typeof proxy === "string") return { kind: "ezproxy", host: proxy };
  return proxy;
}

export function encryptWengineHost(
  host: string,
  key: string = DEFAULT_WENGINE_KEY,
  iv: string = DEFAULT_WENGINE_IV,
): string | null {
  const keyBuf = Buffer.from(key, "utf8");
  const ivBuf = Buffer.from(iv, "utf8");
  const hostBuf = Buffer.from(host, "utf8");
  if (keyBuf.length !== 16 || ivBuf.length !== 16 || hostBuf.length === 0) return null;
  const padded = Buffer.alloc(Math.ceil(hostBuf.length / 16) * 16);
  hostBuf.copy(padded);
  const cipher = createCipheriv("aes-128-cfb", keyBuf, ivBuf);
  const encrypted = Buffer.concat([cipher.update(padded), cipher.final()]);
  return ivBuf.toString("hex") + encrypted.subarray(0, hostBuf.length).toString("hex");
}

export function decryptWengineHost(encodedHex: string, key: string = DEFAULT_WENGINE_KEY): string | null {
  const clean = encodedHex.trim().toLowerCase();
  if (clean.length < 34 || clean.length % 2 !== 0 || !/^[0-9a-f]+$/u.test(clean)) return null;
  const keyBuf = Buffer.from(key, "utf8");
  if (keyBuf.length !== 16) return null;
  const ivBuf = Buffer.from(clean.slice(0, 32), "hex");
  const ctBuf = Buffer.from(clean.slice(32), "hex");
  const padded = Buffer.alloc(Math.ceil(ctBuf.length / 16) * 16);
  ctBuf.copy(padded);
  const decipher = createDecipheriv("aes-128-cfb", keyBuf, ivBuf);
  const decrypted = Buffer.concat([decipher.update(padded), decipher.final()]).subarray(0, ctBuf.length);
  const host = decrypted.toString("utf8");
  return SAFE_HOSTNAME.test(host) ? host : null;
}

export function unproxyHostname(hostname: string, proxy?: ProxyInput): string {
  const config = toProxyConfig(proxy);
  const gatewayHostname = config ? config.host.replace(/:\d+$/u, "") : "";
  const suffix = gatewayHostname ? "." + gatewayHostname : "";

  if (config?.kind === "subdomain" && suffix && hostname.endsWith(suffix)) {
    const label = hostname.slice(0, -suffix.length);
    const stripped = label.replace(/-\d+$/u, "");
    if (stripped && stripped !== label) return stripped.replace(/--?/gu, (match) => (match === "--" ? "-" : "."));
    return hostname;
  }

  const label =
    config?.kind !== "wengine" && suffix.length > 1 && hostname.endsWith(suffix)
      ? hostname.slice(0, -suffix.length)
      : OCLC_EZPROXY_HOST.exec(hostname)?.[1];
  if (label == null || label === "") return hostname;
  return label.includes(".") ? label : label.replace(/--?/gu, (match) => (match === "--" ? "-" : "."));
}

/** The publisher's URL behind a proxied one; any other URL is returned as it is. */
export function unproxyUrl(value: string, proxy?: ProxyInput): URL {
  const url = new URL(value);
  const config = toProxyConfig(proxy);
  const gatewayHostname = config ? config.host.replace(/:\d+$/u, "") : "";

  if (config?.kind === "wengine" && url.hostname === gatewayHostname) {
    const match = WENGINE_PATH.exec(url.pathname);
    const rawProto = match?.[1];
    const rawPort = match?.[2];
    const rawCipher = match?.[3];
    const rawRest = match?.[4];
    if (rawProto != null && rawCipher != null) {
      const decryptedHost = decryptWengineHost(rawCipher, config.key ?? DEFAULT_WENGINE_KEY);
      if (decryptedHost != null) {
        const proto = rawProto.toLowerCase();
        const defaultPort = proto === "http" ? "80" : "443";
        const port = rawPort != null && rawPort !== "" && rawPort !== defaultPort ? `:${rawPort}` : "";
        const restPath = rawRest != null && rawRest !== "" ? rawRest : "/";
        return new URL(`${proto}://${decryptedHost}${port}${restPath}${url.search}${url.hash}`);
      }
    }
    return url;
  }

  const hostname = unproxyHostname(url.hostname, config ?? proxy);
  if (hostname !== url.hostname) {
    // A self-hosted proxy's port belongs to the proxy, not to the publisher origin.
    url.hostname = hostname;
    url.port = "";
  }
  return url;
}
