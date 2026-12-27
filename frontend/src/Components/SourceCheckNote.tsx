import { useTranslation } from "react-i18next";
import { cn } from "@/Components/Ui";

/**
 * One quiet line after AI-written text (a quick-search answer, a Deep Research report): it can be
 * wrong, check the cited sources. User 11-15, after a row-by-row check found about 8% of answer
 * table rows wrong (docs/reports/2026-11-15-answer-comparison-table-check.md).
 */
export function SourceCheckNote({ className }: { className?: string }) {
  const { t } = useTranslation();
  return <p className={cn("text-[11px] leading-snug text-muted", className)}>{t("common.checkSources")}</p>;
}
