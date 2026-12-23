import { Activity, Play } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { HealthReason, HealthResult } from "@/Lib/Api/Types";
import { EmptyState } from "@/Components/Ui";
import { Header } from "./Fields";

const HEALTH_STATUS_KEYS: Record<HealthResult["status"], string> = {
  ok: "settings.healthOk",
  error: "settings.healthError",
  skipped: "settings.healthSkipped",
};

const HEALTH_REASON_KEYS: Record<HealthReason, string> = {
  missing_base_url: "settings.healthMissingBaseUrl",
  no_match: "settings.healthNoMatch",
  rate_limited: "network.statusRateLimited",
  timeout: "network.statusTimeout",
  tls_error: "network.statusTlsError",
  proxy_error: "network.statusProxyError",
  captive_portal: "network.statusCaptivePortal",
  transient: "network.statusUnreachable",
};

export function HealthSection({
  busy,
  results,
  onRun,
}: {
  busy: boolean;
  results: HealthResult[];
  onRun: () => Promise<void>;
}) {
  const { t } = useTranslation();
  return (
    <section>
      <Header
        title={t("settings.navHealth")}
        description={t("settings.healthDesc")}
        onSave={onRun}
        busy={busy}
        saveLabel={t("settings.run")}
        icon={Play}
      />
      {results.length === 0 && (
        <EmptyState
          icon={Activity}
          title={t("settings.noResults")}
          description={t("settings.healthEmptyDesc")}
          className="mt-12"
        />
      )}
      <div className={results.length === 0 ? "hidden" : "max-w-3xl overflow-hidden rounded-md border border-line"}>
        {results.map((result) => (
          <div
            key={result.service}
            className="flex items-center gap-3 border-b border-line px-4 py-3 text-sm last:border-0"
          >
            <span
              className={`h-2 w-2 rounded-full ${
                result.status === "ok" ? "bg-ok" : result.status === "skipped" ? "bg-line-strong" : "bg-danger"
              }`}
            />
            <span className="min-w-0 flex-1 truncate text-ink-2">{result.service}</span>
            <span className="text-xs text-faint">
              {result.latencyMs != null ? `${result.latencyMs}ms` : t(HEALTH_STATUS_KEYS[result.status])}
            </span>
            {(result.reason != null || result.error != null) && (
              <span className={`max-w-xs truncate text-xs ${result.status === "error" ? "text-danger" : "text-muted"}`}>
                {result.reason != null ? t(HEALTH_REASON_KEYS[result.reason]) : result.error}
              </span>
            )}
          </div>
        ))}
      </div>
    </section>
  );
}
