import { useTranslation } from "react-i18next";
import { McpClientsPanel } from "@/Features/Mcp/McpClientsPanel";
import type { UiMessage } from "@/Lib/I18n/Message";

export function McpSection({
  onSuccess,
  onError,
}: {
  onSuccess: (msg: UiMessage) => void;
  onError: (msg: UiMessage) => void;
}) {
  const { t } = useTranslation();

  return (
    <section className="max-w-2xl space-y-5">
      <div>
        <h2 className="text-lg font-semibold text-ink">{t("settings.mcpTitle")}</h2>
        <p className="mt-1 text-xs leading-relaxed text-muted">{t("settings.mcpDesc")}</p>
      </div>
      <McpClientsPanel onSuccess={onSuccess} onError={onError} />
    </section>
  );
}
