/* eslint-disable @typescript-eslint/no-non-null-assertion */
/** Writer phase 1: hybrid outline loop with code-prefetched library catalog and 0-4 optional read-only tool steps. */

import { runAgentLoop } from "@/Services/Query/DeepResearch/AgentLoop";
import { type ToolContext } from "@/Services/Query/DeepResearch/AgentLoopTypes";
import { OUTLINE_TOOLS, resolveTools } from "@/Services/Query/DeepResearch/ToolSpecs";
import { executeTool } from "@/Services/Query/DeepResearch/Tools";
import { batchGetAbstracts, batchGetPaperSummaries, listLibraryPapersPage } from "@/Services/Library/PaperRepository";
import type { PaperSummary } from "@/Types/Library";
import type { DrEvidenceItem, WriterHandoff, WriterOutline } from "@/Types/DeepResearch";
import type { DomainSourceScope } from "@/Services/Query/DeepResearch/SourceActivity";
import { validateOutlineAnchorPaperIds, writerOutlineSchema } from "@/Types/DeepResearch";
import type { LlmProvider } from "@/Types/Settings";
import {
  buildOutlineUserPrompt,
  OUTLINE_PRE_SUMMARY_PROMPT,
  OUTLINE_SYSTEM_PROMPT,
} from "@/Services/Query/DeepResearch/WriterPrompts";
import { chatComplete } from "@/Providers/LLM";
import { jsonrepair } from "jsonrepair";
import { log } from "@/Lib/Logger";
import { formatUnresolvedSourceClaims } from "@/Lib/Report/SourceClaims";
import { formatEvaluatorEvidencePlan } from "@/Services/Query/DeepResearch/WriterMaterials";

const OUTLINE_CATALOG_CAP = 150;
const OUTLINE_KEY_ABSTRACT_CAP = 8;

function formatCatalogLine(paper: PaperSummary): string {
  const journal = paper.journal.length > 0 ? paper.journal : "n/a";
  const cites = paper.citationCount != null ? `${paper.citationCount} cites` : "cites n/a";
  const type = paper.paperType ?? "article";
  const textState = paper.fullTextAvailable ? "full-text" : "abstract-only";
  const title = paper.title.length > 120 ? `${paper.title.slice(0, 120)}…` : paper.title;
  return `- ${paper.paperId} | ${paper.year || "n.d."} | ${journal} | ${cites} | ${type} | ${textState} | ${title}`;
}

function extractOutlineJsonString(resp: string): string {
  let raw = resp.trim();
  const fenceMatch = raw.match(/```(?:json)?\s*\n?([\s\S]*?)\n?\s*```/u);
  if (fenceMatch != null) raw = fenceMatch[1]!;
  else {
    const firstBrace = raw.indexOf("{");
    const lastBrace = raw.lastIndexOf("}");
    if (firstBrace >= 0 && lastBrace > firstBrace) raw = raw.slice(firstBrace, lastBrace + 1);
  }
  return raw;
}

export async function generateOutline(
  question: string,
  handoff: WriterHandoff,
  config: LlmProvider,
  ctx: ToolContext,
  domainSources: DomainSourceScope,
  signal?: AbortSignal,
): Promise<WriterOutline> {
  const corpusLine =
    `Corpus: ${handoff.corpusOverview.totalPapers} papers, ${(handoff.corpusOverview.fullTextRate * 100).toFixed(0)}% full-text, years ${handoff.corpusOverview.yearRange[0]}-${handoff.corpusOverview.yearRange[1]}` +
    (handoff.corpusOverview.topJournals.length > 0
      ? `. Top journals: ${handoff.corpusOverview.topJournals.join(", ")}`
      : "");

  const allLibraryPapers =
    ctx.libraryId != null
      ? listLibraryPapersPage(ctx.libraryId, { sortBy: "citationCount", sortDir: "desc", limit: 1000, offset: 0 })
          .papers
      : [];
  const validPaperIds = new Set<string>(allLibraryPapers.map((p) => p.paperId));
  for (const id of handoff.keyPaperIds ?? []) validPaperIds.add(id);
  for (const item of ctx.evidenceRegistry?.values() ?? []) {
    if (item.kind === "paper_chunk") validPaperIds.add(item.result.paperId);
  }

  const keyIds = (handoff.keyPaperIds ?? []).slice(0, OUTLINE_KEY_ABSTRACT_CAP);
  const keyMetaMap = batchGetPaperSummaries(keyIds);
  const keyAbstractMap = batchGetAbstracts(keyIds);
  const keyAbstractsText = keyIds
    .flatMap((id) => {
      const abstract = keyAbstractMap.get(id);
      if (abstract == null || abstract.length === 0) return [];
      const meta = keyMetaMap.get(id);
      const header = meta != null ? `${meta.title} (${meta.year || "n.d."}, ${meta.journal || "n/a"})` : id;
      return [`- [${id}] ${header}\n  Abstract: ${abstract}`];
    })
    .join("\n");

  const catalogPapers: PaperSummary[] = [...allLibraryPapers.slice(0, OUTLINE_CATALOG_CAP)];
  const catalogIdSet = new Set(catalogPapers.map((p) => p.paperId));
  for (const id of handoff.keyPaperIds ?? []) {
    if (catalogIdSet.has(id)) continue;
    const summary = keyMetaMap.get(id);
    if (summary != null) {
      catalogPapers.unshift(summary);
      catalogIdSet.add(id);
    }
  }
  const catalogText = catalogPapers.slice(0, OUTLINE_CATALOG_CAP).map(formatCatalogLine).join("\n");

  const unresolvedClaims = formatUnresolvedSourceClaims(handoff);
  const evidencePlan = formatEvaluatorEvidencePlan(handoff);
  const evaluatorContext = [
    handoff.evaluatorAssessment,
    `Structured claim evidence plan:\n${evidencePlan}`,
    unresolvedClaims === "(None.)"
      ? ""
      : `Unresolved source limitations that the report must disclose. Blocking gaps cannot be silently substituted, and non-blocking fallbacks still require an explicit confidence downgrade:\n${unresolvedClaims}`,
  ]
    .filter((part) => part.length > 0)
    .join("\n\n");

  const userMessage = buildOutlineUserPrompt({
    question,
    coordinatorHandoff: handoff.coordinatorHandoff ?? "",
    evaluatorContext,
    researchSummaries: handoff.researchSummaries,
    corpusLine,
    catalogText,
    keyAbstractsText,
    domainSources,
  });

  const outlineEvidenceRegistry = new Map<string, DrEvidenceItem>();
  const outlineCtx: ToolContext = {
    ...ctx,
    todoState: undefined,
    agentId: "writer-outline",
    evidenceRegistry: outlineEvidenceRegistry,
    shortTagRegistry: undefined,
    searchLibraryPolicy: undefined,
    signal,
  };

  let lastFailure = "unknown structured-output failure";
  const validateOutlineText = (resp: string): { outline: WriterOutline } | { issue: string } => {
    try {
      const json = JSON.parse(jsonrepair(extractOutlineJsonString(resp)));
      const parsed = writerOutlineSchema.safeParse(json);
      if (!parsed.success) {
        const issues = JSON.stringify(parsed.error.issues).slice(0, 500);
        lastFailure = `schema validation failed: ${issues}`;
        log.warn({ module: "Writer" }, `Outline Zod validation failed: ${issues}`);
        return {
          issue: `Outline JSON failed schema validation: ${issues}. Return ONLY valid JSON matching the schema (thesis, axis, orderRationale, 3-9 sections, words >= 400 per section, >= 250 per subsection, no subsections on first/last section, <= 5 tables, <= 3 figures).`,
        };
      }
      const corpusValidIds = new Set(validPaperIds);
      for (const item of outlineEvidenceRegistry.values()) {
        if (item.kind === "paper_chunk") corpusValidIds.add(item.result.paperId);
      }
      const anchorIssue = validateOutlineAnchorPaperIds(parsed.data, corpusValidIds);
      if (anchorIssue != null) {
        lastFailure = anchorIssue;
        log.warn({ module: "Writer" }, `Outline anchorPaperIds validation failed: ${anchorIssue}`);
        return {
          issue: `${anchorIssue}. Replace invalid anchorPaperIds with exact paperId values from the catalog or tool outputs, or omit unverified IDs, and return ONLY the valid JSON outline.`,
        };
      }
      return { outline: parsed.data };
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      lastFailure = `JSON parse failed: ${reason}`;
      log.warn({ module: "Writer" }, `Outline JSON parse failed: ${reason} Response: ${resp.slice(0, 200)}`);
      return {
        issue: `Response was not valid JSON (${reason}). Return ONLY the valid JSON outline object without prose or commentary.`,
      };
    }
  };

  const emit = ctx.emitDrEvent ?? ctx.write;
  emit("dr_agent_start", { agentId: outlineCtx.agentId, subQuestion: "Outline planning" });
  const result = await runAgentLoop({
    systemPrompt: OUTLINE_SYSTEM_PROMPT,
    userMessage,
    tools: resolveTools(OUTLINE_TOOLS),
    config,
    ctx: outlineCtx,
    maxSteps: 4,
    terminalTools: [],
    executeTool,
    preSummaryPrompt: OUTLINE_PRE_SUMMARY_PROMPT,
    summaryPrompt: false,
    requiredAnyTools: [],
    preSummaryValidator: (text) => {
      const checked = validateOutlineText(text);
      return "outline" in checked ? null : checked.issue;
    },
  });
  emit("dr_agent_done", { agentId: outlineCtx.agentId, stats: result.stats });

  const initialText = result.proseResponse?.text ?? result.lastResponse?.text ?? "";
  const firstCheck = validateOutlineText(initialText);
  if ("outline" in firstCheck) return firstCheck.outline;

  // One extra bounded correction turn if the loop exhausted its internal retry.
  let retryFinishReason: string | undefined;
  const retryResp = await chatComplete(
    OUTLINE_SYSTEM_PROMPT,
    `${userMessage}\n\nPrevious outline attempt:\n${initialText.slice(0, 4000)}\n\nCorrection required:\n${firstCheck.issue}`,
    config,
    signal,
    undefined,
    (reason) => {
      retryFinishReason = reason;
    },
  );
  if (retryFinishReason === "length") {
    lastFailure = "outline fallback response was truncated at the output token limit";
    log.warn({ module: "Writer" }, "Outline fallback response truncated at output token limit; rejecting");
  } else {
    const retryCheck = validateOutlineText(retryResp);
    if ("outline" in retryCheck) return retryCheck.outline;
  }

  throw new Error(`Writer outline generation failed after validation retries: ${lastFailure}`);
}
