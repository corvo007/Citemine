/**
 * A section title without the number its report heading carries ("3. ", "2.1) "). A number that
 * opens the title itself stays: "20–30 ppm 阈值", "2.5 Gy 照射", "2024 年进展".
 */
export function stripSectionNumber(title: string): string {
  return title.trim().replace(/^\d+(?:\.\d+)*[.)](?!\d)\s*/u, "");
}

/**
 * A section title as the outline, the reviewer, the revision and the report each write it, for
 * matching one against another: numbering, case, quotes and dash variants aside.
 */
export function normalizedSectionTitle(title: string): string {
  return stripSectionNumber(title)
    .normalize("NFKC")
    .toLowerCase()
    .replace(/['"`‘’“”]/gu, "")
    .replace(/[‐‑‒–—―−]/gu, "-")
    .replace(/\s+/gu, " ");
}
