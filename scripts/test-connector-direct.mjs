import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import vm from "node:vm";
import { DOMParser } from "linkedom/worker";
import { worker, response, canonical, proxy, task, html } from "./connector-test-worker.mjs";

test("manifest worker keeps one core when loading the parser bundle", () => {
  const context = worker(() => assert.fail("loading must not fetch"));
  const core = context.CiteMineCore;
  vm.runInContext(readFileSync("extensions/citemine-connector/htmlParser.js", "utf8"), context);
  assert.equal(context.CiteMineCore, core);
  assert.equal(typeof core.unproxyHostname, "function");
});

test("rendered IEEE inspection loads shared helpers in the tab's isolated world", async () => {
  const context = worker(() => {});
  const url = "https://ieeexplore-ieee-org.another-school.idm.oclc.org/document/123/";
  const document = new DOMParser().parseFromString('<script>xplGlobal.document.metadata={"articleNumber":"123","doi":"10.1109/target","pdfPath":"/123.pdf"};</script>', "text/html");
  const tab = vm.createContext({ URL, URLSearchParams, document, location: new URL(url) });
  context.chrome.scripting.executeScript = async ({ files, func, args }) => {
    if (files) for (const file of files) vm.runInContext(readFileSync("extensions/citemine-connector/" + file, "utf8"), tab);
    tab.args = args;
    return [{ result: func ? vm.runInContext(`(${func.toString()})(...args)`, tab) : undefined }];
  };
  const article = await vm.runInContext("inspect(77)", context);
  assert.equal(article.doi, "10.1109/target");
  assert.equal(article.pdfUrl, "https://ieeexplore-ieee-org.another-school.idm.oclc.org/123.pdf");
});

test("DOI resolves and successful original-site PDF never requests a configured proxy or touches tabs", async () => {
  const requests = [],
    uploads = [],
    phases = [];
  const context = worker(async (url, options) => {
    requests.push(url);
    assert.equal(options.credentials, "include");
    assert.equal(options.redirect, "follow");
    if (requests.length === 1) return response(html, canonical);
    assert.equal(url, canonical + ".pdf?x=1&y=2");
    return response("%PDF-fixture", url, { "content-type": "application/pdf" });
  }, { proxyHost: "example-u.idm.oclc.org" });
  context.task = { ...task, id: "request", lease: "lease", deadline: Date.now() + 10000 };
  context.api = async (url, init) => {
    if (url === "/next") throw new Error("poll disabled in unit test");
    if (url.startsWith("/upload")) uploads.push({ url, init });
    else phases.push({ url, value: JSON.parse(init.body) });
    return { ok: true, active: true };
  };
  await vm.runInContext("processTask(task)", context);
  assert.deepEqual(requests, [task.articleUrl, canonical + ".pdf?x=1&y=2"]);
  assert.equal(uploads.length, 1);
  assert.equal(await uploads[0].init.body.text(), "%PDF-fixture");
  const receipt = JSON.parse(decodeURIComponent(uploads[0].init.headers["X-CiteMine-Receipt"]));
  assert.equal(receipt.doi, task.doi);
  assert.equal(receipt.articleUrl, canonical);
  assert.equal(
    phases.some((x) => x.url === "/failure"),
    false,
  );
});
test("an explicit PDF target skips article fetch and all tab inspection", async () => {
  const requests = [];
  const context = worker(async (url) => {
    requests.push(url);
    return response("%PDF-fixture", url);
  });
  context.task = { ...task, pdfUrl: proxy + ".pdf", tabId: 123 };
  context.signal = new AbortController().signal;
  const acquired = await vm.runInContext("fetchArticle(task, signal)", context);
  assert.equal(acquired.article.pdfUrl, proxy + ".pdf");
  assert.equal(requests.length, 0);
});
test("mismatching publisher DOI is rejected before downloading a PDF", async () => {
  const context = worker(async () => response(html.replace("10.1038/target", "10.1038/other"), proxy));
  context.task = { ...task, articleUrl: proxy };
  context.signal = new AbortController().signal;
  await assert.rejects(vm.runInContext("fetchArticle(task, signal)", context), /DOI does not match/);
});
test("login HTML is not accepted as a PDF", async () => {
  const context = worker(async (url) => response("<html>Sign in</html>", url));
  context.pdfUrl = proxy + ".pdf";
  context.signal = new AbortController().signal;
  await assert.rejects(vm.runInContext("fetchPdf(pdfUrl, signal)", context), /non-PDF/);
});
test("request cancellation reaches the network fetch", async () => {
  const context = worker(
    (_url, { signal }) =>
      new Promise((_resolve, reject) => {
        signal.addEventListener("abort", () => reject(signal.reason), { once: true });
      }),
  );
  const controller = new AbortController();
  context.signal = controller.signal;
  context.task = { ...task, articleUrl: proxy };
  const pending = vm.runInContext("fetchArticle(task, signal)", context);
  controller.abort();
  await assert.rejects(pending, /abort/i);
});

test("ScienceDirect recovers embedded signed PDF metadata without running scripts", async () => {
  const url = "https://www.sciencedirect.com/science/article/pii/S0960894X18302804";
  const data = {
    article: {
      pdfDownload: {
        urlMetadata: {
          path: "science/article/pii",
          pii: "S0960894X18302804",
          pdfExtension: "/pdfft",
          queryParams: { md5: "signature", pid: "paper" },
        },
      },
    },
  };
  const context = worker(async () => response(`<script type="application/json">${JSON.stringify(data)}</script>`, url));
  context.task = { articleUrl: url };
  context.signal = new AbortController().signal;
  const result = await vm.runInContext("fetchArticle(task, signal)", context);
  assert.equal(result.article.pdfUrl, url + "/pdfft?md5=signature&pid=paper");
});
test("ScienceDirect direct PDF endpoint is confined to an exact article PII path", () => {
  const context = worker(() => {});
  context.url = "https://www.sciencedirect.com/science/article/pii/S0960894X18302804";
  assert.equal(
    vm.runInContext('CiteMineHTML.parseArticle("", url).pdfUrl', context),
    context.url + "/pdfft?isDTMRedir=true&download=true",
  );
  context.url = "https://www.sciencedirect.com/search";
  assert.equal(vm.runInContext('CiteMineHTML.parseArticle("", url).pdfUrl', context), undefined);
});

test("T&F viewer metadata resolves to PDF, including explicit proxy links", async () => {
  const context = worker(() => {});
  for (const host of ['www.tandfonline.com', 'www-tandfonline-com.example-u.idm.oclc.org']) {
    context.url = `https://${host}/doi/full/10.1080/example`;
    context.html = '<meta name="citation_pdf_url" content="/doi/epdf/10.1080/example?download=1">';
    assert.equal(vm.runInContext('CiteMineHTML.parseArticle(html,url).pdfUrl',context),`https://${host}/doi/pdf/10.1080/example?download=1`);
  }
  context.url='https://another-publisher.org/doi/epdf/example';
  assert.equal(vm.runInContext('CiteMineCore.normalizePdfUrl(url)',context),context.url);
});

test("generic failed article fetch first uses an owned page on the original site", async () => {
  const context=worker(async()=>{throw new TypeError('Failed to fetch')});
  let called;
  Object.assign(context.CiteMinePublisherSession,{acquire:async(t)=>{called=t;return {article:t,pdf:{blob:new Blob(['%PDF-fallback'])}}}});
  context.task={articleUrl:canonical,doi:'10.1038/target'};
  context.signal=new AbortController().signal; context.report=async(phase)=>{ assert.ok(["finding-article","opening-article","waiting-authenticated-link","fetching-pdf","visible-window-fallback","uploading-pdf"].includes(phase)); };
  const result=await vm.runInContext('acquirePaper(task,signal,report)',context);
  assert.equal(called.articleUrl,canonical);
  assert.equal(await result.pdf.blob.text(),'%PDF-fallback');
});

test("PDF failure retries browser session headers before opening a page", async () => {
  const context=worker(async(url)=>response('<html>blocked</html>',url));
  let sessionUrl;
  Object.assign(context.CiteMinePublisherSession,{sessionFetch:async(url)=>{sessionUrl=url;return response('%PDF-session',url)},acquire:async()=>{throw new Error('unnecessary page')}});
  context.task={articleUrl:proxy,pdfUrl:proxy+'.pdf'};
  context.signal=new AbortController().signal;context.report=async()=>{};
  const result=await vm.runInContext('acquirePaper(task,signal,report)',context);
  assert.equal(sessionUrl,proxy+'.pdf');assert.equal(await result.pdf.blob.text(),'%PDF-session');
});

test("identity mismatch never retries in a new publisher page", async () => {
  const context=worker(async()=>response(html.replace('10.1038/target','10.1038/wrong'),proxy));
  Object.assign(context.CiteMinePublisherSession,{acquire:async()=>{assert.fail('mismatched paper must not fall back')}});
  context.task={...task,articleUrl:proxy};context.signal=new AbortController().signal;context.report=async()=>{};
  await assert.rejects(vm.runInContext('acquirePaper(task,signal,report)',context),/DOI does not match/);
});

test("cancelled acquisition never opens a fallback page", async () => {
  const context=worker(()=>{assert.fail('cancelled request must not fetch')});
  Object.assign(context.CiteMinePublisherSession,{acquire:async()=>{assert.fail('cancelled request must not fall back')}});
  const controller=new AbortController();controller.abort();
  context.task={...task,articleUrl:proxy};context.signal=controller.signal;context.report=async()=>{};
  await assert.rejects(vm.runInContext('acquirePaper(task,signal,report)',context),/abort/i);
});


test("Science repeated DC identifiers select the DOI rather than the article code", async () => {
  const url = "https://www-science-org.example-u.idm.oclc.org/doi/10.1126/science.adu9904";
  const fixture = '<meta name="dc.Identifier" content="adu9904"><meta name="dc.Identifier" content="10.1126/science.adu9904"><a href="/doi/pdf/10.1126/science.adu9904">Download PDF</a>';
  const context = worker(async () => response(fixture, url));
  context.task = {articleUrl:url,doi:"10.1126/science.adu9904"};
  context.signal = new AbortController().signal;
  const result = await vm.runInContext("fetchArticle(task,signal)",context);
  assert.equal(result.article.doi,context.task.doi);
  assert.equal(result.article.pdfUrl,url.replace('/doi/','/doi/pdf/'));
  context.task.doi = "10.1126/science.other";
  await assert.rejects(vm.runInContext("fetchArticle(task,signal)",context),/DOI does not match/);
});


test("SAGE PDF/EPUB reader resolves to the article PDF without selecting supplements", () => {
  const context=worker(()=>{});
  for (const host of ["journals.sagepub.com", "journals-sagepub-com.example-u.idm.oclc.org"]) {
    context.url=`https://${host}/doi/10.1177/09567976251400331`;
    context.html='<meta name="dc.Identifier" content="10.1177/09567976251400331"><a href="/doi/suppl/10.1177/09567976251400331/suppl_file/supplement.pdf">supplement.pdf</a><a href="/doi/reader/10.1177/09567976251400331">View PDF/EPUB</a>';
    assert.equal(vm.runInContext('CiteMineHTML.parseArticle(html,url).pdfUrl',context),`https://${host}/doi/pdf/10.1177/09567976251400331`);
  }
  context.url="https://unrelated.example/doi/reader/10.1177/example";
  assert.equal(vm.runInContext('CiteMineCore.normalizePdfUrl(url)',context),context.url);
});


test("Thieme ignores stale insecure metadata in favor of the actual HTTPS download link", () => {
  const context=worker(()=>{});
  context.url="https://www-thieme--connect-de.example-u.idm.oclc.org/products/ejournals/abstract/10.1055/a-2764-8938";
  context.html='<meta name="citation_pdf_url" content="http://www.thieme-connect.de.example-u.idm.oclc.org/products/ejournals/pdf/10.1055/a-2764-8938.pdf"><a href="javascript:void(0)">Download PDF</a><a href="/products/ejournals/pdf/10.1055/a-2764-8938.pdf">Download PDF</a>';
  assert.equal(vm.runInContext('CiteMineHTML.parseArticle(html,url).pdfUrl',context),context.url.replace('/abstract/','/pdf/')+'.pdf');
  context.html='<meta name="citation_pdf_url" content="http://insecure.example/paper.pdf">';
  assert.equal(vm.runInContext('CiteMineHTML.parseArticle(html,url).pdfUrl',context),undefined);
});


test("eLife uses canonical Dublin Core DOI and article PDF rather than version or figure links", async () => {
  const url='https://elifesciences.org/articles/96987';
  const fixture='<meta name="dc.identifier" content="doi:10.7554/eLife.96987"><a href="https://doi.org/10.7554/eLife.96987.3">Version of record</a><a href="/figures.pdf">Figures PDF</a><a href="/article.pdf">Article PDF</a>';
  const context=worker(async()=>response(fixture,url));
  context.task={articleUrl:url,doi:'10.7554/elife.96987'};context.signal=new AbortController().signal;
  const result=await vm.runInContext('fetchArticle(task,signal)',context);
  assert.equal(result.article.doi,'10.7554/eLife.96987');
  assert.equal(result.article.pdfUrl,'https://elifesciences.org/article.pdf');
});


test("IEEE reads bounded article JSON without executing the script or selecting its HTML viewer", async () => {
  const url='https://ieeexplore-ieee-org.example-u.idm.oclc.org/document/11063456/';
  const data={articleNumber:'11063456',doi:'10.1109/TMI.2025.3585088',title:'SurfNet',pdfPath:'/iel8/42/11279972/11063456.pdf',pdfUrl:'/stamp/stamp.jsp?arnumber=11063456'};
  const fixture='<script>throw new Error("must not execute");\nxplGlobal.document.metadata='+JSON.stringify(data)+';\n</script>';
  const context=worker(async()=>response(fixture,url));
  context.task={articleUrl:url,doi:data.doi};context.signal=new AbortController().signal;
  const result=await vm.runInContext('fetchArticle(task,signal)',context);
  assert.equal(result.article.pdfUrl,'https://ieeexplore-ieee-org.example-u.idm.oclc.org'+data.pdfPath);
  context.html=fixture;context.url='https://ieeexplore.ieee.org/document/999/';
  assert.equal(vm.runInContext('CiteMineHTML.parseArticle(html,url).pdfUrl',context),undefined);
});

test("APS skips HTTP DOI-resolver PDF metadata and uses its HTTPS PDF button", () => {
  const context=worker(()=>{});
  context.url='https://journals-aps-org.example-u.idm.oclc.org/pre/abstract/10.1103/dyk7-47hw';
  context.html='<meta name="citation_pdf_url" content="http://link.aps.org.example-u.idm.oclc.org/pdf/10.1103/dyk7-47hw"><a href="/pre/pdf/10.1103/dyk7-47hw">PDF</a>';
  assert.equal(vm.runInContext('CiteMineHTML.parseArticle(html,url).pdfUrl',context),context.url.replace('/abstract/','/pdf/'));
});


test("Science prefers the actual Download PDF link over an earlier PDF reader icon", () => {
  const context=worker(()=>{});
  context.url='https://www-science-org.example-u.idm.oclc.org/doi/10.1126/science.adu9904';
  context.html='<a aria-label="PDF" href="/doi/reader/10.1126/science.adu9904"></a><a href="/doi/pdf/10.1126/science.adu9904?download=true">Download PDF</a>';
  assert.equal(vm.runInContext('CiteMineHTML.parseArticle(html,url).pdfUrl',context),context.url.replace('/doi/','/doi/pdf/')+'?download=true');
});


test("a hanging direct request is aborted and falls back before the whole task expires", async () => {
  let aborted=false, fallback=false;
  const context=worker((_url,{signal})=>new Promise((_resolve,reject)=>{
    signal.addEventListener('abort',()=>{aborted=true;reject(signal.reason)},{once:true});
  }));
  context.setTimeout=(fn,ms)=>setTimeout(fn,ms===20000?5:ms);
  Object.assign(context.CiteMinePublisherSession,{acquire:async()=>{fallback=true;return {pdf:{blob:new Blob(['%PDF-recovered'])}}}});
  context.task={articleUrl:proxy,doi:task.doi};context.signal=new AbortController().signal;context.report=async()=>{};
  const result=await vm.runInContext('acquirePaper(task,signal,report)',context);
  assert.equal(aborted,true);assert.equal(fallback,true);assert.equal(context.signal.aborted,false);
  assert.equal(await result.pdf.blob.text(),'%PDF-recovered');
});


test("active PDF transfer refreshes the idle deadline instead of timing out by total duration", async () => {
  const context=worker(()=>{});
  const controller=new AbortController();context.signal=controller.signal;
  const value=await vm.runInContext(`networkAttempt(async (s,progress)=>{
    for(let i=0;i<4;i++) { await new Promise(r=>setTimeout(r,15)); s.throwIfAborted();progress(); }
    return 'healthy transfer';
  },signal,40)`,context);
  assert.equal(value,'healthy transfer');
});


test("IEEE HTML PDF wrapper follows only its same-article same-origin PDF iframe", async () => {
  const origin='https://ieeexplore-ieee-org.example-u.idm.oclc.org';
  const viewer=origin+'/stamp/stamp.jsp?arnumber=11063456';
  const target=origin+'/stampPDF/getPDF.jsp?tp=&arnumber=11063456&ref=';
  const requests=[];
  const context=worker(async url=>{
    requests.push(url);
    return url===target?response('%PDF-IEEE',url,{'content-type':'application/pdf'}):response('<iframe src="'+target+'"></iframe>',viewer,{'content-type':'text/html'});
  });
  context.url=origin+'/iel8/42/11279972/11063456.pdf';context.signal=new AbortController().signal;
  const result=await vm.runInContext('fetchPdf(url,signal)',context);
  assert.equal(await result.blob.text(),'%PDF-IEEE');assert.equal(requests.length,2);
  context.url=origin+'/iel8/42/11279972/999.pdf';
  await assert.rejects(vm.runInContext('fetchPdf(url,signal)',context),/matching article PDF/);
  context.viewer=viewer;context.html='<iframe src="https://unrelated.example/stampPDF/getPDF.jsp?arnumber=11063456"></iframe>';
  assert.equal(vm.runInContext('CiteMineHTML.parseIeeePdfViewer(html,viewer,"11063456")',context),undefined);
});


test("article inspection reads available DOM without waiting for document_idle", async () => {
  const context=worker(()=>{});
  context.chrome.scripting.executeScript=async options=>{
    if (!options.injectImmediately) return new Promise(()=>{});
    assert.equal(options.target.tabId,77);
    return [{result:{articleUrl:proxy,doi:task.doi,pdfUrl:proxy+'.pdf'}}];
  };
  context.signal=new AbortController().signal;
  const article=await vm.runInContext('inspect(77,signal)',context);
  assert.equal(article.pdfUrl,proxy+'.pdf');
});
