export interface OutlineEntry {
  level: 1 | 2 | 3;
  text: string;
  id: string;
}

/** Stable slug for a heading: lowercase, CJK and alphanumerics kept, everything else collapsed to "-". */
export function headingSlug(text: string): string {
  return (
    text
      .trim()
      .toLowerCase()
      .replace(/\[(?:ctx|meta)-[A-Za-z0-9_-]+\]/g, "")
      .replace(/[^\p{L}\p{N}]+/gu, "-")
      .replace(/^-+|-+$/g, "") || "section"
  );
}

/** Headings (levels 1–3) of a markdown document, in order, skipping fenced code blocks. */
export function readOutline(markdown: string): OutlineEntry[] {
  const entries: OutlineEntry[] = [];
  const seen = new Map<string, number>();
  let inFence = false;
  for (const line of markdown.split("\n")) {
    if (/^\s*```/.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    const match = /^(#{1,3})\s+(.+?)\s*#*\s*$/.exec(line);
    if (match == null) continue;
    const level = match[1]?.length ?? 1;
    const text = (match[2] ?? "").replace(/\[(?:ctx|meta)-[A-Za-z0-9_-]+\]/g, "").trim();
    if (text.length === 0) continue;
    const base = headingSlug(text);
    const count = seen.get(base) ?? 0;
    seen.set(base, count + 1);
    entries.push({ level: level === 1 ? 1 : level === 2 ? 2 : 3, text, id: count === 0 ? base : `${base}-${count}` });
  }
  return entries;
}

/** The answer body without a leading H1: the page renders the question as the title, so a model-written one repeats it. */
export function stripLeadingTitle(markdown: string): string {
  const match = /^\s*#\s[^\n]*\n?/.exec(markdown);
  return match == null ? markdown : markdown.slice(match[0].length);
}
