import { getBrowser, closeBrowser } from "@/Lib/Browser";
import { readFileSync } from "node:fs";
import { writeFile } from "node:fs/promises";

export { closeBrowser };

/**
 * Download a PDF via headless browser (for anti-bot protected sites).
 * Uses Patchright — a patched Playwright that bypasses Cloudflare, DataDome, Akamai, etc.
 * Handles both inline PDF responses and download-triggered PDFs.
 */
export async function downloadWithBrowser(url: string, savePath: string, timeoutMs: number): Promise<void> {
  const browser = await getBrowser();
  const context = await browser.newContext({ acceptDownloads: true });

  try {
    const page = await context.newPage();

    // Set up download listener BEFORE navigation
    let downloadBuffer: Uint8Array | null = null;
    const downloadDone = new Promise<void>((resolve) => {
      page.on("download", async (dl) => {
        const tmpPath = await dl.path();
        if (tmpPath !== null) {
          downloadBuffer = new Uint8Array(readFileSync(tmpPath));
        }
        resolve();
      });
    });

    // Navigate to PDF URL
    let response;
    try {
      response = await page.goto(url, { timeout: timeoutMs, waitUntil: "load" });
    } catch {
      // Navigation may abort when download triggers — check download buffer below
    }

    // Case 1: Direct PDF response (inline)
    if (response !== null && response !== undefined) {
      const ct = response.headers()["content-type"] ?? "";
      if (ct.includes("application/pdf") || ct.includes("application/octet-stream")) {
        const body = await response.body();
        validatePdfBuffer(body, url);
        await writeFile(savePath, body);
        return;
      }
    }

    // Case 2: Download was triggered — wait for it
    const raceResult = await Promise.race([
      downloadDone.then(() => "download" as const),
      sleep(timeoutMs).then(() => "timeout" as const),
    ]);

    if (raceResult === "download" && downloadBuffer !== null) {
      validatePdfBuffer(downloadBuffer, url);
      await writeFile(savePath, downloadBuffer);
      return;
    }

    throw new Error(`Browser failed to obtain PDF from ${url}`);
  } finally {
    await context.close();
  }
}

function validatePdfBuffer(buffer: Uint8Array, url: string): void {
  if (buffer.byteLength === 0) {
    throw new Error(`PDF download empty: ${url}`);
  }
  const header = buffer.slice(0, 5);
  const magic = String.fromCharCode(...header);
  if (!magic.startsWith("%PDF")) {
    throw new Error(`Downloaded file is not a PDF (got "${magic.slice(0, 10)}"): ${url}`);
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
