import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { Loader2 } from "lucide-react";
import { cn } from "@/Components/Ui";
import { messageText } from "@/Lib/I18n/Message";
import type { ZoteroStatusView } from "./useZoteroStatus";

const ZOTERO_SETTINGS_PATH = "/settings?section=zotero";

/** A check's state, and under a failed one what the server got back (no answer, or what Zotero said). */
function StatusLine({
  ok,
  label,
  reason = null,
  busy = false,
}: {
  ok: boolean;
  label: string;
  reason?: string | null;
  busy?: boolean;
}) {
  return (
    <div>
      <div className="flex items-center gap-1.5">
        <span className={cn("h-1.5 w-1.5 shrink-0 rounded-full", ok ? "bg-ok" : "bg-warn")} aria-hidden="true" />
        <span className={ok ? "text-ink-2" : "text-warn"}>{label}</span>
        {busy && <Loader2 size={11} className="animate-spin text-faint" />}
      </div>
      {!ok && reason != null && <p className="break-words pl-3 text-faint">{reason}</p>}
    </div>
  );
}

/**
 * Whether Zotero answers and, where writing is involved, the Debug Bridge, with what to do when not
 * and a link to the settings that hold the address and token.
 */
export function ZoteroStatusLines({
  view,
  bridge,
  foldHint = false,
}: {
  view: ZoteroStatusView;
  bridge: boolean;
  /** In a narrow column: the setup steps open on demand, the settings link stays in sight. */
  foldHint?: boolean;
}) {
  const { t } = useTranslation();
  const { status, checking, error } = view;
  if (status == null) {
    if (error != null) {
      return (
        <p role="alert" className="text-xs text-danger">
          {t("zotero.statusFailed", { message: messageText(error) })}
        </p>
      );
    }
    return (
      <p className="flex items-center gap-1.5 text-xs text-muted">
        <Loader2 size={12} className="animate-spin" />
        {t("zotero.checking")}
      </p>
    );
  }
  const bridgeState = status.bridgeAvailable == null ? "noToken" : status.bridgeAvailable ? "ready" : "down";
  // Without Zotero running the bridge cannot answer either; the first hint covers both.
  const hint = !status.available
    ? t("zotero.notConnectedHint")
    : bridge && bridgeState !== "ready"
      ? t(bridgeState === "noToken" ? "zotero.bridgeNoTokenHint" : "zotero.bridgeDownHint")
      : null;
  const bridgeLabel = {
    ready: "zotero.bridgeReady",
    noToken: "zotero.bridgeNoToken",
    down: "zotero.bridgeDown",
  }[bridgeState];
  const settingsLink = (
    <Link to={ZOTERO_SETTINGS_PATH} className="font-medium text-accent-ink hover:underline">
      {t("zotero.openSettings")}
    </Link>
  );
  return (
    <div role="status" className="space-y-1 text-xs">
      <StatusLine
        ok={status.available}
        label={t(status.available ? "zotero.connected" : "zotero.notConnected")}
        reason={status.error}
        busy={checking}
      />
      {bridge && (
        <StatusLine
          ok={bridgeState === "ready"}
          label={t(bridgeLabel)}
          // Without Zotero the bridge cannot answer either: Zotero's own reason says it.
          reason={status.available ? status.bridgeError : null}
        />
      )}
      {hint != null &&
        (foldHint ? (
          <details className="text-muted">
            <summary className="flex cursor-pointer list-none items-center gap-3 [&::-webkit-details-marker]:hidden">
              <span className="underline decoration-dotted underline-offset-2 hover:text-ink">
                {t("zotero.howToFix")}
              </span>
              {settingsLink}
            </summary>
            <p className="mt-1 leading-5">{hint}</p>
          </details>
        ) : (
          <p className="leading-5 text-muted">
            {hint} {settingsLink}
          </p>
        ))}
    </div>
  );
}
