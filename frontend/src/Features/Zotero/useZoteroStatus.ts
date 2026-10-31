import { useCallback, useEffect, useState } from "react";
import { api } from "@/Lib/Api/Client";
import { readError } from "@/Lib/Errors";
import type { UiMessage } from "@/Lib/I18n/Message";
import type { ZoteroStatus } from "@/Lib/Api/Types";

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
