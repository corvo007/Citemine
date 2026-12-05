"use client";

import { ArrowLeft, ArrowUpRight, ChevronDown } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { cn } from "@/lib/cn";
import { CitationPopover } from "./CitationPopover";
import { parseReportBlocks, renderInlineWithCitations } from "./MarkdownBlocks";
import { ReportDiagram } from "./ReportDiagram";
import { ResearchNotesList, ReviewIssuesList } from "./ResearchNotesPanel";
import type { ReportReference, ReportSlug, SampleReport } from "./Types";

type ReportViewTab = "report" | "notes" | "review";

const CALLOUT_BOX_HEADER = /^\*\*\s*(专栏|Box)\s*(\d+)?\s*[.．:：]\s*(.+?)\s*\*\*$/u;

function parseCalloutHeader(firstLine: string): { badge: string; title: string } | null {
  const match = CALLOUT_BOX_HEADER.exec(firstLine.trim());
  if (match == null) return null;
  const prefix = match[1] === "Box" ? "BOX" : "专栏";
  const badge = match[2] ? `${prefix} ${match[2]}` : prefix;
  return { badge, title: match[3].trim() };
}

export interface ReportSwitcherItem {
  slug: ReportSlug;
  field: string;
  heading: string;
}

export function ReportReader({
  lang,
  report,
  switcherItems,
}: {
  lang: string;
  report: SampleReport;
  switcherItems: ReportSwitcherItem[];
}) {
  const isZh = lang === "zh";
  const bodyMarkdown = isZh ? report.bodyMarkdown : report.bodyMarkdownEn || report.bodyMarkdown;
  const blocks = useMemo(() => parseReportBlocks(bodyMarkdown), [bodyMarkdown]);
  const refMap = useMemo(() => {
    const map = new Map<number, ReportReference>();
    for (const ref of report.references) {
      map.set(ref.refNum, ref);
    }
    return map;
  }, [report.references]);

  const toc = useMemo(() => {
    const items = blocks
      .filter((b): b is Extract<typeof b, { type: "heading" }> => b.type === "heading")
      .map((b) => ({ id: b.id, text: b.text, level: b.level }));
    items.push({
      id: "references",
      text: isZh ? `参考文献 (${report.references.length})` : `References (${report.references.length})`,
      level: 2 as const,
    });
    return items;
  }, [blocks, isZh, report.references.length]);

  const [activeTab, setActiveTab] = useState<ReportViewTab>("report");
  const [activeSectionId, setActiveSectionId] = useState<string>(toc[0]?.id ?? "");
  const [popover, setPopover] = useState<{ refNum: number; rect: DOMRect } | null>(null);
  const [highlightedRef, setHighlightedRef] = useState<number | null>(null);
  const researchNotes = report.researchNotes ?? [];
  const reviewIssues = report.reviewIssues ?? [];

  useEffect(() => {
    const onScroll = () => {
      let current = toc[0]?.id ?? "";
      for (const item of toc) {
        const el = document.getElementById(item.id);
        if (el == null) continue;
        if (el.getBoundingClientRect().top <= 130) {
          current = item.id;
        } else {
          break;
        }
      }
      setActiveSectionId(current);
    };
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, [toc]);

  const handleSelectCitation = useCallback((refNum: number, anchor: HTMLButtonElement) => {
    const rect = anchor.getBoundingClientRect();
    setPopover((prev) => (prev?.refNum === refNum ? null : { refNum, rect }));
  }, []);

  const handleJumpToReferences = useCallback((refNum: number) => {
    setPopover(null);
    setActiveTab("report");
    setHighlightedRef(refNum);
    window.setTimeout(() => {
      const el = document.getElementById(`ref-${refNum}`);
      el?.scrollIntoView({ behavior: "smooth", block: "center" });
    }, 60);
    window.setTimeout(() => {
      setHighlightedRef((prev) => (prev === refNum ? null : prev));
    }, 2600);
  }, []);

  const activeReference = popover != null ? (refMap.get(popover.refNum) ?? null) : null;

  return (
    <div className="bg-fd-background px-5 pt-10 pb-24 md:px-8 md:pt-14">
      <div className="mx-auto w-full max-w-[1120px]">
        <div className="flex flex-wrap items-center gap-5 text-sm font-medium text-fd-muted-foreground">
          <Link
            href={`/${lang}/reports`}
            className="inline-flex items-center gap-1.5 transition-colors hover:text-fd-foreground"
          >
            <ArrowLeft aria-hidden className="size-4" />
            <span>{isZh ? "全部综述样例" : "All sample reviews"}</span>
          </Link>
          <span aria-hidden className="text-fd-border">/</span>
          <Link href={`/${lang}`} className="transition-colors hover:text-fd-foreground">
            {isZh ? "返回首页" : "Home"}
          </Link>
        </div>

        {/* Sample review switcher so readers can jump across disciplines from any report */}
        {switcherItems.length > 1 && (
          <nav
            aria-label={isZh ? "切换综述样例" : "Switch sample review"}
            className="mt-5 grid gap-3 sm:grid-cols-2"
          >
            {switcherItems.map((item) => {
              const current = item.slug === report.slug;
              return (
                <Link
                  key={item.slug}
                  href={`/${lang}/reports/${item.slug}`}
                  aria-current={current ? "page" : undefined}
                  className={cn(
                    "group flex flex-col justify-between rounded-xl border px-4 py-3 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-fd-ring",
                    current
                      ? "border-fd-primary bg-cm-accent-soft/50"
                      : "border-fd-border bg-fd-card/70 hover:border-cm-line-strong hover:bg-fd-card",
                  )}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className={cn(
                        "text-[11px] font-medium",
                        current ? "text-fd-primary" : "text-fd-muted-foreground group-hover:text-fd-primary",
                      )}
                    >
                      {item.field}
                    </span>
                    {current && (
                      <span className="rounded-full bg-fd-primary/12 px-2 py-0.5 text-[10px] font-medium text-fd-primary">
                        {isZh ? "当前阅读" : "Viewing"}
                      </span>
                    )}
                  </div>
                  <p
                    className={cn(
                      "mt-1 text-sm leading-snug font-medium",
                      current ? "text-fd-foreground" : "text-fd-foreground/80 group-hover:text-fd-foreground",
                    )}
                  >
                    {item.heading}
                  </p>
                </Link>
              );
            })}
          </nav>
        )}

        {/* Report header */}
        <header className="mt-6 border-b border-fd-border pb-8">
          <p className="text-xs font-medium tracking-wider text-fd-primary uppercase">
            {isZh ? report.fieldZh : report.fieldEn}
          </p>
          <h1 className="font-serif mt-2.5 max-w-[34ch] text-[clamp(1.75rem,3.6vw,2.6rem)] leading-[1.2] font-semibold tracking-tight text-fd-foreground">
            {isZh ? report.titleZh : report.titleEn}
          </h1>
          <p className="mt-3 font-mono text-xs text-fd-muted-foreground tabular-nums">
            {isZh ? report.metricsZh : report.metricsEn}
          </p>
          <p className="mt-4 max-w-[74ch] rounded-lg border border-fd-border bg-fd-muted/55 px-4 py-3 text-xs leading-relaxed text-fd-muted-foreground">
            {isZh
              ? "以下为 CiteMine Deep Research 生成的完整综述原文与中间过程记录，未经人工改写。可切换查看阶段研究笔记与独立审稿修订记录，或点击任意 [数字] 上标核对原文、临床试验与 FDA 说明书出处。"
              : "Below is the full review produced by CiteMine Deep Research, together with its intermediate record, with no human rewriting. The review text is translated from the original Chinese run, with every number, table, diagram and citation unchanged; the stage research notes and the independent review log are left in the Chinese of the run itself. Switch tabs to read them, or click any [number] superscript to check the source paper, clinical trial or FDA label."}
          </p>

          {(researchNotes.length > 0 || reviewIssues.length > 0) && (
            <div
              role="tablist"
              aria-label={isZh ? "切换报告与研究过程视图" : "Switch report and research process views"}
              className="mt-5 inline-flex flex-wrap items-center gap-1 rounded-full border border-fd-border bg-fd-muted/70 p-1"
            >
              {(
                [
                  { id: "report", label: isZh ? "综述正文" : "Report" },
                  ...(researchNotes.length > 0
                    ? [{ id: "notes" as const, label: isZh ? `研究笔记 (${researchNotes.length})` : `Research notes (${researchNotes.length})` }]
                    : []),
                  ...(reviewIssues.length > 0
                    ? [{ id: "review" as const, label: isZh ? `审稿与修订 (${reviewIssues.length})` : `Review & revision (${reviewIssues.length})` }]
                    : []),
                ] as const
              ).map((tab) => {
                const selected = activeTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={selected}
                    onClick={() => {
                      setPopover(null);
                      setActiveTab(tab.id);
                    }}
                    className={cn(
                      "cursor-pointer rounded-full px-4 py-1.5 text-xs font-medium transition-colors sm:text-sm",
                      selected
                        ? "bg-fd-card text-fd-foreground shadow-xs"
                        : "text-fd-muted-foreground hover:text-fd-foreground",
                    )}
                  >
                    {tab.label}
                  </button>
                );
              })}
            </div>
          )}
        </header>

        {activeTab === "notes" && (
          <div className="mt-10 max-w-[900px]">
            <ResearchNotesList
              lang={lang}
              notes={researchNotes}
              refMap={refMap}
              activeRefNum={popover?.refNum ?? null}
              onSelectCitation={handleSelectCitation}
            />
          </div>
        )}

        {activeTab === "review" && (
          <div className="mt-10 max-w-[900px]">
            <ReviewIssuesList
              lang={lang}
              issues={reviewIssues}
              refMap={refMap}
              activeRefNum={popover?.refNum ?? null}
              onSelectCitation={handleSelectCitation}
            />
          </div>
        )}

        {/* Two-column layout: sticky TOC + reading column */}
        <div className={cn("mt-10 grid items-start gap-12 lg:grid-cols-12", activeTab !== "report" && "hidden")}>
          <aside className="hidden lg:sticky lg:top-20 lg:col-span-3 lg:block">
            <p className="text-xs font-semibold tracking-wider text-fd-muted-foreground uppercase">
              {isZh ? "目录" : "Contents"}
            </p>
            <nav
              aria-label="Table of contents"
              className="mt-3 max-h-[calc(100vh-7rem)] space-y-1 overflow-y-auto border-l border-fd-border pl-3 pr-2"
            >
              {toc.map((item) => {
                const active = activeSectionId === item.id;
                return (
                  <a
                    key={item.id}
                    href={`#${item.id}`}
                    className={cn(
                      "block py-1 leading-snug transition-colors",
                      item.level === 3 ? "pl-3 text-[11px]" : "text-xs",
                      active
                        ? "font-semibold text-fd-primary"
                        : "text-fd-muted-foreground hover:text-fd-foreground",
                    )}
                  >
                    {item.text}
                  </a>
                );
              })}
            </nav>
          </aside>

          <article className="min-w-0 lg:col-span-9">
            <div className="max-w-[74ch] space-y-5">
              {blocks.map((block, idx) => {
                const bKey = `b-${idx}`;
                if (block.type === "heading") {
                  if (block.level === 3) {
                    return (
                      <h3
                        key={block.id}
                        id={block.id}
                        className="font-serif scroll-mt-20 pt-4 text-[clamp(1.06rem,1.65vw,1.22rem)] leading-snug font-semibold tracking-tight text-fd-foreground"
                      >
                        {block.text}
                      </h3>
                    );
                  }
                  return (
                    <h2
                      key={block.id}
                      id={block.id}
                      className="font-serif scroll-mt-20 border-t border-fd-border pt-9 text-[clamp(1.3rem,2.3vw,1.65rem)] leading-snug font-semibold tracking-tight text-fd-foreground first:border-t-0 first:pt-0"
                    >
                      {block.text}
                    </h2>
                  );
                }

                if (block.type === "paragraph") {
                  return (
                    <p key={bKey} className="text-[15.5px] leading-[1.88] text-fd-foreground/92">
                      {renderInlineWithCitations(block.text, refMap, popover?.refNum ?? null, handleSelectCitation, bKey)}
                    </p>
                  );
                }

                if (block.type === "callout") {
                  const nonEmptyLines = block.lines.map((l) => l.trim()).filter(Boolean);
                  const boxHeader = nonEmptyLines.length > 0 ? parseCalloutHeader(nonEmptyLines[0]) : null;
                  const bodyLines = boxHeader != null ? nonEmptyLines.slice(1) : nonEmptyLines;

                  const renderLines = () => (
                    <div className="space-y-2.5 text-sm leading-relaxed text-fd-foreground/90">
                      {bodyLines.map((trimmed, lineIdx) => {
                        if (/^[-*]\s+/.test(trimmed)) {
                          return (
                            <p key={`${bKey}-l-${lineIdx}`} className="flex gap-2 pl-1">
                              <span aria-hidden className="text-fd-primary">•</span>
                              <span>
                                {renderInlineWithCitations(
                                  trimmed.replace(/^[-*]\s+/, ""),
                                  refMap,
                                  popover?.refNum ?? null,
                                  handleSelectCitation,
                                  `${bKey}-l-${lineIdx}`,
                                )}
                              </span>
                            </p>
                          );
                        }
                        return (
                          <p key={`${bKey}-l-${lineIdx}`}>
                            {renderInlineWithCitations(trimmed, refMap, popover?.refNum ?? null, handleSelectCitation, `${bKey}-l-${lineIdx}`)}
                          </p>
                        );
                      })}
                    </div>
                  );

                  if (boxHeader != null) {
                    return (
                      <details
                        key={bKey}
                        open
                        className="group my-6 overflow-hidden rounded-xl border border-fd-border bg-fd-card shadow-xs"
                      >
                        <summary className="flex cursor-pointer list-none items-center gap-2.5 bg-fd-muted/65 px-4 py-3 transition-colors hover:bg-fd-muted [&::-webkit-details-marker]:hidden">
                          <span className="shrink-0 rounded bg-cm-accent-soft px-2 py-0.5 font-mono text-[11px] font-semibold tracking-wide text-cm-accent-ink">
                            {boxHeader.badge}
                          </span>
                          <span className="font-serif min-w-0 flex-1 text-[15px] leading-snug font-semibold text-fd-foreground">
                            {boxHeader.title}
                          </span>
                          <ChevronDown
                            aria-hidden
                            className="size-4 shrink-0 text-fd-muted-foreground transition-transform duration-150 group-open:rotate-180"
                          />
                        </summary>
                        <div className="border-t border-fd-border bg-fd-muted/25 px-5 py-4">
                          {renderLines()}
                        </div>
                      </details>
                    );
                  }

                  return (
                    <aside
                      key={bKey}
                      className="my-6 rounded-xl border border-fd-border bg-fd-muted/50 px-5 py-4"
                    >
                      {renderLines()}
                    </aside>
                  );
                }

                if (block.type === "list") {
                  return (
                    <ul key={bKey} className="space-y-2 pl-5 text-[15px] leading-relaxed text-fd-foreground/90 list-disc">
                      {block.items.map((item, itemIdx) => (
                        <li key={`${bKey}-i-${itemIdx}`}>
                          {renderInlineWithCitations(item, refMap, popover?.refNum ?? null, handleSelectCitation, `${bKey}-i-${itemIdx}`)}
                        </li>
                      ))}
                    </ul>
                  );
                }

                if (block.type === "table") {
                  return (
                    <div key={bKey} className="my-6 overflow-x-auto rounded-xl border border-fd-border bg-fd-card">
                      <table className="w-full min-w-[540px] border-collapse text-left text-xs leading-relaxed">
                        <thead>
                          <tr className="border-b border-fd-border bg-fd-muted/55">
                            {block.headers.map((head, hIdx) => (
                              <th key={`${bKey}-h-${hIdx}`} className="px-3.5 py-2.5 font-semibold text-fd-foreground">
                                {renderInlineWithCitations(head, refMap, popover?.refNum ?? null, handleSelectCitation, `${bKey}-h-${hIdx}`)}
                              </th>
                            ))}
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-fd-border">
                          {block.rows.map((row, rIdx) => (
                            <tr key={`${bKey}-r-${rIdx}`} className="align-top">
                              {row.map((cell, cIdx) => (
                                <td key={`${bKey}-r-${rIdx}-c-${cIdx}`} className="px-3.5 py-2.5 text-fd-foreground/90">
                                  {renderInlineWithCitations(cell, refMap, popover?.refNum ?? null, handleSelectCitation, `${bKey}-r-${rIdx}-c-${cIdx}`)}
                                </td>
                              ))}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  );
                }

                return <ReportDiagram key={bKey} source={block.source} />;
              })}

              {/* Structured References list */}
              <section id="references" className="scroll-mt-20 border-t border-fd-border pt-10">
                <h2 className="font-serif text-[clamp(1.3rem,2.3vw,1.65rem)] font-semibold tracking-tight text-fd-foreground">
                  {isZh ? `参考文献（${report.references.length}）` : `References (${report.references.length})`}
                </h2>

                <ol className="mt-6 space-y-3">
                  {report.references.map((ref) => {
                    const isHi = highlightedRef === ref.refNum;
                    return (
                      <li
                        key={ref.refNum}
                        id={`ref-${ref.refNum}`}
                        className={cn(
                          "rounded-lg border px-3.5 py-2.5 text-xs leading-relaxed transition-colors",
                          isHi
                            ? "border-fd-primary bg-cm-accent-soft/60"
                            : "border-transparent bg-fd-card/70 hover:border-fd-border",
                        )}
                      >
                        <div className="flex items-start gap-2.5">
                          <span className="mt-0.5 shrink-0 font-mono text-[11px] font-semibold text-fd-primary">
                            [{ref.refNum}]
                          </span>
                          <div className="min-w-0 flex-1">
                            {ref.kind === "paper" && (
                              <>
                                <p className="font-medium text-fd-foreground">{ref.title}</p>
                                <p className="mt-0.5 text-fd-muted-foreground">
                                  {[ref.authors, ref.year != null ? String(ref.year) : "", ref.journal]
                                    .filter(Boolean)
                                    .join(" · ")}
                                  {ref.quartile != null ? ` (${ref.quartile})` : ""}
                                  {ref.doi != null && (
                                    <>
                                      {" · "}
                                      <a
                                        href={`https://doi.org/${ref.doi}`}
                                        target="_blank"
                                        rel="noreferrer"
                                        className="inline-flex items-center gap-0.5 text-fd-primary hover:underline"
                                      >
                                        <span>DOI</span>
                                        <ArrowUpRight aria-hidden className="size-3" />
                                      </a>
                                    </>
                                  )}
                                </p>
                              </>
                            )}
                            {ref.kind === "clinical_trial" && (
                              <>
                                <p className="font-medium text-fd-foreground">
                                  <span className="mr-1.5 font-mono text-emerald-700 dark:text-emerald-300">{ref.nctId}</span>
                                  {ref.title}
                                </p>
                                <p className="mt-0.5 text-fd-muted-foreground">
                                  {[ref.phase, ref.status, ref.sponsor].filter(Boolean).join(" · ")}
                                  {" · "}
                                  <a
                                    href={ref.url}
                                    target="_blank"
                                    rel="noreferrer"
                                    className="inline-flex items-center gap-0.5 text-fd-primary hover:underline"
                                  >
                                    <span>ClinicalTrials.gov</span>
                                    <ArrowUpRight aria-hidden className="size-3" />
                                  </a>
                                </p>
                              </>
                            )}
                            {ref.kind === "fda_label" && (
                              <>
                                <p className="font-medium text-fd-foreground">
                                  <span className="mr-1.5 font-mono text-amber-800 dark:text-amber-300">
                                    FDA {ref.applicationNumber}
                                  </span>
                                  {ref.brandName} ({ref.genericName})
                                </p>
                                <p className="mt-0.5 text-fd-muted-foreground">
                                  {ref.manufacturer}
                                  {ref.url && (
                                    <>
                                      {" · "}
                                      <a
                                        href={ref.url}
                                        target="_blank"
                                        rel="noreferrer"
                                        className="inline-flex items-center gap-0.5 text-fd-primary hover:underline"
                                      >
                                        <span>DailyMed</span>
                                        <ArrowUpRight aria-hidden className="size-3" />
                                      </a>
                                    </>
                                  )}
                                </p>
                              </>
                            )}
                          </div>
                        </div>
                      </li>
                    );
                  })}
                </ol>
              </section>
            </div>
          </article>
        </div>
      </div>

      {popover != null && activeReference != null && (
        <CitationPopover
          lang={lang}
          reference={activeReference}
          anchorRect={popover.rect}
          onClose={() => setPopover(null)}
          onJumpToReferences={handleJumpToReferences}
        />
      )}
    </div>
  );
}
