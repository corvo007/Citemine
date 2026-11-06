import { useTranslation } from "react-i18next";
import { AlertCircle, ExternalLink } from "lucide-react";
import { asRecord } from "@/Lib/Records";
import type { ReportReferenceDetail } from "@/Lib/References";
import { TrialFacts, readTrialFacts, type TrialFacts as TrialFactsData } from "./TrialFacts";
import { DatabaseEvidenceCards, databaseRecordTitle } from "./DatabaseEvidenceCards";

export interface ClinicalTrialReferenceView {
  refNum: number;
  nctId: string;
  title: string;
  phase: string | null;
  status: string | null;
  hasResults: boolean;
  accessDate: string;
  url: string;
  facts: TrialFactsData;
}

/** What each card list takes besides its records. */
interface CardListOptions {
  withHeading?: boolean;
  /** Page find's key for the card's title, when the list holds one record (a quick-search evidence row). */
  findKey?: string;
}

/**
 * One record a follow-up cited, as the report shows it: a trial, an FDA label, a FAERS summary or a
 * database record. `onOpen` opens it in full beside the page.
 */
export function RecordCard({
  reference,
  onOpen,
  findKey,
}: {
  reference: ReportReferenceDetail;
  onOpen: () => void;
  findKey?: string;
}) {
  const options = { withHeading: false, findKey };
  switch (reference.kind) {
    case "clinical_trial":
      return <ClinicalTrialCards trials={readClinicalTrialReferences([reference.raw])} onOpen={onOpen} {...options} />;
    case "fda_label":
      return <FdaLabelCards labels={readFdaLabelReferences([reference.raw])} {...options} />;
    case "fda_safety":
      return <FdaSafetyCards snapshots={readFdaSafetyReferences([reference.raw])} {...options} />;
    default:
      return <DatabaseEvidenceCards references={[reference.raw]} {...options} />;
  }
}

/** The title `RecordCard` shows for a record, as page find searches it. */
export function recordCardTitle(reference: ReportReferenceDetail): string {
  const raw = [reference.raw];
  return (
    readClinicalTrialReferences(raw)[0]?.title ??
    labelCardName(readFdaLabelReferences(raw)[0]) ??
    readFdaSafetyReferences(raw)[0]?.drugName ??
    databaseRecordTitle(reference.raw) ??
    reference.title
  );
}

export function ClinicalTrialCards({
  trials,
  onOpen,
  withHeading = true,
  findKey,
}: {
  trials: ClinicalTrialReferenceView[];
  onOpen?: (refNum: number) => void;
} & CardListOptions) {
  const { t } = useTranslation();
  return (
    <section className={withHeading ? "mt-8 border-t border-line pt-5" : ""}>
      {withHeading && <h2 className="mb-3 text-sm font-semibold text-ink">{t("dr.clinicalEvidence")}</h2>}
      <div className="space-y-3">
        {trials.map((trial) => (
          <article key={trial.nctId} className="rounded-lg border border-line bg-surface p-4">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2 text-xs font-semibold text-accent-ink">
                  <span>[{trial.refNum}]</span>
                  <span>{trial.nctId}</span>
                </div>
                <h3 data-find-key={findKey} className="mt-1 text-sm font-medium leading-snug text-ink">
                  {trial.title}
                </h3>
              </div>
              <a
                href={trial.url}
                target="_blank"
                rel="noreferrer"
                className="inline-flex shrink-0 items-center gap-1 rounded-md border border-line bg-surface px-2 py-1 text-xs font-medium text-accent-ink hover:bg-accent-soft"
              >
                {t("dr.openTrial")} <ExternalLink size={11} />
              </a>
            </div>
            <div className="mt-3 flex flex-wrap gap-1.5 text-[11px] text-ink-2">
              <span className="rounded border border-line-subtle bg-surface-2 px-2 py-0.5">{trial.phase ?? t("dr.phaseUnknown")}</span>
              <span className="rounded border border-line-subtle bg-surface-2 px-2 py-0.5">{trial.status ?? t("dr.statusUnknown")}</span>
              <span
                className={`rounded px-2 py-0.5 ${trial.hasResults ? "bg-ok-soft text-ok" : "bg-warn-soft text-warn"}`}
              >
                {trial.hasResults ? t("dr.trialResultsPosted") : t("dr.trialNoResults")}
              </span>
              <span className="rounded border border-line-subtle bg-surface-2 px-2 py-0.5">{t("dr.accessed", { date: trial.accessDate })}</span>
            </div>
            <div className="mt-3">
              <TrialFacts
                facts={trial.facts}
                full={false}
                onOpenAll={onOpen == null ? undefined : () => onOpen(trial.refNum)}
              />
            </div>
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
    trials.push({
      refNum: typeof ref.refNum === "number" ? ref.refNum : 0,
      nctId: ref.nctId,
      title: typeof ref.title === "string" ? ref.title : ref.nctId,
      phase: typeof ref.phase === "string" ? ref.phase : null,
      status: typeof ref.status === "string" ? ref.status : null,
      hasResults: ref.hasResults === true,
      accessDate: typeof ref.accessDate === "string" ? ref.accessDate : "",
      url: ref.url,
      facts: readTrialFacts(ref.snapshot),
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

/** A label's brand names, else its generic names, else its SPL set. */
function labelCardName(label: FdaLabelReferenceView | undefined): string | undefined {
  if (label == null) return undefined;
  return label.brandNames.join(" / ") || label.genericNames.join(" / ") || label.setId;
}

export function FdaLabelCards({
  labels,
  withHeading = true,
  findKey,
  onOpen,
}: {
  labels: FdaLabelReferenceView[];
  onOpen?: (refNum: number) => void;
} & CardListOptions) {
  const { t } = useTranslation();
  return (
    <section className={withHeading ? "mt-8 border-t border-line pt-5" : ""}>
      {withHeading && <h2 className="mb-3 text-sm font-semibold text-ink">{t("dr.fdaLabelEvidence")}</h2>}
      <div className="space-y-3">
        {labels.map((label) => {
          const displayName = labelCardName(label);
          return (
            <article key={label.setId} className="rounded-lg border border-line bg-surface p-4">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-struct">
                    <span>[{label.refNum}]</span>
                    <span>{t("dr.fdaStructuredLabel")}</span>
                  </div>
                  <h3 data-find-key={findKey} className="mt-1 text-sm font-medium leading-snug text-ink">
                    {displayName}
                  </h3>
                  {label.genericNames.length > 0 && (
                    <p className="mt-1 text-xs text-ink-2">
                      <span className="font-medium">{t("dr.genericName")}:</span> {label.genericNames.join(" / ")}
                    </p>
                  )}
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  {onOpen != null && (
                    <button
                      type="button"
                      onClick={() => onOpen(label.refNum)}
                      className="inline-flex shrink-0 items-center gap-1 rounded-md border border-line bg-surface-2 px-2 py-1 text-xs font-medium text-ink-2 hover:bg-surface-3"
                    >
                      {t("search.inspect")}
                    </button>
                  )}
                  <a
                    href={label.url}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex shrink-0 items-center gap-1 rounded-md border border-line bg-surface px-2 py-1 text-xs font-medium text-struct hover:bg-struct-soft"
                  >
                    {t("dr.openDailyMed")} <ExternalLink size={11} />
                  </a>
                </div>
              </div>
              <div className="mt-3 flex flex-wrap gap-1.5 text-[11px] text-ink-2">
                <span className="rounded border border-line-subtle bg-surface-2 px-2 py-0.5">SPL set {label.setId}</span>
                {label.applicationNumbers.length > 0 && (
                  <span className="rounded border border-line-subtle bg-surface-2 px-2 py-0.5">
                    {t("dr.applicationNumber")}: {label.applicationNumbers.join(", ")}
                  </span>
                )}
                {label.productTypes.length > 0 && (
                  <span className="rounded border border-line-subtle bg-surface-2 px-2 py-0.5">
                    {t("dr.productType")}: {label.productTypes.join(", ")}
                  </span>
                )}
                {label.effectiveTime != null && (
                  <span className="rounded border border-line-subtle bg-surface-2 px-2 py-0.5">
                    {t("dr.effectiveDate")}: {formatFdaDate(label.effectiveTime)}
                  </span>
                )}
                {label.version != null && (
                  <span className="rounded border border-line-subtle bg-surface-2 px-2 py-0.5">
                    {t("dr.labelVersion")}: {label.version}
                  </span>
                )}
                <span className="rounded border border-line-subtle bg-surface-2 px-2 py-0.5">{t("dr.accessed", { date: label.accessDate })}</span>
              </div>
              <div
                className={`mt-3 inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-xs font-medium ${
                  label.hasBoxedWarning ? "bg-danger-soft text-danger" : "bg-surface-2 text-ink-2"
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

export function FdaSafetyCards({
  snapshots,
  withHeading = true,
  findKey,
  onOpen,
}: {
  snapshots: FdaSafetyReferenceView[];
  onOpen?: (refNum: number) => void;
} & CardListOptions) {
  const { t } = useTranslation();
  return (
    <section className={withHeading ? "mt-8 border-t border-line pt-5" : ""}>
      {withHeading && <h2 className="mb-3 text-sm font-semibold text-ink">{t("dr.fdaSafetyEvidence")}</h2>}
      <div className="space-y-3">
        {snapshots.map((snapshot) => (
          <article
            key={`${snapshot.refNum}:${snapshot.url}`}
            className="rounded-lg border border-warn/30 bg-surface p-4"
          >
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-warn">
                  <span>[{snapshot.refNum}]</span>
                  <span>openFDA FAERS</span>
                </div>
                <h3 data-find-key={findKey} className="mt-1 text-sm font-medium leading-snug text-ink">
                  {snapshot.drugName}
                </h3>
                <p className="mt-1 text-xs text-ink-2">
                  {t("dr.queryScope")}: {snapshot.queryScope} · {snapshot.searchField}=[
                  {snapshot.searchTerms.join(" OR ")}]
                </p>
                <p className="mt-1 text-xs text-ink-2">
                  {t("dr.reportingDateRange")}: {formatFaersDateRange(snapshot.startDate, snapshot.endDate, t)}
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                {onOpen != null && (
                  <button
                    type="button"
                    onClick={() => onOpen(snapshot.refNum)}
                    className="inline-flex shrink-0 items-center gap-1 rounded-md border border-warn/40 bg-surface-2 px-2 py-1 text-xs font-medium text-ink-2 hover:bg-surface-3"
                  >
                    {t("search.inspect")}
                  </button>
                )}
                <a
                  href={snapshot.url}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex shrink-0 items-center gap-1 rounded-md border border-warn/40 bg-surface px-2 py-1 text-xs font-medium text-warn hover:bg-warn-soft"
                >
                  {t("dr.openReproducibleQuery")} <ExternalLink size={11} />
                </a>
              </div>
            </div>
            <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-3">
              <FaersCount label={t("dr.totalReports")} value={snapshot.totalReportCount} />
              <FaersCount label={t("dr.seriousReports")} value={snapshot.seriousReportCount} />
              <FaersCount label={t("dr.deathReports")} value={snapshot.deathReportCount} />
            </div>
            {snapshot.topReactions.length > 0 && (
              <div className="mt-3 text-xs text-ink-2">
                <div className="font-medium">{t("dr.topReportedReactions")}</div>
                <div className="mt-1 flex flex-wrap gap-1.5">
                  {snapshot.topReactions.map((reaction) => (
                    <span key={reaction.term} className="rounded border border-line-subtle bg-surface-2 px-2 py-1">
                      {reaction.term}: {reaction.reportCount.toLocaleString()}
                    </span>
                  ))}
                </div>
              </div>
            )}
            <div className="mt-3 flex flex-wrap gap-1.5 text-[11px] text-ink-2">
              <span className="rounded border border-line-subtle bg-surface-2 px-2 py-0.5">
                {t("dr.datasetUpdated")}: {snapshot.datasetLastUpdated ?? t("dr.notAvailable")}
              </span>
              <span className="rounded border border-line-subtle bg-surface-2 px-2 py-0.5">{t("dr.accessed", { date: snapshot.accessDate })}</span>
            </div>
            <div className="mt-3 flex items-start gap-2 rounded-md border border-warn/30 bg-warn-soft px-3 py-2 text-xs font-medium leading-relaxed text-warn">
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
    <div className="rounded-md border border-line bg-surface px-3 py-2">
      <div className="text-[11px] text-muted">{label}</div>
      <div className="mt-0.5 font-mono text-base font-semibold text-ink">{value.toLocaleString()}</div>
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
