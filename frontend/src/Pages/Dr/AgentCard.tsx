import { memo, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { Virtuoso, type VirtuosoHandle } from "react-virtuoso";
import { Check, ChevronDown, ChevronRight, ListTodo, Plus, SkipForward } from "lucide-react";
import { Badge, cn } from "@/Components/Ui";
import { CollapsedMarkdown } from "@/Components/CollapsedMarkdown";
import { DatabaseRecordView } from "@/Components/DatabaseRecordView";
import { ExpansionScope, LazyDetails } from "@/Components/LazyDetails";
import { expansionPath, useExpansionPath, useExpansionState } from "@/Lib/ExpansionState";
import { useFindReveal, type FindSegment } from "@/Features/Find/Context";
import { BLOCK_BREAK, blocks, markdownPlainText } from "@/Features/Find/Match";
import { scrollRowIntoView } from "@/Features/Find/Virtual";
import { formatProgressDetail } from "@/Lib/Progress";
import { providerWaitingMessage } from "@/Lib/Errors";
import { messageText } from "@/Lib/I18n/Message";
import { asRecord } from "@/Lib/Records";
import type { DrAgentNote } from "@/Stores/DrStore";
import { agentRole, parseToolArgs, summarizeToolCall, type AgentRun, type AgentStep } from "./TimelineModel";
import { dispositionsItemIssueIds, REVIEW_DIMENSIONS } from "@/Types/ReviewPlan";
import { formatCost, formatMs } from "./RunFormat";
import { withoutWriterFences } from "@backend/Lib/Report/WriterFences";

const ROLE_KEYS = {
  coordinator: "drTimeline.roleCoordinator",
  researcher: "drTimeline.roleResearcher",
  evaluator: "drTimeline.roleEvaluator",
  outline: "drTimeline.roleOutline",
  writer: "drTimeline.roleWriter",
  chapterLead: "drTimeline.roleChapterLead",
  reviewer: "drTimeline.roleReviewer",
  revision: "drTimeline.roleRevision",
} as const;

const REVIEW_DIMENSION_KEYS: Record<string, string> = {
  D1: "drTimeline.reviewD1",
  D2: "drTimeline.reviewD2",
  D3: "drTimeline.reviewD3",
  D4: "drTimeline.reviewD4",
  D5: "drTimeline.reviewD5",
};

type RunStatus = "running" | "done" | "failed" | "stopped";

/** One agent's run: who it is, what it was asked, how it ended, and every step it took. */
export const AgentCard = memo(function AgentCard({ run, finished }: { run: AgentRun; finished: boolean }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const [scrollParent, setScrollParent] = useState<HTMLElement>();
  const stepsRef = useRef<VirtuosoHandle>(null);
  // Page find: a match in one of this run's steps opens the card and scrolls the step in.
  useFindReveal(
    (target) => target.path[0] === run.key && target.path.length > 1,
    (target) => {
      setOpen(true);
      const index = run.steps.findIndex((step) => step.key === target.path[1]);
      if (index >= 0) scrollRowIntoView(stepsRef, index, target);
    },
  );
  useLayoutEffect(() => {
    let parent = ref.current?.parentElement;
    while (parent != null && !/auto|scroll/u.test(getComputedStyle(parent).overflowY)) parent = parent.parentElement;
    setScrollParent(parent ?? undefined);
  }, []);
  const status: RunStatus =
    run.done != null ? "done" : run.failure != null ? "failed" : finished || run.interrupted ? "stopped" : "running";
  const { role, ordinal } = agentRole(run.agentId);
  const label = role === "other" ? run.agentId : t(ROLE_KEYS[role], { n: ordinal });
  const subtitle = run.subQuestion ?? run.sectionTitle;
  const latest = status === "running" ? run.steps.at(-1) : undefined;
  const Chevron = open ? ChevronDown : ChevronRight;
  return (
    <ExpansionScope id={run.key}>
      <div ref={ref} className="mb-2 rounded-lg border border-line bg-surface">
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen((value) => !value)}
          className="flex w-full items-start gap-2 rounded-lg px-3 py-2.5 text-left transition-colors hover:bg-surface-2/60"
        >
          <Chevron size={14} className="mt-0.5 shrink-0 text-faint" />
          <span className="block min-w-0 flex-1">
            <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span className="text-sm font-medium text-ink">{label}</span>
              {role !== "other" && <span className="font-mono text-[10px] text-faint">{run.agentId}</span>}
              <StatusBadge status={status} />
              {run.done != null && <RunMeta done={run.done} />}
            </span>
            {subtitle != null && subtitle.length > 0 && (
              <span
                data-find-key={expansionPath(run.key, "subtitle")}
                className="mt-1 block break-words text-xs leading-relaxed text-ink-2"
              >
                {subtitle}
              </span>
            )}
            {run.failure != null && run.failure.length > 0 && (
              <span className="mt-1 block whitespace-pre-line break-words text-xs leading-relaxed text-danger">
                {run.failure}
              </span>
            )}
            {run.toolCounts.length > 0 && (
              <span className="mt-1.5 flex flex-wrap gap-1">
                {run.toolCounts.map(([tool, count]) => (
                  <Badge key={tool} tone="outline" mono>
                    {tool} ×{count}
                  </Badge>
                ))}
              </span>
            )}
          </span>
        </button>
        {!open && latest != null && (
          <div className="border-t border-line px-3 py-1.5 pl-9">
            <StepView agentId={run.agentId} step={latest} compact />
          </div>
        )}
        {open && (
          <div className="border-t border-line px-3 py-2.5 pl-9">
            {run.steps.length === 0 ? (
              <p className="text-xs text-faint">{t("drTimeline.noSteps")}</p>
            ) : (
              scrollParent != null && (
                <Virtuoso
                  ref={stepsRef}
                  data={run.steps}
                  customScrollParent={scrollParent}
                  defaultItemHeight={84}
                  computeItemKey={(_index, step) => step.key}
                  itemContent={(_index, step) => (
                    <ExpansionScope id={step.key}>
                      <div className="py-1.5" data-testid="agent-step">
                        <StepView agentId={run.agentId} step={step} compact={false} />
                      </div>
                    </ExpansionScope>
                  )}
                />
              )
            )}
          </div>
        )}
      </div>
    </ExpansionScope>
  );
});

function StatusBadge({ status }: { status: RunStatus }) {
  const { t } = useTranslation();
  if (status === "done") return <Badge tone="ok">{t("drTimeline.statusDone")}</Badge>;
  if (status === "failed") return <Badge tone="danger">{t("drTimeline.statusFailed")}</Badge>;
  if (status === "stopped") return <Badge tone="neutral">{t("drTimeline.statusStopped")}</Badge>;
  return (
    <Badge tone="accent">
      <span className="mr-0.5 inline-block h-1.5 w-1.5 rounded-full bg-accent animate-pulse-dot" />
      {t("drTimeline.statusRunning")}
    </Badge>
  );
}

function RunMeta({ done }: { done: Record<string, unknown> }) {
  const { t } = useTranslation();
  const stats = asRecord(done.stats);
  const parts: string[] = [];
  if (typeof stats.steps === "number") parts.push(t("drTimeline.steps", { count: stats.steps }));
  if (typeof stats.totalDurationMs === "number") parts.push(formatMs(stats.totalDurationMs));
  if (typeof stats.estimatedCost === "number") parts.push(formatCost(stats.estimatedCost));
  if (typeof done.papersIngested === "number")
    parts.push(t("drTimeline.papersIngested", { count: done.papersIngested }));
  if (parts.length === 0) return null;
  return <span className="ml-auto font-mono text-[10px] text-faint">{parts.join(" · ")}</span>;
}

/** A step in full, or (compact) as the one-line "what it is doing now" under a running card. */
function StepView({ agentId, step, compact }: { agentId: string; step: AgentStep; compact: boolean }) {
  if (step.kind === "note") return <NoteView note={step.note} compact={compact} />;
  if (step.kind === "tool") return <ToolView step={step} compact={compact} />;
  if (step.kind === "todo") return <TodoView agentId={agentId} data={step.data} compact={compact} />;
  if (step.kind === "waiting") return <WaitingView data={step.data} />;
  return <DraftView title={step.title} text={step.text} compact={compact} />;
}

/** The agent waited for its model service: why, and when it tried again. */
function WaitingView({ data }: { data: Record<string, unknown> }) {
  useTranslation(); // worded again when the language changes
  const path = useExpansionPath();
  return (
    <div data-find-key={`${path}/waiting`} className="break-words text-xs text-warn">
      {messageText(providerWaitingMessage(data))}
    </div>
  );
}

function NoteView({ note, compact }: { note: DrAgentNote; compact: boolean }) {
  const { t } = useTranslation();
  const text = noteText(note);
  if (note.kind === "thinking") {
    if (compact) return <p className="line-clamp-1 text-xs italic text-faint">{text}</p>;
    return (
      <LazyDetails
        id="thinking"
        className="group text-xs"
        summary={
          <span className="text-faint hover:text-muted">{t("drTimeline.thinking", { count: text.length })}</span>
        }
      >
        {() => <p className="mt-1 whitespace-pre-wrap break-words leading-relaxed text-muted">{text}</p>}
      </LazyDetails>
    );
  }
  // An agent writes its prose and handoffs in Markdown: shown rendered, as the research notes show them.
  if (compact) {
    return (
      <p className="line-clamp-1 text-xs text-ink-2">{markdownPlainText(text).replaceAll(BLOCK_BREAK, " ").trim()}</p>
    );
  }
  return <ProseNote text={text} summary={note.summary} />;
}

function ProseNote({ text, summary }: { text: string; summary: boolean }) {
  const { t } = useTranslation();
  const [full, setFull, key] = useExpansionState("text");
  return (
    <div className="text-[13px] leading-relaxed text-ink-2">
      {summary && (
        <Badge tone="outline" className="mb-1">
          {t("drTimeline.handoffNote")}
        </Badge>
      )}
      <CollapsedMarkdown findKey={key} text={text} full={full} onToggle={() => setFull((value) => !value)} />
    </div>
  );
}

type ToolStep = Extract<AgentStep, { kind: "tool" }>;

/** A tool call as its card line shows it: what was asked, and its latest progress. */
function describeToolCall(step: ToolStep, t: TFunction) {
  const args = step.detail != null ? parseToolArgs(step.detail) : null;
  const summary = args != null ? summarizeToolCall(step.tool, args) : null;
  const text =
    summary == null
      ? // Arguments the model sent that do not parse: show them as sent.
        (step.detail ?? "")
      : summary.kind === "text"
        ? summary.text
        : t(summary.kind === "batch" ? "drTimeline.batch" : "drTimeline.candidates", { count: summary.count });
  // An ingest's count says what it achieved; the embedding line that follows it does not replace it.
  const last = step.progress.at(-1);
  const count = step.progress.findLast((line) => line.code === "papers_ingested");
  const shown = count != null && count !== last ? [count, last] : [last];
  const lines = shown.flatMap((line) => (line == null ? [] : [formatProgressDetail(line)]));
  const progress = lines.length > 0 ? lines.join(" · ") : undefined;
  return { args, text, progress };
}

function ToolView({ step, compact }: { step: ToolStep; compact: boolean }) {
  const { t } = useTranslation();
  const path = useExpansionPath();
  const { args, text: summaryText, progress } = describeToolCall(step, t);
  return (
    <div className="text-xs">
      <div className="flex min-w-0 items-start gap-2">
        <Badge tone="struct" mono className="shrink-0">
          {step.tool}
        </Badge>
        <span
          data-find-key={compact ? undefined : `${path}/summary`}
          className={cn("min-w-0 flex-1 break-words leading-5 text-ink-2", compact && "line-clamp-1")}
        >
          {summaryText}
          {progress != null && <span className="ml-1.5 text-faint">{progress}</span>}
        </span>
      </div>
      {!compact && args != null && (
        <LazyDetails
          id="arguments"
          className="mt-1 pl-1"
          summary={<span className="text-faint hover:text-muted">{t("drTimeline.arguments")}</span>}
        >
          {() => (
            <pre className="mt-1 overflow-x-auto whitespace-pre-wrap break-words rounded-md border border-line bg-paper p-2.5 font-mono text-[11px] leading-relaxed text-ink-2">
              {JSON.stringify(args, null, 2)}
            </pre>
          )}
        </LazyDetails>
      )}
    </div>
  );
}

interface TodoItemView {
  id: string;
  description: string;
  status: string;
  output: Record<string, unknown> | null;
}

function readTodoItem(value: unknown): TodoItemView {
  const record = asRecord(value);
  return {
    id: typeof record.id === "string" ? record.id : "",
    description: typeof record.description === "string" ? record.description : "",
    status: typeof record.status === "string" ? record.status : "",
    output: record.output != null && typeof record.output === "object" ? asRecord(record.output) : null,
  };
}

/** A plan event's whole list. */
function readTodoItems(value: unknown): TodoItemView[] {
  return Array.isArray(value) ? value.map(readTodoItem) : [];
}

/**
 * An item as the page words it: the reviewer's and the revision's fixed items (code-written English,
 * see `@/Types/ReviewPlan`) in the page's language, any item an agent wrote as it wrote it.
 */
function todoDescription(agentId: string, item: TodoItemView, t: TFunction): string {
  const role = agentRole(agentId).role;
  if (role === "reviewer") {
    const dimension = REVIEW_DIMENSIONS.find((entry) => entry.id === item.id && entry.description === item.description);
    const key = dimension != null ? REVIEW_DIMENSION_KEYS[dimension.id] : undefined;
    if (key != null) return t(key);
  }
  if (role === "revision") {
    const ids = dispositionsItemIssueIds(item);
    if (ids != null) return t("drTimeline.dispositionsItem", { ids });
  }
  return item.description;
}

/** The item a check or skip event changed; null when the event carries none. */
function readChangedItem(data: Record<string, unknown>): TodoItemView | null {
  return data.item != null ? readTodoItem(data.item) : null;
}

/** What a checked-off item found: coordinators write one `finding`, researchers a `keyFindings` list. */
function readFindings(output: Record<string, unknown> | null): string[] {
  if (output == null) return [];
  if (typeof output.finding === "string") return [output.finding];
  if (!Array.isArray(output.keyFindings)) return [];
  return output.keyFindings.flatMap((entry): string[] => {
    if (typeof entry === "string") return [entry];
    const finding = asRecord(entry).finding;
    return typeof finding === "string" ? [finding] : [];
  });
}

/** A todo update: the plan as it was laid out, or the item just checked off with what it found. */
/** How a todo update reads: what was done to which item. */
function todoVerb(data: Record<string, unknown>, t: TFunction): string {
  return t(
    data.action === "skip" ? "drTimeline.skipped" : data.action === "check" ? "drTimeline.checked" : "drTimeline.added",
  );
}

function TodoView({ agentId, data, compact }: { agentId: string; data: Record<string, unknown>; compact: boolean }) {
  const { t } = useTranslation();
  const path = useExpansionPath();
  if (data.action === "plan") {
    const items = readTodoItems(data.items);
    return (
      <div className="text-xs">
        <div className="flex items-center gap-1.5 text-ink">
          <ListTodo size={13} className="text-accent" />
          {t("drTimeline.plan", { count: items.length })}
        </div>
        {!compact && (
          <ol data-find-key={`${path}/plan`} className="mt-1 list-decimal space-y-0.5 pl-8 text-ink-2">
            {items.map((item) => (
              <li key={item.id} className="break-words">
                {todoDescription(agentId, item, t)}
              </li>
            ))}
          </ol>
        )}
      </div>
    );
  }
  const item = readChangedItem(data);
  const skipped = data.action === "skip";
  const Icon = skipped ? SkipForward : data.action === "check" ? Check : Plus;
  const verb = todoVerb(data, t);
  const findings = readFindings(item?.output ?? null);
  return (
    <div className="text-xs">
      <div className={cn("flex items-start gap-1.5", skipped ? "text-muted" : "text-ink")}>
        <Icon size={13} className={cn("mt-0.5 shrink-0", skipped ? "text-faint" : "text-ok")} />
        <span
          data-find-key={compact ? undefined : `${path}/item`}
          className={cn("min-w-0 break-words", compact && "line-clamp-1")}
        >
          <span className="font-medium">{verb}</span> {item != null ? todoDescription(agentId, item, t) : null}
        </span>
      </div>
      {!compact && findings.length === 1 && (
        <ClampedText text={findings[0] ?? ""} className="mt-1 pl-5 leading-relaxed text-ink-2" />
      )}
      {!compact && findings.length > 1 && (
        <ul className="mt-1 list-disc space-y-1 pl-9 leading-relaxed text-ink-2">
          {findings.map((finding, index) => (
            <li key={index}>
              <ClampedText text={finding} expansionId={`finding-${index}`} />
            </li>
          ))}
        </ul>
      )}
      {!compact && item?.output != null && (
        <LazyDetails
          id="output"
          className="mt-1 pl-5"
          summary={<span className="text-faint hover:text-muted">{t("drTimeline.output")}</span>}
        >
          {() => (
            <div className="mt-1.5">
              <DatabaseRecordView
                sections={Object.entries(item.output ?? {}).map(([key, value]) => ({
                  id: key,
                  title: key,
                  text: JSON.stringify(value),
                }))}
              />
            </div>
          )}
        </LazyDetails>
      )}
    </div>
  );
}

function DraftView({ title, text, compact }: { title: string; text: string; compact: boolean }) {
  const { t } = useTranslation();
  const label = t("drTimeline.draft", { count: text.length });
  if (compact) return <p className="text-xs text-ink-2">{label}</p>;
  return (
    <LazyDetails
      id="draft"
      className="text-xs"
      summary={
        <span className="text-ink">
          {label} <span className="text-muted">{title}</span>
        </span>
      }
    >
      {() => <p className="mt-1 whitespace-pre-wrap break-words leading-relaxed text-ink-2">{text}</p>}
    </LazyDetails>
  );
}

/** A note as it reads: a writer's prose and handoff without the fences its parser needs. */
function noteText(note: DrAgentNote): string {
  return note.kind === "text" ? withoutWriterFences(note.text) : note.text.trim();
}

/** Pre-wrapped text, clamped to four lines, with a toggle only when the clamp actually hides something. */
export function ClampedText({
  text,
  className,
  expansionId = "text",
}: {
  text: string;
  className?: string;
  expansionId?: string;
}) {
  const { t } = useTranslation();
  const [full, setFull, key] = useExpansionState(expansionId);
  const [clipped, setClipped] = useState(false);
  const ref = useRef<HTMLParagraphElement>(null);
  // Whether four lines hold the text depends on the width it is laid out at, not on its length.
  useLayoutEffect(() => {
    const el = ref.current;
    if (el == null || full) return;
    const measure = () => setClipped(el.scrollHeight > el.clientHeight + 1);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [text, full]);
  return (
    <div className={className}>
      <p ref={ref} data-find-key={key} className={cn("whitespace-pre-wrap break-words", !full && "line-clamp-4")}>
        {text}
      </p>
      {(clipped || full) && (
        <button
          type="button"
          onClick={() => setFull((value) => !value)}
          className="mt-0.5 text-[11px] text-accent hover:underline"
        >
          {t(full ? "drTimeline.showLess" : "drTimeline.showMore")}
        </button>
      )}
    </div>
  );
}

/**
 * What page find searches in one agent run, rendered or not: its sub-question and each step's text,
 * under the keys its views render them with (`/run/step/part`, the step's disclosure keys).
 */
export function agentFindSegments(run: AgentRun, t: TFunction): FindSegment[] {
  const subtitle = run.subQuestion ?? run.sectionTitle;
  const header: FindSegment[] =
    subtitle != null && subtitle.length > 0
      ? [{ key: expansionPath(run.key, "subtitle"), text: subtitle, path: [] }]
      : [];
  return [
    ...header,
    ...run.steps.flatMap((step) => {
      const at = (part: string, text: string): FindSegment => ({
        key: expansionPath(run.key, step.key, part),
        text,
        path: [run.key, step.key],
      });
      if (step.kind === "note") {
        const text = noteText(step.note);
        return [step.note.kind === "thinking" ? at("thinking", text) : at("text", markdownPlainText(text))];
      }
      if (step.kind === "draft") return [at("draft", step.text)];
      if (step.kind === "waiting") return [at("waiting", messageText(providerWaitingMessage(step.data)))];
      if (step.kind === "tool") {
        const { args, text, progress } = describeToolCall(step, t);
        return [
          at("summary", `${text}${progress ?? ""}`),
          ...(args != null ? [at("arguments", JSON.stringify(args, null, 2))] : []),
        ];
      }
      if (step.data.action === "plan") {
        return [
          at("plan", blocks(...readTodoItems(step.data.items).map((item) => todoDescription(run.agentId, item, t)))),
        ];
      }
      const item = readChangedItem(step.data);
      const findings = readFindings(item?.output ?? null);
      return [
        at("item", `${todoVerb(step.data, t)} ${item != null ? todoDescription(run.agentId, item, t) : ""}`),
        ...(findings.length === 1
          ? [at("text", findings[0] ?? "")]
          : findings.map((finding, index) => at(`finding-${index}`, finding))),
      ];
    }),
  ];
}
