import pMap from "p-map";
import { z } from "zod";
import { ProviderError } from "@/Lib/Errors/ApiError";
import { log } from "@/Lib/Logger";
import { cleanAbstractText } from "@/Lib/Evidence/TextCleaning";
import { parseEach } from "@/Lib/ParseEach";
import { batchLookupS2, normalizeS2Paper, type S2Paper } from "@/Providers/Clients/SemanticScholar";
import { mapInternalResultToS2Paper, s2InternalResultSchema } from "@/Providers/Search/SemanticScholarInternalShared";
import {
  S2_ORIGIN,
  s2WebGet,
  s2WebPost,
  withS2WebSession,
  type InternalSearchOptions,
  type S2WebSession,
} from "@/Providers/Search/SemanticScholarInternal";
import type { ReferenceAdapter, ReferenceLookupIds, ReferenceSourceConfig } from "@/Providers/References/Types";
import type { NormalizedPaper } from "@/Types/Retrieval";

/**
 * A paper page's references through the website's own API: it shows the reference lists the public
 * API withholds for some publishers (Science, Nature, ACS, Chicago, the RSS journals: 11-10 check),
 * needs no key, and names works by S2 paper ID. One request per paper for its references (90 requests
 * five at a time drew no WAF challenge, 11-10 staged probe); the paper cards, with DOIs, come from its
 * batch endpoint, one request for many (53 cards in 0.26 s).
 */

/** References per request: the endpoint refuses pages of 200. Papers citing more keep their first 100 by relevance. */
const REFERENCES_PER_REQUEST = 100;
/** Requests in flight on one session. */
const DETAIL_CONCURRENCY = 5;
/**
 * Papers whose reference lists one lookup reads, one request each, first given first: within the
 * 90-request probe. With OpenAlex out, every candidate's list (about 160 requests) ran the co-citation
 * path into the 15 s deadline (11-10 review).
 */
const REFERENCE_LISTS = 60;
/** Paper cards per batch request. */
const CARDS_PER_REQUEST = 100;
const DEFAULT_TIMEOUT_MS = 30_000;

/** A reference the site could not match to a paper of its own has no ID: it cannot be counted or followed. */
const citedPaperSchema = z
  .object({
    id: z.string(),
    title: z.object({ text: z.string() }),
    year: z.number().nullable().optional(),
    venue: z.object({ text: z.string() }).nullable().optional(),
    authors: z
      .array(z.array(z.object({ name: z.string().optional(), text: z.string().optional() }).passthrough()))
      .optional()
      .default([]),
    paperAbstract: z.object({ text: z.string() }).nullable().optional(),
    numCitedBy: z.number().optional(),
    isPdfVisible: z.boolean().optional(),
  })
  .passthrough();

const paperDetailSchema = z
  .object({
    paper: s2InternalResultSchema,
    citedPapers: z
      .object({ citations: z.array(z.unknown()) })
      .passthrough()
      .nullable()
      .optional(),
  })
  .passthrough();
type CitedPaper = z.infer<typeof citedPaperSchema>;
type PaperCard = z.infer<typeof s2InternalResultSchema>;
const paperCardsSchema = z.object({ papers: z.array(z.unknown()) }).passthrough();
interface PaperDetail {
  paper: z.infer<typeof s2InternalResultSchema>;
  cited: CitedPaper[];
}

function sessionOptions(config: ReferenceSourceConfig, signal?: AbortSignal): InternalSearchOptions {
  if (config?.provider !== "semantic_scholar_internal") return { timeoutMs: DEFAULT_TIMEOUT_MS, signal };
  return { timeoutMs: config.timeoutMs, proxyUrl: config.proxyUrl.length > 0 ? config.proxyUrl : undefined, signal };
}

async function paperDetail(session: S2WebSession, s2Id: string, references: number): Promise<PaperDetail> {
  const params = new URLSearchParams({
    requireSlug: "false",
    citedPapersSort: "relevance",
    citedPapersLimit: String(references),
    citedPapersOffset: "0",
  });
  const detail = paperDetailSchema.parse(
    await s2WebGet(session, `/api/1/paper/${encodeURIComponent(s2Id)}?${params}`, "S2 web paper detail"),
  );
  // Entries without an ID (null or absent) are expected, unmatched references, and dropped quietly;
  // a malformed one with an ID is logged.
  const raw = (detail.citedPapers?.citations ?? []).filter(
    (entry) => typeof entry === "object" && entry != null && "id" in entry && entry.id != null,
  );
  return { paper: detail.paper, cited: parseEach(citedPaperSchema, raw, "S2 web references") };
}

/**
 * S2 IDs for the papers: their own, or for those that came with a DOI only, from the public API's
 * batch lookup (one request). When that lookup fails (it is rate-limited without a key) only the
 * papers that carried an S2 ID are used.
 */
async function s2IdsOf(papers: ReferenceLookupIds[], signal?: AbortSignal): Promise<string[]> {
  const known = papers.flatMap((p) => (p.s2Id != null ? [p.s2Id] : []));
  const dois = papers.flatMap((p) => (p.s2Id == null && p.doi != null ? [`DOI:${p.doi}`] : []));
  if (dois.length === 0) return known;
  try {
    return [...known, ...(await batchLookupS2(dois, undefined, undefined, signal)).map((p) => p.paperId)];
  } catch (error) {
    signal?.throwIfAborted();
    if (error instanceof Error && error.name === "AbortError") throw error;
    log.warn(
      { module: "S2Internal" },
      `S2 IDs for ${dois.length} DOIs unavailable, using the ${known.length} papers that have one: ${String(error)}`,
    );
    return known;
  }
}

/** A WAF challenge ends the whole lookup; a paper the site does not have only drops that paper. */
function isChallenge(error: unknown): boolean {
  return error instanceof ProviderError && error.details?.["wafAction"] != null;
}

/** One session opened on the first paper's page, as a reader would arrive there. */
function inSession<T>(
  firstId: string,
  config: ReferenceSourceConfig,
  signal: AbortSignal | undefined,
  use: (session: S2WebSession) => Promise<T>,
): Promise<T> {
  return withS2WebSession(`${S2_ORIGIN}/paper/${firstId}`, sessionOptions(config, signal), use);
}

/** Papers by S2 ID, five requests at a time; a paper that fails is left out (one warning). */
async function details(session: S2WebSession, s2Ids: string[], references: number): Promise<Map<string, PaperDetail>> {
  const ids = [...new Set(s2Ids)];
  const signal = session.options.signal;
  const found = new Map<string, PaperDetail>();
  const failures: string[] = [];
  await pMap(
    ids,
    async (id) => {
      try {
        found.set(id, await paperDetail(session, id, references));
      } catch (error) {
        signal?.throwIfAborted();
        if (isChallenge(error)) throw error;
        failures.push(error instanceof Error ? error.message : String(error));
      }
    },
    { concurrency: DETAIL_CONCURRENCY, signal },
  );
  if (failures.length > 0)
    log.warn(
      { module: "S2Internal" },
      `S2 web paper detail failed for ${failures.length}/${ids.length}: ${failures[0]}`,
    );
  return found;
}

/** Paper cards (title, authors, year, venue, DOI, citations, abstract) by S2 ID, keyed by ID. */
async function paperCards(session: S2WebSession, s2Ids: string[]): Promise<Map<string, PaperCard>> {
  const ids = [...new Set(s2Ids)];
  const cards = new Map<string, PaperCard>();
  for (let i = 0; i < ids.length; i += CARDS_PER_REQUEST) {
    const page = paperCardsSchema.parse(
      await s2WebPost(
        session,
        "/api/1/paper/batch-v2",
        { ids: ids.slice(i, i + CARDS_PER_REQUEST), model: "Paper" },
        "S2 web paper cards",
      ),
    );
    for (const card of parseEach(s2InternalResultSchema, page.papers, "S2 web paper cards")) cards.set(card.id, card);
  }
  return cards;
}

/** The references' cards, or none when the batch fails: the references then keep what the page lists. */
async function cardsOrNone(session: S2WebSession, s2Ids: string[]): Promise<Map<string, PaperCard>> {
  try {
    return await paperCards(session, s2Ids);
  } catch (error) {
    session.options.signal?.throwIfAborted();
    if (isChallenge(error)) throw error;
    log.warn({ module: "S2Internal" }, `S2 web paper cards unavailable; references keep no DOI: ${String(error)}`);
    return new Map();
  }
}

function citedToS2Paper(cited: CitedPaper): S2Paper {
  return {
    paperId: cited.id,
    externalIds: null,
    title: cited.title.text,
    authors: cited.authors.flatMap((author) => {
      const name = author[0]?.name ?? author[1]?.text;
      return name != null ? [{ name }] : [];
    }),
    year: cited.year ?? null,
    citationCount: cited.numCitedBy ?? null,
    isOpenAccess: cited.isPdfVisible ?? false,
    openAccessPdf: null,
    abstract: cleanAbstractText(cited.paperAbstract?.text),
    journal: cited.venue != null ? { name: cited.venue.text } : null,
    isRetracted: false,
  };
}

export const referenceAdapter: ReferenceAdapter = {
  // The page lists references without DOIs; their cards, one batch request for all, carry them.
  paperReferences: (paper, limit, config, signal) => {
    const s2Id = paper.s2Id;
    if (s2Id == null) return null;
    return inSession(s2Id, config, signal, async (session) => {
      const cited = (await details(session, [s2Id], Math.min(limit, REFERENCES_PER_REQUEST))).get(s2Id)?.cited ?? [];
      const cards = await cardsOrNone(
        session,
        cited.map((c) => c.id),
      );
      return cited.map((c) => {
        const card = cards.get(c.id);
        return normalizeS2Paper(card != null ? mapInternalResultToS2Paper(card) : citedToS2Paper(c));
      });
    });
  },
  // The site does not look papers up by DOI: by S2 ID only.
  referenceIds: async (papers, config, signal) => {
    const ids = await s2IdsOf(papers.slice(0, REFERENCE_LISTS), signal);
    if (ids.length === 0) return new Map();
    const found = await inSession(ids[0] ?? "", config, signal, (session) =>
      details(session, ids, REFERENCES_PER_REQUEST),
    );
    return new Map([...found].map(([id, detail]) => [id, detail.cited.map((c) => c.id)]));
  },
  works: async (ids, config, signal): Promise<NormalizedPaper[]> => {
    if (ids.length === 0) return [];
    const cards = await inSession(ids[0] ?? "", config, signal, (session) => paperCards(session, ids));
    return ids.flatMap((id) => {
      const card = cards.get(id);
      return card == null ? [] : [normalizeS2Paper(mapInternalResultToS2Paper(card))];
    });
  },
};
