import { useTranslation } from "react-i18next";
import { McpClientsPanel } from "@/Features/Mcp/McpClientsPanel";

export function StepMcp() {
  const { t } = useTranslation();

  return (
    <div className="space-y-4">
      <div>
        <h2 className="font-serif text-xl font-semibold tracking-tight text-ink">{t("onboarding.step4Title")}</h2>
        <p className="mt-1 text-sm leading-relaxed text-muted">{t("onboarding.step4Subtitle")}</p>
      </div>

      <McpClientsPanel compact />
    </div>
  );
}
