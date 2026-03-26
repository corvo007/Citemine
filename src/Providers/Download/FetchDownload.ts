import { withRetry } from "@/Lib/Retry";
import { writeFile } from "node:fs/promises";

/** Hostnames that serve HTML login pages while claiming Content-Type: application/pdf */
const PDF_URL_BLACKLIST: ReadonlySet<string> = new Set(["link.springer.com"]);

function isPdfUrlBlacklisted(url: string): boolean {
  try {
    return PDF_URL_BLACKLIST.has(new URL(url).hostname);
  } catch {
    return false;
  }
}

/**
 * HEAD-check a URL to verify it likely serves a PDF.
 * Returns true if Content-Type suggests PDF or is ambiguous (octet-stream, missing).
 * Returns false if Content-Type is clearly HTML/text (saves a full download).
 * Never throws — returns true on network errors (let the real download handle failures).
 */
export async function headCheckPdfUrl(url: string, timeoutMs = 5000): Promise<boolean> {
  if (isPdfUrlBlacklisted(url)) return false;
  try {
    const response = await fetch(url, {
      method: "HEAD",
      signal: AbortSignal.timeout(timeoutMs),
      redirect: "follow",
    });
    if (!response.ok) return false;
    const ct = (response.headers.get("content-type") ?? "").toLowerCase();
    if (ct.startsWith("text/html") || ct.startsWith("text/plain") || ct.startsWith("application/json")) {
      return false;
    }
    return true;
  } catch {
    return true; // Network error on HEAD — let the real download try
  }
}

/** Download a PDF from URL to local path using fetch, validates the file is actually a PDF */
export async function downloadWithFetch(
  url: string,
  savePath: string,
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<void> {
  if (isPdfUrlBlacklisted(url)) throw new Error(`Blacklisted PDF host: ${new URL(url).hostname}`);
  return withRetry(
    async () => {
      // Combine caller's abort signal with timeout signal
      const timeoutSignal = AbortSignal.timeout(timeoutMs);
      const effectiveSignal = signal != null ? AbortSignal.any([signal, timeoutSignal]) : timeoutSignal;
      const response = await fetch(url, {
        signal: effectiveSignal,
      });
      if (!response.ok) {
        throw new Error(`PDF download failed: ${response.status} from ${url}`);
      }
      const buffer = await response.arrayBuffer();

      if (buffer.byteLength === 0) {
        throw new Error(`PDF download empty: ${url}`);
      }
      const header = new Uint8Array(buffer, 0, Math.min(5, buffer.byteLength));
      const magic = String.fromCharCode(...header);
      if (!magic.startsWith("%PDF")) {
        throw new Error(`Downloaded file is not a PDF (got "${magic.slice(0, 10)}"): ${url}`);
      }

      await writeFile(savePath, Buffer.from(buffer));
    },
    {
      label: "PDF download",
      attempts: 2,
      baseDelayMs: 2000,
      shouldRetry: (err) => {
        const msg = err.message;
        // Don't retry: not-a-PDF, 403 (publisher block), 404
        return !(msg.includes("is not a PDF") || msg.includes(": 403") || msg.includes(": 404"));
      },
    },
  );
}
