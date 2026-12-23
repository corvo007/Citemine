import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { KeyRound, Unlink } from "lucide-react";
import { apiFetch } from "@/Lib/Api/Client";
import { Button, cn } from "@/Components/Ui";

type ConnectorState = "checking" | "connected" | "paired" | "unpaired" | "error";

export function BrowserConnectorCard() {
  const { t } = useTranslation();
  const [state, setState] = useState<ConnectorState>("checking");
  const [connectedCount, setConnectedCount] = useState(0);
  const [pairedCount, setPairedCount] = useState(0);
  const [authRequired, setAuthRequired] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const [detail, setDetail] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const refresh = () =>
    apiFetch<{
      connected: boolean;
      paired: boolean;
      connectedCount?: number;
      pairedCount?: number;
      authRequired?: boolean;
    }>("/api/browser-connector/status")
      .then((s) => {
        setState(s.connected ? "connected" : s.paired ? "paired" : "unpaired");
        setConnectedCount(s.connectedCount ?? (s.connected ? 1 : 0));
        setPairedCount(s.pairedCount ?? (s.paired ? 1 : 0));
        setAuthRequired(s.authRequired ?? false);
        setDetail(null);
      })
      .catch((e) => {
        setState("error");
        setConnectedCount(0);
        setDetail(String(e));
      });
  useEffect(() => {
    void refresh();
    const timer = setInterval(refresh, 5000);
    return () => clearInterval(timer);
  }, []);
  const label =
    state === "connected"
      ? connectedCount > 1
        ? t("settings.connectorConnectedCount", { count: connectedCount })
        : t("settings.connectorConnected")
      : state === "paired"
        ? t("settings.connectorPaired")
        : state === "unpaired"
          ? authRequired
            ? t("settings.connectorUnpaired")
            : t("settings.connectorDisconnected")
          : state === "error"
            ? t("settings.connectorError")
            : t("settings.connectorChecking");
  return (
    <div className="rounded-lg border border-line bg-surface p-4">
      <div className="flex flex-wrap items-center gap-2">
        <span
          className={cn(
            "h-2 w-2 rounded-full",
            state === "connected" ? "bg-ok" : state === "paired" ? "bg-warn" : "bg-line-strong",
          )}
        />
        <h3 className="text-sm font-medium text-ink">{t("settings.connectorTitle")}</h3>
        <span className="text-xs text-muted">{label}</span>
      </div>
      {detail != null && <p className="mt-1 text-xs text-danger">{detail}</p>}
      <p className="mt-2 max-w-2xl text-xs leading-relaxed text-muted">{t("settings.connectorDesc")}</p>
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <Button
          icon={KeyRound}
          onClick={() => {
            void apiFetch<{ code: string }>("/api/browser-connector/pairing", { method: "POST" })
              .then((r) => setCode(r.code))
              .catch((e) => {
                setState("error");
                setDetail(String(e));
              });
          }}
        >
          {t("settings.connectorPair")}
        </Button>
        {pairedCount > 0 &&
          (confirmClear ? (
            <>
              <Button
                variant="danger"
                onClick={() => {
                  setConfirmClear(false);
                  void apiFetch("/api/browser-connector/pairings", {
                    method: "POST",
                    body: JSON.stringify({ action: "clear" }),
                  })
                    .then(() => refresh())
                    .catch((e) => {
                      setState("error");
                      setDetail(String(e));
                    });
                }}
              >
                {t("settings.connectorClearConfirm", { count: pairedCount })}
              </Button>
              <Button variant="ghost" onClick={() => setConfirmClear(false)}>
                {t("common.cancel")}
              </Button>
            </>
          ) : (
            <Button variant="secondary" icon={Unlink} onClick={() => setConfirmClear(true)}>
              {t("settings.connectorClear")}
            </Button>
          ))}
        {code && (
          <span className="font-mono text-sm text-ink">
            {code} <span className="text-xs text-faint">· {t("settings.connectorCodeTtl")}</span>
          </span>
        )}
      </div>
    </div>
  );
}
