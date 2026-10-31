import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Settings2 } from "lucide-react";
import { cn } from "@/Components/Ui";
import { MODEL_ROLES_SETTINGS_PATH } from "@/Lib/ModelRoles";

/** The way to Settings → Model roles from a notice about a role that has no model. */
export function ModelRolesLink({ variant = "button" }: { variant?: "button" | "inline" }) {
  const { t } = useTranslation();
  return (
    <Link
      to={MODEL_ROLES_SETTINGS_PATH}
      className={cn(
        "inline-flex shrink-0 items-center gap-1 font-medium text-accent-ink",
        variant === "button" ? "h-8 rounded-md bg-accent-soft px-3 text-sm hover:brightness-95" : "hover:underline",
      )}
    >
      {variant === "button" && <Settings2 size={14} />}
      {t("settings.openModelRoles")}
    </Link>
  );
}
