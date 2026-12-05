/**
 * The fixed todo plans the reviewer and the revision agent start from. The English descriptions are
 * what the model reads; the page words these items in its own language by id and description.
 */
export const REVIEW_DIMENSIONS = [
  { id: "D1", description: "D1 Synthesis quality" },
  { id: "D2", description: "D2 Balance and bias" },
  { id: "D3", description: "D3 Accuracy and hedging" },
  { id: "D4", description: "D4 Citation integrity" },
  { id: "D5", description: "D5 Writing quality" },
] as const;

export const DISPOSITIONS_ITEM_ID = "dispositions";
const DISPOSITIONS_ITEM_PREFIX = "One disposition for each required issue: ";

export function dispositionsItemDescription(issueIds: readonly string[]): string {
  return `${DISPOSITIONS_ITEM_PREFIX}${issueIds.join(", ")}`;
}

/** The issue ids a dispositions item lists; null for any other item. */
export function dispositionsItemIssueIds(item: { id: string; description: string }): string | null {
  if (item.id !== DISPOSITIONS_ITEM_ID || !item.description.startsWith(DISPOSITIONS_ITEM_PREFIX)) return null;
  return item.description.slice(DISPOSITIONS_ITEM_PREFIX.length);
}
