import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { CheckboxField } from "@/Pages/Settings/Fields";
import { readError } from "@/Lib/Errors";
import type { UiMessage } from "@/Lib/I18n/Message";
import { useTelemetryStore } from "@/Features/Telemetry/Telemetry";

/** The About page's switch for diagnostic data and error reports, with why it is off when it is. */
export function TelemetrySetting({ onError }: { onError: (msg: UiMessage) => void }) {
  const { t } = useTranslation();
  const { status, load, act } = useTelemetryStore();
  const [saving, setSaving] = useState(false);
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;
  const loadAttemptedRef = useRef(false);

  useEffect(() => {
    if (status != null || loadAttemptedRef.current) return;
    loadAttemptedRef.current = true;
    load().catch((err: unknown) => onErrorRef.current(readError(err)));
  }, [load, status]);

  if (status == null) return null;

  const change = (enabled: boolean) => {
    setSaving(true);
    act({ action: "set", enabled })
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
    <div className="rounded-lg border border-line bg-paper px-3.5 py-1">
      <fieldset disabled={saving || status.disabledByEnv != null || !status.configured}>
        <CheckboxField
          label={t("settings.aboutTelemetryLabel")}
          hint={t("settings.aboutTelemetryHint")}
          checked={status.enabled && status.disabledByEnv == null && status.configured}
          onChange={change}
        />
      </fieldset>
      {note != null && <p className="-mt-0.5 pb-1.5 pl-6 text-xs leading-5 text-warn">{note}</p>}
    </div>
  );
}
