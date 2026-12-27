import { type ReactNode, useState } from "react";
import { useTranslation } from "react-i18next";
import { ArrowLeft, KeyRound, Settings, Sparkles } from "lucide-react";
import { Button } from "@/Components/Ui";
import { api, ApiError } from "@/Lib/Api/Client";
import { isHttpUrl } from "@/Lib/HttpUrl";
import { SECRET_INPUT_PROPS } from "@/Pages/Settings/Fields";
import { readError } from "@/Lib/Errors";
import { messageText, type UiMessage } from "@/Lib/I18n/Message";
import {
  buildSiliconFlowConfig,
  SILICONFLOW_REGIONS,
  type SiliconFlowConfig,
  type SiliconFlowRegion,
} from "@/Features/Onboarding/SiliconFlow";
import type { LlmProviderConfig, LlmRoleAssignments, SettingsResponse } from "@/Lib/Api/Types";

type SubMode = "choice" | "siliconflow" | "custom";
type RetrievalSource = "siliconflow" | "same" | "custom";
type LlmType = LlmProviderConfig["type"];

const CUSTOM_MODEL_ID = "custom_model";
const DEFAULT_EMBED_MODEL = "Qwen/Qwen3-VL-Embedding-8B";
const DEFAULT_RERANK_MODEL = "Qwen/Qwen3-Reranker-8B";

type VerificationOutcome =
  | { ok: true; embeddingDimensions?: number }
  | { ok: false; message: UiMessage; canSaveUnverified: boolean };

function isAuthRejection(err: unknown): boolean {
  if (!(err instanceof ApiError)) return false;
  if (err.status === 401 || err.status === 403) return true;
  if (err.payload != null && typeof err.payload === "object") {
    const payload = err.payload as { code?: unknown; error?: unknown };
    if (payload.code === "AUTH_ERROR") return true;
    if (payload.error != null && typeof payload.error === "object" && "code" in payload.error) {
      return (payload.error as { code?: unknown }).code === "AUTH_ERROR";
    }
  }
  return false;
}

async function verifyAllModels(config: SiliconFlowConfig): Promise<VerificationOutcome> {
  const planner = config.provider.models.find((m) => m.id === config.roleAssignments.planner);
  if (planner == null) {
    throw new Error(`Onboarding: planner model ${config.roleAssignments.planner} not found`);
  }
  try {
    await api.testModel({ provider: config.provider, model: planner });
  } catch (err) {
    if (isAuthRejection(err)) {
      return { ok: false, message: { key: "onboarding.keyRejected" }, canSaveUnverified: false };
    }
    return {
      ok: false,
      message: { key: "onboarding.verifyFailed", values: { detail: readError(err) } },
      canSaveUnverified: true,
    };
  }

  try {
    const res = await api.healthcheck(["embedding", "reranker"], {
      embedding: {
        provider: config.embedding.provider,
        baseUrl: config.embedding.baseUrl,
        apiKey: config.embedding.apiKey,
        model: config.embedding.model,
      },
      reranker: {
        provider: config.reranker.provider,
        baseUrl: config.reranker.baseUrl,
        apiKey: config.reranker.apiKey,
        model: config.reranker.model,
      },
    });
    const embedRes = res.results.find((r) => r.service === "embedding");
    if (embedRes != null && embedRes.status !== "ok") {
      return {
        ok: false,
        message: { key: "onboarding.verifyEmbeddingFailed", values: { detail: embedRes.error ?? "unknown error" } },
        canSaveUnverified: embedRes.reason === "transient",
      };
    }
    const rerankRes = res.results.find((r) => r.service === "reranker");
    if (rerankRes != null && rerankRes.status !== "ok") {
      return {
        ok: false,
        message: { key: "onboarding.verifyRerankerFailed", values: { detail: rerankRes.error ?? "unknown error" } },
        canSaveUnverified: rerankRes.reason === "transient",
      };
    }
    return { ok: true, embeddingDimensions: embedRes?.dimensions };
  } catch (err) {
    return {
      ok: false,
      message: { key: "onboarding.verifyFailed", values: { detail: readError(err) } },
      canSaveUnverified: true,
    };
  }
}

export function StepModels({
  settings,
  onSaved,
  onOpenSettings,
  onBack,
}: {
  settings: SettingsResponse | null;
  onSaved: () => Promise<void>;
  onOpenSettings: () => void;
  onBack: () => void;
}) {
  const { t, i18n } = useTranslation();
  const [subMode, setSubMode] = useState<SubMode>("choice");
  const [apiKey, setApiKey] = useState("");
  const [region, setRegion] = useState<SiliconFlowRegion>(() => (i18n.language === "zh" ? "cn" : "global"));

  const [llmType, setLlmType] = useState<LlmType>("openai");
  const [customLlm, setCustomLlm] = useState({
    name: t("settings.typeOpenai"),
    apiHost: "",
    apiKey: "",
    model: "",
  });
  const [retrievalSource, setRetrievalSource] = useState<RetrievalSource>("siliconflow");
  const [sfRetRegion, setSfRetRegion] = useState<SiliconFlowRegion>(() => (i18n.language === "zh" ? "cn" : "global"));
  const [sfRetKey, setSfRetKey] = useState("");
  const [embedCfg, setEmbedCfg] = useState({
    baseUrl: "",
    apiKey: "",
    model: DEFAULT_EMBED_MODEL,
  });
  const [separateReranker, setSeparateReranker] = useState(false);
  const [rerankCfg, setRerankCfg] = useState({
    baseUrl: "",
    apiKey: "",
    model: DEFAULT_RERANK_MODEL,
  });

  const [saving, setSaving] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [error, setError] = useState<UiMessage | null>(null);
  const [canSaveUnverified, setCanSaveUnverified] = useState(false);

  const persistConfig = async (build: (current: SettingsResponse) => SiliconFlowConfig, verify: boolean) => {
    setSaving(true);
    setError(null);
    setCanSaveUnverified(false);
    try {
      const current = settings ?? (await api.getSettings());
      const config = build(current);
      let detectedEmbeddingDimensions: number | undefined;
      if (verify) {
        setVerifying(true);
        const outcome = await verifyAllModels(config).finally(() => setVerifying(false));
        if (!outcome.ok) {
          setError(outcome.message);
          setCanSaveUnverified(outcome.canSaveUnverified);
          return;
        }
        detectedEmbeddingDimensions = outcome.embeddingDimensions;
      }
      const { provider, roleAssignments, embedding, reranker } = config;
      await api.saveLlmProviders([...current.llmProviders.filter((entry) => entry.id !== provider.id), provider]);
      await api.saveEmbedding(
        detectedEmbeddingDimensions != null ? { ...embedding, dimensions: detectedEmbeddingDimensions } : embedding,
      );
      await api.saveReranker(reranker);
      await api.saveLlmRoles(roleAssignments);
      await onSaved();
    } catch (err) {
      setError(readError(err));
    } finally {
      setSaving(false);
    }
  };

  const applySiliconFlow = (verify = true) =>
    persistConfig((current) => buildSiliconFlowConfig(apiKey.trim(), region, current), verify);

  const applyCustom = async (verify = true) => {
    if (!isHttpUrl(customLlm.apiHost)) {
      setError({ key: "onboarding.invalidHost" });
      return;
    }
    let embedHost = customLlm.apiHost.trim();
    let embedKey = customLlm.apiKey.trim();
    let embedProvider: "openai" | "siliconflow" = "openai";
    let rerankHost = embedHost;
    let rerankKey = embedKey;
    let rerankProvider: "openai" | "siliconflow" = "openai";

    if (retrievalSource === "siliconflow") {
      const sfHost = SILICONFLOW_REGIONS[sfRetRegion].host;
      embedHost = sfHost;
      embedKey = sfRetKey.trim();
      embedProvider = "siliconflow";
      rerankHost = sfHost;
      rerankKey = sfRetKey.trim();
      rerankProvider = "siliconflow";
    } else if (retrievalSource === "custom") {
      if (!isHttpUrl(embedCfg.baseUrl)) {
        setError({ key: "onboarding.invalidEmbeddingHost" });
        return;
      }
      embedHost = embedCfg.baseUrl.trim();
      embedKey = embedCfg.apiKey.trim();
      if (separateReranker) {
        if (!isHttpUrl(rerankCfg.baseUrl)) {
          setError({ key: "onboarding.invalidRerankerHost" });
          return;
        }
        rerankHost = rerankCfg.baseUrl.trim();
        rerankKey = rerankCfg.apiKey.trim();
      } else {
        rerankHost = embedHost;
        rerankKey = embedKey;
      }
    }

    await persistConfig((current) => {
      const provider: LlmProviderConfig = {
        id: "prov_custom",
        name: customLlm.name.trim() || t("onboarding.customName"),
        type: llmType,
        apiHost: customLlm.apiHost.trim(),
        apiKey: customLlm.apiKey.trim(),
        enabled: true,
        models: [
          {
            id: CUSTOM_MODEL_ID,
            name: customLlm.model.trim(),
            model: customLlm.model.trim(),
            maxTokens: 8192,
            temperature: 0.3,
          },
        ],
      };
      const roleAssignments: LlmRoleAssignments = {
        planner: CUSTOM_MODEL_ID,
        answer: CUSTOM_MODEL_ID,
        judge: CUSTOM_MODEL_ID,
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
          provider: embedProvider,
          baseUrl: embedHost,
          apiKey: embedKey,
          model: embedCfg.model.trim(),
        },
        reranker: {
          ...current.reranker,
          provider: rerankProvider,
          baseUrl: rerankHost,
          apiKey: rerankKey,
          model: rerankCfg.model.trim(),
        },
      };
    }, verify);
  };

  const customDisabled =
    !customLlm.apiHost.trim() ||
    !customLlm.model.trim() ||
    !embedCfg.model.trim() ||
    !rerankCfg.model.trim() ||
    (retrievalSource === "siliconflow" && !sfRetKey.trim()) ||
    (retrievalSource === "custom" && (!embedCfg.baseUrl.trim() || (separateReranker && !rerankCfg.baseUrl.trim())));

  if (subMode === "choice") {
    return (
      <div>
        <h2 className="font-serif text-xl font-semibold tracking-tight text-ink">{t("onboarding.configureTitle")}</h2>
        <p className="mt-1.5 text-sm leading-relaxed text-muted">{t("onboarding.configureSubtitle")}</p>

        <div className="mt-5 grid gap-3">
          <ChoiceCard
            icon={Sparkles}
            title={t("onboarding.siliconflowTitle")}
            detail={t("onboarding.siliconflowDetail")}
            onClick={() => {
              setError(null);
              setSubMode("siliconflow");
            }}
          />
          <ChoiceCard
            icon={Settings}
            title={t("onboarding.customTitle")}
            detail={t("onboarding.customSplitDetail")}
            onClick={() => {
              setError(null);
              setSubMode("custom");
            }}
          />
        </div>

        <div className="mt-6 flex items-center justify-between">
          <Button type="button" variant="ghost" size="sm" icon={ArrowLeft} onClick={onBack}>
            {t("onboarding.prevStep")}
          </Button>
          <button
            type="button"
            onClick={onOpenSettings}
            className="text-xs text-muted hover:text-ink underline-offset-2 hover:underline"
          >
            {t("onboarding.configureManually")}
          </button>
        </div>
      </div>
    );
  }

  if (subMode === "siliconflow") {
    return (
      <div>
        <Button
          type="button"
          variant="ghost"
          size="xs"
          icon={ArrowLeft}
          onClick={() => {
            setError(null);
            setSubMode("choice");
          }}
          className="-ml-2 mb-3 text-muted"
        >
          {t("onboarding.back")}
        </Button>
        <ModelForm
          title={t("onboarding.siliconflowHeading")}
          error={error}
          saving={saving}
          verifying={verifying}
          disabled={!apiKey.trim()}
          onSubmit={() => applySiliconFlow(true)}
          onSaveUnverified={canSaveUnverified ? () => void applySiliconFlow(false) : null}
        >
          <div>
            <span className="text-xs font-medium text-muted">{t("onboarding.siliconflowRegion")}</span>
            <div className="mt-1 grid grid-cols-2 gap-2">
              {(["cn", "global"] as const).map((key) => {
                const selected = region === key;
                return (
                  <button
                    key={key}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => {
                      setRegion(key);
                      setError(null);
                      setCanSaveUnverified(false);
                    }}
                    className={`rounded-md border px-3 py-2 text-left transition-colors ${
                      selected ? "border-accent bg-accent-soft/50" : "border-line bg-surface hover:border-line-strong"
                    }`}
                  >
                    <span className="block text-xs font-medium text-ink">
                      {t(key === "cn" ? "onboarding.regionCn" : "onboarding.regionGlobal")}
                    </span>
                    <span className="block font-mono text-[11px] text-muted">
                      {key === "cn" ? "siliconflow.cn" : "siliconflow.com"}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
          <p className="text-xs leading-relaxed text-muted">
            {t("onboarding.siliconflowHint", { site: region === "cn" ? "siliconflow.cn" : "siliconflow.com" })}
          </p>
          <Field
            label={t("onboarding.apiKeyLabel")}
            type="password"
            value={apiKey}
            onChange={(value) => {
              setApiKey(value);
              setError(null);
              setCanSaveUnverified(false);
            }}
            placeholder="sk-..."
            autoFocus
          />
          <Field label={t("onboarding.apiHostLabel")} value={SILICONFLOW_REGIONS[region].host} readOnly />
        </ModelForm>
      </div>
    );
  }

  return (
    <div>
      <Button
        type="button"
        variant="ghost"
        size="xs"
        icon={ArrowLeft}
        onClick={() => {
          setError(null);
          setSubMode("choice");
        }}
        className="-ml-2 mb-3 text-muted"
      >
        {t("onboarding.back")}
      </Button>
      <ModelForm
        title={t("onboarding.customHeading")}
        error={error}
        saving={saving}
        verifying={verifying}
        disabled={customDisabled}
        onSubmit={() => applyCustom(true)}
        onSaveUnverified={canSaveUnverified ? () => void applyCustom(false) : null}
      >
        <div className="space-y-3 rounded-lg border border-line bg-paper/40 p-3.5">
          <div className="text-xs font-semibold text-ink">{t("onboarding.customLlmSection")}</div>
          <div className="grid grid-cols-3 gap-2">
            {(
              [
                ["openai", "OpenAI"],
                ["anthropic", "Anthropic"],
                ["gemini", "Gemini"],
              ] as const
            ).map(([type, label]) => (
              <button
                key={type}
                type="button"
                aria-pressed={llmType === type}
                onClick={() => setLlmType(type)}
                className={`rounded-md border px-2.5 py-1.5 text-xs font-medium transition-colors ${
                  llmType === type
                    ? "border-accent bg-accent-soft/50 text-accent-ink"
                    : "border-line bg-surface text-muted hover:text-ink"
                }`}
              >
                {label}
              </button>
            ))}
          </div>
          <Field
            label={t("onboarding.apiHostLabel")}
            value={customLlm.apiHost}
            onChange={(value) => setCustomLlm((c) => ({ ...c, apiHost: value }))}
            placeholder={
              llmType === "anthropic"
                ? "https://api.anthropic.com"
                : llmType === "gemini"
                  ? "https://generativelanguage.googleapis.com"
                  : "https://api.openai.com/v1"
            }
            autoFocus
          />
          <Field
            label={t("onboarding.apiKeyLabel")}
            type="password"
            value={customLlm.apiKey}
            onChange={(value) => setCustomLlm((c) => ({ ...c, apiKey: value }))}
            placeholder="sk-..."
          />
          <Field
            label={t("onboarding.chatModelLabel")}
            value={customLlm.model}
            onChange={(value) => setCustomLlm((c) => ({ ...c, model: value }))}
            placeholder={
              llmType === "anthropic" ? "claude-sonnet-4-5" : llmType === "gemini" ? "gemini-2.5-pro" : "deepseek-chat"
            }
          />
        </div>

        <div className="space-y-3 rounded-lg border border-line bg-paper/40 p-3.5">
          <div className="text-xs font-semibold text-ink">{t("onboarding.customRetrievalSection")}</div>
          <div className="grid grid-cols-3 gap-1.5">
            {(
              [
                ["siliconflow", "onboarding.retSourceSf"],
                ["same", "onboarding.retSourceSame"],
                ["custom", "onboarding.retSourceCustom"],
              ] as const
            ).map(([mode, labelKey]) => (
              <button
                key={mode}
                type="button"
                aria-pressed={retrievalSource === mode}
                onClick={() => setRetrievalSource(mode)}
                className={`rounded-md border px-2 py-1.5 text-[11px] font-medium transition-colors ${
                  retrievalSource === mode
                    ? "border-accent bg-accent-soft/50 text-accent-ink"
                    : "border-line bg-surface text-muted hover:text-ink"
                }`}
              >
                {t(labelKey)}
              </button>
            ))}
          </div>

          {retrievalSource === "siliconflow" && (
            <>
              <div className="grid grid-cols-2 gap-2">
                {(["cn", "global"] as const).map((key) => (
                  <button
                    key={key}
                    type="button"
                    aria-pressed={sfRetRegion === key}
                    onClick={() => setSfRetRegion(key)}
                    className={`rounded-md border px-2.5 py-1.5 text-left text-xs ${
                      sfRetRegion === key
                        ? "border-accent bg-accent-soft/50 text-ink"
                        : "border-line bg-surface text-muted"
                    }`}
                  >
                    {t(key === "cn" ? "onboarding.regionCn" : "onboarding.regionGlobal")}
                  </button>
                ))}
              </div>
              <Field
                label={t("onboarding.sfRetrievalKeyLabel")}
                type="password"
                value={sfRetKey}
                onChange={setSfRetKey}
                placeholder="sk-..."
              />
            </>
          )}

          {retrievalSource === "custom" && (
            <>
              <Field
                label={t("onboarding.embeddingHostLabel")}
                value={embedCfg.baseUrl}
                onChange={(value) => setEmbedCfg((c) => ({ ...c, baseUrl: value }))}
                placeholder="https://api.siliconflow.cn/v1"
              />
              <Field
                label={t("onboarding.embeddingKeyLabel")}
                type="password"
                value={embedCfg.apiKey}
                onChange={(value) => setEmbedCfg((c) => ({ ...c, apiKey: value }))}
                placeholder="sk-..."
              />
              <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-muted">
                <input
                  type="checkbox"
                  checked={separateReranker}
                  onChange={(e) => setSeparateReranker(e.target.checked)}
                  className="h-3.5 w-3.5 accent-accent"
                />
                <span>{t("onboarding.separateRerankerToggle")}</span>
              </label>
              {separateReranker && (
                <>
                  <Field
                    label={t("onboarding.rerankerHostLabel")}
                    value={rerankCfg.baseUrl}
                    onChange={(value) => setRerankCfg((c) => ({ ...c, baseUrl: value }))}
                    placeholder="https://api.example.com/v1"
                  />
                  <Field
                    label={t("onboarding.rerankerKeyLabel")}
                    type="password"
                    value={rerankCfg.apiKey}
                    onChange={(value) => setRerankCfg((c) => ({ ...c, apiKey: value }))}
                    placeholder="sk-..."
                  />
                </>
              )}
            </>
          )}

          <div className="space-y-3">
            <Field
              label={t("onboarding.embeddingModelLabel")}
              value={embedCfg.model}
              onChange={(value) => setEmbedCfg((c) => ({ ...c, model: value }))}
            />
            <Field
              label={t("onboarding.rerankerModelLabel")}
              value={rerankCfg.model}
              onChange={(value) => setRerankCfg((c) => ({ ...c, model: value }))}
            />
          </div>
        </div>
      </ModelForm>
    </div>
  );
}

function ChoiceCard({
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

function ModelForm({
  title,
  children,
  disabled,
  error,
  onSubmit,
  saving,
  verifying,
  onSaveUnverified,
}: {
  title: string;
  children: ReactNode;
  disabled: boolean;
  error: UiMessage | null;
  onSubmit: () => Promise<void>;
  saving: boolean;
  verifying: boolean;
  onSaveUnverified: (() => void) | null;
}) {
  const { t } = useTranslation();
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        void onSubmit();
      }}
    >
      <div className="mb-4 flex items-center gap-2">
        <KeyRound size={18} className="text-accent-ink" />
        <h2 className="text-lg font-semibold text-ink">{title}</h2>
      </div>
      <div className="space-y-3">{children}</div>
      {error != null && (
        <div className="mt-4 rounded-md border border-danger/20 bg-danger-soft px-3 py-2 text-xs text-danger">
          {messageText(error)}
        </div>
      )}
      <div className="mt-5 flex justify-end gap-2">
        {onSaveUnverified != null && !saving && (
          <Button type="button" variant="secondary" size="md" onClick={onSaveUnverified}>
            {t("onboarding.saveUnverified")}
          </Button>
        )}
        <Button type="submit" variant="primary" size="md" disabled={disabled} loading={saving}>
          {verifying ? t("onboarding.verifying") : saving ? t("onboarding.saving") : t("onboarding.saveAndContinue")}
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
