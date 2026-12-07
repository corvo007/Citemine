// Shared offline harness: runs the manifest's service worker in a VM with mocked browser APIs.
import { readFileSync } from "node:fs";
import vm from "node:vm";

export function worker(fetcher, saved = {}) {
  const forbidden = () => {
    throw new Error("Automatic acquisition touched a browser tab/window");
  };
  const context = vm.createContext({
    URL,
    URLSearchParams,
    AbortController,
    Blob,
    TextEncoder,
    crypto,
    console,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    fetch(url, init) {
      if (typeof url === "string" && url.endsWith("/api/browser-connector/next")) {
        return Promise.reject(new Error("worker poll disabled in offline harness"));
      }
      return fetcher(url, init);
    },
    importScripts(...files) {
      for (const file of files)
        vm.runInContext(readFileSync("extensions/citemine-connector/" + file, "utf8"), context);
    },
    chrome: {
      runtime: { id: "test-extension", onStartup: { addListener() {} }, onMessage: { addListener(handler) { context.onMessage = handler; } } },
      alarms: { create() {}, onAlarm: { addListener() {} } },
      storage: {
        local: {
          get: async () => saved,
          set: async (value) => Object.assign(saved, value),
          remove: async (keys) => {
            for (const k of Array.isArray(keys) ? keys : [keys]) delete saved[k];
          },
        },
      },
      tabs: { query: forbidden, create: forbidden, get: forbidden },
      windows: { create: forbidden },
      scripting: { executeScript: forbidden },
    },
  });
  const manifest = JSON.parse(readFileSync("extensions/citemine-connector/manifest.json", "utf8"));
  vm.runInContext(readFileSync("extensions/citemine-connector/" + manifest.background.service_worker, "utf8"), context);
  context.CiteMinePublisherSession = vm.runInContext("CiteMinePublisherSession", context);
  return context;
}
export const canonical = "https://www.nature.com/articles/target";
export const proxy = "https://www-nature-com.example-u.idm.oclc.org/articles/target";
export const task = { articleUrl: "https://doi.org/10.1038/target", doi: "10.1038/target", title: "Target article" };
export function response(body, url, headers = {}) {
  const result = new Response(body, { headers });
  Object.defineProperty(result, "url", { value: url });
  return result;
}
export const html = `<meta content="10.1038/target" name="citation_doi"><meta name="citation_pdf_url" content="/articles/target.pdf?x=1&amp;y=2"><meta name="citation_title" content="Target article">`;
