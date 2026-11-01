import { useTranslation } from "react-i18next";
import { Badge } from "@/Components/Ui";
import type { EvidenceRationale } from "../../../../src/Types/EvidenceRationale";
import { conceptRuns, type ConceptGroups } from "./Concepts";

/** A passage's text with the run's retrieval concepts marked. */
export function ConceptText({ text, concepts }: { text: string; concepts: ConceptGroups }) {
  if (concepts.length === 0) return text;
  return conceptRuns(text, concepts).map((run, index) =>
    run.term ? (
      <mark key={index} className="rounded-sm bg-accent-soft text-ink">
        {run.text}
      </mark>
    ) : (
      run.text
    ),
  );
}

function tableCells(row: string): string[] {
  return row
    .split("|")
    .map((cell) => cell.trim())
    .filter((cell, index, cells) => cell.length > 0 || (index > 0 && index < cells.length - 1));
}

/**
 * Why a list-only passage bears on the question: the aspects it addresses and the span of it the
 * model picked (a table row under its header). The aspects nearly every passage gives are named above
 * the list instead; a passage that does not give one says so. Nothing when the span was not found in the passage.
 */
export function RationaleBlock({
  rationale,
  shared = [],
}: {
  rationale: EvidenceRationale;
  /** The run's aspects nearly every relevant passage gives. */
  shared?: readonly string[];
}) {
  const { t } = useTranslation();
  if (rationale.quote == null) return null;
  const tags = rationale.aspects.filter((aspect) => !shared.includes(aspect));
  const notGiven = rationale.relevance === "none" ? [] : shared.filter((aspect) => !rationale.aspects.includes(aspect));
  return (
    <div className="mt-2 border-l-2 border-accent/50 pl-2.5" aria-label={t("search.whyRelevant")}>
      {tags.length > 0 && (
        <div className="mb-1 flex flex-wrap gap-1">
          {tags.map((aspect) => (
            <Badge key={aspect} tone="outline">
              {aspect}
            </Badge>
          ))}
        </div>
      )}
      {rationale.quoteHeader != null ? (
        <div className="overflow-x-auto">
          <table className="text-[11px] leading-snug text-ink">
            <thead className="text-faint">
              <tr>
                {tableCells(rationale.quoteHeader).map((cell, index) => (
                  <th key={index} className="pr-3 text-left font-medium">
                    {cell}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rationale.quote.split("\n").map((row, rowIndex) => (
                <tr key={rowIndex}>
                  {tableCells(row).map((cell, index) => (
                    <td key={index} className="pr-3 tabular-nums">
                      {cell}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="text-xs leading-relaxed text-ink">{rationale.quote}</p>
      )}
      {notGiven.length > 0 && (
        <p className="mt-1 text-[11px] text-faint">{t("search.aspectsNotGiven", { aspects: notGiven.join(" · ") })}</p>
      )}
    </div>
  );
}
