import { useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { cn } from "@/Components/Ui";

const CLAMP = { 3: "line-clamp-3", 5: "line-clamp-5" } as const;

/**
 * A paper's abstract cut to its first lines until opened. Whether it runs past them depends on the
 * width it is laid out at, so it is measured, not counted. Give it a `key` per paper: opening one
 * abstract does not open the next.
 */
export function ClampedAbstract({
  text,
  lines,
  className,
  textClassName,
}: {
  text: string;
  lines: keyof typeof CLAMP;
  className?: string;
  /** Size and wrapping of the text itself. */
  textClassName?: string;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [overflowing, setOverflowing] = useState(false);
  const ref = useRef<HTMLParagraphElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (el == null || open) return;
    const measure = () => setOverflowing(el.scrollHeight > el.clientHeight + 1);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [text, open]);
  return (
    <div className={className}>
      <p ref={ref} className={cn("leading-relaxed text-ink-2", textClassName, !open && CLAMP[lines])}>
        {text}
      </p>
      {(open || overflowing) && (
        <button
          type="button"
          onClick={() => setOpen(!open)}
          className="mt-1 text-xs font-medium text-accent hover:underline"
        >
          {t(open ? "common.collapse" : "common.expand")}
        </button>
      )}
    </div>
  );
}
