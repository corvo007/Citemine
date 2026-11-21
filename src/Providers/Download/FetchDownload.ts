import { withRetry } from "@/Lib/Concurrency/Retry";
import { http } from "@/Lib/HttpClient";
import { writeFile } from "node:fs/promises";
import { validateDownloadUrl } from "@/Lib/Acquisition/UrlValidation";
import { sniffContent } from "@/Lib/Acquisition/ContentSniff";
import { classifyHtmlBytes } from "@/Lib/Acquisition/HtmlChallengeDetector";
import { isFastFailHost } from "@/Lib/Acquisition/PaywallHosts";
import { log } from "@/Lib/Logger";
import type { DownloadAdapter, DownloadMeta } from "./Types";

export const adapter: DownloadAdapter = { download: downloadWithFetch };

/** Hostnames that serve HTML login pages while claiming Content-Type: application/pdf */
const PDF_URL_BLACKLIST: ReadonlySet<string> = new Set(["link.springer.com"]);

function isPdfUrlBlacklisted(url: string): boolean {
  try {
    return PDF_URL_BLACKLIST.has(new URL(url).hostname);
  } catch {
    return true;
  }
}

/**
 * HEAD-check a URL to verify it likely serves a PDF.
 * Returns true if Content-Type suggests PDF or is ambiguous (octet-stream, missing).
 * Returns false if Content-Type is clearly HTML/text (saves a full download).
 * Never throws — returns true on network errors (let the real download handle failures).
 */
export async function headCheckPdfUrl(url: string, timeoutMs = 5000): Promise<boolean> {
  try {
    validateDownloadUrl(url);
  } catch (err) {
    log.debug({ module: "Download" }, `PDF HEAD skipped, URL rejected: ${(err as Error).message}`);
    return true; // the download path re-validates and reports the rejection
  }
  if (isPdfUrlBlacklisted(url)) return false;
  try {
    const response = await http.fetch(url, {
      method: "HEAD",
      timeout: timeoutMs,
      redirect: "follow",
    });
    // Some asset servers do not implement HEAD; let GET perform byte validation.
    if (response.status === 405 || response.status === 501) return true;
    if (!response.ok) {
      log.debug({ module: "Download" }, `PDF HEAD HTTP ${response.status}: ${url}`);
      return false;
    }
    const ct = (response.headers.get("content-type") ?? "").toLowerCase();
    if (ct.startsWith("text/html") || ct.startsWith("text/plain") || ct.startsWith("application/json")) {
      log.debug({ module: "Download" }, `PDF HEAD content type ${ct}: ${url}`);
      return false;
    }
    return true;
  } catch (err) {
    log.debug({ module: "Download" }, `PDF HEAD failed, letting the download try: ${(err as Error).message}`);
    return true;
  }
}

/** Download a PDF from URL to local path using fetch, validates the file is actually a PDF */
export async function downloadWithFetch(
  url: string,
  savePath: string,
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<DownloadMeta> {
  if (isPdfUrlBlacklisted(url)) throw new Error(`Blacklisted PDF host: ${new URL(url).hostname}`);
  // Hosts gated by TLS fingerprint + institutional token — fetch path always
  // fails. Throw fast so DownloadDispatch can fall through to the Browser
  // provider (which uses the user's authenticated session).
  if (isFastFailHost(url)) {
    throw new Error(`Fast-fail host (no fetch bypass): ${new URL(url).hostname}`);
  }
  return withRetry(
    async () => {
      const response = await http.fetch(url, {
        timeout: timeoutMs,
        signal: signal ?? undefined,
      });
      if (!response.ok) {
        throw new Error(`PDF download failed: ${response.status} from ${url}`);
      }
      const buffer = await response.arrayBuffer();

      if (buffer.byteLength === 0) {
        throw new Error(`PDF download empty: ${url}`);
      }
      const bytes = new Uint8Array(buffer);
      const sniffed = sniffContent(bytes);
      if (sniffed !== "pdf") {
        const tag = sniffed === "html" ? classifyHtmlBytes(bytes, url, response.headers) : sniffed;
        throw new Error(`Downloaded content is not a PDF (${tag}): ${url}`);
      }

      await writeFile(savePath, Buffer.from(buffer));
      return { httpStatus: response.status, bodySize: buffer.byteLength };
    },
    {
      label: "PDF download",
      attempts: 2,
      baseDelayMs: 2000,
      signal,
      shouldRetry: (err) => {
        if (err.name === "AbortError") return false;
        const msg = err.message;
        // PMC PDF URLs may return HTML due to rate limiting — retry those
        if (msg.includes("is not a PDF") && url.includes("pmc.ncbi.nlm.nih.gov")) return true;
        // Don't retry: not-a-PDF (non-PMC), 403 (publisher block), 404
        return !(msg.includes("is not a PDF") || msg.includes(": 403") || msg.includes(": 404"));
      },
    },
  );
}
