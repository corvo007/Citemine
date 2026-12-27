import { useCallback, useEffect, useRef, useState } from "react";
import { isCitedRecord, type CitedEvidence } from "@/Lib/References";
import type { SseEnvelope } from "@/Lib/Sse/Events";
import { streamExplainPassages } from "@/Lib/Sse/Stream";
import type { ExplainQueryScope } from "@/Types/Query";

/** Whether a passage in the run's Stage 1 scope (read by the answer, or list-only) still lacks a rationale. */
export function isMissingStage1Rationale(item: CitedEvidence, followUpFromRank: number): boolean {
  return !isCitedRecord(item) && item.rank <= followUpFromRank && item.readByAnswer !== false && item.rationale == null;
}

/**
 * Triggers Stage 2 on-demand relevance explanation for either scope:
 * - `"unread"`: folded unread tail passages when the user expands the fold
 * - `"missing"`: Stage 1 read passages left unexplained after the post-answer grace timeout
 * Both scopes track in-flight streams independently so neither blocks the other.
 */
export function useExplainPassages(
  queryId: string | null,
  evidence: readonly CitedEvidence[],
  followUpFromRank: number,
  applyEvent: (event: SseEnvelope) => void,
): {
  explainingUnread: boolean;
  explainingMissing: boolean;
  triggerUnread: () => void;
  triggerMissing: () => void;
} {
  const unread = useExplainScope(queryId, "unread", evidence, applyEvent, (item) => {
    return !isCitedRecord(item) && item.readByAnswer === false && item.rationale == null;
  });
  const missing = useExplainScope(queryId, "missing", evidence, applyEvent, (item) => {
    return isMissingStage1Rationale(item, followUpFromRank);
  });
  return {
    explainingUnread: unread.explaining,
    explainingMissing: missing.explaining,
    triggerUnread: unread.trigger,
    triggerMissing: missing.trigger,
  };
}

function useExplainScope(
  queryId: string | null,
  scope: ExplainQueryScope,
  evidence: readonly CitedEvidence[],
  applyEvent: (event: SseEnvelope) => void,
  isPending: (item: CitedEvidence) => boolean,
): { explaining: boolean; trigger: () => void } {
  const [explaining, setExplaining] = useState(false);
  const inFlightRef = useRef(false);
  const abortRef = useRef<AbortController | null>(null);
  const evidenceRef = useRef(evidence);
  const isPendingRef = useRef(isPending);
  useEffect(() => {
    evidenceRef.current = evidence;
    isPendingRef.current = isPending;
  }, [evidence, isPending]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
      abortRef.current = null;
      inFlightRef.current = false;
      setExplaining(false);
    };
  }, [queryId]);

  const trigger = useCallback(() => {
    if (queryId == null || inFlightRef.current) return;
    if (!evidenceRef.current.some((item) => isPendingRef.current(item))) return;

    const ac = new AbortController();
    abortRef.current = ac;
    inFlightRef.current = true;
    setExplaining(true);

    void streamExplainPassages(queryId, scope, {
      signal: ac.signal,
      onEvent: (event) => {
        if (event.type === "evidence_rationale" || event.type === "evidence_rationale_notice") {
          applyEvent(event);
        }
      },
      onError: () => {
        // Stage 2 rationales are best-effort; cards remain usable with their preview snippet.
      },
    })
      .catch(() => undefined)
      .finally(() => {
        if (abortRef.current === ac) {
          abortRef.current = null;
          inFlightRef.current = false;
          setExplaining(false);
        }
      });
  }, [queryId, scope, applyEvent]);

  return { explaining, trigger };
}
