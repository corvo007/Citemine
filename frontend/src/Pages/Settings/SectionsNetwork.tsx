import { useTranslation } from "react-i18next";
import { NetworkProxyPanel } from "@/Features/Settings/NetworkProxyPanel";
import type { NetworkConfig, NetworkProxyConfig } from "@/Lib/Api/Types";

export function NetworkSection({
  proxy,
  onSaved,
}: {
  proxy: NetworkProxyConfig;
  onSaved: (saved: NetworkConfig) => void;
}) {
  const { t } = useTranslation();
  return (
    <div className="space-y-4">
      <div>
        <h2 className="font-serif text-lg font-semibold text-ink">{t("settings.navNetwork")}</h2>
        <p className="mt-1 text-sm text-muted">{t("network.settingsSubtitle")}</p>
      </div>
      <NetworkProxyPanel initial={proxy} onSaved={onSaved} />
    </div>
  );
}
