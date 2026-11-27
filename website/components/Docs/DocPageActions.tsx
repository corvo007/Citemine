"use client";

import { AlertCircle, Check, Copy, FileText } from "lucide-react";
import { useEffect, useRef, useState } from "react";

type CopyState = "idle" | "copied" | "failed";

export function DocPageActions({
  markdown,
  lang,
}: {
  markdown: string;
  lang: "zh" | "en";
}) {
  const [copyState, setCopyState] = useState<CopyState>("idle");
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isZh = lang === "zh";

  useEffect(() => {
    return () => {
      if (timerRef.current != null) clearTimeout(timerRef.current);
    };
  }, []);

  const scheduleReset = () => {
    if (timerRef.current != null) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => {
      setCopyState("idle");
      timerRef.current = null;
    }, 1800);
  };

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(markdown);
      setCopyState("copied");
    } catch {
      setCopyState("failed");
    }
    scheduleReset();
  };

  const label =
    copyState === "copied"
      ? isZh
        ? "已复制 Markdown"
        : "Copied Markdown"
      : copyState === "failed"
        ? isZh
          ? "复制失败"
          : "Copy failed"
        : isZh
          ? "复制为 Markdown"
          : "Copy Markdown";

  return (
    <div className="mb-4 flex flex-wrap items-center gap-2 border-b border-fd-border pb-4">
      <button
        type="button"
        onClick={handleCopy}
        className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-fd-border bg-fd-card px-2.5 text-xs font-medium text-fd-muted-foreground transition-colors hover:bg-fd-accent hover:text-fd-foreground"
      >
        {copyState === "copied" ? (
          <Check aria-hidden className="size-3.5 text-emerald-600 dark:text-emerald-400" />
        ) : copyState === "failed" ? (
          <AlertCircle aria-hidden className="size-3.5 text-red-600 dark:text-red-400" />
        ) : (
          <Copy aria-hidden className="size-3.5" />
        )}
        {label}
      </button>
      <a
        href="/llms.txt"
        target="_blank"
        rel="noreferrer"
        className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-fd-border bg-fd-card px-2.5 text-xs font-medium text-fd-muted-foreground transition-colors hover:bg-fd-accent hover:text-fd-foreground"
      >
        <FileText aria-hidden className="size-3.5" />
        llms.txt
      </a>
    </div>
  );
}
