import { rankByCoCitation, type CoCitationPlan } from "@/Lib/OnlineRankScoring";
import { isSameWork, normalizedTitleKey } from "@/Lib/WorkIdentity";
import { annotateProvenance } from "@/Services/Online/SearchDispatch";
import { referenceSources, type ReferenceSource } from "@/Services/Online/ReferenceSources";
import type { ReferenceLookupIds } from "@/Providers/References/Types";
import type { NormalizedPaper } from "@/Types/Retrieval";
import { log } from "@/Lib/Logger";

export interface CoCitationPath {
  /** The works on the path, most cited first: candidates already in the pool, or works fetched for it. */
  ranked: NormalizedPaper[];
  /** The works on the path that were not candidates, to add to the pool. */
  added: NormalizedPaper[];
}

const NO_PATH: CoCitationPath = { ranked: [], added: [] };

/**
 * The second ranking path for online candidates: the works the candidates cite most often. The
 * reference sources are tried in the configured order; one source answers for the whole pool, since
 * each names works by its own IDs. A source that fails, or knows too few of the candidates'
 * reference lists, passes to the next.
 */
export async function findCoCitationPath(
  candidates: readonly NormalizedPaper[],
  /** How many works, and from what year, by the search's preference. */
  plan: CoCitationPlan,
  signal?: AbortSignal,
): Promise<CoCitationPath> {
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
async function pathFrom(
  source: ReferenceSource,
  candidates: readonly NormalizedPaper[],
  ids: ReferenceLookupIds[],
  plan: CoCitationPlan,
  signal?: AbortSignal,
): Promise<CoCitationPath | null> {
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
      `Co-citation path (${source.name}): no work cited by a quarter of ${citing} candidates`,
    );
    return NO_PATH;
  }

  const works = await source.adapter.works(
    path.map((entry) => entry.id),
    source.config,
    signal,
  );
  const byDoi = new Map<string, NormalizedPaper>();
  const byTitle = new Map<string, NormalizedPaper[]>();
  for (const p of candidates) {
    if (p.doi != null) byDoi.set(p.doi.toLowerCase(), p);
    const key = normalizedTitleKey(p.title);
    if (key != null) byTitle.set(key, [...(byTitle.get(key) ?? []), p]);
  }
  const ranked: NormalizedPaper[] = [];
  const added: NormalizedPaper[] = [];
  for (const work of works) {
    if (ranked.length === plan.limit) break;
    const candidate =
      byDoi.get(work.doi?.toLowerCase() ?? "") ??
      byTitle.get(normalizedTitleKey(work.title) ?? "")?.find((p) => isSameWork(p, work));
    // Widely cited is not sound: critiques and later trials keep citing a retracted study.
    if (work.isRetracted || candidate?.isRetracted === true) continue;
    // A work of unknown year is not taken for a recent one.
    const year = candidate?.year ?? work.year;
    if (plan.sinceYear != null && (year == null || year < plan.sinceYear)) continue;
    if (candidate != null) ranked.push(candidate);
    else {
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
