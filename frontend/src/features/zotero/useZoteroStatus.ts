import { useCallback, useEffect, useState } from "react";
import { api } from "@/lib/api/client";
import { readError } from "@/lib/errors";
import type { UiMessage } from "@/lib/i18n/message";
import type { ZoteroStatus } from "@/types/api";

export interface ZoteroStatusView {
  status: ZoteroStatus | null;
  checking: boolean;
  error: UiMessage | null;
  refresh: () => void;
}

/** Whether Zotero (its local API) and the Debug Bridge answer, as saved in Settings → Zotero. */
export function useZoteroStatus(enabled = true): ZoteroStatusView {
  const [status, setStatus] = useState<ZoteroStatus | null>(null);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState<UiMessage | null>(null);
  const refresh = useCallback(() => {
    setChecking(true);
    setError(null);
    api
      .zoteroStatus()
      .then(setStatus, (err: unknown) => {
        setStatus(null);
        setError(readError(err));
      })
      .finally(() => setChecking(false));
  }, []);
  useEffect(() => {
    if (enabled) refresh();
  }, [enabled, refresh]);
  return { status, checking, error, refresh };
}
