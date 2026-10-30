(function (root) {
  const isPublicHostname = (h) =>
    !/^(localhost|127\.|0\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.|\[)/.test(h) && !h.endsWith(".local");
  function validateRemoteUrl(value) {
    const u = new URL(value);
    if (u.protocol !== "https:" || !isPublicHostname(u.hostname))
      throw new Error("A public HTTPS article URL is required");
    return u;
  }
  // Canonical proxy host; "" turns proxy fallback off; null means the value is not a usable host.
  function parseProxyHost(value) {
    const input = String(value ?? "").trim().toLowerCase();
    if (!input) return "";
    const host = input.replace(/^https:\/\//, "").replace(/\/$/, "");
    if (!/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(host) ||
        host.endsWith(".localhost") || !isPublicHostname(host))
      return null;
    return host;
  }
  function normalizeProxyHost(value) {
    const host = parseProxyHost(value);
    if (host == null)
      throw new Error("请填写机构的 EZproxy 域名，例如 example-u.idm.oclc.org；不含路径、端口或登录参数。");
    return host;
  }
  // EZproxy-by-hostname serves "www.thieme-connect.de" as "www-thieme--connect-de.<institution>.idm.oclc.org":
  // "." becomes "-" and a literal "-" becomes "--". Without HttpsHyphens the dotted host is kept as is.
  // Same logic as src/Lib/EzProxy.ts; the extension cannot import backend code.
  function unproxyHostname(h) {
    const label = /^(.+)\.[^.]+\.idm\.oclc\.org$/.exec(h)?.[1];
    if (!label) return h;
    return label.includes(".") ? label : label.replace(/--?/g, (m) => (m === "--" ? "-" : "."));
  }
  // Only normalize the observed T&F viewer route, never arbitrary publisher paths.
  function normalizePdfUrl(value, base) {
    const u = new URL(value, base);
    const host = unproxyHostname(u.hostname);
    if (/(^|\.)tandfonline\.com$/.test(host)) {
      u.pathname = u.pathname.replace(/^\/doi\/epdf\//, "/doi/pdf/");
    }
    if (/(^|\.)sagepub\.com$/.test(host)) {
      u.pathname = u.pathname.replace(/^\/doi\/(reader|epub|epdf)\//, "/doi/pdf/");
    }
    return u.href;
  }
  function sameArticleUrl(a, b) {
    try {
      const x = new URL(a),
        y = new URL(b);
      return (
        unproxyHostname(x.hostname) === unproxyHostname(y.hostname) &&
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
    return sameArticleUrl(task.articleUrl, article.articleUrl);
  }
  const api = { validateRemoteUrl, parseProxyHost, normalizeProxyHost, unproxyHostname, normalizePdfUrl, sameArticleUrl, matchesArticle };
  root.CiteMineCore = api;
  if (typeof module !== "undefined") module.exports = api;
})(globalThis);
