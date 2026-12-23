/** Exclude explicit supplementary assets, without guessing from a paper's title or DOI. */
export function isSupplementaryPdfUrl(value: string): boolean {
  try {
    const url = new URL(value);
    const path = decodeURIComponent(url.pathname);
    return (
      /\/(?:suppl(?:ement(?:ary)?)?|suppinfo|supplementary[-_]materials?|supplements)\//i.test(path) ||
      /(?:[-_.](?:s\d{3}|mmc\d+|suppl\d*|supp(?:lementary)?[-_]?\d*|esm\d*|moesm\d+[^/]*))\.pdf$/i.test(path) ||
      /\/suppl_file\//i.test(path)
    );
  } catch {
    // URL validity is checked by the download security boundary.
    return false;
  }
}

/** Europe PMC's legacy rendering endpoint is not a direct PDF asset. */
export function isLegacyPmcRenderUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return /(^|\.)europepmc\.org$/i.test(url.hostname) && url.searchParams.get("pdf") === "render";
  } catch {
    return false;
  }
}

export function isArticlePdfCandidate(url: string): boolean {
  return !isSupplementaryPdfUrl(url) && !isLegacyPmcRenderUrl(url);
}
