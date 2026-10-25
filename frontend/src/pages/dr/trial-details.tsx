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
  results: TrialResult[];
  adverseEvents: TrialAeGroup[];
  briefSummary: string | null;
  eligibilityCriteria: string | null;
  linkedPublications: Array<{ citation: string; pmid: string | null; doi: string | null }>;
}

/** One posted outcome: per-arm values for each reported slice, plus the between-arm statistics. */
export interface TrialResult {
  type: string;
  title: string;
  unit: string | null;
  paramType: string | null;
  timeFrame: string | null;
  groups: Array<{ id: string; title: string }>;
  series: Array<{ slice: string | null; values: Array<{ groupId: string; value: string | null }> }>;
  analyses: Array<{
    groupIds: string[];
    paramType: string | null;
    paramValue: string | null;
    ciLower: string | null;
    ciUpper: string | null;
    ciPercent: string | null;
    pValue: string | null;
    method: string | null;
  }>;
}

export interface TrialAeGroup {
  title: string;
  seriousAffected: number | null;
  seriousAtRisk: number | null;
  otherAffected: number | null;
  otherAtRisk: number | null;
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

const num = (value: unknown): number | null => (typeof value === "number" ? value : null);

function results(value: unknown): TrialResult[] {
  if (!Array.isArray(value)) return [];
  const posted = value.flatMap((item): TrialResult[] => {
    const r = asRecord(item);
    const title = text(r.title);
    if (title == null) return [];
    const groups = Array.isArray(r.groups)
      ? r.groups.flatMap((g) => {
          const group = asRecord(g);
          return typeof group.id === "string" && typeof group.title === "string" ? [{ id: group.id, title: group.title }] : [];
        })
      : [];
    const series = Array.isArray(r.series)
      ? r.series.map((s) => {
          const slice = asRecord(s);
          const name = [text(slice.classTitle), text(slice.categoryTitle)].filter((v): v is string => v != null).join(" · ");
          const values = Array.isArray(slice.values)
            ? slice.values.flatMap((v) => {
                const cell = asRecord(v);
                return typeof cell.groupId === "string" ? [{ groupId: cell.groupId, value: text(cell.value) }] : [];
              })
            : [];
          return { slice: name.length > 0 ? name : null, values };
        })
      : [];
    const analyses = Array.isArray(r.analyses)
      ? r.analyses.map((a) => {
          const an = asRecord(a);
          return {
            groupIds: strings(an.groupIds),
            paramType: text(an.paramType),
            paramValue: text(an.paramValue),
            ciLower: text(an.ciLower),
            ciUpper: text(an.ciUpper),
            ciPercent: text(an.ciPercent),
            pValue: text(an.pValue),
            method: text(an.statisticalMethod),
          };
        })
      : [];
    return [
      {
        type: text(r.type) ?? "OTHER",
        title,
        unit: text(r.unitOfMeasure),
        paramType: text(r.paramType),
        timeFrame: text(r.timeFrame),
        groups,
        series,
        analyses,
      },
    ];
  });
  // Primary outcomes first; the order within a type is the registry's.
  const rank = (type: string) => (type === "PRIMARY" ? 0 : type === "SECONDARY" ? 1 : 2);
  return posted.sort((a, b) => rank(a.type) - rank(b.type));
}

function adverseEvents(value: unknown): TrialAeGroup[] {
  const ae = asRecord(value);
  if (!Array.isArray(ae.groups)) return [];
  return ae.groups.flatMap((g) => {
    const group = asRecord(g);
    const title = text(group.title);
    return title == null
      ? []
      : [
          {
            title,
            seriousAffected: num(group.seriousAffected),
            seriousAtRisk: num(group.seriousAtRisk),
            otherAffected: num(group.otherAffected),
            otherAtRisk: num(group.otherAtRisk),
          },
        ];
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
    results: results(s.outcomeResults),
    adverseEvents: adverseEvents(s.adverseEvents),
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

function analysisLine(result: TrialResult, analysis: TrialResult["analyses"][number]): string {
  const names = analysis.groupIds
    .map((id) => result.groups.find((g) => g.id === id)?.title ?? id)
    .join(" vs ");
  const estimate =
    analysis.paramValue == null ? null : `${analysis.paramType ?? ""} ${analysis.paramValue}`.trim();
  const ci =
    analysis.ciLower != null && analysis.ciUpper != null
      ? `${analysis.ciPercent ?? "95"}% CI ${analysis.ciLower} to ${analysis.ciUpper}`
      : null;
  const p = analysis.pValue == null ? null : `p ${analysis.pValue.startsWith("<") || analysis.pValue.startsWith("=") ? "" : "= "}${analysis.pValue}`;
  return [names, [estimate, ci, p].filter((v) => v != null).join(", "), analysis.method].filter((v) => v != null && v.length > 0).join(" · ");
}

/** A posted outcome as a small per-arm table with its statistics underneath. */
function PostedResult({ result }: { result: TrialResult }) {
  const { t } = useTranslation();
  const hasSlices = result.series.some((s) => s.slice != null);
  return (
    <div className="space-y-1.5">
      <div>
        <span className="font-medium text-ink">{result.title}</span>
        <span className="text-muted">
          {result.type === "PRIMARY" ? ` · ${t("dr.primaryOutcomeTag")}` : ""}
          {result.unit != null ? ` · ${result.unit}` : ""}
          {result.paramType != null ? ` (${result.paramType.toLowerCase()})` : ""}
          {result.timeFrame != null ? ` · ${result.timeFrame}` : ""}
        </span>
      </div>
      {result.groups.length > 0 && result.series.length > 0 && (
        <table className="w-full border-collapse text-[11px]">
          <thead>
            <tr className="text-left text-muted">
              {hasSlices && <th className="pr-3 font-medium"></th>}
              {result.groups.map((g) => (
                <th key={g.id} className="pr-3 font-medium">
                  {g.title}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {result.series.map((slice, index) => (
              <tr key={`${slice.slice ?? "all"}-${index}`} className="border-t border-line">
                {hasSlices && <td className="py-0.5 pr-3 text-muted">{slice.slice ?? ""}</td>}
                {result.groups.map((g) => (
                  <td key={g.id} className="py-0.5 pr-3 font-mono text-ink">
                    {slice.values.find((v) => v.groupId === g.id)?.value ?? "—"}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {result.analyses.map((analysis, index) => (
        <div key={index} className="text-ink-2">
          {analysisLine(result, analysis)}
        </div>
      ))}
    </div>
  );
}

/**
 * Trial facts as a label/value list, then what the trial found: posted results when the registry
 * has them (the card shows the primary ones, the panel all of them plus adverse events), else the
 * brief summary. The panel also shows eligibility and linked publications.
 */
export function TrialFacts({ facts, full }: { facts: TrialFacts; full: boolean }) {
  const { t } = useTranslation();
  const dates = [facts.startDate, facts.completionDate].filter((v): v is string => v != null).join(" → ");
  const shownResults = full ? facts.results : facts.results.filter((r) => r.type === "PRIMARY").slice(0, 2);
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
      </dl>
      {shownResults.length > 0 && (
        <div className="space-y-3 rounded-md border border-line bg-paper p-3">
          <div className="font-medium text-ink">
            {t("dr.postedResults")}
            {!full && facts.results.length > shownResults.length
              ? ` (${t("dr.postedResultsCount", { count: facts.results.length })})`
              : ""}
          </div>
          {shownResults.map((result, index) => (
            <PostedResult key={`${result.title}-${index}`} result={result} />
          ))}
        </div>
      )}
      {full && facts.adverseEvents.length > 0 && (
        <div>
          <div className="font-medium text-ink">{t("dr.adverseEvents")}</div>
          <table className="mt-1 w-full border-collapse text-[11px]">
            <thead>
              <tr className="text-left text-muted">
                <th className="pr-3 font-medium">{t("dr.arm")}</th>
                <th className="pr-3 font-medium">{t("dr.seriousAe")}</th>
                <th className="pr-3 font-medium">{t("dr.otherAe")}</th>
              </tr>
            </thead>
            <tbody>
              {facts.adverseEvents.map((group) => (
                <tr key={group.title} className="border-t border-line">
                  <td className="py-0.5 pr-3 text-ink-2">{group.title}</td>
                  <td className="py-0.5 pr-3 font-mono text-ink">
                    {group.seriousAffected ?? "—"}/{group.seriousAtRisk ?? "—"}
                  </td>
                  <td className="py-0.5 pr-3 font-mono text-ink">
                    {group.otherAffected ?? "—"}/{group.otherAtRisk ?? "—"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {facts.briefSummary != null && (full || shownResults.length === 0) && (
        <p className={full ? "whitespace-pre-line text-ink-2" : "line-clamp-4 text-ink-2"}>{facts.briefSummary}</p>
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
