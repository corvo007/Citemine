import { useEffect, useRef, useState } from "react";
import { Activity } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "@/Components/Ui";
import { api } from "@/Lib/Api/Client";
import type { LlmProviderConfig, ModelTestResponse } from "@/Lib/Api/Types";
import { readError } from "@/Lib/Errors";
import { messageText, type UiMessage } from "@/Lib/I18n/Message";
import { providerConnectionKey } from "./Factories";

export function ModelTest({ provider, busy }: { provider: LlmProviderConfig; busy: boolean }) {
  const { t } = useTranslation();
  const [selectedId, setSelectedId] = useState("");
  const model = provider.models.find((entry) => entry.id === selectedId) ?? provider.models[0];
  const signature = JSON.stringify([providerConnectionKey(provider), model]);
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<{
    signature: string;
    outcome: { status: "ok"; response: ModelTestResponse } | { status: "error"; message: UiMessage };
  } | null>(null);
  const controller = useRef<AbortController | null>(null);
  useEffect(() => () => controller.current?.abort(), [signature]);

  const test = async () => {
    if (model == null) return;
    const request = new AbortController();
    controller.current = request;
    setRunning(true);
    setResult(null);
    try {
      const response = await api.testModel({ provider, model }, request.signal);
      if (!request.signal.aborted) setResult({ signature, outcome: { status: "ok", response } });
    } catch (err) {
      if (!request.signal.aborted) setResult({ signature, outcome: { status: "error", message: readError(err) } });
    } finally {
      if (controller.current === request) {
        controller.current = null;
        setRunning(false);
      }
    }
  };
  const outcome = result?.signature === signature ? result.outcome : null;
  return (
    <div className="space-y-1.5 sm:ml-auto sm:text-right">
      <div className="flex flex-wrap items-center gap-2 sm:justify-end">
        <select
          aria-label={t("settings.testModel")}
          value={model?.id ?? ""}
          disabled={running || busy}
          onChange={(event) => setSelectedId(event.target.value)}
          className="h-8 min-w-44 max-w-full rounded-md border border-line bg-surface px-2.5 text-xs font-medium text-ink outline-none transition-colors focus:border-accent disabled:bg-surface-2 disabled:text-muted"
        >
          {provider.models.length === 0 && <option value="">{t("settings.testNoModel")}</option>}
          {provider.models.map((entry) => (
            <option key={entry.id} value={entry.id}>
              {entry.name || entry.model || t("settings.newModel")}
            </option>
          ))}
        </select>
        <Button
          size="sm"
          variant="secondary"
          icon={Activity}
          onClick={() => void test()}
          disabled={
            busy || running || provider.apiHost.trim().length === 0 || model == null || model.model.trim().length === 0
          }
        >
          {t(running ? "settings.testing" : "settings.test")}
        </Button>
      </div>
      <p className="text-xs text-faint">{t("settings.testGenerationHint")}</p>
      {outcome != null && (
        <div
          role="status"
          className={`whitespace-pre-wrap break-words text-xs ${outcome.status === "ok" ? "text-ok" : "text-danger"}`}
        >
          {outcome.status === "ok" ? (
            <>
              {t("settings.testGenerationOk", { model: outcome.response.model, ms: outcome.response.latencyMs })}
              <span className="mt-1 block text-muted">{outcome.response.text}</span>
            </>
          ) : (
            t("settings.testFailed", { message: messageText(outcome.message) })
          )}
        </div>
      )}
    </div>
  );
}
