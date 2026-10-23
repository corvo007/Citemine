import { useState } from "react";
import { useTranslation } from "react-i18next";
import { AlertCircle, ChevronDown, ChevronRight } from "lucide-react";
import type { DrTimelineEvent, useDrStore } from "@/stores/drStore";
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
    <div className="sticky top-0 z-10 mb-3 rounded-md border-2 border-amber-300 bg-amber-50 p-4 shadow-sm">
      <div className="mb-2 flex items-center gap-2">
        <AlertCircle size={16} className="text-amber-600" />
        <span className="text-sm font-semibold text-amber-900">{interaction.header ?? t("dr.decisionPoint")}</span>
      </div>
      <p className="text-sm leading-relaxed text-slate-700">{interaction.question}</p>
      <textarea
        value={freeText}
        onChange={(event) => setFreeText(event.target.value)}
        placeholder={t("dr.freeTextPlaceholder")}
        rows={2}
        className="mt-3 w-full resize-y rounded-md border border-amber-200 bg-white px-2 py-1.5 text-xs outline-none focus:border-amber-400 focus:ring-2 focus:ring-amber-100"
      />
      <div className="mt-3 flex flex-wrap gap-2">
        {interaction.options.map((option, index) => (
          <button
            key={index}
            type="button"
            onClick={() => onRespond(option.label, freeText.trim().length > 0 ? freeText.trim() : undefined)}
            title={option.description}
            className={`flex flex-col items-start rounded-md px-3 py-1.5 text-left text-xs font-medium ${
              index === 0
                ? "bg-amber-600 text-white hover:bg-amber-700"
                : "border border-amber-300 text-amber-700 hover:bg-amber-100"
            }`}
          >
            <span>{option.label}</span>
            {option.description != null && (
              <span className={`mt-0.5 text-[10px] font-normal ${index === 0 ? "text-amber-100" : "text-amber-600"}`}>
                {option.description}
              </span>
            )}
          </button>
        ))}
      </div>
    </div>
  );
}

export function TimelineEvent({ event, expanded, toggle }: { event: DrTimelineEvent; expanded: boolean; toggle: () => void }) {
  const { t } = useTranslation();
  const summary = summarizeEvent(event);
  return (
    <div className="flex gap-3 border-l border-slate-200 py-2 pl-4">
      <div className="w-10 shrink-0 text-right font-mono text-[10px] text-slate-400">#{event.seq}</div>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <span className={`rounded-md px-1.5 py-0.5 text-[10px] font-medium ${eventPill(summary.kind)}`}>
            {summary.kind}
          </span>
          <span className="min-w-0 flex-1 truncate text-sm text-slate-800">{summary.title}</span>
        </div>
        {summary.detail != null && (
          <button
            type="button"
            onClick={toggle}
            className="mt-1 flex items-center gap-0.5 text-[10px] text-slate-400 hover:text-slate-600"
          >
            {expanded ? <ChevronDown size={11} /> : <ChevronRight size={11} />}
            {t("dr.details")}
          </button>
        )}
        {expanded && summary.detail != null && (
          <pre className="mt-1 max-h-64 overflow-auto rounded-md border border-slate-200 bg-slate-50 p-2 text-[11px] leading-relaxed text-slate-600">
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

export function eventPill(kind: string): string {
  if (kind === "agent") return "bg-violet-100 text-violet-700";
  if (kind === "tool") return "bg-blue-100 text-blue-700";
  if (kind === "write" || kind === "report") return "bg-emerald-100 text-emerald-700";
  if (kind === "ask") return "bg-amber-100 text-amber-700";
  if (kind === "audit") return "bg-teal-100 text-teal-700";
  return "bg-slate-100 text-slate-600";
}
