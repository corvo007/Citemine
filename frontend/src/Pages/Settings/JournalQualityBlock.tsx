import { useTranslation } from "react-i18next";
import type { JournalQualityConfig } from "@/Lib/Api/Types";
import { CheckboxField, Field, NumberField, SectionBlock } from "./Fields";

/** Journal impact-factor tiers and EasyScholar lookups, attached to online search candidates. */
export function JournalQualityBlock({
  journalQuality,
  setJournalQuality,
}: {
  journalQuality: JournalQualityConfig;
  setJournalQuality: (config: JournalQualityConfig) => void;
}) {
  const { t } = useTranslation();
  const easyScholar = journalQuality.easyScholar ?? { enabled: false, secretKey: "" };
  const setTier = (patch: Partial<JournalQualityConfig["tierThresholds"]>) =>
    setJournalQuality({ ...journalQuality, tierThresholds: { ...journalQuality.tierThresholds, ...patch } });
  return (
    <SectionBlock title={t("settings.journalQuality")}>
      <div className="space-y-3">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <NumberField
            label={t("settings.cacheTtlDays")}
            value={journalQuality.cacheTtlDays}
            onChange={(cacheTtlDays) => setJournalQuality({ ...journalQuality, cacheTtlDays })}
          />
          <NumberField
            label={t("settings.tierMinIf", { tier: 1 })}
            value={journalQuality.tierThresholds.tier1MinIf}
            step="0.1"
            onChange={(tier1MinIf) => setTier({ tier1MinIf })}
          />
          <NumberField
            label={t("settings.tierMinIf", { tier: 2 })}
            value={journalQuality.tierThresholds.tier2MinIf}
            step="0.1"
            onChange={(tier2MinIf) => setTier({ tier2MinIf })}
          />
          <NumberField
            label={t("settings.tierMinIf", { tier: 3 })}
            value={journalQuality.tierThresholds.tier3MinIf}
            step="0.1"
            onChange={(tier3MinIf) => setTier({ tier3MinIf })}
          />
        </div>
        <div className="rounded-lg border border-line bg-surface p-3">
          <div className="mb-2.5 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className={`h-2 w-2 rounded-full ${easyScholar.enabled ? "bg-ok" : "bg-line-strong"}`} />
              <span className="text-sm font-medium text-ink">EasyScholar</span>
            </div>
            <CheckboxField
              label={t("settings.enable")}
              checked={easyScholar.enabled}
              onChange={(enabled) => setJournalQuality({ ...journalQuality, easyScholar: { ...easyScholar, enabled } })}
              compact
            />
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field
              label={t("settings.easyScholarSecret")}
              type="password"
              value={easyScholar.secretKey}
              onChange={(secretKey) =>
                setJournalQuality({ ...journalQuality, easyScholar: { ...easyScholar, secretKey } })
              }
            />
          </div>
        </div>
      </div>
    </SectionBlock>
  );
}
