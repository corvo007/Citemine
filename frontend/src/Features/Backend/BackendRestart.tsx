import { Power } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "@/Components/Ui";
import type { UiMessage } from "@/Lib/I18n/Message";
import { isDesktopApp } from "@/Lib/Platform";

/** The message of an ApiError whose request got no answer from the backend (`unreachable`). */
export function isBackendUnreachable(message: UiMessage | null | undefined): boolean {
  return message != null && typeof message !== "string" && message.key === "errors.unreachable";
}

/**
 * The way back when the backend stopped answering. The desktop app's page is served by the backend,
 * so reloading it fails to load and the shell starts the backend again before loading the page
 * (`recover` in desktop/src/main.ts). A browser cannot start it: the notice says how instead.
 */
export function BackendRestart({ message, size = "sm" }: { message: UiMessage | null; size?: "xs" | "sm" }) {
  const { t } = useTranslation();
  if (!isBackendUnreachable(message)) return null;
  if (!isDesktopApp()) return <span className="text-xs">{t("errors.startBackendHint")}</span>;
  return (
    <Button variant="danger" size={size} icon={Power} onClick={() => window.location.reload()}>
      {t("errors.restartBackend")}
    </Button>
  );
}
