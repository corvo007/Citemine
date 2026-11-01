import { useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Markdown, type NoteSources } from "@/Components/Markdown";
import { cn } from "@/Components/Ui";

/** More than the collapsed height shows at any width. */
const OPENING_CHARS = 1500;

/**
 * What a collapsed text renders: whole blocks up to the first paragraph break past OPENING_CHARS, so
 * a card scrolling in parses and lays out its first lines rather than the whole text (a note runs up
 * to 13k characters, thousands of pixels hidden under the height cap). The full text is one click away.
 */
function opening(text: string): string {
  const cut = text.indexOf("\n\n", OPENING_CHARS);
  if (cut < 0) return text;
  const head = text.slice(0, cut);
  // Cut inside a code fence, the rest of the opening would read as code.
  return (head.match(/^\s*(```|~~~)/gmu)?.length ?? 0) % 2 === 0 ? head : text;
}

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
  const [overflowing, setOverflowing] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const shown = full ? text : opening(text);
  const clipped = shown.length < text.length || overflowing;
  useLayoutEffect(() => {
    const el = ref.current;
    if (el == null || full) return;
    const measure = () => setOverflowing(el.scrollHeight > el.clientHeight + 1);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [shown, full]);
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
        <Markdown content={shown} sources={sources} className="prose-note" />
      </div>
      {(clipped || full) && (
        <button type="button" onClick={onToggle} className="mt-1 text-xs text-accent hover:underline">
          {t(full ? "drTimeline.showLess" : "drTimeline.showMore")}
        </button>
      )}
    </div>
  );
}
