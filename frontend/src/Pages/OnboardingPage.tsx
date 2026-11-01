import { type ReactNode, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { ArrowLeft, Check, FlaskConical, KeyRound, Settings, Sparkles } from "lucide-react";
import { LogoMark, Wordmark } from "@/Components/Brand";
import { Button } from "@/Components/Ui";
import { api } from "@/Lib/Api/Client";
import { isHttpUrl } from "@/Lib/HttpUrl";
import { SECRET_INPUT_PROPS } from "@/Pages/Settings/Fields";
import { readError } from "@/Lib/Errors";
import { messageText, type UiMessage } from "@/Lib/I18n/Message";
import { clearDemoMode, setDemoMode } from "@/Lib/Demo";
import { buildSiliconFlowConfig, SILICONFLOW_HOST, type SiliconFlowConfig } from "@/Features/Onboarding/SiliconFlow";
import { needsOnboarding, useSettingsStore } from "@/Stores/SettingsStore";
import type { LlmProviderConfig, LlmRoleAssignments, SettingsResponse } from "@/Lib/Api/Types";

type Mode = "choice" | "siliconflow" | "custom" | "done";

const CUSTOM_MODEL_ID = "custom_model";

export function OnboardingPage() {
  const navigate = useNavigate();
  const { t } = useTranslation();
  const { settings, loading, load } = useSettingsStore();
  const [mode, setMode] = useState<Mode>("choice");
  const [apiKey, setApiKey] = useState("");
  const [custom, setCustom] = useState({
    name: t("settings.typeOpenai"),
    apiHost: "",
    apiKey: "",
    model: "",
    embeddingModel: "Qwen/Qwen3-VL-Embedding-8B",
    rerankerModel: "Qwen/Qwen3-Reranker-8B",
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<UiMessage | null>(null);

  useEffect(() => {
    if (settings == null && !loading) void load();
  }, [load, loading, settings]);

  useEffect(() => {
    // Someone already set up goes on to search; the wizard's own "done" screen waits for "Get started".
    if (mode !== "done" && settings != null && !needsOnboarding(settings)) navigate("/search", { replace: true });
  }, [mode, navigate, settings]);

  const applySiliconFlow = () => persistConfig((current) => buildSiliconFlowConfig(apiKey.trim(), current));

  const applyCustom = async () => {
    if (!isHttpUrl(custom.apiHost)) {
      setError({ key: "onboarding.invalidHost" });
      return;
    }
    await persistConfig((current) => {
      const provider: LlmProviderConfig = {
        id: "prov_custom",
        name: custom.name.trim() || t("onboarding.customName"),
        type: "openai",
        apiHost: custom.apiHost.trim(),
        apiKey: custom.apiKey.trim(),
        enabled: true,
        models: [
          {
            id: CUSTOM_MODEL_ID,
            name: custom.model.trim(),
            model: custom.model.trim(),
            maxTokens: 8192,
            temperature: 0.3,
          },
        ],
      };
      // The one model takes every role: each role is chosen explicitly, nothing falls back to a default.
      const roleAssignments: LlmRoleAssignments = {
        planner: CUSTOM_MODEL_ID,
        answer: CUSTOM_MODEL_ID,
        summarizer: CUSTOM_MODEL_ID,
        deepResearch: {
          coordinator: CUSTOM_MODEL_ID,
          researcher: CUSTOM_MODEL_ID,
          evaluator: CUSTOM_MODEL_ID,
          writer: CUSTOM_MODEL_ID,
        },
      };
      return {
        provider,
        roleAssignments,
        embedding: {
          ...current.embedding,
          provider: "openai",
          baseUrl: custom.apiHost.trim(),
          apiKey: custom.apiKey.trim(),
          model: custom.embeddingModel.trim(),
        },
        reranker: {
          ...current.reranker,
          provider: "openai",
          baseUrl: custom.apiHost.trim(),
          apiKey: custom.apiKey.trim(),
          model: custom.rerankerModel.trim(),
        },
      };
    });
  };

  // Reading the current settings is inside the try too, so a backend that cannot be reached is reported here.
  const persistConfig = async (build: (current: SettingsResponse) => SiliconFlowConfig) => {
    setSaving(true);
    setError(null);
    try {
      const current = settings ?? (await api.getSettings());
      const { provider, roleAssignments, embedding, reranker } = build(current);
      await api.saveLlmProviders([...current.llmProviders.filter((entry) => entry.id !== provider.id), provider]);
      await api.saveEmbedding(embedding);
      await api.saveReranker(reranker);
      await api.saveLlmRoles(roleAssignments);
      clearDemoMode();
      // The done screen before the reload, which makes the settings no longer fresh.
      setMode("done");
      await load();
    } catch (err) {
      setError(readError(err));
    } finally {
      setSaving(false);
    }
  };

  const enterDemo = () => {
    setDemoMode(true);
    navigate("/search", { replace: true });
  };

  if (settings == null && loading) {
    return (
      <div className="flex h-full items-center justify-center text-sm text-muted">{t("onboarding.loadingConfig")}</div>
    );
  }

  return (
    <div className="flex min-h-full items-center justify-center bg-paper px-6 py-10">
      <div className="w-full max-w-xl rounded-xl border border-line bg-surface p-7 shadow-float animate-rise">
        {mode !== "choice" && mode !== "done" && (
          <Button
            variant="ghost"
            size="xs"
            icon={ArrowLeft}
            onClick={() => setMode("choice")}
            className="-ml-2 mb-4 text-muted"
          >
            {t("onboarding.back")}
          </Button>
        )}

        {mode === "choice" && (
          <>
            <div className="mb-6">
              <div className="flex items-center gap-2">
                <LogoMark size={26} />
                <Wordmark className="text-base" />
              </div>
              <h1 className="mt-4 font-serif text-2xl font-semibold tracking-tight text-ink">
                {t("onboarding.configureTitle")}
              </h1>
              <p className="mt-1 text-sm text-muted">{t("onboarding.configureSubtitle")}</p>
            </div>
            <div className="grid gap-3">
              <OnboardingChoice
                icon={Sparkles}
                title={t("onboarding.useSiliconFlow")}
                detail={t("onboarding.useSiliconFlowDesc")}
                onClick={() => setMode("siliconflow")}
              />
              <OnboardingChoice
                icon={Settings}
                title={t("onboarding.customProvider")}
                detail={t("onboarding.customProviderDesc")}
                onClick={() => setMode("custom")}
              />
              <OnboardingChoice
                icon={FlaskConical}
                title={t("onboarding.demoMode")}
                detail={t("onboarding.demoModeDesc")}
                onClick={enterDemo}
              />
            </div>
            <button
              type="button"
              onClick={() => navigate("/settings")}
              className="mt-5 text-xs text-muted underline-offset-2 hover:text-ink hover:underline"
            >
              {t("onboarding.skipWizard")}
            </button>
          </>
        )}

        {mode === "siliconflow" && (
          <OnboardingForm
            title="SiliconFlow"
            disabled={saving || apiKey.trim().length === 0}
            error={error}
            onSubmit={applySiliconFlow}
            saving={saving}
          >
            <Field label="API Host" value={SILICONFLOW_HOST} readOnly />
            <Field label="API Key" value={apiKey} onChange={setApiKey} type="password" autoFocus />
          </OnboardingForm>
        )}

        {mode === "custom" && (
          <OnboardingForm
            title={t("onboarding.customProvider")}
            disabled={
              saving ||
              custom.apiHost.trim().length === 0 ||
              custom.apiKey.trim().length === 0 ||
              custom.model.trim().length === 0
            }
            error={error}
            onSubmit={applyCustom}
            saving={saving}
          >
            <Field
              label={t("onboarding.name")}
              value={custom.name}
              onChange={(value) => setCustom((draft) => ({ ...draft, name: value }))}
              autoFocus
            />
            <Field
              label="API Host"
              value={custom.apiHost}
              onChange={(value) => setCustom((draft) => ({ ...draft, apiHost: value }))}
              placeholder="https://api.example.com/v1"
            />
            <Field
              label="API Key"
              value={custom.apiKey}
              onChange={(value) => setCustom((draft) => ({ ...draft, apiKey: value }))}
              type="password"
            />
            <Field
              label={t("onboarding.llmModel")}
              value={custom.model}
              onChange={(value) => setCustom((draft) => ({ ...draft, model: value }))}
            />
            <Field
              label={t("onboarding.embeddingModel")}
              value={custom.embeddingModel}
              onChange={(value) => setCustom((draft) => ({ ...draft, embeddingModel: value }))}
            />
            <Field
              label={t("onboarding.rerankerModel")}
              value={custom.rerankerModel}
              onChange={(value) => setCustom((draft) => ({ ...draft, rerankerModel: value }))}
            />
          </OnboardingForm>
        )}

        {mode === "done" && (
          <div className="py-8 text-center">
            <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-ok-soft text-ok">
              <Check size={22} />
            </div>
            <h1 className="text-lg font-semibold text-ink">{t("onboarding.doneTitle")}</h1>
            <Button variant="primary" size="md" onClick={() => navigate("/search", { replace: true })} className="mt-5">
              {t("onboarding.getStarted")}
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}

function OnboardingChoice({
  icon: Icon,
  title,
  detail,
  onClick,
}: {
  icon: typeof Sparkles;
  title: string;
  detail: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex items-center gap-3 rounded-lg border border-line bg-surface p-4 text-left transition-colors hover:border-accent/50 hover:bg-accent-soft/40"
    >
      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-accent-soft text-accent-ink">
        <Icon size={17} />
      </span>
      <span className="min-w-0">
        <span className="block text-sm font-medium text-ink">{title}</span>
        <span className="mt-0.5 block text-xs text-muted">{detail}</span>
      </span>
    </button>
  );
}

function OnboardingForm({
  title,
  children,
  disabled,
  error,
  onSubmit,
  saving,
}: {
  title: string;
  children: ReactNode;
  disabled: boolean;
  error: UiMessage | null;
  onSubmit: () => Promise<void>;
  saving: boolean;
}) {
  const { t } = useTranslation();
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        void onSubmit();
      }}
    >
      <div className="mb-5 flex items-center gap-2">
        <KeyRound size={18} className="text-accent-ink" />
        <h1 className="text-lg font-semibold text-ink">{title}</h1>
      </div>
      <div className="space-y-3">{children}</div>
      {error != null && (
        <div className="mt-4 rounded-md border border-danger/20 bg-danger-soft px-3 py-2 text-xs text-danger">
          {messageText(error)}
        </div>
      )}
      <div className="mt-5 flex justify-end">
        <Button type="submit" variant="primary" size="md" disabled={disabled} loading={saving}>
          {saving ? t("onboarding.saving") : t("onboarding.saveConfig")}
        </Button>
      </div>
    </form>
  );
}

function Field({
  label,
  value,
  onChange,
  type = "text",
  placeholder,
  readOnly,
  autoFocus,
}: {
  label: string;
  value: string;
  onChange?: (value: string) => void;
  type?: "text" | "password";
  placeholder?: string;
  readOnly?: boolean;
  autoFocus?: boolean;
}) {
  return (
    <label className="block">
      <span className="text-xs font-medium text-muted">{label}</span>
      <input
        {...(type === "password" ? SECRET_INPUT_PROPS : {})}
        autoFocus={autoFocus}
        readOnly={readOnly}
        type={type}
        value={value}
        placeholder={placeholder}
        onChange={(event) => onChange?.(event.target.value)}
        className="mt-1 block h-9 w-full rounded-md border border-line bg-surface px-3 text-sm text-ink outline-none transition-colors placeholder:text-faint focus:border-accent focus:ring-2 focus:ring-accent-soft read-only:bg-surface-2 read-only:text-muted"
      />
    </label>
  );
}
