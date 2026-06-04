import { type ReactNode, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { ArrowLeft, Check, FlaskConical, KeyRound, Settings, Sparkles } from "lucide-react";
import { api } from "@/lib/api/client";
import { buildSiliconFlowConfig, SILICONFLOW_HOST } from "@/features/onboarding/siliconflow";
import { isSettingsConfigured, useSettingsStore } from "@/stores/settingsStore";
import type { LlmProviderConfig, LlmRoleAssignments, SettingsResponse } from "@/types/api";

type Mode = "choice" | "siliconflow" | "custom" | "done";

const CUSTOM_MODEL_ID = "custom_default_model";

export function OnboardingPage() {
  const navigate = useNavigate();
  const { settings, loading, load } = useSettingsStore();
  const [mode, setMode] = useState<Mode>("choice");
  const [apiKey, setApiKey] = useState("");
  const [custom, setCustom] = useState({
    name: "OpenAI Compatible",
    apiHost: "",
    apiKey: "",
    model: "",
    embeddingModel: "Qwen/Qwen3-VL-Embedding-8B",
    rerankerModel: "Qwen/Qwen3-Reranker-8B",
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (settings == null && !loading) void load();
  }, [load, loading, settings]);

  useEffect(() => {
    if (settings != null && isSettingsConfigured(settings)) navigate("/search", { replace: true });
  }, [navigate, settings]);

  const applySiliconFlow = async () => {
    const current = await ensureSettings(settings);
    const config = buildSiliconFlowConfig(apiKey.trim(), current);
    await persistConfig(current, [config.provider], config.roleAssignments, config.embedding, config.reranker);
  };

  const applyCustom = async () => {
    const current = await ensureSettings(settings);
    const provider: LlmProviderConfig = {
      id: "prov_custom",
      name: custom.name.trim() || "Custom",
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
    const roleAssignments: LlmRoleAssignments = {
      defaultModelId: CUSTOM_MODEL_ID,
      planner: "",
      answer: "",
      summarizer: "",
      deepResearch: { coordinator: "", researcher: "", evaluator: "", writer: "" },
    };
    await persistConfig(
      current,
      [provider],
      roleAssignments,
      { ...current.embedding, provider: "openai", baseUrl: custom.apiHost.trim(), apiKey: custom.apiKey.trim(), model: custom.embeddingModel.trim() },
      { ...current.reranker, provider: "openai", baseUrl: custom.apiHost.trim(), apiKey: custom.apiKey.trim(), model: custom.rerankerModel.trim() },
    );
  };

  const persistConfig = async (
    current: SettingsResponse,
    providersToUpsert: LlmProviderConfig[],
    roleAssignments: LlmRoleAssignments,
    embedding: SettingsResponse["embedding"],
    reranker: SettingsResponse["reranker"],
  ) => {
    setSaving(true);
    setError(null);
    try {
      const replacingIds = new Set(providersToUpsert.map((provider) => provider.id));
      await api.saveLlmProviders([...current.llmProviders.filter((provider) => !replacingIds.has(provider.id)), ...providersToUpsert]);
      await api.saveEmbedding(embedding);
      await api.saveReranker(reranker);
      await api.saveLlmRoles(roleAssignments);
      window.localStorage.removeItem("citemine.demoMode");
      await load();
      setMode("done");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const enterDemo = () => {
    window.localStorage.setItem("citemine.demoMode", "1");
    navigate("/search", { replace: true });
  };

  if (settings == null && loading) {
    return <div className="flex h-full items-center justify-center text-sm text-slate-500">正在加载配置...</div>;
  }

  return (
    <div className="flex min-h-full items-center justify-center bg-slate-50 px-6 py-10">
      <div className="w-full max-w-xl rounded-lg border border-slate-200 bg-white p-6 shadow-sm">
        {mode !== "choice" && mode !== "done" && (
          <button type="button" onClick={() => setMode("choice")} className="mb-4 flex items-center gap-1 text-xs text-slate-500 hover:text-slate-800">
            <ArrowLeft size={14} />
            返回
          </button>
        )}

        {mode === "choice" && (
          <>
            <div className="mb-6">
              <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                <FlaskConical size={18} className="text-blue-600" />
                CiteMine
              </div>
              <h1 className="mt-3 text-2xl font-semibold text-slate-950">配置研究引擎</h1>
            </div>
            <div className="grid gap-3">
              <OnboardingChoice icon={Sparkles} title="使用 SiliconFlow" detail="一个 API key 配好 LLM、Embedding 和 Reranker。" onClick={() => setMode("siliconflow")} />
              <OnboardingChoice icon={Settings} title="自定义 Provider" detail="连接 OpenAI-compatible 或自建服务。" onClick={() => setMode("custom")} />
              <OnboardingChoice icon={FlaskConical} title="Demo 模式" detail="只使用前端演示数据，不修改后端设置。" onClick={enterDemo} />
            </div>
            <button type="button" onClick={() => navigate("/settings")} className="mt-5 text-xs text-slate-500 hover:text-slate-800">
              跳过向导，手动配置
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
            title="自定义 Provider"
            disabled={saving || custom.apiHost.trim().length === 0 || custom.apiKey.trim().length === 0 || custom.model.trim().length === 0}
            error={error}
            onSubmit={applyCustom}
            saving={saving}
          >
            <Field label="名称" value={custom.name} onChange={(value) => setCustom((draft) => ({ ...draft, name: value }))} autoFocus />
            <Field label="API Host" value={custom.apiHost} onChange={(value) => setCustom((draft) => ({ ...draft, apiHost: value }))} placeholder="https://api.example.com/v1" />
            <Field label="API Key" value={custom.apiKey} onChange={(value) => setCustom((draft) => ({ ...draft, apiKey: value }))} type="password" />
            <Field label="LLM Model" value={custom.model} onChange={(value) => setCustom((draft) => ({ ...draft, model: value }))} />
            <Field label="Embedding Model" value={custom.embeddingModel} onChange={(value) => setCustom((draft) => ({ ...draft, embeddingModel: value }))} />
            <Field label="Reranker Model" value={custom.rerankerModel} onChange={(value) => setCustom((draft) => ({ ...draft, rerankerModel: value }))} />
          </OnboardingForm>
        )}

        {mode === "done" && (
          <div className="py-8 text-center">
            <div className="mx-auto mb-4 flex h-10 w-10 items-center justify-center rounded-full bg-emerald-50 text-emerald-600">
              <Check size={20} />
            </div>
            <h1 className="text-lg font-semibold text-slate-900">配置已保存</h1>
            <button type="button" onClick={() => navigate("/search", { replace: true })} className="mt-5 rounded-md bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700">
              开始使用
            </button>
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
    <button type="button" onClick={onClick} className="flex items-center gap-3 rounded-md border border-slate-200 p-4 text-left hover:border-blue-300 hover:bg-blue-50/40">
      <Icon size={18} className="shrink-0 text-blue-600" />
      <span className="min-w-0">
        <span className="block text-sm font-medium text-slate-900">{title}</span>
        <span className="mt-0.5 block text-xs text-slate-500">{detail}</span>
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
  error: string | null;
  onSubmit: () => Promise<void>;
  saving: boolean;
}) {
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        void onSubmit();
      }}
    >
      <div className="mb-5 flex items-center gap-2">
        <KeyRound size={18} className="text-blue-600" />
        <h1 className="text-lg font-semibold text-slate-900">{title}</h1>
      </div>
      <div className="space-y-3">{children}</div>
      {error != null && <div className="mt-4 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">{error}</div>}
      <div className="mt-5 flex justify-end">
        <button type="submit" disabled={disabled} className="rounded-md bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50">
          {saving ? "保存中..." : "保存配置"}
        </button>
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
      <span className="text-xs font-medium text-slate-500">{label}</span>
      <input
        autoFocus={autoFocus}
        readOnly={readOnly}
        type={type}
        value={value}
        placeholder={placeholder}
        onChange={(event) => onChange?.(event.target.value)}
        className="mt-1 block w-full rounded-md border border-slate-200 px-3 py-2 text-sm text-slate-900 outline-none focus:border-blue-400 focus:ring-2 focus:ring-blue-100 read-only:bg-slate-50 read-only:text-slate-500"
      />
    </label>
  );
}

async function ensureSettings(settings: SettingsResponse | null): Promise<SettingsResponse> {
  return settings ?? api.getSettings();
}
