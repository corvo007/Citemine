import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Badge } from "@/components/ui";
import { api } from "@/lib/api/client";
import { paperChipLabel } from "@/lib/paperLabel";
import type { EvaluationConflict } from "./timeline-model";

interface PaperName {
  label: string;
  title: string;
}

/**
 * The papers a round's conflicts name, looked up once the round is opened. A paper no longer in
 * any library keeps a placeholder name.
 */
function usePaperNames(paperIds: readonly string[], missing: string): Map<string, PaperName> {
  const [names, setNames] = useState(() => new Map<string, PaperName>());
  const key = paperIds.join("|");
  useEffect(() => {
    const ids = key.length > 0 ? key.split("|") : [];
    let cancelled = false;
    void Promise.allSettled(ids.map((id) => api.getPaper(id))).then((results) => {
      if (cancelled) return;
      const next = new Map<string, PaperName>();
      results.forEach((result, index) => {
        const id = ids[index] ?? "";
        if (result.status === "fulfilled") {
          const paper = result.value;
          const label = paperChipLabel(paper.authors, paper.year > 0 ? paper.year : null, paper.journal || paper.title);
          next.set(id, { label, title: paper.title });
        } else {
          next.set(id, { label: missing, title: id });
        }
      });
      setNames(next);
    });
    return () => {
      cancelled = true;
    };
  }, [key, missing]);
  return names;
}

/** What an evaluation round found: sub-questions still short of evidence, and where sources disagree. */
export function EvaluationDetails({ gaps, conflicts }: { gaps: string[]; conflicts: EvaluationConflict[] }) {
  const { t } = useTranslation();
  const paperIds = [...new Set(conflicts.flatMap((conflict) => conflict.papers))];
  const names = usePaperNames(paperIds, t("drTimeline.paperMissing"));
  return (
    <div className="space-y-3">
      {gaps.length > 0 && (
        <section>
          <div className="mb-1 font-medium text-muted">{t("drTimeline.gapsHeading", { count: gaps.length })}</div>
          <ol className="list-decimal space-y-1 pl-5 leading-relaxed text-ink-2">
            {gaps.map((gap, index) => (
              <li key={index} className="break-words">
                {gap}
              </li>
            ))}
          </ol>
        </section>
      )}
      {conflicts.length > 0 && (
        <section>
          <div className="mb-1 font-medium text-muted">
            {t("drTimeline.conflictsHeading", { count: conflicts.length })}
          </div>
          <ol className="list-decimal space-y-2.5 pl-5 leading-relaxed text-ink-2">
            {conflicts.map((conflict, index) => (
              <li key={index}>
                <p className="whitespace-pre-wrap break-words">{conflict.claim}</p>
                {conflict.papers.length > 0 && (
                  <div className="mt-1 flex flex-wrap gap-1">
                    {conflict.papers.map((id) => {
                      const name = names.get(id);
                      return (
                        <Badge key={id} tone="outline" title={name?.title ?? id}>
                          {name?.label ?? "…"}
                        </Badge>
                      );
                    })}
                  </div>
                )}
              </li>
            ))}
          </ol>
        </section>
      )}
    </div>
  );
}
