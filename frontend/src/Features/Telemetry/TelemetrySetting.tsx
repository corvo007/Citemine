import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { ExternalLink } from "lucide-react";
import { CheckboxField } from "@/Pages/Settings/Fields";
import { readError } from "@/Lib/Errors";
import type { UiMessage } from "@/Lib/I18n/Message";
import { useTelemetryStore } from "@/Features/Telemetry/Telemetry";
import { TELEMETRY_DOCS_URL } from "@/Features/Telemetry/TelemetryNotice";

/** The About page's switch for anonymous usage statistics and crash reports, with why it is off when it is. */
export function TelemetrySetting({ onError }: { onError: (msg: UiMessage) => void }) {
  const { t } = useTranslation();
  const { status, load, act } = useTelemetryStore();
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (status == null) load().catch((err: unknown) => onError(readError(err)));
  }, [load, onError, status]);

  if (status == null) return null;

  const change = (enabled: boolean) => {
    setSaving(true);
    // Choosing here is also seeing the notice: the banner would only ask again.
    act({ action: "set", enabled })
      .then(() => (status.noticeShown ? undefined : act({ action: "acknowledge" })))
      .catch((err: unknown) => onError(readError(err)))
      .finally(() => setSaving(false));
  };

  const note =
    status.disabledByEnv != null
      ? t("settings.aboutTelemetryEnvOff", { name: status.disabledByEnv })
      : !status.configured
        ? t("settings.aboutTelemetryUnconfigured")
        : null;

  return (
    <div className="max-w-2xl rounded-lg border border-line bg-paper px-3.5 py-2.5">
      <fieldset disabled={saving || status.disabledByEnv != null || !status.configured}>
        <CheckboxField
          label={t("settings.aboutTelemetryLabel")}
          hint={t("settings.aboutTelemetryHint")}
          checked={status.enabled && status.disabledByEnv == null && status.configured}
          onChange={change}
        />
      </fieldset>
      {note != null && <p className="mt-1 pl-6 text-xs text-warn">{note}</p>}
      <a
        href={TELEMETRY_DOCS_URL}
        target="_blank"
        rel="noopener noreferrer"
        className="mt-1 inline-flex items-center gap-1 pl-6 text-xs text-muted underline-offset-2 hover:text-ink hover:underline"
      >
        {t("settings.aboutTelemetryDetails")}
        <ExternalLink size={11} />
      </a>
    </div>
  );
}
