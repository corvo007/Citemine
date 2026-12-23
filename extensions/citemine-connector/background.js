importScripts("wengineCipher.js", "connectorCore.js", "htmlParser.js", "publisherSession.js", "saveFeedback.js");
// Up to this many pickup loops run at once. The server decides how many tasks it hands out (per
// host, and in all); the extra loops only wait for a task they may take.
const MAX_WORKERS = 6;
let workers = 0;
let runningTasks = 0;
const DEFAULT_SERVER = "http://127.0.0.1:3000";
async function config() {
  return chrome.storage.local.get(["server", "token"]);
}
function canConnect(cfg) {
  return Boolean(cfg.token) || CiteMineCore.isLocalServerUrl(cfg.server || DEFAULT_SERVER);
}
// A saved value the extension cannot use leaves proxy fallback off and is reported in the popup,
// never thrown from an acquisition. Supports both structured `proxyConfig` and legacy `proxyHost`.
async function proxySettings() {
  const { proxyConfig: savedConfig, proxyHost: savedHost } = await chrome.storage.local.get([
    "proxyConfig",
    "proxyHost",
  ]);
  const raw = savedConfig !== undefined ? savedConfig : savedHost;
  if (raw == null || raw === "") return { proxyConfig: null, proxyHost: "" };
  const parsed = CiteMineCore.parseProxyConfig(raw);
  if (!parsed) return { proxyConfig: null, proxyHost: "" };
  if (parsed.invalid != null) return { proxyConfig: null, proxyHost: "", invalid: parsed.invalid };
  return { proxyConfig: parsed, proxyHost: parsed.host };
}
async function api(path, init = {}) {
  const { server = DEFAULT_SERVER, token } = await config();
  const baseUrl = CiteMineCore.normalizeServerUrl(server);
  const headers = { ...init.headers };
  if (token) headers.Authorization = "Bearer " + token;
  const response = await fetch(baseUrl + "/api/browser-connector" + path, {
    ...init,
    headers,
  });
  const value = await response.json();
  if (!response.ok) {
    const error = new Error(
      (typeof value.error === "string" ? value.error : value.error?.message) ||
      value.message || "CiteMine request failed (" + response.status + ")",
    );
    error.status = response.status;
    throw error;
  }
  return value;
}
const post = (path, value) =>
  api(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(value) });
function readArticle(includeHtml = false, proxyConfig = null) {
  const meta = (name) => document.querySelector('meta[name="' + name + '"]')?.content;
  // IEEE exposes article metadata in a JSON assignment before its app renders.
  // Parse only that JSON value; never execute publisher scripts.
  let ieee;
  const pageUrl = CiteMineCore.unproxyUrl(location.href, proxyConfig);
  const ieeeId = pageUrl.pathname.match(/^\/document\/(\d+)\/?$/)?.[1];
  if (ieeeId && pageUrl.hostname === "ieeexplore.ieee.org") {
    for (const script of document.querySelectorAll("script")) {
      const value = script.textContent.match(/xplGlobal\.document\.metadata\s*=\s*(\{[^\n]+\});/);
      if (!value) continue;
      try {
        const data = JSON.parse(value[1]);
        if (String(data.articleNumber) === ieeeId) ieee = data;
      } catch {
        /* unrelated or invalid data */
      }
    }
  }
  // Dublin Core identifiers may include a local article ID before the DOI.
  const doi = [
    ieee?.doi,
    meta("citation_doi"),
    ...Array.from(
      document.querySelectorAll('meta[name="dc.Identifier"], meta[name="DC.Identifier"], meta[name="dc.identifier"]'),
    ).map((m) => m.getAttribute("content")),
    document.querySelector('a[href*="doi.org/10."]')?.getAttribute("href")?.split("doi.org/")[1],
  ].find((value) => /^(?:https?:\/\/(?:dx\.)?doi\.org\/|doi:\s*)?10\.\d{4,9}\/\S+$/i.test((value || "").trim()));
  const candidates = [
    ieee?.pdfPath,
    ...Array.from(
      document.querySelectorAll(
        '#article a[href*="pdfft"], .content-details-actions a[href*="pdfft"], a[href*="pdfft?md5="], #pdfLink',
      ),
    ).map((a) => a.href),
    meta("citation_pdf_url"),
    ...Array.from(document.querySelectorAll("a[href]"))
      .filter((a) =>
        /^(?:(view|download)\s*(full.text\s*)?pdf|article\s+pdf$|pdf(?:\/epub)?$)/i.test(
          (a.textContent || a.getAttribute("aria-label") || "").trim(),
        ),
      )
      .sort((a, b) => {
        const rank = (link) =>
          /^download\s/i.test((link.textContent || link.getAttribute("aria-label") || "").trim()) ? 0 : 1;
        return rank(a) - rank(b);
      })
      .map((a) => a.href),
  ];
  for (const script of document.querySelectorAll('script[type="application/json"]')) {
    try {
      const m = JSON.parse(script.textContent)?.article?.pdfDownload?.urlMetadata;
      if (m?.path && m?.pii && m?.pdfExtension && m?.queryParams?.md5 && m?.queryParams?.pid)
        candidates.push(
          new URL(`/${m.path}/${m.pii}${m.pdfExtension}?${new URLSearchParams(m.queryParams)}`, location.href).href,
        );
    } catch {
      /* unrelated data */
    }
  }
  const signed = candidates.find((value) => {
    try {
      const u = new URL(value);
      return (
        (u.searchParams.has("md5") && u.searchParams.has("pid")) || /(^|\.)sciencedirectassets\.com$/.test(u.hostname)
      );
    } catch {
      return false;
    }
  });
  return {
    articleUrl: location.href,
    ...(includeHtml ? { html: document.documentElement.outerHTML } : {}),
    title: ieee?.title || meta("citation_title") || document.title,
    doi: doi
      ? decodeURIComponent(doi)
          .trim()
          .replace(/^(?:doi:\s*|https?:\/\/(?:dx\.)?doi\.org\/)/i, "")
      : undefined,
    pdfUrl:
      signed ||
      candidates.find((value) => {
        if (!value || value === "#") return false;
        try {
          return new URL(value, location.href).protocol === "https:";
        } catch {
          return false;
        }
      }),
  };
}
async function inspect(tabId, signal, includeHtml = false) {
  signal?.throwIfAborted();
  const { proxyConfig } = await proxySettings();
  let timer;
  let cancel;
  try {
    const deadline = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error("Article tab did not respond")), 5000);
      cancel = () => reject(new Error("Article inspection cancelled"));
      signal?.addEventListener("abort", cancel, { once: true });
    });
    const result = await Promise.race([
      (async () => {
        // Serialized functions run in the tab's isolated world, without worker globals.
        await chrome.scripting.executeScript({
          target: { tabId },
          injectImmediately: true,
          files: ["wengineCipher.js", "connectorCore.js"],
        });
        signal?.throwIfAborted();
        return chrome.scripting.executeScript({
          target: { tabId },
          injectImmediately: true,
          func: readArticle,
          args: [includeHtml, proxyConfig],
        });
      })(),
      deadline,
    ]);
    const article = result[0]?.result;
    if (article?.pdfUrl) article.pdfUrl = CiteMineCore.normalizePdfUrl(article.pdfUrl, article.articleUrl, proxyConfig);
    return article;
  } finally {
    clearTimeout(timer);
    if (cancel) signal?.removeEventListener("abort", cancel);
  }
}
// Prefer direct requests. Failed article/PDF requests can use a new owned page
// and the validated browser-session flow; ScienceDirect starts with that flow.
// Publisher families covered by the previous live acquisition round. This
// list enables routing only; each article still requires university access.
// Publishers that usually need institutional access; retried through the configured institutional proxy.
const PROXY_PUBLISHERS = [
  "nature.com", "wiley.com", "sciencedirect.com", "springer.com",
  "acs.org", "rsc.org", "tandfonline.com", "science.org", "pnas.org",
  "cell.com", "oup.com", "cambridge.org", "bmj.com", "jamanetwork.com",
  "nejm.org", "lww.com", "sagepub.com", "karger.com", "thieme-connect.de",
  "frontiersin.org", "mdpi.com", "plos.org", "elifesciences.org",
  "ieeexplore.ieee.org", "iop.org", "aip.org", "aps.org",
];
function accessUrl(value, proxyOrHost) {
  const u = CiteMineCore.validateRemoteUrl(value);
  const config = CiteMineCore.parseProxyConfig(proxyOrHost);
  if (!config || config.invalid) return u.href;
  const gatewayHostname = config.host.replace(/:\d+$/, "");
  if (u.hostname === gatewayHostname || u.hostname.endsWith("." + gatewayHostname)) return u.href;
  if (PROXY_PUBLISHERS.some((domain) => u.hostname === domain || u.hostname.endsWith("." + domain))) {
    return CiteMineCore.rewriteProxyUrl(u.href, config);
  }
  return u.href;
}
async function tryHtml(task, article, html, signal, report) {
  if (!task.acceptHtml || !html) return false;
  const clean = CiteMineHTML.cleanSnapshot(html);
  const bytes = new TextEncoder().encode(clean);
  if (bytes.length > 8 * 1024 * 1024) return false;
  const hash = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes))).join(",");
  task.checkedHtml ??= new Set();
  if (task.checkedHtml.has(hash)) return false;
  task.checkedHtml.add(hash);
  await report("checking-html");
  const result = await api("/html?id=" + task.id + "&lease=" + task.lease, {
    method: "POST", signal,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "X-CiteMine-Receipt": encodeURIComponent(JSON.stringify({
        articleUrl: article.articleUrl, finalUrl: article.articleUrl,
        doi: article.doi, title: article.title, elapsedMs: Date.now() - task.started,
        proxyHost: task.proxyConfig?.host || task.proxyHost || undefined,
        proxyConfig: task.proxyConfig || undefined,
      })),
    },
    body: bytes,
  });
  return result.accepted === true;
}
async function fetchArticle(task, signal, progress, report) {
  signal.throwIfAborted();
  CiteMineCore.validateRemoteUrl(task.articleUrl);
  const proxy = task.proxyConfig || task.proxyHost;
  // Popup requests already carry the selected page's metadata and PDF URL.
  if (task.pdfUrl && !task.acceptHtml)
    return { article: { ...task, pdfUrl: CiteMineCore.normalizePdfUrl(task.pdfUrl, task.articleUrl, proxy) }, pdf: null };
  const request = async (url) => {
    try {
      return await fetch(url, { credentials: "include", redirect: "follow", signal });
    } catch (error) {
      signal.throwIfAborted();
      throw new Error("Article request to " + new URL(url).hostname + " failed: " + error.message);
    }
  };
  const response = await request(task.articleUrl);
  // Preserve the resolved publisher URL for a later institutional fallback.
  // Do not switch a successful direct response to the proxy preemptively.
  try {
    if (CiteMineCore.isInstitutionalLoginUrl(response.url)) {
      throw new Error("Institutional login required; sign in to your campus proxy in this browser and retry");
    }
    if (!response.ok) throw new Error("Article request returned HTTP " + response.status);
    if (/^application\/pdf/i.test(response.headers.get("content-type") || "")) {
      return { article: { ...task, articleUrl: response.url }, pdf: await readPdf(response, progress) };
    }
    const html = await response.text();
    const article = CiteMineHTML.parseArticle(html, response.url, proxy);
    // Resolve DOI requests against the actual publisher URL, while always rejecting
    // an explicit mismatching DOI supplied by the publisher metadata.
    const expected = { ...task, articleUrl: response.url };
    if (!CiteMineCore.matchesArticle(expected, article)) {
      const error = new Error("Publisher article DOI does not match the requested paper");
      error.identityMismatch = true;
      throw error;
    }
    if (await tryHtml(task, article, html, signal, report)) return { article, htmlAccepted: true };
    article.pdfUrl ??= task.pdfUrl;
    if (!article.pdfUrl)
      throw new Error("No PDF link in the article response; check institutional login or publisher access");
    return { article, pdf: null };
  } catch (error) {
    error.articleUrl = response.url;
    throw error;
  }
}
async function fetchPdf(url, signal, { progress, request, proxyHost, proxyConfig } = {}) {
  const proxy = proxyConfig || proxyHost;
  const initial = CiteMineCore.validateRemoteUrl(url);
  const fetcher = request || ((target) => fetch(target, { credentials: "include", redirect: "follow", signal }));
  let response = await fetcher(url);
  if (CiteMineCore.isInstitutionalLoginUrl(response.url)) {
    throw new Error("Institutional login required; sign in to your campus proxy in this browser and retry");
  }
  const finalReal = CiteMineCore.unproxyUrl(response.url, proxy);
  if (
    response.ok &&
    /text\/html/i.test(response.headers.get("content-type") || "") &&
    finalReal.hostname === "ieeexplore.ieee.org" &&
    finalReal.pathname === "/stamp/stamp.jsp"
  ) {
    const expectedId = initial.searchParams.get("arnumber") || initial.pathname.match(/\/(\d+)\.pdf$/)?.[1];
    const pdfUrl = CiteMineHTML.parseIeeePdfViewer(await response.text(), response.url, expectedId, proxy);
    if (!pdfUrl) throw new Error("IEEE PDF reader did not expose a matching article PDF");
    signal.throwIfAborted();
    response = await fetcher(pdfUrl);
  }
  return readPdf(response, progress);
}
async function readPdf(response, progress) {
  progress?.();
  if (!response.ok) throw new Error("Publisher returned HTTP " + response.status);
  if (Number(response.headers.get("content-length")) > 104857600) throw new Error("PDF exceeds 100 MB");
  const reader = response.body.getReader();
  const chunks = [];
  let size = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      progress?.();
      size += value.length;
      if (size > 104857600) {
        await reader.cancel();
        throw new Error("PDF exceeds 100 MB");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const blob = new Blob(chunks, { type: "application/pdf" });
  if ((await blob.slice(0, 5).text()) !== "%PDF-") {
    const url = new URL(response.url);
    const preview = await blob.slice(0, 4096).text();
    const title = preview.match(/<title[^>]*>([^<]*)<\/title>/i)?.[1]?.slice(0, 120) || "untitled";
    throw new Error(
      `Publisher returned non-PDF content (${response.headers.get("content-type")}; ${size} bytes; ${url.hostname}${url.pathname}; ${title})`,
    );
  }
  return { blob, finalUrl: response.url };
}
// Bound each request attempt so an unresponsive direct request cannot consume
// the entire task deadline before the authenticated browser fallback can run.
async function networkAttempt(operation, parentSignal, timeoutMs = 20000) {
  parentSignal.throwIfAborted();
  const controller = new AbortController();
  const cancel = () => controller.abort(parentSignal.reason);
  parentSignal.addEventListener("abort", cancel, { once: true });
  let timer;
  const progress = () => {
    clearTimeout(timer);
    timer = setTimeout(
      () => controller.abort(new Error("Publisher request had no response for " + timeoutMs / 1000 + " seconds")),
      timeoutMs,
    );
  };
  progress();
  try {
    return await operation(controller.signal, progress);
  } finally {
    clearTimeout(timer);
    parentSignal.removeEventListener("abort", cancel);
  }
}
// Whether the proxy would serve this URL: no proxy configured, or a host it does not cover, or an
// address already on the proxy, leave it unchanged.
const proxyApplies = (url, proxyOrHost) => new URL(accessUrl(url, proxyOrHost)).href !== new URL(url).href;
const isScienceDirect = (url, proxyOrHost) =>
  /(^|\.)sciencedirect\.com$/.test(CiteMineCore.unproxyUrl(url, proxyOrHost).hostname);
// A plain request for the article page and its PDF, with no browser page opened. A failure carries
// the publisher's resolved `articleUrl` so a proxy fallback starts from the right address.
async function directAcquire(task, signal, report) {
  let resolvedUrl = task.articleUrl;
  try {
    const acquired = await networkAttempt(
      (attemptSignal, progress) => fetchArticle(task, attemptSignal, progress, report),
      signal,
    );
    resolvedUrl = acquired.article.articleUrl;
    if (acquired.pdf || acquired.htmlAccepted) return acquired;
    await report("fetching-pdf");
    try {
      acquired.pdf = await networkAttempt(
        (attemptSignal, progress) =>
          fetchPdf(acquired.article.pdfUrl, attemptSignal, {
            progress,
            proxyConfig: task.proxyConfig,
            proxyHost: task.proxyHost,
          }),
        signal,
      );
    } catch (error) {
      signal.throwIfAborted();
      // Retry with scoped Referer and browser-only session cookies before
      // spending time opening a page. No cookie values leave the extension.
      acquired.pdf = await networkAttempt(
        async (attemptSignal, progress) =>
          fetchPdf(acquired.article.pdfUrl, attemptSignal, {
            progress,
            proxyConfig: task.proxyConfig,
            proxyHost: task.proxyHost,
            request: (url) => CiteMinePublisherSession.sessionFetch(url, attemptSignal, acquired.article.articleUrl),
          }),
        signal,
      );
    }
    return acquired;
  } catch (error) {
    error.articleUrl ||= resolvedUrl;
    throw error;
  }
}
async function acquireAtUrl(task, signal, report) {
  if (isScienceDirect(task.articleUrl, task.proxyConfig || task.proxyHost)) {
    return CiteMinePublisherSession.acquire(task, signal, report);
  }
  let directError;
  try {
    return await directAcquire(task, signal, report);
  } catch (error) {
    signal.throwIfAborted();
    if (error.identityMismatch) throw error;
    directError = error;
  }
  try {
    return await CiteMinePublisherSession.acquire(task, signal, report);
  } catch (error) {
    signal.throwIfAborted();
    const failure = new Error(`Direct request: ${directError.message}; browser session: ${error.message}`);
    failure.articleUrl = directError.articleUrl || task.articleUrl;
    failure.identityMismatch = error.identityMismatch;
    throw failure;
  }
}
async function acquirePaper(task, signal, report) {
  const proxy = task.proxyConfig || task.proxyHost;
  // With a proxy configured, a failed direct request goes to the proxy before any browser page is
  // opened: opening the article and then a verification window waits for a person, which an
  // unattended run does not have and an institution without direct sign-in cannot satisfy. The
  // browser session on the publisher's own site stays as the last resort. ScienceDirect keeps its
  // session-first route, and an explicit proxy URL is honored as supplied (it must not nest).
  if (isScienceDirect(task.articleUrl, proxy) || !proxyApplies(task.articleUrl, proxy)) {
    return acquireDirectThenProxy(task, signal, report);
  }
  let directError;
  try {
    return await directAcquire(task, signal, report);
  } catch (error) {
    signal.throwIfAborted();
    if (error.identityMismatch) throw error;
    directError = error;
  }
  const originalUrl = directError.articleUrl || task.articleUrl;
  if (!proxyApplies(originalUrl, proxy)) {
    // The resolved publisher is not one the proxy serves; only the browser session is left.
    try {
      return await CiteMinePublisherSession.acquire(task, signal, report);
    } catch (error) {
      signal.throwIfAborted();
      throw new Error(`Direct request: ${directError.message}; browser session: ${error.message}`);
    }
  }
  await report("proxy-fallback");
  try {
    return await acquireAtUrl(
      { ...task, articleUrl: accessUrl(originalUrl, proxy), pdfUrl: undefined },
      signal,
      report,
    );
  } catch (proxyError) {
    signal.throwIfAborted();
    if (proxyError.identityMismatch) throw proxyError;
    try {
      return await CiteMinePublisherSession.acquire(task, signal, report);
    } catch (sessionError) {
      signal.throwIfAborted();
      throw new Error(
        `Direct request: ${directError.message}; proxy fallback: ${proxyError.message}; browser session: ${sessionError.message}`,
      );
    }
  }
}
// The earlier order, kept for ScienceDirect and for tasks the proxy does not apply to: the direct and
// session routes run first, and the proxy is tried after they fail.
async function acquireDirectThenProxy(task, signal, report) {
  const proxy = task.proxyConfig || task.proxyHost;
  try {
    return await acquireAtUrl(task, signal, report);
  } catch (error) {
    signal.throwIfAborted();
    if (error.identityMismatch) throw error;
    const originalUrl = error.articleUrl || task.articleUrl;
    // Explicit proxy input is honored as supplied; it must not loop or nest.
    if (!proxyApplies(originalUrl, proxy)) throw error;
    await report("proxy-fallback");
    try {
      return await acquireAtUrl(
        { ...task, articleUrl: accessUrl(originalUrl, proxy), pdfUrl: undefined },
        signal,
        report,
      );
    } catch (proxyError) {
      signal.throwIfAborted();
      throw new Error(`Publisher access: ${error.message}; proxy fallback: ${proxyError.message}`);
    }
  }
}

async function processTask(task) {
  const started = Date.now(),
    controller = new AbortController();
  task.started = started;
  // Beside other running tasks, the article tab opens behind the user's page instead of in front of it.
  task.background = runningTasks > 0;
  runningTasks++;
  const timeout = setTimeout(() => controller.abort(), Math.max(1, task.deadline - Date.now()));
  const pulse = setInterval(
    () =>
      post("/heartbeat", { id: task.id, lease: task.lease })
        .then((r) => {
          if (!r.active) controller.abort();
        })
        .catch(() => controller.abort()),
    10000,
  );
  const report = (phase) => post("/heartbeat", { id: task.id, lease: task.lease, phase });
  try {
    // One validated settings snapshot per task; an invalid saved value means no proxy fallback.
    const proxy = await proxySettings();
    task.proxyConfig = proxy.proxyConfig;
    task.proxyHost = proxy.proxyHost;
    await report("finding-article");
    // Manual save may use its explicitly selected page; automated jobs own new pages.
    if (task.acceptHtml && task.tabId != null) {
      const article = await inspect(task.tabId, controller.signal, true).catch(() => {
        controller.signal.throwIfAborted();
        return null;
      });
      if (article && CiteMineCore.matchesArticle(task, article) &&
          await tryHtml(task, article, article.html, controller.signal, report)) return;
    }
    const acquired = await acquirePaper(task, controller.signal, report);
    if (acquired.htmlAccepted) return;
    const { article } = acquired;
    let pdf = acquired.pdf;
    if (!pdf) {
      await report("fetching-pdf");
      pdf = await fetchPdf(article.pdfUrl, controller.signal, {
        proxyConfig: task.proxyConfig,
        proxyHost: task.proxyHost,
      });
    }
    await report("uploading-pdf");
    await api("/upload?id=" + task.id + "&lease=" + task.lease, {
      method: "POST",
      signal: controller.signal,
      headers: {
        "Content-Type": "application/pdf",
        "X-CiteMine-Receipt": encodeURIComponent(
          JSON.stringify({
            ...article,
            finalUrl: pdf.finalUrl,
            elapsedMs: Date.now() - started,
            proxyHost: task.proxyConfig?.host || task.proxyHost || undefined,
            proxyConfig: task.proxyConfig || undefined,
          }),
        ),
      },
      body: pdf.blob,
    });
  } catch (error) {
    await post("/failure", { id: task.id, lease: task.lease, error: error.message || String(error) }).catch(() => {});
  } finally {
    runningTasks--;
    clearTimeout(timeout);
    clearInterval(pulse);
  }
}
async function worker() {
  try {
    while (canConnect(await config())) {
      const { task } = await post("/next", {});
      if (task) await processTask(task);
    }
  } catch (error) {
    await chrome.storage.local.set({ connectionError: error.message });
  } finally {
    workers--;
  }
}
async function poll() {
  if (!canConnect(await config())) return;
  while (workers < MAX_WORKERS) {
    workers++;
    void worker();
  }
}
chrome.alarms.create("citemine-connect", { periodInMinutes: 0.5 });
const resume = () => { void poll(); void CiteMineSaveFeedback.watch(); };
chrome.alarms.onAlarm.addListener(resume);
chrome.runtime.onStartup.addListener(resume);
chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (sender.id !== chrome.runtime.id || message.type === "attachment-monitor-loaded") return;
  (async () => {
    switch (message.type) {
      case "save-proxy": {
        const raw = message.proxyConfig !== undefined ? message.proxyConfig : message.proxyHost;
        const proxyConfig = CiteMineCore.normalizeProxyConfig(raw);
        const proxyHost = proxyConfig ? proxyConfig.host : "";
        await chrome.storage.local.set({ proxyConfig });
        await chrome.storage.local.remove("proxyHost");
        return { proxyConfig, proxyHost };
      }
      case "proxy-settings":
        return proxySettings();
      case "pair": {
        const server = CiteMineCore.normalizeServerUrl(message.server);
        const code = String(message.code ?? "").trim();
        const prev = await config();
        if (!code) {
          if (!CiteMineCore.isLocalServerUrl(server)) {
            throw new Error("连接远程服务需要填写配对码");
          }
          await chrome.storage.local.set({ server });
          await chrome.storage.local.remove("token");
          void poll();
          return { ok: true, server };
        }
        await chrome.storage.local.set({ server });
        if (prev.server !== server) await chrome.storage.local.remove("token");
        const paired = await post("/pair", { code });
        await chrome.storage.local.set({ token: paired.token });
        void poll();
        return { ok: true, server };
      }
      case "status":
        if (!canConnect(await config())) return { paired: false, connected: false };
        void poll();
        return api("/status");
      case "preview":
        return inspect(message.tabId);
      case "libraries":
        return api("/libraries");
      case "job":
        return api("/jobs/" + encodeURIComponent(message.id));
      case "cancel":
        return post("/jobs/" + encodeURIComponent(message.id) + "/cancel", {});
      case "save": {
        void CiteMineSaveFeedback.publish({ id: "preparing", tabId: message.tabId,
          badge: "…", label: "正在准备保存…", detail: "正在读取论文信息并提交任务。" });
        try {
        const article = await inspect(message.tabId);
        CiteMineCore.validateRemoteUrl(article.articleUrl);
        const job = await post("/request", {
          ...article,
          tabId: message.tabId,
          libraryId: message.libraryId,
        });
        await chrome.storage.local.set({ lastJob: job.id });
        await CiteMineSaveFeedback.start(job, message.tabId);
        void poll();
        return job;
        } catch (error) {
          await CiteMineSaveFeedback.publish({ id: "prepare-failed", tabId: message.tabId,
            badge: "!", tone: "error", label: "未能开始保存", detail: error.message });
          throw error;
        }
      }
      default:
        throw new Error("Unknown message");
    }
  })().then(
    (value) => reply({ value }),
    (error) => reply({ error: error.message, status: error.status }),
  );
  return true;
});
resume();
