(function (root) {
  function validateRemoteUrl(value) {
    const u = new URL(value);
    if (
      u.protocol !== "https:" ||
      /^(localhost|127\.|0\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.|\[)/.test(u.hostname) ||
      u.hostname.endsWith(".local")
    )
      throw new Error("A public HTTPS article URL is required");
    return u;
  }
  // Only normalize the observed T&F viewer route, never arbitrary publisher paths.
  function normalizePdfUrl(value, base) {
    const u = new URL(value, base);
    if (/(^|\.)tandfonline\.com$/.test(u.hostname) ||
        /(^|\.)www-tandfonline-com\.kyoto-u\.idm\.oclc\.org$/.test(u.hostname)) {
      u.pathname = u.pathname.replace(/^\/doi\/epdf\//, "/doi/pdf/");
    }
    if (/(^|\.)sagepub\.com$/.test(u.hostname) ||
        /(^|\.)journals-sagepub-com\.kyoto-u\.idm\.oclc\.org$/.test(u.hostname)) {
      u.pathname = u.pathname.replace(/^\/doi\/(reader|epub|epdf)\//, "/doi/pdf/");
    }
    return u.href;
  }
  function sameArticleUrl(a, b) {
    try {
      const x = new URL(a),
        y = new URL(b);
      const host = (h) =>
        h.endsWith(".kyoto-u.idm.oclc.org") ? h.slice(0, -".kyoto-u.idm.oclc.org".length).replaceAll("-", ".") : h;
      return (
        host(x.hostname) === host(y.hostname) &&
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
  const api = { validateRemoteUrl, normalizePdfUrl, sameArticleUrl, matchesArticle };
  root.CiteMineCore = api;
  if (typeof module !== "undefined") module.exports = api;
})(globalThis);
