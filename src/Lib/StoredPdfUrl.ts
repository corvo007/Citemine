/** Whether the PDF route can serve a paper stored here: a local .pdf, not a web page or nothing. */
export function isLocalPdfLocation(fileLocation: string | null | undefined): boolean {
  return (
    fileLocation != null &&
    fileLocation.length > 0 &&
    !/^https?:\/\//i.test(fileLocation) &&
    fileLocation.toLowerCase().endsWith(".pdf")
  );
}

/** The app route serving a paper's stored PDF, or null when it has none to serve. */
export function storedPdfUrl(paperId: string, hasLocalPdf: boolean): string | null {
  return hasLocalPdf ? `/api/papers/${paperId}/pdf` : null;
}
