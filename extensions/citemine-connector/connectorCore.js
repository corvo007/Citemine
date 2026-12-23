(function (root) {
  const DEFAULT_WENGINE_KEY = "wrdvpnisthebest!";
  const DEFAULT_WENGINE_IV = "wrdvpnisthebest!";
  const PROXY_KINDS = new Set(["ezproxy", "wengine", "subdomain"]);
  const INSTITUTIONAL_LOGIN_URL =
    /(?:^|\.)carsi\.edu\.cn$|\/(?:authserver|idp|shibboleth|samlsso|wayf|cas\/login|users\/sign_in|vpn_key)\b|\/sso(?:\/|$|\?)/i;

  const isPublicHostname = (h) =>
    !/^(localhost|127\.|0\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.|\[)/.test(h) && !h.endsWith(".local");

  function validateRemoteUrl(value) {
    const u = new URL(value);
    if (u.protocol !== "https:" || !isPublicHostname(u.hostname))
      throw new Error("A public HTTPS article URL is required");
    return u;
  }

  // Canonical "host[:port]" (the default HTTPS port is dropped); "" turns proxy fallback off;
  // null means the value is not a usable host.
  function parseProxyHost(value) {
    const input = String(value ?? "")
      .trim()
      .toLowerCase();
    if (!input) return "";
    const host = input.replace(/^https:\/\//, "").replace(/\/+$/, "");
    const [, name, port] = /^((?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63})(?::(\d{1,5}))?$/.exec(host) ?? [];
    if (!name || name.endsWith(".localhost") || !isPublicHostname(name) || +port === 0 || +port > 65535) return null;
    return new URL("https://" + host).host;
  }

  function normalizeProxyHost(value) {
    const host = parseProxyHost(value);
    if (host == null)
      throw new Error("请填写有效的代理域名，例如 webvpn.cpu.edu.cn 或 example-u.idm.oclc.org；不含路径或登录参数。");
    return host;
  }

  function validateAesParam(value, label) {
    if (value == null || value === "") return undefined;
    const text = String(value);
    if (new TextEncoder().encode(text).length !== 16) {
      throw new Error(`${label} 必须为 16 字节字符串`);
    }
    return text;
  }

  // Accepts either legacy string `proxyHost` (interpreted as ezproxy) or structured `{ kind, host, key?, iv?, presetId?, label? }`.
  // Returns null when empty/disabled, or `{ invalid }` when malformed (without throwing on legacy reads).
  function parseProxyConfig(value) {
    if (value == null || value === "") return null;
    if (typeof value === "string") {
      const host = parseProxyHost(value);
      if (host === "") return null;
      if (host == null) return { invalid: value };
      return { kind: "ezproxy", host };
    }
    if (typeof value !== "object") return { invalid: String(value) };
    const host = parseProxyHost(value.host);
    if (host === "") return null;
    if (host == null) return { invalid: String(value.host ?? "") };
    const kind = typeof value.kind === "string" && PROXY_KINDS.has(value.kind) ? value.kind : "ezproxy";
    const config = { kind, host };
    if (kind === "wengine") {
      try {
        const key = validateAesParam(value.key, "Key");
        const iv = validateAesParam(value.iv, "IV");
        if (key && key !== DEFAULT_WENGINE_KEY) config.key = key;
        if (iv && iv !== DEFAULT_WENGINE_IV) config.iv = iv;
      } catch {
        return { invalid: String(value.host ?? "") };
      }
    }
    if (typeof value.presetId === "string" && value.presetId) config.presetId = value.presetId;
    if (typeof value.label === "string" && value.label) config.label = value.label;
    return config;
  }

  function normalizeProxyConfig(value) {
    if (value == null || value === "") return null;
    if (typeof value === "string") {
      const host = normalizeProxyHost(value);
      return host ? { kind: "ezproxy", host } : null;
    }
    const kind = String(value.kind || "ezproxy")
      .trim()
      .toLowerCase();
    if (!PROXY_KINDS.has(kind)) throw new Error("不支持的代理类型，请选择 EZproxy、WebVPN 或 Subdomain");
    const host = normalizeProxyHost(value.host);
    if (!host) return null;
    const config = { kind, host };
    if (kind === "wengine") {
      const key = validateAesParam(value.key, "AES Key");
      const iv = validateAesParam(value.iv, "AES IV");
      if (key && key !== DEFAULT_WENGINE_KEY) config.key = key;
      if (iv && iv !== DEFAULT_WENGINE_IV) config.iv = iv;
    }
    if (typeof value.presetId === "string" && value.presetId) config.presetId = value.presetId;
    if (typeof value.label === "string" && value.label) config.label = value.label;
    return config;
  }

  function proxyConfigOf(proxyOrHost) {
    const parsed = parseProxyConfig(proxyOrHost);
    return parsed && !parsed.invalid ? parsed : null;
  }

  function wengineCodec() {
    if (root.CiteMineWengine) return root.CiteMineWengine;
    if (typeof require === "function") {
      try {
        return require("./wengineCipher.js");
      } catch {
        return null;
      }
    }
    return null;
  }

  // Rewrites a public publisher URL through the configured institutional proxy; returns `u.href` unchanged
  // when already on the proxy host/subdomain or when no proxy is configured.
  function rewriteProxyUrl(value, proxyOrHost) {
    const u = validateRemoteUrl(value);
    const config = proxyConfigOf(proxyOrHost);
    if (!config) return u.href;
    const gatewayHost = config.host;
    const gatewayHostname = gatewayHost.replace(/:\d+$/, "");
    if (u.hostname === gatewayHostname || u.hostname.endsWith("." + gatewayHostname)) return u.href;

    if (config.kind === "ezproxy") {
      return "https://" + gatewayHost + "/login?qurl=" + encodeURIComponent(u.href);
    }
    if (config.kind === "wengine") {
      const codec = wengineCodec();
      if (!codec) return u.href;
      const encrypted = codec.encryptWengineHost(
        u.hostname,
        config.key || DEFAULT_WENGINE_KEY,
        config.iv || DEFAULT_WENGINE_IV,
      );
      if (!encrypted) return u.href;
      const proto = u.protocol.slice(0, -1);
      const protoSeg = u.port ? `${proto}-${u.port}` : proto;
      return `https://${gatewayHost}/${protoSeg}/${encrypted}${u.pathname}${u.search}${u.hash}`;
    }
    if (config.kind === "subdomain") {
      const port = u.port || (u.protocol === "http:" ? "80" : "443");
      const encodedHost = u.hostname.replace(/-/g, "--").replace(/\./g, "-");
      const mappedHost = `${encodedHost}-${port}.${gatewayHostname}`;
      const portSuffix = gatewayHost.includes(":") ? gatewayHost.slice(gatewayHost.indexOf(":")) : "";
      return `https://${mappedHost}${portSuffix}${u.pathname}${u.search}${u.hash}`;
    }
    return u.href;
  }

  // EZproxy-by-hostname serves "www.thieme-connect.de" as "www-thieme--connect-de.<institution>.idm.oclc.org":
  // "." becomes "-" and a literal "-" becomes "--". Without HttpsHyphens the dotted host is kept as is.
  // Astraeus subdomain proxy serves "www.thieme-connect.de" as "www-thieme--connect-de-443.<gateway>"
  // using the same "-" → "--", "." → "-" encoding as EZproxy-by-hostname.
  // Same logic as src/Lib/Acquisition/EzProxy.ts; the extension cannot import backend code.
  function unproxyHostname(h, proxyOrHost) {
    const config = proxyConfigOf(proxyOrHost);
    const gatewayHostname = config ? config.host.replace(/:\d+$/, "") : "";
    const suffix = gatewayHostname ? "." + gatewayHostname : "";

    if (config?.kind === "subdomain" && suffix && h.endsWith(suffix)) {
      const label = h.slice(0, -suffix.length);
      const stripped = label.replace(/-\d+$/, "");
      if (stripped && stripped !== label) return stripped.replace(/--?/g, (m) => (m === "--" ? "-" : "."));
      return h;
    }

    const label =
      config?.kind !== "wengine" && suffix.length > 1 && h.endsWith(suffix)
        ? h.slice(0, -suffix.length)
        : /^(.+)\.[^.]+\.idm\.oclc\.org$/.exec(h)?.[1];
    if (!label) return h;
    return label.includes(".") ? label : label.replace(/--?/g, (m) => (m === "--" ? "-" : "."));
  }

  // Returns the real publisher URL behind EZproxy, Wengine WebVPN, or Astraeus subdomain proxies.
  function unproxyUrl(value, proxyOrHost) {
    const u = new URL(value);
    const config = proxyConfigOf(proxyOrHost);
    const gatewayHostname = config ? config.host.replace(/:\d+$/, "") : "";

    if (config?.kind === "wengine" && u.hostname === gatewayHostname) {
      const match = /^\/(https?)(?:-(\d{1,5}))?\/([0-9a-f]{34,})(\/.*)?$/i.exec(u.pathname);
      const codec = match ? wengineCodec() : null;
      if (match && codec) {
        const decryptedHost = codec.decryptWengineHost(
          match[3],
          config.key || DEFAULT_WENGINE_KEY,
          config.iv || DEFAULT_WENGINE_IV,
        );
        if (decryptedHost) {
          const proto = match[1].toLowerCase();
          const port = match[2] && match[2] !== (proto === "http" ? "80" : "443") ? `:${match[2]}` : "";
          const restPath = match[4] || "/";
          return new URL(`${proto}://${decryptedHost}${port}${restPath}${u.search}${u.hash}`);
        }
      }
      return u;
    }

    const hostname = unproxyHostname(u.hostname, config || proxyOrHost);
    if (hostname !== u.hostname) {
      u.hostname = hostname;
      u.port = "";
    }
    return u;
  }

  // Pure URL-based SSO login wall detection (never scans page body for "Log in" text).
  function isInstitutionalLoginUrl(value) {
    try {
      const u = new URL(value);
      return INSTITUTIONAL_LOGIN_URL.test(u.hostname) || INSTITUTIONAL_LOGIN_URL.test(u.pathname);
    } catch {
      return false;
    }
  }

  // Only normalize the observed T&F / Sage viewer routes, never arbitrary publisher paths.
  function normalizePdfUrl(value, base, proxyOrHost) {
    const u = new URL(value, base);
    const real = unproxyUrl(u.href, proxyOrHost);
    const host = real.hostname;
    if (/(^|\.)tandfonline\.com$/.test(host)) {
      u.pathname = u.pathname.replace(/(\/doi)\/epdf\//, "$1/pdf/");
    }
    if (/(^|\.)sagepub\.com$/.test(host)) {
      u.pathname = u.pathname.replace(/(\/doi)\/(reader|epub|epdf)\//, "$1/pdf/");
    }
    return u.href;
  }

  function sameArticleUrl(a, b, proxyOrHost) {
    try {
      const x = unproxyUrl(a, proxyOrHost);
      const y = unproxyUrl(b, proxyOrHost);
      return (
        x.hostname === y.hostname &&
        x.pathname.replace(/\/$/, "") === y.pathname.replace(/\/$/, "") &&
        x.search === y.search
      );
    } catch {
      return false;
    }
  }

  function normalizeDoi(s) {
    return (s || "")
      .trim()
      .replace(/^doi:\s*/i, "")
      .replace(/^https?:\/\/(dx\.)?doi\.org\//i, "")
      .toLowerCase()
      .trim();
  }

  function matchesArticle(task, article) {
    if (!article) return false;
    if (task.doi && article.doi) return normalizeDoi(task.doi) === normalizeDoi(article.doi);
    return sameArticleUrl(task.articleUrl, article.articleUrl, task.proxyConfig || task.proxyHost);
  }

  // Accept local loopback HTTP (http://127.0.0.1:<port> or http://localhost:<port>) or any remote HTTPS origin.
  function normalizeServerUrl(value) {
    const raw = String(value ?? "")
      .trim()
      .replace(/\/+$/, "");
    let u;
    try {
      u = new URL(raw);
    } catch {
      throw new Error("请输入有效的服务地址，例如 http://127.0.0.1:3000 或 https://citemine.example.com");
    }
    if (u.username || u.password || u.pathname !== "/" || u.search || u.hash) {
      throw new Error("服务地址只需填写协议和主机名（可带端口），不要包含路径或参数");
    }
    const localHttp =
      u.protocol === "http:" && (u.hostname === "127.0.0.1" || u.hostname === "localhost") && u.port !== "";
    if (localHttp || u.protocol === "https:") return u.origin;
    throw new Error("远程服务必须使用 HTTPS；仅本机允许 http://127.0.0.1:端口 或 http://localhost:端口");
  }

  function isLocalServerUrl(value) {
    try {
      const u = new URL(String(value ?? "").trim());
      return (
        (u.protocol === "http:" || u.protocol === "https:") &&
        (u.hostname === "127.0.0.1" || u.hostname === "localhost")
      );
    } catch {
      return false;
    }
  }

  const api = {
    DEFAULT_WENGINE_KEY,
    DEFAULT_WENGINE_IV,
    validateRemoteUrl,
    normalizeServerUrl,
    isLocalServerUrl,
    parseProxyHost,
    normalizeProxyHost,
    parseProxyConfig,
    normalizeProxyConfig,
    rewriteProxyUrl,
    unproxyHostname,
    unproxyUrl,
    isInstitutionalLoginUrl,
    normalizePdfUrl,
    sameArticleUrl,
    matchesArticle,
  };
  root.CiteMineCore = api;
  if (typeof module !== "undefined") module.exports = api;
})(globalThis);
