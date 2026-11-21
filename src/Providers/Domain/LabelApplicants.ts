import { log } from "@/Lib/Logger";
import type { FdaDrugLabel, FdaDrugLabelCandidate } from "@/Types/Domain";
import { dailymedLabelUrl, labelerMatchesApplicant, listDailyMedSpls } from "./DailyMed";
import { getApplicationSponsors } from "@/Providers/Clients/DrugsFda";

const APPLICATION_NUMBER = /^(?:NDA|ANDA|BLA)\d{6}$/u;
/** DailyMed is paced at one request a second; a generic with many ANDAs must not stall the search. */
const MAX_DAILYMED_LOOKUPS = 5;

function annotate<T extends FdaDrugLabelCandidate>(label: T, sponsors: Map<string, string>): T {
  const applicant = label.applicationNumbers
    .map((application) => sponsors.get(application))
    .find((name) => name != null);
  if (applicant == null) return label;
  const labelerIsApplicant = label.manufacturers.some((labeler) => labelerMatchesApplicant(labeler, applicant));
  return { ...label, applicant, labelerIsApplicant };
}

/** Holder labels first, then labels with an unknown labeler, then repackager copies; openFDA order within each. */
function holderLabelsFirst(candidates: FdaDrugLabelCandidate[]): FdaDrugLabelCandidate[] {
  const rank = (candidate: FdaDrugLabelCandidate) =>
    candidate.labelerIsApplicant === true ? 0 : candidate.labelerIsApplicant === false ? 2 : 1;
  return [...candidates].sort((a, b) => rank(a) - rank(b));
}

/**
 * Mark each label whose labeler is not the application holder. When openFDA holds only such copies
 * for an application, add the holder's current SPL from DailyMed as another candidate. Holder labels
 * are listed first. Lookups that fail leave the openFDA candidates as they were.
 */
export async function withApplicantLabels(
  candidates: FdaDrugLabelCandidate[],
  signal?: AbortSignal,
): Promise<FdaDrugLabelCandidate[]> {
  const applications = [
    ...new Set(
      candidates.flatMap((candidate) => candidate.applicationNumbers).filter((n) => APPLICATION_NUMBER.test(n)),
    ),
  ];
  if (applications.length === 0) return candidates;
  try {
    const sponsors = await getApplicationSponsors(applications, signal);
    const annotated = candidates.map((candidate) => annotate(candidate, sponsors));
    const added: FdaDrugLabelCandidate[] = [];
    const missingHolder = [...sponsors].filter(
      ([application]) =>
        !annotated.some(
          (candidate) => candidate.applicationNumbers.includes(application) && candidate.labelerIsApplicant === true,
        ),
    );
    if (missingHolder.length > MAX_DAILYMED_LOOKUPS) {
      log.warn(
        { module: "OpenFda" },
        `${missingHolder.length} applications lack a holder label; checking DailyMed for the first ${MAX_DAILYMED_LOOKUPS}`,
      );
    }
    for (const [application, applicant] of missingHolder.slice(0, MAX_DAILYMED_LOOKUPS)) {
      const holderSpl = (await listDailyMedSpls(application, signal)).find(
        (spl) =>
          spl.labeler != null &&
          labelerMatchesApplicant(spl.labeler, applicant) &&
          ![...annotated, ...added].some((candidate) => candidate.setId === spl.setId),
      );
      const template = annotated.find((candidate) => candidate.applicationNumbers.includes(application));
      if (holderSpl?.labeler == null || template == null) continue;
      // Product fields come from the repackager copy of the same application; the label text is read
      // from DailyMed only if this candidate is selected.
      added.push({
        ...template,
        setId: holderSpl.setId,
        splId: null,
        version: String(holderSpl.version),
        effectiveTime: null,
        manufacturers: [holderSpl.labeler],
        dailymedUrl: dailymedLabelUrl(holderSpl.setId),
        applicant,
        labelerIsApplicant: true,
        labelSource: "dailymed",
      });
    }
    return holderLabelsFirst([...annotated, ...added]);
  } catch (error) {
    if (signal?.aborted === true) throw error;
    log.warn({ module: "OpenFda" }, `Applicant label lookup failed; keeping openFDA candidates: ${String(error)}`);
    return candidates;
  }
}

/** Applicant fields for one selected label. A failed lookup leaves them unknown. */
export async function withApplicant(label: FdaDrugLabel, signal?: AbortSignal): Promise<FdaDrugLabel> {
  const applications = label.applicationNumbers.filter((n) => APPLICATION_NUMBER.test(n));
  if (applications.length === 0) return label;
  try {
    return annotate(label, await getApplicationSponsors(applications, signal));
  } catch (error) {
    if (signal?.aborted === true) throw error;
    log.warn({ module: "OpenFda" }, `Applicant lookup failed for SPL ${label.setId}: ${String(error)}`);
    return label;
  }
}
