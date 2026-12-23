import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Settings2 } from "lucide-react";
import { cn } from "@/Components/Ui";
import { SECTION_LABEL_KEYS, settingsSectionPath, type SettingsSection } from "@/Lib/SettingsSections";

/** The way to a settings section from a notice about a setting missing there. */
export function SettingsLink({
  section,
  variant = "button",
}: {
  section: SettingsSection;
  variant?: "button" | "inline";
}) {
  const { t } = useTranslation();
  return (
    <Link
      to={settingsSectionPath(section)}
      className={cn(
        "inline-flex shrink-0 items-center gap-1 font-medium text-accent-ink",
        variant === "button" ? "h-8 rounded-md bg-accent-soft px-3 text-sm hover:brightness-95" : "hover:underline",
      )}
    >
      {variant === "button" && <Settings2 size={14} />}
      {t("settings.openSection", { section: t(SECTION_LABEL_KEYS[section]) })}
    </Link>
  );
}
