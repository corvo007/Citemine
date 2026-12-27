import { Plug, Plus } from "lucide-react";
import type { Ref } from "react";
import { useTranslation } from "react-i18next";
import { buttonClass, EmptyState } from "@/Components/Ui";

export function ServicesEmptyState({
  busy,
  onAdd,
  buttonRef,
}: {
  busy: boolean;
  onAdd: () => void;
  buttonRef: Ref<HTMLButtonElement>;
}) {
  const { t } = useTranslation();
  return (
    <EmptyState
      icon={Plug}
      title={t("settings.noProviders")}
      description={t("settings.noProvidersHint")}
      className="min-h-72 justify-center py-10"
    >
      <button
        ref={buttonRef}
        type="button"
        disabled={busy}
        onClick={onAdd}
        className={`inline-flex ${buttonClass("primary", "sm")}`}
      >
        <Plus size={14} />
        {t("settings.addProvider")}
      </button>
    </EmptyState>
  );
}
