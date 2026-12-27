import { memo, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { AlertCircle } from "lucide-react";
import { useShallow } from "zustand/react/shallow";
import { useDrStore, type DrPendingInteraction, type DrTimelineEvent } from "@/Stores/DrStore";
import { cn } from "@/Components/Ui";
import { DatabaseRecordView } from "@/Components/DatabaseRecordView";
import { asRecord } from "@/Lib/Records";
import { messageText } from "@/Lib/I18n/Message";
import { useFindReveal, useFindSurface, type FindSegment } from "@/Features/Find/Context";
import { blocks as textBlocks } from "@/Features/Find/Match";
import { AgentCard, ClampedText, agentFindSegments } from "./AgentCard";
import { EvaluationDetails } from "./EvaluationDetails";
import { buildTimeline, readConflicts, type TimelineBlock } from "./TimelineModel";
import { RESEARCH_PLAN_CHECKPOINT, RESEARCH_PLAN_OPTIONS } from "@/Types/ResearchPlan";

export const Checkpoint = memo(function Checkpoint({
  interaction,
  onRespond,
}: {
  interaction: DrPendingInteraction;
  onRespond: (option: string, freeText?: string) => void;
}) {
  const { t } = useTranslation();
  const [freeText, setFreeText] = useState("");
  const wording = askUserWording(
    {
      header: interaction.header ?? null,
      question: messageText(interaction.question),
      checkpoint: interaction.checkpoint,
      subQuestions: interaction.subQuestions,
    },
    t,
  );
  const plan = interaction.checkpoint === RESEARCH_PLAN_CHECKPOINT;
  return (
    <div className="sticky top-0 z-10 mb-4 rounded-lg border border-warn/40 bg-warn-soft p-4 shadow-card animate-rise">
      <div className="mb-2 flex items-center gap-2">
        <AlertCircle size={16} className="text-warn" />
        <span className="text-sm font-semibold text-ink">{wording.header}</span>
      </div>
      <p className="whitespace-pre-line text-sm leading-relaxed text-ink-2">{wording.question}</p>
      <textarea
        value={freeText}
        onChange={(event) => setFreeText(event.target.value)}
        placeholder={t("dr.freeTextPlaceholder")}
        rows={2}
        className="mt-3 w-full resize-y rounded-md border border-line bg-surface px-2.5 py-1.5 text-xs text-ink outline-none focus:border-warn focus:ring-2 focus:ring-warn/20"
      />
      <div className="mt-3 flex flex-wrap gap-2">
        {interaction.options.map((option, index) => (
          <button
            key={index}
            type="button"
            onClick={() => onRespond(option.label, freeText.trim().length > 0 ? freeText.trim() : undefined)}
            title={option.description}
            className={cn(
              "flex flex-col items-start rounded-md px-3 py-1.5 text-left text-xs font-medium transition-colors",
              index === 0
                ? "bg-warn text-paper hover:brightness-95"
                : "border border-warn/40 bg-surface text-warn hover:bg-warn-soft",
            )}
          >
            {/* The answer names the label the run sent; only the plan's own options are reworded. */}
            <span>{plan ? planOptionLabel(option.label, t) : option.label}</span>
            {option.description != null && (
              <span className={cn("mt-0.5 text-[10px] font-normal", index === 0 ? "text-paper/80" : "text-muted")}>
                {option.description}
              </span>
            )}
          </button>
        ))}
      </div>
    </div>
  );
});

/**
 * A question the run asks, worded for the page: the plan checkpoint in the page's language (the run
 * sends it in English, for the CLI), any other question as the run sent it.
 */
function askUserWording(
  ask: { header: string | null; question: string; checkpoint: string | null; subQuestions: readonly string[] },
  t: TFunction,
): { header: string; question: string } {
  if (ask.checkpoint !== RESEARCH_PLAN_CHECKPOINT)
    return { header: ask.header ?? t("dr.decisionPoint"), question: ask.question };
  const list = ask.subQuestions.map((item, index) => `${index + 1}. ${item}`);
  return {
    header: t("dr.planCheckpointTitle"),
    question: [t("dr.planCheckpointQuestion", { count: ask.subQuestions.length }), ...list].join("\n"),
  };
}

function planOptionLabel(label: string, t: TFunction): string {
  if (label === RESEARCH_PLAN_OPTIONS.proceed) return t("dr.planProceed");
  if (label === RESEARCH_PLAN_OPTIONS.modify) return t("dr.planModify");
  return label;
}

/** A dr_ask_user event's wording, as its milestone shows it. */
function askUserEventWording(data: Record<string, unknown>, t: TFunction): { header: string; question: string } {
  return askUserWording(
    {
      header: typeof data.header === "string" ? data.header : null,
      question: String(data.question ?? ""),
      checkpoint: typeof data.checkpoint === "string" ? data.checkpoint : null,
      subQuestions: listOf(data.subQuestions).filter((item): item is string => typeof item === "string"),
    },
    t,
  );
}

/** The run grouped for reading: stages, run-level milestones, and one card per agent run. */
export const RunTimeline = memo(function RunTimeline({
  blocks,
  unattributedNotes,
  finished,
}: {
  /** `buildTimeline` of the run: the page counts its agent cards too. */
  blocks: TimelineBlock[];
  unattributedNotes: number;
  finished: boolean;
}) {
  const { t } = useTranslation();
  const root = useRef<HTMLDivElement>(null);
  useFindSurface(
    { id: "dr-timeline", order: 0, root, segments: () => blocks.flatMap((block) => timelineFindSegments(block, t)) },
    [blocks, t],
  );
  return (
    <div ref={root}>
      {unattributedNotes > 0 && (
        <p className="mb-4 rounded-md border border-line bg-surface-2 px-3 py-2 text-xs leading-relaxed text-muted">
          {t("drTimeline.unattributed", { count: unattributedNotes })}
        </p>
      )}
      {blocks.map((block) => {
        if (block.kind === "stage") {
          return <StageDivider key={block.key} phase={block.phase} data={block.data} round={block.round} />;
        }
        if (block.kind === "milestone") return <Milestone key={block.key} blockKey={block.key} event={block.event} />;
        return <AgentCard key={block.key} run={block.run} finished={finished} />;
      })}
    </div>
  );
});

/**
 * Store-connected timeline body so streaming agent notes update only this subtree and the single
 * active `AgentCard`, without re-rendering `DrPage`.
 */
export function ConnectedRunTimeline() {
  const { timeline, notes, unattributedNotes, done } = useDrStore(
    useShallow((s) => ({
      timeline: s.timeline,
      notes: s.notes,
      unattributedNotes: s.unattributedNotes,
      done: s.done,
    })),
  );
  const prevBlocksRef = useRef<readonly TimelineBlock[] | undefined>(undefined);
  const blocks = useMemo(() => buildTimeline(timeline, notes, prevBlocksRef.current), [timeline, notes]);
  useEffect(() => {
    prevBlocksRef.current = blocks;
  }, [blocks]);
  return <RunTimeline blocks={blocks} unattributedNotes={unattributedNotes} finished={done} />;
}

/** What page find searches in a timeline block: an agent run's steps, a milestone's title and readable body. */
function timelineFindSegments(block: TimelineBlock, t: TFunction): FindSegment[] {
  if (block.kind === "agent") return agentFindSegments(block.run, t);
  if (block.kind === "stage") return [];
  const title: FindSegment = { key: `${block.key}/title`, text: describeMilestone(block.event, t).title, path: [] };
  const body = milestoneBodyText(block.event, t);
  return body == null ? [title] : [title, { key: `${block.key}/body`, text: body, path: [block.key] }];
}

/** The text a milestone's body shows, for the bodies that are prose; records (JSON) are not searched. */
function milestoneBodyText(event: DrTimelineEvent, t: TFunction): string | null {
  const data = event.data;
  if (event.type === "dr_decomposed") {
    return textBlocks(...listOf(data.subQuestions).filter((item): item is string => typeof item === "string"));
  }
  if (event.type === "dr_ask_user") return askUserEventWording(data, t).question;
  if (event.type === "dr_writing_outline") {
    const thesis = typeof data.thesis === "string" ? [data.thesis] : [];
    return textBlocks(
      ...thesis,
      ...listOf(data.sections).flatMap((item) => {
        const section = asRecord(item);
        const subs = listOf(section.subsections).flatMap((subItem) => {
          const sub = asRecord(subItem);
          return [String(sub.title ?? ""), String(sub.direction ?? "")];
        });
        return [String(section.title ?? ""), String(section.direction ?? ""), ...subs];
      }),
    );
  }
  const phaseText =
    event.type === "dr_progress" &&
    (data.phase === "writing_abstract_done" || data.phase === "writing_availability_done") &&
    typeof data.text === "string";
  return phaseText ? String(data.text) : null;
}

const StageDivider = memo(function StageDivider({
  phase,
  data,
  round,
}: {
  phase: string;
  data: Record<string, unknown>;
  round: number | null;
}) {
  const { t } = useTranslation();
  return (
    <div className="mb-2.5 mt-6 flex items-center gap-3 first:mt-0">
      <span className="shrink-0 text-xs font-semibold text-ink">{stageLabel(phase, data, round, t)}</span>
      <span className="h-px flex-1 bg-line" aria-hidden="true" />
    </div>
  );
});

function stageLabel(phase: string, data: Record<string, unknown>, round: number | null, t: TFunction): string {
  if (phase === "coordinator_warmup") return t("drTimeline.stageWarmup");
  if (phase === "researching") return t("drTimeline.stageResearching", { round: data.round, count: data.agents });
  if (phase === "evaluating") {
    return round != null ? t("drTimeline.stageEvaluating", { round }) : t("drTimeline.stageEvaluatingNoRound");
  }
  if (phase === "re_decomposing") return t("drTimeline.stageReDecomposing");
  if (phase === "writing") return t("drTimeline.stageWriting");
  if (phase === "reviewing") return t("drTimeline.stageReviewing");
  if (phase === "revising") return t("drTimeline.stageRevising");
  const stage = String(data.stage ?? "");
  const key = RESUMED_STAGE_KEYS[stage];
  return t("drTimeline.stageResumed", { stage: key != null ? t(key, { round: data.round }) : stage });
}

/** The saved stage a resumed run picked up from (the orchestrator's checkpoint stages). */
const RESUMED_STAGE_KEYS: Partial<Record<string, string>> = {
  research_in_progress: "drTimeline.resumedResearching",
  research_done: "drTimeline.resumedResearchDone",
  evaluation_done: "drTimeline.resumedEvaluationDone",
  writing: "drTimeline.resumedWriting",
  reviewing: "drTimeline.resumedDraftDone",
  revising: "drTimeline.resumedReviewDone",
  final_availability: "drTimeline.resumedRevisionDone",
  final_abstract: "drTimeline.resumedAvailabilityDone",
  assembly: "drTimeline.resumedAbstractDone",
};

type Tone = "neutral" | "ok" | "warn" | "danger" | "struct";

const DOT: Record<Tone, string> = {
  neutral: "bg-line-strong",
  ok: "bg-ok",
  warn: "bg-warn",
  danger: "bg-danger",
  struct: "bg-struct",
};

const Milestone = memo(function Milestone({ blockKey, event }: { blockKey: string; event: DrTimelineEvent }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  useFindReveal(
    (target) => target.path[0] === blockKey,
    () => setOpen(true),
  );
  const { title, tone, body } = describeMilestone(event, t);
  return (
    <div className="mb-2 flex gap-2.5 px-1 py-1">
      <span className={cn("mt-1.5 h-2 w-2 shrink-0 rounded-full", DOT[tone])} aria-hidden="true" />
      <div className="min-w-0 flex-1">
        {body == null ? (
          <p data-find-key={`${blockKey}/title`} className="break-words text-sm text-ink">
            {title}
          </p>
        ) : (
          <details open={open} onToggle={(toggle) => setOpen(toggle.currentTarget.open)}>
            <summary data-find-key={`${blockKey}/title`} className="cursor-pointer break-words text-sm text-ink">
              {title}
            </summary>
            {/* Mounted only while open: a body may look papers up, and a closed one costs nothing. */}
            {open && (
              <div data-find-key={`${blockKey}/body`} className="mt-1.5 text-xs">
                {body}
              </div>
            )}
          </details>
        )}
      </div>
    </div>
  );
});

/** Every field of an event, laid out as a record; the transport's seq/replay markers left out. */
function RecordBody({ data }: { data: Record<string, unknown> }) {
  const sections = Object.entries(data)
    .filter(([key]) => key !== "seq" && key !== "replay")
    .map(([key, value]) => ({ id: key, title: key, text: JSON.stringify(value) }));
  return sections.length > 0 ? <DatabaseRecordView sections={sections} /> : null;
}

function listOf(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function describeMilestone(event: DrTimelineEvent, t: TFunction): { title: string; tone: Tone; body: ReactNode } {
  const data = event.data;
  const record = <RecordBody data={data} />;
  switch (event.type) {
    case "dr_library_created":
      return {
        title: t("drTimeline.libraryCreated", { name: data.displayName ?? data.libraryId }),
        tone: "neutral",
        body: null,
      };
    case "dr_decomposed": {
      const questions = listOf(data.subQuestions).filter((item): item is string => typeof item === "string");
      return {
        title: t(data.revisedByUser === true ? "drTimeline.decomposedRevised" : "drTimeline.decomposed", {
          count: questions.length,
        }),
        tone: "neutral",
        body: (
          <ol className="list-decimal space-y-1 pl-5 leading-relaxed text-ink-2">
            {questions.map((question, index) => (
              <li key={index} className="break-words">
                {question}
              </li>
            ))}
          </ol>
        ),
      };
    }
    case "dr_ask_user": {
      const wording = askUserEventWording(data, t);
      return {
        title: wording.header,
        tone: "warn",
        body: <p className="whitespace-pre-wrap break-words leading-relaxed text-ink-2">{wording.question}</p>,
      };
    }
    case "dr_evaluation": {
      const gaps = listOf(data.gaps).filter((item): item is string => typeof item === "string");
      const conflicts = readConflicts(data.conflicts);
      return {
        title:
          data.sufficient === true
            ? t("drTimeline.evaluationSufficient", { conflicts: data.conflictCount ?? conflicts.length })
            : t("drTimeline.evaluationInsufficient", {
                gaps: gaps.length,
                conflicts: data.conflictCount ?? conflicts.length,
              }),
        tone: "struct",
        body: gaps.length > 0 || conflicts.length > 0 ? <EvaluationDetails gaps={gaps} conflicts={conflicts} /> : null,
      };
    }
    case "dr_writing_outline": {
      const thesis = typeof data.thesis === "string" && data.thesis.trim().length > 0 ? data.thesis.trim() : null;
      const sections = listOf(data.sections).map((item) => {
        const section = asRecord(item);
        const subsections = listOf(section.subsections).map((subItem) => {
          const sub = asRecord(subItem);
          return { title: String(sub.title ?? ""), direction: String(sub.direction ?? "") };
        });
        return {
          title: String(section.title ?? ""),
          direction: String(section.direction ?? ""),
          subsections,
        };
      });
      return {
        title: t(data.final === true ? "drTimeline.finalOutline" : "drTimeline.outline", { count: sections.length }),
        tone: data.final === true ? "ok" : "neutral",
        body: (
          <div className="space-y-2">
            {thesis != null && <p className="leading-relaxed text-ink-2">{thesis}</p>}
            <ol className="list-decimal space-y-1.5 pl-5 leading-relaxed">
              {sections.map((section, index) => (
                <li key={index} className="break-words">
                  <span className="font-medium text-ink">{section.title}</span>
                  {section.direction.length > 0 && <span className="block text-muted">{section.direction}</span>}
                  {section.subsections.length > 0 && (
                    <ul className="mt-1 list-disc space-y-1 pl-4">
                      {section.subsections.map((sub, subIndex) => (
                        <li key={subIndex} className="break-words">
                          <span className="font-medium text-ink-2">{sub.title}</span>
                          {sub.direction.length > 0 && <span className="block text-muted">{sub.direction}</span>}
                        </li>
                      ))}
                    </ul>
                  )}
                </li>
              ))}
            </ol>
          </div>
        ),
      };
    }
    case "dr_review_feedback":
      return {
        title: t("drTimeline.reviewFeedback", { count: listOf(data.issues).length }),
        tone: "struct",
        body: record,
      };
    case "dr_revision_done":
      return { title: t("drTimeline.revisionDone"), tone: "ok", body: null };
    case "dr_writing_facts":
      return {
        title: t("drTimeline.writingFacts", { count: listOf(data.references).length }),
        tone: "ok",
        body: record,
      };
    case "dr_evidence_audit":
      return {
        title: t("drTimeline.evidenceAudit", { cited: data.citedPapers ?? 0, total: data.totalPapers ?? 0 }),
        tone: "struct",
        body: record,
      };
    case "dr_critical_error":
      return { title: t("drTimeline.criticalError", { message: data.message ?? "" }), tone: "danger", body: record };
    case "dr_progress":
      return describePhase(data, t, record);
    default:
      return { title: event.type, tone: "neutral", body: record };
  }
}

function describePhase(
  data: Record<string, unknown>,
  t: TFunction,
  record: ReactNode,
): { title: string; tone: Tone; body: ReactNode } {
  const text =
    typeof data.text === "string" ? <ClampedText text={data.text} className="leading-relaxed text-ink-2" /> : null;
  if (data.phase === "recalling_co_cited") {
    return { title: t("drTimeline.recallRunning", { count: data.considered ?? 0 }), tone: "neutral", body: null };
  }
  if (data.phase === "co_cited_recalled") {
    const count = typeof data.ingested === "number" ? data.ingested : 0;
    return {
      title: count > 0 ? t("drTimeline.recallDone", { count }) : t("drTimeline.recallNone"),
      tone: count > 0 ? "ok" : "neutral",
      body: record,
    };
  }
  if (data.phase === "writing_boxes") return { title: t("drTimeline.boxesRunning"), tone: "neutral", body: null };
  if (data.phase === "writing_boxes_done") {
    const count = typeof data.insertedCount === "number" ? data.insertedCount : 0;
    return {
      title: count > 0 ? t("drTimeline.boxesDone", { count }) : t("drTimeline.boxesNone"),
      tone: "ok",
      body: null,
    };
  }
  if (data.phase === "writing_abstract") return { title: t("drTimeline.abstractRunning"), tone: "neutral", body: null };
  if (data.phase === "writing_abstract_done") return { title: t("drTimeline.abstractDone"), tone: "ok", body: text };
  // A resumed run keeps what its writer had already finished.
  if (data.phase === "writing_sections_restored") {
    return {
      title: t("drTimeline.sectionsRestored", { count: data.sectionCount ?? 0, total: data.totalSectionCount ?? 0 }),
      tone: "neutral",
      body: null,
    };
  }
  if (data.phase === "writing_abstract_restored")
    return { title: t("drTimeline.abstractRestored"), tone: "neutral", body: null };
  if (data.phase === "writing_availability_done")
    return { title: t("drTimeline.availabilityDone"), tone: "ok", body: text };
  if (data.phase === "revision_dispositions") {
    return {
      title: t("drTimeline.dispositions", { count: listOf(data.dispositions).length }),
      tone: "struct",
      body: record,
    };
  }
  if (data.phase === "revision_discarded")
    return { title: t("drTimeline.revisionDiscarded"), tone: "warn", body: record };
  const extra = Object.keys(data).some((key) => key !== "phase" && key !== "seq" && key !== "replay");
  return { title: String(data.phase ?? "dr_progress"), tone: "neutral", body: extra ? record : null };
}
