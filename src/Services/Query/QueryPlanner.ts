import { z } from "zod";
import { jsonrepair } from "jsonrepair";
import type { CitedPaper } from "@/Types/Library";
import { citedPapersForPlanner } from "@/Lib/Query/PaperMentions";
import { getSettings } from "@/Services/Settings";
import { withRetry } from "@/Lib/Concurrency/Retry";
import { chatComplete, type OnUsage } from "@/Providers/LLM";
import { ProviderError } from "@/Lib/Errors/ApiError";
import { buildPlannerSystemPrompt } from "@/Services/Query/PlannerPrompt";
import type { QueryPlan, QueryFilters } from "@/Types/Query";
import type { LlmProvider } from "@/Types/Settings";
import {
  queryFiltersSchema,
  queryIntentSchema,
  queryDomainSchema,
  questionAnalysisSchema,
  retrievalConceptsSchema,
  MAX_CONCEPT_ALTERNATIVES,
} from "@/Types/Query";
import { log } from "@/Lib/Logger";
import { normalizeSubfield } from "@/Lib/Telemetry/Sanitize";

/** Lenient schema for LLM output — all fields optional to tolerate missing/malformed data */
const llmPlanSchema = z
  .object({
    cleanedQuestion: z.string().optional(),
    questionAnalysis: z.unknown().optional(),
    retrievalConcepts: z.unknown().optional(),
    coreEntities: z.array(z.string()).optional(),
    rewrites: z.array(z.string()).optional(),
    keyphrases: z.array(z.string()).optional(),
    keywords: z.array(z.string()).optional(),
    queryIntent: z.string().optional(),
    suggestedFilters: z.unknown().optional(),
    sourceLanguage: z.string().nullable().optional(),
    nativeRewrites: z.array(z.string()).nullable().optional(),
    nativeKeyphrases: z.array(z.string()).nullable().optional(),
    nativeRetrievalConcepts: z.unknown().optional(),
    domain: z.string().optional(),
    subfield: z.string().nullable().optional(),
  })
  .passthrough();

/** Expand a user question into multiple retrieval variants via LLM */
export async function planQuery(
  question: string,
  plannerConfig?: LlmProvider,
  signal?: AbortSignal,
  libraryLanguages?: Record<string, number>,
  onUsage?: OnUsage,
  /** Papers the question cites with @, written in it as "[cited paper N]": read after the question. */
  citedPapers: CitedPaper[] = [],
): Promise<QueryPlan> {
  const userMessage = citedPapers.length > 0 ? `${question}\n\n${citedPapersForPlanner(citedPapers)}` : question;
  // chatComplete retries the call itself; this layer only asks again for a reply that was not a valid plan.
  const callFailures = new WeakSet<Error>();
  return withRetry(
    async () => {
      const planner = plannerConfig ?? getSettings().llm.planner;

      const content = await chatComplete(
        buildPlannerSystemPrompt(libraryLanguages),
        userMessage,
        planner,
        signal,
        onUsage,
      ).catch((err: unknown) => {
        if (err instanceof Error) callFailures.add(err);
        throw err;
      });

      let parsed: unknown;
      try {
        parsed = JSON.parse(content);
      } catch {
        try {
          parsed = JSON.parse(jsonrepair(content));
        } catch {
          throw new ProviderError(`LLM returned invalid JSON for query planning: ${content.slice(0, 200)}`, "llm");
        }
      }

      return validateQueryPlan(question, parsed);
    },
    {
      label: "query planning",
      attempts: 2,
      baseDelayMs: 1000,
      shouldRetry: (err) => !callFailures.has(err) && err.name !== "AbortError",
      signal,
    },
  );
}

function validateQueryPlan(question: string, raw: unknown): QueryPlan {
  if (typeof raw !== "object" || raw === null) {
    throw new ProviderError("Invalid query plan format", "llm");
  }

  const llm = llmPlanSchema.parse(raw);
  const analysis = questionAnalysisSchema.safeParse(llm.questionAnalysis);
  const concepts = z.array(z.array(z.string())).safeParse(llm.retrievalConcepts);
  if (llm.questionAnalysis != null && !analysis.success)
    log.warn({ module: "Planner" }, "Invalid question analysis; retaining the original question");
  if (llm.retrievalConcepts != null && !concepts.success)
    log.warn({ module: "Planner" }, "Invalid retrieval concepts; using independent keyphrase routes");

  // Cap and dedup to prevent LLM outputting excessive items that linearly amplify ANN/FTS cost
  const MAX_REWRITES = 5;
  const MAX_KEYPHRASES = 8;
  const MAX_KEYWORDS = 15;
  const MAX_ENTITIES = 5;

  const coreEntities = dedupStrings(llm.coreEntities?.filter((s) => s.length > 0) ?? []).slice(0, MAX_ENTITIES);
  const rewrites = dedupStrings(llm.rewrites?.filter((s) => s.length > 0) ?? [question]).slice(0, MAX_REWRITES);
  const keyphrases = dedupStrings(llm.keyphrases?.filter((s) => s.length > 0) ?? [question]).slice(0, MAX_KEYPHRASES);
  const keywords = dedupStrings(llm.keywords?.filter((s) => s.length > 0) ?? []).slice(0, MAX_KEYWORDS);
  const cleanedQuestion =
    llm.cleanedQuestion !== undefined && llm.cleanedQuestion.length > 0 ? llm.cleanedQuestion : question;

  if (rewrites.length === 0) rewrites.push(question);
  if (keyphrases.length === 0) keyphrases.push(question);

  const filterResult = queryFiltersSchema.safeParse(llm.suggestedFilters);
  const suggestedFilters = filterResult.success ? emptyToUndefined(filterResult.data) : undefined;

  const intentResult = queryIntentSchema.safeParse(llm.queryIntent);
  const queryIntent = intentResult.success ? intentResult.data : "other";

  const domainResult = queryDomainSchema.safeParse(llm.domain);
  const domain = domainResult.success ? domainResult.data : undefined;
  const subfield = normalizeSubfield(llm.subfield) ?? undefined;

  // Supplemental language fields: input language, or dominant library language for English input.
  const sourceLanguage =
    typeof llm.sourceLanguage === "string" && llm.sourceLanguage.length > 0 ? llm.sourceLanguage : undefined;

  const nativeRewrites =
    sourceLanguage != null
      ? dedupStrings(llm.nativeRewrites?.filter((s) => s.length > 0) ?? []).slice(0, MAX_REWRITES)
      : undefined;

  const nativeKeyphrases =
    sourceLanguage != null
      ? dedupStrings(llm.nativeKeyphrases?.filter((s) => s.length > 0) ?? []).slice(0, MAX_KEYPHRASES)
      : undefined;

  const retrievalConcepts = concepts.success
    ? retrievalConceptsSchema.parse(
        concepts.data
          .map(dedupStrings)
          .map((g) => g.slice(0, MAX_CONCEPT_ALTERNATIVES))
          .filter((g) => g.length > 0)
          .slice(0, 3),
      )
    : undefined;
  const nativeRetrievalConcepts =
    sourceLanguage != null && retrievalConcepts != null
      ? alignNativeConcepts(llm.nativeRetrievalConcepts, retrievalConcepts.length)
      : undefined;

  return {
    originalQuestion: question,
    cleanedQuestion,
    questionAnalysis: analysis.success ? analysis.data : undefined,
    retrievalConcepts,
    coreEntities: coreEntities.length > 0 ? coreEntities : undefined,
    rewrites,
    keyphrases,
    keywords,
    queryIntent,
    suggestedFilters,
    sourceLanguage,
    nativeRewrites: nativeRewrites != null && nativeRewrites.length > 0 ? nativeRewrites : undefined,
    nativeKeyphrases: nativeKeyphrases != null && nativeKeyphrases.length > 0 ? nativeKeyphrases : undefined,
    nativeRetrievalConcepts,
    domain,
    subfield,
  };
}

/** Native groups must align index-for-index with English groups; a misaligned list is dropped. */
function alignNativeConcepts(raw: unknown, groupCount: number): string[][] | undefined {
  if (raw == null) return undefined;
  const parsed = z.array(z.array(z.string())).safeParse(raw);
  if (!parsed.success || parsed.data.length !== groupCount) {
    log.warn({ module: "Planner" }, "Native retrieval concepts not aligned with English groups; using English only");
    return undefined;
  }
  const groups = parsed.data.map((g) => dedupStrings(g).slice(0, MAX_CONCEPT_ALTERNATIVES));
  return groups.some((g) => g.length > 0) ? groups : undefined;
}

function dedupStrings(arr: string[]): string[] {
  const seen = new Set<string>();
  return arr
    .map((s) => s.trim())
    .filter((s) => {
      const norm = s.toLowerCase().trim();
      if (norm.length === 0 || seen.has(norm)) return false;
      seen.add(norm);
      return true;
    });
}

/** Return undefined if all fields are undefined (i.e. the object carries no actual filter values) */
function emptyToUndefined(filters: QueryFilters): QueryFilters | undefined {
  const hasValue = Object.values(filters).some((v) => v !== undefined);
  return hasValue ? filters : undefined;
}
