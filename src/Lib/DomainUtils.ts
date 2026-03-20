/** Extract hostname without www prefix from a URL */
export function extractDomain(url: string | null): string | null {
  if (url == null) return null;
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return null;
  }
}

/** Parse year from various date formats (ISO, arXiv, PubMed etc.) */
export function parseYear(dateStr: string | undefined | null): number | null {
  if (dateStr == null || dateStr.length === 0) return null;
  if (/^\d{4}[-/]/.test(dateStr)) {
    const y = parseInt(dateStr.substring(0, 4), 10);
    return y >= 1900 && y <= 2100 ? y : null;
  }
  const match = dateStr.match(/\b((?:19|20)\d{2})\b/);
  if (match?.[1] != null) return parseInt(match[1], 10);
  return null;
}
