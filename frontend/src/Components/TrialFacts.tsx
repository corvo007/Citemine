import { useTranslation } from "react-i18next";
import { Button } from "@/Components/Ui";
import { asRecord } from "@/Lib/Records";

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
  analyses: TrialAnalysis[];
}

export interface TrialAnalysis {
  groupIds: string[];
  paramType: string | null;
  paramValue: string | null;
  ciLower: string | null;
  ciUpper: string | null;
  ciPercent: string | null;
  pValue: string | null;
  method: string | null;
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
const num = (value: unknown): number | null => (typeof value === "number" ? value : null);

function outcomes(value: unknown): Array<{ measure: string; timeFrame: string | null }> {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    const spec = asRecord(item);
    const measure = text(spec.measure);
    return measure == null ? [] : [{ measure, timeFrame: text(spec.timeFrame) }];
  });
}

function results(value: unknown): TrialResult[] {
  if (!Array.isArray(value)) return [];
  const posted = value.flatMap((item): TrialResult[] => {
    const r = asRecord(item);
    const title = text(r.title);
    if (title == null) return [];
    const groups = Array.isArray(r.groups)
      ? r.groups.flatMap((g) => {
          const group = asRecord(g);
          return typeof group.id === "string" && typeof group.title === "string"
            ? [{ id: group.id, title: group.title }]
            : [];
        })
      : [];
    const series = Array.isArray(r.series)
      ? r.series.map((s) => {
          const slice = asRecord(s);
          const name = [text(slice.classTitle), text(slice.categoryTitle)]
            .filter((v): v is string => v != null)
            .join(" · ");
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
      ? r.analyses.map((a): TrialAnalysis => {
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
    primaryOutcomes:
      primary.length > 0 ? primary : firstPrimary == null ? [] : [{ measure: firstPrimary, timeFrame: null }],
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

/** Design words come upper-cased from the registry ("RANDOMIZED"); read them as words. */
function designWord(value: string): string {
  return /^[A-Z_]+$/u.test(value) ? value.charAt(0) + value.slice(1).toLowerCase().replace(/_/gu, " ") : value;
}

/** "p < 0.0001" / "p = 0.03": the registry stores the operator inside the value or not at all. */
function formatP(pValue: string): string {
  const trimmed = pValue.trim();
  const operator = /^[<>≤≥=]/u.exec(trimmed)?.[0];
  return operator == null ? `p = ${trimmed}` : `p ${operator} ${trimmed.slice(1).trim()}`;
}

/** "Treatment difference −9.38 (95% CI −11.97 to −6.80), p < 0.0001, ANCOVA" */
export function formatAnalysis(analysis: TrialAnalysis): string {
  const estimate =
    analysis.paramValue == null ? null : [analysis.paramType, analysis.paramValue].filter(Boolean).join(" ");
  const ci =
    analysis.ciLower != null && analysis.ciUpper != null
      ? `${analysis.ciPercent ?? "95"}% CI ${analysis.ciLower} to ${analysis.ciUpper}`
      : null;
  const head = estimate == null ? ci : ci == null ? estimate : `${estimate} (${ci})`;
  return [head, analysis.pValue == null ? null : formatP(analysis.pValue), analysis.method]
    .filter((part): part is string => part != null && part.length > 0)
    .join(", ");
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <>
      <dt className="text-muted">{label}</dt>
      <dd className="min-w-0 text-ink-2">{children}</dd>
    </>
  );
}

const cellClass = "py-1 pr-3 text-right font-mono tabular-nums text-ink";
const headClass = "py-1 pr-3 text-left font-medium text-muted";

/**
 * A posted outcome as a small per-arm table with its statistics underneath. Up to four arms sit in
 * columns; more arms become rows so the table never grows wider than the report.
 */
function PostedResult({ result }: { result: TrialResult }) {
  const { t } = useTranslation();
  const hasSlices = result.series.some((s) => s.slice != null);
  const transposed = result.groups.length > 4;
  const valueOf = (groupId: string, slice: TrialResult["series"][number]) =>
    slice.values.find((v) => v.groupId === groupId)?.value ?? "—";
  const groupName = (id: string) => result.groups.find((g) => g.id === id)?.title ?? id;
  return (
    <div className="space-y-1.5">
      <div className="leading-snug">
        <span className="font-medium text-ink">{result.title}</span>
        <span className="text-muted">
          {result.unit != null ? ` · ${result.unit}` : ""}
          {result.paramType != null ? ` (${designWord(result.paramType).toLowerCase()})` : ""}
          {result.timeFrame != null ? ` · ${result.timeFrame}` : ""}
        </span>
      </div>
      {result.groups.length > 0 && result.series.length > 0 && (
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-[11px]">
            <thead>
              <tr className="border-b border-line-strong">
                {transposed ? (
                  <>
                    <th className={headClass}>{t("dr.arm")}</th>
                    {result.series.map((slice, index) => (
                      <th key={index} className={`${headClass} text-right`}>
                        {slice.slice ?? t("dr.value")}
                      </th>
                    ))}
                  </>
                ) : (
                  <>
                    {hasSlices && <th className={headClass}></th>}
                    {result.groups.map((g) => (
                      <th key={g.id} className={`${headClass} text-right`}>
                        {g.title}
                      </th>
                    ))}
                  </>
                )}
              </tr>
            </thead>
            <tbody>
              {transposed
                ? result.groups.map((g) => (
                    <tr key={g.id} className="border-b border-line">
                      <td className="py-1 pr-3 text-ink-2">{g.title}</td>
                      {result.series.map((slice, index) => (
                        <td key={index} className={cellClass}>
                          {valueOf(g.id, slice)}
                        </td>
                      ))}
                    </tr>
                  ))
                : result.series.map((slice, index) => (
                    <tr key={`${slice.slice ?? "all"}-${index}`} className="border-b border-line">
                      {hasSlices && <td className="py-1 pr-3 text-ink-2">{slice.slice ?? ""}</td>}
                      {result.groups.map((g) => (
                        <td key={g.id} className={cellClass}>
                          {valueOf(g.id, slice)}
                        </td>
                      ))}
                    </tr>
                  ))}
            </tbody>
          </table>
        </div>
      )}
      {result.analyses.map((analysis, index) => (
        <div key={index} className="text-ink-2">
          {analysis.groupIds.length > 0 && (
            <span className="mr-1.5 rounded bg-surface-2 px-1 py-0.5 text-[10px] font-medium text-ink">
              {analysis.groupIds.map(groupName).join(" vs ")}
            </span>
          )}
          {formatAnalysis(analysis)}
        </div>
      ))}
    </div>
  );
}

function ResultGroup({ title, results: items }: { title: string; results: TrialResult[] }) {
  if (items.length === 0) return null;
  return (
    <div className="space-y-3">
      <div className="text-[11px] font-medium uppercase tracking-wide text-faint">{title}</div>
      {items.map((result, index) => (
        <PostedResult key={`${result.title}-${index}`} result={result} />
      ))}
    </div>
  );
}

/**
 * Trial facts as a label/value list, then what the trial found: posted results when the registry
 * has them, else the brief summary. The report card shows the primary results and offers the rest
 * through `onOpenAll`; the side panel shows every result by type, adverse events, eligibility and
 * linked publications.
 */
export function TrialFacts({ facts, full, onOpenAll }: { facts: TrialFacts; full: boolean; onOpenAll?: () => void }) {
  const { t } = useTranslation();
  const dates = [facts.startDate, facts.completionDate].filter((v): v is string => v != null).join(" → ");
  const primaryResults = facts.results.filter((r) => r.type === "PRIMARY");
  const shownResults = full ? facts.results : primaryResults.slice(0, 2);
  const hiddenResults = facts.results.length - shownResults.length;
  return (
    <div className="space-y-3 text-xs">
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
        {facts.conditions.length > 0 && <Row label={t("dr.conditions")}>{facts.conditions.join(", ")}</Row>}
        {facts.interventions.length > 0 && <Row label={t("dr.interventions")}>{facts.interventions.join(", ")}</Row>}
        {(facts.studyType != null || facts.design.length > 0) && (
          <Row label={t("dr.studyDesign")}>
            {[facts.studyType, ...facts.design.map(designWord)].filter(Boolean).join(" · ")}
          </Row>
        )}
        {facts.enrollment != null && <Row label={t("dr.enrollment")}>{facts.enrollment.toLocaleString()}</Row>}
        {facts.leadSponsor != null && <Row label={t("dr.sponsor")}>{facts.leadSponsor}</Row>}
        {dates.length > 0 && (
          <Row label={t("dr.studyDates")}>
            {dates}
            {facts.lastUpdate != null ? ` (${t("dr.lastUpdate", { date: facts.lastUpdate })})` : ""}
          </Row>
        )}
        {facts.primaryOutcomes.length > 0 && (
          <Row label={t("dr.primaryOutcomes")}>
            {facts.primaryOutcomes
              .map((o) => (o.timeFrame != null ? `${o.measure} (${o.timeFrame})` : o.measure))
              .join("; ")}
          </Row>
        )}
        {full && facts.secondaryOutcomes.length > 0 && (
          <Row label={t("dr.secondaryOutcomes")}>
            {facts.secondaryOutcomes
              .map((o) => (o.timeFrame != null ? `${o.measure} (${o.timeFrame})` : o.measure))
              .join("; ")}
          </Row>
        )}
      </dl>

      {shownResults.length > 0 && (
        <div className="space-y-4 rounded-md border border-line bg-paper p-3">
          {full ? (
            <>
              <ResultGroup title={t("dr.primaryOutcomes")} results={primaryResults} />
              <ResultGroup
                title={t("dr.secondaryOutcomes")}
                results={facts.results.filter((r) => r.type === "SECONDARY")}
              />
              <ResultGroup
                title={t("dr.otherOutcomes")}
                results={facts.results.filter((r) => r.type !== "PRIMARY" && r.type !== "SECONDARY")}
              />
            </>
          ) : (
            <ResultGroup title={t("dr.postedResults")} results={shownResults} />
          )}
          {!full && onOpenAll != null && (hiddenResults > 0 || facts.adverseEvents.length > 0) && (
            <Button variant="soft" onClick={onOpenAll}>
              {t("dr.showAllResults", { count: facts.results.length })}
            </Button>
          )}
        </div>
      )}

      {full && facts.adverseEvents.length > 0 && (
        <div>
          <div className="text-[11px] font-medium uppercase tracking-wide text-faint">{t("dr.adverseEvents")}</div>
          <table className="mt-1 w-full border-collapse text-[11px]">
            <thead>
              <tr className="border-b border-line-strong">
                <th className={headClass}>{t("dr.arm")}</th>
                <th className={`${headClass} text-right`}>{t("dr.seriousAe")}</th>
                <th className={`${headClass} text-right`}>{t("dr.otherAe")}</th>
              </tr>
            </thead>
            <tbody>
              {facts.adverseEvents.map((group) => (
                <tr key={group.title} className="border-b border-line">
                  <td className="py-1 pr-3 text-ink-2">{group.title}</td>
                  <td className={cellClass}>{aeCell(group.seriousAffected, group.seriousAtRisk)}</td>
                  <td className={cellClass}>{aeCell(group.otherAffected, group.otherAtRisk)}</td>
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

/** "10/126 (7.9%)" */
function aeCell(affected: number | null, atRisk: number | null): string {
  if (affected == null || atRisk == null) return "—";
  const pct = atRisk > 0 ? ` (${((affected / atRisk) * 100).toFixed(1)}%)` : "";
  return `${affected}/${atRisk}${pct}`;
}
