import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import vm from "node:vm";
import { JSDOM } from "jsdom";
import { worker, response, canonical, proxy, task, html } from "./connector-test-worker.mjs";

test("proxy host input is normalized; a port is allowed, paths and private hosts are rejected", () => {
  const core = worker(() => assert.fail("normalizing must not fetch")).CiteMineCore;
  assert.equal(core.normalizeProxyHost(" HTTPS://Example-U.idm.oclc.org/ "), "example-u.idm.oclc.org");
  assert.equal(core.normalizeProxyHost(" "), "");
  // Self-hosted EZproxy may listen on its own HTTPS port; the default port is dropped.
  assert.equal(core.normalizeProxyHost("https://EZproxy.Example.edu:2443/"), "ezproxy.example.edu:2443");
  assert.equal(core.normalizeProxyHost("ezproxy.example.edu:443"), "ezproxy.example.edu");
  for (const invalid of ["https://", "http://proxy.example.edu", "proxy.example.edu/login?qurl=x", "user@proxy.example.edu", "proxy.example.edu:", "proxy.example.edu:0", "proxy.example.edu:65536", "127.0.0.1", "proxy.local", "proxy.localhost", "bad..example.edu"]) {
    assert.throws(() => core.normalizeProxyHost(invalid));
    assert.equal(core.parseProxyHost(invalid), null);
  }
});

test("proxy settings persist normalized input, preserve pairing settings, reject invalid input and clear", async () => {
  const saved = { server: "http://127.0.0.1:3000" };
  const context = worker(() => assert.fail("saving settings must not fetch"), saved);
  const send = (proxyHost) => new Promise((reply) => context.onMessage({ type: "save-proxy", proxyHost }, { id: "test-extension" }, reply));
  assert.equal((await send(" HTTPS://Another-School.idm.oclc.org/ ")).value.proxyHost, "another-school.idm.oclc.org");
  assert.deepEqual({ ...saved.proxyConfig }, { kind: "ezproxy", host: "another-school.idm.oclc.org" });
  assert.equal(saved.proxyHost, undefined);
  assert.equal(saved.server, "http://127.0.0.1:3000");
  assert.ok((await send("https://proxy.example.edu/login?url=x")).error);
  assert.deepEqual({ ...saved.proxyConfig }, { kind: "ezproxy", host: "another-school.idm.oclc.org" });
  assert.equal((await send(" ")).value.proxyHost, "");
  assert.equal(saved.proxyConfig, null);
});

async function openPopup(context) {
  const dom = new JSDOM(readFileSync("extensions/citemine-connector/popup.html", "utf8"), { runScripts: "outside-only" });
  dom.window.chrome = { storage: { local: context.chrome.storage.local },
    runtime: { getManifest: () => JSON.parse(readFileSync("extensions/citemine-connector/manifest.json", "utf8")), sendMessage: (message) => new Promise((reply) => context.onMessage(message, { id: "test-extension" }, reply)) },
    tabs: { query: async () => [{ id: 77, url: "about:blank", title: "Blank" }] } };
  dom.window.setInterval = () => 0;
  dom.window.eval(readFileSync("extensions/citemine-connector/proxyPresets.js", "utf8"));
  dom.window.eval(readFileSync("extensions/citemine-connector/popup.js", "utf8"));
  await new Promise((resolve) => setImmediate(resolve));
  return dom;
}

test("popup saves institutional settings independently of pairing and restores them on reopen", async () => {
  const saved = { proxyHost: "example-u.idm.oclc.org" };
  const context = worker(() => assert.fail("unpaired popup must not fetch"), saved);
  const open = () => openPopup(context);
  const dom = await open(), $ = (id) => dom.window.document.getElementById(id);
  try {
    assert.equal($("proxyHost").value, "example-u.idm.oclc.org");
    const submit = () => $("proxy-settings").onsubmit({ preventDefault() {} });
    $("proxyHost").value = " HTTPS://Another-School.idm.oclc.org/ ";
    await submit();
    assert.deepEqual({ ...saved.proxyConfig }, { kind: "ezproxy", host: "another-school.idm.oclc.org" });
    assert.equal($("proxy-summary").textContent, "another-school.idm.oclc.org");
    assert.match($("proxy-status").textContent, /已保存/);
    $("proxyHost").value = "proxy.example.edu/login?qurl=x";
    await submit();
    assert.equal($("proxyHost").getAttribute("aria-invalid"), "true");
    assert.deepEqual({ ...saved.proxyConfig }, { kind: "ezproxy", host: "another-school.idm.oclc.org" });
    const reopened = await open();
    assert.equal(reopened.window.document.getElementById("proxyHost").value, "another-school.idm.oclc.org");
    reopened.window.close();
    $("proxyHost").value = "";
    await submit();
    assert.equal(saved.proxyConfig, null);
    assert.equal($("proxy-summary").textContent, "未配置代理");
    assert.match($("proxy-status").textContent, /已关闭自动代理/);
  } finally { dom.window.close(); }
});

test("popup flags an unusable saved value until replaced", async () => {
  const saved = { proxyHost: "http://ezproxy.example.edu/login?url=" };
  const context = worker(() => assert.fail("unpaired popup must not fetch"), saved);
  const dom = await openPopup(context), $ = (id) => dom.window.document.getElementById(id);
  try {
    assert.equal($("proxyHost").value, saved.proxyHost);
    assert.equal($("proxyHost").getAttribute("aria-invalid"), "true");
    assert.equal($("proxy-summary").textContent, "已保存的值无效");
    assert.equal($("institution").open, true);
    assert.equal($("proxy-status").hidden, false);
    assert.match($("proxy-status").textContent, /自动代理未启用/);
    $("proxyHost").value = "ezproxy.example.edu";
    await $("proxy-settings").onsubmit({ preventDefault() {} });
    assert.deepEqual({ ...saved.proxyConfig }, { kind: "ezproxy", host: "ezproxy.example.edu" });
    assert.equal($("proxyHost").hasAttribute("aria-invalid"), false);
    assert.equal($("proxy-summary").textContent, "ezproxy.example.edu");
  } finally { dom.window.close(); }
});

test("popup searches and selects school presets (138 schools) and displays notes", async () => {
  const saved = {};
  const context = worker(() => assert.fail("unpaired popup must not fetch"), saved);
  const dom = await openPopup(context), $ = (id) => dom.window.document.getElementById(id);
  try {
    assert.equal(dom.window.CiteMineProxyPresets.length, 138);
    $("preset-search").value = "中国药科大学";
    $("preset-search").oninput();
    const items = $("preset-list").querySelectorAll(".preset-item");
    assert.equal(items.length, 1);
    items[0].click();
    await $("proxy-settings").onsubmit({ preventDefault() {} });
    assert.equal(saved.proxyConfig.kind, "wengine");
    assert.equal(saved.proxyConfig.host, "webvpn.cpu.edu.cn");
    assert.equal(saved.proxyConfig.label, "中国药科大学");
    assert.equal($("proxy-summary").textContent, "中国药科大学");
    $("preset-search").value = "清华大学";
    $("preset-search").oninput();
    $("preset-list").querySelector(".preset-item").click();
    assert.equal($("preset-note").hidden, false);
    await $("clear-proxy").onclick();
    assert.equal(saved.proxyConfig, null);
    assert.equal($("proxy-summary").textContent, "未配置代理");
  } finally { dom.window.close(); }
});

test("saved proxy values: a host falls back, an unusable value reports the publisher error", async () => {
  const cases = [
    ["ezproxy.example.edu", "ezproxy.example.edu"],
    ["https://EZproxy.Example.edu/login?url=", null],
    ["http://ezproxy.example.edu/login?url=", null],
    ["ezproxy.example.edu/menu", null],
  ];
  for (const [proxyHost, host] of cases) {
    const events = [], failures = [];
    const context = worker(async (url) => { events.push(url); throw new Error("direct denied"); }, { proxyHost });
    Object.assign(context.CiteMinePublisherSession, { acquire: async (t) => { events.push("page:" + t.articleUrl); throw new Error("session denied"); } });
    context.api = async (path, init) => {
      if (path === "/next") throw new Error("poll disabled");
      if (path === "/failure") failures.push(JSON.parse(init.body).error);
      return { active: true };
    };
    const settings = await new Promise((reply) => context.onMessage({ type: "proxy-settings" }, { id: "test-extension" }, reply));
    assert.deepEqual(
      JSON.parse(JSON.stringify(settings.value)),
      host ? { proxyConfig: { kind: "ezproxy", host }, proxyHost: host } : { proxyConfig: null, proxyHost: "", invalid: proxyHost },
    );
    context.task = { articleUrl: canonical, id: "saved", lease: "lease", deadline: Date.now() + 10000 };
    await vm.runInContext("processTask(task)", context);
    assert.equal(failures.length, 1);
    if (host) {
      assert.equal(events[1], `https://${host}/login?qurl=${encodeURIComponent(canonical)}`);
      assert.match(failures[0], /; proxy fallback: /);
    } else {
      assert.deepEqual(events, [canonical, "page:" + canonical]);
      assert.equal(failures[0], "Direct request: Article request to www.nature.com failed: direct denied; browser session: session denied");
    }
  }
});

for (const institution of ["example-u", "another-school"]) {
  test(`${institution}: shared publisher rules recognize institutional URLs`, () => {
    const context = worker(() => {}), suffix = institution + ".idm.oclc.org";
    const core = context.CiteMineCore;
    assert.equal(core.sameArticleUrl(canonical, `https://www-nature-com.${suffix}/articles/target`), true);
    for (const [host, path] of [["www-tandfonline-com", "epdf"], ["journals-sagepub-com", "reader"]]) {
      const url = `https://${host}.${suffix}/doi/${path}/10.1234/target`;
      assert.equal(core.normalizePdfUrl(url), url.replace(`/${path}/`, "/pdf/"));
    }
    const origin = `https://ieeexplore-ieee-org.${suffix}`;
    context.url = origin + "/document/123/";
    context.html = '<script>xplGlobal.document.metadata={"articleNumber":"123","doi":"10.1109/target","pdfPath":"/123.pdf"};</script>';
    assert.equal(vm.runInContext("CiteMineHTML.parseArticle(html,url).pdfUrl", context), origin + "/123.pdf");
    context.viewer = origin + "/stamp/stamp.jsp?arnumber=123";
    context.html = '<iframe src="/stampPDF/getPDF.jsp?arnumber=123"></iframe>';
    assert.equal(vm.runInContext('CiteMineHTML.parseIeeePdfViewer(html,viewer,"123")', context), origin + "/stampPDF/getPDF.jsp?arnumber=123");
    context.html = '<iframe src="/stampPDF/getPDF.jsp?arnumber=999"></iframe>';
    assert.equal(vm.runInContext('CiteMineHTML.parseIeeePdfViewer(html,viewer,"123")', context), undefined);
  });
}

test("EZproxy hostname decoding restores literal hyphens and keeps dotted proxy hosts", () => {
  const core = worker(() => {}).CiteMineCore;
  for (const [proxied, publisher] of [
    ["www-thieme--connect-de.example-u.idm.oclc.org", "www.thieme-connect.de"],
    ["www-nature-com.another-school.idm.oclc.org", "www.nature.com"],
    ["www.thieme-connect.de.example-u.idm.oclc.org", "www.thieme-connect.de"],
    ["www.thieme-connect.de", "www.thieme-connect.de"],
  ]) assert.equal(core.unproxyHostname(proxied), publisher);
  const path = "/products/ejournals/abstract/10.1055/a-2764-8938";
  assert.equal(core.sameArticleUrl("https://www-thieme--connect-de.example-u.idm.oclc.org" + path, "https://www.thieme-connect.de" + path), true);
});

const ieeeArticleHtml = '<script>xplGlobal.document.metadata={"articleNumber":"123","doi":"10.1109/target","pdfPath":"/123.pdf"};</script>';
for (const proxyHost of ["ezproxy.example.edu", "ezproxy.example.edu:2443"]) {
  const at = (label) => `https://${label}.${proxyHost}`;
  test(`self-hosted ${proxyHost}: shared publisher rules decode the configured suffix`, () => {
    const context = worker(() => {}), core = context.CiteMineCore;
    assert.equal(core.unproxyHostname("www-thieme--connect-de.ezproxy.example.edu", proxyHost), "www.thieme-connect.de");
    assert.equal(core.unproxyHostname("ezproxy.example.edu", proxyHost), "ezproxy.example.edu");
    assert.equal(core.unproxyHostname("www-nature-com.ezproxy.example.edu"), "www-nature-com.ezproxy.example.edu");
    assert.equal(core.matchesArticle({ articleUrl: canonical, proxyHost }, { articleUrl: at("www-nature-com") + "/articles/target" }), true);
    const tf = at("www-tandfonline-com") + "/doi/epdf/10.1080/target";
    assert.equal(core.normalizePdfUrl(tf, undefined, proxyHost), tf.replace("/epdf/", "/pdf/"));
    Object.assign(context, { proxyHost, url: at("www-sciencedirect-com") + "/science/article/pii/S0960894X18302804" });
    assert.equal(vm.runInContext('CiteMineHTML.parseArticle("", url, proxyHost).pdfUrl', context), context.url + "/pdfft?isDTMRedir=true&download=true");
    assert.equal(vm.runInContext('CiteMineHTML.parseArticle("", url).pdfUrl', context), undefined);
    Object.assign(context, { url: at("ieeexplore-ieee-org") + "/document/123/", html: ieeeArticleHtml });
    assert.equal(vm.runInContext("CiteMineHTML.parseArticle(html, url, proxyHost).pdfUrl", context), at("ieeexplore-ieee-org") + "/123.pdf");
    Object.assign(context, { viewer: at("ieeexplore-ieee-org") + "/stamp/stamp.jsp?arnumber=123", html: '<iframe src="/stampPDF/getPDF.jsp?arnumber=123"></iframe>' });
    assert.equal(vm.runInContext('CiteMineHTML.parseIeeePdfViewer(html, viewer, "123", proxyHost)', context), at("ieeexplore-ieee-org") + "/stampPDF/getPDF.jsp?arnumber=123");
  });

  test(`self-hosted ${proxyHost}: fallback logs in, follows the IEEE viewer and reports the host with HTML`, async () => {
    const original = "https://ieeexplore.ieee.org/document/123/";
    const entry = `https://${proxyHost}/login?qurl=${encodeURIComponent(original)}`;
    const article = at("ieeexplore-ieee-org") + "/document/123/", viewer = at("ieeexplore-ieee-org") + "/stamp/stamp.jsp?arnumber=123";
    const pdf = at("ieeexplore-ieee-org") + "/stampPDF/getPDF.jsp?arnumber=123";
    const events = [], receipts = [], uploads = [], failures = [];
    const context = worker(async (url) => {
      events.push(url);
      if (url === original) throw new TypeError("Failed to fetch");
      if (url === entry) return response(ieeeArticleHtml, article, { "content-type": "text/html" });
      if (url === at("ieeexplore-ieee-org") + "/123.pdf") return response(`<iframe src="${pdf}"></iframe>`, viewer, { "content-type": "text/html" });
      if (url === pdf) return response("%PDF-self-hosted", url, { "content-type": "application/pdf" });
      throw new Error("unexpected request " + url);
    }, { proxyHost });
    Object.assign(context.CiteMinePublisherSession, { acquire: async () => { throw new Error("session denied"); } });
    context.api = async (path, init) => {
      if (path === "/next") throw new Error("poll disabled");
      const receipt = () => JSON.parse(decodeURIComponent(init.headers["X-CiteMine-Receipt"]));
      if (path.startsWith("/html")) { receipts.push(receipt()); return { accepted: false }; }
      if (path.startsWith("/upload")) uploads.push({ receipt: receipt(), body: await init.body.text() });
      if (path === "/failure") failures.push(JSON.parse(init.body).error);
      return { active: true };
    };
    context.task = { articleUrl: original, doi: "10.1109/target", acceptHtml: true, id: "self-hosted", lease: "lease", deadline: Date.now() + 10000 };
    await vm.runInContext("processTask(task)", context);
    assert.deepEqual(failures, []);
    assert.deepEqual(events, [original, entry, at("ieeexplore-ieee-org") + "/123.pdf", pdf]);
    assert.equal(receipts[0].proxyHost, proxyHost);
    assert.equal(receipts[0].articleUrl, article);
    assert.equal(uploads[0].body, "%PDF-self-hosted");
    const explicit = [];
    const nested = worker(async (url) => { explicit.push(url); throw new Error("denied"); });
    Object.assign(nested.CiteMinePublisherSession, { acquire: async (t) => { explicit.push("page:" + t.articleUrl); throw new Error("denied"); } });
    Object.assign(nested, { task: { articleUrl: article, proxyHost }, signal: new AbortController().signal, report: async () => {} });
    await assert.rejects(vm.runInContext("acquirePaper(task,signal,report)", nested), /denied/);
    assert.deepEqual(explicit, [article, "page:" + article]);
  });
}

for (const publisher of ['nature', 'wiley']) {
  test(`${publisher} goes to the proxy after the original request fails, before any browser page`, async () => {
    const original = publisher === 'nature' ? canonical : 'https://onlinelibrary.wiley.com/doi/10.1002/target';
    const doi = publisher === 'nature' ? '10.1038/target' : '10.1002/target';
    const proxyEntry = 'https://example-u.idm.oclc.org/login?qurl=' + encodeURIComponent(original);
    const proxyArticle = 'https://' + new URL(original).hostname.replaceAll('.', '-') + '.example-u.idm.oclc.org' + new URL(original).pathname;
    const events=[];
    const context=worker(async(url)=>{
      events.push(url);
      if (url === original) throw new Error('direct denied');
      if (url === proxyEntry) return response(html.replaceAll('10.1038/target',doi),proxyArticle);
      return response('%PDF-proxy',url,{'content-type':'application/pdf'});
    });
    Object.assign(context.CiteMinePublisherSession,{acquire:async(t)=>{events.push('page:'+t.articleUrl);throw new Error('session denied')}});
    context.task={articleUrl:original,doi,proxyHost:'example-u.idm.oclc.org'};context.signal=new AbortController().signal;context.report=async()=>{};
    const result=await vm.runInContext('acquirePaper(task,signal,report)',context);
    assert.deepEqual(events.slice(0,2),[original,proxyEntry]);
    assert.equal(await result.pdf.blob.text(),'%PDF-proxy');
  });
}
for (const proxyHost of [undefined, "", "another-school.idm.oclc.org", "proxy.example.edu"]) {
  test(`failed direct access respects proxy configuration: ${proxyHost || "disabled"}`, async () => {
    const events = [];
    const context = worker(async (url) => { events.push(url); throw new Error("denied"); });
    Object.assign(context.CiteMinePublisherSession, { acquire: async (task) => { events.push("page:" + task.articleUrl); throw new Error("denied"); } });
    context.task = { articleUrl: canonical, proxyHost };
    context.signal = new AbortController().signal;
    context.report = async () => {};
    await assert.rejects(vm.runInContext("acquirePaper(task,signal,report)", context), /denied/);
    // With a proxy the publisher's own browser session is the last resort (11-03).
    const login = `https://${proxyHost}/login?qurl=${encodeURIComponent(canonical)}`;
    const expected = proxyHost ? [canonical, login, "page:" + login, "page:" + canonical] : [canonical, "page:" + canonical];
    assert.deepEqual(events, expected);
  });
}
test('failed DOI-resolved article keeps the publisher URL for proxy fallback',async()=>{
  const events=[];const context=worker(async(url)=>{
    events.push(url);
    if(url===task.articleUrl) return response('<html>Abstract only</html>',canonical);
    if(url.startsWith('https://example-u.idm.oclc.org/login?')) return response(html,proxy);
    return response('%PDF-proxy',url);
  });
  Object.assign(context.CiteMinePublisherSession,{acquire:async()=>{throw new Error('session denied')}});
  context.task={...task,proxyHost:'example-u.idm.oclc.org'};context.signal=new AbortController().signal;context.report=async()=>{};
  await vm.runInContext('acquirePaper(task,signal,report)',context);
  assert.equal(events[1],'https://example-u.idm.oclc.org/login?qurl='+encodeURIComponent(canonical));
});
test('an explicit proxy URL is not retried as a nested proxy on failure',async()=>{
  const events=[];const context=worker(async(url)=>{events.push(url);throw new Error('denied')});
  Object.assign(context.CiteMinePublisherSession,{acquire:async(t)=>{events.push('page:'+t.articleUrl);throw new Error('denied')}});
  context.task={articleUrl:proxy,proxyHost:'example-u.idm.oclc.org'};context.signal=new AbortController().signal;context.report=async()=>{};
  await assert.rejects(vm.runInContext('acquirePaper(task,signal,report)',context),/denied/);
  assert.deepEqual(events,[proxy,'page:'+proxy]);
});

test("Wengine WebVPN matches verified live vectors, custom keys, ports, and round-trips", () => {
  const context = worker(() => {});
  const core = context.CiteMineCore;
  const wengine = context.CiteMineWengine;
  // Verified live test vectors from poco-ai/Agentero (MIT).
  assert.equal(
    wengine.encryptWengineHost("www.cnki.net"),
    "77726476706e69737468656265737421e7e056d2243e635930068cb8",
  );
  assert.equal(
    wengine.encryptWengineHost("thesis.lib.pku.edu.cn"),
    "77726476706e69737468656265737421e4ff448f2e23265c770ac7bc93406d30740851657d",
  );
  const zju = { kind: "wengine", host: "webvpn.zju.edu.cn" };
  const naturePdf = "https://www.nature.com/articles/s43018-026-01220-4.pdf";
  const expectedZju =
    "https://webvpn.zju.edu.cn/https/77726476706e69737468656265737421e7e056d229317c456c0dc7af9758/articles/s43018-026-01220-4.pdf";
  assert.equal(core.rewriteProxyUrl(naturePdf, zju), expectedZju);
  assert.equal(core.unproxyUrl(expectedZju, zju).href, naturePdf);
  assert.equal(core.rewriteProxyUrl(expectedZju, zju), expectedZju);

  // Non-default port round-trip
  const customPortUrl = "https://www.nature.com:8443/articles/target?a=1#sec";
  const rewrittenPort = core.rewriteProxyUrl(customPortUrl, zju);
  assert.match(rewrittenPort, /^https:\/\/webvpn\.zju\.edu\.cn\/https-8443\//);
  assert.equal(core.unproxyUrl(rewrittenPort, zju).href, customPortUrl);

  // Custom key/iv school (e.g. NEU)
  const neu = { kind: "wengine", host: "webvpn.neu.edu.cn", key: "wrdvpnisthebest!", iv: "1234567890abcdef" };
  const neuRewritten = core.rewriteProxyUrl(canonical, neu);
  assert.notEqual(neuRewritten, core.rewriteProxyUrl(canonical, { kind: "wengine", host: "webvpn.neu.edu.cn" }));
  assert.equal(core.unproxyUrl(neuRewritten, neu).href, canonical);
});

test("Astraeus subdomain proxy (e.g. BJMU) rewrites and unproxies round-trip", () => {
  const core = worker(() => {}).CiteMineCore;
  const bjmu = { kind: "subdomain", host: "webvpn.bjmu.edu.cn" };
  const original = "https://www.nature.com/articles/nature12373.pdf?proof=true";
  const expected = "https://www-nature-com-443.webvpn.bjmu.edu.cn/articles/nature12373.pdf?proof=true";
  assert.equal(core.rewriteProxyUrl(original, bjmu), expected);
  assert.equal(core.unproxyUrl(expected, bjmu).href, original);
  assert.equal(core.rewriteProxyUrl(expected, bjmu), expected);
});

test("institutional login URL detection flags SSO walls without touching normal article URLs", async () => {
  const context = worker(async (url) => {
    if (url === canonical) throw new Error("direct denied");
    return response("<html>SSO</html>", "https://authserver.cpu.edu.cn/authserver/login?service=x", { "content-type": "text/html" });
  });
  const core = context.CiteMineCore;
  assert.equal(core.isInstitutionalLoginUrl("https://idp.carsi.edu.cn/idp/profile/SAML2"), true);
  assert.equal(core.isInstitutionalLoginUrl("https://authserver.cpu.edu.cn/authserver/login"), true);
  assert.equal(core.isInstitutionalLoginUrl("https://webvpn.cpu.edu.cn/users/sign_in"), true);
  assert.equal(core.isInstitutionalLoginUrl("https://www.nature.com/articles/s41586-024-00001-x"), false);
  Object.assign(context.CiteMinePublisherSession, { acquire: async () => { throw new Error("session denied"); } });
  context.task = { articleUrl: canonical, proxyConfig: { kind: "wengine", host: "webvpn.cpu.edu.cn" } };
  context.signal = new AbortController().signal;
  context.report = async () => {};
  await assert.rejects(
    vm.runInContext("acquirePaper(task,signal,report)", context),
    /Institutional login required/,
  );
});
