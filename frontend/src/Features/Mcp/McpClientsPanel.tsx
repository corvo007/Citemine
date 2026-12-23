import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { AlertTriangle, Check, Copy, Plug, RefreshCw, Trash2 } from "lucide-react";
import { Button } from "@/Components/Ui";
import { writePlainText } from "@/Features/Export/Clipboard";
import { api } from "@/Lib/Api/Client";
import { isAbortLike, readError } from "@/Lib/Errors";
import { messageText, type UiMessage } from "@/Lib/I18n/Message";
import type { McpClientId, McpClientInfo, McpClientsResponse } from "@/Types/McpSetup";

export interface McpClientsPanelStatus {
  available: boolean;
  detectedCount: number;
  configuredCount: number;
}

export interface McpClientsPanelProps {
  /** Compact mode for onboarding: omits section chrome and hides itself when unavailable. */
  compact?: boolean;
  onStatusChange?: (status: McpClientsPanelStatus) => void;
  onSuccess?: (msg: UiMessage) => void;
  onError?: (msg: UiMessage) => void;
}

const STATE_LABEL_KEYS: Record<McpClientInfo["state"], string> = {
  configured: "settings.mcpStateConfigured",
  outdated: "settings.mcpStateOutdated",
  conflict: "settings.mcpStateConflict",
  invalid_config: "settings.mcpStateInvalid",
  not_configured: "settings.mcpStateNotConfigured",
};

export function McpClientsPanel({ compact = false, onStatusChange, onSuccess, onError }: McpClientsPanelProps) {
  const { t } = useTranslation();
  const [data, setData] = useState<McpClientsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyIds, setBusyIds] = useState<ReadonlySet<McpClientId>>(new Set());
  const [confirmOverwriteId, setConfirmOverwriteId] = useState<McpClientId | null>(null);
  const [copiedJson, setCopiedJson] = useState(false);
  const [loadError, setLoadError] = useState<UiMessage | null>(null);
  const [showUndetected, setShowUndetected] = useState(false);
  const [didModify, setDidModify] = useState(false);

  const onStatusChangeRef = useRef(onStatusChange);
  onStatusChangeRef.current = onStatusChange;

  const emitStatus = useCallback((res: McpClientsResponse) => {
    const detectedCount = res.clients.filter((c) => c.installed || c.state !== "not_configured").length;
    const configuredCount = res.clients.filter((c) => c.state === "configured").length;
    onStatusChangeRef.current?.({ available: res.available, detectedCount, configuredCount });
  }, []);

  const loadClients = useCallback(
    async (signal?: AbortSignal) => {
      setLoading(true);
      setLoadError(null);
      try {
        const res = await api.getMcpClients(signal);
        if (signal?.aborted !== true) {
          setData(res);
          emitStatus(res);
        }
      } catch (err) {
        if (!isAbortLike(err) && signal?.aborted !== true) setLoadError(readError(err));
      } finally {
        if (signal?.aborted !== true) setLoading(false);
      }
    },
    [emitStatus],
  );

  useEffect(() => {
    const controller = new AbortController();
    void loadClients(controller.signal);
    return () => controller.abort();
  }, [loadClients]);

  const runAction = async (client: McpClientInfo, action: "install" | "uninstall", force = false) => {
    setBusyIds((prev) => new Set(prev).add(client.id));
    setConfirmOverwriteId(null);
    try {
      const res = await api.applyMcpClientsAction(
        action === "install"
          ? { action: "install", clientIds: [client.id], force }
          : { action: "uninstall", clientIds: [client.id], force },
      );
      setData((prev) => {
        if (prev == null) return prev;
        const next = { ...prev, clients: res.clients };
        emitStatus(next);
        return next;
      });
      const outcome = res.outcomes[0];
      if (outcome == null) return;
      if (!outcome.ok) {
        onError?.(outcome.error ?? { key: "settings.mcpStateInvalid" });
        return;
      }
      setDidModify(true);
      if (outcome.status === "installed") {
        onSuccess?.({ key: "settings.mcpInstalledMsg", values: { name: client.name } });
      } else if (outcome.status === "updated") {
        onSuccess?.({ key: "settings.mcpUpdatedMsg", values: { name: client.name } });
      } else if (outcome.status === "uninstalled") {
        onSuccess?.({ key: "settings.mcpUninstalledMsg", values: { name: client.name } });
      }
    } catch (err) {
      onError?.(readError(err));
    } finally {
      setBusyIds((prev) => {
        const next = new Set(prev);
        next.delete(client.id);
        return next;
      });
    }
  };

  const runBatchInstall = async (targets: readonly McpClientInfo[]) => {
    if (targets.length === 0) return;
    const ids = targets.map((c) => c.id);
    setBusyIds((prev) => {
      const next = new Set(prev);
      for (const id of ids) next.add(id);
      return next;
    });
    setConfirmOverwriteId(null);
    try {
      const res = await api.applyMcpClientsAction({ action: "install", clientIds: ids, force: false });
      setData((prev) => {
        if (prev == null) return prev;
        const next = { ...prev, clients: res.clients };
        emitStatus(next);
        return next;
      });
      const succeeded = res.outcomes.filter((o) => o.ok && o.status !== "unchanged").length;
      const failed = res.outcomes.find((o) => !o.ok);
      if (succeeded > 0) {
        setDidModify(true);
        onSuccess?.({ key: "settings.mcpInstalledAllMsg", values: { count: succeeded } });
      }
      if (failed != null) {
        onError?.(failed.error ?? { key: "settings.mcpStateInvalid" });
      }
    } catch (err) {
      onError?.(readError(err));
    } finally {
      setBusyIds((prev) => {
        const next = new Set(prev);
        for (const id of ids) next.delete(id);
        return next;
      });
    }
  };

  const handleCopyStandardJson = async () => {
    if (data == null) return;
    try {
      await writePlainText(data.standardConfigJson);
      setCopiedJson(true);
      onSuccess?.({ key: "settings.mcpJsonCopied" });
      window.setTimeout(() => setCopiedJson(false), 1800);
    } catch (err) {
      onError?.(readError(err));
    }
  };

  if (loading && data == null) {
    return <p className="text-xs text-muted">{t("common.loading")}</p>;
  }

  if (loadError != null && data == null) {
    return (
      <div className="space-y-2">
        <div role="alert" className="rounded-lg border border-danger/30 bg-danger-soft px-3 py-2 text-xs text-danger">
          {messageText(loadError)}
        </div>
        <Button variant="secondary" size="xs" icon={RefreshCw} onClick={() => void loadClients()}>
          {t("common.retry")}
        </Button>
      </div>
    );
  }

  if (data == null) return null;

  if (!data.available) {
    if (compact && data.unavailableReason !== "translocated") return null;
    const reasonKey =
      data.unavailableReason === "translocated"
        ? "settings.mcpTranslocatedUnavailable"
        : data.unavailableReason === "container"
          ? "settings.mcpContainerUnavailable"
          : "settings.mcpRemoteUnavailable";
    return (
      <div className="space-y-3 rounded-lg border border-line bg-surface-2/50 px-4 py-3 text-xs text-muted">
        <p>{t(reasonKey)}</p>
      </div>
    );
  }

  const detected = data.clients.filter((c) => c.installed || c.state !== "not_configured");
  const undetected = data.clients.filter((c) => !c.installed && c.state === "not_configured");
  const batchTargets = detected.filter((c) => c.state === "not_configured" || c.state === "outdated");
  const visible = showUndetected ? data.clients : detected.length > 0 ? detected : compact ? [] : data.clients;
  const anyBusy = busyIds.size > 0;

  return (
    <div data-telemetry-section="settings_mcp" className="space-y-3">
      {!compact ? (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs leading-relaxed text-muted">{t("settings.mcpRestartTip")}</p>
          <div className="flex flex-wrap items-center gap-1.5">
            {batchTargets.length >= 2 && (
              <Button
                variant="primary"
                size="xs"
                icon={Plug}
                disabled={anyBusy || loading}
                data-telemetry-id="mcp_install_all"
                onClick={() => void runBatchInstall(batchTargets)}
              >
                {t("settings.mcpInstallAll", { count: batchTargets.length })}
              </Button>
            )}
            <Button
              variant="secondary"
              size="xs"
              icon={copiedJson ? Check : Copy}
              onClick={() => void handleCopyStandardJson()}
            >
              {copiedJson ? t("search.copied") : t("settings.mcpCopyJson")}
            </Button>
            <Button variant="ghost" size="xs" icon={RefreshCw} disabled={loading} onClick={() => void loadClients()}>
              {t("settings.mcpRescan")}
            </Button>
          </div>
        </div>
      ) : (
        batchTargets.length >= 2 && (
          <div className="flex justify-end">
            <Button
              variant="primary"
              size="xs"
              icon={Plug}
              disabled={anyBusy || loading}
              data-telemetry-id="mcp_install_all"
              onClick={() => void runBatchInstall(batchTargets)}
            >
              {t("settings.mcpInstallAll", { count: batchTargets.length })}
            </Button>
          </div>
        )
      )}

      {visible.length > 0 && (
        <div className="space-y-2">
          {visible.map((client) => {
            const isBusy = busyIds.has(client.id) || anyBusy;
            const confirming = confirmOverwriteId === client.id;
            return (
              <div
                key={client.id}
                className="rounded-lg border border-line bg-paper px-3.5 py-3 transition-colors hover:border-line-strong"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-medium text-ink">{client.name}</span>
                      <span
                        className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium ${
                          client.state === "configured"
                            ? "bg-ok/15 text-ok"
                            : client.state === "outdated" || client.state === "conflict"
                              ? "bg-warn/15 text-warn"
                              : client.state === "invalid_config"
                                ? "bg-danger-soft text-danger"
                                : "bg-surface-2 text-muted"
                        }`}
                      >
                        {client.state === "configured" && <Check size={11} />}
                        {(client.state === "conflict" || client.state === "invalid_config") && (
                          <AlertTriangle size={11} />
                        )}
                        {t(STATE_LABEL_KEYS[client.state])}
                      </span>
                      <span className="text-[11px] text-faint">
                        {client.installed ? t("settings.mcpInstalledTag") : t("settings.mcpNotDetectedTag")}
                      </span>
                    </div>
                    {!compact && <p className="mt-1 break-all font-mono text-[11px] text-muted">{client.configPath}</p>}
                  </div>

                  <div className="flex shrink-0 items-center gap-1.5">
                    {client.state === "not_configured" && (
                      <Button
                        variant="primary"
                        size="xs"
                        icon={Plug}
                        disabled={isBusy}
                        data-telemetry-id="mcp_install_client"
                        onClick={() => void runAction(client, "install")}
                      >
                        {t("settings.mcpInstall")}
                      </Button>
                    )}
                    {client.state === "outdated" && (
                      <Button
                        variant="primary"
                        size="xs"
                        disabled={isBusy}
                        onClick={() => void runAction(client, "install")}
                      >
                        {t("settings.mcpUpdate")}
                      </Button>
                    )}
                    {client.state === "conflict" &&
                      (confirming ? (
                        <>
                          <Button
                            variant="primary"
                            size="xs"
                            disabled={isBusy}
                            onClick={() => void runAction(client, "install", true)}
                          >
                            {t("settings.mcpConfirmOverwrite")}
                          </Button>
                          <Button
                            variant="ghost"
                            size="xs"
                            disabled={isBusy}
                            onClick={() => setConfirmOverwriteId(null)}
                          >
                            {t("common.cancel")}
                          </Button>
                        </>
                      ) : (
                        <Button
                          variant="secondary"
                          size="xs"
                          disabled={isBusy}
                          onClick={() => setConfirmOverwriteId(client.id)}
                        >
                          {t("settings.mcpOverwrite")}
                        </Button>
                      ))}
                    {(client.state === "configured" || client.state === "outdated") && (
                      <Button
                        variant="ghost"
                        size="xs"
                        icon={Trash2}
                        disabled={isBusy}
                        onClick={() => void runAction(client, "uninstall")}
                      >
                        {t("settings.mcpUninstall")}
                      </Button>
                    )}
                  </div>
                </div>

                {client.state === "conflict" && client.existingCommand != null && (
                  <p className="mt-2 text-xs text-warn">
                    {t("settings.mcpConflictHint", { cmd: client.existingCommand })}
                  </p>
                )}
                {client.error != null && <p className="mt-2 text-xs text-danger">{client.error}</p>}
              </div>
            );
          })}
        </div>
      )}

      {compact && didModify && <p className="text-xs text-muted">{t("settings.mcpRestartTip")}</p>}

      {undetected.length > 0 && (detected.length > 0 || compact) && (
        <button
          type="button"
          onClick={() => setShowUndetected((prev) => !prev)}
          className="text-xs text-muted underline-offset-2 hover:text-ink hover:underline"
        >
          {showUndetected
            ? t("settings.mcpHideUndetected")
            : t("settings.mcpShowUndetected", { count: undetected.length })}
        </button>
      )}
    </div>
  );
}
