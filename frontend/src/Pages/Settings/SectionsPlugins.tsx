import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  AlertTriangle,
  Check,
  Copy,
  FolderOpen,
  Link2,
  Puzzle,
  RefreshCw,
  RotateCw,
  Trash2,
  Upload,
} from "lucide-react";
import { fetchEventSource } from "@microsoft/fetch-event-source";
import { ErrorBoundary } from "@/Components/ErrorBoundary";
import { Badge, Button, cn, type BadgeTone } from "@/Components/Ui";
import { apiUrl, authHeaders } from "@/Lib/Api/Base";
import { api } from "@/Lib/Api/Client";
import type { PluginInfo, PluginMutationResponse, PluginStatus } from "@/Lib/Api/Types";
import { isAbortLike, readError } from "@/Lib/Errors";
import type { UiMessage } from "@/Lib/I18n/Message";
import { CheckboxField } from "./Fields";

const PLUGIN_CHANNEL_NAME = "citemine:plugins";
const CURRENT_TAB_ID = `${Date.now()}-${Math.random().toString(36).slice(2)}`;

export function notifyPluginChannelUpdated(): void {
  if (typeof BroadcastChannel === "undefined") return;
  try {
    const ch = new BroadcastChannel(PLUGIN_CHANNEL_NAME);
    ch.postMessage({ type: "plugins_updated", senderTabId: CURRENT_TAB_ID, at: Date.now() });
    ch.close();
  } catch {
    /* ignore */
  }
}

export function usePluginUpdatesSubscription(onUpdated: () => void): void {
  useEffect(() => {
    let channel: BroadcastChannel | null = null;
    if (typeof BroadcastChannel !== "undefined") {
      try {
        channel = new BroadcastChannel(PLUGIN_CHANNEL_NAME);
        channel.onmessage = (event: MessageEvent) => {
          const data: unknown = event.data;
          if (data != null && typeof data === "object" && "senderTabId" in data && data.senderTabId === CURRENT_TAB_ID) {
            return;
          }
          onUpdated();
        };
      } catch {
        channel = null;
      }
    }

    const ac = new AbortController();
    if (typeof window !== "undefined" && typeof window.fetch === "function" && import.meta.env["VITEST"] == null) {
      void fetchEventSource(apiUrl("/api/plugins/events"), {
        method: "GET",
        headers: authHeaders(),
        signal: ac.signal,
        openWhenHidden: true,
        onmessage(msg) {
          if (msg.event === "plugins_updated") onUpdated();
        },
        onerror() {
          /* retry quietly with default backoff */
        },
      }).catch(() => undefined);
    }

    return () => {
      channel?.close();
      ac.abort();
    };
  }, [onUpdated]);
}

function statusBadgeProps(status: PluginStatus, t: (key: string) => string): { tone: BadgeTone; label: string } {
  switch (status) {
    case "active":
      return { tone: "ok", label: t("settings.pluginsStatusActive") };
    case "disabled":
      return { tone: "neutral", label: t("settings.pluginsStatusDisabled") };
    case "incompatible":
      return { tone: "warn", label: t("settings.pluginsStatusIncompatible") };
    case "error":
      return { tone: "danger", label: t("settings.pluginsStatusError") };
  }
}

export function PluginsSection({
  canOpenLocalFolder = true,
  externalRefreshTick = 0,
  onCatalogChanged,
  onSuccess,
  onError,
}: {
  canOpenLocalFolder?: boolean;
  externalRefreshTick?: number;
  onCatalogChanged: () => Promise<void> | void;
  onSuccess: (msg: UiMessage) => void;
  onError: (msg: UiMessage) => void;
}) {
  const { t } = useTranslation();
  const [plugins, setPlugins] = useState<PluginInfo[]>([]);
  const [pluginsDir, setPluginsDir] = useState("");
  const [safeMode, setSafeMode] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [confirmUninstallId, setConfirmUninstallId] = useState<string | null>(null);
  const [copiedDir, setCopiedDir] = useState(false);
  const [dragActive, setDragActive] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const loadList = useCallback(
    async (signal?: AbortSignal) => {
      try {
        const res = await api.getPlugins(signal);
        setPlugins(res.plugins);
        setPluginsDir(res.pluginsDir);
        setSafeMode(res.safeMode);
      } catch (err) {
        if (!isAbortLike(err)) onError(readError(err));
      } finally {
        setLoading(false);
      }
    },
    [onError],
  );

  useEffect(() => {
    const ac = new AbortController();
    void loadList(ac.signal);
    return () => ac.abort();
  }, [loadList, externalRefreshTick]);

  const applyMutation = async (
    key: string,
    fn: () => Promise<PluginMutationResponse>,
    msg: (res: PluginMutationResponse) => UiMessage,
    targetPluginId?: string,
  ) => {
    setBusyKey(key);
    try {
      const res = await fn();
      setPlugins(res.plugins);
      setPluginsDir(res.pluginsDir);
      setSafeMode(res.safeMode);
      setConfirmUninstallId(null);
      notifyPluginChannelUpdated();
      await onCatalogChanged();

      if (targetPluginId != null) {
        const target = res.plugins.find((p) => p.id === targetPluginId);
        if (
          target != null &&
          target.enabled &&
          (target.status === "error" || target.status === "incompatible" || (target.error != null && target.error.length > 0))
        ) {
          onError(target.error ?? `${target.name}: ${target.status}`);
          return;
        }
      }
      onSuccess(msg(res));
    } catch (err) {
      onError(readError(err));
    } finally {
      setBusyKey(null);
    }
  };

  const handleImportFile = async (file: File) => {
    await applyMutation(
      "import",
      () => api.importPluginZip(file),
      () => ({ key: "settings.pluginsImportedMsg" }),
    );
  };

  const handleRefreshAll = async () => {
    await applyMutation(
      "reload_all",
      () => api.mutatePlugins({ action: "reload_all" }),
      (res) => ({
        key: "settings.pluginsReloadedAllMsg",
        values: { active: res.plugins.filter((p) => p.status === "active").length },
      }),
    );
  };

  const handleOpenDir = async () => {
    setBusyKey("open_dir");
    try {
      const res = await api.openPluginsDir();
      setPluginsDir(res.pluginsDir);
      onSuccess({ key: "settings.pluginsOpenedDirMsg" });
    } catch (err) {
      onError(readError(err));
    } finally {
      setBusyKey(null);
    }
  };

  const handleCopyPath = async () => {
    if (pluginsDir.length === 0 || typeof navigator === "undefined" || navigator.clipboard == null) return;
    try {
      await navigator.clipboard.writeText(pluginsDir);
      setCopiedDir(true);
      window.setTimeout(() => setCopiedDir(false), 1800);
      onSuccess({ key: "settings.aboutPathCopied" });
    } catch {
      /* ignore clipboard denial */
    }
  };

  return (
    <section className="space-y-5">
      <div className="border-b border-line pb-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            <h1 className="text-lg font-semibold tracking-tight text-ink">{t("settings.pluginsTitle")}</h1>
            <p className="mt-1.5 max-w-2xl text-sm leading-6 text-muted">{t("settings.pluginsDesc")}</p>
          </div>
          <div className="flex shrink-0 flex-wrap items-center gap-2">
            <input
              ref={fileInputRef}
              type="file"
              accept=".zip,application/zip"
              className="hidden"
              data-testid="plugin-zip-input"
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = "";
                if (file != null) void handleImportFile(file);
              }}
            />
            <Button
              variant="primary"
              icon={Upload}
              loading={busyKey === "import"}
              disabled={busyKey != null}
              onClick={() => fileInputRef.current?.click()}
            >
              {busyKey === "import" ? t("settings.pluginsImporting") : t("settings.pluginsImportZip")}
            </Button>
            <Button
              variant="secondary"
              icon={RefreshCw}
              loading={busyKey === "reload_all"}
              disabled={busyKey != null}
              onClick={() => void handleRefreshAll()}
            >
              {t("settings.pluginsRefresh")}
            </Button>
            {canOpenLocalFolder && (
              <Button
                variant="secondary"
                icon={FolderOpen}
                loading={busyKey === "open_dir"}
                disabled={busyKey != null}
                onClick={() => void handleOpenDir()}
              >
                {t("settings.pluginsOpenDir")}
              </Button>
            )}
          </div>
        </div>

        {pluginsDir.length > 0 && (
          <div className="mt-3 flex flex-wrap items-center gap-2 text-xs text-muted">
            <span className="font-medium">{t("settings.pluginsDirLabel")}:</span>
            <code className="break-all rounded bg-surface-2 px-1.5 py-0.5 font-mono text-[11px] text-ink-2">
              {pluginsDir}
            </code>
            <button
              type="button"
              onClick={() => void handleCopyPath()}
              className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-muted hover:bg-surface-2 hover:text-ink"
              title={t("settings.aboutCopyPath")}
            >
              {copiedDir ? <Check size={12} className="text-ok" /> : <Copy size={12} />}
            </button>
          </div>
        )}
      </div>

      {safeMode && (
        <div
          role="status"
          className="flex items-start gap-2.5 rounded-lg border border-warn/40 bg-warn-soft/50 px-3.5 py-2.5 text-xs leading-5 text-warn"
        >
          <AlertTriangle size={15} className="mt-0.5 shrink-0" />
          <span>{t("settings.pluginsSafeModeNotice")}</span>
        </div>
      )}

      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDragActive(true);
        }}
        onDragLeave={() => setDragActive(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragActive(false);
          const file = e.dataTransfer.files?.[0];
          if (file != null) void handleImportFile(file);
        }}
        className={cn(
          "rounded-lg border border-dashed px-4 py-3 text-center text-xs transition-colors",
          dragActive ? "border-accent bg-accent-soft/40 text-accent-ink" : "border-line-strong bg-paper/40 text-muted",
        )}
      >
        {t("settings.pluginsDropHint")}
      </div>

      {loading ? (
        <div className="py-6 text-sm text-muted">{t("settings.processing")}</div>
      ) : plugins.length === 0 ? (
        <div className="rounded-lg border border-line bg-paper/40 px-5 py-8 text-center">
          <Puzzle size={24} className="mx-auto text-muted" />
          <h2 className="mt-2 text-sm font-medium text-ink">{t("settings.pluginsEmptyTitle")}</h2>
          <p className="mx-auto mt-1 max-w-md text-xs leading-5 text-muted">{t("settings.pluginsEmptyDesc")}</p>
        </div>
      ) : (
        <div className="space-y-3">
          {plugins.map((plugin) => (
            <ErrorBoundary key={plugin.id} resetKey={`${plugin.id}:${plugin.version}:${plugin.status}`}>
              <PluginCard
                plugin={plugin}
                busyKey={busyKey}
                confirmingUninstall={confirmUninstallId === plugin.id}
                onRequestUninstall={() =>
                  setConfirmUninstallId((cur) => (cur === plugin.id ? null : plugin.id))
                }
                onToggleEnabled={(enabled) =>
                  void applyMutation(
                    `enable:${plugin.id}`,
                    () => api.mutatePlugins({ action: "set_enabled", pluginId: plugin.id, enabled }),
                    () => ({
                      key: enabled ? "settings.pluginsEnabledMsg" : "settings.pluginsDisabledMsg",
                      values: { name: plugin.name },
                    }),
                    enabled ? plugin.id : undefined,
                  )
                }
                onReload={() =>
                  void applyMutation(
                    `reload:${plugin.id}`,
                    () => api.mutatePlugins({ action: "reload", pluginId: plugin.id }),
                    () => ({ key: "settings.pluginsReloadedOneMsg", values: { name: plugin.name } }),
                    plugin.id,
                  )
                }
                onConfirmUninstall={() =>
                  void applyMutation(
                    `uninstall:${plugin.id}`,
                    () => api.mutatePlugins({ action: "uninstall", pluginId: plugin.id }),
                    () => ({ key: "settings.pluginsUninstalledMsg", values: { id: plugin.id } }),
                  )
                }
              />
            </ErrorBoundary>
          ))}
        </div>
      )}
    </section>
  );
}

function PluginCard({
  plugin,
  busyKey,
  confirmingUninstall,
  onToggleEnabled,
  onReload,
  onRequestUninstall,
  onConfirmUninstall,
}: {
  plugin: PluginInfo;
  busyKey: string | null;
  confirmingUninstall: boolean;
  onToggleEnabled: (enabled: boolean) => void;
  onReload: () => void;
  onRequestUninstall: () => void;
  onConfirmUninstall: () => void;
}) {
  const { t } = useTranslation();
  const statusBadge = statusBadgeProps(plugin.status, t);
  const reg = plugin.registeredProviders;
  const groups: Array<{ label: string; items: string[] }> = [
    { label: t("settings.pluginsCatSearch"), items: reg.search },
    { label: t("settings.pluginsCatReference"), items: reg.reference },
    { label: t("settings.pluginsCatPdfSource"), items: reg.pdfSource },
    { label: t("settings.pluginsCatDownload"), items: reg.download },
    { label: t("settings.pluginsCatFullText"), items: reg.fullText },
    { label: t("settings.pluginsCatOcr"), items: reg.ocr },
    { label: t("settings.pluginsCatDatabase"), items: reg.databases },
  ].filter((g) => g.items.length > 0);

  return (
    <div
      data-testid={`plugin-card-${plugin.id}`}
      className={cn("rounded-lg border border-line bg-surface p-4", !plugin.enabled && "opacity-85")}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-sm font-semibold text-ink">{plugin.name}</h3>
            <Badge tone="outline" mono>
              {plugin.id}
            </Badge>
            <Badge tone="neutral" mono>
              v{plugin.version}
            </Badge>
            <Badge tone={statusBadge.tone}>{statusBadge.label}</Badge>
            {plugin.isSymlink && (
              <Badge tone="accent" icon={Link2}>
                {t("settings.pluginsDevLinkBadge")}
              </Badge>
            )}
          </div>
          {plugin.description.length > 0 && (
            <p className="mt-1.5 text-xs leading-5 text-muted">{plugin.description}</p>
          )}
          {plugin.author.length > 0 && <div className="mt-1 text-[11px] text-faint">{plugin.author}</div>}
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <CheckboxField
            label={t("settings.enable")}
            checked={plugin.enabled}
            onChange={onToggleEnabled}
            compact
          />
          <Button
            size="xs"
            variant="secondary"
            icon={RotateCw}
            loading={busyKey === `reload:${plugin.id}`}
            disabled={busyKey != null || !plugin.enabled}
            onClick={onReload}
          >
            {t("settings.pluginsReload")}
          </Button>
          {confirmingUninstall ? (
            <Button
              size="xs"
              variant="danger"
              icon={Trash2}
              loading={busyKey === `uninstall:${plugin.id}`}
              disabled={busyKey != null}
              onClick={onConfirmUninstall}
            >
              {t("settings.pluginsConfirmUninstall")}
            </Button>
          ) : (
            <Button
              size="xs"
              variant="ghost"
              icon={Trash2}
              disabled={busyKey != null}
              onClick={onRequestUninstall}
              className="text-danger hover:bg-danger-soft hover:text-danger"
            >
              {t("settings.pluginsUninstall")}
            </Button>
          )}
        </div>
      </div>

      {groups.length > 0 && (
        <div className="mt-3 flex flex-wrap items-center gap-1.5 border-t border-line pt-2.5 text-xs">
          <span className="mr-1 text-[11px] font-medium text-muted">{t("settings.pluginsRegisteredLabel")}:</span>
          {groups.flatMap((group) =>
            group.items.map((id) => (
              <Badge key={`${group.label}:${id}`} tone="struct" mono>
                {group.label}: {id}
              </Badge>
            )),
          )}
        </div>
      )}

      {plugin.error != null && plugin.error.length > 0 && (
        <div className="mt-3 rounded-md border border-danger/30 bg-danger-soft/40 px-3 py-2 font-mono text-xs leading-5 text-danger">
          {plugin.error}
        </div>
      )}
    </div>
  );
}
