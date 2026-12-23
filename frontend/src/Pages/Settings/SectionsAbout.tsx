import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  Check,
  Copy,
  Cpu,
  Download,
  ExternalLink,
  FolderOpen,
  GitCommitHorizontal,
  Info,
  RefreshCw,
  ScrollText,
  Shield,
  Tag,
} from "lucide-react";
import { LogoMark, Wordmark } from "@/Components/Brand";
import { Button } from "@/Components/Ui";
import { writePlainText } from "@/Features/Export/Clipboard";
import { api } from "@/Lib/Api/Client";
import { isAbortLike, readError } from "@/Lib/Errors";
import { messageText, type UiMessage } from "@/Lib/I18n/Message";
import {
  checkDesktopForUpdates,
  getDesktopUpdateState,
  installDesktopUpdate,
  isDesktopApp,
  subscribeDesktopUpdateState,
  type DesktopUpdateState,
} from "@/Lib/Platform";
import type { DaemonAbout, DaemonRuntimeMode, DaemonUpdateCheck } from "@/Types/Daemon";
import { TelemetrySetting } from "@/Features/Telemetry/TelemetrySetting";
import { DataDirControl } from "@/Features/Settings/DataDirControl";

const MODE_LABEL_KEYS: Record<DaemonRuntimeMode, string> = {
  dev: "settings.aboutModeDev",
  bundle: "settings.aboutModeBundle",
  release: "settings.aboutModeRelease",
  sea: "settings.aboutModeSea",
};

function formatBuildTime(iso: string, language: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return new Intl.DateTimeFormat(language.startsWith("zh") ? "zh-CN" : "en-US", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).format(date);
}

function buildCopySummary(about: DaemonAbout, desktop: boolean): string {
  const { environment, license, dependencies } = about;
  const lines = [
    `CiteMine v${environment.version}`,
    ...(environment.commitHash != null ? [`Commit: ${environment.commitHash}`] : []),
    ...(environment.build != null ? [`Build: ${environment.build}`] : []),
    `Mode: ${environment.runtimeMode}`,
    ...(environment.builtAt != null ? [`Built: ${environment.builtAt}`] : []),
    `Platform: ${environment.platform} ${environment.arch} (OS ${environment.osRelease})`,
    `Node: ${environment.nodeVersion}`,
    `Client: ${desktop ? "Desktop (Electron)" : "Web"}`,
    `License: ${license}`,
    ...dependencies.map((dep) => `${dep.name}: ${dep.version}`),
  ];
  return lines.join("\n");
}

const DOCKER_UPGRADE_CMD =
  "git pull && CITEMINE_COMMIT_HASH=$(git rev-parse --short HEAD) docker compose up -d --build";

export function AboutSection({
  onOpenLogs,
  onSuccess,
  onError,
}: {
  onOpenLogs: () => void;
  onSuccess: (msg: UiMessage) => void;
  onError: (msg: UiMessage) => void;
}) {
  const { t, i18n } = useTranslation();
  const [about, setAbout] = useState<DaemonAbout | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<UiMessage | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [desktopUpdate, setDesktopUpdate] = useState<DesktopUpdateState | null>(null);
  const [daemonUpdate, setDaemonUpdate] = useState<DaemonUpdateCheck | null>(null);
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [installingUpdate, setInstallingUpdate] = useState(false);
  const [updateBusyMessage, setUpdateBusyMessage] = useState<string | null>(null);
  const copyTimerRef = useRef<number | null>(null);
  const desktop = isDesktopApp();
  const hasDesktopUpdater = desktop && window.citemineDesktop?.checkForUpdates != null;

  const loadAbout = useCallback(async (signal?: AbortSignal) => {
    setLoading(true);
    setLoadError(null);
    try {
      const data = await api.getDaemonAbout(signal);
      if (signal?.aborted !== true) setAbout(data);
    } catch (err) {
      if (!isAbortLike(err) && signal?.aborted !== true) setLoadError(readError(err));
    } finally {
      if (signal?.aborted !== true) setLoading(false);
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void loadAbout(controller.signal);
    if (hasDesktopUpdater) {
      void getDesktopUpdateState()
        .then((next) => {
          if (!controller.signal.aborted && next != null) setDesktopUpdate(next);
        })
        .catch((err: unknown) => console.warn("Could not read desktop update state:", err));
      const unsubscribe = subscribeDesktopUpdateState((next) => {
        setDesktopUpdate(next);
        setUpdateBusyMessage(null);
      });
      return () => {
        controller.abort();
        unsubscribe();
        if (copyTimerRef.current != null) window.clearTimeout(copyTimerRef.current);
      };
    }
    void api
      .checkDaemonUpdate(false, controller.signal)
      .then((res) => {
        if (controller.signal.aborted) return;
        if (res.error != null) console.warn("Passive daemon update check failed:", res.error);
        else setDaemonUpdate(res);
      })
      .catch((err: unknown) => {
        if (!isAbortLike(err)) console.warn("Passive daemon update check failed:", err);
      });
    return () => {
      controller.abort();
      if (copyTimerRef.current != null) window.clearTimeout(copyTimerRef.current);
    };
  }, [hasDesktopUpdater, loadAbout]);

  const handleCheckUpdate = async () => {
    setCheckingUpdate(true);
    setUpdateBusyMessage(null);
    try {
      if (hasDesktopUpdater && desktopUpdate?.status !== "disabled") {
        const next = await checkDesktopForUpdates();
        if (next != null) {
          setDesktopUpdate(next);
          if (next.status !== "disabled") return;
        }
      }
      const res = await api.checkDaemonUpdate(true);
      setDaemonUpdate(res);
    } catch (err) {
      onError(readError(err));
    } finally {
      setCheckingUpdate(false);
    }
  };

  const handleInstallUpdate = async () => {
    setInstallingUpdate(true);
    setUpdateBusyMessage(null);
    try {
      const outcome = await installDesktopUpdate();
      if (!outcome.ok) {
        setUpdateBusyMessage(outcome.message ?? (outcome.busy === true ? t("settings.aboutUpdateBusy") : null));
      }
    } catch (err) {
      onError(readError(err));
    } finally {
      setInstallingUpdate(false);
    }
  };

  const copyValue = async (key: string, text: string, successKey: string) => {
    try {
      await writePlainText(text);
      setCopiedKey(key);
      if (copyTimerRef.current != null) window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = window.setTimeout(() => {
        setCopiedKey(null);
        copyTimerRef.current = null;
      }, 1800);
      onSuccess({ key: successKey });
    } catch (err) {
      onError(readError(err));
    }
  };

  if (loadError != null && about == null) {
    return (
      <section className="space-y-4">
        <div role="alert" className="rounded-lg border border-danger/30 bg-danger-soft px-4 py-3 text-sm text-danger">
          {messageText(loadError)}
        </div>
        <Button variant="secondary" icon={RefreshCw} onClick={() => void loadAbout()}>
          {t("common.retry")}
        </Button>
      </section>
    );
  }

  const env = about?.environment;
  const runtimeLabel = env != null ? t(MODE_LABEL_KEYS[env.runtimeMode]) : "…";
  const shortModeTag = env?.runtimeMode === "dev" ? "dev" : env?.runtimeMode;

  const buildItems = [
    {
      key: "version",
      label: t("settings.aboutVersion"),
      value: env != null ? `v${env.version}` : "…",
      mono: true,
    },
    {
      key: "commitHash",
      label: t("settings.aboutCommitHash"),
      value: env == null ? "…" : (env.commitHash ?? t("settings.aboutNotAvailable")),
      mono: true,
      copyable: env?.commitHash ?? undefined,
    },
    {
      key: "buildHash",
      label: t("settings.aboutBuildHash"),
      value: env == null ? "…" : (env.build ?? t("settings.aboutNotAvailable")),
      mono: true,
      copyable: env?.build ?? undefined,
    },
    {
      key: "runtimeMode",
      label: t("settings.aboutRuntimeMode"),
      value: runtimeLabel,
      mono: false,
    },
    {
      key: "buildTime",
      label: t("settings.aboutBuildTime"),
      value:
        env == null
          ? "…"
          : env.builtAt != null
            ? formatBuildTime(env.builtAt, i18n.language)
            : t("settings.aboutDevLive"),
      mono: env?.builtAt != null,
    },
    {
      key: "platform",
      label: t("settings.aboutPlatform"),
      value: env != null ? `${env.platform} ${env.arch} · OS ${env.osRelease}` : "…",
      mono: true,
    },
    {
      key: "node",
      label: t("settings.aboutNodeVersion"),
      value: env?.nodeVersion ?? "…",
      mono: true,
    },
    {
      key: "client",
      label: t("settings.aboutClient"),
      value: t(desktop ? "settings.aboutClientDesktop" : "settings.aboutClientWeb"),
      mono: false,
    },
  ];

  const pathItems = [
    { key: "dataDir", label: t("settings.aboutPathDataDir"), value: about?.paths.dataDir },
    { key: "databasePath", label: t("settings.aboutPathDatabase"), value: about?.paths.databasePath },
    { key: "logDir", label: t("settings.aboutPathLogDir"), value: about?.paths.logDir },
    { key: "resourcesDir", label: t("settings.aboutPathResourcesDir"), value: about?.paths.resourcesDir },
    { key: "execPath", label: t("settings.aboutPathExecPath"), value: about?.paths.execPath },
  ];

  return (
    <section className="space-y-6">
      {/* App Branding Card */}
      <div className="rounded-xl border border-line bg-paper p-5 sm:p-6">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:gap-5">
          <div className="shrink-0">
            <LogoMark size={48} />
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2.5">
              <Wordmark className="text-xl" />
              {env != null && (
                <span className="inline-flex items-center rounded-md border border-accent/25 bg-accent-soft px-2.5 py-0.5 font-mono text-xs font-semibold text-accent-ink">
                  v{env.version}
                </span>
              )}
              {env != null && (env.commitHash != null || shortModeTag != null) && (
                <span className="inline-flex items-center gap-1 rounded-md border border-line bg-surface px-2 py-0.5 font-mono text-xs text-muted">
                  <GitCommitHorizontal size={13} className="shrink-0" />
                  {env.commitHash != null ? `${env.commitHash} (${shortModeTag})` : shortModeTag}
                </span>
              )}
              {env?.build != null && (
                <span className="inline-flex items-center rounded-md border border-line bg-surface px-2 py-0.5 font-mono text-xs text-muted">
                  build {env.build}
                </span>
              )}
              {about != null && (
                <span
                  title={t("settings.aboutLicense")}
                  className="inline-flex items-center rounded-md border border-line bg-surface px-2 py-0.5 text-xs text-muted"
                >
                  {about.license}
                </span>
              )}
            </div>

            <p className="mt-2 max-w-2xl text-sm leading-relaxed text-muted">{t("settings.aboutTagline")}</p>

            <div className="mt-4 flex flex-wrap items-center gap-2">
              <Button
                variant="secondary"
                size="sm"
                disabled={about == null || loading}
                onClick={() => {
                  if (about == null) return;
                  void copyValue("summary", buildCopySummary(about, desktop), "settings.aboutInfoCopied");
                }}
              >
                {copiedKey === "summary" ? <Check size={13} /> : <Copy size={13} />}
                {copiedKey === "summary" ? t("search.copied") : t("settings.aboutCopyInfo")}
              </Button>

              {about != null && (
                <>
                  <a
                    href={about.repositoryUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex h-7 items-center gap-1.5 rounded-md border border-line bg-surface px-2.5 text-xs font-medium text-ink-2 transition-colors hover:bg-surface-2 hover:text-ink"
                  >
                    {t("settings.aboutGitHub")}
                    <ExternalLink size={12} />
                  </a>
                  <a
                    href={about.releasesUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex h-7 items-center gap-1.5 rounded-md border border-line bg-surface px-2.5 text-xs font-medium text-ink-2 transition-colors hover:bg-surface-2 hover:text-ink"
                  >
                    <Tag size={12} />
                    {t("settings.aboutReleases")}
                    <ExternalLink size={12} />
                  </a>
                </>
              )}

              <Button
                variant="secondary"
                size="sm"
                loading={checkingUpdate || desktopUpdate?.status === "checking"}
                disabled={desktopUpdate?.status === "downloading"}
                onClick={() => void handleCheckUpdate()}
              >
                <RefreshCw size={13} />
                {checkingUpdate || desktopUpdate?.status === "checking"
                  ? t("settings.aboutCheckingUpdate")
                  : t("settings.aboutCheckUpdate")}
              </Button>

              <Button variant="ghost" size="sm" onClick={onOpenLogs}>
                <ScrollText size={13} />
                {t("settings.aboutOpenLogs")}
              </Button>
            </div>

            {hasDesktopUpdater &&
              desktopUpdate != null &&
              desktopUpdate.status !== "idle" &&
              desktopUpdate.status !== "disabled" && (
                <div className="mt-3 rounded-lg border border-line bg-surface px-3.5 py-2.5 text-xs text-ink-2">
                  {desktopUpdate.status === "checking" && <span>{t("settings.aboutCheckingUpdate")}</span>}
                  {desktopUpdate.status === "not-available" && (
                    <span className="text-muted">{t("settings.aboutUpdateUpToDate")}</span>
                  )}
                  {desktopUpdate.status === "downloading" && desktopUpdate.latestVersion != null && (
                    <span>
                      {t("settings.aboutUpdateDownloading", {
                        version: desktopUpdate.latestVersion,
                        percent: desktopUpdate.percent ?? 0,
                      })}
                    </span>
                  )}
                  {desktopUpdate.status === "available" && desktopUpdate.latestVersion != null && (
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-medium text-ink">
                        {t("settings.aboutUpdateAvailable", { version: desktopUpdate.latestVersion })}
                      </span>
                      <a
                        href={desktopUpdate.releaseUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 font-medium text-accent-ink hover:underline"
                      >
                        {t("settings.aboutUpdateDownloadPage")}
                        <ExternalLink size={12} />
                      </a>
                    </div>
                  )}
                  {desktopUpdate.status === "downloaded" && desktopUpdate.latestVersion != null && (
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-medium text-ink">
                        {t("settings.aboutUpdateReady", { version: desktopUpdate.latestVersion })}
                      </span>
                      <Button
                        variant="primary"
                        size="xs"
                        icon={Download}
                        loading={installingUpdate}
                        onClick={() => void handleInstallUpdate()}
                      >
                        {t("settings.aboutUpdateInstallNow")}
                      </Button>
                    </div>
                  )}
                  {desktopUpdate.status === "error" && (
                    <span className="text-danger">
                      {t("settings.aboutUpdateCheckFailed", { detail: desktopUpdate.message ?? "unknown" })}
                    </span>
                  )}
                  {updateBusyMessage != null && <p className="mt-1.5 text-warn">{updateBusyMessage}</p>}
                </div>
              )}

            {(!hasDesktopUpdater || desktopUpdate?.status === "disabled") && daemonUpdate != null && (
              <div className="mt-3 rounded-lg border border-line bg-surface px-3.5 py-2.5 text-xs text-ink-2">
                {daemonUpdate.error != null ? (
                  <span className="text-danger">
                    {t("settings.aboutUpdateCheckFailed", { detail: daemonUpdate.error })}
                  </span>
                ) : daemonUpdate.hasUpdate && daemonUpdate.latestVersion != null ? (
                  <div className="space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-medium text-ink">
                        {t("settings.aboutUpdateAvailable", { version: daemonUpdate.latestVersion })}
                      </span>
                      <a
                        href={daemonUpdate.releaseUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 font-medium text-accent-ink hover:underline"
                      >
                        {t("settings.aboutUpdateDownloadPage")}
                        <ExternalLink size={12} />
                      </a>
                    </div>
                    {daemonUpdate.deploymentKind === "docker" && (
                      <div className="space-y-1.5 border-t border-line pt-2">
                        <p className="text-muted">{t("settings.aboutUpdateDockerHint")}</p>
                        <div className="flex items-center justify-between gap-2 rounded bg-paper px-2.5 py-1.5 font-mono text-[11px] text-ink">
                          <code className="truncate">{DOCKER_UPGRADE_CMD}</code>
                          <button
                            type="button"
                            onClick={() =>
                              void copyValue(
                                "docker-upgrade",
                                DOCKER_UPGRADE_CMD,
                                "settings.aboutUpdateDockerCmdCopied",
                              )
                            }
                            className="shrink-0 rounded p-1 text-faint transition-colors hover:bg-surface-2 hover:text-ink"
                            aria-label={t("common.copy")}
                            title={t("common.copy")}
                          >
                            {copiedKey === "docker-upgrade" ? (
                              <Check size={12} className="text-ok" />
                            ) : (
                              <Copy size={12} />
                            )}
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                ) : (
                  <span className="text-muted">{t("settings.aboutUpdateUpToDate")}</span>
                )}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Build & Runtime */}
      <div className="space-y-3">
        <SectionTitle icon={Info}>{t("settings.aboutBuildSection")}</SectionTitle>
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          {buildItems.map((item) => (
            <div
              key={item.key}
              className="flex items-center justify-between gap-3 rounded-lg border border-line bg-paper px-3.5 py-2.5"
            >
              <span className="shrink-0 text-xs font-medium text-muted">{item.label}</span>
              <div className="flex min-w-0 items-center gap-1.5">
                <span
                  className={`truncate text-sm text-ink ${item.mono ? "font-mono text-[13px]" : ""}`}
                  title={item.value}
                >
                  {item.value}
                </span>
                {item.copyable != null && (
                  <button
                    type="button"
                    onClick={() => {
                      const text = item.copyable;
                      if (text != null) void copyValue(item.key, text, "settings.aboutInfoCopied");
                    }}
                    className="shrink-0 rounded p-1 text-faint transition-colors hover:bg-surface-2 hover:text-ink"
                    aria-label={`${t("common.copy")} ${item.label}`}
                    title={t("common.copy")}
                  >
                    {copiedKey === item.key ? <Check size={13} className="text-ok" /> : <Copy size={13} />}
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Core Engine & Dependencies */}
      <div className="space-y-3">
        <SectionTitle icon={Cpu}>{t("settings.aboutDependencies")}</SectionTitle>
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          {(about?.dependencies ?? []).map((dep) => (
            <div
              key={dep.name}
              className="flex items-center justify-between gap-3 rounded-lg border border-line bg-paper px-3.5 py-2.5"
            >
              <span className="truncate font-mono text-xs text-muted">{dep.name}</span>
              <span className="shrink-0 font-mono text-[13px] text-ink">v{dep.version}</span>
            </div>
          ))}
          {about == null && (
            <div className="col-span-full rounded-lg border border-line bg-paper px-3.5 py-3 text-sm text-muted">
              {t("common.loading")}
            </div>
          )}
        </div>
      </div>

      {/* System Paths */}
      <div className="space-y-3">
        <SectionTitle icon={FolderOpen}>{t("settings.aboutPaths")}</SectionTitle>
        <div className="space-y-2">
          {pathItems.map((item) => (
            <div
              key={item.key}
              className="group rounded-lg border border-line bg-paper px-3.5 py-2.5 transition-colors hover:border-line-strong"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-muted">{item.label}</span>
                {item.value != null && (
                  <button
                    type="button"
                    onClick={() => {
                      const text = item.value;
                      if (text != null) void copyValue(`path:${item.key}`, text, "settings.aboutPathCopied");
                    }}
                    className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-xs text-faint transition-colors hover:bg-surface-2 hover:text-ink"
                    aria-label={`${t("settings.aboutCopyPath")}: ${item.label}`}
                    title={t("settings.aboutCopyPath")}
                  >
                    {copiedKey === `path:${item.key}` ? <Check size={12} className="text-ok" /> : <Copy size={12} />}
                    <span>{copiedKey === `path:${item.key}` ? t("search.copied") : t("common.copy")}</span>
                  </button>
                )}
              </div>
              <p className="mt-1 break-all font-mono text-xs leading-relaxed text-ink-2">{item.value ?? "…"}</p>
              {item.key === "dataDir" && <DataDirControl onSuccess={onSuccess} onError={onError} />}
            </div>
          ))}
        </div>
      </div>

      {/* Data & Privacy */}
      <div className="space-y-3 border-t border-line pt-5">
        <SectionTitle icon={Shield}>{t("settings.aboutPrivacyTitle")}</SectionTitle>
        <p className="max-w-2xl text-sm leading-relaxed text-muted">{t("settings.aboutPrivacyDesc")}</p>
        <TelemetrySetting onError={onError} />
      </div>
    </section>
  );
}

function SectionTitle({ icon: Icon, children }: { icon: typeof Info; children: React.ReactNode }) {
  return (
    <h2 className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-muted">
      <Icon size={14} className="shrink-0" />
      <span>{children}</span>
    </h2>
  );
}
