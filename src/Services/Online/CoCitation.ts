import { findReferenceProvider } from "@/Lib/ProviderRouting/ProviderRegistry";
import { rankByCoCitation, type CoCitationPlan } from "@/Lib/Query/OnlineRankScoring";
import { isSameWork, workTitleKey } from "@/Lib/Paper/WorkIdentity";
import { annotateProvenance } from "@/Services/Online/SearchDispatch";
import { referenceSources, type ReferenceSource } from "@/Services/Online/ReferenceSources";
import type { ReferenceLookupIds } from "@/Providers/References/Types";
import type { NormalizedPaper } from "@/Types/Retrieval";
import { log } from "@/Lib/Logger";

/** What the path needs of a pool member: to look its references up, and to tell whether a work is it. */
export type CoCitationCandidate = Pick<NormalizedPaper, "doi" | "title" | "authors" | "year" | "isRetracted"> & {
  s2Id?: string | null;
};

export interface CoCitationPath<T extends CoCitationCandidate = NormalizedPaper> {
  /** The works on the path, most cited first: candidates already in the pool, or works fetched for it. */
  ranked: (T | NormalizedPaper)[];
  /** The works on the path that were not candidates, to add to the pool. */
  added: NormalizedPaper[];
}

const NO_PATH: CoCitationPath<never> = { ranked: [], added: [] };

/**
 * The second ranking path for online candidates: the works the candidates cite most often. The
 * reference sources are tried in the configured order; one source answers for the whole pool, since
 * each names works by its own IDs. A source that fails, or knows too few of the candidates'
 * reference lists, passes to the next.
 */
export async function findCoCitationPath<T extends CoCitationCandidate>(
  candidates: readonly T[],
  /** How many works, and from what year, by the search's preference. */
  plan: CoCitationPlan,
  signal?: AbortSignal,
): Promise<CoCitationPath<T>> {
  if (plan.limit === 0) return NO_PATH;
  const ids = candidates.map((p) => ({ doi: p.doi, s2Id: p.s2Id ?? null }));
  for (const source of referenceSources()) {
    try {
      const path = await pathFrom(source, candidates, ids, plan, signal);
      if (path != null) return path;
    } catch (error) {
      signal?.throwIfAborted();
      if (error instanceof Error && error.name === "AbortError") throw error;
      log.warn(
        { module: "Search" },
        `Co-citation path: ${source.name} failed, trying the next source: ${String(error)}`,
      );
    }
  }
  return NO_PATH;
}

/** The path from one source; null when it knows too few of the candidates' reference lists. */
async function pathFrom<T extends CoCitationCandidate>(
  source: ReferenceSource,
  candidates: readonly T[],
  ids: ReferenceLookupIds[],
  plan: CoCitationPlan,
  signal?: AbortSignal,
): Promise<CoCitationPath<T> | null> {
  const references = [...(await source.adapter.referenceIds(ids, source.config, signal)).values()];
  const citing = references.filter((refs) => refs.length > 0).length;
  const path = rankByCoCitation(references, plan.pool);
  if (path == null) {
    log.info({ module: "Search" }, `Co-citation path: ${source.name} has references for ${citing} candidates only`);
    return null;
  }
  if (path.length === 0) {
    log.info(
      { module: "Search" },
      `Co-citation path (${source.name}): no work cited by enough of ${citing} candidates`,
    );
    return NO_PATH;
  }

  const liveAdapter = findReferenceProvider(source.name) ?? source.adapter;
  const works = await liveAdapter.works(
    path.map((entry) => entry.id),
    source.config,
    signal,
  );
  const byDoi = new Map<string, T>();
  const byTitle = new Map<string, T[]>();
  for (const p of candidates) {
    if (p.doi != null) byDoi.set(p.doi.toLowerCase(), p);
    const key = workTitleKey(p.title);
    if (key != null) byTitle.set(key, [...(byTitle.get(key) ?? []), p]);
  }
  const ranked: (T | NormalizedPaper)[] = [];
  const added: NormalizedPaper[] = [];
  const missingOnly = plan.missingOnly === true;
  for (const work of works) {
    if ((missingOnly ? added.length : ranked.length) === plan.limit) break;
    const candidate =
      byDoi.get(work.doi?.toLowerCase() ?? "") ??
      byTitle.get(workTitleKey(work.title) ?? "")?.find((p) => isSameWork(p, work));
    // Widely cited is not sound: critiques and later trials keep citing a retracted study.
    if (work.isRetracted || candidate?.isRetracted === true) continue;
    // A work of unknown year is not taken for a recent one.
    const year = candidate?.year ?? work.year;
    if (plan.sinceYear != null && (year == null || year < plan.sinceYear)) continue;
    if (candidate != null) {
      if (missingOnly) continue;
      ranked.push(candidate);
    } else {
      added.push(work);
      ranked.push(work);
    }
  }
  annotateProvenance(added, source.name);
  const since = plan.sinceYear != null ? ` (${ranked.length} of ${works.length} from ${plan.sinceYear} on)` : "";
  log.info(
    { module: "Search" },
    `Co-citation path (${source.name}), cited by ${path.map((entry) => entry.citedBy).join("/")} of ${citing} candidates${since}: ${ranked
      .map((w) => w.title.slice(0, 50))
      .join(" | ")}; ${added.length} not yet candidates`,
  );
  return { ranked, added };
}
