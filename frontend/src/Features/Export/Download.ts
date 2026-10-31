/** Hand a file to the browser's downloads. */
export function saveFile(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  document.body.append(link);
  link.click();
  link.remove();
  // The download has started from the URL by the time the click returns, but Safari reads it a little later.
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** The local date as YYYY-MM-DD. */
export function formatDay(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

/** "First 40 characters of the question-2026-10-26.docx", without what file systems reject. */
export function exportFileName(question: string, extension: string, date: Date): string {
  const stem = [...question.replace(/[\\/:*?"<>|\s]+/gu, " ").trim()].slice(0, 40).join("").trim();
  return `${stem.length > 0 ? stem : "CiteMine"}-${formatDay(date)}.${extension}`;
}
