import OpenAI from "openai";
import { jsonrepair } from "jsonrepair";
import { getSettings } from "@/Services/Settings";
import { withRetry } from "@/Lib/Retry";
import { PLANNER_SYSTEM_PROMPT } from "@/Services/Query/PlannerPrompt";
import type { QueryPlan, QueryFilters } from "@/Types/Query";

/** Expand a user question into multiple retrieval variants via LLM */
export async function planQuery(question: string): Promise<QueryPlan> {
  return withRetry(
    async () => {
      const { planner } = getSettings().llm;
      const client = new OpenAI({ baseURL: planner.baseUrl, apiKey: planner.apiKey });

      const response = await client.chat.completions.create({
        model: planner.model,
        messages: [
          {
            role: "system",
            content: PLANNER_SYSTEM_PROMPT,
          },
          { role: "user", content: question },
        ],
        response_format: { type: "json_object" },
        temperature: 0.3,
      });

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
    { label: "query planning", attempts: 2, baseDelayMs: 1000 },
  );
}

function validateQueryPlan(question: string, raw: unknown): QueryPlan {
  if (typeof raw !== "object" || raw === null) {
    throw new Error("Invalid query plan format");
  }
  const obj = raw as Record<string, unknown>;

  const rewrites = Array.isArray(obj["rewrites"])
    ? (obj["rewrites"] as string[]).filter((s) => typeof s === "string" && s.length > 0)
    : [question];
  const keyphrases = Array.isArray(obj["keyphrases"])
    ? (obj["keyphrases"] as string[]).filter((s) => typeof s === "string" && s.length > 0)
    : [question];
  const keywords = Array.isArray(obj["keywords"])
    ? (obj["keywords"] as string[]).filter((s) => typeof s === "string" && s.length > 0)
    : [];

  const cleanedQuestion =
    typeof obj["cleanedQuestion"] === "string" && obj["cleanedQuestion"].length > 0 ? obj["cleanedQuestion"] : question;

  if (rewrites.length === 0) rewrites.push(question);
  if (keyphrases.length === 0) keyphrases.push(question);

  const suggestedFilters = parseSuggestedFilters(obj["suggestedFilters"]);

  return { originalQuestion: question, cleanedQuestion, rewrites, keyphrases, keywords, suggestedFilters };
}

function parseSuggestedFilters(raw: unknown): QueryFilters | undefined {
  if (raw === null || raw === undefined || typeof raw !== "object") return undefined;
  const obj = raw as Record<string, unknown>;
  const filters: QueryFilters = {};
  let hasAny = false;

  if (typeof obj["minYear"] === "number") {
    filters.minYear = obj["minYear"];
    hasAny = true;
  }
  if (typeof obj["maxYear"] === "number") {
    filters.maxYear = obj["maxYear"];
    hasAny = true;
  }
  if (typeof obj["minSourceQuality"] === "number" && obj["minSourceQuality"] >= 1 && obj["minSourceQuality"] <= 4) {
    filters.minSourceQuality = obj["minSourceQuality"];
    hasAny = true;
  }
  if (obj["excludeRetracted"] === true) {
    filters.excludeRetracted = true;
    hasAny = true;
  }

  return hasAny ? filters : undefined;
}
