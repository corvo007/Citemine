import { useCallback, useEffect, useRef, useState } from "react";
import { isCitedRecord, type CitedEvidence } from "@/Lib/References";
import type { SseEnvelope } from "@/Lib/Sse/Events";
import { streamExplainUnread } from "@/Lib/Sse/Stream";

/**
 * Triggers Stage 2 on-demand relevance explanation when the user expands unread evidence passages
 * that have no rationale yet, streaming `evidence_rationale` events straight into the query store.
 */
export function useExplainUnread(
  queryId: string | null,
  evidence: readonly CitedEvidence[],
  applyEvent: (event: SseEnvelope) => void,
): { explaining: boolean; trigger: () => void } {
  const [explaining, setExplaining] = useState(false);
  const inFlightRef = useRef(false);
  const abortRef = useRef<AbortController | null>(null);
  const evidenceRef = useRef(evidence);
  useEffect(() => {
    evidenceRef.current = evidence;
  }, [evidence]);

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
    const hasPendingUnread = evidenceRef.current.some(
      (item) => !isCitedRecord(item) && item.readByAnswer === false && item.rationale == null,
    );
    if (!hasPendingUnread) return;

    const ac = new AbortController();
    abortRef.current = ac;
    inFlightRef.current = true;
    setExplaining(true);

    void streamExplainUnread(queryId, {
      signal: ac.signal,
      onEvent: (event) => {
        if (event.type === "evidence_rationale" || event.type === "evidence_rationale_notice") {
          applyEvent(event);
        }
      },
      onError: () => {
        // Unread rationales are best-effort; cards remain usable with their preview snippet.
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
  }, [queryId, applyEvent]);

  return { explaining, trigger };
}
