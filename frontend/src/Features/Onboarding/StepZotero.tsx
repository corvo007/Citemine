import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { BookOpen, CheckCircle2, KeyRound, RefreshCw } from "lucide-react";
import { Button } from "@/Components/Ui";
import { api } from "@/Lib/Api/Client";
import { readError } from "@/Lib/Errors";
import { messageText, type UiMessage } from "@/Lib/I18n/Message";
import { SECRET_INPUT_PROPS } from "@/Pages/Settings/Fields";
import { ZoteroStatusLines } from "@/Features/Zotero/ZoteroStatusLines";
import { useZoteroStatus } from "@/Features/Zotero/useZoteroStatus";
import { useZoteroTask } from "@/Features/Zotero/useZoteroTask";
import type { ZoteroConfig } from "@/Lib/Api/Types";

const DEFAULT_ZOTERO_CONFIG: ZoteroConfig = {
  baseUrl: "http://localhost:23119",
  bbtToken: "",
  timeoutMs: 30000,
  pathMappings: [],
};

export function StepZotero({
  zoteroConfig,
  onConfigSaved,
}: {
  zoteroConfig: ZoteroConfig | undefined;
  onConfigSaved: () => Promise<void>;
}) {
  const { t } = useTranslation();
  const zotero = useZoteroStatus(true);
  const importTask = useZoteroTask("citemine.zoteroTaskId");
  const [bbtToken, setBbtToken] = useState(zoteroConfig?.bbtToken ?? "");
  const [savingToken, setSavingToken] = useState(false);
  const [tokenMessage, setTokenMessage] = useState<UiMessage | null>(null);
  const [tokenError, setTokenError] = useState<UiMessage | null>(null);

  useEffect(() => {
    if (zoteroConfig?.bbtToken != null && bbtToken === "") {
      setBbtToken(zoteroConfig.bbtToken);
    }
  }, [bbtToken, zoteroConfig?.bbtToken]);

  const zoteroReady = zotero.status?.available === true;
  const bridgeReady = zotero.status?.bridgeAvailable === true;
  const importing = importTask.state.running;

  const handleVerifyAndSaveToken = async () => {
    const trimmed = bbtToken.trim();
    if (trimmed.length === 0) return;
    setSavingToken(true);
    setTokenMessage(null);
    setTokenError(null);
    try {
      const nextConfig: ZoteroConfig = {
        ...(zoteroConfig ?? DEFAULT_ZOTERO_CONFIG),
        bbtToken: trimmed,
      };
      const status = await api.testZotero(nextConfig);
      if (status.bridgeAvailable !== true) {
        setTokenError(
          status.bridgeError ??
            status.error ?? {
              key: "onboarding.zoteroBridgeVerifyFailed",
            },
        );
        return;
      }
      await api.saveZotero(nextConfig);
      await onConfigSaved();
      zotero.refresh();
      setTokenMessage({ key: "onboarding.zoteroBridgeSaved" });
    } catch (err) {
      setTokenError(readError(err));
    } finally {
      setSavingToken(false);
    }
  };

  return (
    <div className="space-y-4">
      <div>
        <h2 className="font-serif text-xl font-semibold tracking-tight text-ink">{t("onboarding.step5Title")}</h2>
        <p className="mt-1 text-sm leading-relaxed text-muted">{t("onboarding.step5Subtitle")}</p>
      </div>

      <div
        className={`rounded-lg border p-4 space-y-3 transition-colors ${
          zoteroReady ? "border-accent/40 bg-accent-soft/20" : "border-line bg-paper/60"
        }`}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2">
            <BookOpen className={`h-4 w-4 ${zoteroReady ? "text-accent-ink" : "text-muted"}`} />
            <span className="text-sm font-medium text-ink">{t("onboarding.zoteroCardTitle")}</span>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="xs"
            icon={RefreshCw}
            loading={zotero.checking}
            onClick={zotero.refresh}
          >
            {t("onboarding.zoteroRecheck")}
          </Button>
        </div>

        <ZoteroStatusLines view={zotero} bridge />

        {!bridgeReady && (
          <div className="rounded-md border border-line bg-surface p-3 space-y-2.5">
            <div className="flex items-center gap-1.5 text-xs font-medium text-ink">
              <KeyRound className="h-3.5 w-3.5 text-muted" />
              <span>{t("onboarding.zoteroBridgeTitle")}</span>
              <span className="rounded bg-surface-2 px-1.5 py-0.5 text-[10px] font-normal text-muted">
                {t("onboarding.optionalTag")}
              </span>
            </div>
            <p className="text-xs leading-relaxed text-muted">{t("onboarding.zoteroBridgeHint")}</p>
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
              <input
                type="password"
                aria-label={t("onboarding.zoteroBridgeTokenLabel")}
                value={bbtToken}
                onChange={(e) => {
                  setBbtToken(e.target.value);
                  setTokenMessage(null);
                  setTokenError(null);
                }}
                placeholder={t("onboarding.zoteroBridgeTokenPlaceholder")}
                {...SECRET_INPUT_PROPS}
                className="h-9 min-w-0 flex-1 rounded-md border border-line bg-paper px-3 text-sm text-ink outline-none transition-colors placeholder:text-faint focus:border-accent focus:ring-2 focus:ring-accent-soft"
              />
              <Button
                type="button"
                variant="secondary"
                size="sm"
                loading={savingToken}
                disabled={savingToken || bbtToken.trim().length === 0}
                onClick={() => void handleVerifyAndSaveToken()}
              >
                {t("onboarding.zoteroBridgeVerifySave")}
              </Button>
            </div>
            {tokenMessage != null && (
              <p className="flex items-center gap-1.5 text-xs text-ok">
                <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                <span>{messageText(tokenMessage)}</span>
              </p>
            )}
            {tokenError != null && <p className="text-xs text-danger">{messageText(tokenError)}</p>}
          </div>
        )}

        {zoteroReady && (
          <div className="flex flex-wrap items-center gap-2 pt-1">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              loading={importing}
              disabled={importing}
              onClick={() =>
                importTask.start({
                  action: "import",
                  libraryId: "default",
                })
              }
            >
              {importing ? t("onboarding.zoteroImporting") : t("onboarding.zoteroImportNow")}
            </Button>
            {importing && <span className="text-xs text-muted">{t("onboarding.zoteroImportBackgroundHint")}</span>}
          </div>
        )}
      </div>
    </div>
  );
}
