import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Activity, ChevronRight } from "lucide-react";
import { Button } from "@/Components/Ui";
import { api } from "@/Lib/Api/Client";
import { readError } from "@/Lib/Errors";
import { messageText, type UiMessage } from "@/Lib/I18n/Message";
import type { ZoteroConfig, ZoteroStatus } from "@/Lib/Api/Types";
import { Field, Header, NumberField } from "./Fields";

export function ZoteroSection({
  busy,
  config,
  setConfig,
  onSave,
}: {
  busy: boolean;
  config: ZoteroConfig;
  setConfig: (config: ZoteroConfig) => void;
  onSave: () => Promise<void>;
}) {
  const { t } = useTranslation();
  const [testing, setTesting] = useState(false);
  const [result, setResult] = useState<ZoteroStatus | null>(null);
  const [error, setError] = useState<UiMessage | null>(null);
  const update = (next: ZoteroConfig) => {
    setConfig(next);
    setResult(null);
    setError(null);
  };
  const test = async () => {
    setTesting(true);
    setResult(null);
    setError(null);
    try {
      setResult(await api.testZotero(config));
    } catch (err) {
      setError(readError(err));
    } finally {
      setTesting(false);
    }
  };
  return (
    <section>
      <Header title="Zotero" description={t("settings.zoteroDesc")} onSave={onSave} busy={busy || testing} />
      <fieldset disabled={testing} className="max-w-3xl space-y-4">
        <Field
          label={t("settings.serviceUrl")}
          value={config.baseUrl}
          onChange={(baseUrl) => update({ ...config, baseUrl })}
          placeholder="http://localhost:23119"
        />
        <p className="text-xs leading-5 text-muted">{t("settings.zoteroAddressHint")}</p>
        <Field
          label="Debug Bridge Token"
          type="password"
          value={config.bbtToken}
          onChange={(bbtToken) => update({ ...config, bbtToken })}
        />
        <p className="text-xs leading-5 text-muted">{t("settings.zoteroTokenHint")}</p>
        <NumberField
          label={t("settings.timeoutMs")}
          value={config.timeoutMs}
          onChange={(timeoutMs) => update({ ...config, timeoutMs })}
        />
        <details className="group rounded-lg border border-line bg-surface">
          <summary className="flex cursor-pointer list-none items-center gap-2 rounded-lg px-4 py-3 text-sm font-medium text-ink transition-colors hover:bg-surface-2 [&::-webkit-details-marker]:hidden">
            <ChevronRight size={14} className="shrink-0 text-muted transition-transform group-open:rotate-90" />
            {t("settings.zoteroPathMappings")}
          </summary>
          <div className="border-t border-line px-4 py-3">
            <p className="mb-3 text-xs leading-5 text-muted">{t("settings.zoteroPathHint")}</p>
            <div className="space-y-3">
              {config.pathMappings.map((mapping, index) => (
                <div
                  key={index}
                  className="grid grid-cols-1 gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] sm:items-end"
                >
                  <Field
                    label={t("settings.zoteroHostPath")}
                    value={mapping.zoteroPath}
                    onChange={(zoteroPath) =>
                      update({
                        ...config,
                        pathMappings: config.pathMappings.map((entry, i) =>
                          i === index ? { ...entry, zoteroPath } : entry,
                        ),
                      })
                    }
                  />
                  <Field
                    label={t("settings.zoteroCiteminePath")}
                    value={mapping.citeminePath}
                    onChange={(citeminePath) =>
                      update({
                        ...config,
                        pathMappings: config.pathMappings.map((entry, i) =>
                          i === index ? { ...entry, citeminePath } : entry,
                        ),
                      })
                    }
                  />
                  <Button
                    size="md"
                    onClick={() =>
                      update({ ...config, pathMappings: config.pathMappings.filter((_, i) => i !== index) })
                    }
                  >
                    {t("settings.remove")}
                  </Button>
                </div>
              ))}
              <Button
                onClick={() =>
                  update({ ...config, pathMappings: [...config.pathMappings, { zoteroPath: "", citeminePath: "" }] })
                }
              >
                {t("settings.add")}
              </Button>
            </div>
          </div>
        </details>
        <Button icon={Activity} disabled={busy || testing} loading={testing} onClick={() => void test()}>
          {t("settings.test")}
        </Button>
        {result != null && (
          <div role="status" className="space-y-1 text-sm text-ink-2">
            <p className="break-words">
              {t("settings.zoteroDesktop")}: {t(result.available ? "settings.healthOk" : "settings.healthError")}
              {result.error != null && <span className="text-muted"> — {result.error}</span>}
            </p>
            <p className="break-words">
              Debug Bridge:{" "}
              {t(
                result.bridgeAvailable == null
                  ? "settings.zoteroTokenMissing"
                  : result.bridgeAvailable
                    ? "settings.healthOk"
                    : "settings.healthError",
              )}
              {result.bridgeError != null && <span className="text-muted"> — {result.bridgeError}</span>}
            </p>
          </div>
        )}
        {error != null && (
          <p role="alert" className="text-sm text-danger">
            {messageText(error)}
          </p>
        )}
      </fieldset>
    </section>
  );
}
