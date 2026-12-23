import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { formatExitCode } from "@backend/Lib/Server/ExitCode";
import { api } from "@/Lib/Api/Client";
import { settingsSectionPath } from "@/Lib/SettingsSections";
import type { DaemonExit } from "@/Types/Daemon";

/**
 * After the backend came back from an unclean exit (a crash ends it without a log of its own), how it
 * ended: its supervisor recorded the exit code or signal and the end of its stderr. Shown until dismissed.
 */
export function LastExitNotice() {
  const { t, i18n } = useTranslation();
  const [exit, setExit] = useState<DaemonExit | null>(null);
  const [detailsOpen, setDetailsOpen] = useState(false);

  useEffect(() => {
    let live = true;
    api
      .lastDaemonExit()
      .then((record) => {
        if (live) setExit(record);
      })
      .catch((err: unknown) => console.warn("Could not read the previous backend exit", err));
    return () => {
      live = false;
    };
  }, []);

  if (exit == null) return null;
  const how =
    exit.exitCode != null
      ? t("backendExit.code", { code: formatExitCode(exit.exitCode) })
      : exit.signal != null
        ? t("backendExit.signal", { signal: exit.signal })
        : t("backendExit.notStarted");
  const when = new Date(exit.exitedAt).toLocaleString(i18n.language);

  const dismiss = () => {
    setExit(null);
    void api.dismissDaemonExit().catch((err: unknown) => console.warn("Could not dismiss the backend exit", err));
  };

  return (
    <div className="border-b border-warn/20 bg-warn-soft px-4 py-1.5 text-sm text-warn">
      <div className="flex items-center gap-2">
        <span className="font-medium">{t("backendExit.title")}</span>
        <span className="min-w-0 truncate">{t("backendExit.detail", { how, when })}</span>
        <Link
          to={settingsSectionPath("logs", { source: "exit" })}
          className="ml-auto shrink-0 rounded px-2 py-0.5 text-xs font-medium underline-offset-2 hover:underline"
        >
          {t("backendExit.openLogs")}
        </Link>
        <button
          type="button"
          onClick={() => setDetailsOpen((open) => !open)}
          className="shrink-0 rounded px-2 py-0.5 text-xs font-medium underline-offset-2 hover:underline"
        >
          {detailsOpen ? t("backendExit.hideDetails") : t("backendExit.showDetails")}
        </button>
        <button
          type="button"
          onClick={dismiss}
          className="shrink-0 rounded px-2 py-0.5 text-xs font-medium underline-offset-2 hover:underline"
        >
          {t("backendExit.dismiss")}
        </button>
      </div>
      {detailsOpen && (
        <div className="mt-1.5 space-y-1 pb-1">
          <pre className="max-h-48 overflow-auto whitespace-pre-wrap rounded border border-warn/20 bg-surface px-2 py-1.5 font-mono text-xs text-ink-2">
            {exit.stderrTail.trim().length > 0 ? exit.stderrTail : t("backendExit.noOutput")}
          </pre>
          <p className="text-xs">{t("backendExit.logHint")}</p>
        </div>
      )}
    </div>
  );
}
