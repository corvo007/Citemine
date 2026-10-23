import { useTranslation } from "react-i18next";
import { AlertCircle, ExternalLink } from "lucide-react";
import { asRecord } from "./shared";

export interface ClinicalTrialReferenceView {
  refNum: number;
  nctId: string;
  title: string;
  phase: string | null;
  status: string | null;
  hasResults: boolean;
  accessDate: string;
  url: string;
  primaryOutcomes: string[];
}

export function ClinicalTrialCards({ trials }: { trials: ClinicalTrialReferenceView[] }) {
  const { t } = useTranslation();
  return (
    <section className="mt-8 border-t border-slate-200 pt-5">
      <h2 className="mb-3 text-sm font-semibold text-slate-800">{t("dr.clinicalEvidence")}</h2>
      <div className="space-y-3">
        {trials.map((trial) => (
          <article key={trial.nctId} className="rounded-lg border border-violet-200 bg-violet-50/60 p-4">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2 text-xs font-semibold text-violet-700">
                  <span>[{trial.refNum}]</span>
                  <span>{trial.nctId}</span>
                </div>
                <h3 className="mt-1 text-sm font-medium leading-snug text-slate-900">{trial.title}</h3>
              </div>
              <a
                href={trial.url}
                target="_blank"
                rel="noreferrer"
                className="inline-flex shrink-0 items-center gap-1 rounded-md border border-violet-200 bg-white px-2 py-1 text-xs font-medium text-violet-700 hover:bg-violet-100"
              >
                {t("dr.openTrial")} <ExternalLink size={11} />
              </a>
            </div>
            <div className="mt-3 flex flex-wrap gap-1.5 text-[11px] text-slate-600">
              <span className="rounded bg-white px-2 py-0.5">{trial.phase ?? t("dr.phaseUnknown")}</span>
              <span className="rounded bg-white px-2 py-0.5">{trial.status ?? t("dr.statusUnknown")}</span>
              <span
                className={`rounded px-2 py-0.5 ${trial.hasResults ? "bg-emerald-100 text-emerald-700" : "bg-amber-100 text-amber-700"}`}
              >
                {trial.hasResults ? t("dr.trialResultsPosted") : t("dr.trialNoResults")}
              </span>
              <span className="rounded bg-white px-2 py-0.5">{t("dr.accessed", { date: trial.accessDate })}</span>
            </div>
            {trial.primaryOutcomes.length > 0 && (
              <div className="mt-3 text-xs text-slate-700">
                <span className="font-medium">{t("dr.primaryOutcomes")}:</span> {trial.primaryOutcomes.join("; ")}
              </div>
            )}
          </article>
        ))}
      </div>
    </section>
  );
}

export function readClinicalTrialReferences(value: unknown): ClinicalTrialReferenceView[] {
  if (!Array.isArray(value)) return [];
  const trials: ClinicalTrialReferenceView[] = [];
  for (const item of value) {
    const ref = asRecord(item);
    if (ref.kind !== "clinical_trial" || typeof ref.nctId !== "string" || typeof ref.url !== "string") continue;
    const snapshot = asRecord(ref.snapshot);
    const primaryOutcomes = Array.isArray(snapshot.primaryOutcomes)
      ? snapshot.primaryOutcomes
          .map((outcome) => asRecord(outcome).measure)
          .filter((measure): measure is string => typeof measure === "string" && measure.length > 0)
          .slice(0, 3)
      : [];
    trials.push({
      refNum: typeof ref.refNum === "number" ? ref.refNum : 0,
      nctId: ref.nctId,
      title: typeof ref.title === "string" ? ref.title : ref.nctId,
      phase: typeof ref.phase === "string" ? ref.phase : null,
      status: typeof ref.status === "string" ? ref.status : null,
      hasResults: ref.hasResults === true,
      accessDate: typeof ref.accessDate === "string" ? ref.accessDate : "",
      url: ref.url,
      primaryOutcomes,
    });
  }
  return trials.sort((a, b) => a.refNum - b.refNum);
}

export interface FdaLabelReferenceView {
  refNum: number;
  setId: string;
  brandNames: string[];
  genericNames: string[];
  applicationNumbers: string[];
  productTypes: string[];
  effectiveTime: string | null;
  version: string | null;
  accessDate: string;
  url: string;
  hasBoxedWarning: boolean;
}

export function FdaLabelCards({ labels }: { labels: FdaLabelReferenceView[] }) {
  const { t } = useTranslation();
  return (
    <section className="mt-8 border-t border-slate-200 pt-5">
      <h2 className="mb-3 text-sm font-semibold text-slate-800">{t("dr.fdaLabelEvidence")}</h2>
      <div className="space-y-3">
        {labels.map((label) => {
          const displayName = label.brandNames.join(" / ") || label.genericNames.join(" / ") || label.setId;
          return (
            <article key={label.setId} className="rounded-lg border border-sky-200 bg-sky-50/60 p-4">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-sky-700">
                    <span>[{label.refNum}]</span>
                    <span>{t("dr.fdaStructuredLabel")}</span>
                  </div>
                  <h3 className="mt-1 text-sm font-medium leading-snug text-slate-900">{displayName}</h3>
                  {label.genericNames.length > 0 && (
                    <p className="mt-1 text-xs text-slate-600">
                      <span className="font-medium">{t("dr.genericName")}:</span> {label.genericNames.join(" / ")}
                    </p>
                  )}
                </div>
                <a
                  href={label.url}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex shrink-0 items-center gap-1 rounded-md border border-sky-200 bg-white px-2 py-1 text-xs font-medium text-sky-700 hover:bg-sky-100"
                >
                  {t("dr.openDailyMed")} <ExternalLink size={11} />
                </a>
              </div>
              <div className="mt-3 flex flex-wrap gap-1.5 text-[11px] text-slate-600">
                <span className="rounded bg-white px-2 py-0.5">SPL set {label.setId}</span>
                {label.applicationNumbers.length > 0 && (
                  <span className="rounded bg-white px-2 py-0.5">
                    {t("dr.applicationNumber")}: {label.applicationNumbers.join(", ")}
                  </span>
                )}
                {label.productTypes.length > 0 && (
                  <span className="rounded bg-white px-2 py-0.5">
                    {t("dr.productType")}: {label.productTypes.join(", ")}
                  </span>
                )}
                {label.effectiveTime != null && (
                  <span className="rounded bg-white px-2 py-0.5">
                    {t("dr.effectiveDate")}: {formatFdaDate(label.effectiveTime)}
                  </span>
                )}
                {label.version != null && (
                  <span className="rounded bg-white px-2 py-0.5">
                    {t("dr.labelVersion")}: {label.version}
                  </span>
                )}
                <span className="rounded bg-white px-2 py-0.5">{t("dr.accessed", { date: label.accessDate })}</span>
              </div>
              <div
                className={`mt-3 inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-xs font-medium ${
                  label.hasBoxedWarning ? "bg-red-100 text-red-700" : "bg-slate-100 text-slate-600"
                }`}
              >
                <AlertCircle size={13} />
                {label.hasBoxedWarning ? t("dr.boxedWarningPresent") : t("dr.boxedWarningAbsent")}
              </div>
            </article>
          );
        })}
      </div>
    </section>
  );
}

export function readFdaLabelReferences(value: unknown): FdaLabelReferenceView[] {
  if (!Array.isArray(value)) return [];
  const labels: FdaLabelReferenceView[] = [];
  for (const item of value) {
    const ref = asRecord(item);
    if (ref.kind !== "fda_label" || typeof ref.setId !== "string" || typeof ref.url !== "string") continue;
    const snapshot = asRecord(ref.snapshot);
    const sections = asRecord(snapshot.sections);
    labels.push({
      refNum: typeof ref.refNum === "number" ? ref.refNum : 0,
      setId: ref.setId,
      brandNames: readStringArray(ref.brandNames),
      genericNames: readStringArray(ref.genericNames),
      applicationNumbers: readStringArray(ref.applicationNumbers),
      productTypes:
        readStringArray(ref.productTypes).length > 0
          ? readStringArray(ref.productTypes)
          : readStringArray(snapshot.productTypes),
      effectiveTime: typeof ref.effectiveTime === "string" ? ref.effectiveTime : null,
      version: typeof ref.version === "string" ? ref.version : null,
      accessDate: typeof ref.accessDate === "string" ? ref.accessDate : "",
      url: ref.url,
      hasBoxedWarning: readStringArray(sections.boxed_warning).length > 0,
    });
  }
  return labels.sort((a, b) => a.refNum - b.refNum);
}

export interface FdaSafetyReferenceView {
  refNum: number;
  drugName: string;
  queryScope: string;
  searchField: string;
  searchTerms: string[];
  startDate: string | null;
  endDate: string | null;
  totalReportCount: number;
  seriousReportCount: number;
  deathReportCount: number;
  topReactions: Array<{ term: string; reportCount: number }>;
  datasetLastUpdated: string | null;
  accessDate: string;
  url: string;
}

export function FdaSafetyCards({ snapshots }: { snapshots: FdaSafetyReferenceView[] }) {
  const { t } = useTranslation();
  return (
    <section className="mt-8 border-t border-slate-200 pt-5">
      <h2 className="mb-3 text-sm font-semibold text-slate-800">{t("dr.fdaSafetyEvidence")}</h2>
      <div className="space-y-3">
        {snapshots.map((snapshot) => (
          <article
            key={`${snapshot.refNum}:${snapshot.url}`}
            className="rounded-lg border border-amber-300 bg-amber-50/70 p-4"
          >
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-amber-800">
                  <span>[{snapshot.refNum}]</span>
                  <span>openFDA FAERS</span>
                </div>
                <h3 className="mt-1 text-sm font-medium leading-snug text-slate-900">{snapshot.drugName}</h3>
                <p className="mt-1 text-xs text-slate-600">
                  {t("dr.queryScope")}: {snapshot.queryScope} · {snapshot.searchField}=[
                  {snapshot.searchTerms.join(" OR ")}]
                </p>
                <p className="mt-1 text-xs text-slate-600">
                  {t("dr.reportingDateRange")}: {formatFaersDateRange(snapshot.startDate, snapshot.endDate, t)}
                </p>
              </div>
              <a
                href={snapshot.url}
                target="_blank"
                rel="noreferrer"
                className="inline-flex shrink-0 items-center gap-1 rounded-md border border-amber-300 bg-white px-2 py-1 text-xs font-medium text-amber-800 hover:bg-amber-100"
              >
                {t("dr.openReproducibleQuery")} <ExternalLink size={11} />
              </a>
            </div>
            <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-3">
              <FaersCount label={t("dr.totalReports")} value={snapshot.totalReportCount} />
              <FaersCount label={t("dr.seriousReports")} value={snapshot.seriousReportCount} />
              <FaersCount label={t("dr.deathReports")} value={snapshot.deathReportCount} />
            </div>
            {snapshot.topReactions.length > 0 && (
              <div className="mt-3 text-xs text-slate-700">
                <div className="font-medium">{t("dr.topReportedReactions")}</div>
                <div className="mt-1 flex flex-wrap gap-1.5">
                  {snapshot.topReactions.map((reaction) => (
                    <span key={reaction.term} className="rounded bg-white px-2 py-1">
                      {reaction.term}: {reaction.reportCount.toLocaleString()}
                    </span>
                  ))}
                </div>
              </div>
            )}
            <div className="mt-3 flex flex-wrap gap-1.5 text-[11px] text-slate-600">
              <span className="rounded bg-white px-2 py-0.5">
                {t("dr.datasetUpdated")}: {snapshot.datasetLastUpdated ?? t("dr.notAvailable")}
              </span>
              <span className="rounded bg-white px-2 py-0.5">{t("dr.accessed", { date: snapshot.accessDate })}</span>
            </div>
            <div className="mt-3 flex items-start gap-2 rounded-md border border-amber-300 bg-amber-100 px-3 py-2 text-xs font-medium leading-relaxed text-amber-950">
              <AlertCircle size={15} className="mt-0.5 shrink-0" />
              <span>{t("dr.faersInterpretationWarning")}</span>
            </div>
          </article>
        ))}
      </div>
    </section>
  );
}

function FaersCount({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded-md border border-amber-200 bg-white px-3 py-2">
      <div className="text-[11px] text-slate-500">{label}</div>
      <div className="mt-0.5 font-mono text-base font-semibold text-slate-900">{value.toLocaleString()}</div>
    </div>
  );
}

export function readFdaSafetyReferences(value: unknown): FdaSafetyReferenceView[] {
  if (!Array.isArray(value)) return [];
  const snapshots: FdaSafetyReferenceView[] = [];
  for (const item of value) {
    const ref = asRecord(item);
    if (ref.kind !== "fda_safety" || typeof ref.url !== "string") continue;
    const snapshot = asRecord(ref.snapshot);
    const identity = asRecord(snapshot.identity);
    const query = asRecord(snapshot.query);
    const totalReportCount = readFiniteNumber(ref.totalReportCount ?? snapshot.totalReportCount);
    const seriousReportCount = readFiniteNumber(ref.seriousReportCount ?? snapshot.seriousReportCount);
    const deathReportCount = readFiniteNumber(ref.deathReportCount ?? snapshot.deathReportCount);
    if (totalReportCount == null || seriousReportCount == null || deathReportCount == null) continue;
    const topReactions = Array.isArray(snapshot.topReactions)
      ? snapshot.topReactions
          .map((item) => {
            const reaction = asRecord(item);
            const reportCount = readFiniteNumber(reaction.reportCount);
            return typeof reaction.term === "string" && reportCount != null
              ? { term: reaction.term, reportCount }
              : null;
          })
          .filter((item): item is { term: string; reportCount: number } => item != null)
          .slice(0, 10)
      : [];
    const drugName =
      typeof ref.drugName === "string"
        ? ref.drugName
        : typeof identity.openFdaSearchTerm === "string"
          ? identity.openFdaSearchTerm
          : "openFDA FAERS";
    snapshots.push({
      refNum: typeof ref.refNum === "number" ? ref.refNum : 0,
      drugName,
      queryScope: typeof identity.queryScope === "string" ? identity.queryScope : "n/a",
      searchField: typeof query.searchField === "string" ? query.searchField : "n/a",
      searchTerms:
        readStringArray(query.searchTerms).length > 0
          ? readStringArray(query.searchTerms)
          : typeof query.searchTerm === "string"
            ? [query.searchTerm]
            : [drugName],
      startDate: typeof query.startDate === "string" ? query.startDate : null,
      endDate: typeof query.endDate === "string" ? query.endDate : null,
      totalReportCount,
      seriousReportCount,
      deathReportCount,
      topReactions,
      datasetLastUpdated:
        typeof ref.datasetLastUpdated === "string"
          ? ref.datasetLastUpdated
          : typeof snapshot.datasetLastUpdated === "string"
            ? snapshot.datasetLastUpdated
            : null,
      accessDate: typeof ref.accessDate === "string" ? ref.accessDate : "",
      url: ref.url,
    });
  }
  return snapshots.sort((a, b) => a.refNum - b.refNum);
}

function readStringArray(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string" && item.length > 0)
    : [];
}

function readFiniteNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function formatFdaDate(value: string): string {
  return /^\d{8}$/u.test(value) ? `${value.slice(0, 4)}-${value.slice(4, 6)}-${value.slice(6, 8)}` : value;
}

function formatFaersDateRange(startDate: string | null, endDate: string | null, t: (key: string) => string): string {
  if (startDate == null && endDate == null) return t("dr.allAvailableDates");
  return `${startDate ?? t("dr.earliestAvailable")} — ${endDate ?? t("dr.latestAvailable")}`;
}
