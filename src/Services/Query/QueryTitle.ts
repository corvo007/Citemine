import { chatComplete } from "@/Providers/LLM";
import { getSettings } from "@/Services/Settings";
import { setQueryTitle } from "@/Services/Query/QueryRepository";
import { normalizeRunTitle } from "@/Lib/Query/RunTitle";
import { nameResearchLibrary } from "@/Services/Query/DeepResearch/ResearchLibrary";
import type { SseWriter } from "@/Lib/Pipeline/SSE";
import { log } from "@/Lib/Logger";

/** The title is a by-product; a slow model must not hold the run open after it has finished. */
const TITLE_TIMEOUT_MS = 30_000;

const TITLE_SYSTEM_PROMPT = `You name a literature search or a literature review. The name is shown in the user's history, where they look for the run again, and heads the document when they export it.

Write one title for the request the user sends.
- Title the topic the way a review article or report is titled: the subject and the aspect asked about. Leave out instructions about the deliverable, such as writing a review, the output language, tables, length or the sections to cover.
- Write it in the language the answer is written in: the one the request asks for, otherwise the request's own language.
- About 20 characters in Chinese or Japanese, at most 12 words otherwise. Keep established abbreviations (BNCT, GLP-1, CRISPR) and drug, gene and product names as written; for non-English titles, use established local translations for scientific concepts rather than bare English words.
- In English, use sentence case: capitalize the first word and proper nouns only.
- Do not answer the question or add a claim the request does not make.
- Output the title alone: no quotation marks, no label, no Markdown, no final punctuation.`;

/** A title for a run's question from the planner model, or null when the model gave none usable. */
export async function generateQueryTitle(question: string, signal: AbortSignal): Promise<string | null> {
  const raw = await chatComplete(TITLE_SYSTEM_PROMPT, question, getSettings().llm.planner, signal);
  return normalizeRunTitle(raw);
}

/**
 * Name a new run while it runs: the title is stored on the query and sent to its observers. When
 * naming fails the run keeps its question as its name, so a failure is logged and never fails the
 * run; a cancelled run reports its own cancellation.
 */
async function nameQuery(queryId: string, question: string, write: SseWriter, signal: AbortSignal): Promise<void> {
  try {
    const title = await generateQueryTitle(question, AbortSignal.any([signal, AbortSignal.timeout(TITLE_TIMEOUT_MS)]));
    if (title == null) {
      log.warn({ module: "QueryTitle" }, `No usable title for ${queryId}; it keeps its question as its name`);
      return;
    }
    setQueryTitle(queryId, title);
    try {
      nameResearchLibrary(queryId, title);
    } catch (err) {
      log.warn(
        { module: "QueryTitle" },
        `Title saved for ${queryId}, but naming its research library failed: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
    await write("title", { queryId, title });
  } catch (err) {
    if (signal.aborted) return;
    log.warn(
      { module: "QueryTitle" },
      `Naming ${queryId} failed; it keeps its question as its name: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
}

/**
 * Run a query's pipeline with its title generated alongside. The run's outcome is the task's: a
 * failed run ends at once (the title is still stored when it comes); a finished one waits for it.
 */
export async function runNamed(
  queryId: string,
  question: string,
  write: SseWriter,
  signal: AbortSignal,
  run: () => Promise<void>,
): Promise<void> {
  const titleAc = new AbortController();
  const naming = nameQuery(queryId, question, write, AbortSignal.any([signal, titleAc.signal]));
  try {
    await run();
  } catch (err) {
    titleAc.abort();
    throw err;
  }
  await naming;
}
