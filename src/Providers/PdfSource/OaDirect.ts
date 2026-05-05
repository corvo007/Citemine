import type { PdfSourceAdapter } from "./types";
import { getPublisherByDoi } from "@/Lib/DoiPrefix";

/** Encode DOI for use in URL path segments (encode everything except `/`). */
function encodeDoiPath(doi: string): string {
  return doi.split("/").map(encodeURIComponent).join("/");
}

const OA_PDF_TEMPLATES: Record<string, (doi: string) => string | null> = {
  plos: (doi) => {
    const m = doi.match(/^10\.1371\/journal\.([a-z]+)\./);
    if (!m) return null;
    return `https://journals.plos.org/plos${m[1]}/article/file?id=${encodeURIComponent(doi)}&type=printable`;
  },
  frontiers: (doi) => `https://www.frontiersin.org/journals/articles/${encodeDoiPath(doi)}/pdf`,
  mdpi: (doi) => {
    const suffix = doi.replace(/^10\.3390\//, "");
    return `https://www.mdpi.com/${encodeURIComponent(suffix)}/pdf`;
  },
  bmc: (doi) => `https://link.springer.com/content/pdf/${encodeDoiPath(doi)}.pdf`,
  pnas: (doi) => `https://www.pnas.org/doi/pdf/${encodeDoiPath(doi)}`,
};

export const adapter: PdfSourceAdapter<"oa_direct"> = {
  async resolve(_config, doi) {
    const publisher = getPublisherByDoi(doi);
    if (publisher == null) return null;
    const template = OA_PDF_TEMPLATES[publisher];
    if (template == null) return null;
    return template(doi);
  },
};
