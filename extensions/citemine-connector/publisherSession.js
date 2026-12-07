// Restored from the validated Zotero-derived PoC. See COPYING / THIRD_PARTY.md.
// Each acquisition owns its new page/window; existing user tabs are never searched.
const CiteMinePublisherSession = (() => {
  let nextRuleId = 50000;
  const monitorUrl = () => chrome.runtime.getURL("attachmentMonitor.html");
  const pause = (ms, signal) =>
    new Promise((resolve, reject) => {
      const finish = () => {
        signal?.removeEventListener("abort", cancel);
        resolve();
      };
      const timer = setTimeout(finish, ms);
      const cancel = () => {
        clearTimeout(timer);
        signal?.removeEventListener("abort", cancel);
        reject(signal.reason);
      };
      signal?.addEventListener("abort", cancel, { once: true });
      if (signal?.aborted) cancel();
    });
  async function bounded(operation, ms, signal) {
    signal?.throwIfAborted();
    let timer, cancel;
    try {
      return await Promise.race([
        operation(),
        new Promise((_, reject) => {
          timer = setTimeout(() => reject(new Error("Publisher page did not respond")), ms);
          cancel = () => reject(signal.reason);
          signal?.addEventListener("abort", cancel, { once: true });
          if (signal?.aborted) cancel();
        }),
      ]);
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener("abort", cancel);
    }
  }
  function authenticatedPdf(url) {
    try {
      const u = new URL(url);
      if (/(^|\.)sciencedirectassets\.com$/.test(u.hostname)) return true;
      return u.searchParams.has("md5") && u.searchParams.has("pid");
    } catch {
      return false;
    }
  }
  async function articlePage(task, signal, report) {
    await report("opening-article");
    const tab = await chrome.tabs.create({ url: task.articleUrl, active: task.background !== true });
    const close = () => chrome.tabs.remove(tab.id).catch(() => {});
    try {
      await report("waiting-authenticated-link");
      const proxy = task.proxyConfig || task.proxyHost;
      const deadline = Math.min(task.deadline, Date.now() + 120000);
      let sawInstitutionalLogin = false;
      while (Date.now() < deadline) {
        signal.throwIfAborted();
        let article;
        try {
          article = await bounded(() => inspect(tab.id, signal, task.acceptHtml === true), 5000, signal);
        } catch {
          signal.throwIfAborted();
        }
        if (article?.articleUrl && CiteMineCore.isInstitutionalLoginUrl(article.articleUrl)) {
          sawInstitutionalLogin = true;
        }
        if (article?.doi && task.doi && !CiteMineCore.matchesArticle(task, article)) {
          throw new Error("Rendered publisher article DOI does not match the requested paper");
        }
        if (article && CiteMineCore.matchesArticle(task, article) &&
            await tryHtml(task, article, article.html, signal, report)) {
          return { tab, article, close, htmlAccepted: true };
        }
        if (article) delete article.html;
        if (
          article &&
          CiteMineCore.matchesArticle(task, article) &&
          article.pdfUrl &&
          (!/(^|\.)sciencedirect\.com$/.test(CiteMineCore.unproxyUrl(article.articleUrl, proxy).hostname) ||
            authenticatedPdf(article.pdfUrl))
        ) {
          return { tab, article, close };
        }
        await pause(1000, signal);
      }
      throw new Error(
        sawInstitutionalLogin
          ? "Institutional login required; sign in to your campus proxy in the opened tab and retry"
          : "No authenticated PDF link appeared; complete login or verification in the publisher page and retry",
      );
    } catch (error) {
      await close();
      throw error;
    }
  }
  // The original SW fetch augmented partitioned cookies through a temporary DNR
  // rule. Do not inject headers into navigation requests or export cookie values.
  async function sessionFetch(url, signal, articleUrl) {
    CiteMineCore.validateRemoteUrl(url);
    const cookies = await chrome.cookies.getAll({ url, partitionKey: {} });
    // Zotero's HTTP layer also includes the clearance cookie when it is not
    // partitioned; Chromium may withhold it from extension-origin requests.
    const partitioned = cookies.filter((c) => c.partitionKey || c.name === "cf_clearance");
    const requestHeaders = [];
    if (partitioned.length)
      requestHeaders.push({
        header: "cookie",
        operation: "append",
        value: partitioned.map((c) => `${c.name}=${c.value}`).join("; "),
      });
    if (articleUrl) {
      const source = CiteMineCore.validateRemoteUrl(articleUrl);
      requestHeaders.push({
        header: "referer",
        operation: "set",
        value: source.origin === new URL(url).origin ? source.href : source.origin + "/",
      });
    }
    const ruleId = nextRuleId++;
    let installed = false;
    try {
      if (requestHeaders.length) {
        // `host` keeps a non-default port, e.g. a self-hosted EZproxy on :2443.
        const host = new URL(url).host.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        await chrome.declarativeNetRequest.updateSessionRules({
          removeRuleIds: [ruleId],
          addRules: [
            {
              id: ruleId,
              priority: 1,
              action: {
                type: "modifyHeaders",
                requestHeaders,
              },
              condition: {
                resourceTypes: ["xmlhttprequest"],
                initiatorDomains: [chrome.runtime.id],
                regexFilter: `^https://${host}/`,
              },
            },
          ],
        });
        installed = true;
      }
      signal?.throwIfAborted();
      return await fetch(url, { credentials: "include", redirect: "follow", cache: "no-store", signal });
    } finally {
      if (installed) await chrome.declarativeNetRequest.updateSessionRules({ removeRuleIds: [ruleId] });
    }
  }
  // One verification window at a time: a person can only answer one, and each takes the focus. A
  // waiter that is cancelled leaves at once, yet the next one still waits for the window in front.
  let windowTail = Promise.resolve();
  async function verifiedWindow(url, signal) {
    const previous = windowTail;
    let release;
    const mine = new Promise((resolve) => { release = resolve; });
    windowTail = Promise.all([previous, mine]);
    let cancelWait;
    try {
      await Promise.race([
        previous,
        new Promise((_, reject) => {
          cancelWait = () => reject(signal.reason);
          if (signal.aborted) cancelWait();
          else signal.addEventListener("abort", cancelWait, { once: true });
        }),
      ]);
      return await openVerifiedWindow(url, signal);
    } finally {
      signal.removeEventListener("abort", cancelWait);
      release();
    }
  }
  async function openVerifiedWindow(url, signal) {
    CiteMineCore.validateRemoteUrl(url);
    // Register listeners and DNR before navigating the monitor, avoiding the old
    // initial-message race. The publisher then runs its normal browser flow.
    const win = await chrome.windows.create({ url: "about:blank", type: "popup", width: 1000, height: 800 });
    const tabId = win.tabs[0].id,
      ruleId = nextRuleId++;
    let timer, listener, removed, cancel;
    let settle, fail;
    const completion = new Promise((resolve, reject) => {
      settle = resolve;
      fail = reject;
    });
    // Attach rejection handling before asynchronous browser API setup.
    completion.catch(() => {});
    let redirected = false;
    try {
      listener = (message, sender) => {
        if (sender.id !== chrome.runtime.id || sender.tab?.id !== tabId || message.type !== "attachment-monitor-loaded")
          return;
        if (message.success) {
          try {
            CiteMineCore.validateRemoteUrl(message.success);
            settle(message.success);
          } catch (error) {
            fail(error);
          }
        } else if (!redirected) {
          redirected = true;
          chrome.tabs.sendMessage(tabId, { type: "redirect-attachment-monitor", url }).catch(fail);
        } else fail(new Error("Publisher verification returned without a PDF"));
      };
      removed = (id) => {
        if (id === tabId) fail(new Error("Publisher verification window was closed"));
      };
      cancel = () => fail(signal.reason);
      chrome.runtime.onMessage.addListener(listener);
      chrome.tabs.onRemoved.addListener(removed);
      signal.addEventListener("abort", cancel, { once: true });
      timer = setTimeout(() => fail(new Error("Publisher verification timed out")), 60000);
      await chrome.declarativeNetRequest.updateSessionRules({
        removeRuleIds: [ruleId],
        addRules: [
          {
            id: ruleId,
            action: { type: "redirect", redirect: { regexSubstitution: monitorUrl() + "#success=\\0" } },
            condition: {
              resourceTypes: ["main_frame", "sub_frame"],
              regexFilter: ".*",
              tabIds: [tabId],
              responseHeaders: [
                // Capture a PDF MIME response, not an arbitrary attachment.
                { header: "content-type", values: ["application/pdf*", "application/epub+zip*"] },
              ],
            },
          },
        ],
      });
      signal.throwIfAborted();
      await chrome.tabs.update(tabId, { url: monitorUrl() });
      return await completion;
    } finally {
      clearTimeout(timer);
      if (listener) chrome.runtime.onMessage.removeListener(listener);
      if (removed) chrome.tabs.onRemoved.removeListener(removed);
      signal.removeEventListener("abort", cancel);
      await chrome.declarativeNetRequest.updateSessionRules({ removeRuleIds: [ruleId] }).catch(() => {});
      await chrome.windows.remove(win.id).catch(() => {});
    }
  }
  async function acquire(task, signal, report) {
    const owned = await articlePage(task, signal, report);
    try {
      if (owned.htmlAccepted) return { article: owned.article, htmlAccepted: true };
      await report("fetching-pdf");
      let pdf;
      try {
        pdf = await networkAttempt(async (attemptSignal, progress) => fetchPdf(owned.article.pdfUrl, attemptSignal, { progress, proxyConfig: task.proxyConfig, proxyHost: task.proxyHost, request: (url) => sessionFetch(url, attemptSignal, owned.article.articleUrl) }), signal);
      } catch (error) {
        signal.throwIfAborted();
        await report("visible-window-fallback");
        // The validated handoff records the hidden iframe as always timing out;
        // it explicitly permits skipping that failed branch and using the popup.
        const finalUrl = await verifiedWindow(owned.article.pdfUrl, signal);
        await report("fetching-pdf");
        try {
          pdf = await networkAttempt(async (attemptSignal, progress) => fetchPdf(finalUrl, attemptSignal, { progress, proxyConfig: task.proxyConfig, proxyHost: task.proxyHost, request: (url) => sessionFetch(url, attemptSignal, owned.article.articleUrl) }), signal, 30000);
        } catch (error) {
          const target = new URL(finalUrl);
          throw new Error(`${error.message}; captured PDF location: ${target.hostname}${target.pathname}`);
        }
      }
      return { article: owned.article, pdf };
    } finally {
      await owned.close();
    }
  }
  return { acquire, articlePage, sessionFetch, verifiedWindow, authenticatedPdf };
})();
