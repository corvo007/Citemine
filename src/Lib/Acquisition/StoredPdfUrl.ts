/** Whether a file name ends in .pdf in any letter case: a picked or uploaded "Paper.PDF" is a PDF. */
export function isPdfFileName(fileName: string): boolean {
  return fileName.toLowerCase().endsWith(".pdf");
}

/** Whether the PDF route can serve a paper stored here: a local .pdf, not a web page or nothing. */
export function isLocalPdfLocation(fileLocation: string | null | undefined): boolean {
  return (
    fileLocation != null &&
    fileLocation.length > 0 &&
    !/^https?:\/\//i.test(fileLocation) &&
    isPdfFileName(fileLocation)
  );
}

/** The app route serving a paper's stored PDF, or null when it has none to serve. */
export function storedPdfUrl(paperId: string, hasLocalPdf: boolean): string | null {
  return hasLocalPdf ? `/api/papers/${paperId}/pdf` : null;
}
