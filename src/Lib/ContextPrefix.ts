/** Identical contextual prefix for stored views and their input-budget checks. */
export function buildContextPrefix(title: string | undefined, caption: string | null): string {
  const parts: string[] = [];
  if (title != null && title.length > 0) parts.push(title);
  if (caption != null && caption.length > 0) parts.push(caption);
  if (parts.length === 0) return "";
  return parts.join(" > ") + ": ";
}

const escapeRegExp = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");

/**
 * The passage without its stored "Title > Section: " header, for readers who see the title and
 * section elsewhere. Without the section at hand, the header is matched by its title and shape.
 */
export function stripContextPrefix(content: string, title: string | null | undefined): string {
  return splitContextPrefix(content, title).body;
}

/** The stored header's section (null when it names none) and the passage after the header. */
export function splitContextPrefix(
  content: string,
  title: string | null | undefined,
): { section: string | null; body: string } {
  if (title == null || title.length === 0 || !content.startsWith(title)) return { section: null, body: content };
  const header = new RegExp(`^${escapeRegExp(title)}(?: > ([^\\n]{1,300}?))?: `, "u").exec(content);
  if (header == null) return { section: null, body: content };
  return { section: header[1] ?? null, body: content.slice(header[0].length) };
}
