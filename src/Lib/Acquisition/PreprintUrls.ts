/**
 * Deterministic PDF URL construction for preprint servers.
 *
 * Some preprint servers use stable URL patterns that let us derive the PDF URL
 * directly from the DOI, skipping Unpaywall/SciHub resolve chains that have
 * proven unreliable for these all-OA sources.
 *
 * Pre-trace evidence: 6/6 bioRxiv DOIs failed via Unpaywall resolution despite
 * being 100% OA. Direct URL construction sidesteps the broken resolve path.
 *
 * Coverage rationale: include only servers where the PDF URL is deterministically
 * derivable from the DOI alone. Servers requiring auth (SSRN), internal item IDs
 * (ChemRxiv), or page scraping (TechRxiv, OSF) are intentionally excluded —
 * they fall through to the regular resolve chain.
 */

/**
 * Construct a direct PDF URL for known preprint DOIs.
 * Returns null when the DOI is not from a preprint server we recognize,
 * leaving the regular resolve chain (Unpaywall/SciHub) to handle it.
 */
export function getPreprintPdfUrl(doi: string | null, journal: string | null): string | null {
  if (doi == null) return null;

  // bioRxiv / medRxiv — share 10.1101, distinguish by journal name
  if (doi.startsWith("10.1101/")) {
    const host = journal != null && /medrxiv/i.test(journal) ? "www.medrxiv.org" : "www.biorxiv.org";
    // No version suffix → server redirects to latest revision
    return `https://${host}/content/${doi}.full.pdf`;
  }

  // arXiv — DOI suffix encodes arxiv_id as "arXiv.{id}" (case-insensitive per DOI spec)
  const arxivMatch = /^10\.48550\/arxiv\.(.+)$/i.exec(doi);
  if (arxivMatch?.[1] != null && arxivMatch[1].length > 0) {
    return `https://arxiv.org/pdf/${arxivMatch[1]}`;
  }

  // Research Square — DOI suffix is "rs.3.rs-{id}/v{N}" or just "rs-{id}".
  // Version is optional; default to v1 when absent.
  if (doi.startsWith("10.21203/")) {
    const idMatch = /\b(rs-\d+)\b/i.exec(doi);
    if (idMatch != null) {
      const vMatch = /\/v(\d+)\b/i.exec(doi);
      const v = vMatch?.[1] ?? "1";
      return `https://www.researchsquare.com/article/${idMatch[1]?.toLowerCase()}/v${v}.pdf`;
    }
  }

  return null;
}
