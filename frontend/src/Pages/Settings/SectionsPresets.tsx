import { RefreshCw, Save, Trash2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import { ActionButton, CheckboxField, Field, Header, SelectField } from "./Fields";

export function PresetsSection({
  busy,
  presets,
  presetName,
  setPresetName,
  keepCredentials,
  setKeepCredentials,
  onRefresh,
  onSave,
  onApply,
  onDelete,
}: {
  busy: boolean;
  presets: string[];
  presetName: string;
  setPresetName: (name: string) => void;
  keepCredentials: boolean;
  setKeepCredentials: (keep: boolean) => void;
  onRefresh: () => Promise<void>;
  onSave: () => Promise<void>;
  onApply: () => Promise<void>;
  onDelete: () => Promise<void>;
}) {
  const { t } = useTranslation();
  return (
    <section>
      <Header
        title={t("settings.presetsTitle")}
        description={t("settings.presetsDesc")}
        onSave={onRefresh}
        busy={busy}
        saveLabel={t("settings.refresh")}
        icon={RefreshCw}
        variant="secondary"
      />
      <div className="max-w-3xl space-y-4">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
          <SelectField
            label={t("settings.existingPreset")}
            value={presets.includes(presetName) ? presetName : ""}
            options={[
              { value: "", label: t("settings.selectPreset") },
              ...presets.map((name) => ({ value: name, label: name })),
            ]}
            onChange={setPresetName}
          />
          <Field label={t("settings.presetName")} value={presetName} onChange={setPresetName} />
        </div>
        <CheckboxField label={t("settings.keepCredentials")} checked={keepCredentials} onChange={setKeepCredentials} />
        <div className="flex flex-wrap gap-2">
          <ActionButton label={t("settings.saveCurrent")} icon={Save} busy={busy} onClick={onSave} />
          <ActionButton label={t("settings.apply")} icon={RefreshCw} busy={busy} onClick={onApply} />
          <ActionButton label={t("settings.delete")} icon={Trash2} busy={busy} onClick={onDelete} tone="danger" />
        </div>
      </div>
    </section>
  );
}
