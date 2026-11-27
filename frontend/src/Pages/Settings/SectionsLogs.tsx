import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Bug, Check, Copy, Download, ExternalLink, RefreshCw, ScrollText, ShieldCheck } from "lucide-react";
import { formatDaemonLogEntry, formatLocalLogTime } from "@backend/Lib/Server/LogFormat";
import { Button, EmptyState, cn } from "@/Components/Ui";
import { buildGitHubIssueUrl } from "@/Features/Backend/Feedback";
import { writePlainText } from "@/Features/Export/Clipboard";
import { saveFile } from "@/Features/Export/Download";
import { api } from "@/Lib/Api/Client";
import { isAbortLike, readError } from "@/Lib/Errors";
import { messageText, type UiMessage } from "@/Lib/I18n/Message";
import type {
  DaemonLogLevel,
  DaemonLogLevelFilter,
  DaemonLogSource,
  DaemonLogsResponse,
} from "@/Types/Daemon";

const SOURCES: DaemonLogSource[] = ["app", "stderr", "exit"];
const LEVELS: DaemonLogLevelFilter[] = ["all", "warn", "error"];
const LIVE_POLL_MS = 2000;

const LEVEL_STYLES: Record<DaemonLogLevel, string> = {
  fatal: "bg-danger-soft text-danger",
  error: "bg-danger-soft text-danger",
  warn: "bg-warn-soft text-warn",
  info: "bg-surface-2 text-ink-2",
  debug: "bg-surface-2 text-muted",
  raw: "bg-surface-2 text-muted",
};

export function LogsSection({
  initialSource,
  onSuccess,
  onError,
}: {
  initialSource?: DaemonLogSource;
  onSuccess: (msg: UiMessage) => void;
  onError: (msg: UiMessage) => void;
}) {
  const { t, i18n } = useTranslation();
  const [source, setSource] = useState<DaemonLogSource>(initialSource ?? "app");
  const [level, setLevel] = useState<DaemonLogLevelFilter>("all");
  const [keyword, setKeyword] = useState("");
  const [live, setLive] = useState(false);
  const [data, setData] = useState<DaemonLogsResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [copied, setCopied] = useState(false);
  const [loadError, setLoadError] = useState<UiMessage | null>(null);
  const logBoxRef = useRef<HTMLDivElement>(null);
  const stickToBottomRef = useRef(true);
  const requestControllerRef = useRef<AbortController | null>(null);
  const requestSeqRef = useRef(0);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    if (initialSource != null) setSource(initialSource);
  }, [initialSource]);

  useEffect(() => {
    return () => {
      requestControllerRef.current?.abort();
      if (copyTimerRef.current != null) window.clearTimeout(copyTimerRef.current);
    };
  }, []);

  const loadLogs = useCallback(
    async (opts?: { silent?: boolean }) => {
      const silent = opts?.silent === true;
      requestControllerRef.current?.abort();
      const controller = new AbortController();
      requestControllerRef.current = controller;
      const seq = ++requestSeqRef.current;

      if (!silent) setLoading(true);
      setLoadError(null);
      try {
        const response = await api.getDaemonLogs({ source, level, limit: 250 }, controller.signal);
        if (requestSeqRef.current === seq) setData(response);
      } catch (err) {
        if (!isAbortLike(err) && requestSeqRef.current === seq) setLoadError(readError(err));
      } finally {
        if (requestSeqRef.current === seq) setLoading(false);
      }
    },
    [source, level],
  );

  useEffect(() => {
    stickToBottomRef.current = true;
    void loadLogs();
  }, [loadLogs]);

  // Live tail: poll every 2s while enabled and tab is visible; refresh immediately on tab return.
  useEffect(() => {
    if (!live) return;
    const pollIfVisible = () => {
      if (document.hidden) return;
      void loadLogs({ silent: true });
    };
    const timer = window.setInterval(pollIfVisible, LIVE_POLL_MS);
    const onVisibilityChange = () => {
      if (!document.hidden) void loadLogs({ silent: true });
    };
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [live, loadLogs]);

  const visibleEntries = useMemo(() => {
    const entries = data?.entries ?? [];
    const trimmed = keyword.trim().toLowerCase();
    if (trimmed.length === 0) return entries;
    return entries.filter(
      (entry) =>
        entry.message.toLowerCase().includes(trimmed) ||
        (entry.module?.toLowerCase().includes(trimmed) ?? false) ||
        entry.level.toLowerCase().includes(trimmed),
    );
  }, [data, keyword]);

  // Keep scrolled to the newest line when stickToBottom is active (never jump when toggling Live off).
  useEffect(() => {
    const box = logBoxRef.current;
    if (box == null || !stickToBottomRef.current) return;
    box.scrollTop = box.scrollHeight;
  }, [visibleEntries]);

  const handleLogScroll = () => {
    const box = logBoxRef.current;
    if (box == null) return;
    const distanceFromBottom = box.scrollHeight - box.scrollTop - box.clientHeight;
    stickToBottomRef.current = distanceFromBottom < 32;
  };

  const handleToggleLive = () => {
    const next = !live;
    setLive(next);
    if (next) {
      stickToBottomRef.current = true;
      const box = logBoxRef.current;
      if (box != null) box.scrollTop = box.scrollHeight;
      void loadLogs({ silent: true });
    }
  };

  const handleExport = async () => {
    setExporting(true);
    try {
      const bundle = await api.exportDaemonDiagnostics();
      saveFile(new Blob([bundle.content], { type: "text/plain;charset=utf-8" }), bundle.fileName);
      onSuccess({ key: "settings.logsExported", values: { file: bundle.fileName } });
    } catch (err) {
      onError(readError(err));
    } finally {
      setExporting(false);
    }
  };

  const handleReportGitHub = async () => {
    setExporting(true);
    try {
      const bundle = await api.exportDaemonDiagnostics();
      saveFile(new Blob([bundle.content], { type: "text/plain;charset=utf-8" }), bundle.fileName);
      const url = buildGitHubIssueUrl(bundle, i18n.language);
      window.open(url, "_blank", "noopener,noreferrer");
      onSuccess({ key: "settings.logsReported", values: { file: bundle.fileName } });
    } catch (err) {
      onError(readError(err));
    } finally {
      setExporting(false);
    }
  };

  const handleCopy = async () => {
    if (visibleEntries.length === 0) return;
    try {
      await writePlainText(visibleEntries.map(formatDaemonLogEntry).join("\n"));
      setCopied(true);
      if (copyTimerRef.current != null) window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = window.setTimeout(() => {
        setCopied(false);
        copyTimerRef.current = null;
      }, 1800);
    } catch (err) {
      onError(readError(err));
    }
  };

  const sourceLabel = (value: DaemonLogSource) =>
    value === "app"
      ? t("settings.logsSourceApp")
      : value === "stderr"
        ? t("settings.logsSourceStderr")
        : t("settings.logsSourceExit");

  const levelLabel = (value: DaemonLogLevelFilter) =>
    value === "all"
      ? t("settings.logsLevelAll")
      : value === "warn"
        ? t("settings.logsLevelWarn")
        : t("settings.logsLevelError");

  return (
    <section>
      <div className="mb-6 flex flex-wrap items-start justify-between gap-4 border-b border-line pb-5">
        <div className="min-w-0">
          <h1 className="text-lg font-semibold tracking-tight text-ink">{t("settings.navLogs")}</h1>
          <p className="mt-1 text-sm text-muted">{t("settings.logsDesc")}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="secondary" disabled={exporting} onClick={() => void handleExport()}>
            <Download size={14} />
            {t("settings.logsExport")}
          </Button>
          <Button variant="primary" disabled={exporting} onClick={() => void handleReportGitHub()}>
            <Bug size={14} />
            {t("settings.logsReportGitHub")}
            <ExternalLink size={13} />
          </Button>
        </div>
      </div>

      <div className="mb-4 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-lg border border-line bg-paper px-3.5 py-2.5 text-xs text-muted">
        <span className="inline-flex items-center gap-1.5 text-ink-2">
          <ShieldCheck size={14} className="shrink-0 text-ok" />
          {t("settings.logsRedactionHint")}
        </span>
        {data != null && (
          <span className="ml-auto font-mono text-[11px] text-faint">
            CiteMine {data.environment.version}
            {data.environment.commitHash != null ? ` (${data.environment.commitHash})` : ""} ·{" "}
            {data.environment.platform} {data.environment.arch} · Node {data.environment.nodeVersion}
          </span>
        )}
      </div>

      <div className="mb-3 flex flex-wrap items-center gap-2">
        <div className="inline-flex rounded-md border border-line bg-paper p-0.5" role="tablist">
          {SOURCES.map((item) => (
            <button
              key={item}
              type="button"
              role="tab"
              aria-selected={source === item}
              onClick={() => setSource(item)}
              className={cn(
                "rounded px-2.5 py-1 text-xs font-medium transition-colors",
                source === item ? "bg-surface text-ink shadow-xs" : "text-muted hover:text-ink",
              )}
            >
              {sourceLabel(item)}
            </button>
          ))}
        </div>

        {source === "app" && (
          <div className="inline-flex rounded-md border border-line bg-paper p-0.5">
            {LEVELS.map((item) => (
              <button
                key={item}
                type="button"
                aria-pressed={level === item}
                onClick={() => setLevel(item)}
                className={cn(
                  "rounded px-2 py-1 text-xs transition-colors",
                  level === item ? "bg-surface font-medium text-ink shadow-xs" : "text-muted hover:text-ink",
                )}
              >
                {levelLabel(item)}
              </button>
            ))}
          </div>
        )}

        <div className="min-w-44 flex-1 sm:max-w-xs">
          <input
            type="search"
            value={keyword}
            onChange={(event) => setKeyword(event.target.value)}
            placeholder={t("settings.logsFilterPlaceholder")}
            aria-label={t("settings.logsFilterPlaceholder")}
            className="h-8 w-full rounded-md border border-line bg-surface px-2.5 text-xs text-ink placeholder:text-faint focus:border-accent focus:outline-none"
          />
        </div>

        <div className="ml-auto flex items-center gap-1.5">
          <Button variant={live ? "soft" : "secondary"} size="sm" aria-pressed={live} onClick={handleToggleLive}>
            <span
              aria-hidden
              className={cn("h-2 w-2 rounded-full", live ? "animate-pulse bg-ok" : "bg-line-strong")}
            />
            {t("settings.logsLive")}
          </Button>
          <Button variant="secondary" size="sm" disabled={visibleEntries.length === 0} onClick={() => void handleCopy()}>
            {copied ? <Check size={13} /> : <Copy size={13} />}
            {copied ? t("search.copied") : t("settings.logsCopy")}
          </Button>
          <Button variant="secondary" size="sm" disabled={loading} onClick={() => void loadLogs()}>
            <RefreshCw size={13} className={loading ? "animate-spin" : ""} />
            {t("settings.refresh")}
          </Button>
        </div>
      </div>

      {data?.fileName != null && (
        <div className="mb-2 flex items-center justify-between text-xs text-faint">
          <span className="font-mono">{data.fileName}</span>
          <span>
            {t("settings.logsLineCount", {
              shown: visibleEntries.length,
              total: data.totalLines,
            })}
            {data.truncated ? ` · ${t("settings.logsTruncated")}` : ""}
          </span>
        </div>
      )}

      {loadError != null ? (
        <div role="alert" className="rounded-lg border border-danger/30 bg-danger-soft px-4 py-3 text-sm text-danger">
          {messageText(loadError)}
        </div>
      ) : loading && data == null ? (
        <div className="py-12 text-center text-sm text-muted">{t("common.loading")}</div>
      ) : visibleEntries.length === 0 ? (
        <EmptyState
          icon={ScrollText}
          title={t("settings.logsEmptyTitle")}
          description={t("settings.logsEmptyDesc")}
          className="mt-6"
        />
      ) : (
        <div
          ref={logBoxRef}
          onScroll={handleLogScroll}
          className="max-h-[460px] overflow-auto rounded-lg border border-line bg-paper p-2 font-mono text-xs leading-relaxed"
        >
          {visibleEntries.map((entry, index) => (
            <div
              key={`${entry.time ?? "raw"}-${index}`}
              className="flex items-start gap-2 rounded px-2 py-1 hover:bg-surface"
            >
              {entry.time != null && (
                <span className="shrink-0 text-[11px] text-faint" title={entry.time}>
                  {formatLocalLogTime(entry.time)}
                </span>
              )}
              <span
                className={cn(
                  "shrink-0 rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase leading-none",
                  LEVEL_STYLES[entry.level],
                )}
              >
                {entry.level}
              </span>
              {entry.module != null && <span className="shrink-0 text-[11px] text-accent-ink">[{entry.module}]</span>}
              <span className="min-w-0 flex-1 whitespace-pre-wrap break-all text-ink-2">{entry.message}</span>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
