import { useState } from "react";
import { useTranslation } from "react-i18next";
import { AlertCircle, ChevronDown, ChevronRight } from "lucide-react";
import type { DrTimelineEvent, useDrStore } from "@/stores/drStore";
import { Button, cn } from "@/components/ui";
import { readText, stringifyCompact } from "./shared";

export function Checkpoint({
  interaction,
  onRespond,
}: {
  interaction: NonNullable<ReturnType<typeof useDrStore.getState>["pendingInteraction"]>;
  onRespond: (option: string, freeText?: string) => void;
}) {
  const { t } = useTranslation();
  const [freeText, setFreeText] = useState("");
  return (
    <div className="sticky top-0 z-10 mb-4 rounded-lg border border-warn/40 bg-warn-soft p-4 shadow-card animate-rise">
      <div className="mb-2 flex items-center gap-2">
        <AlertCircle size={16} className="text-warn" />
        <span className="text-sm font-semibold text-ink">{interaction.header ?? t("dr.decisionPoint")}</span>
      </div>
      <p className="text-sm leading-relaxed text-ink-2">{interaction.question}</p>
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
            <span>{option.label}</span>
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
}

export function TimelineEvent({
  event,
  expanded,
  toggle,
}: {
  event: DrTimelineEvent;
  expanded: boolean;
  toggle: () => void;
}) {
  const { t } = useTranslation();
  const summary = summarizeEvent(event);
  const tone = eventTone(summary.kind);
  return (
    <div className="group relative flex gap-3 pb-4 pl-6">
      <span className="absolute left-[7px] top-2 h-full w-px bg-line group-last:hidden" aria-hidden="true" />
      <span
        className={cn("absolute left-1 top-1.5 h-2 w-2 rounded-full ring-4 ring-surface", tone.dot)}
        aria-hidden="true"
      />
      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 items-center gap-2">
          <span
            className={cn(
              "inline-flex h-5 shrink-0 items-center rounded px-1.5 font-mono text-[10px] font-medium",
              tone.pill,
            )}
          >
            {summary.kind}
          </span>
          <span className="min-w-0 flex-1 truncate text-sm text-ink">{summary.title}</span>
          <span className="shrink-0 font-mono text-[10px] text-faint">#{event.seq}</span>
        </div>
        {summary.detail != null && (
          <Button
            variant="ghost"
            size="xs"
            icon={expanded ? ChevronDown : ChevronRight}
            onClick={toggle}
            className="mt-0.5 -ml-2 text-faint"
          >
            {t("dr.details")}
          </Button>
        )}
        {expanded && summary.detail != null && (
          <pre className="mt-1 max-h-72 overflow-auto rounded-md border border-line bg-paper p-3 font-mono text-[11px] leading-relaxed text-ink-2 whitespace-pre-wrap break-words">
            {summary.detail}
          </pre>
        )}
      </div>
    </div>
  );
}

export function summarizeEvent(event: DrTimelineEvent): { kind: string; title: string; detail: string | null } {
  const data = event.data;
  switch (event.type) {
    case "dr_progress":
      return { kind: "progress", title: String(data.phase ?? "progress"), detail: stringifyCompact(data) };
    case "dr_agent_status":
      return {
        kind: "agent",
        title: [data.agentId, data.status, data.tool].filter(Boolean).join(" · "),
        detail: stringifyCompact(data),
      };
    case "dr_agent_tool":
      return { kind: "tool", title: String(data.tool ?? data.name ?? "tool call"), detail: stringifyCompact(data) };
    case "dr_agent_thinking":
      return {
        kind: "thinking",
        title: readText(data).slice(0, 120) || "thinking",
        detail: readText(data) || stringifyCompact(data),
      };
    case "dr_agent_text":
      return {
        kind: "text",
        title: readText(data).slice(0, 120) || "agent text",
        detail: readText(data) || stringifyCompact(data),
      };
    case "dr_ask_user":
      return {
        kind: "ask",
        title: String(data.question ?? data.header ?? "User checkpoint"),
        detail: stringifyCompact(data),
      };
    case "dr_writing_section":
      return {
        kind: "write",
        title: `${data.title ?? "section"} · ${data.status ?? ""}`,
        detail: stringifyCompact(data),
      };
    case "dr_writing_facts":
      return { kind: "facts", title: "Writing facts assembled", detail: stringifyCompact(data) };
    case "dr_evidence_audit":
      return { kind: "audit", title: "Evidence audit", detail: stringifyCompact(data) };
    case "answer_delta":
      return { kind: "report", title: "Report text updated", detail: readText(data).slice(0, 1000) };
    default:
      return {
        kind: event.type.replace(/^dr_/, ""),
        title: String(data.title ?? data.phase ?? event.type),
        detail: stringifyCompact(data),
      };
  }
}

export function eventTone(kind: string): { pill: string; dot: string } {
  if (kind === "agent") return { pill: "bg-accent-soft text-accent-ink", dot: "bg-accent" };
  if (kind === "tool") return { pill: "bg-struct-soft text-struct", dot: "bg-struct" };
  if (kind === "write" || kind === "report" || kind === "facts") return { pill: "bg-ok-soft text-ok", dot: "bg-ok" };
  if (kind === "ask") return { pill: "bg-warn-soft text-warn", dot: "bg-warn" };
  if (kind === "audit" || kind === "evaluation" || kind === "review_feedback")
    return { pill: "bg-struct-soft text-struct", dot: "bg-struct" };
  if (kind === "critical_error") return { pill: "bg-danger-soft text-danger", dot: "bg-danger" };
  return { pill: "bg-surface-2 text-ink-2", dot: "bg-line-strong" };
}
