import type { z } from "zod";
import { log } from "@/Lib/Logger";

/**
 * Validate a list item by item: one malformed record (a CrossRef component without a title, an
 * unresolved S2 reference) must not discard every valid record returned with it. Skipped items
 * are counted and logged with the first failing path.
 */
export function parseEach<T extends z.ZodType>(schema: T, items: readonly unknown[], label: string): z.infer<T>[] {
  const valid: z.infer<T>[] = [];
  let skipped = 0;
  let firstIssue = "";
  for (const item of items) {
    const parsed = schema.safeParse(item);
    if (parsed.success) {
      valid.push(parsed.data);
      continue;
    }
    skipped++;
    if (firstIssue === "") {
      const issue = parsed.error.issues[0];
      firstIssue = issue != null ? `${issue.path.join(".")}: ${issue.message}` : parsed.error.message;
    }
  }
  if (skipped > 0)
    log.warn({ module: "ParseEach" }, `${label}: skipped ${skipped}/${items.length} malformed items (${firstIssue})`);
  return valid;
}
