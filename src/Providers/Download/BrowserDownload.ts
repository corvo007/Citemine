import { getBrowser, closeBrowser } from "@/Lib/Browser";
import { validateDownloadUrl } from "@/Lib/UrlValidation";
import { sniffContent } from "@/Lib/ContentSniff";
import { classifyHtmlBytes } from "@/Lib/HtmlChallengeDetector";
import { readFile, writeFile } from "node:fs/promises";
import type { DownloadAdapter } from "./types";
import type { Page } from "patchright";
import { log } from "@/Lib/Logger";

export const adapter: DownloadAdapter = { download: downloadWithBrowser };

export { closeBrowser };

/**
 * Download a PDF via headless browser (Patchright — anti-bot stealth).
 *
 * Handles three scenarios:
 *   1. Direct PDF response (Content-Type: application/pdf)
 *   2. Browser download event (file save triggered by page)
 *   3. HTML page with embedded PDF link — follows redirects, waits for PDF content
 */
export async function downloadWithBrowser(
  url: string,
  savePath: string,
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<void> {
  if (url.length === 0) throw new Error("Empty URL");
  if (signal?.aborted === true) throw new Error("Download aborted");

  const browser = await getBrowser();
  const context = await browser.newContext({
    acceptDownloads: true,
    userAgent:
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
  });

  try {
    const page = await context.newPage();

    // Set up download listener BEFORE navigation
    let downloadBuffer: Uint8Array | null = null;
    const downloadDone = new Promise<void>((resolve) => {
      page.on("download", async (dl) => {
        try {
          const tmpPath = await dl.path();
          if (tmpPath !== null) {
            downloadBuffer = new Uint8Array(await readFile(tmpPath));
          }
        } catch (err) {
          log.warn(
            { module: "BrowserDownload" },
            `Download event read failed: ${err instanceof Error ? err.message : err}`,
          );
        }
        resolve();
      });
    });

    // Navigate
    let response;
    try {
      response = await page.goto(url, { timeout: timeoutMs, waitUntil: "domcontentloaded" });
    } catch (err) {
      log.warn(
        { module: "BrowserDownload" },
        `Navigation error (may be download-triggered): ${err instanceof Error ? err.message : err}`,
      );
    }

    // Case 1: Direct PDF response
    if (response != null) {
      const ct = response.headers()["content-type"] ?? "";
      if (ct.includes("application/pdf") || ct.includes("application/octet-stream")) {
        const body = await response.body();
        validatePdfBuffer(body, url);
        await writeFile(savePath, body);
        return;
      }
    }

    // Case 2: Download triggered by page
    const raceResult = await Promise.race([
      downloadDone.then(() => "download" as const),
      sleep(timeoutMs).then(() => "timeout" as const),
    ]);

    if (raceResult === "download" && downloadBuffer !== null) {
      validatePdfBuffer(downloadBuffer, url);
      await writeFile(savePath, downloadBuffer);
      return;
    }

    // Case 3: HTML page — look for PDF iframe or meta-refresh redirect
    const pdfUrl = await findPdfLinkInPage(page);
    if (pdfUrl != null) {
      validateDownloadUrl(pdfUrl); // SSRF check on second-hop URL
      log.debug({ module: "BrowserDownload" }, `Found embedded PDF link: ${pdfUrl.slice(0, 80)}`);
      const pdfResponse = await page.goto(pdfUrl, { timeout: timeoutMs, waitUntil: "load" });
      if (pdfResponse != null) {
        const body = await pdfResponse.body();
        validatePdfBuffer(body, url);
        await writeFile(savePath, body);
        return;
      }
    }

    throw new Error(`Browser failed to obtain PDF from ${url}`);
  } finally {
    await context.close();
  }
}

/** Search the rendered page for PDF links (iframe src, meta redirect, download buttons) */
async function findPdfLinkInPage(page: Page): Promise<string | null> {
  return page.evaluate(`(() => {
    const iframe = document.querySelector('iframe[src*=".pdf"], iframe[src*="pdf"]');
    if (iframe && iframe.src && iframe.src.length > 0) return iframe.src;

    const meta = document.querySelector('meta[http-equiv="refresh"]');
    if (meta) {
      const match = (meta.getAttribute("content") || "").match(/url=(.+)/i);
      if (match && match[1]) return match[1];
    }

    const links = document.querySelectorAll('a[href*=".pdf"], a[href*="/pdf/"], a[download]');
    for (const link of links) {
      if (link.href && link.href.length > 0) return link.href;
    }

    const embed = document.querySelector('embed[src*=".pdf"], object[data*=".pdf"]');
    if (embed) {
      const src = embed.getAttribute("src") || embed.getAttribute("data");
      if (src && src.length > 0) return src;
    }

    return null;
  })()`) as Promise<string | null>;
}

function validatePdfBuffer(buffer: Uint8Array, url: string): void {
  if (buffer.byteLength === 0) {
    throw new Error(`PDF download empty: ${url}`);
  }
  const sniffed = sniffContent(buffer);
  if (sniffed !== "pdf") {
    const tag = sniffed === "html" ? classifyHtmlBytes(buffer, url) : sniffed;
    throw new Error(`Downloaded content is not a PDF (${tag}): ${url}`);
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
