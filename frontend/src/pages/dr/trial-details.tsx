import { useTranslation } from "react-i18next";
import { asRecord } from "./shared";

/** What a frozen ClinicalTrials.gov snapshot says about a trial, read defensively from the event data. */
export interface TrialFacts {
  conditions: string[];
  interventions: string[];
  studyType: string | null;
  design: string[];
  enrollment: number | null;
  leadSponsor: string | null;
  startDate: string | null;
  completionDate: string | null;
  lastUpdate: string | null;
  primaryOutcomes: Array<{ measure: string; timeFrame: string | null }>;
  secondaryOutcomes: Array<{ measure: string; timeFrame: string | null }>;
  postedResults: number;
  briefSummary: string | null;
  eligibilityCriteria: string | null;
  linkedPublications: Array<{ citation: string; pmid: string | null; doi: string | null }>;
}

const strings = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((v): v is string => typeof v === "string" && v.length > 0) : [];
const text = (value: unknown): string | null => (typeof value === "string" && value.length > 0 ? value : null);

function outcomes(value: unknown): Array<{ measure: string; timeFrame: string | null }> {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    const spec = asRecord(item);
    const measure = text(spec.measure);
    return measure == null ? [] : [{ measure, timeFrame: text(spec.timeFrame) }];
  });
}

export function readTrialFacts(snapshot: unknown): TrialFacts {
  const s = asRecord(snapshot);
  const primary = outcomes(s.primaryOutcomes);
  const firstPrimary = text(s.primaryOutcome);
  return {
    conditions: strings(s.conditions),
    interventions: strings(s.interventions),
    studyType: text(s.studyType),
    design: [text(s.allocation), text(s.interventionModel), text(s.masking)].filter((v): v is string => v != null),
    enrollment: typeof s.enrollment === "number" ? s.enrollment : null,
    leadSponsor: text(s.leadSponsor),
    startDate: text(s.startDate),
    completionDate: text(s.completionDate),
    lastUpdate: text(s.lastUpdate),
    primaryOutcomes: primary.length > 0 ? primary : firstPrimary == null ? [] : [{ measure: firstPrimary, timeFrame: null }],
    secondaryOutcomes: outcomes(s.secondaryOutcomes),
    postedResults: Array.isArray(s.outcomeResults) ? s.outcomeResults.length : 0,
    briefSummary: text(s.briefSummary),
    eligibilityCriteria: text(s.eligibilityCriteria),
    linkedPublications: Array.isArray(s.linkedPublications)
      ? s.linkedPublications.flatMap((item) => {
          const pub = asRecord(item);
          const citation = text(pub.citation);
          return citation == null ? [] : [{ citation, pmid: text(pub.pmid), doi: text(pub.doi) }];
        })
      : [],
  };
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <>
      <dt className="text-muted">{label}</dt>
      <dd className="min-w-0 text-ink-2">{children}</dd>
    </>
  );
}

/**
 * Trial facts as a label/value list. The report card shows the compact set; the side panel shows
 * everything the snapshot holds, including the summary, eligibility and linked publications.
 */
export function TrialFacts({ facts, full }: { facts: TrialFacts; full: boolean }) {
  const { t } = useTranslation();
  const dates = [facts.startDate, facts.completionDate].filter((v): v is string => v != null).join(" → ");
  return (
    <div className="space-y-3 text-xs">
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
        {facts.conditions.length > 0 && <Row label={t("dr.conditions")}>{facts.conditions.join(", ")}</Row>}
        {facts.interventions.length > 0 && <Row label={t("dr.interventions")}>{facts.interventions.join(", ")}</Row>}
        {(facts.studyType != null || facts.design.length > 0) && (
          <Row label={t("dr.studyDesign")}>{[facts.studyType, ...facts.design].filter(Boolean).join(" · ")}</Row>
        )}
        {facts.enrollment != null && <Row label={t("dr.enrollment")}>{facts.enrollment}</Row>}
        {facts.leadSponsor != null && <Row label={t("dr.sponsor")}>{facts.leadSponsor}</Row>}
        {dates.length > 0 && (
          <Row label={t("dr.studyDates")}>
            {dates}
            {facts.lastUpdate != null ? ` (${t("dr.lastUpdate", { date: facts.lastUpdate })})` : ""}
          </Row>
        )}
        {facts.primaryOutcomes.length > 0 && (
          <Row label={t("dr.primaryOutcomes")}>
            {facts.primaryOutcomes.map((o) => (o.timeFrame != null ? `${o.measure} (${o.timeFrame})` : o.measure)).join("; ")}
          </Row>
        )}
        {full && facts.secondaryOutcomes.length > 0 && (
          <Row label={t("dr.secondaryOutcomes")}>
            {facts.secondaryOutcomes.map((o) => (o.timeFrame != null ? `${o.measure} (${o.timeFrame})` : o.measure)).join("; ")}
          </Row>
        )}
        {facts.postedResults > 0 && (
          <Row label={t("dr.postedResults")}>{t("dr.postedResultsCount", { count: facts.postedResults })}</Row>
        )}
      </dl>
      {facts.briefSummary != null && (
        <p className={full ? "whitespace-pre-line text-ink-2" : "line-clamp-3 text-ink-2"}>{facts.briefSummary}</p>
      )}
      {full && facts.eligibilityCriteria != null && (
        <details className="text-ink-2">
          <summary className="cursor-pointer font-medium text-ink">{t("dr.eligibility")}</summary>
          <p className="mt-1 whitespace-pre-line">{facts.eligibilityCriteria}</p>
        </details>
      )}
      {full && facts.linkedPublications.length > 0 && (
        <div>
          <div className="font-medium text-ink">{t("dr.linkedPublications")}</div>
          <ul className="mt-1 list-disc space-y-1 pl-4 text-ink-2">
            {facts.linkedPublications.map((pub) => (
              <li key={pub.citation}>
                {pub.citation}
                {pub.pmid != null && (
                  <>
                    {" "}
                    <a
                      href={`https://pubmed.ncbi.nlm.nih.gov/${pub.pmid}/`}
                      target="_blank"
                      rel="noreferrer"
                      className="text-accent-ink underline"
                    >
                      PubMed
                    </a>
                  </>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
