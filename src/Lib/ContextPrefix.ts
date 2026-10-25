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
  if (title == null || title.length === 0 || !content.startsWith(title)) return content;
  const header = new RegExp(`^${escapeRegExp(title)}(?: > [^\\n]{1,300}?)?: `, "u").exec(content);
  return header == null ? content : content.slice(header[0].length);
}
