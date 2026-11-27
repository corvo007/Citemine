import { useTranslation } from "react-i18next";
import { ConnectionForm } from "@/Features/Auth/ConnectionGate";
import { getStoredAuthToken, resolveApiBase } from "@/Lib/Api/Base";
import type { UiMessage } from "@/Lib/I18n/Message";

export function ServerSection({ onSuccess }: { onSuccess: (msg: UiMessage) => void }) {
  const { t } = useTranslation();
  const currentBase = resolveApiBase();
  const hasToken = getStoredAuthToken().length > 0;

  return (
    <section className="max-w-xl space-y-6">
      <div>
        <h2 className="text-lg font-semibold text-ink">{t("settings.navServer")}</h2>
        <p className="mt-1 text-xs leading-relaxed text-muted">{t("settings.serverDesc")}</p>
      </div>

      <div className="grid gap-3 rounded-lg border border-line bg-surface-2/60 p-4 text-xs sm:grid-cols-2">
        <div>
          <div className="text-[11px] font-medium uppercase tracking-wide text-faint">
            {t("settings.serverCurrentUrl")}
          </div>
          <div className="mt-1 break-all font-mono text-ink">
            {currentBase.length > 0 ? currentBase : t("settings.serverSameOrigin")}
          </div>
        </div>
        <div>
          <div className="text-[11px] font-medium uppercase tracking-wide text-faint">
            {t("settings.serverTokenStatus")}
          </div>
          <div className="mt-1 text-ink">
            {hasToken ? t("settings.serverTokenSet") : t("settings.serverTokenUnset")}
          </div>
        </div>
      </div>

      <div className="rounded-lg border border-line bg-surface p-5">
        <ConnectionForm onConnected={() => onSuccess({ key: "settings.serverSaved" })} />
      </div>
    </section>
  );
}
