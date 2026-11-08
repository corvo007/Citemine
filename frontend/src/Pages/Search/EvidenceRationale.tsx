import { useTranslation } from "react-i18next";
import type { EvidenceRationale } from "@/Types/EvidenceRationale";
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
 * A short AI relevance note, with its checked source span available to expand.
 * Older runs that hold only a quote keep showing that quote. The passage's tags sit on the card's own tag row.
 */
export function RationaleBlock({
  rationale,
  findKey,
  showQuote = true,
}: {
  rationale: EvidenceRationale;
  findKey?: string;
  /**
   * The checked span under the note. An answer run leaves it out: its citations already open the passage
   * itself. The span still vets the note either way (a note whose span is not in the passage is dropped).
   */
  showQuote?: boolean;
}) {
  const { t } = useTranslation();
  const explanation = rationale.explanation?.trim() ?? "";
  const quote = showQuote ? rationale.quote : null;
  if (explanation.length === 0 && quote == null) return null;
  return (
    <div className="mt-2 border-l-2 border-accent/50 pl-2.5" aria-label={t("search.whyRelevant")}>
      {explanation.length > 0 && (
        <>
          <p className="mb-1 text-[10px] font-medium text-accent-ink">{t("search.aiRelevance")}</p>
          <p data-find-key={findKey} className="text-xs leading-relaxed text-ink">
            {explanation}
          </p>
        </>
      )}
      {quote != null && (
        <details
          open={explanation.length === 0 ? true : undefined}
          className="mt-1.5"
          onClick={(event) => event.stopPropagation()}
          onKeyDown={(event) => {
            if (event.key === "Enter" || event.key === " ") event.stopPropagation();
          }}
        >
          <summary className="cursor-pointer text-[11px] text-muted hover:text-ink">
            {t("search.supportingQuote")}
          </summary>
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
                  {quote.split("\n").map((row, rowIndex) => (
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
            <p className="text-xs leading-relaxed text-ink">{quote}</p>
          )}
        </details>
      )}
    </div>
  );
}
