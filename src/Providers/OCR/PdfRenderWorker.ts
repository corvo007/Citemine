/**
 * PDF rendering worker — runs mupdf in a dedicated thread to avoid blocking the main event loop.
 * Used by LocalExtractor to pipeline rendering and ONNX inference.
 *
 * Protocol (via parentPort messages):
 *   Request:  { id, pdfPath, pageNum }
 *   Response: { id, pngBuffer, width, height, textLines }
 */

import { parentPort } from "node:worker_threads";
import * as mupdf from "mupdf";
import { readFileSync } from "node:fs";

// Must match PipelineConstants.PDF_RENDER_ZOOM — Worker cannot import from @/ aliases
const PDF_RENDER_ZOOM = 2.0;

interface RenderRequest {
  id: number;
  pdfPath: string;
  pageNum: number;
}

interface TextLine {
  text: string;
  x: number;
  y: number;
  w: number;
  h: number;
  font?: { name: string; family: string; size: number; weight: string; style: string };
}

// Cache document to avoid reopening for each page
let cachedPath: string | null = null;
let cachedDoc: mupdf.PDFDocument | null = null;

function getDoc(pdfPath: string): mupdf.PDFDocument {
  if (cachedPath === pdfPath && cachedDoc != null) return cachedDoc;
  if (cachedDoc != null) {
    try {
      cachedDoc.destroy();
    } catch {
      /* best effort */
    }
  }
  cachedPath = pdfPath;
  cachedDoc = mupdf.Document.openDocument(readFileSync(pdfPath), "application/pdf") as mupdf.PDFDocument;
  return cachedDoc;
}

function renderPage(pdfPath: string, pageNum: number) {
  const doc = getDoc(pdfPath);
  const page = doc.loadPage(pageNum);

  // Render to PNG
  const pixmap = page.toPixmap(
    mupdf.Matrix.scale(PDF_RENDER_ZOOM, PDF_RENDER_ZOOM),
    mupdf.ColorSpace.DeviceRGB,
    false,
    true,
  );
  const pngBuffer = Buffer.from(pixmap.asPNG());
  const width = pixmap.getWidth();
  const height = pixmap.getHeight();

  // Extract text
  const stext = page.toStructuredText("preserve-whitespace");
  const raw: unknown = JSON.parse(stext.asJSON());
  const json = raw as {
    blocks: Array<{
      type: string;
      lines?: Array<{
        bbox: { x: number; y: number; w: number; h: number };
        text?: string;
        font?: { name: string; family: string; size: number; weight: string; style: string };
      }>;
    }>;
  };

  const textLines: TextLine[] = [];
  for (const block of json.blocks) {
    if (block.type !== "text" || block.lines == null) continue;
    for (const line of block.lines) {
      const text = line.text ?? "";
      if (text.trim().length === 0) continue;
      textLines.push({ text, x: line.bbox.x, y: line.bbox.y, w: line.bbox.w, h: line.bbox.h, font: line.font });
    }
  }

  return { pngBuffer, width, height, textLines };
}

if (parentPort != null) {
  parentPort.on("message", (req: RenderRequest) => {
    try {
      const result = renderPage(req.pdfPath, req.pageNum);
      // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
      parentPort!.postMessage({ id: req.id, ...result }, [result.pngBuffer.buffer]);
    } catch (err) {
      // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
      parentPort!.postMessage({ id: req.id, error: (err as Error).message });
    }
  });
}
