import { createReadStream, statSync } from "node:fs";
import type { Context } from "hono";

/**
 * A stored file as a response: streamed, never read whole into memory (PDFs reach 68 MB), with an
 * ETag (size and mtime) and `no-cache`, so a browser that has the file revalidates and gets a 304
 * instead of downloading it again. Revalidating rather than caching for a fixed time: a paper deleted
 * and added again may serve another file at the same URL.
 */
export function fileResponse(c: Context, path: string, headers: Record<string, string>): Response {
  const stat = statSync(path);
  const etag = `W/"${stat.size.toString(16)}-${Math.trunc(stat.mtimeMs).toString(16)}"`;
  const validators = { ETag: etag, "Cache-Control": "private, no-cache" };
  const known = (c.req.header("If-None-Match") ?? "").split(",").map((tag) => tag.trim());
  if (known.includes(etag) || known.includes("*")) return new Response(null, { status: 304, headers: validators });
  return new Response(fileStream(path), {
    headers: { ...headers, ...validators, "Content-Length": String(stat.size) },
  });
}

/** The file as a web stream that reads a chunk when the client takes one (backpressure), closed on cancel. */
function fileStream(path: string): ReadableStream<Uint8Array> {
  const file = createReadStream(path);
  const chunks = file[Symbol.asyncIterator]();
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      const next = await chunks.next();
      if (next.done === true) controller.close();
      else controller.enqueue(next.value);
    },
    cancel() {
      file.destroy();
    },
  });
}
