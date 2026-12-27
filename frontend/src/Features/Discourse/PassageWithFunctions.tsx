import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Markdown } from "@/Components/Markdown";
import { api } from "@/Lib/Api/Client";
import { readError } from "@/Lib/Errors";
import { messageText, type UiMessage } from "@/Lib/I18n/Message";
import type { TextHighlight } from "@/Lib/MarkdownHighlights";
import type { DiscourseFunction, DiscourseSpansResponse } from "@/Types/Discourse";
import { FunctionChip } from "./FunctionChip";
import { FUNCTION_LABEL_KEY, FUNCTION_TONE, PASSAGE_FUNCTIONS, READ_FOR_FUNCTIONS, TONE_MARK_CLASS } from "./Functions";

/** A passage's labelled sentences, read when the view opens; nothing while they load. */
function usePassageFunctions(contextId: string | null): {
  labels: DiscourseSpansResponse | null;
  error: UiMessage | null;
} {
  const [state, setState] = useState<{
    contextId: string;
    labels: DiscourseSpansResponse | null;
    error: UiMessage | null;
  } | null>(null);
  useEffect(() => {
    if (contextId == null) return;
    let cancelled = false;
    api.discourseSpans(contextId).then(
      (labels) => {
        if (!cancelled) setState({ contextId, labels, error: null });
      },
      (err: unknown) => {
        if (!cancelled) setState({ contextId, labels: null, error: readError(err) });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [contextId]);
  return state != null && state.contextId === contextId ? state : { labels: null, error: null };
}

/**
 * A cited passage, rendered as markdown, with the sentences of chosen functions marked. The switches list
 * the functions the classifier found here with enough confidence; those whose precision was accepted start
 * on, the rest are the reader's to turn on. `contextId` null renders the passage alone.
 */
export function PassageWithFunctions({ contextId, content }: { contextId: string | null; content: string }) {
  const { t } = useTranslation();
  const { labels, error } = usePassageFunctions(contextId);
  // Offsets count in the text the server labelled; another text (an older extraction) must not take them.
  const usable = labels != null && labels.textLength === content.length ? labels : null;
  const counts = useMemo(() => {
    const byFunction = new Map<DiscourseFunction, number>();
    for (const span of usable?.spans ?? []) {
      if (span.confident) byFunction.set(span.label, (byFunction.get(span.label) ?? 0) + 1);
    }
    return PASSAGE_FUNCTIONS.flatMap((fn) => {
      const count = byFunction.get(fn) ?? 0;
      return count > 0 ? [{ fn, count }] : [];
    });
  }, [usable]);
  /** The reader's own choice once a switch is touched; until then the model's accepted functions. */
  const [chosen, setChosen] = useState<ReadonlySet<DiscourseFunction> | null>(null);
  const shown = useMemo(
    () => chosen ?? new Set((usable?.highlightByDefault ?? []).filter((fn) => READ_FOR_FUNCTIONS.includes(fn))),
    [chosen, usable],
  );
  const highlights = useMemo(
    (): TextHighlight[] =>
      (usable?.spans ?? [])
        .filter((span) => span.confident && shown.has(span.label))
        .map((span) => ({
          start: span.start,
          end: span.end,
          className: TONE_MARK_CLASS[FUNCTION_TONE[span.label]],
          title: t(FUNCTION_LABEL_KEY[span.label]),
        })),
    [usable, shown, t],
  );
  const toggle = (fn: DiscourseFunction): void => {
    const next = new Set(shown);
    if (!next.delete(fn)) next.add(fn);
    setChosen(next);
  };
  return (
    <>
      {counts.length > 0 && (
        <div
          data-testid="passage-functions"
          className="mb-2 flex flex-wrap items-center gap-1 text-[11px] text-muted"
          title={t("discourse.hint")}
        >
          <span className="mr-0.5">{t("discourse.inPassage")}</span>
          {counts.map(({ fn, count }) => (
            <FunctionChip key={fn} fn={fn} count={count} active={shown.has(fn)} onToggle={() => toggle(fn)} />
          ))}
        </div>
      )}
      <Markdown content={content} highlights={highlights} />
      {error != null && (
        <div className="mt-2 text-xs text-danger">{t("discourse.loadFailed", { message: messageText(error) })}</div>
      )}
    </>
  );
}
