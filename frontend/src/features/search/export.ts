import { splitAnswerCitations } from "./citations";
import { paperChipLabel } from "@/lib/paperLabel";

export interface ExportableEvidence {
  contextId: string;
  rank: number;
  docTitle?: string | null;
  docAuthors?: string[] | null;
  docYear?: number | null;
  docJournal?: string | null;
  docDoi?: string | null;
}

/**
 * Plain-text export of an answer: inline [ctx-…] markers become numbered [n] citations and a
 * reference list is appended, numbered by first appearance so the text reads like a manuscript.
 */
export function buildAnswerExport(
  answer: string,
  evidence: readonly ExportableEvidence[],
  referencesHeading: string,
): string {
  const byId = new Map(evidence.map((item) => [item.contextId, item]));
  const byRank = new Map(evidence.map((item) => [item.rank, item]));
  const order: ExportableEvidence[] = [];
  const numberOf = new Map<string, number>();
  const body = splitAnswerCitations(answer)
    .map((part) => {
      if (part.type === "text") return part.text;
      const item = part.rank != null ? byRank.get(part.rank) : byId.get(part.contextId);
      if (item == null) return "";
      let number = numberOf.get(item.contextId);
      if (number == null) {
        number = order.length + 1;
        numberOf.set(item.contextId, number);
        order.push(item);
      }
      return `[${number}]`;
    })
    .join("");
  if (order.length === 0) return body.trim();
  const references = order.map((item, index) => `${index + 1}. ${formatReference(item)}`).join("\n");
  return `${body.trim()}\n\n${referencesHeading}\n${references}`;
}

export function formatReference(item: ExportableEvidence): string {
  const authors = item.docAuthors?.slice(0, 3).join(", ") ?? "";
  const etAl = (item.docAuthors?.length ?? 0) > 3 ? " et al." : "";
  const parts = [
    authors.length > 0 ? `${authors}${etAl}` : paperChipLabel(item.docAuthors, item.docYear, "Unknown"),
    item.docYear != null ? `(${item.docYear})` : null,
    item.docTitle,
    item.docJournal,
    item.docDoi != null ? `https://doi.org/${item.docDoi}` : null,
  ];
  return parts.filter((part): part is string => typeof part === "string" && part.length > 0).join(". ");
}
