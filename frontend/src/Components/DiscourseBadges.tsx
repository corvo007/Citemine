/**
 * frontend/src/Components/DiscourseBadges.tsx — UI components for scientific
 * discourse visualization: Left-border accent, Standardized IMRAD Macro Section,
 * Dominant Badge, Interactive Drawer Legend, and Sentence-Level Pastel Highlights.
 */

import { useState, useEffect, useMemo, type ReactNode } from "react";
import {
  type DiscourseBadgeGroup,
  type MacroSection,
  BADGE_META_MAP,
  labelIdToBadgeGroup,
  maskToBadgeGroups,
  DISCOURSE_LABELS,
  DISCOURSE_CONFIDENCE_THRESHOLD,
} from "@/Lib/Api/Types";
import { cn } from "@/Components/Ui";

export function getRoleBorderClass(dominantRole?: string | null): string {
  if (!dominantRole) return "";

  const labelId = DISCOURSE_LABELS.indexOf(dominantRole as (typeof DISCOURSE_LABELS)[number]);
  if (labelId < 0) return "";

  const group = labelIdToBadgeGroup(labelId);
  switch (group) {
    case "gap":
      return "border-l-[3.5px] border-l-amber-500";
    case "limitation":
      return "border-l-[3.5px] border-l-rose-500";
    case "data":
      return "border-l-[3.5px] border-l-emerald-500";
    case "protocol":
      return "border-l-[3.5px] border-l-indigo-500";
    case "future":
      return "border-l-[3.5px] border-l-purple-500";
    default:
      return "";
  }
}

const MACRO_SECTION_CONFIG: Record<
  MacroSection,
  { label: string; toneClass: string } | null
> = {
  introduction: {
    label: "引言 · Introduction",
    toneClass: "bg-sky-50 text-sky-700 border-sky-200 dark:bg-sky-950/40 dark:text-sky-300 dark:border-sky-800",
  },
  methods: {
    label: "方法 · Methods",
    toneClass: "bg-indigo-50 text-indigo-700 border-indigo-200 dark:bg-indigo-950/40 dark:text-indigo-300 dark:border-indigo-800",
  },
  results: {
    label: "结果 · Results",
    toneClass: "bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800",
  },
  discussion: {
    label: "讨论 · Discussion",
    toneClass: "bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800",
  },
  conclusion: {
    label: "结论 · Conclusion",
    toneClass: "bg-purple-50 text-purple-700 border-purple-200 dark:bg-purple-950/40 dark:text-purple-300 dark:border-purple-800",
  },
  other: null,
};

export function MacroSectionBadge({
  macroSection,
  rawSection,
  findKey,
}: {
  macroSection?: string | null;
  rawSection?: string | null;
  findKey?: string;
}) {
  const config =
    macroSection && macroSection in MACRO_SECTION_CONFIG
      ? MACRO_SECTION_CONFIG[macroSection as MacroSection]
      : null;

  if (config) {
    return (
      <span
        data-find-key={findKey}
        title={rawSection ? `原始提取标题: ${rawSection}` : config.label}
        className={cn(
          "ml-auto inline-flex items-center rounded border px-1.5 py-0.5 font-mono text-[10px] font-medium leading-none shrink-0 transition-colors",
          config.toneClass,
        )}
      >
        {config.label}
      </span>
    );
  }

  if (rawSection) {
    return (
      <span
        data-find-key={findKey}
        className="ml-auto min-w-0 max-w-[30%] truncate text-[10px] text-faint"
        title={rawSection}
      >
        {rawSection}
      </span>
    );
  }

  return null;
}

export function DominantDiscourseBadge({
  dominantRole,
  discourseMask,
}: {
  dominantRole?: string | null;
  discourseMask?: number | null;
}) {
  const activeGroups = useMemo(() => {
    if (discourseMask == null || discourseMask === 0) return [];
    return maskToBadgeGroups(discourseMask);
  }, [discourseMask]);

  if (activeGroups.length === 0) return null;

  const primaryGroup = activeGroups[0];
  if (!primaryGroup) return null;
  const primaryMeta = BADGE_META_MAP[primaryGroup];
  const extraCount = activeGroups.length - 1;

  const extraTitles = activeGroups
    .slice(1)
    .map((g) => BADGE_META_MAP[g].labelZh)
    .join("、");

  const badgeStyles: Record<DiscourseBadgeGroup, string> = {
    gap: "bg-amber-100 text-amber-800 border-amber-300 dark:bg-amber-950/50 dark:text-amber-200 dark:border-amber-800",
    limitation: "bg-rose-100 text-rose-800 border-rose-300 dark:bg-rose-950/50 dark:text-rose-200 dark:border-rose-800",
    data: "bg-emerald-100 text-emerald-800 border-emerald-300 dark:bg-emerald-950/50 dark:text-emerald-200 dark:border-emerald-800",
    protocol: "bg-indigo-100 text-indigo-800 border-indigo-300 dark:bg-indigo-950/50 dark:text-indigo-200 dark:border-indigo-800",
    future: "bg-purple-100 text-purple-800 border-purple-300 dark:bg-purple-950/50 dark:text-purple-200 dark:border-purple-800",
    neutral: "bg-surface-2 text-muted border-line",
  };

  return (
    <span className="inline-flex items-center gap-1 shrink-0">
      <span
        title={primaryMeta.labelEn}
        className={cn(
          "inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] font-medium leading-none shadow-xs",
          badgeStyles[primaryGroup],
        )}
      >
        <span>{primaryMeta.icon}</span>
        <span>{primaryMeta.labelZh}</span>
      </span>

      {extraCount > 0 && (
        <span
          title={`同时包含: ${extraTitles}`}
          className="inline-flex items-center rounded border border-line bg-surface-2 px-1 py-0.5 font-mono text-[9px] font-semibold text-muted"
        >
          +{extraCount}
        </span>
      )}
    </span>
  );
}

export interface DiscourseSpanItem {
  sentenceIdx: number;
  charStart: number;
  charEnd: number;
  labelId: number;
  label: string;
  badgeGroup: DiscourseBadgeGroup;
  confidence: number;
  quintile: number;
}

export function useDiscourseSpans(id: string | null | undefined): {
  spans: DiscourseSpanItem[];
  loading: boolean;
} {
  const [spans, setSpans] = useState<DiscourseSpanItem[]>([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!id) {
      setSpans([]);
      return;
    }

    let cancelled = false;
    setLoading(true);

    fetch(`/api/discourse/spans/${encodeURIComponent(id)}`)
      .then((res) => (res.ok ? res.json() : { spans: [] }))
      .then((data) => {
        if (!cancelled) {
          setSpans(Array.isArray(data.spans) ? data.spans : []);
          setLoading(false);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setSpans([]);
          setLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [id]);

  return { spans, loading };
}

export function DiscourseLegend({
  spans,
  activeFilter,
  onSelectFilter,
}: {
  spans: DiscourseSpanItem[];
  activeFilter: DiscourseBadgeGroup | null;
  onSelectFilter: (group: DiscourseBadgeGroup | null) => void;
}) {
  const groupCounts = useMemo(() => {
    const map = new Map<DiscourseBadgeGroup, number>();
    for (const s of spans) {
      if (s.confidence < DISCOURSE_CONFIDENCE_THRESHOLD) continue;
      if (s.badgeGroup === "neutral") continue;
      map.set(s.badgeGroup, (map.get(s.badgeGroup) ?? 0) + 1);
    }
    return map;
  }, [spans]);

  const totalConfident = useMemo(() => {
    return spans.filter(
      (s) => s.confidence >= DISCOURSE_CONFIDENCE_THRESHOLD && s.badgeGroup !== "neutral",
    ).length;
  }, [spans]);

  if (groupCounts.size === 0) return null;

  const groups = (["gap", "limitation", "data", "protocol", "future"] as const).filter(
    (g) => (groupCounts.get(g) ?? 0) > 0,
  );

  return (
    <div className="mb-3 flex flex-wrap items-center gap-1.5 rounded-md border border-line bg-surface-2 p-1.5 text-[11px]">
      <span className="font-medium text-muted mr-1">修辞图例:</span>

      <button
        type="button"
        onClick={() => onSelectFilter(null)}
        className={cn(
          "inline-flex items-center gap-1 rounded px-2 py-0.5 text-[10px] font-medium transition-colors",
          activeFilter === null
            ? "bg-ink text-paper font-semibold shadow-xs"
            : "bg-surface text-ink-2 hover:bg-surface-3",
        )}
      >
        全部 ({totalConfident})
      </button>

      {groups.map((group) => {
        const count = groupCounts.get(group) ?? 0;
        const meta = BADGE_META_MAP[group];
        const isActive = activeFilter === group;

        return (
          <button
            key={group}
            type="button"
            onClick={() => onSelectFilter(isActive ? null : group)}
            className={cn(
              "inline-flex items-center gap-1 rounded border px-2 py-0.5 text-[10px] font-medium transition-all shadow-xs",
              isActive
                ? "ring-2 ring-accent border-transparent scale-105 font-bold"
                : "border-line bg-surface hover:bg-surface-3 opacity-90",
            )}
          >
            <span>{meta.icon}</span>
            <span>{meta.labelZh}</span>
            <span className="font-mono text-[9px] text-muted">({count})</span>
          </button>
        );
      })}
    </div>
  );
}

export function DiscourseHighlightedPassage({
  text,
  spans,
  activeFilter,
}: {
  text: string;
  spans: DiscourseSpanItem[];
  activeFilter: DiscourseBadgeGroup | null;
}) {
  if (spans.length === 0) {
    return <p className="text-sm leading-relaxed text-ink whitespace-pre-wrap">{text}</p>;
  }

  // Segment the text into non-overlapping spans
  const sortedSpans = [...spans].sort((a, b) => a.charStart - b.charStart);
  const elements: ReactNode[] = [];
  let cursor = 0;

  const HIGHLIGHT_STYLES: Record<DiscourseBadgeGroup, string> = {
    gap: "bg-amber-400/20 text-amber-950 dark:bg-amber-500/25 dark:text-amber-100 border-b-2 border-amber-500/40",
    limitation: "bg-rose-400/20 text-rose-950 dark:bg-rose-500/25 dark:text-rose-100 border-b-2 border-rose-500/40",
    data: "bg-emerald-400/20 text-emerald-950 dark:bg-emerald-500/25 dark:text-emerald-100 border-b-2 border-emerald-500/40",
    protocol: "bg-indigo-400/20 text-indigo-950 dark:bg-indigo-500/25 dark:text-indigo-100 border-b-2 border-indigo-500/40",
    future: "bg-purple-400/20 text-purple-950 dark:bg-purple-500/25 dark:text-purple-100 border-b-2 border-purple-500/40",
    neutral: "",
  };

  sortedSpans.forEach((span, i) => {
    // Gap before span
    if (span.charStart > cursor) {
      elements.push(
        <span key={`gap-${cursor}`}>{text.slice(cursor, span.charStart)}</span>,
      );
    }

    const spanText = text.slice(span.charStart, span.charEnd);
    const meta = BADGE_META_MAP[span.badgeGroup];
    const isConfident = span.confidence >= DISCOURSE_CONFIDENCE_THRESHOLD;
    const isFunctional = span.badgeGroup !== "neutral" && isConfident;

    const isFiltered = activeFilter !== null && span.badgeGroup !== activeFilter;
    const isHighlighted = isFunctional && (activeFilter === null || span.badgeGroup === activeFilter);

    if (!isFunctional) {
      elements.push(
        <span
          key={`span-${i}`}
          className={cn(isFiltered && activeFilter !== null && "opacity-40")}
        >
          {spanText}
        </span>,
      );
    } else {
      const styleClass = isHighlighted ? HIGHLIGHT_STYLES[span.badgeGroup] : "";

      elements.push(
        <mark
          key={`span-${i}`}
          title={`[${meta.icon} ${meta.labelZh} · ${span.label}] 置信度 ${(span.confidence * 100).toFixed(0)}%`}
          className={cn(
            "rounded-xs px-0.5 transition-all bg-transparent",
            styleClass,
            isFiltered && "opacity-40",
          )}
        >
          {spanText}
        </mark>,
      );
    }

    cursor = Math.max(cursor, span.charEnd);
  });

  if (cursor < text.length) {
    elements.push(<span key={`end-${cursor}`}>{text.slice(cursor)}</span>);
  }

  return <div className="text-sm leading-relaxed text-ink whitespace-pre-wrap">{elements}</div>;
}
