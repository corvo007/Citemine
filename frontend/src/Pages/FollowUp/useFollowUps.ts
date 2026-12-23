import { useCallback, useEffect, useRef, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import { api } from "@/Lib/Api/Client";
import type { SseEnvelope } from "@/Lib/Sse/Events";
import type { PaperMention } from "@/Lib/Api/Types";
import { reconnectFollowUp, regenerateFollowUp, streamFollowUp } from "@/Lib/Sse/Stream";
import type { CitedEvidence } from "@/Lib/References";
import { isAbortLike, readError } from "@/Lib/Errors";
import type { UiMessage } from "@/Lib/I18n/Message";
import { pendingTurn, reduceFollowUpTurn, restartTurn, turnFromFollowUp, type FollowUpTurn } from "./Turn";

/**
 * A run's follow-up thread: loads the stored turns, reattaches to one still running, asks new ones,
 * answers one again in place, and cancels them. `queryId` null (a blank page, or a run without an id yet) means no thread.
 */
export function useFollowUps(queryId: string | null) {
  const [turns, setTurns] = useState<FollowUpTurn[]>([]);
  const [loadError, setLoadError] = useState<UiMessage | null>(null);
  const controllers = useRef(new Set<AbortController>());

  const update = useCallback((key: string, event: SseEnvelope) => {
    setTurns((current) => current.map((turn) => (turn.key === key ? reduceFollowUpTurn(turn, event) : turn)));
  }, []);

  const watch = useCallback(
    (key: string, start: (signal: AbortSignal) => Promise<void>) => {
      const controller = new AbortController();
      controllers.current.add(controller);
      void start(controller.signal)
        .catch((err) => {
          if (isAbortLike(err)) return;
          setTurns((current) => current.map((turn) =>
            turn.key === key ? { ...turn, status: "error", error: readError(err), activity: null } : turn,
          ));
        })
        .finally(() => controllers.current.delete(controller));
    },
    [],
  );

  useEffect(() => {
    const active = controllers.current;
    setTurns([]);
    setLoadError(null);
    if (queryId == null) return;
    let stale = false;
    void api
      .listFollowUps(queryId)
      .then((list) => {
        if (stale) return;
        setTurns(list.map(turnFromFollowUp));
        // A turn still running (asked before a reload) streams again from its buffered events.
        for (const followUp of list.filter((item) => item.isRunning)) {
          watch(followUp.id, (signal) =>
            reconnectFollowUp(queryId, followUp.id, { signal, onEvent: (event) => update(followUp.id, event) }),
          );
        }
      })
      .catch((err) => {
        if (!stale) setLoadError(readError(err));
      });
    return () => {
      stale = true;
      for (const controller of active) controller.abort();
      active.clear();
    };
  }, [queryId, update, watch]);

  const ask = useCallback(
    (question: string, quote: string | null, mentions: PaperMention[]) => {
      if (queryId == null) return;
      const key = `local-${Date.now()}`;
      setTurns((current) => [...current, pendingTurn(key, question, quote)]);
      watch(key, (signal) =>
        streamFollowUp(
          queryId,
          { question, quote: quote ?? undefined, mentions },
          { signal, onEvent: (event) => update(key, event) },
        ),
      );
    },
    [queryId, update, watch],
  );

  // Turns after the regenerated one were asked on its old answer; the backend drops them too.
  const regenerate = useCallback(
    (turn: FollowUpTurn) => {
      const id = turn.id;
      if (queryId == null || id == null) return;
      setTurns((current) => {
        const index = current.findIndex((item) => item.key === turn.key);
        return current.slice(0, index + 1).map((item) => (item.key === turn.key ? restartTurn(item) : item));
      });
      watch(turn.key, (signal) =>
        regenerateFollowUp(queryId, id, { signal, onEvent: (event) => update(turn.key, event) }),
      );
    },
    [queryId, update, watch],
  );

  /** The run itself is being regenerated; the backend drops every turn. */
  const clear = useCallback(() => {
    for (const controller of controllers.current) controller.abort();
    controllers.current.clear();
    setTurns([]);
  }, []);

  const cancel = useCallback(
    (turn: FollowUpTurn) => {
      update(turn.key, { type: "status", data: { step: "cancelled" } });
      if (queryId == null || turn.id == null) return;
      void api.cancelFollowUp(queryId, turn.id).catch((err) => setLoadError(readError(err)));
    },
    [queryId, update],
  );

  const running = turns.some((turn) => turn.status === "running");
  // Passages and records the thread found, numbered after everything already on the page.
  const selectEvidence = useShallow((list: FollowUpTurn[]): CitedEvidence[] => list.flatMap((turn) => turn.evidence));
  const evidence = selectEvidence(turns);

  return { turns, evidence, running, loadError, ask, regenerate, clear, cancel };
}
