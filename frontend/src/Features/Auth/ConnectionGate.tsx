import { useState, type FormEvent } from "react";
import { KeyRound, Loader2, LogOut, Server } from "lucide-react";
import { useTranslation } from "react-i18next";
import { LogoMark, Wordmark } from "@/Components/Brand";
import { Button } from "@/Components/Ui";
import {
  clearConnectionConfig,
  getStoredAuthToken,
  getStoredServerUrl,
  hasCustomConnection,
  normalizeServerBase,
  resolveApiBase,
  saveConnectionConfig,
} from "@/Lib/Api/Base";
import { useAuthStore } from "@/Stores/AuthStore";
import { useLibraryStore } from "@/Stores/LibraryStore";
import { useSettingsStore } from "@/Stores/SettingsStore";
import { daemonHealthSchema } from "@/Types/Daemon";

export function defaultEnvServerUrl(): string {
  const explicit: unknown = import.meta.env.VITE_API_BASE;
  return typeof explicit === "string" ? explicit.replace(/\/$/, "") : "";
}

export function isJsonResponse(response: Response): boolean {
  return (response.headers.get("content-type") ?? "").includes("application/json");
}

export type ConnectionVerifyOutcome =
  | { ok: true }
  | { ok: false; errorKey: string; errorValues?: Record<string, string | number> };

/**
 * Verify that the target server is a reachable CiteMine instance and accepts the given Bearer token,
 * then persist the connection config and reset cached app stores.
 */
export async function verifyAndSaveConnection(input: {
  serverUrl: string;
  authToken: string;
}): Promise<ConnectionVerifyOutcome> {
  let normalizedBase: string;
  try {
    normalizedBase = normalizeServerBase(input.serverUrl);
  } catch {
    return { ok: false, errorKey: "auth.invalidServerUrl" };
  }

  // When clearing to same-origin, test against the env/origin base rather than the previous stored URL.
  const base = normalizedBase.length > 0 ? normalizedBase : defaultEnvServerUrl() || (resolveApiBase() === getStoredServerUrl() ? "" : resolveApiBase());
  const trimmedToken = input.authToken.trim();

  try {
    const healthResponse = await fetch(`${base}/health`, { cache: "no-store" });
    if (!healthResponse.ok) return { ok: false, errorKey: "auth.serverUnreachable" };
    // A static host answers /health with its index page: not JSON, so not a CiteMine backend.
    if (!isJsonResponse(healthResponse)) return { ok: false, errorKey: "auth.notCiteMine" };
    const health = daemonHealthSchema.safeParse(await healthResponse.json());
    if (!health.success) return { ok: false, errorKey: "auth.notCiteMine" };

    const verifyResponse = await fetch(`${base}/api/settings`, {
      cache: "no-store",
      headers: trimmedToken.length > 0 ? { Authorization: `Bearer ${trimmedToken}` } : undefined,
    });
    if (verifyResponse.status === 401) {
      return { ok: false, errorKey: trimmedToken.length === 0 ? "auth.tokenRequired" : "auth.tokenInvalid" };
    }
    if (!verifyResponse.ok) {
      return { ok: false, errorKey: "errors.requestFailed", errorValues: { status: verifyResponse.status } };
    }
  } catch (err) {
    console.warn(`Could not reach a CiteMine server at ${base || "this origin"}:`, err);
    return { ok: false, errorKey: "auth.serverUnreachable" };
  }

  try {
    saveConnectionConfig({ serverUrl: normalizedBase, authToken: trimmedToken });
  } catch (err) {
    if (!(err instanceof DOMException)) throw err;
    return { ok: false, errorKey: "auth.storageUnavailable" };
  }
  useSettingsStore.setState({ settings: null, error: null, loading: false });
  useLibraryStore.setState({ libraries: [], error: null, loading: false });
  useAuthStore.getState().markAuthenticated();
  return { ok: true };
}

export function resetConnectionConfig(): void {
  clearConnectionConfig();
  useSettingsStore.setState({ settings: null, error: null, loading: false });
  useLibraryStore.setState({ libraries: [], error: null, loading: false });
  useAuthStore.getState().markAuthenticated();
}

export function ConnectionForm({
  autoFocusToken = false,
  canCancel = false,
  onCancel,
  onConnected,
}: {
  autoFocusToken?: boolean;
  canCancel?: boolean;
  onCancel?: () => void;
  onConnected?: () => void;
}) {
  const { t } = useTranslation();
  const [serverUrl, setServerUrl] = useState<string>(() => getStoredServerUrl() || defaultEnvServerUrl());
  const [authToken, setAuthToken] = useState(() => getStoredAuthToken());
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const outcome = await verifyAndSaveConnection({ serverUrl, authToken });
      if (!outcome.ok) {
        setError(t(outcome.errorKey, outcome.errorValues));
        return;
      }
      onConnected?.();
    } finally {
      setSubmitting(false);
    }
  };

  const handleReset = () => {
    resetConnectionConfig();
    setServerUrl(defaultEnvServerUrl());
    setAuthToken("");
    setError(null);
  };

  return (
    <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
      <label className="block space-y-1.5">
        <span className="flex items-center gap-1.5 text-xs font-medium text-ink-2">
          <Server size={13} className="text-muted" />
          {t("auth.serverUrlLabel")}
        </span>
        <input
          type="url"
          value={serverUrl}
          onChange={(e) => setServerUrl(e.target.value)}
          placeholder={t("auth.serverUrlPlaceholder")}
          autoComplete="url"
          spellCheck={false}
          className="w-full rounded-md border border-line bg-surface-2 px-3 py-2 text-sm text-ink placeholder:text-faint focus:border-accent focus:outline-none"
        />
        <span className="block text-[11px] text-faint">{t("auth.serverUrlHint")}</span>
      </label>

      <label className="block space-y-1.5">
        <span className="flex items-center gap-1.5 text-xs font-medium text-ink-2">
          <KeyRound size={13} className="text-muted" />
          {t("auth.tokenLabel")}
        </span>
        <input
          type="password"
          value={authToken}
          onChange={(e) => setAuthToken(e.target.value)}
          placeholder={t("auth.tokenPlaceholder")}
          autoComplete="current-password"
          autoFocus={autoFocusToken}
          className="w-full rounded-md border border-line bg-surface-2 px-3 py-2 text-sm text-ink placeholder:text-faint focus:border-accent focus:outline-none"
        />
      </label>

      {error != null && (
        <p role="alert" className="rounded-md border border-danger/25 bg-danger-soft px-3 py-2 text-xs text-danger">
          {error}
        </p>
      )}

      <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
        {hasCustomConnection() && (
          <Button type="button" variant="ghost" icon={LogOut} onClick={handleReset} className="mr-auto">
            {t("auth.disconnect")}
          </Button>
        )}
        {canCancel && onCancel != null && (
          <Button type="button" variant="ghost" onClick={onCancel}>
            {t("common.cancel")}
          </Button>
        )}
        <Button type="submit" variant="primary" disabled={submitting}>
          {submitting && <Loader2 size={14} className="animate-spin" />}
          {submitting ? t("auth.connecting") : t("auth.connect")}
        </Button>
      </div>
    </form>
  );
}

export function ConnectionGate() {
  const { authRequired, dialogOpen, closeDialog } = useAuthStore();
  const { t } = useTranslation();
  if (!authRequired && !dialogOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-paper/90 p-4 backdrop-blur-sm">
      <div className="w-full max-w-md rounded-xl border border-line bg-surface p-6 shadow-xl">
        <div className="mb-5 flex items-center gap-2.5">
          <LogoMark size={24} />
          <Wordmark className="text-base" />
        </div>

        <h1 className="text-base font-semibold text-ink">{t("auth.title")}</h1>
        <p className="mt-1 text-xs leading-relaxed text-muted">{t("auth.subtitle")}</p>

        <div className="mt-5">
          <ConnectionForm autoFocusToken={authRequired} canCancel={!authRequired} onCancel={closeDialog} />
        </div>
      </div>
    </div>
  );
}
