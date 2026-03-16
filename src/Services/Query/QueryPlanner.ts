import { z } from "zod";
import OpenAI from "openai";
import { jsonrepair } from "jsonrepair";
import { getSettings } from "@/Services/Settings";
import { withRetry } from "@/Lib/Retry";
import { PLANNER_SYSTEM_PROMPT } from "@/Services/Query/PlannerPrompt";
import type { QueryPlan, QueryFilters } from "@/Types/Query";
import type { LlmProvider } from "@/Types/Settings";
import { queryFiltersSchema } from "@/Types/Query";

/** Lenient schema for LLM output — all fields optional to tolerate missing/malformed data */
const llmPlanSchema = z
  .object({
    cleanedQuestion: z.string().optional(),
    rewrites: z.array(z.string()).optional(),
    keyphrases: z.array(z.string()).optional(),
    keywords: z.array(z.string()).optional(),
    suggestedFilters: z.unknown().optional(),
  })
  .passthrough();

/** Expand a user question into multiple retrieval variants via LLM */
export async function planQuery(
  question: string,
  plannerConfig?: LlmProvider,
  signal?: AbortSignal,
): Promise<QueryPlan> {
  return withRetry(
    async () => {
      const planner = plannerConfig ?? getSettings().llm.planner;
      const client = new OpenAI({ baseURL: planner.baseUrl, apiKey: planner.apiKey });

      const response = await client.chat.completions.create(
        {
          model: planner.model,
          messages: [
            {
              role: "system",
              content: PLANNER_SYSTEM_PROMPT,
            },
            { role: "user", content: question },
          ],
          response_format: { type: "json_object" },
          temperature: planner.temperature,
        },
        { signal },
      );

      const content = response.choices[0]?.message?.content;
      if (content === undefined || content === null) {
        throw new Error("LLM returned empty response for query planning");
      }

      let parsed: unknown;
      try {
        parsed = JSON.parse(jsonrepair(content));
      } catch {
        throw new Error(`LLM returned invalid JSON for query planning: ${content.slice(0, 200)}`);
      }

      return validateQueryPlan(question, parsed);
    },
    { label: "query planning", attempts: 2, baseDelayMs: 1000, signal },
  );
}

function validateQueryPlan(question: string, raw: unknown): QueryPlan {
  if (typeof raw !== "object" || raw === null) {
    throw new Error("Invalid query plan format");
  }

  const llm = llmPlanSchema.parse(raw);

  const rewrites = llm.rewrites?.filter((s) => s.length > 0) ?? [question];
  const keyphrases = llm.keyphrases?.filter((s) => s.length > 0) ?? [question];
  const keywords = llm.keywords?.filter((s) => s.length > 0) ?? [];
  const cleanedQuestion =
    llm.cleanedQuestion !== undefined && llm.cleanedQuestion.length > 0 ? llm.cleanedQuestion : question;

  if (rewrites.length === 0) rewrites.push(question);
  if (keyphrases.length === 0) keyphrases.push(question);

  const filterResult = queryFiltersSchema.safeParse(llm.suggestedFilters);
  const suggestedFilters = filterResult.success ? emptyToUndefined(filterResult.data) : undefined;

  return { originalQuestion: question, cleanedQuestion, rewrites, keyphrases, keywords, suggestedFilters };
}

/** Return undefined if all fields are undefined (i.e. the object carries no actual filter values) */
function emptyToUndefined(filters: QueryFilters): QueryFilters | undefined {
  const hasValue = Object.values(filters).some((v) => v !== undefined);
  return hasValue ? filters : undefined;
}
