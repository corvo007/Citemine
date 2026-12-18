import { basename, join } from "node:path";
import { resolveDataDir } from "@/Lib/Paths";

/** Directory under the data dir where extracted images for a PDF are stored. */
export function deriveMediaDir(pdfPath: string): string {
  const baseName = basename(pdfPath).replace(/\.pdf$/i, "");
  return join(resolveDataDir(), "media", baseName);
}
