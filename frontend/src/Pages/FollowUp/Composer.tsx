import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { flushSync } from "react-dom";
import { useTranslation } from "react-i18next";
import { ArrowUp, CornerDownRight, Quote, Square, X } from "lucide-react";
import { Button, cn } from "@/Components/Ui";
import { isImeKey } from "@/Lib/Platform";
import type { PaperMention } from "@/Lib/Api/Types";
import { MentionChips, MentionPanel } from "@/Features/Mentions/MentionPanel";
import { usePaperMentions } from "@/Features/Mentions/usePaperMentions";

/** The backend accepts quotes up to this length; a longer selection is not offered. */
const QUOTE_MAX_CHARS = 8000;

/** The follow-up box under a finished answer or report, with the quoted selection and cited papers above the text. */
export function FollowUpComposer({
  textareaRef,
  quote,
  onClearQuote,
  onAsk,
  running,
  onCancel,
  className,
  floating = false,
}: {
  textareaRef: RefObject<HTMLTextAreaElement | null>;
  quote: string | null;
  onClearQuote: () => void;
  onAsk: (question: string, quote: string | null, mentions: PaperMention[]) => void;
  running: boolean;
  onCancel: () => void;
  className?: string;
  /** Floats over content (a list-only run's evidence): see-through and blurred, so the list shows under it. */
  floating?: boolean;
}) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState("");
  const boxRef = useRef<HTMLDivElement>(null);
  const mention = usePaperMentions(textareaRef, draft, setDraft);
  // On a phone the box waits as a pill until tapped (user 11-02), and stays open while it holds a
  // draft, a quote or a running follow-up. A wider screen always shows the box.
  const [open, setOpen] = useState(false);
  const expanded = open || draft.length > 0 || quote != null || running;
  // Measured again when the box opens: measured while hidden, the placeholder got one cut-off line.
  useLayoutEffect(() => {
    const element = textareaRef.current;
    if (element == null) return;
    element.style.height = "0px";
    element.style.height = `${Math.min(element.scrollHeight, 168)}px`;
  }, [draft, expanded, textareaRef]);

  const submit = () => {
    const question = draft.trim();
    if (question.length === 0 || running) return;
    onAsk(question, quote, mention.mentions);
    setDraft("");
    mention.reset();
    onClearQuote();
  };

  const expand = () => {
    // Shown before it is focused, within the tap: iOS opens the keyboard only for a focus the tap makes.
    flushSync(() => setOpen(true));
    textareaRef.current?.focus();
  };

  return (
    <>
      {!expanded && (
        // The pill floats over the corner of the text above, from an anchor that takes no room (user
        // 11-02: not a bar across the page), and is see-through. `data-follow-up-pill` lets a page drop
        // the frame it puts around the box while only the pill shows.
        <div data-follow-up-pill className="relative h-0 shrink-0 sm:hidden">
          <button
            type="button"
            onClick={expand}
            className="absolute bottom-3 right-0 z-10 flex h-10 items-center gap-1.5 rounded-full border border-line-strong/50 bg-surface/80 px-4 text-sm font-medium text-ink shadow-float backdrop-blur-md"
          >
            <CornerDownRight size={15} className="text-accent" />
            {t("followUp.label")}
          </button>
        </div>
      )}
      <div
        ref={boxRef}
        // Open while focused, so clearing the text as one types does not fold the box away under the
        // finger; once focus leaves (a tap elsewhere), an empty box folds back to its pill.
        onFocus={() => setOpen(true)}
        onBlur={(event) => {
          const next = event.relatedTarget;
          if (!(next instanceof Node && event.currentTarget.contains(next))) setOpen(false);
        }}
        className={cn(
          "rounded-xl border border-line-strong/70 focus-within:border-accent/60 focus-within:ring-4 focus-within:ring-accent-soft",
          floating ? "bg-surface/80 shadow-float backdrop-blur-md" : "bg-surface shadow-card",
          !expanded && "max-sm:hidden",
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
        <MentionChips cited={mention.cited} onRemove={mention.remove} className="px-3 pt-2" />
        <div className="flex items-end gap-2 px-3 py-2">
          <CornerDownRight size={16} className="mb-2 shrink-0 text-faint" />
          <textarea
            ref={textareaRef}
            rows={1}
            value={draft}
            {...mention.inputProps}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (mention.handleKeyDown(event)) return;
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
      <MentionPanel state={mention.panel} anchorRef={boxRef} />
    </>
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
