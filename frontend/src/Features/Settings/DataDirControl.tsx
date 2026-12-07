import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { FolderOpen, RotateCcw } from "lucide-react";
import { Button } from "@/Components/Ui";
import { api } from "@/Lib/Api/Client";
import { isAbortLike, readError } from "@/Lib/Errors";
import type { UiMessage } from "@/Lib/I18n/Message";
import { pickDesktopDirectory, restartDesktopApp } from "@/Lib/Platform";
import type { DaemonDataDirState } from "@/Types/Daemon";

export interface DataDirControlProps {
  /** Compact inline layout used by onboarding; default renders inline controls inside a path card. */
  compact?: boolean;
  onChanged?: (state: DaemonDataDirState) => void;
  onSuccess?: (msg: UiMessage) => void;
  onError?: (msg: UiMessage) => void;
}

/**
 * Lets the user point CiteMine at a different data directory (saved to the fixed install directory;
 * takes effect on next startup without moving existing data). Reused by Settings → About and Onboarding.
 */
export function DataDirControl({ compact = false, onChanged, onSuccess, onError }: DataDirControlProps) {
  const { t } = useTranslation();
  const [state, setState] = useState<DaemonDataDirState | null>(null);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const [saving, setSaving] = useState(false);

  // Keep latest callbacks in refs so inline parent handlers never retrigger initial fetch and wipe drafts.
  const onChangedRef = useRef(onChanged);
  const onErrorRef = useRef(onError);
  onChangedRef.current = onChanged;
  onErrorRef.current = onError;

  const hasNativePicker = window.citemineDesktop?.pickDirectory != null;
  const hasNativeRestart = window.citemineDesktop?.restartApp != null;

  useEffect(() => {
    const controller = new AbortController();
    void api
      .getDaemonDataDir(controller.signal)
      .then((data) => {
        if (!controller.signal.aborted) {
          setState(data);
          setDraft(data.configured);
          onChangedRef.current?.(data);
        }
      })
      .catch((err) => {
        if (!isAbortLike(err) && !controller.signal.aborted) {
          onErrorRef.current?.(readError(err));
        }
      });
    return () => controller.abort();
  }, []);

  if (state == null) return null;

  const applyDir = async (nextDir: string | null) => {
    setSaving(true);
    try {
      const updated = await api.setDaemonDataDir(nextDir);
      setState(updated);
      setDraft(updated.configured);
      setEditing(false);
      onChanged?.(updated);
      onSuccess?.({ key: "settings.aboutDataDirSaved" });
    } catch (err) {
      onError?.(readError(err));
    } finally {
      setSaving(false);
    }
  };

  const handleBrowse = async () => {
    const picked = await pickDesktopDirectory(state.configured);
    if (picked == null || picked === state.configured) return;
    await applyDir(picked);
  };

  const isCustom = state.configured !== state.defaultDir;
  const lockMessageKey =
    state.lockedReason === "remote" || state.lockedReason === "container"
      ? "settings.aboutDataDirRemoteLocked"
      : "settings.aboutDataDirEnvLocked";
  const showSyncWarning = !state.lockedByEnv && (!compact || editing || isCustom);

  return (
    <div className={compact ? "space-y-2" : "mt-2 space-y-2 border-t border-line/70 pt-2"}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        {compact && (
          <div className="min-w-0 flex-1 text-xs text-muted">
            <span className="font-medium">{t("settings.aboutPathDataDir")}: </span>
            <span className="break-all font-mono text-ink-2">{state.configured}</span>
          </div>
        )}
        {state.lockedByEnv ? (
          <span className="text-xs text-muted">{t(lockMessageKey)}</span>
        ) : (
          <div className="flex flex-wrap items-center gap-1.5">
            {hasNativePicker ? (
              <Button
                variant="secondary"
                size="xs"
                icon={FolderOpen}
                disabled={saving}
                onClick={() => void handleBrowse()}
              >
                {t("settings.aboutDataDirChooseFolder")}
              </Button>
            ) : (
              <Button
                variant="secondary"
                size="xs"
                disabled={saving}
                onClick={() => {
                  setDraft(state.configured);
                  setEditing((prev) => !prev);
                }}
              >
                {editing ? t("common.cancel") : t("settings.aboutDataDirChange")}
              </Button>
            )}
            {isCustom && (
              <Button
                variant="ghost"
                size="xs"
                icon={RotateCcw}
                disabled={saving}
                onClick={() => void applyDir(null)}
              >
                {t("settings.aboutDataDirReset")}
              </Button>
            )}
          </div>
        )}
      </div>

      {editing && !state.lockedByEnv && (
        <div className="flex items-center gap-2">
          <input
            type="text"
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            placeholder={t("settings.aboutDataDirPlaceholder")}
            className="h-8 min-w-0 flex-1 rounded-md border border-line bg-surface px-2.5 font-mono text-xs text-ink outline-none focus:border-accent focus:ring-2 focus:ring-accent-soft"
          />
          <Button
            variant="primary"
            size="xs"
            disabled={saving || draft.trim().length === 0 || draft.trim() === state.configured}
            onClick={() => void applyDir(draft.trim())}
          >
            {t("settings.aboutDataDirSave")}
          </Button>
        </div>
      )}

      {state.cloudSyncProvider != null && (
        <p role="alert" className="rounded-md border border-warn/30 bg-warn/10 px-2.5 py-1.5 text-xs text-warn">
          {t("settings.aboutDataDirCloudDetected", { provider: state.cloudSyncProvider })}
        </p>
      )}

      {showSyncWarning && <p className="text-xs leading-relaxed text-muted">{t("settings.aboutDataDirSyncWarning")}</p>}

      {state.pendingRestart && (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-accent/30 bg-accent-soft px-3 py-2 text-xs text-accent-ink"
        >
          <div className="min-w-0 flex-1 space-y-0.5">
            <p className="break-all font-medium">
              {t("settings.aboutDataDirPendingRestart", { path: state.configured })}
            </p>
            {!hasNativeRestart && <p className="text-muted">{t("settings.aboutDataDirRestartHint")}</p>}
          </div>
          {hasNativeRestart && (
            <Button variant="primary" size="xs" onClick={() => void restartDesktopApp()}>
              {t("settings.aboutDataDirRestartNow")}
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
