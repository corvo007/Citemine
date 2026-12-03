(function (root) {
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
    const input = String(value ?? "").trim().toLowerCase();
    if (!input) return "";
    const host = input.replace(/^https:\/\//, "").replace(/\/$/, "");
    const [, name, port] = /^((?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63})(?::(\d{1,5}))?$/.exec(host) ?? [];
    if (!name || name.endsWith(".localhost") || !isPublicHostname(name) || +port === 0 || +port > 65535)
      return null;
    return new URL("https://" + host).host;
  }
  function normalizeProxyHost(value) {
    const host = parseProxyHost(value);
    if (host == null)
      throw new Error("请填写机构的 EZproxy 域名，例如 example-u.idm.oclc.org 或 ezproxy.example.edu:2443；不含路径或登录参数。");
    return host;
  }
  // EZproxy-by-hostname serves "www.thieme-connect.de" as "www-thieme--connect-de.<institution>.idm.oclc.org":
  // "." becomes "-" and a literal "-" becomes "--". Without HttpsHyphens the dotted host is kept as is.
  // A configured proxy host (self-hosted EZproxy; its port is ignored) is stripped the same way.
  // Same logic as src/Lib/Acquisition/EzProxy.ts; the extension cannot import backend code.
  function unproxyHostname(h, proxyHost) {
    const suffix = "." + String(proxyHost ?? "").replace(/:\d+$/, "");
    const label = suffix.length > 1 && h.endsWith(suffix) ? h.slice(0, -suffix.length)
      : /^(.+)\.[^.]+\.idm\.oclc\.org$/.exec(h)?.[1];
    if (!label) return h;
    return label.includes(".") ? label : label.replace(/--?/g, (m) => (m === "--" ? "-" : "."));
  }
  // Only normalize the observed T&F viewer route, never arbitrary publisher paths.
  function normalizePdfUrl(value, base, proxyHost) {
    const u = new URL(value, base);
    const host = unproxyHostname(u.hostname, proxyHost);
    if (/(^|\.)tandfonline\.com$/.test(host)) {
      u.pathname = u.pathname.replace(/^\/doi\/epdf\//, "/doi/pdf/");
    }
    if (/(^|\.)sagepub\.com$/.test(host)) {
      u.pathname = u.pathname.replace(/^\/doi\/(reader|epub|epdf)\//, "/doi/pdf/");
    }
    return u.href;
  }
  function sameArticleUrl(a, b, proxyHost) {
    try {
      const x = new URL(a),
        y = new URL(b);
      return (
        unproxyHostname(x.hostname, proxyHost) === unproxyHostname(y.hostname, proxyHost) &&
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
  // `task.proxyHost` is the worker's per-task snapshot of the configured proxy host.
  function matchesArticle(task, article) {
    if (!article) return false;
    if (task.doi && article.doi) return normalizeDoi(task.doi) === normalizeDoi(article.doi);
    return sameArticleUrl(task.articleUrl, article.articleUrl, task.proxyHost);
  }
  // Accept local loopback HTTP (http://127.0.0.1:<port> or http://localhost:<port>) or any remote HTTPS origin.
  // Remote plain HTTP is rejected to avoid cleartext tokens and HTTP/1.1 6-connection pool starvation.
  function normalizeServerUrl(value) {
    const raw = String(value ?? "").trim().replace(/\/+$/, "");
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
      return (u.protocol === "http:" || u.protocol === "https:") && (u.hostname === "127.0.0.1" || u.hostname === "localhost");
    } catch {
      return false;
    }
  }
  const api = { validateRemoteUrl, normalizeServerUrl, isLocalServerUrl, parseProxyHost, normalizeProxyHost, unproxyHostname, normalizePdfUrl, sameArticleUrl, matchesArticle };
  root.CiteMineCore = api;
  if (typeof module !== "undefined") module.exports = api;
})(globalThis);
