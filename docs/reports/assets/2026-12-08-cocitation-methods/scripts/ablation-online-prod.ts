import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { initializeDatabase } from "@/DB/Seed";
import { TimeoutError, isApiError } from "@/Lib/Errors/ApiError";
import { errorText } from "@/Lib/Errors/ErrorContext";
import { workTitleKey, normalizedTitleKey, isSameWork } from "@/Lib/Paper/WorkIdentity";
import { SEARCH_DEADLINE_MS } from "@/Lib/Pipeline/PipelineConstants";
import { domainToSources } from "@/Lib/ProviderRouting/DomainProviderMatrix";
import { getSearchProvider, registerAllProviders } from "@/Lib/ProviderRouting/ProviderRegistry";
import {
  ONLINE_RELEVANCE_FLOOR,
  coCitationPlan,
  combinedRankScore,
  compareEnrichPriority,
  paperQualityScore,
  rankByCoCitation,
  recentSinceYear,
  rerankQueriesFor,
  type CoCitationPlan,
} from "@/Lib/Query/OnlineRankScoring";
import type { ReferenceSource } from "@/Services/Online/ReferenceSources";
import { getS2Recommendations } from "@/Providers/Clients/SemanticScholar";
import type { SearchPlanOptions } from "@/Providers/Search/Types";
import { rankPapers } from "@/Services/Online/CandidateRanking";
import { fillIncompleteCandidates } from "@/Services/Online/IncompleteCandidates";
import { referenceSources } from "@/Services/Online/ReferenceSources";
import {
  annotateProvenance,
  dedup,
  enrichPapers,
  normalizeS2Paper,
} from "@/Services/Online/SearchDispatch";
import { planQuery } from "@/Services/Query/QueryPlanner";
import { getSettings } from "@/Services/Settings";
import type { SearchProviderConfig } from "@/Types/ProviderSettings";
import type { LiteraturePreference, QueryPlan } from "@/Types/Query";
import type { NormalizedPaper } from "@/Types/Retrieval";

const HERE = dirname(fileURLToPath(import.meta.url));
const BASE_DIR = resolve(HERE, "..");
const DATA_DIR = join(BASE_DIR, "data");
const RESULTS_DIR = join(BASE_DIR, "results", "prod-ablation");
const POOLS_PATH = join(DATA_DIR, "online-pools.json");
const REPORT_PATH = join(RESULTS_DIR, "online-ablation-summary.json");

const ENRICH_DEADLINE_MS = 15_000;
const TOP_CANDIDATES_DEFAULT = 10;

interface LandmarkEntry {
  query: string;
  hit: {
    id: string;
    title: string;
    publication_year?: number;
    cited_by_count?: number;
    doi?: string | null;
  } | null;
}

interface TopicSpec {
  id: string;
  set: "classic" | "recent";
  question: string;
  preference: LiteraturePreference;
  landmarks: Array<{ id: string; title: string; doi: string | null; year: number | null }>;
}

const PROD_QUESTIONS_CLASSIC: Array<{ id: string; question: string }> = [
  { id: "cv", question: "深度学习图像识别" },
  { id: "crispr", question: "CRISPR 基因编辑" },
  { id: "ipsc", question: "诱导多能干细胞" },
  { id: "melanoma", question: "免疫检查点抑制剂治疗黑色素瘤" },
  { id: "semaglutide", question: "司美格鲁肽减重效果" },
  { id: "graphene", question: "石墨烯研究" },
  { id: "perovskite", question: "钙钛矿太阳能电池" },
  { id: "minwage", question: "最低工资对就业的影响" },
  { id: "replication", question: "心理学研究的可重复性" },
  { id: "boundaries", question: "行星边界" },
  { id: "multitest", question: "多重假设检验校正" },
  { id: "network", question: "人际关系网络对找工作的作用" },
  { id: "rlhf", question: "大语言模型的人类反馈强化学习" },
  { id: "smoking", question: "吸烟与肺癌" },
  { id: "alphafold", question: "蛋白质结构预测" },
];

const PROD_QUESTIONS_RECENT: Array<{ id: string; question: string }> = [
  { id: "r1_sema_cv", question: "司美格鲁肽对心血管结局有什么影响？" },
  { id: "r2_amyloid", question: "抗淀粉样蛋白抗体治疗阿尔茨海默病的疗效如何？" },
  { id: "r3_reasoning", question: "如何训练大语言模型的推理能力？" },
  { id: "r4_cart", question: "CAR-T 细胞疗法能治疗自身免疫病吗？" },
  { id: "r5_tirzepatide", question: "替尔泊肽的减重效果如何？" },
  { id: "r6_rsv", question: "RSV 疫苗对老年人的保护效果如何？" },
  { id: "r7_structure", question: "蛋白质结构预测的方法有哪些？" },
  { id: "r8_glp1_suicide", question: "GLP-1 受体激动剂会增加自杀风险吗？" },
];

function cleanDoi(raw: string | null | undefined): string | null {
  if (raw == null) return null;
  const trimmed = raw
    .trim()
    .replace(/^https?:\/\/(?:dx\.)?doi\.org\//iu, "")
    .toLowerCase();
  return trimmed.length > 0 ? trimmed : null;
}

function loadTopicSpecs(): TopicSpec[] {
  const lmClassic = JSON.parse(readFileSync(join(DATA_DIR, "landmarks.json"), "utf8")) as Record<
    string,
    LandmarkEntry[]
  >;
  const lmRecent = JSON.parse(readFileSync(join(DATA_DIR, "landmarks_r.json"), "utf8")) as Record<
    string,
    LandmarkEntry[]
  >;

  const specs: TopicSpec[] = [];
  for (const item of PROD_QUESTIONS_CLASSIC) {
    const entries = lmClassic[item.id] ?? [];
    specs.push({
      id: item.id,
      set: "classic",
      question: item.question,
      preference: "balanced",
      landmarks: entries
        .filter((e): e is { query: string; hit: NonNullable<LandmarkEntry["hit"]> } => e.hit != null)
        .map((e) => ({
          id: e.hit.id,
          title: e.hit.title,
          doi: cleanDoi(e.hit.doi),
          year: e.hit.publication_year ?? null,
        })),
    });
  }
  for (const item of PROD_QUESTIONS_RECENT) {
    const entries = lmRecent[item.id] ?? [];
    specs.push({
      id: item.id,
      set: "recent",
      question: item.question,
      preference: "recent",
      landmarks: entries
        .filter((e): e is { query: string; hit: NonNullable<LandmarkEntry["hit"]> } => e.hit != null)
        .map((e) => ({
          id: e.hit.id,
          title: e.hit.title,
          doi: cleanDoi(e.hit.doi),
          year: e.hit.publication_year ?? null,
        })),
    });
  }
  return specs;
}

function paperMatchesLandmark(
  paper: { doi?: string | null; title: string },
  landmark: { doi: string | null; title: string },
): boolean {
  const pDoi = cleanDoi(paper.doi);
  if (pDoi != null && landmark.doi != null && pDoi === landmark.doi) return true;
  const pNorm = normalizedTitleKey(paper.title);
  const lNorm = normalizedTitleKey(landmark.title);
  if (pNorm != null && lNorm != null && pNorm === lNorm) return true;
  const pWork = workTitleKey(paper.title);
  const lWork = workTitleKey(landmark.title);
  return pWork != null && lWork != null && pWork === lWork;
}

interface StoredCandidate {
  key: string;
  paper: NormalizedPaper;
  subRoutes: string[];
  relevanceScore: number;
  qualityScore: number;
  finalScore: number;
  isS2RecOnly: boolean;
  isCoCitationOnly: boolean;
}

interface CoCitationWorkMeta {
  refId: string;
  citedBy: number;
  paper: NormalizedPaper;
  relevanceScore: number | null;
  qualityScore: number | null;
  finalScore: number | null;
  poolKey: string | null;
}

interface SavedTopicPool {
  id: string;
  set: "classic" | "recent";
  question: string;
  preference: LiteraturePreference;
  timestamp: string;
  plan: QueryPlan;
  activeProviders: string[];
  timedOutProviders: string[];
  failedProviders: Record<string, string>;
  timingsMs: {
    plan: number;
    search: number;
    s2Rec: number;
    fillIncomplete: number;
    enrich: number;
    coCitationRefIds: number;
    coCitationWorks: number;
    rerank: number;
  };
  s2SeedsBeforeFill: string[];
  s2RecRawCount: number;
  s2RecNovelCount: number;
  coCitationSource: string | null;
  citingCount: number;
  totalPoolWithRefs: number;
  // candidate key -> referenced external work IDs (from winning reference source)
  citingRefsByKey: Record<string, string[]>;
  // top 100 co-cited counts from raw full pool (for threshold matrix)
  topCoCitedRaw: Array<{ id: string; citedBy: number }>;
  // resolved metadata for co-cited IDs (at least top 100 from raw pool, plus any needed by Arm 1/2/4)
  coCitedWorksById: Record<string, NormalizedPaper>;
  candidates: StoredCandidate[];
  landmarks: TopicSpec["landmarks"];
}

type PoolsFile = Record<string, SavedTopicPool>;

async function resolveWorksAligned(
  src: ReferenceSource,
  ids: string[],
  signal?: AbortSignal,
): Promise<Map<string, NormalizedPaper>> {
  const result = new Map<string, NormalizedPaper>();
  if (ids.length === 0) return result;

  if (src.name !== "openalex") {
    for (let i = 0; i < ids.length; i += 100) {
      const chunk = ids.slice(i, i + 100);
      const works = await src.adapter.works(chunk, src.config, signal);
      for (const w of works) {
        if (w.s2Id != null) result.set(w.s2Id, w);
      }
    }
    return result;
  }

  // OpenAlex works() keeps order, omitting IDs OpenAlex no longer serves.
  // Resolve in chunks of 100; only bisect a chunk if count < chunk.length.
  const resolveChunk = async (chunk: string[]): Promise<void> => {
    if (chunk.length === 0) return;
    const works = await src.adapter.works(chunk, src.config, signal);
    if (works.length === chunk.length) {
      for (let i = 0; i < chunk.length; i++) result.set(chunk[i]!, works[i]!);
      return;
    }
    if (works.length === 0) return;
    if (chunk.length === 1) {
      result.set(chunk[0]!, works[0]!);
      return;
    }
    const mid = Math.ceil(chunk.length / 2);
    await resolveChunk(chunk.slice(0, mid));
    await resolveChunk(chunk.slice(mid));
  };

  for (let i = 0; i < ids.length; i += 100) {
    await resolveChunk(ids.slice(i, i + 100));
  }
  return result;
}

function makePaperKey(paper: Pick<NormalizedPaper, "doi" | "title" | "authors">, indexFallback: number): string {
  const doi = cleanDoi(paper.doi);
  if (doi != null) return `doi:${doi}`;
  const tKey = workTitleKey(paper.title) ?? normalizedTitleKey(paper.title);
  if (tKey != null) return `title:${tKey}`;
  return `idx:${indexFallback}`;
}

async function searchOneSubQuery(
  config: SearchProviderConfig,
  label: string,
  fn: (signal: AbortSignal) => Promise<NormalizedPaper[]>,
  parentSignal?: AbortSignal,
): Promise<{ papers: NormalizedPaper[] } | { error: Error; retryable: boolean }> {
  parentSignal?.throwIfAborted();
  const timeout = config.timeoutMs;
  const ac = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const signal = parentSignal != null ? AbortSignal.any([ac.signal, parentSignal]) : ac.signal;
  try {
    const papers = await Promise.race([
      fn(signal),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          reject(new TimeoutError(`${config.provider} timed out after ${timeout}ms`, config.provider));
          ac.abort();
        }, timeout);
      }),
    ]);
    parentSignal?.throwIfAborted();
    return { papers };
  } catch (err) {
    parentSignal?.throwIfAborted();
    if (err instanceof Error && err.name === "AbortError") throw err;
    return {
      error: err instanceof Error ? err : new Error(String(err)),
      retryable: !(isApiError(err) && !err.retryable),
    };
  } finally {
    clearTimeout(timer);
  }
}

async function runProviderWithSubRoutes(
  config: SearchProviderConfig,
  plan: QueryPlan,
  perQueryFetchLimit: number,
  parentSignal: AbortSignal,
  planOptions: SearchPlanOptions,
): Promise<{
  papers: NormalizedPaper[];
  subRoutesByPaper: Map<NormalizedPaper, string>;
  error?: Error;
}> {
  const queries = plan.rewrites.length > 0 ? plan.rewrites : [plan.originalQuestion];
  const provider = getSearchProvider(config.provider);
  const perQueryLimit = Math.ceil(perQueryFetchLimit / queries.length);
  const planSubRoute =
    config.provider === "openalex" || config.provider === "semantic_scholar_internal"
      ? `most_cited:${config.provider}`
      : `field_cascade:${config.provider}`;
  const searchSubRoute = `search:${config.provider}`;

  const { searchPlan } = provider;
  const planned =
    searchPlan != null
      ? searchOneSubQuery(
          config,
          planSubRoute,
          (sig) => searchPlan(config, plan, perQueryLimit, planOptions, sig),
          parentSignal,
        )
      : null;

  const runRewrite = (plain: string) =>
    searchOneSubQuery(
      config,
      plain,
      (sig) => provider.search(config, plan, plain, perQueryLimit, sig),
      parentSignal,
    );

  const rewrites = async () => {
    if (provider.parallelRewrites) return Promise.all(queries.map(runRewrite));
    const outcomes = [];
    for (const plain of queries) {
      const o = await runRewrite(plain);
      outcomes.push(o);
      if ("error" in o && !o.retryable) break;
    }
    return outcomes;
  };

  const [planOutcome, rewriteOutcomes] = await Promise.all([planned, rewrites()]);
  const taggedOutcomes: Array<{ subRoute: string; outcome: { papers: NormalizedPaper[] } | { error: Error; retryable: boolean } }> = [];
  if (planOutcome != null) taggedOutcomes.push({ subRoute: planSubRoute, outcome: planOutcome });
  for (const ro of rewriteOutcomes) taggedOutcomes.push({ subRoute: searchSubRoute, outcome: ro });

  const papers: NormalizedPaper[] = [];
  const subRoutesByPaper = new Map<NormalizedPaper, string>();
  let lastError: Error | undefined;
  let allErrored = true;
  for (const item of taggedOutcomes) {
    if ("papers" in item.outcome) {
      allErrored = false;
      for (const p of item.outcome.papers) {
        subRoutesByPaper.set(p, item.subRoute);
        papers.push(p);
      }
    } else {
      lastError = item.outcome.error;
    }
  }
  if (allErrored && lastError != null) throw lastError;
  return { papers, subRoutesByPaper, error: lastError };
}

class WorkSubRouteRegistry {
  private byDoi = new Map<string, Set<string>>();
  private byTitle = new Map<string, Array<{ paper: Pick<NormalizedPaper, "doi" | "title" | "authors">; routes: Set<string> }>>();

  record(paper: NormalizedPaper, subRoute: string): void {
    const doi = cleanDoi(paper.doi);
    if (doi != null) {
      let s = this.byDoi.get(doi);
      if (!s) {
        s = new Set();
        this.byDoi.set(doi, s);
      }
      s.add(subRoute);
    }
    const tk = workTitleKey(paper.title);
    if (tk != null) {
      const bucket = this.byTitle.get(tk) ?? [];
      const found = bucket.find((b) => isSameWork(b.paper, paper));
      if (found) {
        found.routes.add(subRoute);
      } else {
        const s = new Set<string>([subRoute]);
        bucket.push({ paper: { doi: paper.doi, title: paper.title, authors: paper.authors }, routes: s });
        this.byTitle.set(tk, bucket);
      }
    }
  }

  getRoutes(paper: NormalizedPaper): string[] {
    const merged = new Set<string>();
    const doi = cleanDoi(paper.doi);
    if (doi != null) {
      for (const r of this.byDoi.get(doi) ?? []) merged.add(r);
    }
    const tk = workTitleKey(paper.title);
    if (tk != null) {
      for (const b of this.byTitle.get(tk) ?? []) {
        if (isSameWork(b.paper, paper)) {
          for (const r of b.routes) merged.add(r);
        }
      }
    }
    return [...merged].sort();
  }
}

async function collectTopicPool(spec: TopicSpec): Promise<SavedTopicPool> {
  const settings = getSettings();
  const config = settings.onlineSearch;
  const enabledProviders = config.searchProviders.filter((c) => c.enabled);
  const fetchLimit = config.maxResults * config.overFetchMultiplier;
  const topCandidates = config.topCandidates;

  const tPlan0 = Date.now();
  const plan = await planQuery(spec.question);
  const planMs = Date.now() - tPlan0;

  const allowed = domainToSources(plan.domain);
  const activeProviders =
    allowed != null ? enabledProviders.filter((c) => allowed.includes(c.provider)) : enabledProviders;
  const searchDeadlineMs =
    activeProviders.length === 1
      ? Math.max(SEARCH_DEADLINE_MS, activeProviders[0]?.timeoutMs ?? SEARCH_DEADLINE_MS)
      : SEARCH_DEADLINE_MS;
  const planOptions: SearchPlanOptions =
    spec.preference === "recent" ? { sinceYear: recentSinceYear(new Date().getFullYear()) } : {};

  const seenDoi = new Map<string, NormalizedPaper>();
  const seenTitle = new Map<string, NormalizedPaper[]>();
  const allPapers: NormalizedPaper[] = [];
  const subRouteReg = new WorkSubRouteRegistry();

  const searchAc = new AbortController();
  const pending = new Set(activeProviders.map((p) => p.provider));
  const failedProviders: Record<string, string> = {};
  let searchClosed = false;

  const tSearch0 = Date.now();
  const providerJobs = activeProviders.map(async (cfg) => {
    try {
      const res = await runProviderWithSubRoutes(cfg, plan, fetchLimit, searchAc.signal, planOptions);
      if (searchClosed) return;
      for (const [p, sr] of res.subRoutesByPaper.entries()) {
        subRouteReg.record(p, sr);
      }
      annotateProvenance(res.papers, cfg.provider);
      const novel = dedup(res.papers, seenDoi, seenTitle);
      allPapers.push(...novel);
      if (res.error != null) failedProviders[cfg.provider] = `partial: ${res.error.message}`;
    } catch (err) {
      if (searchClosed) return;
      failedProviders[cfg.provider] = errorText(err);
    } finally {
      pending.delete(cfg.provider);
    }
  });

  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      Promise.allSettled(providerJobs),
      new Promise<void>((resolveRace) => {
        timer = setTimeout(resolveRace, searchDeadlineMs);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
  searchClosed = true;
  const timedOutProviders = [...pending];
  if (timedOutProviders.length > 0) {
    searchAc.abort(new Error(`Search deadline ${searchDeadlineMs}ms`));
  }
  const searchMs = Date.now() - tSearch0;

  // S2 recommendations probe (exact same position as CandidateSearch.ts:270, timed separately)
  const s2SeedsBeforeFill = allPapers
    .filter((p): p is typeof p & { s2Id: string } => p.s2Id != null)
    .sort((a, b) => (b.citationCount ?? 0) - (a.citationCount ?? 0))
    .slice(0, 5)
    .map((p) => p.s2Id);

  const s2RecNovelRaw: NormalizedPaper[] = [];
  let s2RecRawCount = 0;
  const tS20 = Date.now();
  if (s2SeedsBeforeFill.length > 0) {
    try {
      const s2Key = config.searchProviders.find((p) => p.provider === "semantic_scholar")?.apiKey;
      const recs = await getS2Recommendations(s2SeedsBeforeFill, [], 20, s2Key);
      s2RecRawCount = recs.length;
      const recPapers = recs.map(normalizeS2Paper);
      annotateProvenance(recPapers, "s2_recommendations");
      // Check novelty against seenDoi / seenTitle WITHOUT mutating seenDoi/seenTitle for main pool
      const probeDoi = new Map(seenDoi);
      const probeTitle = new Map(
        [...seenTitle.entries()].map(([k, arr]) => [k, [...arr]]),
      );
      const novel = dedup(recPapers, probeDoi, probeTitle);
      s2RecNovelRaw.push(...novel);
    } catch (err) {
      console.warn(`[${spec.id}] s2_recommendations probe failed: ${errorText(err)}`);
    }
  }
  const s2RecMs = Date.now() - tS20;

  // Fill incomplete candidates & enrich main pool (matching CandidateSearch.ts)
  const enrichSignal = AbortSignal.timeout(ENRICH_DEADLINE_MS);
  const tFill0 = Date.now();
  try {
    await fillIncompleteCandidates(allPapers, config.searchProviders, enrichSignal);
  } catch (err) {
    console.warn(`[${spec.id}] fillIncompleteCandidates partial/timeout: ${errorText(err)}`);
  }
  const fillMs = Date.now() - tFill0;

  const enrichCap = Math.max(50, topCandidates * 5);
  let papersToEnrich = allPapers;
  if (allPapers.length > enrichCap) {
    allPapers.sort(compareEnrichPriority);
    papersToEnrich = allPapers.slice(0, enrichCap);
  }
  const tEnrich0 = Date.now();
  try {
    await enrichPapers(papersToEnrich, config.searchProviders, enrichSignal);
  } catch (err) {
    console.warn(`[${spec.id}] enrichPapers partial/timeout: ${errorText(err)}`);
  }
  const enrichMs = Date.now() - tEnrich0;

  // Enrich s2RecNovelRaw separately so it does not eat main pool's enrich deadline
  if (s2RecNovelRaw.length > 0) {
    try {
      const sig = AbortSignal.timeout(ENRICH_DEADLINE_MS);
      await fillIncompleteCandidates(s2RecNovelRaw, config.searchProviders, sig);
      await enrichPapers(s2RecNovelRaw, config.searchProviders, sig);
    } catch (err) {
      console.warn(`[${spec.id}] s2Rec enrichment warning: ${errorText(err)}`);
    }
  }

  // Raw Co-Citation probe: sort allPapers by compareEnrichPriority (matching CandidateSearch.ts:328)
  const sortedForRefs = [...allPapers].sort(compareEnrichPriority);
  const keyByPaper = new Map<NormalizedPaper, string>();
  const keyCounts = new Map<string, number>();
  for (let i = 0; i < sortedForRefs.length; i++) {
    const p = sortedForRefs[i]!;
    let baseKey = makePaperKey(p, i);
    const seenN = keyCounts.get(baseKey) ?? 0;
    keyCounts.set(baseKey, seenN + 1);
    if (seenN > 0) baseKey = `${baseKey}#${seenN}`;
    keyByPaper.set(p, baseKey);
  }

  const citingRefsByKey: Record<string, string[]> = {};
  let coCitationSource: string | null = null;
  let winningSourceObj: ReferenceSource | null = null;
  let topCoCitedRaw: Array<{ id: string; citedBy: number }> = [];
  const coCitedWorksById: Record<string, NormalizedPaper> = {};
  let citingCount = 0;

  const tRefIds0 = Date.now();
  for (const src of referenceSources()) {
    try {
      const lookupIds = sortedForRefs.map((p) => ({ doi: p.doi, s2Id: p.s2Id ?? null }));
      const refMap = await src.adapter.referenceIds(lookupIds, src.config, AbortSignal.timeout(ENRICH_DEADLINE_MS));
      // Match returned citing keys back to sortedForRefs
      const refLists: string[][] = [];
      for (const p of sortedForRefs) {
        const k = keyByPaper.get(p)!;
        const doi = cleanDoi(p.doi);
        const refs =
          (doi != null ? refMap.get(doi) : undefined) ??
          (p.doi != null ? refMap.get(p.doi) : undefined) ??
          (p.s2Id != null ? refMap.get(p.s2Id) : undefined);
        if (refs != null && refs.length > 0) {
          citingRefsByKey[k] = refs;
          refLists.push(refs);
        }
      }
      if (refLists.length >= 20) {
        coCitationSource = src.name;
        winningSourceObj = src;
        citingCount = refLists.length;
        topCoCitedRaw = rankByCoCitation(refLists, 100, 0.0) ?? [];
        break;
      }
      // If < 20, clear partial map and try next source
      for (const k of Object.keys(citingRefsByKey)) delete citingRefsByKey[k];
    } catch (err) {
      console.warn(`[${spec.id}] referenceIds(${src.name}) failed: ${errorText(err)}`);
    }
  }
  const coCitationRefIdsMs = Date.now() - tRefIds0;

  const tWorks0 = Date.now();
  const coCitationAddedNovel: NormalizedPaper[] = [];
  if (winningSourceObj != null && topCoCitedRaw.length > 0) {
    try {
      // Collect top-100 of full pool + top-20 of ablation subsets so Arm 1/2/4 co-citation never misses an ID.
      const wantedIdSet = new Set<string>(topCoCitedRaw.map((x) => x.id));
      for (const pred of [
        (r: string[]) => r.some((x) => !x.startsWith("most_cited:")),
        (r: string[]) => r.some((x) => !x.startsWith("field_cascade:")),
        (r: string[]) => r.some((x) => x.startsWith("search:")),
      ]) {
        const subRefs: string[][] = [];
        for (const p of sortedForRefs) {
          if (!pred(subRouteReg.getRoutes(p))) continue;
          const refs = citingRefsByKey[keyByPaper.get(p)!];
          if (refs != null && refs.length > 0) subRefs.push(refs);
        }
        for (const item of rankByCoCitation(subRefs, 20, 0.0) ?? []) {
          wantedIdSet.add(item.id);
        }
      }

      const alignedMap = await resolveWorksAligned(
        winningSourceObj,
        [...wantedIdSet],
        AbortSignal.timeout(ENRICH_DEADLINE_MS),
      );
      for (const [refId, w] of alignedMap.entries()) {
        coCitedWorksById[refId] = w;
        annotateProvenance([w], winningSourceObj.name);
        const probeDoi = new Map(seenDoi);
        const probeTitle = new Map([...seenTitle.entries()].map(([k, arr]) => [k, [...arr]]));
        const novel = dedup([w], probeDoi, probeTitle);
        if (novel.length > 0 && !coCitationAddedNovel.some((x) => isSameWork(x, w))) {
          coCitationAddedNovel.push(w);
        }
      }
      if (coCitationAddedNovel.length > 0) {
        await enrichPapers(coCitationAddedNovel, config.searchProviders, AbortSignal.timeout(ENRICH_DEADLINE_MS));
      }
    } catch (err) {
      console.warn(`[${spec.id}] coCitation works() failed: ${errorText(err)}`);
    }
  }
  const coCitationWorksMs = Date.now() - tWorks0;

  // Score union via rankPapers (reranker) and assert zero null relevanceScores!
  const unionForScoring: Array<{
    key: string;
    paper: NormalizedPaper;
    subRoutes: string[];
    isS2RecOnly: boolean;
    isCoCitationOnly: boolean;
  }> = [];

  for (const p of sortedForRefs) {
    unionForScoring.push({
      key: keyByPaper.get(p)!,
      paper: p,
      subRoutes: subRouteReg.getRoutes(p),
      isS2RecOnly: false,
      isCoCitationOnly: false,
    });
  }
  for (let i = 0; i < coCitationAddedNovel.length; i++) {
    const p = coCitationAddedNovel[i]!;
    unionForScoring.push({
      key: `cocit:${makePaperKey(p, i)}`,
      paper: p,
      subRoutes: ["co_citation"],
      isS2RecOnly: false,
      isCoCitationOnly: true,
    });
  }
  for (let i = 0; i < s2RecNovelRaw.length; i++) {
    const p = s2RecNovelRaw[i]!;
    // Avoid duplicating if also in coCitationAddedNovel
    const dupInCoCit = coCitationAddedNovel.find((c) => isSameWork(c, p));
    if (dupInCoCit != null) {
      const target = unionForScoring.find((u) => u.paper === dupInCoCit);
      if (target) target.subRoutes.push("s2_recommendations");
      continue;
    }
    unionForScoring.push({
      key: `s2rec:${makePaperKey(p, i)}`,
      paper: p,
      subRoutes: ["s2_recommendations"],
      isS2RecOnly: true,
      isCoCitationOnly: false,
    });
  }

  const rerankQueries = rerankQueriesFor(plan);
  const relByPaper = new Map<NormalizedPaper, number | null>();
  const qualByPaper = new Map<NormalizedPaper, number>();
  const finalByPaper = new Map<NormalizedPaper, number>();

  const tRerank0 = Date.now();
  if (unionForScoring.length > 0) {
    await rankPapers(
      unionForScoring.map((u) => u.paper),
      rerankQueries,
      undefined,
      undefined,
      (entries) => {
        for (const e of entries) {
          relByPaper.set(e.paper, e.relevanceScore);
          qualByPaper.set(e.paper, e.qualityScore);
          finalByPaper.set(e.paper, e.finalScore);
        }
      },
      { preference: spec.preference },
    );
  }
  const rerankMs = Date.now() - tRerank0;

  for (const u of unionForScoring) {
    const rel = relByPaper.get(u.paper);
    if (rel == null) {
      throw new Error(
        `ABORTED [${spec.id}]: reranker returned null relevanceScore for "${u.paper.title}" — check SiliconFlow quota/API!`,
      );
    }
  }

  const candidates: StoredCandidate[] = unionForScoring.map((u) => ({
    key: u.key,
    paper: u.paper,
    subRoutes: u.subRoutes,
    relevanceScore: relByPaper.get(u.paper)!,
    qualityScore: qualByPaper.get(u.paper)!,
    finalScore: finalByPaper.get(u.paper)!,
    isS2RecOnly: u.isS2RecOnly,
    isCoCitationOnly: u.isCoCitationOnly,
  }));

  return {
    id: spec.id,
    set: spec.set,
    question: spec.question,
    preference: spec.preference,
    timestamp: new Date().toISOString(),
    plan,
    activeProviders: activeProviders.map((p) => p.provider),
    timedOutProviders,
    failedProviders,
    timingsMs: {
      plan: planMs,
      search: searchMs,
      s2Rec: s2RecMs,
      fillIncomplete: fillMs,
      enrich: enrichMs,
      coCitationRefIds: coCitationRefIdsMs,
      coCitationWorks: coCitationWorksMs,
      rerank: rerankMs,
    },
    s2SeedsBeforeFill,
    s2RecRawCount,
    s2RecNovelCount: s2RecNovelRaw.length,
    coCitationSource,
    citingCount,
    totalPoolWithRefs: sortedForRefs.length,
    citingRefsByKey,
    topCoCitedRaw,
    coCitedWorksById,
    candidates,
    landmarks: spec.landmarks,
  };
}

// ---------------------------------------------------------------------------
// Offline Evaluation: Arms 0-5 + Co-Citation Threshold Matrix
// ---------------------------------------------------------------------------

function findMatchingCandidate(
  work: Pick<NormalizedPaper, "doi" | "title" | "authors">,
  list: readonly StoredCandidate[],
): StoredCandidate | undefined {
  const wDoi = cleanDoi(work.doi);
  if (wDoi != null) {
    const byDoi = list.find((c) => cleanDoi(c.paper.doi) === wDoi);
    if (byDoi != null) return byDoi;
  }
  return list.find((c) => isSameWork(c.paper, work));
}

function simulateCoCitationSelection(
  pool: SavedTopicPool,
  searchPool: StoredCandidate[],
  plan: { limit: number; pool: number; sinceYear: number | null; topFraction: number; mode: "in-pool" | "missing-only" },
): {
  coCitationPath: StoredCandidate[];
  added: StoredCandidate[];
  inPoolHits: number;
  selectedRefs: Array<{ refId: string; citedBy: number; title: string; year: number | null; inPool: boolean }>;
} {
  const refLists: string[][] = [];
  for (const c of searchPool) {
    const refs = pool.citingRefsByKey[c.key];
    if (refs != null && refs.length > 0) refLists.push(refs);
  }
  const scanLimit = plan.mode === "missing-only" ? 100 : plan.pool;
  const raw = rankByCoCitation(refLists, scanLimit, plan.topFraction);
  if (raw == null || raw.length === 0) {
    return { coCitationPath: [], added: [], inPoolHits: 0, selectedRefs: [] };
  }

  const coCitationPath: StoredCandidate[] = [];
  const added: StoredCandidate[] = [];
  const selectedRefs: Array<{ refId: string; citedBy: number; title: string; year: number | null; inPool: boolean }> = [];
  let inPoolHits = 0;

  for (const item of raw) {
    if (plan.mode === "in-pool" && coCitationPath.length >= plan.limit) break;
    if (plan.mode === "missing-only" && added.length >= plan.limit) break;
    const work = pool.coCitedWorksById[item.id];
    if (work == null) continue;
    const matchedSearch = findMatchingCandidate(work, searchPool);
    if (work.isRetracted || matchedSearch?.paper.isRetracted === true) continue;
    const year = matchedSearch?.paper.year ?? work.year;
    if (plan.sinceYear != null && (year == null || year < plan.sinceYear)) continue;

    if (matchedSearch != null) {
      inPoolHits++;
      if (plan.mode === "in-pool") {
        coCitationPath.push(matchedSearch);
        selectedRefs.push({ refId: item.id, citedBy: item.citedBy, title: work.title, year, inPool: true });
      }
    } else {
      const scored = findMatchingCandidate(work, pool.candidates);
      if (scored == null) continue;
      added.push(scored);
      coCitationPath.push(scored);
      selectedRefs.push({ refId: item.id, citedBy: item.citedBy, title: work.title, year, inPool: false });
    }
  }
  return { coCitationPath, added, inPoolHits, selectedRefs };
}

interface ArmSummary {
  name: string;
  classicLandmarks: { hitPool: number; hitTop10: number; hitAcquired: number; total: number };
  recentLandmarks: { hitPool: number; hitTop10: number; hitAcquired: number; total: number };
  allLandmarks: { hitPool: number; hitTop10: number; hitAcquired: number; total: number };
  avgSearchPool: number;
  avgAcquired: number;
  byTopic: Record<string, { hitPool: number; hitTop10: number; hitAcquired: number; total: number; acquiredCount: number }>;
}

function evalArm(pools: SavedTopicPool[], armName: string, mode: "full" | "no_most_cited" | "no_field_cascade" | "no_cocit" | "search_cocit" | "plus_s2"): ArmSummary {
  const currentYear = new Date().getFullYear();
  const byTopic: ArmSummary["byTopic"] = {};
  const counts = {
    classic: { hitPool: 0, hitTop10: 0, hitAcquired: 0, total: 0 },
    recent: { hitPool: 0, hitTop10: 0, hitAcquired: 0, total: 0 },
  };
  let sumSearchPool = 0;
  let sumAcquired = 0;

  for (const pool of pools) {
    let searchPool: StoredCandidate[];
    if (mode === "no_most_cited") {
      searchPool = pool.candidates.filter(
        (c) => !c.isCoCitationOnly && !c.isS2RecOnly && c.subRoutes.some((r) => !r.startsWith("most_cited:")),
      );
    } else if (mode === "no_field_cascade") {
      searchPool = pool.candidates.filter(
        (c) => !c.isCoCitationOnly && !c.isS2RecOnly && c.subRoutes.some((r) => !r.startsWith("field_cascade:")),
      );
    } else if (mode === "search_cocit") {
      searchPool = pool.candidates.filter(
        (c) => !c.isCoCitationOnly && !c.isS2RecOnly && c.subRoutes.some((r) => r.startsWith("search:")),
      );
    } else if (mode === "plus_s2") {
      searchPool = pool.candidates.filter((c) => !c.isCoCitationOnly);
    } else {
      searchPool = pool.candidates.filter((c) => !c.isCoCitationOnly && !c.isS2RecOnly);
    }
    sumSearchPool += searchPool.length;

    let coCitationPath: StoredCandidate[] = [];
    let coCitationAdded: StoredCandidate[] = [];
    if (mode !== "no_cocit") {
      const plan = coCitationPlan(pool.preference, currentYear);
      const sim = simulateCoCitationSelection(pool, searchPool, {
        limit: plan.limit,
        pool: plan.pool,
        sinceYear: plan.sinceYear,
        topFraction: 0.6,
        mode: "in-pool",
      });
      coCitationPath = sim.coCitationPath;
      coCitationAdded = sim.added;
    }

    const fullPool = [...searchPool, ...coCitationAdded];
    const ranked = fullPool
      .filter((c) => c.relevanceScore >= ONLINE_RELEVANCE_FLOOR)
      .sort((a, b) => b.finalScore - a.finalScore)
      .slice(0, TOP_CANDIDATES_DEFAULT);
    const inRanked = new Set(ranked.map((c) => c.key));
    const coCitedTrack = coCitationPath.filter((c) => !inRanked.has(c.key));
    const acquired = [...ranked, ...coCitedTrack];
    sumAcquired += acquired.length;

    let hitPool = 0;
    let hitTop10 = 0;
    let hitAcquired = 0;
    for (const lm of pool.landmarks) {
      if (fullPool.some((c) => paperMatchesLandmark(c.paper, lm))) hitPool++;
      if (ranked.some((c) => paperMatchesLandmark(c.paper, lm))) hitTop10++;
      if (acquired.some((c) => paperMatchesLandmark(c.paper, lm))) hitAcquired++;
    }
    const bucket = counts[pool.set];
    bucket.hitPool += hitPool;
    bucket.hitTop10 += hitTop10;
    bucket.hitAcquired += hitAcquired;
    bucket.total += pool.landmarks.length;
    byTopic[pool.id] = { hitPool, hitTop10, hitAcquired, total: pool.landmarks.length, acquiredCount: acquired.length };
  }

  return {
    name: armName,
    classicLandmarks: counts.classic,
    recentLandmarks: counts.recent,
    allLandmarks: {
      hitPool: counts.classic.hitPool + counts.recent.hitPool,
      hitTop10: counts.classic.hitTop10 + counts.recent.hitTop10,
      hitAcquired: counts.classic.hitAcquired + counts.recent.hitAcquired,
      total: counts.classic.total + counts.recent.total,
    },
    avgSearchPool: Math.round((sumSearchPool / pools.length) * 10) / 10,
    avgAcquired: Math.round((sumAcquired / pools.length) * 10) / 10,
    byTopic,
  };
}

function subRouteFamily(route: string): string {
  if (route.startsWith("search:")) return "search";
  if (route.startsWith("most_cited:")) return "most_cited";
  if (route.startsWith("field_cascade:")) return "field_cascade";
  return route;
}

function computeSubRouteExclusivity(pools: SavedTopicPool[]) {
  const currentYear = new Date().getFullYear();
  const routeStats: Record<string, { inPool: number; exclusiveInPool: number; inAcquired: number; exclusiveInAcquired: number; exclusiveLandmarksAcquired: number }> = {};
  const familyStats: Record<string, { exclusiveInPool: number; exclusiveInAcquired: number; exclusiveLandmarksAcquired: number }> = {};

  const ensureRoute = (r: string) => {
    routeStats[r] ??= { inPool: 0, exclusiveInPool: 0, inAcquired: 0, exclusiveInAcquired: 0, exclusiveLandmarksAcquired: 0 };
    return routeStats[r]!;
  };
  const ensureFamily = (f: string) => {
    familyStats[f] ??= { exclusiveInPool: 0, exclusiveInAcquired: 0, exclusiveLandmarksAcquired: 0 };
    return familyStats[f]!;
  };

  for (const pool of pools) {
    const searchPool = pool.candidates.filter((c) => !c.isCoCitationOnly && !c.isS2RecOnly);
    const plan = coCitationPlan(pool.preference, currentYear);
    const sim = simulateCoCitationSelection(pool, searchPool, {
      limit: plan.limit,
      pool: plan.pool,
      sinceYear: plan.sinceYear,
      topFraction: 0.6,
      mode: "in-pool",
    });
    const fullPool = [...searchPool, ...sim.added];
    const ranked = fullPool
      .filter((c) => c.relevanceScore >= ONLINE_RELEVANCE_FLOOR)
      .sort((a, b) => b.finalScore - a.finalScore)
      .slice(0, TOP_CANDIDATES_DEFAULT);
    const inRanked = new Set(ranked.map((c) => c.key));
    const coCitedTrack = sim.coCitationPath.filter((c) => !inRanked.has(c.key));
    const acquiredKeys = new Set([...ranked, ...coCitedTrack].map((c) => c.key));

    for (const c of fullPool) {
      const routes = c.subRoutes.filter((r) => r !== "s2_recommendations");
      if (routes.length === 0) continue;
      const isAcq = acquiredKeys.has(c.key);
      const isLm = isAcq && pool.landmarks.some((lm) => paperMatchesLandmark(c.paper, lm));

      for (const r of routes) {
        const rs = ensureRoute(r);
        rs.inPool++;
        if (isAcq) rs.inAcquired++;
      }
      if (routes.length === 1) {
        const rs = ensureRoute(routes[0]!);
        rs.exclusiveInPool++;
        if (isAcq) rs.exclusiveInAcquired++;
        if (isLm) rs.exclusiveLandmarksAcquired++;
      }
      const fams = [...new Set(routes.map(subRouteFamily))];
      if (fams.length === 1) {
        const fs = ensureFamily(fams[0]!);
        fs.exclusiveInPool++;
        if (isAcq) fs.exclusiveInAcquired++;
        if (isLm) fs.exclusiveLandmarksAcquired++;
      }
    }
  }
  return { routeStats, familyStats };
}

interface DrMetaEntry {
  title?: string;
  year?: number | null;
  publication_year?: number | null;
  cites?: number | null;
  cited_by_count?: number | null;
}

async function evaluateThresholdMatrix(pools: SavedTopicPool[]) {
  const currentYear = new Date().getFullYear();
  const fractions = [0.6, 0.5, 0.0] as const;
  const modes = ["in-pool", "missing-only"] as const;

  const liveMatrix: Record<string, { classicAdded: number; classicLandmarksAcq: number; recentAdded: number; recentLandmarksAcq: number; extraTitlesAt00: Array<{ topic: string; titles: string[] }> }> = {};

  for (const frac of fractions) {
    for (const mode of modes) {
      const cellKey = `${frac}_${mode}`;
      let classicAdded = 0;
      let classicLandmarksAcq = 0;
      let recentAdded = 0;
      let recentLandmarksAcq = 0;
      const extraTitlesAt00: Array<{ topic: string; titles: string[] }> = [];

      for (const pool of pools) {
        const searchPool = pool.candidates.filter((c) => !c.isCoCitationOnly && !c.isS2RecOnly);
        const basePlan = coCitationPlan(pool.preference, currentYear);
        const sim = simulateCoCitationSelection(pool, searchPool, {
          limit: basePlan.limit,
          pool: pool.preference === "recent" ? 15 : mode === "missing-only" ? 100 : 3,
          sinceYear: basePlan.sinceYear,
          topFraction: frac,
          mode,
        });
        const baseline60 = simulateCoCitationSelection(pool, searchPool, {
          limit: basePlan.limit,
          pool: pool.preference === "recent" ? 15 : mode === "missing-only" ? 100 : 3,
          sinceYear: basePlan.sinceYear,
          topFraction: 0.6,
          mode,
        });
        const base60Ids = new Set(baseline60.selectedRefs.map((x) => x.refId));
        const extra = sim.selectedRefs.filter((x) => !base60Ids.has(x.refId));
        if (frac === 0.0 && extra.length > 0) {
          extraTitlesAt00.push({ topic: pool.id, titles: extra.map((e) => `${e.title} (${e.year ?? "?"}, c=${e.citedBy}, inPool=${e.inPool})`) });
        }

        const fullPool = [...searchPool, ...sim.added];
        const ranked = fullPool
          .filter((c) => c.relevanceScore >= ONLINE_RELEVANCE_FLOOR)
          .sort((a, b) => b.finalScore - a.finalScore)
          .slice(0, TOP_CANDIDATES_DEFAULT);
        const inRanked = new Set(ranked.map((c) => c.key));
        const coCitedTrack = sim.coCitationPath.filter((c) => !inRanked.has(c.key));
        const acquired = [...ranked, ...coCitedTrack];
        const lmAcq = pool.landmarks.filter((lm) => acquired.some((c) => paperMatchesLandmark(c.paper, lm))).length;

        if (pool.set === "classic") {
          classicAdded += sim.added.length;
          classicLandmarksAcq += lmAcq;
        } else {
          recentAdded += sim.added.length;
          recentLandmarksAcq += lmAcq;
        }
      }
      liveMatrix[cellKey] = { classicAdded, classicLandmarksAcq, recentAdded, recentLandmarksAcq, extraTitlesAt00 };
    }
  }

  // Part B: 6 DR multi_runs.json pools
  const multiRuns = JSON.parse(readFileSync(join(DATA_DIR, "multi_runs.json"), "utf8")) as Record<
    string,
    { pool: string[]; rep: string[]; dois: Record<string, string> }
  >;
  const multiCache = JSON.parse(readFileSync(join(DATA_DIR, "multi_cache.json"), "utf8")) as Record<
    string,
    [string, string[]] | null
  >;
  const benchRefs = JSON.parse(readFileSync(join(DATA_DIR, "bench_refs.json"), "utf8")) as {
    meta?: Record<string, DrMetaEntry>;
  };
  const meta2 = JSON.parse(readFileSync(join(DATA_DIR, "meta2.json"), "utf8")) as Record<string, DrMetaEntry>;
  const drMetaCachePath = join(RESULTS_DIR, "multi-cocit-meta.json");
  const drMetaExtra: Record<string, { title: string; year: number | null; isRetracted: boolean }> = existsSync(drMetaCachePath)
    ? JSON.parse(readFileSync(drMetaCachePath, "utf8"))
    : {};

  const lookupDrMeta = (oaId: string) => {
    const e1 = benchRefs.meta?.[oaId];
    if (e1?.title) return { title: e1.title, year: e1.year ?? e1.publication_year ?? null, isRetracted: false };
    const e2 = meta2[oaId];
    if (e2?.title) return { title: e2.title, year: e2.year ?? e2.publication_year ?? null, isRetracted: false };
    const e3 = drMetaExtra[oaId];
    if (e3) return e3;
    return null;
  };

  // Collect all candidate ref IDs across top-40 (for missing-only limit=10) and resolve missing metadata via OpenAlex
  const missingIds = new Set<string>();
  const drRefListsByTopic: Record<string, { refLists: string[][]; inPoolOaIds: Set<string>; repOaIds: Set<string> }> = {};
  for (const [topic, run] of Object.entries(multiRuns)) {
    const refLists: string[][] = [];
    const inPoolOaIds = new Set<string>();
    const repSet = new Set(run.rep);
    const repOaIds = new Set<string>();
    for (const workId of run.pool) {
      const doi = run.dois[workId];
      const cached = doi != null ? multiCache[doi] : null;
      if (cached != null) {
        inPoolOaIds.add(cached[0]);
        if (repSet.has(workId)) repOaIds.add(cached[0]);
        if (cached[1].length > 0) refLists.push(cached[1]);
      }
    }
    drRefListsByTopic[topic] = { refLists, inPoolOaIds, repOaIds };
    for (const item of rankByCoCitation(refLists, 40, 0.0) ?? []) {
      if (lookupDrMeta(item.id) == null) missingIds.add(item.id);
    }
  }

  if (missingIds.size > 0) {
    const oaSrc = referenceSources().find((s) => s.name === "openalex");
    if (oaSrc != null) {
      const resolved = await resolveWorksAligned(oaSrc, [...missingIds]);
      for (const [id, w] of resolved.entries()) {
        drMetaExtra[id] = { title: w.title, year: w.year, isRetracted: w.isRetracted };
      }
      writeFileSync(drMetaCachePath, JSON.stringify(drMetaExtra, null, 2));
    }
  }

  const drMatrix: Record<string, unknown> = {};
  for (const limit of [3, 10]) {
    const perLimit: Record<string, unknown> = {};
    for (const frac of fractions) {
      for (const mode of modes) {
        const key = `${frac}_${mode}`;
        let totalPicked = 0;
        let totalMissing = 0;
        const perTopic: Record<string, unknown> = {};
        for (const [topic, info] of Object.entries(drRefListsByTopic)) {
          const raw = rankByCoCitation(info.refLists, mode === "missing-only" ? 100 : limit, frac) ?? [];
          const picked: Array<{ id: string; citedBy: number; inPool: boolean; inRep: boolean; title: string; year: number | null }> = [];
          let addedCount = 0;
          for (const item of raw) {
            if (mode === "in-pool" && picked.length >= limit) break;
            if (mode === "missing-only" && addedCount >= limit) break;
            const inPool = info.inPoolOaIds.has(item.id);
            const m = lookupDrMeta(item.id);
            if (m?.isRetracted) continue;
            if (mode === "missing-only" && inPool) continue;
            if (!inPool) addedCount++;
            picked.push({
              id: item.id,
              citedBy: item.citedBy,
              inPool,
              inRep: info.repOaIds.has(item.id),
              title: m?.title ?? item.id,
              year: m?.year ?? null,
            });
          }
          totalPicked += picked.length;
          totalMissing += picked.filter((x) => !x.inPool).length;
          perTopic[topic] = picked;
        }
        perLimit[key] = { totalPicked, totalMissing, perTopic };
      }
    }
    drMatrix[`limit_${limit}`] = perLimit;
  }

  return { liveMatrix, drMatrix };
}

async function main(): Promise<void> {
  mkdirSync(RESULTS_DIR, { recursive: true });
  await initializeDatabase();
  registerAllProviders();

  const evaluateOnly = process.argv.includes("--evaluate-only");
  const fresh = process.argv.includes("--fresh");
  const specs = loadTopicSpecs();
  const pools: PoolsFile = !fresh && existsSync(POOLS_PATH) ? JSON.parse(readFileSync(POOLS_PATH, "utf8")) : {};

  if (!evaluateOnly) {
    const settings = getSettings();
    console.log("Production settings verified:", {
      plannerModel: settings.llm.planner.model,
      rerankerModel: settings.reranker.model,
      maxResults: settings.onlineSearch.maxResults,
      overFetchMultiplier: settings.onlineSearch.overFetchMultiplier,
      topCandidates: settings.onlineSearch.topCandidates,
      s2Recommendations: settings.onlineSearch.s2Recommendations,
      enabledProviders: settings.onlineSearch.searchProviders.filter((p) => p.enabled).map((p) => p.provider),
    });

    for (const [idx, spec] of specs.entries()) {
      if (pools[spec.id] != null && !fresh) {
        console.log(`[${idx + 1}/${specs.length}] ${spec.id}: cached in ${POOLS_PATH}, skipping fetch`);
        continue;
      }
      console.log(`[${idx + 1}/${specs.length}] Running ${spec.set} (${spec.preference}): ${spec.id} — "${spec.question}"`);
      const pool = await collectTopicPool(spec);
      pools[spec.id] = pool;
      writeFileSync(POOLS_PATH, JSON.stringify(pools, null, 2));
      console.log(
        `  -> ${pool.candidates.length} total union, citing=${pool.citingCount} (${pool.coCitationSource ?? "none"}), s2Seeds=${pool.s2SeedsBeforeFill.length}, s2Novel=${pool.s2RecNovelCount}, timedOut=[${pool.timedOutProviders.join(",")}]`,
      );
      await new Promise((r) => setTimeout(r, 300));
    }
  }

  const orderedPools = specs.map((s) => pools[s.id]).filter((p): p is SavedTopicPool => p != null);
  if (orderedPools.length !== specs.length) {
    throw new Error(`Expected ${specs.length} topic pools, found ${orderedPools.length}`);
  }

  const arms = [
    evalArm(orderedPools, "Arm 0: Full Prod", "full"),
    evalArm(orderedPools, "Arm 1: - most_cited", "no_most_cited"),
    evalArm(orderedPools, "Arm 2: - field_cascade", "no_field_cascade"),
    evalArm(orderedPools, "Arm 3: - co_citation", "no_cocit"),
    evalArm(orderedPools, "Arm 4: search + co_citation only", "search_cocit"),
    evalArm(orderedPools, "Arm 5: + s2_recommendations", "plus_s2"),
  ];
  const subRouteExclusivity = computeSubRouteExclusivity(orderedPools);
  const thresholdMatrix = await evaluateThresholdMatrix(orderedPools);

  const summary = {
    generatedAt: new Date().toISOString(),
    topicCount: orderedPools.length,
    arms,
    subRouteExclusivity,
    thresholdMatrix,
  };
  writeFileSync(REPORT_PATH, JSON.stringify(summary, null, 2));

  console.log("\n=== ONLINE ABLATION ARMS (15 Classic balanced + 8 Recent recent) ===");
  for (const a of arms) {
    console.log(
      `${a.name.padEnd(32)} | Classic Acq=${a.classicLandmarks.hitAcquired}/${a.classicLandmarks.total} (Top10=${a.classicLandmarks.hitTop10}, Pool=${a.classicLandmarks.hitPool}) | Recent Acq=${a.recentLandmarks.hitAcquired}/${a.recentLandmarks.total} (Top10=${a.recentLandmarks.hitTop10}, Pool=${a.recentLandmarks.hitPool}) | All=${a.allLandmarks.hitAcquired}/${a.allLandmarks.total} | AvgPool=${a.avgSearchPool} AvgAcq=${a.avgAcquired}`,
    );
  }
  console.log("\n=== SUB-ROUTE EXCLUSIVE CONTRIBUTIONS (TO ACQUIRED / LANDMARKS) ===");
  for (const [r, st] of Object.entries(subRouteExclusivity.routeStats)) {
    console.log(
      `${r.padEnd(34)} | inPool=${st.inPool} exclPool=${st.exclusiveInPool} | inAcq=${st.inAcquired} exclAcq=${st.exclusiveInAcquired} exclLmAcq=${st.exclusiveLandmarksAcquired}`,
    );
  }
  console.log("\n=== CO-CITATION THRESHOLD MATRIX (LIVE 15+8 POOLS) ===");
  for (const [k, v] of Object.entries(thresholdMatrix.liveMatrix)) {
    console.log(
      `${k.padEnd(18)} | classic: +${v.classicAdded} added, lmAcq=${v.classicLandmarksAcq}/31 | recent: +${v.recentAdded} added, lmAcq=${v.recentLandmarksAcq}/17 | extraAt00Topics=${v.extraTitlesAt00.length}`,
    );
  }
  console.log(`\nSaved summary to ${REPORT_PATH}`);
}

void main().catch((err) => {
  console.error(err);
  process.exit(1);
});

