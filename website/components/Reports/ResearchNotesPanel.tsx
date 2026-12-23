"use client";

import { ChevronDown, ChevronUp } from "lucide-react";
import { useState } from "react";
import { cn } from "@/lib/cn";
import { parseReportBlocks, renderInlineWithCitations } from "./MarkdownBlocks";
import type {
  ReportReference,
  ResearchNoteRole,
  ReviewIssueImpact,
  ReviewIssueStatus,
  SampleResearchNote,
  SampleReviewIssue,
} from "./Types";

const ROLE_META: Record<
  ResearchNoteRole,
  { zh: string; en: string; badgeClass: string }
> = {
  coordinator: {
    zh: "协调者",
    en: "Coordinator",
    badgeClass: "bg-cm-accent-soft text-cm-accent-ink",
  },
  researcher: {
    zh: "研究员",
    en: "Researcher",
    badgeClass: "bg-emerald-500/12 text-emerald-800 dark:text-emerald-300",
  },
  evaluator: {
    zh: "评估者",
    en: "Evaluator",
    badgeClass: "bg-amber-500/15 text-amber-900 dark:text-amber-300",
  },
  reviewer: {
    zh: "审稿人",
    en: "Reviewer",
    badgeClass: "bg-purple-500/12 text-purple-900 dark:text-purple-300",
  },
};

const STATUS_META: Record<
  ReviewIssueStatus,
  { zh: string; en: string; badgeClass: string }
> = {
  revised: {
    zh: "已修改",
    en: "Revised",
    badgeClass: "bg-emerald-500/12 text-emerald-800 dark:text-emerald-300",
  },
  accepted: {
    zh: "已采纳",
    en: "Accepted",
    badgeClass: "bg-cm-accent-soft text-cm-accent-ink",
  },
  deferred: {
    zh: "已采纳 · 待后续轮次",
    en: "Accepted · deferred",
    badgeClass: "bg-amber-500/15 text-amber-900 dark:text-amber-300",
  },
  rejected: {
    zh: "未采纳",
    en: "Rejected",
    badgeClass: "bg-fd-muted text-fd-muted-foreground",
  },
  advisory: {
    zh: "建议 · 未进入修订",
    en: "Advisory",
    badgeClass: "border border-fd-border text-fd-muted-foreground",
  },
};

const IMPACT_LABEL: Record<ReviewIssueImpact, { zh: string; en: string }> = {
  critical: { zh: "严重", en: "Critical" },
  major: { zh: "重要", en: "Major" },
  minor: { zh: "次要", en: "Minor" },
};

function localizedNoteTitle(note: SampleResearchNote, isZh: boolean): string {
  if (note.role === "coordinator") {
    return isZh ? "领域摸底与问题拆解" : "Field survey & decomposition";
  }
  if (note.role === "evaluator") {
    const r = note.round ?? 1;
    return isZh ? `第 ${r} 轮证据评估` : `Round ${r} evidence evaluation`;
  }
  if (note.role === "reviewer") {
    return isZh ? "独立审稿总评" : "Independent reviewer verdict";
  }
  return note.title;
}

function previewLines(markdown: string): string {
  const plain = markdown
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith("#") && !l.startsWith("|"))
    .slice(0, 4)
    .join(" ");
  return plain.length > 320 ? `${plain.slice(0, 320)}…` : plain;
}

export function ResearchNotesList({
  lang,
  notes,
  refMap,
  activeRefNum,
  onSelectCitation,
}: {
  lang: string;
  notes: SampleResearchNote[];
  refMap: Map<number, ReportReference>;
  activeRefNum: number | null;
  onSelectCitation: (refNum: number, anchor: HTMLButtonElement) => void;
}) {
  const isZh = lang === "zh";
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set(notes[0] ? [notes[0].id] : []));

  const toggle = (id: string) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  };

  return (
    <div className="space-y-4">
      <p className="max-w-[74ch] text-sm leading-relaxed text-fd-muted-foreground">
        {isZh
          ? `本次 Deep Research 共沉淀 ${notes.length} 份阶段交接研究笔记：涵盖协调者的领域摸底与问题拆解、各轮研究员的子问题深挖、评估者的证据缺口裁决与独立审稿总评。展开任意卡片可查阅完整过程，点击 [数字] 可核对对应文献出处。`
          : `This Deep Research run produced ${notes.length} stage handoff notes covering the coordinator's field survey, parallel researchers' sub-question findings, round-by-round evidence gap evaluations, and the independent reviewer's verdict. Expand any card to inspect the full reasoning, and click [number] badges to verify sources.`}
      </p>

      <div className="space-y-3.5">
        {notes.map((note) => {
          const isOpen = expanded.has(note.id);
          const meta = ROLE_META[note.role];
          const body = isZh ? note.bodyMarkdown : (note.bodyMarkdownEn ?? note.bodyMarkdown);
          const charCount = body === note.bodyMarkdown ? note.charCount : body.length;
          const blocks = isOpen ? parseReportBlocks(body) : [];
          return (
            <article
              key={note.id}
              className="rounded-xl border border-fd-border bg-fd-card p-5 transition-colors"
            >
              <header className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={cn(
                        "inline-flex items-center rounded-md px-2 py-0.5 text-[11px] font-semibold",
                        meta.badgeClass,
                      )}
                    >
                      {isZh ? meta.zh : meta.en}
                    </span>
                    {note.round != null && note.role === "researcher" && (
                      <span className="rounded-md border border-fd-border px-1.5 py-0.5 font-mono text-[10px] text-fd-muted-foreground">
                        {isZh ? `第 ${note.round} 轮` : `Round ${note.round}`}
                      </span>
                    )}
                    <span className="font-mono text-[11px] text-fd-muted-foreground tabular-nums">
                      {isZh ? `${charCount.toLocaleString()} 字` : `${charCount.toLocaleString()} chars`}
                    </span>
                  </div>
                  <h3 className="mt-2 text-[15px] leading-snug font-semibold text-fd-foreground">
                    {localizedNoteTitle(note, isZh)}
                  </h3>
                </div>

                <button
                  type="button"
                  onClick={() => toggle(note.id)}
                  className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-md border border-fd-border bg-fd-background px-2.5 py-1 text-xs font-medium text-fd-foreground transition-colors hover:bg-fd-muted"
                >
                  <span>{isOpen ? (isZh ? "收起" : "Collapse") : isZh ? "展开全文" : "Read full note"}</span>
                  {isOpen ? <ChevronUp aria-hidden className="size-3.5" /> : <ChevronDown aria-hidden className="size-3.5" />}
                </button>
              </header>

              {!isOpen ? (
                <p className="mt-3 text-sm leading-relaxed text-fd-muted-foreground">
                  {previewLines(body)}
                </p>
              ) : (
                <div className="mt-4 space-y-3.5 border-t border-fd-border pt-4 text-sm leading-relaxed text-fd-foreground/90">
                  {blocks.map((block, bIdx) => {
                    const key = `${note.id}-${bIdx}`;
                    if (block.type === "heading") {
                      return (
                        <h4 key={key} className="pt-2 text-[14.5px] font-semibold text-fd-foreground">
                          {block.text}
                        </h4>
                      );
                    }
                    if (block.type === "paragraph") {
                      return (
                        <p key={key}>
                          {renderInlineWithCitations(block.text, refMap, activeRefNum, onSelectCitation, key)}
                        </p>
                      );
                    }
                    if (block.type === "list") {
                      return (
                        <ul key={key} className="list-disc space-y-1.5 pl-5">
                          {block.items.map((item, iIdx) => (
                            <li key={`${key}-${iIdx}`}>
                              {renderInlineWithCitations(item, refMap, activeRefNum, onSelectCitation, `${key}-${iIdx}`)}
                            </li>
                          ))}
                        </ul>
                      );
                    }
                    if (block.type === "callout") {
                      return (
                        <aside key={key} className="rounded-lg border border-fd-border bg-fd-muted/45 px-4 py-3 text-xs">
                          {block.lines.map((line, lIdx) => (
                            <p key={`${key}-l-${lIdx}`}>
                              {renderInlineWithCitations(line, refMap, activeRefNum, onSelectCitation, `${key}-l-${lIdx}`)}
                            </p>
                          ))}
                        </aside>
                      );
                    }
                    if (block.type === "table") {
                      return (
                        <div key={key} className="overflow-x-auto rounded-lg border border-fd-border">
                          <table className="w-full min-w-[480px] border-collapse text-left text-xs">
                            <thead>
                              <tr className="border-b border-fd-border bg-fd-muted/55">
                                {block.headers.map((h, hIdx) => (
                                  <th key={`${key}-h-${hIdx}`} className="px-3 py-2 font-semibold text-fd-foreground">
                                    {h}
                                  </th>
                                ))}
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-fd-border">
                              {block.rows.map((row, rIdx) => (
                                <tr key={`${key}-r-${rIdx}`} className="align-top">
                                  {row.map((cell, cIdx) => (
                                    <td key={`${key}-r-${rIdx}-c-${cIdx}`} className="px-3 py-2 text-fd-foreground/85">
                                      {renderInlineWithCitations(
                                        cell,
                                        refMap,
                                        activeRefNum,
                                        onSelectCitation,
                                        `${key}-r-${rIdx}-c-${cIdx}`,
                                      )}
                                    </td>
                                  ))}
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      );
                    }
                    return null;
                  })}
                </div>
              )}
            </article>
          );
        })}
      </div>
    </div>
  );
}

export function ReviewIssuesList({
  lang,
  issues,
  refMap,
  activeRefNum,
  onSelectCitation,
}: {
  lang: string;
  issues: SampleReviewIssue[];
  refMap: Map<number, ReportReference>;
  activeRefNum: number | null;
  onSelectCitation: (refNum: number, anchor: HTMLButtonElement) => void;
}) {
  const isZh = lang === "zh";
  const revisedCount = issues.filter((i) => i.status === "revised" || i.status === "accepted").length;

  return (
    <div className="space-y-4">
      <p className="max-w-[74ch] text-sm leading-relaxed text-fd-muted-foreground">
        {isZh
          ? `独立审稿人在成稿前共提出 ${issues.length} 条审阅意见（其中 ${revisedCount} 条经核对原文后采纳或修订）。每条均公开审稿指出的原问题、定位章节，以及写作者回查文献后的逐条修订依据。`
          : `Before finalization, an independent reviewer raised ${issues.length} findings (${revisedCount} accepted or revised after verifying primary sources). Each card shows the target section, the exact critique, and the writer's verified disposition.`}
      </p>

      <ol className="space-y-3.5">
        {issues.map((issue) => {
          const st = STATUS_META[issue.status];
          const imp = IMPACT_LABEL[issue.impact];
          const section = isZh ? issue.section : (issue.sectionEn ?? issue.section);
          const anchor = isZh ? issue.paragraphAnchor : (issue.paragraphAnchorEn ?? issue.paragraphAnchor);
          const problem = isZh ? issue.problem : (issue.problemEn ?? issue.problem);
          const rationale = isZh ? issue.rationale : (issue.rationaleEn ?? issue.rationale);
          return (
            <li key={issue.id} className="rounded-xl border border-fd-border bg-fd-card p-5">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-mono text-xs font-semibold text-fd-muted-foreground">{issue.id}</span>
                <span
                  className={cn(
                    "inline-flex items-center rounded-md px-2 py-0.5 text-[11px] font-semibold",
                    st.badgeClass,
                  )}
                >
                  {isZh ? st.zh : st.en}
                </span>
                <span className="rounded-md border border-fd-border px-2 py-0.5 text-[11px] text-fd-muted-foreground">
                  {isZh ? imp.zh : imp.en}
                </span>
                {section && (
                  <span className="text-xs font-medium text-fd-foreground/80">{section}</span>
                )}
              </div>

              {anchor && (
                <p className="mt-2 text-xs text-fd-muted-foreground">
                  {isZh ? `定位段落：${anchor}` : `Paragraph anchor: ${anchor}`}
                </p>
              )}

              <p className="mt-2.5 text-sm leading-relaxed text-fd-foreground">
                {renderInlineWithCitations(problem, refMap, activeRefNum, onSelectCitation, `iss-${issue.id}`)}
              </p>

              {rationale && (
                <div className="mt-3 rounded-lg border-l-2 border-fd-primary/60 bg-fd-muted/45 px-4 py-3 text-xs leading-relaxed text-fd-foreground/85">
                  <p className="mb-1 font-semibold text-fd-foreground">
                    {isZh ? "核查与修订依据" : "Verification & revision rationale"}
                  </p>
                  <p>
                    {renderInlineWithCitations(
                      rationale,
                      refMap,
                      activeRefNum,
                      onSelectCitation,
                      `rat-${issue.id}`,
                    )}
                  </p>
                </div>
              )}
            </li>
          );
        })}
      </ol>
    </div>
  );
}
