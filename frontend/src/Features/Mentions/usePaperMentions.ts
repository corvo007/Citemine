import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type RefObject,
} from "react";
import { api } from "@/Lib/Api/Client";
import type { PaperMention, PaperMetadata } from "@/Lib/Api/Types";
import { readError } from "@/Lib/Errors";
import type { UiMessage } from "@/Lib/I18n/Message";
import { isImeKey } from "@/Lib/Platform";
import {
  MAX_MENTIONS,
  activeMentions,
  findTrigger,
  insertMention,
  mentionLabel,
  removeMention,
  type MentionTrigger,
  type PickedPaper,
} from "./Mentions";

/** Typing pauses this long before the library is searched. */
const SEARCH_DELAY_MS = 120;
const RESULT_LIMIT = 8;

/**
 * @ mentions for one question box: typing @ opens a panel of the library's papers (the newest first,
 * then those matching what follows the @), and picking one writes `@label` into the text. The papers
 * the text still cites are `mentions`, what the request sends.
 */
export function usePaperMentions(
  textareaRef: RefObject<HTMLTextAreaElement | null>,
  text: string,
  onTextChange: (text: string) => void,
) {
  const listId = useId();
  const [picked, setPicked] = useState<PickedPaper[]>([]);
  const [trigger, setTrigger] = useState<MentionTrigger | null>(null);
  // The @ the user closed the panel on (Escape); it stays closed until a new @ is typed.
  const [dismissed, setDismissed] = useState<number | null>(null);
  const [results, setResults] = useState<PaperMetadata[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<UiMessage | null>(null);
  const [active, setActive] = useState(0);
  // Where the caret goes after a pick or a removal rewrote the text.
  const caretAfterPick = useRef<number | null>(null);

  const cited = useMemo(() => activeMentions(text, picked), [text, picked]);
  const labels = useMemo(() => cited.map((item) => item.label), [cited]);

  const sync = useCallback(() => {
    const element = textareaRef.current;
    if (element == null || document.activeElement !== element) {
      setTrigger(null);
      return;
    }
    const next = findTrigger(element.value, element.selectionStart, labels);
    setTrigger(next != null && next.start === dismissed ? null : next);
  }, [dismissed, labels, textareaRef]);

  useEffect(sync, [text, sync]);
  useEffect(() => {
    if (dismissed != null && text[dismissed] !== "@") setDismissed(null);
  }, [dismissed, text]);
  // A pick rewrote the text; the caret goes after the inserted mention.
  useLayoutEffect(() => {
    const caret = caretAfterPick.current;
    const element = textareaRef.current;
    if (caret == null || element == null) return;
    caretAfterPick.current = null;
    element.focus();
    element.setSelectionRange(caret, caret);
  }, [text, textareaRef]);

  const query = trigger?.query.trim() ?? null;
  useEffect(() => {
    if (query == null) {
      setResults([]);
      setError(null);
      return;
    }
    let stale = false;
    setLoading(true);
    const timer = window.setTimeout(() => {
      const params = new URLSearchParams({ limit: String(RESULT_LIMIT) });
      // A query is ranked by author, year and title words; an empty one lists the newest papers.
      if (query.length > 0) {
        params.set("q", query);
        params.set("sortBy", "relevance");
      }
      api
        .listPapers(params)
        .then((page) => {
          if (stale) return;
          setResults(page.papers);
          setError(null);
          setActive(0);
        })
        .catch((err: unknown) => {
          if (stale) return;
          setResults([]);
          setError(readError(err));
        })
        .finally(() => {
          if (!stale) setLoading(false);
        });
    }, SEARCH_DELAY_MS);
    return () => {
      stale = true;
      window.clearTimeout(timer);
    };
  }, [query]);

  const full = cited.length >= MAX_MENTIONS;
  const pick = useCallback(
    (paper: PaperMetadata) => {
      const element = textareaRef.current;
      if (element == null || trigger == null) return;
      const existing = cited.find((item) => item.paperId === paper.paperId);
      if (existing == null && full) return;
      const label = existing?.label ?? mentionLabel(paper, cited);
      const next = insertMention(text, trigger, element.selectionStart, label);
      setPicked((current) => [
        ...current.filter((item) => item.paperId !== paper.paperId),
        { paperId: paper.paperId, label, title: paper.title },
      ]);
      setTrigger(null);
      caretAfterPick.current = next.caret;
      onTextChange(next.text);
    },
    [cited, full, onTextChange, text, textareaRef, trigger],
  );

  /** The box's key handler runs this first; true means the panel used the key. */
  const handleKeyDown = useCallback(
    (event: KeyboardEvent<HTMLTextAreaElement>): boolean => {
      if (trigger == null || isImeKey(event.nativeEvent)) return false;
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        setDismissed(trigger.start);
        setTrigger(null);
        return true;
      }
      if (results.length === 0) return false;
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        const step = event.key === "ArrowDown" ? 1 : -1;
        setActive((index) => (index + step + results.length) % results.length);
        return true;
      }
      if ((event.key === "Enter" && !event.shiftKey) || event.key === "Tab") {
        const paper = results[active];
        if (paper == null) return false;
        event.preventDefault();
        pick(paper);
        return true;
      }
      return false;
    },
    [active, pick, results, trigger],
  );

  const remove = useCallback(
    (paperId: string) => {
      const item = cited.find((candidate) => candidate.paperId === paperId);
      if (item == null) return;
      const next = removeMention(text, item.label);
      // The chip's button took the focus and is gone; the box gets it back, caret at the end.
      caretAfterPick.current = next.length;
      onTextChange(next);
    },
    [cited, onTextChange, text],
  );

  const reset = useCallback(() => {
    setPicked([]);
    setTrigger(null);
    setDismissed(null);
  }, []);

  const open = trigger != null;
  const mentions = useMemo((): PaperMention[] => cited.map(({ paperId, label }) => ({ paperId, label })), [cited]);
  return {
    cited,
    mentions,
    remove,
    reset,
    handleKeyDown,
    panel: { open, query: query ?? "", results, loading, error, active, setActive, pick, listId, full },
    // The box stays a textbox (its role is how people and tests find it); these point it at the panel.
    inputProps: {
      "aria-autocomplete": "list" as const,
      "aria-controls": open ? listId : undefined,
      "aria-activedescendant": open && results[active] != null ? `${listId}-${active}` : undefined,
      onSelect: sync,
      onBlur: () => setTrigger(null),
    },
  };
}

export type PaperMentionsState = ReturnType<typeof usePaperMentions>;
