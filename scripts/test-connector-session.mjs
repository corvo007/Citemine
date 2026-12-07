import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import vm from "node:vm";
const articleUrl = "https://www.sciencedirect.com/science/article/pii/S0960894X18302804";
const signed = articleUrl + "/pdfft?md5=test-signature&pid=paper.pdf";
const asset = "https://pdf.sciencedirectassets.com/test/main.pdf";
function worker(options = {}) {
  const events = [],
    rules = new Map(),
    listeners = new Set(),
    removedListeners = new Set();
  const emit = (message) => {
    for (const listener of listeners) listener(message, { id: "test-extension", tab: { id: 200 } });
  };
  const chrome = {
    runtime: {
      id: "test-extension",
      getURL: (p) => "chrome-extension://test-extension/" + p,
      onMessage: { addListener: (f) => listeners.add(f), removeListener: (f) => listeners.delete(f) },
      onStartup: { addListener() {} },
    },
    alarms: { create() {}, onAlarm: { addListener() {} } },
    storage: { local: { get: async () => ({}), set: async () => {} } },
    cookies: {
      getAll: async (args) => {
        events.push(["cookies", args.url]);
        return [
          { name: "partitioned", value: "secret-fixture", partitionKey: {} },
          { name: "regular", value: "browser-sends-this" },
          { name: "cf_clearance", value: "clearance-fixture" },
        ];
      },
    },
    declarativeNetRequest: {
      updateSessionRules: async ({ removeRuleIds = [], addRules = [] }) => {
        for (const id of removeRuleIds) rules.delete(id);
        for (const rule of addRules) {
          rules.set(rule.id, rule);
          events.push(["rule", rule]);
        }
      },
    },
    scripting: {
      executeScript: async ({ target }) => {
        assert.equal(target.tabId, 100);
        if (options.abortOnInspect) options.abortOnInspect();
        return [
          {
            result: {
              articleUrl,
              doi: "10.1016/j.bmcl.2018.03.075",
              title: "Paper",
              pdfUrl: options.unsigned ? articleUrl + "/pdfft?download=true" : signed,
            },
          },
        ];
      },
    },
    tabs: {
      query: () => {
        throw new Error("Existing tabs must never be enumerated");
      },
      create: async (o) => {
        events.push(["create-tab", o]);
        return { id: 100 };
      },
      remove: async (id) => events.push(["remove-tab", id]),
      onRemoved: { addListener: (f) => removedListeners.add(f), removeListener: (f) => removedListeners.delete(f) },
      update: async (id, o) => {
        assert.equal(id, 200);
        assert.ok([...rules.values()].some((r) => r.action.type === "redirect"));
        events.push(["monitor-navigation", o.url]);
        queueMicrotask(() => emit({ type: "attachment-monitor-loaded", success: false }));
      },
      sendMessage: async (id, message) => {
        assert.equal(id, 200);
        assert.equal(message.url, signed);
        queueMicrotask(() => {
          if (options.closeWindow) for (const f of removedListeners) f(200);
          else emit({ type: "attachment-monitor-loaded", success: asset });
        });
      },
    },
    windows: {
      create: async (o) => {
        events.push(["create-window", o]);
        return { id: 20, tabs: [{ id: 200 }] };
      },
      remove: async (id) => events.push(["remove-window", id]),
    },
  };
  const ctx = vm.createContext({
    CiteMineSaveFeedback: { watch() {} },
    chrome,
    URL,
    URLSearchParams,
    AbortController,
    Blob,
    console,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    queueMicrotask,
    importScripts() {},
    fetch: async (url, init) => {
      if (typeof url === "string" && url.endsWith("/api/browser-connector/next")) {
        throw new Error("worker poll disabled in offline harness");
      }
      events.push(["fetch", url]);
      assert.equal(init.credentials, "include");
      if (url === asset && options.failFinal) throw new Error("Final asset failed");
      const r = new Response(url === asset ? "%PDF-real-fixture" : "<html>Publisher verification</html>", {
        headers: { "content-type": url === asset ? "application/pdf" : "text/html" },
      });
      Object.defineProperty(r, "url", { value: url });
      return r;
    },
  });
  for (const file of ["wengineCipher.js", "connectorCore.js", "htmlParser.js", "publisherSession.js", "background.js"])
    vm.runInContext(readFileSync("extensions/citemine-connector/" + file, "utf8"), ctx);
  ctx.task = { articleUrl, doi: "10.1016/j.bmcl.2018.03.075", deadline: Date.now() + 240000 };
  ctx.signal = options.signal || new AbortController().signal;
  ctx.report = async (phase) => events.push(["phase", phase]);
  return {
    ctx,
    events,
    rules,
    listeners,
    removedListeners,
    run: () => vm.runInContext("CiteMinePublisherSession.acquire(task,signal,report)", ctx),
  };
}
test("restored flow: new page → authenticated URL → HTML → visible monitor → asset PDF; no existing tabs", async () => {
  const w = worker();
  const result = await w.run();
  assert.equal(await result.pdf.blob.text(), "%PDF-real-fixture");
  assert.equal(result.pdf.finalUrl, asset);
  assert.deepEqual(
    w.events.filter((e) => e[0] === "fetch").map((e) => e[1]),
    [signed, asset],
  );
  const headerRules = w.events.filter((e) => e[0] === "rule" && e[1].action.type === "modifyHeaders").map((e) => e[1]);
  assert.equal(headerRules.length, 2);
  for (const rule of headerRules) {
    assert.equal(rule.condition.resourceTypes.join(","), "xmlhttprequest");
    assert.equal(rule.condition.initiatorDomains.join(","), "test-extension");
    assert.equal(rule.action.requestHeaders[0].operation, "append");
    assert.equal(rule.action.requestHeaders[0].value, "partitioned=secret-fixture; cf_clearance=clearance-fixture");
    assert.equal(rule.action.requestHeaders[1].header, "referer");
    assert.equal(
      rule.action.requestHeaders[1].value,
      rule === headerRules[0] ? articleUrl : "https://www.sciencedirect.com/",
    );
  }
  assert.match(headerRules[0].condition.regexFilter, /sciencedirect/);
  const redirectRule = w.events.find((e) => e[0] === "rule" && e[1].action.type === "redirect")[1];
  assert.equal(redirectRule.condition.responseHeaders.length, 1);
  assert.equal(redirectRule.condition.responseHeaders[0].header, "content-type");
  assert.equal(w.rules.size, 0);
  assert.ok(w.events.some((e) => e[0] === "remove-tab" && e[1] === 100));
  assert.ok(w.events.some((e) => e[0] === "remove-window" && e[1] === 20));
  assert.equal(w.removedListeners.size, 0);
});
test("unsigned pdfft links are not fetched; cancellation closes only the task page", async () => {
  const controller = new AbortController();
  const w = worker({ unsigned: true, signal: controller.signal, abortOnInspect: () => controller.abort() });
  await assert.rejects(w.run(), /abort/i);
  assert.equal(
    w.events.some((e) => e[0] === "fetch"),
    false,
  );
  assert.ok(w.events.some((e) => e[0] === "remove-tab" && e[1] === 100));
});
test("asset failure cleans up header/redirect rules and both owned windows", async () => {
  const w = worker({ failFinal: true });
  await assert.rejects(w.run(), /Final asset failed/);
  assert.equal(w.rules.size, 0);
  assert.ok(w.events.some((e) => e[0] === "remove-tab"));
  assert.ok(w.events.some((e) => e[0] === "remove-window"));
});
test("closing the verification window fails the task and removes listeners/rules", async () => {
  const w = worker({ closeWindow: true });
  await assert.rejects(w.run(), /was closed/);
  assert.equal(w.rules.size, 0);
  assert.equal(w.removedListeners.size, 0);
});


test("a stalled session fetch still reaches the verification window and cleans its rules", async () => {
  const w=worker();
  const originalFetch=w.ctx.fetch;
  w.ctx.fetch=(url,init)=>url===asset ? originalFetch(url,init) : new Promise((_resolve,reject)=>{
    init.signal.addEventListener('abort',()=>reject(init.signal.reason),{once:true});
  });
  w.ctx.setTimeout=(fn,ms)=>setTimeout(fn,ms===20000?5:ms);
  const result=await w.run();
  assert.equal(await result.pdf.blob.text(),'%PDF-real-fixture');
  assert.equal(w.rules.size,0);assert.equal(w.listeners.size,1);
});
