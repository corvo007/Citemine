import { useEffect, useLayoutEffect, useState, type RefObject } from "react";
import { useTranslation } from "react-i18next";
import { ArrowUp, CornerDownRight, Quote, Square, X } from "lucide-react";
import { Button, cn } from "@/Components/Ui";
import { isImeKey } from "@/Lib/Platform";

/** The backend accepts quotes up to this length; a longer selection is not offered. */
const QUOTE_MAX_CHARS = 8000;

/** The follow-up box under a finished answer or report, with the quoted selection above the text. */
export function FollowUpComposer({
  textareaRef,
  quote,
  onClearQuote,
  onAsk,
  running,
  onCancel,
  className,
}: {
  textareaRef: RefObject<HTMLTextAreaElement | null>;
  quote: string | null;
  onClearQuote: () => void;
  onAsk: (question: string, quote: string | null) => void;
  running: boolean;
  onCancel: () => void;
  className?: string;
}) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState("");
  useLayoutEffect(() => {
    const element = textareaRef.current;
    if (element == null) return;
    element.style.height = "0px";
    element.style.height = `${Math.min(element.scrollHeight, 168)}px`;
  }, [draft, textareaRef]);

  const submit = () => {
    const question = draft.trim();
    if (question.length === 0 || running) return;
    onAsk(question, quote);
    setDraft("");
    onClearQuote();
  };

  return (
    <div
      className={cn(
        "rounded-xl border border-line-strong/70 bg-surface shadow-card focus-within:border-accent/60 focus-within:ring-4 focus-within:ring-accent-soft",
        className,
      )}
    >
      {quote != null && (
        <div className="flex items-start gap-2 border-b border-line px-3 py-2 text-xs text-muted">
          <Quote size={13} className="mt-0.5 shrink-0 text-accent" />
          <span className="line-clamp-2 min-w-0 flex-1 whitespace-pre-line">{quote}</span>
          <button
            type="button"
            onClick={onClearQuote}
            aria-label={t("followUp.removeQuote")}
            title={t("followUp.removeQuote")}
            className="shrink-0 rounded p-0.5 text-faint hover:bg-surface-2 hover:text-ink"
          >
            <X size={13} />
          </button>
        </div>
      )}
      <div className="flex items-end gap-2 px-3 py-2">
        <CornerDownRight size={16} className="mb-2 shrink-0 text-faint" />
        <textarea
          ref={textareaRef}
          rows={1}
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey && !isImeKey(event.nativeEvent)) {
              event.preventDefault();
              submit();
            }
          }}
          placeholder={t("followUp.placeholder")}
          aria-label={t("followUp.label")}
          className="min-h-6 min-w-0 flex-1 resize-none border-0 bg-transparent py-1.5 text-sm leading-6 text-ink outline-none placeholder:text-faint"
        />
        {running ? (
          <Button variant="secondary" icon={Square} onClick={onCancel}>
            {t("common.cancel")}
          </Button>
        ) : (
          <Button variant="primary" icon={ArrowUp} onClick={submit} disabled={draft.trim().length === 0}>
            {t("followUp.ask")}
          </Button>
        )}
      </div>
    </div>
  );
}

interface Selection {
  text: string;
  top: number;
  left: number;
}

/**
 * Text selected inside `containerRef` (the answer, the report, earlier follow-ups), with where to
 * float the quote button. Cleared on scroll or when the selection leaves the container.
 */
export function useSelectionQuote(containerRef: RefObject<HTMLElement | null>, enabled: boolean) {
  const [selection, setSelection] = useState<Selection | null>(null);
  useEffect(() => {
    if (!enabled) {
      setSelection(null);
      return;
    }
    const read = () => {
      const current = window.getSelection();
      const container = containerRef.current;
      if (current == null || current.isCollapsed || current.rangeCount === 0 || container == null) {
        setSelection(null);
        return;
      }
      const range = current.getRangeAt(0);
      const text = current.toString().trim();
      if (!container.contains(range.commonAncestorContainer) || text.length === 0 || text.length > QUOTE_MAX_CHARS) {
        setSelection(null);
        return;
      }
      // A selection that starts above the visible part of the container keeps its button inside it.
      const rect = range.getBoundingClientRect();
      const bounds = container.getBoundingClientRect();
      setSelection({ text, top: Math.max(rect.top, bounds.top + 40), left: rect.left + rect.width / 2 });
    };
    // The selection settles after mouseup; read it on the next tick.
    const onMouseUp = () => window.setTimeout(read, 0);
    const onScroll = () => setSelection(null);
    document.addEventListener("mouseup", onMouseUp);
    document.addEventListener("scroll", onScroll, true);
    return () => {
      document.removeEventListener("mouseup", onMouseUp);
      document.removeEventListener("scroll", onScroll, true);
    };
  }, [containerRef, enabled]);
  return { selection, clear: () => setSelection(null) };
}

/** Floats above the selection; mousedown keeps the selection so the click lands. */
export function QuoteSelectionButton({
  selection,
  onQuote,
}: {
  selection: Selection | null;
  onQuote: (text: string) => void;
}) {
  const { t } = useTranslation();
  if (selection == null) return null;
  return (
    <button
      type="button"
      onMouseDown={(event) => event.preventDefault()}
      onClick={() => {
        onQuote(selection.text);
        window.getSelection()?.removeAllRanges();
      }}
      style={{ top: selection.top - 8, left: selection.left }}
      className="fixed z-40 flex -translate-x-1/2 -translate-y-full items-center gap-1.5 rounded-md bg-ink px-2.5 py-1.5 text-xs font-medium text-paper shadow-float hover:bg-ink-2"
    >
      <Quote size={12} />
      {t("followUp.quote")}
    </button>
  );
}
