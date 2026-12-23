import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { AlertTriangle, CheckCircle2, Globe, Loader2, RefreshCw, XCircle } from "lucide-react";
import { Button } from "@/Components/Ui";
import { api } from "@/Lib/Api/Client";
import { isAbortLike, readError } from "@/Lib/Errors";
import { messageText, type UiMessage } from "@/Lib/I18n/Message";
import type { HealthResult, NetworkConfig, NetworkProxyConfig } from "@/Lib/Api/Types";

function parseBypassList(raw: string): string[] {
  return raw
    .split(/[\n,]+/)
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0);
}

function isValidProxyUrlDraft(raw: string): boolean {
  const trimmed = raw.trim();
  if (trimmed.length === 0) return true;
  try {
    const parsed = new URL(trimmed);
    return (
      (parsed.protocol === "http:" ||
        parsed.protocol === "https:" ||
        parsed.protocol === "socks5:" ||
        parsed.protocol === "socks5h:") &&
      parsed.hostname.length > 0
    );
  } catch {
    return false;
  }
}

function statusBadgeTone(item: HealthResult): "ok" | "warn" | "error" {
  if (item.status === "ok") return item.reason === "rate_limited" ? "warn" : "ok";
  return "error";
}

function statusLabelKey(item: HealthResult): string {
  if (item.status === "ok") {
    return item.reason === "rate_limited" ? "network.statusRateLimited" : "network.statusReachable";
  }
  switch (item.reason) {
    case "timeout":
      return "network.statusTimeout";
    case "tls_error":
      return "network.statusTlsError";
    case "proxy_error":
      return "network.statusProxyError";
    case "captive_portal":
      return "network.statusCaptivePortal";
    default:
      return "network.statusUnreachable";
  }
}

export interface NetworkProxyPanelProps {
  initial?: NetworkProxyConfig;
  compact?: boolean;
  autoProbe?: boolean;
  /** Controlled externally by Onboarding Step 2 when provided. */
  onDraftChange?: (proxy: NetworkProxyConfig) => void;
  onSaved?: (saved: NetworkConfig) => void;
  showSaveButton?: boolean;
}

export function NetworkProxyPanel({
  initial,
  compact = false,
  autoProbe = false,
  onDraftChange,
  onSaved,
  showSaveButton = true,
}: NetworkProxyPanelProps) {
  const { t } = useTranslation();
  const [enabled, setEnabled] = useState(initial?.enabled ?? false);
  const [url, setUrl] = useState(initial?.url ?? "");
  const [bypassText, setBypassText] = useState((initial?.bypass ?? []).join(", "));
  const [showBypass, setShowBypass] = useState((initial?.bypass.length ?? 0) > 0);
  const [probing, setProbing] = useState(false);
  const [probeItems, setProbeItems] = useState<HealthResult[] | null>(null);
  const [probeError, setProbeError] = useState<UiMessage | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveMessage, setSaveMessage] = useState<UiMessage | null>(null);
  const [saveError, setSaveError] = useState<UiMessage | null>(null);

  useEffect(() => {
    if (initial == null) return;
    setEnabled(initial.enabled);
    setUrl(initial.url);
    setBypassText(initial.bypass.join(", "));
  }, [initial]);

  const currentDraft = useCallback((): NetworkProxyConfig => {
    const trimmedUrl = url.trim();
    return {
      enabled,
      // When proxy is disabled, never block saving/probing on an invalid hidden URL draft;
      // preserve a valid URL so toggling proxy back on restores it.
      url: enabled || isValidProxyUrlDraft(trimmedUrl) ? trimmedUrl : (initial?.url ?? ""),
      bypass: parseBypassList(bypassText),
    };
  }, [bypassText, enabled, initial?.url, url]);

  useEffect(() => {
    onDraftChange?.(currentDraft());
  }, [currentDraft, onDraftChange]);

  const runProbe = useCallback(
    async (signal?: AbortSignal) => {
      setProbing(true);
      setProbeError(null);
      try {
        const res = await api.healthcheck(["network"], { proxy: currentDraft() }, signal);
        if (signal?.aborted !== true) setProbeItems(res.results);
      } catch (err) {
        if (!isAbortLike(err) && signal?.aborted !== true) setProbeError(readError(err));
      } finally {
        if (signal?.aborted !== true) setProbing(false);
      }
    },
    [currentDraft],
  );

  useEffect(() => {
    if (!autoProbe) return;
    const controller = new AbortController();
    void runProbe(controller.signal);
    return () => controller.abort();
    // Run once on mount when autoProbe is enabled.
  }, [autoProbe]);

  const handleSave = async () => {
    setSaving(true);
    setSaveError(null);
    setSaveMessage(null);
    try {
      const saved = await api.saveNetwork({ proxy: currentDraft() });
      setSaveMessage({ key: "network.savedNotice" });
      onSaved?.(saved);
    } catch (err) {
      setSaveError(readError(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className={compact ? "space-y-4" : "space-y-5"}>
      <div className="rounded-lg border border-line bg-paper/60 p-4 space-y-3">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Globe className="h-4 w-4 text-muted" />
            <span className="text-sm font-medium text-ink">{t("network.proxyLabel")}</span>
          </div>
          <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-muted">
            <input
              type="checkbox"
              checked={enabled}
              onChange={(e) => {
                setEnabled(e.target.checked);
                setSaveMessage(null);
                setSaveError(null);
              }}
              className="h-4 w-4 accent-accent"
            />
            <span>{enabled ? t("network.proxyOn") : t("network.proxyOff")}</span>
          </label>
        </div>

        <p className="text-xs leading-relaxed text-muted">{t("network.proxyHint")}</p>

        {enabled && (
          <div className="space-y-3 pt-1">
            <label className="block">
              <span className="text-xs font-medium text-muted">{t("network.proxyUrlLabel")}</span>
              <input
                type="text"
                value={url}
                onChange={(e) => {
                  setUrl(e.target.value);
                  setSaveMessage(null);
                  setSaveError(null);
                }}
                placeholder="http://127.0.0.1:7890 或 socks5://127.0.0.1:10808"
                spellCheck={false}
                autoComplete="off"
                className="mt-1 block h-9 w-full rounded-md border border-line bg-surface px-3 text-sm text-ink outline-none transition-colors placeholder:text-faint focus:border-accent focus:ring-2 focus:ring-accent-soft"
              />
            </label>

            <div>
              <button
                type="button"
                onClick={() => setShowBypass((v) => !v)}
                className="text-xs text-muted hover:text-ink underline-offset-2 hover:underline"
              >
                {showBypass ? t("network.hideBypass") : t("network.showBypass")}
              </button>
              {showBypass && (
                <div className="mt-2">
                  <label className="block">
                    <span className="text-xs font-medium text-muted">{t("network.bypassLabel")}</span>
                    <input
                      type="text"
                      value={bypassText}
                      onChange={(e) => setBypassText(e.target.value)}
                      placeholder="example.edu.cn, .internal.corp"
                      spellCheck={false}
                      autoComplete="off"
                      className="mt-1 block h-9 w-full rounded-md border border-line bg-surface px-3 text-sm text-ink outline-none transition-colors placeholder:text-faint focus:border-accent focus:ring-2 focus:ring-accent-soft"
                    />
                  </label>
                  <p className="mt-1 text-[11px] text-muted">{t("network.bypassHint")}</p>
                </div>
              )}
            </div>
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2 pt-1">
          <Button
            type="button"
            variant="secondary"
            size="sm"
            icon={probing ? Loader2 : RefreshCw}
            loading={probing}
            onClick={() => void runProbe()}
          >
            {probing ? t("network.probing") : t("network.probeButton")}
          </Button>
          {showSaveButton && (
            <Button type="button" variant="primary" size="sm" loading={saving} onClick={() => void handleSave()}>
              {t("network.saveProxy")}
            </Button>
          )}
        </div>

        {saveMessage != null && <p className="text-xs text-ok">{messageText(saveMessage)}</p>}
        {saveError != null && <p className="text-xs text-danger">{messageText(saveError)}</p>}
        {probeError != null && <p className="text-xs text-danger">{messageText(probeError)}</p>}
      </div>

      {probeItems != null && (
        <div className="rounded-lg border border-line bg-surface p-3.5">
          <div className="mb-2 flex items-center justify-between">
            <span className="text-xs font-medium text-ink">{t("network.probeResultsTitle")}</span>
            <span className="text-[11px] text-muted">
              {t("network.probeSummary", {
                ok: probeItems.filter((i) => i.status === "ok").length,
                total: probeItems.length,
              })}
            </span>
          </div>
          <div className="divide-y divide-line">
            {probeItems.map((item) => {
              const tone = statusBadgeTone(item);
              return (
                <div key={item.service} className="flex items-center justify-between gap-3 py-1.5 text-xs">
                  <div className="min-w-0">
                    <span className="font-medium text-ink">{item.label ?? item.service}</span>
                    {item.error != null && (
                      <p className="truncate text-[11px] text-muted" title={item.error}>
                        {item.error}
                      </p>
                    )}
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5 tabular-nums">
                    {tone === "ok" && <CheckCircle2 className="h-3.5 w-3.5 text-ok" />}
                    {tone === "warn" && <AlertTriangle className="h-3.5 w-3.5 text-warn" />}
                    {tone === "error" && <XCircle className="h-3.5 w-3.5 text-danger" />}
                    <span
                      className={
                        tone === "ok" ? "text-ok" : tone === "warn" ? "text-warn" : "text-danger"
                      }
                    >
                      {t(statusLabelKey(item))}
                    </span>
                    {item.latencyMs != null && <span className="text-[11px] text-muted">{item.latencyMs} ms</span>}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
