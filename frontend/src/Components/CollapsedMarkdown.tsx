import { useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Markdown, type NoteSources } from "@/Components/Markdown";
import { cn } from "@/Components/Ui";

/**
 * An agent's prose (a research note, a handoff) as Markdown: a long text shows its opening until
 * opened. Whether it overflows depends on its laid-out height, so it is measured, not counted.
 */
export function CollapsedMarkdown({
  findKey,
  text,
  sources,
  full,
  onToggle,
}: {
  findKey: string;
  text: string;
  /** A DR run's notes: the ids they name, shown as chips. Pass a stable object. */
  sources?: NoteSources;
  full: boolean;
  onToggle: () => void;
}) {
  const { t } = useTranslation();
  const [clipped, setClipped] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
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
    <div>
      <div
        ref={ref}
        data-find-key={findKey}
        className={cn(
          !full && "max-h-48 overflow-hidden",
          !full && clipped && "[mask-image:linear-gradient(to_bottom,black_70%,transparent)]",
        )}
      >
        <Markdown content={text} sources={sources} className="prose-note" />
      </div>
      {(clipped || full) && (
        <button type="button" onClick={onToggle} className="mt-1 text-xs text-accent hover:underline">
          {t(full ? "drTimeline.showLess" : "drTimeline.showMore")}
        </button>
      )}
    </div>
  );
}
