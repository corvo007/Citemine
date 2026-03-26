# Bilingual Query Support Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make the query pipeline generate and consume both English AND source-language queries, so Chinese (and other non-English) content in the local library is properly recalled via FTS5 and ANN.

**Architecture:** The QueryPlanner LLM prompt generates bilingual output when the user's question is non-English. New `sourceLanguage`, `nativeRewrites`, and `nativeKeyphrases` fields on `QueryPlan` carry the source-language variants. FTS and ANN merge both language sets at search time. Online search providers continue using English queries (all current providers are English-only); future CNKI/Wanfang providers will use native queries. Deep Research agents are instructed to include bilingual queries directly in their `search_papers` calls — no schema change needed on that path.

**Tech Stack:** TypeScript, Zod, existing Hono/SQLite/LanceDB stack

---

## File Structure

| Action | File | Responsibility |
|--------|------|----------------|
| Modify | `src/Types/Query.ts` | Add `sourceLanguage`, `nativeRewrites`, `nativeKeyphrases` to `queryPlanSchema` |
| Modify | `src/Services/Query/PlannerPrompt.ts` | Update LLM prompt to produce bilingual output |
| Modify | `src/Services/Query/QueryPlanner.ts` | Validate + cap the new native fields from LLM output |
| Modify | `src/Services/Query/QueryExecutor.ts` | Early retrieval uses both language sets |
| Modify | `src/Services/Query/LocalRetrieval.ts` | `localRetrieval()` merges native queries into FTS + ANN |
| Modify | `src/Services/Query/DeepResearch/Prompts.ts` | Coordinator + Research Agent prompts request bilingual queries |

Files NOT modified (no schema change needed):
- `src/Services/Online/SearchDispatch.ts` — uses `plan.rewrites[0]` as `plain`; English rewrites stay in position [0], so no change. Future CNKI provider can read `nativeRewrites` when added.
- `src/Services/Library/Operations.ts` — `searchAndIngestPapers` takes raw query strings from DR agents. Agents will provide bilingual queries directly. No schema coupling.
- `src/Services/Query/DeepResearch/Tools.ts` — `executeRetrieve` uses the single `params.query` from the agent. Agents already write their own queries in whatever language they choose.

## Design Decisions

### Why not add native fields to `searchAndIngestPapers`?
DR agents are LLM-driven and can include both English and Chinese queries in the same `queries[]` array. Changing the prompt is sufficient — no code change needed in `Operations.ts` or `Tools.ts`. The synthetic `QueryPlan` built there sets `rewrites = queries` and `keyphrases = queries`, so bilingual queries from agents naturally flow into both FTS and ANN.

### Why `nativeKeyphrases` but no `nativeKeywords`?
`keywords` are single terms used for broad recall. Single academic terms are often the same in English and the source language (e.g., "autophagy" is used in Chinese papers too). Multi-word keyphrases differ significantly across languages and need explicit translation. Adding `nativeKeywords` would increase token cost for minimal recall benefit.

### Why optional fields instead of a separate `BilingualQueryPlan`?
When the source language IS English, the native fields are empty/undefined — zero overhead. No downstream code needs to check `sourceLanguage` before deciding what to do; it just merges `nativeKeyphrases ?? []` with `keyphrases`.

### Known limitation: Online metadata fallback scoring
`OnlineFilter.ts::scoreByKeywords` uses `plan.keyphrases`/`plan.rewrites` for keyword-overlap scoring in the metadata fallback path. It does NOT include `nativeKeyphrases`. This is intentional — online search currently targets English-only providers (S2/CrossRef/OpenAlex), so papers in the fallback pool have English-language metadata. When CNKI/Wanfang providers are added, this function should be extended to include native keyphrases for Chinese-source papers.

---

### Task 1: Extend QueryPlan Schema

**Files:**
- Modify: `src/Types/Query.ts:78-90`

- [ ] **Step 1: Add native fields to `queryPlanSchema`**

Add three optional fields after `suggestedFilters`:

```typescript
export const queryPlanSchema = z.object({
  originalQuestion: z.string(),
  cleanedQuestion: z.string(),
  rewrites: z.array(z.string()),
  keyphrases: z.array(z.string()),
  keywords: z.array(z.string()),
  queryIntent: queryIntentSchema.default("other"),
  suggestedFilters: queryFiltersSchema.optional(),
  /** ISO 639-1 code of detected source language; undefined when English */
  sourceLanguage: z.string().optional(),
  /** Source-language rewrites for ANN search; undefined when source is English */
  nativeRewrites: z.array(z.string()).optional(),
  /** Source-language keyphrases for FTS5 search; undefined when source is English */
  nativeKeyphrases: z.array(z.string()).optional(),
});
```

- [ ] **Step 2: Run `tsc --noEmit` to verify**

Run: `npx tsc --noEmit`
Expected: 0 errors (new fields are optional, all existing code is compatible)

---

### Task 2: Update Planner Prompt

**Files:**
- Modify: `src/Services/Query/PlannerPrompt.ts:5-59`

- [ ] **Step 1: Add bilingual generation rules to prompt**

In the `## Rules` section, replace the first two rules:

Old:
```
- All output fields (rewrites, keyphrases, keywords) MUST be in English, even if input is in another language. Translate academic concepts into standard English terminology.
- Only cleanedQuestion preserves the user's original language.
```

New:
```
- rewrites, keyphrases, and keywords MUST be in English, even if input is in another language. Translate academic concepts into standard English terminology.
- cleanedQuestion preserves the user's original language.
- If the input question is NOT in English, also produce:
  - sourceLanguage: the ISO 639-1 code (e.g. "zh", "ja", "ko", "de", "fr")
  - nativeRewrites: 2-3 search query rewrites in the original language (parallel to the English rewrites but phrased naturally in that language, NOT literal translations)
  - nativeKeyphrases: 3-5 multi-word academic keyphrases in the original language
- If the input is in English, omit sourceLanguage, nativeRewrites, and nativeKeyphrases entirely.
```

- [ ] **Step 2: Update the JSON example to show bilingual output**

Replace the existing example with a Chinese-input example:

```json
{
  "cleanedQuestion": "自噬在癌症中的作用机制是什么？",
  "rewrites": ["autophagy mechanisms in tumor progression", "role of autophagic pathways in oncogenesis"],
  "keyphrases": ["autophagy mechanism", "cancer cell survival", "autophagic flux"],
  "keywords": ["autophagy", "cancer", "apoptosis", "mitophagy", "tumor"],
  "queryIntent": "mechanism",
  "suggestedFilters": null,
  "sourceLanguage": "zh",
  "nativeRewrites": ["自噬在肿瘤进展中的作用机制", "自噬通路与肿瘤发生的关系"],
  "nativeKeyphrases": ["自噬机制", "癌细胞存活", "自噬流"]
}
```

- [ ] **Step 3: Update the Field Types section**

Add after the `suggestedFilters` field description:

```
- sourceLanguage (string, optional): ISO 639-1 code of the input language. Omit if input is English.
- nativeRewrites (string[], optional): 2-3 source-language search queries. Omit if input is English.
- nativeKeyphrases (string[], optional): 3-5 source-language academic keyphrases. Omit if input is English.
```

---

### Task 3: Update QueryPlanner Validation

**Files:**
- Modify: `src/Services/Query/QueryPlanner.ts:13-77`

- [ ] **Step 1: Add native fields to `llmPlanSchema`**

Add three optional fields to the lenient schema (line ~13-22):

```typescript
const llmPlanSchema = z
  .object({
    cleanedQuestion: z.string().optional(),
    rewrites: z.array(z.string()).optional(),
    keyphrases: z.array(z.string()).optional(),
    keywords: z.array(z.string()).optional(),
    queryIntent: z.string().optional(),
    suggestedFilters: z.unknown().optional(),
    sourceLanguage: z.string().optional(),
    nativeRewrites: z.array(z.string()).optional(),
    nativeKeyphrases: z.array(z.string()).optional(),
  })
  .passthrough();
```

- [ ] **Step 2: Validate and cap native fields in `validateQueryPlan`**

After the existing `suggestedFilters` validation (around line 71-75), add:

```typescript
  // Native (source-language) fields — only present for non-English input
  const sourceLanguage = typeof llm.sourceLanguage === "string" && llm.sourceLanguage.length > 0
    ? llm.sourceLanguage
    : undefined;

  const nativeRewrites = sourceLanguage != null
    ? dedupStrings(llm.nativeRewrites?.filter((s) => s.length > 0) ?? []).slice(0, MAX_REWRITES)
    : undefined;

  const nativeKeyphrases = sourceLanguage != null
    ? dedupStrings(llm.nativeKeyphrases?.filter((s) => s.length > 0) ?? []).slice(0, MAX_KEYPHRASES)
    : undefined;
```

Update the return statement to include the new fields:

```typescript
  return {
    originalQuestion: question,
    cleanedQuestion,
    rewrites,
    keyphrases,
    keywords,
    queryIntent,
    suggestedFilters,
    sourceLanguage,
    nativeRewrites: nativeRewrites != null && nativeRewrites.length > 0 ? nativeRewrites : undefined,
    nativeKeyphrases: nativeKeyphrases != null && nativeKeyphrases.length > 0 ? nativeKeyphrases : undefined,
  };
```

- [ ] **Step 3: Run `tsc --noEmit`**

Expected: 0 errors

---

### Task 4: Update LocalRetrieval + QueryExecutor

**Files:**
- Modify: `src/Services/Query/LocalRetrieval.ts:30-33`
- Modify: `src/Services/Query/QueryExecutor.ts:94-108,127-130`

- [ ] **Step 1: Merge native queries in `localRetrieval()`**

In `localRetrieval()` (line 31-33), merge native fields into FTS and ANN:

Old:
```typescript
  const [ftsResults, annResults] = await Promise.allSettled([
    Promise.resolve(ftsSearch(plan.keyphrases, limit, resolvedLibId)),
    annSearch([plan.originalQuestion, ...plan.rewrites], limit, resolvedLibId, embeddingConfig, signal),
  ]);
```

New:
```typescript
  const ftsQueries = [...plan.keyphrases, ...(plan.nativeKeyphrases ?? [])];
  const annQueries = [plan.originalQuestion, ...plan.rewrites, ...(plan.nativeRewrites ?? [])];
  const [ftsResults, annResults] = await Promise.allSettled([
    Promise.resolve(ftsSearch(ftsQueries, limit, resolvedLibId)),
    annSearch(annQueries, limit, resolvedLibId, embeddingConfig, signal),
  ]);
```

- [ ] **Step 2: Merge native queries in QueryExecutor early retrieval**

In `executeQuery()`, the early retrieval (lines 94-108) uses `[question]` directly — it runs before the plan is available, so no plan-level native fields exist yet. However, the raw `question` in its original language already serves as a native query for both FTS and ANN. No change needed here.

- [ ] **Step 3: Merge native queries in QueryExecutor expanded retrieval**

In `executeQuery()` expanded retrieval (lines 127-130):

Old:
```typescript
      const [expandedFtsResult, expandedAnnResult] = await Promise.allSettled([
        Promise.resolve(ftsSearch(plan.keyphrases, limit, libraryId)),
        annSearch(plan.rewrites, limit, libraryId, settings.embedding, signal),
      ]);
```

New:
```typescript
      const expandedFtsQueries = [...plan.keyphrases, ...(plan.nativeKeyphrases ?? [])];
      const expandedAnnQueries = [...plan.rewrites, ...(plan.nativeRewrites ?? [])];
      const [expandedFtsResult, expandedAnnResult] = await Promise.allSettled([
        Promise.resolve(ftsSearch(expandedFtsQueries, limit, libraryId)),
        annSearch(expandedAnnQueries, limit, libraryId, settings.embedding, signal),
      ]);
```

- [ ] **Step 4: Run `tsc --noEmit`**

Expected: 0 errors

---

### Task 5: Update Deep Research Prompts

**Files:**
- Modify: `src/Services/Query/DeepResearch/Prompts.ts:33-36,96-102`

- [ ] **Step 1: Update Coordinator prompt for bilingual search queries**

In `buildCoordinatorPrompt()`, replace line 35:

Old:
```
- Include 2-3 specific English search queries (translate if the question is in another language)
```

New:
```
- Include 2-3 specific English search queries for each sub-question
- If the research question is NOT in English, also include 1-2 search queries in the original language for each sub-question (interleave with English queries in the same searchQueries array)
```

Update the JSON example to show mixed-language queries:

```json
{
  "subQuestions": [
    {
      "subQuestion": "What are the cardiovascular outcomes of GLP-1 receptor agonists in randomized controlled trials?",
      "searchQueries": ["GLP-1 receptor agonist cardiovascular outcomes RCT", "semaglutide liraglutide MACE trial"],
      "preferredDatabases": ["pubmed", "semantic_scholar"],
      "minQualityTier": 2
    }
  ],
  "overallStrategy": "..."
}
```

(Example stays English since the example question is English. The prompt instruction is sufficient — LLMs follow "if non-English, add native queries" reliably.)

- [ ] **Step 2: Update Research Agent prompt for bilingual search**

In `buildResearchAgentPrompt()`, add a bullet after "Use 'retrieve' afterwards to find specific evidence" (around line 96-102):

Add to the `## Search Strategy Tips` section:

```
- If the research question is in a non-English language, include queries in BOTH English and the original language when calling search_papers and retrieve (e.g. ["autophagy cancer mechanism", "自噬 癌症 机制"])
```

- [ ] **Step 3: Run `tsc --noEmit`**

Expected: 0 errors (prompt-only changes)

---

### Task 6: Final Verification

- [ ] **Step 1: Run full type check**

```bash
npx tsc --noEmit
```

- [ ] **Step 2: Run Prettier**

```bash
npx prettier --write "src/Types/Query.ts" "src/Services/Query/PlannerPrompt.ts" "src/Services/Query/QueryPlanner.ts" "src/Services/Query/LocalRetrieval.ts" "src/Services/Query/QueryExecutor.ts" "src/Services/Query/DeepResearch/Prompts.ts"
```

- [ ] **Step 3: Verify git diff is clean and surgical**

```bash
git diff --stat
```

Expected: 6 files changed, ~40-50 lines added, ~10-15 lines removed.
