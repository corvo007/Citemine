import { useTranslation } from "react-i18next";
import { ExternalLink } from "lucide-react";
import { DATABASE_SOURCE_NAMES, databaseReferenceSchema } from "../../../src/Types/Database";

export function DatabaseEvidenceCards({ references }: { references: unknown }) {
  const { t } = useTranslation();
  const records = (Array.isArray(references) ? references : [])
    .flatMap((value) => {
      const parsed = databaseReferenceSchema.safeParse(value);
      return parsed.success ? [parsed.data] : [];
    })
    .sort((a, b) => a.refNum - b.refNum);
  if (records.length === 0) return null;
  return (
    <section className="mt-8 space-y-3 border-t border-slate-200 pt-5">
      <h2 className="text-sm font-semibold text-slate-800">
        {t("dr.databaseEvidence", { defaultValue: "Database evidence snapshots" })}
      </h2>
      {records.map(({ canonicalId, refNum, snapshot, accessDate }) => (
        <article key={canonicalId} className="rounded-lg border border-teal-200 bg-teal-50/60 p-4">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="break-words text-xs font-semibold text-teal-800">
                [{refNum}] {DATABASE_SOURCE_NAMES[snapshot.source]} · {snapshot.id}
              </div>
              <h3 className="mt-1 text-sm font-medium text-slate-900">{snapshot.title}</h3>
            </div>
            <a href={snapshot.url} target="_blank" rel="noreferrer" className="shrink-0 text-teal-700">
              <ExternalLink size={16} aria-label={t("dr.openDatabaseSource", { defaultValue: "Open source" })} />
            </a>
          </div>
          <p className="mt-2 text-xs text-slate-600">{snapshot.coverage}</p>
          <p className="mt-2 text-xs text-slate-500">
            {t("dr.accessed", { date: accessDate })}
            {snapshot.version != null && ` · ${snapshot.version}`}
          </p>
          <details className="mt-3 text-xs text-slate-700">
            <summary className="cursor-pointer font-medium">
              {t("dr.frozenRecord", { defaultValue: "Read saved record" })}
            </summary>
            <div className="mt-2 max-h-96 overflow-auto rounded border border-teal-100 bg-white p-3">
              {snapshot.sections.map((section) => (
                <div key={section.id} className="mb-3">
                  <h4 className="font-semibold">{section.title}</h4>
                  <pre className="mt-1 whitespace-pre-wrap break-words font-sans">{section.text}</pre>
                </div>
              ))}
            </div>
          </details>
        </article>
      ))}
    </section>
  );
}
