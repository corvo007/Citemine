/**
 * HTML-based full-text extraction using shared browser singleton.
 *
 * - Uses getBrowser() singleton, fresh context per extraction
 * - page.evaluate uses string template (avoids closure serialization + DOM type issues)
 * - Figure URLs returned for caller to handle saving
 */

import { z } from "zod";
import { getBrowserContext } from "@/Lib/Browser";
import { http } from "@/Lib/HttpClient";
import type { FullTextResult, HtmlExtractionInput, ExtractedFullText } from "./types";
import type { Page } from "patchright";
import { log } from "@/Lib/Logger";

const capsCreateResponseSchema = z
  .object({
    taskId: z.string().optional(),
    errorCode: z.string().optional(),
  })
  .passthrough();

const capsResultResponseSchema = z
  .object({
    status: z.string().optional(),
    solution: z.object({ token: z.string() }).optional(),
  })
  .passthrough();

/** Raw data shape returned from page.evaluate (JSON-serializable) */
interface PageData {
  title: string;
  abstract: string;
  sections: Array<{ heading: string; text: string }>;
  figureUrls: Array<{ id: string; caption: string; imgUrl: string }>;
  references: string[];
}

/** Extract full text from an HTML page using browser automation */
export async function extractFromHtml(input: HtmlExtractionInput): Promise<FullTextResult> {
  const { url, selectors, timeoutMs, capsolverApiKey } = input;

  const context = await getBrowserContext();
  const page = await context.newPage();

  try {
    let crashed = false;
    page.once("crash", () => {
      crashed = true;
    });

    await page.goto(url, { waitUntil: "domcontentloaded", timeout: timeoutMs });
    if (crashed) return { success: false, error: "Page crashed during navigation" };
    await page.waitForTimeout(2000);

    const title = await page.title();
    if (isCloudflareChallenge(title)) {
      const passed =
        capsolverApiKey != null && capsolverApiKey !== ""
          ? await solveWithCapsolver(page, url, capsolverApiKey)
          : await waitForCloudflare(page, 15000);
      if (!passed) return { success: false, error: "Cloudflare challenge not resolved" };
    }

    await page
      .waitForSelector(selectors.body.join(", "), { timeout: 10000 })
      .catch(() => log.warn({ module: "HtmlExtractor" }, `Body selector not found within 10s for ${url.slice(0, 80)}`));
    await scrollForContent(page);

    // String template — avoids closure capture + DOM type errors in Node.js tsc
    const selsJson = JSON.stringify(selectors);
    const data = (await page.evaluate(`(${EXTRACT_FN})(${selsJson})`)) as PageData;
    const figures = resolveFigureUrls(data.figureUrls, url);
    const markdown = data.sections.map((s) => `## ${s.heading}\n\n${s.text}`).join("\n\n");
    const content: ExtractedFullText = {
      title: data.title,
      abstract: data.abstract,
      sections: data.sections,
      figures,
      references: data.references,
      source: "html",
      sourceUrl: url,
      markdown,
    };
    return { success: true, content };
  } finally {
    await page.close().catch(() => {});
  }
}

function isCloudflareChallenge(title: string): boolean {
  return /请稍候|Just a moment|Checking|Attention Required/i.test(title);
}

async function waitForCloudflare(page: Page, maxWaitMs: number): Promise<boolean> {
  const interval = 2000;
  const attempts = Math.floor(maxWaitMs / interval);
  for (let i = 0; i < attempts; i++) {
    await page.waitForTimeout(interval);
    const t = await page.title();
    if (!isCloudflareChallenge(t)) return true;
  }
  return false;
}

/** Solve Cloudflare Turnstile via CapSolver API, inject token, wait for page to pass */
async function solveWithCapsolver(page: Page, pageUrl: string, apiKey: string): Promise<boolean> {
  // Extract sitekey from Turnstile iframe src
  const sitekey = (await page.evaluate(`
    (() => {
      const frames = document.querySelectorAll('iframe');
      for (const f of frames) {
        const m = (f.src || '').match(/[?&]sitekey=([^&]+)/);
        if (m) return decodeURIComponent(m[1]);
      }
      // fallback: look for data-sitekey on .cf-turnstile
      const el = document.querySelector('[data-sitekey]');
      return el ? el.getAttribute('data-sitekey') : null;
    })()
  `)) as string | null;

  if (sitekey == null || sitekey === "") {
    log.warn({ module: "HtmlExtractor" }, "CF Turnstile sitekey not found, falling back to wait");
    return waitForCloudflare(page, 60000);
  }

  // Submit task to CapSolver
  const createRes = await http.fetch("https://api.capsolver.com/createTask", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      clientKey: apiKey,
      task: { type: "AntiTurnstileTaskProxyLess", websiteURL: pageUrl, websiteKey: sitekey },
    }),
    timeout: 10000,
  });
  const createData = capsCreateResponseSchema.parse(await createRes.json());
  if (createData.taskId == null || createData.taskId === "") {
    log.warn({ module: "HtmlExtractor" }, `CapSolver createTask failed: ${createData.errorCode ?? "unknown"}`);
    return waitForCloudflare(page, 60000);
  }

  // Poll for result (max 60s)
  const taskId = createData.taskId;
  for (let i = 0; i < 30; i++) {
    await page.waitForTimeout(2000);
    const resultRes = await http.fetch("https://api.capsolver.com/getTaskResult", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ clientKey: apiKey, taskId }),
      timeout: 10000,
    });
    const result = capsResultResponseSchema.parse(await resultRes.json());
    if (result.status === "ready" && result.solution?.token != null) {
      const token = result.solution.token;
      // Inject token into the hidden textarea CF uses
      await page.evaluate(
        `(token) => {
          const el = document.querySelector('input[name="cf-turnstile-response"]') ||
                     document.querySelector('textarea[name="cf-turnstile-response"]');
          if (el) el.value = token;
        }`,
        token,
      );
      // Wait for page to reload past CF
      return waitForCloudflare(page, 10000).then((passed) => passed || !isCloudflareChallenge(""));
    }
  }

  log.warn({ module: "HtmlExtractor" }, "CapSolver timed out");
  return false;
}

async function scrollForContent(page: Page): Promise<void> {
  await page.evaluate("window.scrollTo(0, document.body.scrollHeight / 3)");
  await page.waitForTimeout(1500);
  await page.evaluate("window.scrollTo(0, document.body.scrollHeight * 2 / 3)");
  await page.waitForTimeout(1500);
}

function resolveFigureUrls(
  figureUrls: Array<{ id: string; caption: string; imgUrl: string }>,
  baseUrl: string,
): ExtractedFullText["figures"] {
  const base = new URL(baseUrl);
  return figureUrls.map((fig) => {
    let imgUrl = fig.imgUrl;
    if (imgUrl.startsWith("//")) imgUrl = "https:" + imgUrl;
    else if (imgUrl.startsWith("/")) imgUrl = `${base.protocol}//${base.host}${imgUrl}`;
    return { id: fig.id, caption: fig.caption, imgUrl };
  });
}
/** Browser-side extraction — plain JS string, no closures, no TS types */

const EXTRACT_FN = `function(sels) {
  function tableToMarkdown(tbl) {
    var rows = tbl.querySelectorAll(":scope > thead > tr, :scope > tbody > tr, :scope > tr");
    if (rows.length === 0) return (tbl.textContent || "").trim();
    var lines = [];
    var isFirst = true;
    for (var r = 0; r < rows.length; r++) {
      var cells = rows[r].querySelectorAll(":scope > th, :scope > td");
      var texts = [];
      for (var c = 0; c < cells.length; c++) {
        texts.push((cells[c].textContent || "").replace(/\\s+/g, " ").trim().replace(/\\|/g, "\\\\|"));
      }
      lines.push("| " + texts.join(" | ") + " |");
      if (isFirst) {
        lines.push("| " + texts.map(function() { return "---"; }).join(" | ") + " |");
        isFirst = false;
      }
    }
    return lines.join("\\n");
  }
  function extractTable(el) {
    var tbl = (el.tagName === "TABLE") ? el : el.querySelector("table");
    if (!tbl) return null;
    var hasSpan = tbl.querySelector("[colspan], [rowspan]");
    var hasNested = tbl.querySelector(":scope table");
    var md;
    if (hasSpan || hasNested) {
      md = tbl.outerHTML;
    } else {
      md = tableToMarkdown(tbl);
    }
    var foot = el.querySelector(".table-wrap-foot, .table-footnote");
    if (foot && foot.textContent) md += "\\n" + foot.textContent.trim();
    return md;
  }
  var title = "";
  for (var i = 0; i < sels.title.length; i++) {
    var el = document.querySelector(sels.title[i]);
    if (el && el.textContent && el.textContent.trim()) { title = el.textContent.trim(); break; }
  }
  var abstract = "";
  for (var i = 0; i < sels.abstract.length; i++) {
    var el = document.querySelector(sels.abstract[i]);
    if (el && el.textContent && el.textContent.trim() && el.textContent.length > 50) { abstract = el.textContent.trim(); break; }
  }
  var sections = [];
  var bodyEl = null;
  for (var i = 0; i < sels.body.length; i++) {
    var el = document.querySelector(sels.body[i]);
    if (el && el.textContent && el.textContent.length > 500) { bodyEl = el; break; }
  }
  if (bodyEl) {
    var scripts = bodyEl.querySelectorAll('style, script');
    for (var k = 0; k < scripts.length; k++) scripts[k].remove();
    var junk = bodyEl.querySelectorAll(
      'nav, aside, [role="complementary"], [role="navigation"], ' +
      'div[class*="c-article-recommendations"], ' +
      'div[class*="c-article-supplementary"], ' +
      'div[class*="c-article-figshare"], ' +
      'div[class*="figshare_widget"], ' +
      'div[class*="hum-recommendation"], ' +
      'div[class*="recommend"], div[class*="related-content"], div[class*="similar-content"], ' +
      'section[data-title="References"], ' +
      'section[data-title="Rights and permissions"], ' +
      'section[data-title="Acknowledgements"], ' +
      'section[data-title="Author information"], ' +
      'section[data-title="Ethics declarations"], ' +
      'section[data-title="Additional information"], ' +
      'section[data-title="Supplementary information"], ' +
      'section[data-title="About this article"], ' +
      'section[data-title="Inline Recommendations"], ' +
      'section[data-title="Similar content being viewed by others"], ' +
      'section[data-title="Further reading"], ' +
      '#rightslink-section, ' +
      '.sprcom-buybox-articleDarwin, ' +
      '.c-article-access-provider, ' +
      '.c-article-metrics, ' +
      '.c-article-footer, ' +
      '#article-comments-section'
    );
    for (var k = 0; k < junk.length; k++) junk[k].remove();
    var hs = bodyEl.querySelectorAll("h2, h3");
    for (var j = 0; j < hs.length; j++) {
      var heading = (hs[j].textContent || "").trim();
      if (heading.length > 3 && heading.length < 200) {
        var nx = hs[j].nextElementSibling, txt = "";
        while (nx && !nx.matches("h2, h3")) {
          if (nx.matches("figure")) { nx = nx.nextElementSibling; continue; }
          var tblMd = extractTable(nx);
          if (tblMd) {
            txt += "\\n\\n" + tblMd + "\\n\\n";
          } else {
            if (nx.textContent) txt += nx.textContent + " ";
          }
          nx = nx.nextElementSibling;
        }
        if (txt.length > 100) sections.push({ heading: heading, text: txt.trim() });
      }
    }
  }
  var figureUrls = [];
  for (var i = 0; i < sels.figures.length; i++) {
    var figs = document.querySelectorAll(sels.figures[i]);
    for (var k = 0; k < figs.length; k++) {
      var img = figs[k].querySelector("img");
      if (!img) continue;
      var src = img.src || img.getAttribute("data-src") || (img.getAttribute("srcset") || "").split(",")[0].trim();
      if (!src || src.indexOf("logo") >= 0 || src.indexOf("icon") >= 0) continue;
      var cap = (figs[k].querySelector("figcaption, .caption") || {}).textContent || "";
      var id = figs[k].id || ("fig-" + (figureUrls.length + 1));
      figureUrls.push({ id: id, caption: cap.trim(), imgUrl: src });
    }
  }
  var references = [];
  for (var i = 0; i < sels.references.length; i++) {
    var refs = document.querySelectorAll(sels.references[i]);
    if (refs.length > 0) {
      for (var r = 0; r < refs.length; r++) { var t = (refs[r].textContent || "").trim(); if (t.length > 10) references.push(t); }
      break;
    }
  }
  return { title: title, abstract: abstract, sections: sections, figureUrls: figureUrls, references: references };
}`;
