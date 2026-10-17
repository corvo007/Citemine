/** Identical contextual prefix for stored views and their input-budget checks. */
export function buildContextPrefix(title: string | undefined, caption: string | null): string {
  const parts: string[] = [];
  if (title != null && title.length > 0) parts.push(title);
  if (caption != null && caption.length > 0) parts.push(caption);
  if (parts.length === 0) return "";
  return parts.join(" > ") + ": ";
}
