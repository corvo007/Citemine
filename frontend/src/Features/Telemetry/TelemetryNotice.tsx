import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { needsTelemetryNotice, useTelemetryStore } from "@/Features/Telemetry/Telemetry";

export const TELEMETRY_DOCS_URL = "https://github.com/corvo007/Citemine#telemetry";

/**
 * The first-run notice, shown once per installation. Diagnostic data is on from the first start; the
 * notice says so and offers to turn it off: "OK" dismisses it, "Turn off" turns it off. Either answer
 * marks the notice as shown.
 */
export function TelemetryNotice() {
  const { t } = useTranslation();
  const { status, load, act } = useTelemetryStore();
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    load().catch((err: unknown) => console.warn("Could not read the telemetry status", err));
  }, [load]);

  if (!needsTelemetryNotice(status)) return null;

  const answer = (enabled: boolean) => {
    setBusy(true);
    const steps = enabled
      ? act({ action: "acknowledge" })
      : act({ action: "set", enabled: false }).then(() => act({ action: "acknowledge" }));
    steps
      .catch((err: unknown) => console.warn("Could not save the telemetry choice", err))
      .finally(() => setBusy(false));
  };

  return (
    <div role="status" className="border-b border-line bg-surface-2 px-4 py-1.5 text-sm text-ink-2">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <span className="min-w-0 flex-1">{t("telemetry.notice")}</span>
        <a
          href={TELEMETRY_DOCS_URL}
          target="_blank"
          rel="noopener noreferrer"
          className="shrink-0 rounded px-2 py-0.5 text-xs font-medium underline-offset-2 hover:underline"
        >
          {t("telemetry.details")}
        </a>
        <button
          type="button"
          disabled={busy}
          onClick={() => answer(false)}
          className="shrink-0 rounded px-2 py-0.5 text-xs font-medium underline-offset-2 hover:underline disabled:opacity-60"
        >
          {t("telemetry.decline")}
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => answer(true)}
          className="shrink-0 rounded bg-accent px-2.5 py-0.5 text-xs font-medium text-white disabled:opacity-60"
        >
          {t("telemetry.accept")}
        </button>
      </div>
    </div>
  );
}
