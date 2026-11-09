import { getOpenAlexReferencedWorks, getOpenAlexWorksByIds } from "@/Providers/Search/OpenAlex";
import { rankByCoCitation } from "@/Lib/OnlineRankScoring";
import { normalizedTitleKey } from "@/Lib/WorkIdentity";
import { annotateProvenance } from "@/Services/Online/SearchDispatch";
import type { SearchProviderConfig } from "@/Types/Settings";
import type { NormalizedPaper } from "@/Types/Retrieval";
import { log } from "@/Lib/Logger";

export interface CoCitationPath {
  /** The works on the path, most cited first: candidates already in the pool, or works fetched for it. */
  ranked: NormalizedPaper[];
  /** The works on the path that were not candidates, to add to the pool. */
  added: NormalizedPaper[];
}

/**
 * The second ranking path for online candidates: the works the candidates cite most often, from their
 * reference lists in OpenAlex (one request per fifty DOIs, one more for the works found). Without
 * OpenAlex there is no path.
 */
export async function findCoCitationPath(
  candidates: readonly NormalizedPaper[],
  providers: SearchProviderConfig[],
  signal?: AbortSignal,
): Promise<CoCitationPath> {
  const openAlex = providers.find(
    (c): c is Extract<SearchProviderConfig, { provider: "openalex" }> => c.enabled && c.provider === "openalex",
  );
  if (openAlex == null) return { ranked: [], added: [] };
  const apiKey = openAlex.apiKey.length > 0 ? openAlex.apiKey : undefined;

  const dois = candidates.flatMap((p) => (p.doi != null ? [p.doi] : []));
  const references = await getOpenAlexReferencedWorks(dois, signal, apiKey);
  const path = rankByCoCitation([...references.values()]);
  const citing = [...references.values()].filter((refs) => refs.length > 0).length;
  if (path.length === 0) {
    log.info({ module: "Search" }, `Co-citation path: no work cited by a quarter of ${citing} candidates`);
    return { ranked: [], added: [] };
  }

  const works = await getOpenAlexWorksByIds(
    path.map((entry) => entry.id),
    signal,
    apiKey,
  );
  const byKey = new Map<string, NormalizedPaper>();
  for (const p of candidates)
    for (const key of [p.doi?.toLowerCase(), normalizedTitleKey(p.title)]) if (key != null) byKey.set(key, p);
  const ranked: NormalizedPaper[] = [];
  const added: NormalizedPaper[] = [];
  for (const work of works) {
    const candidate = byKey.get(work.doi?.toLowerCase() ?? "") ?? byKey.get(normalizedTitleKey(work.title) ?? "");
    if (candidate != null) ranked.push(candidate);
    else {
      added.push(work);
      ranked.push(work);
    }
  }
  annotateProvenance(added, "openalex");
  log.info(
    { module: "Search" },
    `Co-citation path, cited by ${path.map((entry) => entry.citedBy).join("/")} of ${citing} candidates: ${works
      .map((w) => w.title.slice(0, 50))
      .join(" | ")}; ${added.length} not yet candidates`,
  );
  return { ranked, added };
}
