import "dotenv/config";
process.env["ORT_LOG_LEVEL"] = "ERROR";
process.env["TRACE"] ??= "1";
import { initializeDatabase } from "@/DB/Seed";
import { registerAllProviders } from "@/Lib/ProviderRouting/ProviderRegistry";
import { db, sqlite } from "@/DB/Client";
import { queries } from "@/DB/Schema";
import { runEvaluator } from "@/Services/Query/DeepResearch/Evaluator";
import { runWriter, type WriterResumeState } from "@/Services/Query/DeepResearch/Writer";
import { sectionHasSingleExpectedH2 } from "@/Lib/Report/SectionProse";
import { extractCanonicalCitationIds } from "@/Lib/Report/CitationRepair";
import type { SseWriter } from "@/Lib/Pipeline/SSE";
import type { SseEventType } from "@/Types/Query";
import type { DrCheckpoint, WriterDraftSection } from "@/Types/DrCheckpoints";
import type {
  DrEvidenceItem,
  EvaluationResult,
  ResearchStatus,
  ResearchTask,
  UnverifiedClaim,
  WriterHandoff,
} from "@/Types/DeepResearch";
import { uniqueMandatorySections, unverifiedClaimSchema, persistedWriterOutlineSchema } from "@/Types/DeepResearch";
import type { RetrieveResult } from "@/Types/Library";
import { getCorpusOverview } from "@/Services/Library/CorpusStats";
import { getSettings } from "@/Services/Settings";
import { CandidateCache } from "@/Services/Query/DeepResearch/CandidateCache";
import { UserInteractionRegistry } from "@/Services/Query/DeepResearch/UserInteraction";
import { registerUserInteraction } from "@/Services/Query/DeepResearch/UserCheckpoint";
import { updateUnresolvedClaimLedger } from "@/Services/Query/DeepResearch/VerificationLedger";
import { createDrEventEmitter, sumAgentCost } from "@/Services/Query/DeepResearch/DrEventRepository";
import { loadDrCheckpoint, readRunEvidence } from "@/Services/Query/DeepResearch/RunEvidenceRepository";
import { DomainEvidenceStore } from "@/Services/Query/DeepResearch/DomainEvidenceStore";
import { createProgressReporter } from "@/Lib/Pipeline/ProgressReporter";
import { createTracer, nullTracer, isTracingEnabled } from "@/Lib/Pipeline/Tracer";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { resolve } from "node:path";
import {
  addQueryDuration,
  completeDrQuery,
  getDrReportSource,
  setQueryError,
  updateQueryStatus,
  updateQueryAnswer,
} from "@/Services/Query/QueryRepository";
import { findModelEntry, resolveModel, type LlmProvider, type RuntimeSettings } from "@/Types/Settings";

type ResumeMode = "eval" | "write" | "full";
type ConfiguredRole = "planner" | "answer" | "summarizer" | "coordinator" | "researcher" | "evaluator" | "writer";

interface ResumeOptions {
  eventsPath: string;
  draftEventsPaths?: string[];
  draftReportPath?: string;
  mode: ResumeMode;
  originalQueryId?: string;
  libraryId?: string;
  question?: string;
  outputQueryId?: string;
  referenceSourceQueryId?: string;
  evaluatorModelId?: string;
  evaluatorRole?: ConfiguredRole;
  writerModelId?: string;
  writerApiModel?: string;
  writerRole?: ConfiguredRole;
}

interface CrashEvent {
  event: string;
  data?: unknown;
  ts?: number;
  queryId?: string;
}

interface LoadedCrashEvents {
  events: CrashEvent[];
  queryId?: string;
  libraryId?: string;
  question?: string;
}

interface RecoveredEvaluatorHandoff {
  assessment: string | null;
  keyPaperIds: string[];
  unresolvedSourceClaims: UnverifiedClaim[];
}

const HELP = `Usage:
  yarn -s tsx scripts/resume-dr.ts --events <crash-events.json> [options]

Required:
  --events <path>                 Crash events JSON. The first positional argument is also accepted.

Source metadata:
  --query-id <id>                Original crashed query ID. Used to load question/library from DB.
  --library-id <id>              Override only when the original query row is unavailable.
  --question <text>              Override only when the original query row is unavailable.
  --reference-source-query-id <id>
                                  Optional completed query whose frozen domain references are restored.
  --draft-events <path>           Resume canonical Writer state; repeat to combine section and abstract checkpoints.
                                  Needs --query-id: the cited evidence is read from that run's evidence store.
  --draft-report <path>           Overlay a completed numbered report onto --draft-events using the selected
                                  reference-source query's canonical citation map; the abstract is regenerated.

Execution:
  --mode <full|eval|write>        Default: full (Evaluator -> Writer).
  --output-query-id <id>         New query row ID. Default: dr-resume-<timestamp>.

One-run LLM overrides (settings are NOT modified):
  --evaluator-model <model-id>    Configured model-entry ID from Settings.
  --evaluator-role <role>         Reuse a configured role model.
  --writer-model <model-id>       Configured model-entry ID from Settings.
  --writer-api-model <name>       One-run API model name on the selected connection; Settings remain unchanged.
  --writer-role <role>            Reuse a configured role model.

Roles: planner, answer, summarizer, coordinator, researcher, evaluator, writer.
Model and role overrides are mutually exclusive for each phase.`;

function requireArgValue(argv: string[], index: number, flag: string): string {
  const value = argv[index + 1]?.trim();
  if (value == null || value.length === 0 || value.startsWith("--")) {
    throw new Error(`Missing value for ${flag}`);
  }
  return value;
}

function parseRole(value: string, flag: string): ConfiguredRole {
  const normalized = value.startsWith("dr:") ? value.slice(3) : value;
  const roles = new Set<ConfiguredRole>([
    "planner",
    "answer",
    "summarizer",
    "coordinator",
    "researcher",
    "evaluator",
    "writer",
  ]);
  if (!roles.has(normalized as ConfiguredRole)) {
    throw new Error(`Invalid ${flag} value "${value}". Expected one of: ${[...roles].join(", ")}`);
  }
  return normalized as ConfiguredRole;
}

function parseArgs(argv: string[]): ResumeOptions | null {
  if (argv.includes("--help") || argv.includes("-h")) return null;

  const options: Partial<ResumeOptions> = { mode: "full" };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (!arg.startsWith("--")) {
      if (options.eventsPath != null) throw new Error(`Unexpected positional argument: ${arg}`);
      options.eventsPath = arg;
      continue;
    }

    const value = requireArgValue(argv, i, arg);
    i++;
    switch (arg) {
      case "--events":
        options.eventsPath = value;
        break;
      case "--draft-events":
        options.draftEventsPaths = [...(options.draftEventsPaths ?? []), value];
        break;
      case "--draft-report":
        options.draftReportPath = value;
        break;
      case "--mode":
        if (value !== "eval" && value !== "write" && value !== "full") {
          throw new Error(`Invalid --mode "${value}". Expected full, eval, or write.`);
        }
        options.mode = value;
        break;
      case "--query-id":
        options.originalQueryId = value;
        break;
      case "--library-id":
        options.libraryId = value;
        break;
      case "--question":
        options.question = value;
        break;
      case "--output-query-id":
        options.outputQueryId = value;
        break;
      case "--reference-source-query-id":
        options.referenceSourceQueryId = value;
        break;
      case "--evaluator-model":
        options.evaluatorModelId = value;
        break;
      case "--evaluator-role":
        options.evaluatorRole = parseRole(value, arg);
        break;
      case "--writer-model":
        options.writerModelId = value;
        break;
      case "--writer-api-model":
        options.writerApiModel = value;
        break;
      case "--writer-role":
        options.writerRole = parseRole(value, arg);
        break;
      default:
        throw new Error(`Unknown option: ${arg}`);
    }
  }

  if (options.eventsPath == null) throw new Error("--events <path> is required");
  if (options.evaluatorModelId != null && options.evaluatorRole != null) {
    throw new Error("Use only one of --evaluator-model or --evaluator-role");
  }
  if (options.writerModelId != null && options.writerRole != null) {
    throw new Error("Use only one of --writer-model or --writer-role");
  }
  return options as ResumeOptions;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value != null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function nonEmptyString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;
}

function canonicalizeRecoveredClaim(claim: UnverifiedClaim): UnverifiedClaim {
  const mandatorySections = uniqueMandatorySections(claim.mandatorySections);
  return {
    ...claim,
    mandatorySections: mandatorySections.length > 0 ? mandatorySections : undefined,
  };
}

function recoverUnverifiedClaim(value: unknown): UnverifiedClaim | null {
  const current = unverifiedClaimSchema.safeParse(value);
  if (current.success) return canonicalizeRecoveredClaim(current.data);

  const legacy = asRecord(value);
  const claim = nonEmptyString(legacy?.["claim"]);
  if (claim == null) return null;
  const verificationQuery = nonEmptyString(legacy?.["verificationQuery"]);
  const reason = nonEmptyString(legacy?.["reason"]);
  const blocking = legacy?.["blocking"] === true;
  const searchable = [verificationQuery, reason, claim].filter((part): part is string => part != null).join(" ");
  const doi = /\b10\.\d{4,9}\/[\w.()/:;-]+/iu.exec(searchable)?.[0]?.replace(/[.,;)]+$/u, "");
  const explicitPmid = /\bPMID\s*[:#]?\s*(\d{7,9})\b/iu.exec(searchable)?.[1];
  const target =
    doi != null || explicitPmid != null
      ? {
          entity: "publication" as const,
          ...(doi != null ? { doi } : {}),
          ...(explicitPmid != null ? { pmid: explicitPmid } : {}),
          ...(/\bNCT\d{8}\b/iu.exec(searchable)?.[0] != null
            ? { nctId: /\bNCT\d{8}\b/iu.exec(searchable)![0].toUpperCase() }
            : {}),
        }
      : undefined;
  if (blocking && (verificationQuery == null || target == null)) return null;

  const migrated = unverifiedClaimSchema.safeParse({
    claim,
    verificationQuery,
    reason,
    blocking,
    target,
    affectedClaims: [claim],
    materiality: blocking ? "main_conclusion" : "section_only",
    mandatorySections: blocking ? ["abstract", "discussion"] : undefined,
  });
  return migrated.success ? canonicalizeRecoveredClaim(migrated.data) : null;
}

function oneDistinct(label: string, values: Array<string | undefined>): string | undefined {
  const distinct = [...new Set(values.filter((value): value is string => value != null))];
  if (distinct.length > 1) throw new Error(`Crash events contain multiple ${label} values: ${distinct.join(", ")}`);
  return distinct[0];
}

function loadStageCheckpoint(queryId: string, libraryId: string | undefined): DrCheckpoint | null {
  const checkpoint = loadDrCheckpoint(queryId);
  if (checkpoint == null) return null;
  // A mid-round checkpoint holds a partial round; this script rebuilds such state from events instead.
  if (checkpoint.stage === "research_in_progress") return null;
  if (libraryId != null && checkpoint.libraryId !== libraryId) {
    throw new Error(`Stage checkpoint belongs to library ${checkpoint.libraryId}, expected ${libraryId}`);
  }
  return checkpoint;
}

function loadCrashEvents(path: string): LoadedCrashEvents {
  const absolutePath = resolve(path);
  const parsed = JSON.parse(readFileSync(absolutePath, "utf-8").replace(/^\uFEFF/, "")) as unknown;
  if (Array.isArray(parsed)) return { events: parsed as CrashEvent[] };

  const wrapper = asRecord(parsed);
  if (wrapper == null || !Array.isArray(wrapper["events"])) {
    throw new Error(`Crash event file must contain an event array: ${absolutePath}`);
  }
  return {
    events: wrapper["events"] as CrashEvent[],
    queryId: nonEmptyString(wrapper["queryId"]),
    libraryId: nonEmptyString(wrapper["libraryId"]),
    question: nonEmptyString(wrapper["question"]),
  };
}

/**
 * The canonical draft the event files hold: outline, sections and abstract, and the ids of the evidence
 * the sections cite. The evidence itself is in the original run's evidence store (`--query-id`).
 */
function recoverCanonicalWriterDraft(paths: string[]): {
  state: WriterResumeState;
  evidenceIds: string[];
} {
  const loadedFiles = paths.map(loadCrashEvents);
  const completed = new Map<number, WriterDraftSection>();
  const finalCompleted = new Set<number>();
  const evidenceIds = new Set<string>();
  let outline: WriterResumeState["outline"] | null = null;
  let finalOutline = false;
  let abstract: string | undefined;
  let finalAbstract = false;

  for (const event of loadedFiles.flatMap((loaded) => loaded.events)) {
    if (event.event === "dr_progress") {
      const progress = asRecord(event.data);
      if (progress?.["phase"] === "writing_abstract_done") {
        const recoveredAbstract = nonEmptyString(progress["text"]);
        const isFinal = progress["final"] === true;
        if (
          abstract != null &&
          recoveredAbstract != null &&
          abstract !== recoveredAbstract &&
          ((isFinal && finalAbstract) || (!isFinal && !finalAbstract))
        ) {
          throw new Error("Draft events contain multiple different Writer abstracts");
        }
        if (isFinal || !finalAbstract) abstract = recoveredAbstract ?? abstract;
        if (isFinal) finalAbstract = true;
      }
      continue;
    }
    if (event.event === "dr_writing_outline") {
      const outlineData = asRecord(event.data);
      if (Array.isArray(outlineData?.["sections"])) {
        const candidate: Record<string, unknown> = { sections: outlineData["sections"] };
        if (typeof outlineData["thesis"] === "string") candidate["thesis"] = outlineData["thesis"];
        if (typeof outlineData["axis"] === "string") candidate["axis"] = outlineData["axis"];
        if (typeof outlineData["orderRationale"] === "string") {
          candidate["orderRationale"] = outlineData["orderRationale"];
        }
        const parsed = persistedWriterOutlineSchema.parse(candidate);
        const isFinal = outlineData["final"] === true;
        if (
          outline != null &&
          JSON.stringify(outline) !== JSON.stringify(parsed) &&
          ((isFinal && finalOutline) || (!isFinal && !finalOutline))
        ) {
          throw new Error("Draft events contain multiple different Writer outlines");
        }
        if (isFinal || !finalOutline) outline = parsed;
        if (isFinal) finalOutline = true;
      }
      continue;
    }
    if (event.event !== "dr_writing_section") continue;
    const data = asRecord(event.data);
    if (data?.["status"] !== "done") continue;
    if (typeof data["subIndex"] === "number") continue;
    const sectionIndex = data["sectionIndex"];
    const title = nonEmptyString(data["title"]);
    const text = nonEmptyString(data["text"]);
    if (!Number.isInteger(sectionIndex) || typeof sectionIndex !== "number" || sectionIndex < 0) continue;
    if (title == null || text == null) continue;
    if (!sectionHasSingleExpectedH2(text, title)) {
      throw new Error(`Draft section ${sectionIndex + 1} does not begin with its exact persisted H2: ${title}`);
    }
    const recoveredSection: WriterDraftSection = {
      title,
      text,
      ...(typeof data["role"] === "string" ? { role: data["role"] as WriterDraftSection["role"] } : {}),
    };
    const isFinal = data["final"] === true;
    const existingSection = completed.get(sectionIndex);
    const existingIsFinal = finalCompleted.has(sectionIndex);
    if (
      existingSection != null &&
      JSON.stringify(existingSection) !== JSON.stringify(recoveredSection) &&
      ((isFinal && existingIsFinal) || (!isFinal && !existingIsFinal))
    ) {
      throw new Error(`Draft events contain multiple different versions of section ${sectionIndex + 1}`);
    }
    if (isFinal || !existingIsFinal) completed.set(sectionIndex, recoveredSection);
    if (isFinal) finalCompleted.add(sectionIndex);
    if (Array.isArray(data["evidenceIds"])) {
      for (const id of data["evidenceIds"]) if (typeof id === "string") evidenceIds.add(id);
    }
  }

  if (completed.size === 0) {
    throw new Error(
      `No canonical completed Writer sections were found in ${paths.map((path) => resolve(path)).join(", ")}. Older crash exports containing only section-local [E#] text cannot be resumed safely.`,
    );
  }
  const indexes = [...completed.keys()].sort((a, b) => a - b);
  for (let index = 0; index < indexes.length; index++) {
    if (indexes[index] !== index) throw new Error(`Draft events are missing completed section ${index + 1}`);
  }
  const sections = indexes.map((index) => completed.get(index)!);
  if (outline == null) throw new Error("Draft events do not contain the originating Writer outline");
  if (sections.length > outline.sections.length) {
    throw new Error(
      `Draft has more completed sections (${sections.length}) than its outline (${outline.sections.length})`,
    );
  }
  const missingEvidence = [...new Set(sections.flatMap((section) => extractCanonicalCitationIds(section.text)))].filter(
    (canonicalId) => !evidenceIds.has(canonicalId),
  );
  if (missingEvidence.length > 0) {
    throw new Error(
      `Draft persistence is incomplete: ${missingEvidence.length} cited canonical evidence item(s) are missing (${missingEvidence.slice(0, 5).join(", ")})`,
    );
  }
  return {
    state: { outline, sections, ...(abstract != null ? { abstract } : {}) },
    evidenceIds: [...evidenceIds],
  };
}

/** The draft's cited evidence from the original run's evidence store; a missing or passage-only item is an error. */
function loadDraftEvidence(queryId: string, ids: readonly string[]): DrEvidenceItem[] {
  const stored = readRunEvidence(queryId, ids);
  return ids.map((id) => {
    const item = stored.get(id);
    if (item == null) throw new Error(`Run ${queryId} has no stored evidence ${id} that the draft cites`);
    if (item.kind === "paper_passage") throw new Error(`Run ${queryId} keeps only the report's passage text for ${id}`);
    return item;
  });
}

function overlayAssembledReportDraft(
  reportPath: string,
  base: WriterResumeState,
  references: unknown[],
): WriterResumeState {
  const refNumToCanonical = new Map<number, string>();
  for (const rawReference of references) {
    const reference = asRecord(rawReference);
    const refNum = reference?.["refNum"];
    const canonicalId = nonEmptyString(reference?.["canonicalId"]);
    if (typeof refNum === "number" && Number.isInteger(refNum) && refNum > 0 && canonicalId != null) {
      refNumToCanonical.set(refNum, canonicalId);
    }
  }
  if (refNumToCanonical.size === 0) {
    throw new Error("The selected reference-source query has no canonical report-reference map");
  }

  const report = readFileSync(resolve(reportPath), "utf-8").replace(/^\uFEFF/, "");
  const headings = [...report.matchAll(/^## ([^\r\n]+)\r?$/gmu)].map((match) => ({
    title: match[1]!.trim(),
    start: match.index!,
  }));
  const bodyHeadings = headings.filter(
    (heading) =>
      heading.title !== "Abstract" &&
      heading.title !== "References" &&
      heading.title !== "数据与证据可用性" &&
      heading.title !== "Data and evidence availability",
  );
  if (bodyHeadings.length !== base.outline.sections.length) {
    throw new Error(
      `Draft report has ${bodyHeadings.length} body sections, expected ${base.outline.sections.length} from the canonical outline`,
    );
  }

  const referencesHeading = headings.find((heading) => heading.title === "References");
  const sections = bodyHeadings.map((heading, index): WriterDraftSection => {
    const next = bodyHeadings[index + 1];
    const end = next?.start ?? referencesHeading?.start ?? report.length;
    const assembledText = report.slice(heading.start, end).trim();
    const canonicalText = assembledText.replace(/\[(\d+)\]/gu, (_whole, rawRefNum: string) => {
      const refNum = Number(rawRefNum);
      const canonicalId = refNumToCanonical.get(refNum);
      if (canonicalId == null) {
        throw new Error(`Draft report cites [${refNum}] but the selected reference source does not map it`);
      }
      return `[${canonicalId}]`;
    });
    const expected = base.outline.sections[index]!;
    if (!sectionHasSingleExpectedH2(canonicalText, expected.title)) {
      throw new Error(`Draft report section ${index + 1} does not match canonical outline title "${expected.title}"`);
    }
    const expectedRole = "role" in expected ? expected.role : undefined;
    const restoredRole = base.sections[index]?.role ?? expectedRole;
    return {
      title: expected.title,
      text: canonicalText,
      ...(restoredRole != null ? { role: restoredRole } : {}),
    };
  });

  // The assembled abstract may predate the final body or contain final numbered/transport citation
  // syntax. Regenerate it from the recovered canonical body instead of reverse-engineering it.
  return { outline: base.outline, sections };
}

function inferEventMetadata(loaded: LoadedCrashEvents): {
  queryId?: string;
  libraryId?: string;
  question?: string;
} {
  const queryIds: Array<string | undefined> = [loaded.queryId];
  const libraryIds: Array<string | undefined> = [loaded.libraryId];
  const questions: Array<string | undefined> = [loaded.question];

  for (const event of loaded.events) {
    const data = asRecord(event.data);
    queryIds.push(nonEmptyString(event.queryId), nonEmptyString(data?.["queryId"]));
    if (event.event === "dr_library_created") libraryIds.push(nonEmptyString(data?.["libraryId"]));
    if (event.event === "dr_started" || event.event === "dr_query_started") {
      questions.push(nonEmptyString(data?.["question"]), nonEmptyString(data?.["originalQuestion"]));
    }
  }

  return {
    queryId: oneDistinct("query ID", queryIds),
    libraryId: oneDistinct("library ID", libraryIds),
    question: oneDistinct("question", questions),
  };
}

function assertSame(label: string, selected: string, candidate: string | undefined, source: string): void {
  if (candidate != null && candidate !== selected) {
    throw new Error(`${label} mismatch: selected "${selected}", but ${source} contains "${candidate}"`);
  }
}

interface AgentRecoveryState {
  agentId: string;
  startOrder: number;
  subQuestion?: string;
  currentText: string;
  previousText: string;
  transcriptText: string;
  toolCalls: Array<{ tool: string; detail?: string }>;
  papersIngested: number;
  done: boolean;
  todoSnapshot?: unknown[];
}

function isResearchAgent(agentId: string | undefined): agentId is string {
  return agentId != null && /^agent-r\d+-\d+$/.test(agentId);
}

function researchAgentOrder(agentId: string): [number, number] {
  const match = /^agent-r(\d+)-(\d+)$/.exec(agentId);
  return match == null ? [Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER] : [Number(match[1]), Number(match[2])];
}

/**
 * An agent's todo list after one more todo event: a plan event replaces it, a check or skip event
 * replaces the one item it carries.
 */
function applyTodoUpdate(list: unknown[] | undefined, data: Record<string, unknown> | null): unknown[] | undefined {
  if (data?.["action"] === "plan") return Array.isArray(data["items"]) ? [...data["items"]] : list;
  const item = asRecord(data?.["item"]);
  const id = item?.["id"];
  if (list == null || typeof id !== "string") return list;
  return list.map((existing) => (asRecord(existing)?.["id"] === id ? item : existing));
}

function formatTodoFallback(snapshot: unknown[] | undefined): string {
  if (snapshot == null) return "";
  const sections: string[] = [];
  for (const raw of snapshot) {
    const item = asRecord(raw);
    if (item == null || item["status"] !== "done") continue;
    const description = nonEmptyString(item["description"]) ?? nonEmptyString(item["id"]) ?? "Completed research item";
    const output = item["output"];
    if (output == null) continue;
    sections.push(`### ${description}\n${typeof output === "string" ? output : JSON.stringify(output)}`);
  }
  return sections.join("\n\n");
}

function reconstructResearchStatuses(crashEvents: CrashEvent[]): {
  statuses: ResearchStatus[];
  warnings: string[];
} {
  const states = new Map<string, AgentRecoveryState>();
  let startOrder = 0;
  let initialSubQuestions: string[] = [];
  const warnings: string[] = [];

  const stateFor = (agentId: string): AgentRecoveryState => {
    const existing = states.get(agentId);
    if (existing != null) return existing;
    const created: AgentRecoveryState = {
      agentId,
      startOrder: startOrder++,
      currentText: "",
      previousText: "",
      transcriptText: "",
      toolCalls: [],
      papersIngested: 0,
      done: false,
    };
    states.set(agentId, created);
    return created;
  };

  for (const event of crashEvents) {
    const data = asRecord(event.data);
    const decomposed = data?.["subQuestions"];
    if (event.event === "dr_decomposed" && initialSubQuestions.length === 0 && Array.isArray(decomposed)) {
      initialSubQuestions = decomposed.filter((value): value is string => typeof value === "string");
    }

    const agentId = nonEmptyString(data?.["agentId"]);
    if (!isResearchAgent(agentId)) continue;
    const state = stateFor(agentId);

    switch (event.event) {
      case "dr_agent_start":
        state.subQuestion = nonEmptyString(data?.["subQuestion"]) ?? state.subQuestion;
        break;
      case "dr_agent_status":
        if (data?.["status"] === "running") {
          state.subQuestion = nonEmptyString(data["subQuestion"]) ?? state.subQuestion;
        }
        break;
      case "dr_agent_text":
        if (typeof data?.["text"] === "string") {
          state.currentText += data["text"];
          state.transcriptText += data["text"];
        }
        break;
      case "dr_agent_tool":
        if (state.currentText.trim().length > 0) state.previousText = state.currentText;
        state.currentText = "";
        if (typeof data?.["tool"] === "string") {
          state.toolCalls.push({
            tool: data["tool"],
            ...(typeof data["detail"] === "string" ? { detail: data["detail"] } : {}),
          });
        }
        break;
      case "dr_todo_update":
        state.todoSnapshot = applyTodoUpdate(state.todoSnapshot, data);
        break;
      case "dr_agent_done":
        state.done = true;
        state.papersIngested = typeof data?.["papersIngested"] === "number" ? data["papersIngested"] : 0;
        break;
    }
  }

  const recoverable = [...states.values()]
    .filter(
      (state) =>
        state.done ||
        state.transcriptText.trim().length > 0 ||
        state.toolCalls.length > 0 ||
        state.todoSnapshot != null,
    )
    .sort((a, b) => {
      const [roundA, indexA] = researchAgentOrder(a.agentId);
      const [roundB, indexB] = researchAgentOrder(b.agentId);
      return roundA - roundB || indexA - indexB || a.startOrder - b.startOrder;
    });

  const statuses: ResearchStatus[] = [];
  for (const state of recoverable) {
    const [round, index] = researchAgentOrder(state.agentId);
    const subQuestion = state.subQuestion ?? (round === 1 ? initialSubQuestions[index - 1] : undefined);
    if (subQuestion == null) {
      warnings.push(
        `${state.agentId}: ${state.done ? "completed" : "started"} but no sub-question could be reconstructed; skipped`,
      );
      continue;
    }

    if (!state.done) {
      const toolTranscript = state.toolCalls
        .map(({ tool, detail }) => `- ${tool}${detail != null ? `: ${detail}` : ""}`)
        .join("\n");
      const todoTranscript = formatTodoFallback(state.todoSnapshot).trim();
      const narrative = state.transcriptText.trim();
      const recoveredParts = [
        "PARTIAL RECOVERY: this researcher was interrupted before dr_agent_done. Treat every statement below as unverified context and independently re-run source-specific checks before synthesis.",
        toolTranscript.length > 0 ? `## Observed tool calls\n${toolTranscript}` : "",
        todoTranscript.length > 0 ? `## Recovered todo state\n${todoTranscript}` : "",
        narrative.length > 0 ? `## Recovered agent transcript\n${narrative}` : "",
      ].filter((part) => part.length > 0);
      statuses.push({
        subQuestion,
        papersIngested: 0,
        summary: recoveredParts.join("\n\n"),
      });
      warnings.push(
        `${state.agentId}: interrupted before dr_agent_done; recovered transcript and ${state.toolCalls.length} tool call(s) as low-confidence context`,
      );
      continue;
    }

    let summary =
      state.currentText.trim() || state.previousText.trim() || formatTodoFallback(state.todoSnapshot).trim();
    if (summary.length === 0) {
      summary = `Recovery note: ${state.agentId} completed, but its final text was not present in the crash event export.`;
      warnings.push(`${state.agentId}: no final dr_agent_text found; inserted a low-confidence recovery note`);
    }
    statuses.push({
      subQuestion,
      papersIngested: state.papersIngested,
      summary,
    });
  }

  if (statuses.length === 0) {
    throw new Error("No recoverable ResearchStatus could be reconstructed from researcher events");
  }
  return { statuses, warnings };
}

function reconstructEvaluationDimensions(crashEvents: CrashEvent[]): ResearchTask[] {
  for (const event of crashEvents) {
    if (event.event !== "dr_decomposed") continue;
    const data = asRecord(event.data);
    const rawSubQuestions = data?.["subQuestions"];
    if (!Array.isArray(rawSubQuestions)) continue;

    const tasks: ResearchTask[] = [];
    for (const raw of rawSubQuestions) {
      if (typeof raw === "string" && raw.trim().length > 0) {
        const subQuestion = raw.trim();
        tasks.push({ subQuestion, searchQueries: [subQuestion] });
        continue;
      }
      const record = asRecord(raw);
      const subQuestion = nonEmptyString(record?.["subQuestion"]);
      if (subQuestion == null) continue;
      const rawSearchQueries = record?.["searchQueries"];
      const rawPreferredDatabases = record?.["preferredDatabases"];
      const searchQueries = Array.isArray(rawSearchQueries)
        ? rawSearchQueries.filter((value): value is string => typeof value === "string" && value.length > 0)
        : [];
      tasks.push({
        subQuestion,
        searchQueries: searchQueries.length > 0 ? searchQueries : [subQuestion],
        preferredDatabases: Array.isArray(rawPreferredDatabases)
          ? rawPreferredDatabases.filter((value): value is string => typeof value === "string")
          : undefined,
        minQualityTier: typeof record?.["minQualityTier"] === "number" ? record["minQualityTier"] : undefined,
      });
    }
    if (tasks.length > 0) return tasks;
  }
  throw new Error("No original evaluation dimensions could be reconstructed from dr_decomposed events");
}

function recoverEvaluatorHandoff(crashEvents: CrashEvent[]): RecoveredEvaluatorHandoff {
  let latestSnapshot: unknown[] | undefined;
  const evaluatorSnapshots: unknown[][] = [];
  let evaluationEvent: Record<string, unknown> | null = null;
  for (const event of crashEvents) {
    const data = asRecord(event.data);
    if (event.event === "dr_todo_update" && data?.["agentId"] === "evaluator") {
      latestSnapshot = applyTodoUpdate(latestSnapshot, data);
      if (latestSnapshot != null) evaluatorSnapshots.push(latestSnapshot);
    }
    if (event.event === "dr_evaluation") evaluationEvent = data;
  }

  const keyPaperIds = new Set<string>();
  const unresolvedClaims = new Map<string, UnverifiedClaim>();
  const sections: string[] = [];
  for (const raw of latestSnapshot ?? []) {
    const item = asRecord(raw);
    if (item == null) continue;
    const description = nonEmptyString(item["description"]) ?? nonEmptyString(item["id"]) ?? "Evaluator item";
    const output = asRecord(item["output"]);
    if (Array.isArray(output?.["keyPaperIds"])) {
      for (const id of output["keyPaperIds"]) if (typeof id === "string") keyPaperIds.add(id);
    }
    sections.push(
      `### ${description}\nStatus: ${String(item["status"] ?? "unknown")}\n${output == null ? "" : JSON.stringify(output)}`,
    );
  }
  for (const snapshot of evaluatorSnapshots) {
    for (const raw of snapshot) {
      const output = asRecord(asRecord(raw)?.["output"]);
      if (!Array.isArray(output?.["unverifiedClaims"])) continue;
      for (const candidate of output["unverifiedClaims"]) {
        const claim = recoverUnverifiedClaim(candidate);
        if (claim == null) continue;
        const targetKey =
          claim.target == null
            ? claim.claim.toLowerCase()
            : claim.target.entity === "trial"
              ? `trial:${claim.target.nctId?.toLowerCase() ?? claim.claim.toLowerCase()}`
              : claim.target.doi != null
                ? `doi:${claim.target.doi.toLowerCase().replace(/^https?:\/\/(?:dx\.)?doi\.org\//u, "")}`
                : `pmid:${claim.target.pmid ?? claim.claim.toLowerCase()}`;
        const existing = unresolvedClaims.get(targetKey);
        unresolvedClaims.set(targetKey, existing == null ? claim : dedupeUnverifiedClaims([existing, claim])[0]!);
      }
    }
  }
  if (evaluationEvent != null) {
    sections.push(`### Prior evaluation event\n${JSON.stringify(evaluationEvent)}`);
  }

  return {
    assessment: sections.length > 0 ? `Recovered evaluator state from crash events:\n\n${sections.join("\n\n")}` : null,
    keyPaperIds: [...keyPaperIds],
    unresolvedSourceClaims: [...unresolvedClaims.values()],
  };
}

function dedupeUnverifiedClaims(claims: UnverifiedClaim[]): UnverifiedClaim[] {
  const merged = new Map<string, UnverifiedClaim>();
  for (const claim of claims) {
    const key =
      claim.target == null
        ? claim.claim.trim().toLowerCase()
        : claim.target.entity === "trial"
          ? `trial:${claim.target.nctId?.toLowerCase() ?? claim.claim.trim().toLowerCase()}`
          : claim.target.doi != null
            ? `doi:${claim.target.doi.toLowerCase().replace(/^https?:\/\/(?:dx\.)?doi\.org\//u, "")}`
            : `pmid:${claim.target.pmid ?? claim.claim.trim().toLowerCase()}`;
    const existing = merged.get(key);
    if (existing == null) {
      merged.set(key, canonicalizeRecoveredClaim(claim));
      continue;
    }
    merged.set(key, {
      ...existing,
      blocking: existing.blocking === true || claim.blocking === true,
      reason: existing.reason ?? claim.reason,
      verificationQuery: existing.verificationQuery ?? claim.verificationQuery,
      target: existing.target ?? claim.target,
      affectedClaims: [...new Set([...(existing.affectedClaims ?? []), ...(claim.affectedClaims ?? [])])],
      materiality:
        existing.materiality === "main_conclusion" || claim.materiality === "main_conclusion"
          ? "main_conclusion"
          : (existing.materiality ?? claim.materiality),
      mandatorySections: uniqueMandatorySections([
        ...(existing.mandatorySections ?? []),
        ...(claim.mandatorySections ?? []),
      ]),
    });
  }
  return [...merged.values()];
}

function configuredRole(settings: RuntimeSettings, role: ConfiguredRole): LlmProvider {
  switch (role) {
    case "planner":
    case "answer":
    case "summarizer":
      return settings.llm[role];
    case "coordinator":
    case "researcher":
    case "evaluator":
    case "writer":
      return settings.llm.deepResearch[role];
  }
}

function selectLlm(
  settings: RuntimeSettings,
  phase: "evaluator" | "writer",
  modelId: string | undefined,
  role: ConfiguredRole | undefined,
): { config: LlmProvider; label: string } {
  if (modelId != null) {
    const { provider, model } = findModelEntry(settings.llmProviders, modelId);
    if (provider.enabled === false)
      throw new Error(`${phase} override model "${modelId}" belongs to a disabled provider`);
    return { config: resolveModel(settings.llmProviders, modelId), label: `model ${provider.name}/${model.model}` };
  }
  if (role != null) {
    const config = configuredRole(settings, role);
    if (config.model === "unconfigured") throw new Error(`${phase} override role "${role}" is not configured`);
    return { config, label: `role ${role} (${config.model})` };
  }
  const config = settings.llm.deepResearch[phase];
  if (config.model === "unconfigured") throw new Error(`Configured deep-research ${phase} role has no model`);
  return { config, label: `configured ${phase} role (${config.model})` };
}

let options: ResumeOptions;
try {
  const parsed = parseArgs(process.argv.slice(2));
  if (parsed == null) {
    console.log(HELP);
    process.exit(0);
  }
  options = parsed;
} catch (error) {
  console.error(`${(error as Error).message}\n\n${HELP}`);
  process.exit(1);
}

const loadedCrashEvents = loadCrashEvents(options.eventsPath);
let recoveredDraft = options.draftEventsPaths != null ? recoverCanonicalWriterDraft(options.draftEventsPaths) : null;
const inferred = inferEventMetadata(loadedCrashEvents);

await initializeDatabase();
registerAllProviders();

const originalQueryId = options.originalQueryId ?? inferred.queryId;
const originalSource = originalQueryId != null ? getDrReportSource(originalQueryId) : null;
if (
  options.originalQueryId != null &&
  originalSource == null &&
  ((options.question ?? inferred.question) == null || (options.libraryId ?? inferred.libraryId) == null)
) {
  throw new Error(
    `Original query "${options.originalQueryId}" was not found; provide both --library-id and --question to resume without it`,
  );
}

// A DR query may be launched from the user's current library (often "default") and then create a
// dedicated research library. The crash event records the actual corpus used by Researchers and
// must therefore outrank the query row's launch-library field during recovery.
const LIBRARY_ID = options.libraryId ?? inferred.libraryId ?? originalSource?.libraryId;
const QUESTION = options.question ?? originalSource?.question ?? inferred.question;
if (LIBRARY_ID == null) throw new Error("Could not infer library ID; provide --query-id or --library-id");
if (QUESTION == null) throw new Error("Could not infer the exact research question; provide --query-id or --question");

assertSame("Library ID", LIBRARY_ID, inferred.libraryId, "crash events");
if (inferred.libraryId == null) {
  assertSame("Library ID", LIBRARY_ID, originalSource?.libraryId, `query ${originalQueryId ?? "(unknown)"}`);
}
assertSame("Question", QUESTION, originalSource?.question, `query ${originalQueryId ?? "(unknown)"}`);
assertSame("Question", QUESTION, inferred.question, "crash events");

const MODE = options.mode;
const queryId = options.outputQueryId ?? `dr-resume-${Date.now()}`;
const REFERENCE_SOURCE_QUERY_ID =
  options.referenceSourceQueryId ??
  (originalSource?.libraryId === LIBRARY_ID && originalSource.question === QUESTION ? (originalQueryId ?? null) : null);
const referenceSource = REFERENCE_SOURCE_QUERY_ID != null ? getDrReportSource(REFERENCE_SOURCE_QUERY_ID) : null;
if (options.referenceSourceQueryId != null && referenceSource === null) {
  throw new Error(`Reference source query not found: ${options.referenceSourceQueryId}`);
}
if (referenceSource != null && referenceSource.libraryId !== LIBRARY_ID) {
  throw new Error(
    `Reference source ${referenceSource.id} belongs to library ${referenceSource.libraryId}, expected ${LIBRARY_ID}`,
  );
}
if (referenceSource != null && referenceSource.question !== QUESTION) {
  throw new Error(`Reference source ${referenceSource.id} was created for a different research question`);
}
if (options.draftReportPath != null) {
  if (recoveredDraft == null) {
    throw new Error("--draft-report requires at least one --draft-events file for the canonical outline and evidence");
  }
  if (referenceSource == null) {
    throw new Error("--draft-report requires --reference-source-query-id with the report's canonical reference map");
  }
  recoveredDraft = {
    ...recoveredDraft,
    state: overlayAssembledReportDraft(options.draftReportPath, recoveredDraft.state, referenceSource.references),
  };
}
if (recoveredDraft != null && originalQueryId == null) {
  throw new Error("--draft-events requires --query-id: the draft's evidence is read from that run's evidence store");
}
const draftEvidence =
  recoveredDraft != null && originalQueryId != null
    ? loadDraftEvidence(originalQueryId, recoveredDraft.evidenceIds)
    : [];

// Runs recorded since 2026-10-24 carry typed stage checkpoints: the Evaluator's own free-text
// assessment, frozen domain records and the source ledger. Prefer the latest one to rebuilding
// state from the event stream, which cannot recover the assessment text.
const stageCheckpoint = originalQueryId == null ? null : loadStageCheckpoint(originalQueryId, LIBRARY_ID);
const recovered =
  stageCheckpoint != null
    ? { statuses: stageCheckpoint.statuses, warnings: [] }
    : reconstructResearchStatuses(loadedCrashEvents.events);
const evaluationDimensions =
  stageCheckpoint?.evaluationDimensions ?? reconstructEvaluationDimensions(loadedCrashEvents.events);
const checkpointEvaluation =
  stageCheckpoint?.stage === "evaluation_done" || stageCheckpoint?.stage === "writing"
    ? stageCheckpoint.evaluation
    : null;
const recoveredEvaluator =
  stageCheckpoint != null
    ? {
        assessment: checkpointEvaluation?.overallAssessment ?? null,
        keyPaperIds: checkpointEvaluation?.keyPaperIds ?? [],
        unresolvedSourceClaims: stageCheckpoint.unresolvedClaims,
      }
    : recoverEvaluatorHandoff(loadedCrashEvents.events);

const CYAN = "\x1b[36m";
const DIM = "\x1b[2m";
const YELLOW = "\x1b[33m";
const GREEN = "\x1b[32m";
const MAGENTA = "\x1b[35m";
const RED = "\x1b[31m";
const BOLD = "\x1b[1m";
const RESET = "\x1b[0m";

console.log(`\n${BOLD}╔══════════════════════════════════════════════════════════════╗${RESET}`);
console.log(`${BOLD}║  DR Resume — ${MODE.padEnd(46)}║${RESET}`);
console.log(`${BOLD}╚══════════════════════════════════════════════════════════════╝${RESET}\n`);
console.log(`${BOLD}Crash events:${RESET} ${resolve(options.eventsPath)}`);
console.log(`${BOLD}Original query:${RESET} ${originalQueryId ?? "not available"}`);
console.log(`${BOLD}Library:${RESET} ${LIBRARY_ID}`);
console.log(`${BOLD}Question:${RESET} ${QUESTION}`);
console.log(`${BOLD}Mode:${RESET} ${MODE}`);
console.log(`${BOLD}Reference source:${RESET} ${REFERENCE_SOURCE_QUERY_ID ?? "none"}`);
console.log(
  `${BOLD}Stage checkpoint:${RESET} ${stageCheckpoint == null ? "none (state rebuilt from events)" : `${stageCheckpoint.stage}, round ${stageCheckpoint.round + 1}, ${checkpointEvaluation?.overallAssessment.length ?? 0}-char evaluator assessment, ${stageCheckpoint.domainEvidence.length} domain records`}`,
);
console.log(`${BOLD}Recovered statuses:${RESET} ${recovered.statuses.length}`);
console.log(`${BOLD}Evaluation dimensions:${RESET} ${evaluationDimensions.length} original sub-questions`);
console.log(`${BOLD}Recovered unresolved source claims:${RESET} ${recoveredEvaluator.unresolvedSourceClaims.length}`);
if (recoveredDraft != null) {
  console.log(
    `${BOLD}Recovered Writer draft:${RESET} ${recoveredDraft.state.sections.length}/${recoveredDraft.state.outline.sections.length} canonical sections, ${draftEvidence.length} evidence items`,
  );
}
for (const warning of recovered.warnings) console.log(`${YELLOW}Warning:${RESET} ${warning}`);
console.log(`${DIM}Query ID: ${queryId}${RESET}\n`);

db.insert(queries)
  .values({ id: queryId, question: QUESTION, searchMode: "deep_research", libraryId: LIBRARY_ID, status: "queued" })
  .run();

// ── Paper count ────────────────────────────────────────────
const paperCount = (
  sqlite
    .prepare("SELECT COUNT(*) as c FROM works w JOIN library_works lw ON lw.work_id = w.id WHERE lw.library_id = ?")
    .get(LIBRARY_ID) as { c: number }
).c;
const fullTextCount = (
  sqlite
    .prepare(
      "SELECT COUNT(*) as c FROM works w JOIN library_works lw ON lw.work_id = w.id WHERE lw.library_id = ? AND w.embedding_status = 'ready'",
    )
    .get(LIBRARY_ID) as { c: number }
).c;
console.log(`${GREEN}Library has ${paperCount} papers (${fullTextCount} with fulltext)${RESET}\n`);

const ac = new AbortController();
process.on("SIGINT", () => {
  console.log(`\n${YELLOW}Aborting...${RESET}`);
  ac.abort();
});

const events: Array<{ event: SseEventType; data: unknown; ts: number }> = [];
const start = Date.now();
const thinkingBuffers = new Map<string, string>();

function elapsed(): string {
  return `${((Date.now() - start) / 1000).toFixed(1)}s`;
}

function tag(agentId: string): string {
  if (agentId.startsWith("agent-r")) return `${CYAN}[${agentId}]${RESET}`;
  if (agentId === "coordinator") return `${MAGENTA}[coordinator]${RESET}`;
  if (agentId === "evaluator") return `${YELLOW}[evaluator]${RESET}`;
  if (agentId === "writer") return `${GREEN}[writer]${RESET}`;
  return `[${agentId}]`;
}

const writeSse: SseWriter = (event, data) => {
  events.push({ event, data, ts: Date.now() - start });
  const t = elapsed();

  switch (event) {
    case "dr_decomposed": {
      const d = data as { subQuestions: string[] };
      console.log(`${DIM}[${t}]${RESET} ${BOLD}Decomposed into ${d.subQuestions.length} sub-questions:${RESET}`);
      for (const sq of d.subQuestions) {
        const text = typeof sq === "string" ? sq : (sq as { subQuestion: string }).subQuestion;
        console.log(`  ${CYAN}→${RESET} ${text}`);
      }
      break;
    }
    case "dr_progress": {
      const d = data as Record<string, unknown>;
      const phase = String(d.phase ?? "");
      const round = d.round != null ? ` round=${d.round}` : "";
      const agents = d.agents != null ? ` agents=${d.agents}` : "";
      console.log(`${DIM}[${t}]${RESET} ${YELLOW}▸ ${phase}${round}${agents}${RESET}`);
      break;
    }
    case "dr_agent_text": {
      const d = data as { agentId: string; text: string };
      const buf = (thinkingBuffers.get(d.agentId) ?? "") + d.text;
      const lines = buf.split("\n");
      thinkingBuffers.set(d.agentId, lines.pop() ?? "");
      for (const line of lines) {
        if (line.trim().length > 0) {
          console.log(`${DIM}[${t}]${RESET} ${tag(d.agentId)} ${DIM}💬 ${line.slice(0, 200)}${RESET}`);
        }
      }
      break;
    }
    case "dr_agent_thinking": {
      const d = data as { agentId: string; text: string };
      const buf = (thinkingBuffers.get(`t-${d.agentId}`) ?? "") + d.text;
      const lines = buf.split("\n");
      thinkingBuffers.set(`t-${d.agentId}`, lines.pop() ?? "");
      for (const line of lines) {
        if (line.trim().length > 0) {
          console.log(`${DIM}[${t}]${RESET} ${tag(d.agentId)} ${DIM}🧠 ${line.slice(0, 200)}${RESET}`);
        }
      }
      break;
    }
    case "dr_agent_tool": {
      const d = data as { agentId: string; tool: string; detail?: string };
      const detail = d.detail != null ? ` ${DIM}${d.detail.slice(0, 150)}${RESET}` : "";
      console.log(`${DIM}[${t}]${RESET} ${tag(d.agentId)} ${BOLD}🔧 ${d.tool}${RESET}${detail}`);
      break;
    }
    case "dr_agent_start": {
      const d = data as { agentId: string; subQuestion?: string };
      const sq = d.subQuestion != null ? ` — ${d.subQuestion.slice(0, 80)}` : "";
      console.log(`${DIM}[${t}]${RESET} ${tag(d.agentId)} ${BOLD}▶ started${RESET}${sq}`);
      break;
    }
    case "dr_agent_done": {
      const d = data as { agentId: string; stats?: Record<string, unknown> };
      const stats = d.stats;
      if (stats != null) {
        const steps = stats.steps ?? "?";
        const tools = stats.toolCalls ?? "?";
        const inTok =
          typeof stats.totalInputTokens === "number" ? `${(stats.totalInputTokens / 1000).toFixed(1)}K` : "?";
        const outTok =
          typeof stats.totalOutputTokens === "number" ? `${(stats.totalOutputTokens / 1000).toFixed(1)}K` : "?";
        const dur = typeof stats.totalDurationMs === "number" ? `${(stats.totalDurationMs / 1000).toFixed(1)}s` : "?";
        const util =
          typeof stats.peakUtilization === "number" ? ` peak=${(stats.peakUtilization * 100).toFixed(0)}%` : "";
        const cached =
          typeof stats.cachedInputTokens === "number" && stats.cachedInputTokens > 0
            ? ` cache=${((stats.cachedInputTokens / (stats.totalInputTokens as number)) * 100).toFixed(0)}%`
            : "";
        const cost = typeof stats.estimatedCost === "number" ? ` ~$${(stats.estimatedCost as number).toFixed(4)}` : "";
        console.log(
          `${DIM}[${t}]${RESET} ${tag(d.agentId)} ${GREEN}✓ done${RESET} ${steps} steps, ${tools} tools, ${inTok} in + ${outTok} out, ${dur}${util}${cached}${cost}`,
        );
      } else {
        console.log(`${DIM}[${t}]${RESET} ${tag(d.agentId)} ${GREEN}✓ done${RESET}`);
      }
      break;
    }
    case "dr_evaluation": {
      const d = data as { sufficient?: boolean; gaps?: unknown[] };
      const status = d.sufficient ? `${GREEN}sufficient${RESET}` : `${RED}insufficient${RESET}`;
      const gaps = d.gaps != null ? ` (${d.gaps.length} gaps)` : "";
      console.log(`${DIM}[${t}]${RESET} ${YELLOW}📊 Evaluation: ${status}${gaps}${RESET}`);
      break;
    }
    case "dr_todo_update": {
      const d = data as { agentId: string; action: string; itemId?: string };
      const actionIcon = d.action === "plan" ? "📋" : d.action === "check" ? "✅" : "⏭️";
      const item = d.itemId != null ? ` ${d.itemId}` : "";
      console.log(`${DIM}[${t}]${RESET} ${tag(d.agentId)} ${actionIcon} todo:${d.action}${item}`);
      break;
    }
    case "dr_role_handoff": {
      const d = data as { from: string; to: string; round?: number };
      const round = d.round != null ? ` (round ${d.round})` : "";
      console.log(`${DIM}[${t}]${RESET} ${BOLD}🔄 ${d.from} → ${d.to}${round}${RESET}`);
      break;
    }
    case "dr_writing_outline": {
      const d = data as {
        thesis?: string;
        sections: Array<{ title: string; subsections?: Array<{ title: string }> }>;
      };
      console.log(`${DIM}[${t}]${RESET} ${GREEN}📝 Outline: ${d.sections.length} sections${RESET}`);
      if (d.thesis != null && d.thesis.length > 0) console.log(`  ${DIM}Thesis: ${d.thesis}${RESET}`);
      for (const s of d.sections) {
        console.log(`  ${CYAN}→${RESET} ${s.title}`);
        for (const sub of s.subsections ?? []) console.log(`    ${DIM}· ${sub.title}${RESET}`);
      }
      break;
    }
    case "dr_writing_section": {
      const d = data as { sectionIndex: number; title: string; status: string };
      const icon = d.status === "searching" ? "🔍" : d.status === "writing" ? "✍️" : "✅";
      console.log(
        `${DIM}[${t}]${RESET} ${GREEN}${icon} Section ${d.sectionIndex + 1}: ${d.title} [${d.status}]${RESET}`,
      );
      break;
    }
    case "dr_review_start": {
      console.log(`${DIM}[${t}]${RESET} ${YELLOW}📋 Independent review started${RESET}`);
      break;
    }
    case "dr_review_feedback": {
      const d = data as { scores: Record<string, number>; criticalCount: number };
      const scoreStr = Object.entries(d.scores)
        .map(([k, v]) => `${k}=${v}`)
        .join(" ");
      console.log(`${DIM}[${t}]${RESET} ${YELLOW}📋 Review: ${scoreStr}, ${d.criticalCount} critical${RESET}`);
      break;
    }
    case "dr_revision_start": {
      console.log(`${DIM}[${t}]${RESET} ${MAGENTA}🔄 Revision started${RESET}`);
      break;
    }
    case "dr_revision_done": {
      const d = data as { round: number };
      console.log(`${DIM}[${t}]${RESET} ${MAGENTA}🔄 Revision done (round ${d.round})${RESET}`);
      break;
    }
    case "dr_evidence_audit": {
      const d = data as {
        totalEvidence: number;
        coverageRatio: number;
        totalPapers: number;
        citedPapers: number;
        unmatchedCitations?: number;
      };
      const pct = (d.coverageRatio * 100).toFixed(0);
      const color = d.coverageRatio >= 0.8 ? GREEN : YELLOW;
      const unmatched =
        d.unmatchedCitations != null && d.unmatchedCitations > 0 ? ` (${d.unmatchedCitations} unmatched)` : "";
      console.log(
        `${DIM}[${t}]${RESET} ${color}📊 Evidence audit: ${d.citedPapers}/${d.totalPapers} papers, ${d.totalEvidence} evidence chunks (${pct}%)${unmatched}${RESET}`,
      );
      break;
    }
    case "progress": {
      const d = data as { level: string; message: string };
      if (d.level === "stage" || d.level === "request") {
        console.log(`${DIM}[${t}]${RESET} ${DIM}[${d.level}] ${d.message}${RESET}`);
      }
      break;
    }
    case "answer_delta": {
      const d = data as { text: string };
      process.stdout.write(d.text);
      break;
    }
    case "answer": {
      process.stdout.write("\n");
      const d = data as { text: string };
      console.log(`${DIM}[${t}]${RESET} ${GREEN}${BOLD}ANSWER received${RESET} (${d.text.length} chars)`);
      break;
    }
    case "error": {
      const d = data as { message?: string };
      console.log(`${DIM}[${t}]${RESET} ${RED}ERROR: ${d.message ?? JSON.stringify(d)}${RESET}`);
      break;
    }
    default: {
      console.log(`${DIM}[${t}]${RESET} ${DIM}${event}: ${JSON.stringify(data).slice(0, 200)}${RESET}`);
      break;
    }
  }
};

// ── Run ─────────────────────────────────────────────────────

try {
  const settings = getSettings();
  const evaluatorSelection =
    MODE === "write" ? null : selectLlm(settings, "evaluator", options.evaluatorModelId, options.evaluatorRole);
  const writerSelection =
    MODE === "eval" ? null : selectLlm(settings, "writer", options.writerModelId, options.writerRole);
  if (writerSelection != null && options.writerApiModel != null) {
    writerSelection.config = { ...writerSelection.config, model: options.writerApiModel };
    writerSelection.label += ` → API model ${options.writerApiModel}`;
  }
  if (evaluatorSelection != null) console.log(`${BOLD}Evaluator LLM:${RESET} ${evaluatorSelection.label}`);
  if (writerSelection != null) console.log(`${BOLD}Writer LLM:${RESET} ${writerSelection.label}`);
  const drConfig = settings.deepResearch;
  const candidateCache = new CandidateCache();
  const userInteraction = new UserInteractionRegistry();
  const emitDrEvent = createDrEventEmitter(queryId, writeSse);
  const progress = createProgressReporter({ sseWriter: writeSse, sseLevel: "paper" });
  const tracer = isTracingEnabled() ? createTracer(queryId) : nullTracer;
  registerUserInteraction(queryId, userInteraction);
  const evidenceRegistry = new Map<string, DrEvidenceItem>();
  for (const evidence of draftEvidence) evidenceRegistry.set(evidence.canonicalId, evidence);
  const searchLibraryCache = new Map<string, RetrieveResult[]>();
  const domainEvidenceStore = new DomainEvidenceStore();
  const restoredDomainEvidence = domainEvidenceStore.restoreReportReferences(referenceSource?.references);
  if (stageCheckpoint != null) {
    domainEvidenceStore.restoreReportReferences(stageCheckpoint.domainEvidence);
    domainEvidenceStore.activity.restore(stageCheckpoint.sourceActivity, stageCheckpoint.paperSearches);
  }
  for (const evidence of domainEvidenceStore.list()) {
    evidenceRegistry.set(evidence.canonicalId, evidence);
  }
  if (restoredDomainEvidence.total > 0) {
    console.log(
      `${GREEN}Restored ${restoredDomainEvidence.total} frozen domain snapshot(s) from the prior report ` +
        `(trials=${restoredDomainEvidence.clinicalTrials}, FDA labels=${restoredDomainEvidence.fdaLabels}, FAERS=${restoredDomainEvidence.fdaSafety}).${RESET}`,
    );
  }
  updateQueryStatus(queryId, "searching");

  const ctxBase = {
    libraryId: LIBRARY_ID,
    queryId,
    write: writeSse,
    progress,
    signal: ac.signal,
    candidateCache,
    summarizer: settings.llm.summarizer,
    emitDrEvent,
    tracer,
    evidenceRegistry,
    searchLibraryCache,
    domainEvidenceStore,
    searchScope: "all" as const,
  };

  // Write mode continues from the checkpoint's evaluation when there is one.
  let evaluation: EvaluationResult | null = MODE === "write" ? checkpointEvaluation : null;
  let unresolvedSourceClaims = recoveredEvaluator.unresolvedSourceClaims;

  // ── Phase 1: Evaluator ─────────────────────────────────
  if (MODE === "eval" || MODE === "full") {
    console.log(`\n${BOLD}═══ Phase 1: Evaluator ═══${RESET}\n`);
    emitDrEvent("dr_role_handoff", { from: "resume", to: "evaluator" });

    evaluation = await runEvaluator(
      QUESTION,
      recovered.statuses,
      evaluatorSelection!.config,
      { ...ctxBase, agentId: "evaluator" },
      drConfig,
      evaluationDimensions,
      unresolvedSourceClaims,
    );
    unresolvedSourceClaims = dedupeUnverifiedClaims(
      updateUnresolvedClaimLedger(unresolvedSourceClaims, evaluation, LIBRARY_ID),
    );

    console.log(
      `\n${YELLOW}📊 Evaluation: ${evaluation.sufficient ? "sufficient" : "insufficient"} (${evaluation.gaps.length} gaps)${RESET}`,
    );
    if (evaluation.gaps.length > 0) {
      for (const g of evaluation.gaps) {
        console.log(`  ${RED}→${RESET} ${g.subQuestion.slice(0, 80)}...`);
      }
    }

    if (MODE === "eval") {
      // Save evaluator output and exit
      mkdirSync("data", { recursive: true });
      const ts = new Date().toISOString().slice(0, 16).replace(/[T:]/g, "-");
      writeFileSync(`data/dr-resume-eval-${ts}.json`, JSON.stringify(evaluation, null, 2), "utf-8");
      writeFileSync(`data/dr-resume-events-${ts}.json`, JSON.stringify(events, null, 2), "utf-8");
      updateQueryStatus(queryId, "done");
      console.log(`\n${DIM}Evaluation saved: data/dr-resume-eval-${ts}.json${RESET}`);
      process.exit(0);
    }

    if (!evaluation.sufficient) {
      console.log(`\n${YELLOW}Evaluation insufficient — proceeding to writer anyway (resume mode)${RESET}`);
    }
  }

  // ── Phase 2: Writer ────────────────────────────────────
  console.log(`\n${BOLD}═══ Phase 2: Writer ═══${RESET}\n`);
  emitDrEvent("dr_role_handoff", { from: "evaluator", to: "writer" });

  // Build handoff
  const evalAssessment =
    evaluation?.overallAssessment ??
    recoveredEvaluator.assessment ??
    "No completed Evaluator assessment was present in the crash events. Use the recovered Researcher summaries and verify claims against the corpus before synthesis.";
  const corpus = getCorpusOverview(LIBRARY_ID);
  const years = Object.keys(corpus.byYear)
    .map(Number)
    .filter((y) => y > 0)
    .sort();

  const handoff: WriterHandoff = {
    question: QUESTION,
    ...(stageCheckpoint?.coordinatorHandoff != null && stageCheckpoint.coordinatorHandoff.length > 0
      ? { coordinatorHandoff: stageCheckpoint.coordinatorHandoff }
      : {}),
    researchSummaries: recovered.statuses.map((s) => s.summary).filter((s) => s.length > 0),
    evaluatorAssessment: evalAssessment,
    corpusOverview: {
      totalPapers: corpus.totalPapers,
      fullTextRate: corpus.totalPapers > 0 ? corpus.fullText / corpus.totalPapers : 0,
      yearRange: [years[0] ?? 0, years[years.length - 1] ?? 0],
      topJournals: corpus.topJournals.slice(0, 5).map((j) => j.journal),
    },
    domainEvidence: domainEvidenceStore.handoffIndex(),
    keyPaperIds: evaluation?.keyPaperIds ?? recoveredEvaluator.keyPaperIds,
    verifiedClaims: evaluation?.verifiedClaims,
    conflicts: evaluation?.conflicts,
    unresolvedSourceClaims,
  };

  const writerResult = await runWriter(
    QUESTION,
    handoff,
    writerSelection!.config,
    { ...ctxBase, agentId: "writer" },
    drConfig,
    ac.signal,
    recoveredDraft?.state,
  );

  // ── Save ───────────────────────────────────────────────
  const fullAnswer = writerResult.text;
  updateQueryAnswer(queryId, fullAnswer, writerResult.references);
  addQueryDuration(queryId, (Date.now() - start) / 1000);
  completeDrQuery(queryId, sumAgentCost(queryId));

  const totalElapsed = elapsed();
  console.log(`\n${BOLD}══════════════════════════════════════════════════════════════${RESET}`);
  console.log(`${BOLD}  DR RESUME COMPLETE — ${totalElapsed}${RESET}`);
  console.log(`${BOLD}══════════════════════════════════════════════════════════════${RESET}\n`);

  // Stats
  const wordCount = (() => {
    const cjk = fullAnswer.match(/[一-鿿㐀-䶿぀-ゟ゠-ヿ가-힯]/g);
    const cjkCount = cjk?.length ?? 0;
    const nonCjk = fullAnswer.replace(/[一-鿿㐀-䶿぀-ゟ゠-ヿ가-힯]/g, " ");
    const latinWords = nonCjk.split(/\s+/).filter((w) => w.length > 0).length;
    return cjkCount + latinWords;
  })();
  const sectionCount = (fullAnswer.match(/^## /gm) ?? []).length;
  const citations = fullAnswer.match(/\[\d+\]/g);
  const uniqueCitations = citations != null ? new Set(citations).size : 0;

  console.log(`  ${BOLD}Answer:${RESET} ${fullAnswer.length} chars, ${wordCount} words`);
  console.log(`  ${BOLD}Sections:${RESET} ${sectionCount}`);
  console.log(`  ${BOLD}Citations:${RESET} ${uniqueCitations} unique`);

  mkdirSync("data", { recursive: true });
  const ts = new Date().toISOString().slice(0, 16).replace(/[T:]/g, "-");
  writeFileSync("data/last-dr-report.md", fullAnswer, "utf-8");
  writeFileSync(`data/dr-resume-report-${ts}.md`, fullAnswer, "utf-8");
  writeFileSync(`data/dr-resume-events-${ts}.json`, JSON.stringify(events, null, 2), "utf-8");
  console.log(`\n  ${DIM}Report: data/last-dr-report.md + data/dr-resume-report-${ts}.md${RESET}`);
  console.log(`  ${DIM}Events: data/dr-resume-events-${ts}.json${RESET}`);
} catch (err) {
  console.error(`\n  ${RED}${BOLD}CRASHED after ${elapsed()}: ${(err as Error).message}${RESET}`);
  console.error((err as Error).stack);
  setQueryError(queryId, (err as Error).message);
  mkdirSync("data", { recursive: true });
  const crashTs = new Date().toISOString().slice(0, 16).replace(/[T:]/g, "-");
  writeFileSync(`data/dr-resume-crash-${crashTs}.json`, JSON.stringify(events, null, 2), "utf-8");
  console.error(`  ${DIM}Crash events: data/dr-resume-crash-${crashTs}.json${RESET}`);
  process.exit(1);
}
