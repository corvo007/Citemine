import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { useBlocker } from "react-router-dom";
import { LogOut } from "lucide-react";
import { Dialog } from "@/Components/Dialog";
import { Button } from "@/Components/Ui";
import { SECTION_LABEL_KEYS, type SettingsSection } from "@/Lib/SettingsSections";

/**
 * Asks before the sections' unsaved edits are lost: on leaving the settings page in the app (switching
 * sections keeps them, so that is not asked), and on reloading or closing the page (the browser asks).
 */
export function LeaveGuard({ sections }: { sections: readonly SettingsSection[] }) {
  const { t } = useTranslation();
  const unsaved = sections.length > 0;
  const blocker = useBlocker(
    ({ currentLocation, nextLocation }) => unsaved && nextLocation.pathname !== currentLocation.pathname,
  );

  useEffect(() => {
    if (!unsaved) return;
    const ask = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      // Browsers that predate preventDefault() here ask only when returnValue is set.
      event.returnValue = true;
    };
    window.addEventListener("beforeunload", ask);
    return () => window.removeEventListener("beforeunload", ask);
  }, [unsaved]);

  if (blocker.state !== "blocked") return null;
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) blocker.reset();
      }}
      title={t("settings.leaveTitle")}
      description={t("settings.leaveDesc")}
      footer={
        <>
          <Button autoFocus onClick={() => blocker.reset()}>
            {t("settings.leaveStay")}
          </Button>
          <Button variant="danger" icon={LogOut} onClick={() => blocker.proceed()}>
            {t("settings.leaveDiscard")}
          </Button>
        </>
      }
    >
      <ul className="list-disc space-y-1 pl-5 text-ink-2">
        {sections.map((section) => (
          <li key={section}>{t(SECTION_LABEL_KEYS[section])}</li>
        ))}
      </ul>
    </Dialog>
  );
}
