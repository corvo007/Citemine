import { useCallback, useEffect, useState } from "react";
import { api } from "@/Lib/Api/Client";
import { isAbortLike, readError } from "@/Lib/Errors";
import type { UiMessage } from "@/Lib/I18n/Message";
import type { LocalModelsStatus } from "@/Types/LocalModels";

const POLL_MS = 1_000;
const RETRY_MS = 3_000;

/**
 * The local models' download state, read every second while it runs. With `start`, a download that has not
 * begun is started on mount (onboarding): the files arrive while the user sets up the rest.
 */
export function useLocalModels({ start = false }: { start?: boolean } = {}): {
  status: LocalModelsStatus | null;
  loadError: UiMessage | null;
  retry: () => void;
} {
  const [status, setStatus] = useState<LocalModelsStatus | null>(null);
  const [loadError, setLoadError] = useState<UiMessage | null>(null);
  const [generation, setGeneration] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    let timer: number | undefined;
    const read = async (first: boolean) => {
      try {
        const next = first && start ? await api.downloadLocalModels() : await api.localModels(controller.signal);
        if (controller.signal.aborted) return;
        setStatus(next);
        setLoadError(null);
        if (next.state === "downloading") timer = window.setTimeout(() => void read(false), POLL_MS);
      } catch (err) {
        if (isAbortLike(err) || controller.signal.aborted) return;
        setLoadError(readError(err));
        // A backend that restarts (container restart, daemon relaunch) answers again within seconds and
        // resumes the download from its partial files, so keep reading instead of showing the error for good.
        timer = window.setTimeout(() => void read(first), RETRY_MS);
      }
    };
    void read(true);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [start, generation]);

  const retry = useCallback(() => {
    void api
      .downloadLocalModels()
      .then(setStatus)
      .catch((err: unknown) => setLoadError(readError(err)))
      .finally(() => setGeneration((n) => n + 1));
  }, []);

  return { status, loadError, retry };
}

/** Whole megabytes, as the progress line shows them. */
export function megabytes(bytes: number): number {
  return Math.round(bytes / 1_000_000);
}
