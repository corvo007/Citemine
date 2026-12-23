/** Conservative DOI identity for local lookups; never infer identity from a title. */
export function normalizeDoiIdentity(value: string): string | null {
  let doi = value.trim().replace(/^doi:\s*/i, "");
  if (/^https?:\/\//i.test(doi)) {
    const url = URL.parse(doi);
    if (url == null || !/^(dx\.)?doi\.org$/i.test(url.hostname)) return null;
    try {
      doi = decodeURIComponent(url.pathname.slice(1));
    } catch {
      return null; // Malformed URL encoding cannot establish a DOI identity.
    }
  }
  return /^10\.\d{4,9}\/\S+$/i.test(doi) ? doi.toLowerCase() : null;
}
