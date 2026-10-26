/** The app route serving a paper's stored PDF; papers ingested from structured full text have none. */
export function storedPdfUrl(paperId: string, fulltextSource: string | null): string | null {
  return fulltextSource !== "html_api" ? `/api/papers/${paperId}/pdf` : null;
}
