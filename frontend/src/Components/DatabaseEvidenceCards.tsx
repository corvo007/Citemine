import { useTranslation } from "react-i18next";
import { ExternalLink } from "lucide-react";
import { DATABASE_SOURCE_NAMES, databaseReferenceSchema } from "../../../src/Types/Database";
import { DatabaseRecordView } from "./DatabaseRecordView";

/** The title a database record's card shows, as page find searches it; null for anything else. */
export function databaseRecordTitle(reference: unknown): string | null {
  const parsed = databaseReferenceSchema.safeParse(reference);
  return parsed.success ? parsed.data.snapshot.title : null;
}

export function DatabaseEvidenceCards({
  references,
  withHeading = true,
  findKey,
  onOpen,
}: {
  references: unknown;
  withHeading?: boolean;
  /** Page find's key for the card's title, when the list holds one record (a quick-search evidence row). */
  findKey?: string;
  onOpen?: (refNum: number) => void;
}) {
  const { t } = useTranslation();
  const records = (Array.isArray(references) ? references : [])
    .flatMap((value) => {
      const parsed = databaseReferenceSchema.safeParse(value);
      return parsed.success ? [parsed.data] : [];
    })
    .sort((a, b) => a.refNum - b.refNum);
  if (records.length === 0) return null;
  return (
    <section className={withHeading ? "mt-8 space-y-3 border-t border-line pt-5" : "space-y-3"}>
      {withHeading && <h2 className="text-sm font-semibold text-ink">{t("dr.databaseEvidence")}</h2>}
      {records.map(({ canonicalId, refNum, snapshot, accessDate }) => (
        <article key={canonicalId} className="rounded-lg border border-line bg-surface p-4">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="break-words text-xs font-semibold text-struct">
                [{refNum}] {DATABASE_SOURCE_NAMES[snapshot.source]} · {snapshot.id}
              </div>
              <h3 data-find-key={findKey} className="mt-1 text-sm font-medium text-ink">
                {snapshot.title}
              </h3>
            </div>
            <div className="flex shrink-0 items-center gap-1.5">
              {onOpen != null && (
                <button
                  type="button"
                  onClick={() => onOpen(refNum)}
                  className="inline-flex shrink-0 items-center gap-1 rounded-md border border-line bg-surface-2 px-2 py-1 text-xs font-medium text-ink-2 hover:bg-surface-3"
                >
                  {t("search.inspect")}
                </button>
              )}
              <a href={snapshot.url} target="_blank" rel="noreferrer" className="shrink-0 text-struct">
                <ExternalLink size={16} aria-label={t("dr.openRecord")} />
              </a>
            </div>
          </div>
          <p className="mt-2 text-xs text-ink-2">{snapshot.coverage}</p>
          <p className="mt-1 text-xs text-muted">
            {t("dr.accessed", { date: accessDate })}
            {snapshot.version != null && ` · ${snapshot.version}`}
          </p>
          <div className="mt-3">
            <DatabaseRecordView sections={snapshot.sections} compact />
          </div>
        </article>
      ))}
    </section>
  );
}
