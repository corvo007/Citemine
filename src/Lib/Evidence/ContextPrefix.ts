/** Identical contextual prefix for stored views and their input-budget checks. */
export function buildContextPrefix(title: string | undefined, caption: string | null): string {
  const parts: string[] = [];
  if (title != null && title.trim().length > 0) parts.push(title.replace(/\s+/gu, " ").trim());
  if (caption != null && caption.trim().length > 0) parts.push(caption.replace(/\s+/gu, " ").trim());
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

/** A title's letters and digits, without tags (literal or escaped) or character references. Matching only. */
function titleLetters(text: string): string {
  return text
    .replace(/<\/?[a-z][^<>]*>|&lt;\/?[a-z].*?&gt;|&#?\w+;/giu, "")
    .replace(/[^\p{L}\p{N}]/gu, "")
    .toLowerCase();
}

/**
 * The title as the stored header spells it. Views keep the title they were projected with, which
 * can differ from the paper's current one in markup only ("&lt;i&gt;in vivo&lt;/i&gt;" or "^(18)F"
 * against "in vivo" or "18F"), so the header is then found by the title's letters and digits.
 */
function headerTitle(content: string, title: string): string | null {
  if (content.startsWith(title)) return title;
  const target = titleLetters(title);
  if (target.length === 0) return null;
  for (const boundary of content.matchAll(/ > |: /gu)) {
    const letters = titleLetters(content.slice(0, boundary.index));
    if (letters === target) return content.slice(0, boundary.index);
    if (letters.length > target.length) return null;
  }
  return null;
}

/** The stored header's section (null when it names none) and the passage after the header. */
export function splitContextPrefix(
  content: string,
  title: string | null | undefined,
): { section: string | null; body: string } {
  const stored = title == null || title.length === 0 ? null : headerTitle(content, title);
  if (stored == null) return { section: null, body: content };
  const header = new RegExp(
    `^${escapeRegExp(stored)}(?: > ((?:(?!\\r?\\n\\s*\\r?\\n)[\\s\\S]){1,1000}?)(?::(?:\\s+|$)|$)|: )`,
    "u",
  ).exec(content);
  if (header == null) return { section: null, body: content };
  const sectionRaw = header[1] ?? null;
  const section = sectionRaw != null ? sectionRaw.replace(/\s+/gu, " ").trim() || null : null;
  return { section, body: content.slice(header[0].length) };
}
