import { useEffect, useMemo, useState } from "react";
import { Activity, BarChart3, Cpu, Database, Plus, RefreshCw, Save, Trash2 } from "lucide-react";
import { api } from "@/lib/api/client";
import { resolveRoleModelId, useSettingsStore } from "@/stores/settingsStore";
import type {
  EmbeddingConfig,
  HealthResult,
  LlmModelEntry,
  LlmProviderConfig,
  LlmRoleAssignments,
  RerankerConfig,
} from "@/types/api";

type Section = "providers" | "roles" | "embedding" | "reranker" | "health";

const NAV_ITEMS: Array<{ key: Section; label: string; icon: typeof Database }> = [
  { key: "providers", label: "Providers", icon: Database },
  { key: "roles", label: "LLM Roles", icon: Cpu },
  { key: "embedding", label: "Embedding", icon: BarChart3 },
  { key: "reranker", label: "Reranker", icon: BarChart3 },
  { key: "health", label: "Health Check", icon: Activity },
];

export function SettingsPage() {
  const { settings, loading, error, load } = useSettingsStore();
  const [active, setActive] = useState<Section>("providers");
  const [providers, setProviders] = useState<LlmProviderConfig[]>([]);
  const [selectedProviderIndex, setSelectedProviderIndex] = useState(0);
  const [roles, setRoles] = useState<LlmRoleAssignments | null>(null);
  const [embedding, setEmbedding] = useState<EmbeddingConfig | null>(null);
  const [reranker, setReranker] = useState<RerankerConfig | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [healthResults, setHealthResults] = useState<HealthResult[]>([]);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (settings == null && !loading) void load();
  }, [load, loading, settings]);

  useEffect(() => {
    if (settings == null) return;
    setProviders(settings.llmProviders);
    setRoles(settings.llmRoleAssignments);
    setEmbedding(settings.embedding);
    setReranker(settings.reranker);
  }, [settings]);

  const modelOptions = useMemo(
    () =>
      providers.flatMap((provider) =>
        provider.models.map((model) => ({
          id: model.id,
          label: `${provider.name} / ${model.name || model.model}`,
        })),
      ),
    [providers],
  );
  const selectedProvider = providers[selectedProviderIndex] ?? providers[0] ?? null;

  if (loading && settings == null) return <div className="p-6 text-sm text-slate-500">正在加载设置...</div>;
  if (error != null) return <div className="p-6 text-sm text-red-600">{error}</div>;
  if (settings == null || roles == null || embedding == null || reranker == null) {
    return (
      <div className="p-6">
        <button type="button" onClick={() => void load()} className="rounded-md bg-blue-600 px-3 py-1.5 text-sm font-medium text-white">
          重新加载
        </button>
      </div>
    );
  }

  const saveProviders = async () => {
    await runAction("Providers 已保存", async () => {
      const saved = await api.saveLlmProviders(providers);
      setProviders(saved);
      await load();
    });
  };

  const saveRoles = async () => {
    await runAction("LLM Roles 已保存", async () => {
      await api.saveLlmRoles(roles);
      await load();
    });
  };

  const saveEmbedding = async () => {
    await runAction("Embedding 已保存", async () => {
      await api.saveEmbedding(embedding);
      await load();
    });
  };

  const saveReranker = async () => {
    await runAction("Reranker 已保存", async () => {
      await api.saveReranker(reranker);
      await load();
    });
  };

  const runHealthcheck = async () => {
    await runAction("Health check 完成", async () => {
      const result = await api.healthcheck(["all"]);
      setHealthResults(result.results);
    });
  };

  async function runAction(success: string, action: () => Promise<void>) {
    setBusy(true);
    setMessage(null);
    try {
      await action();
      setMessage(success);
    } catch (err) {
      setMessage(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex h-full bg-white">
      <nav className="w-52 shrink-0 border-r border-slate-200 bg-slate-50 p-3">
        {NAV_ITEMS.map((item) => (
          <button
            key={item.key}
            type="button"
            onClick={() => setActive(item.key)}
            className={`mb-1 flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-sm ${
              active === item.key ? "bg-blue-50 font-medium text-blue-700" : "text-slate-600 hover:bg-slate-100"
            }`}
          >
            <item.icon size={15} />
            {item.label}
          </button>
        ))}
      </nav>

      <div className="min-w-0 flex-1 overflow-y-auto p-6">
        <div className="max-w-4xl">
          {message != null && (
            <div className="mb-4 rounded-md border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-700">{message}</div>
          )}
          {active === "providers" && (
            <ProvidersSection
              busy={busy}
              providers={providers}
              selectedIndex={selectedProviderIndex}
              selectedProvider={selectedProvider}
              setProviders={setProviders}
              setSelectedIndex={setSelectedProviderIndex}
              onSave={saveProviders}
            />
          )}
          {active === "roles" && (
            <RolesSection busy={busy} modelOptions={modelOptions} roles={roles} setRoles={setRoles} onSave={saveRoles} />
          )}
          {active === "embedding" && (
            <EmbeddingSection busy={busy} embedding={embedding} setEmbedding={setEmbedding} onSave={saveEmbedding} />
          )}
          {active === "reranker" && (
            <RerankerSection busy={busy} reranker={reranker} setReranker={setReranker} onSave={saveReranker} />
          )}
          {active === "health" && (
            <HealthSection busy={busy} results={healthResults} onRun={runHealthcheck} />
          )}
        </div>
      </div>
    </div>
  );
}

function ProvidersSection({
  busy,
  providers,
  selectedIndex,
  selectedProvider,
  setProviders,
  setSelectedIndex,
  onSave,
}: {
  busy: boolean;
  providers: LlmProviderConfig[];
  selectedIndex: number;
  selectedProvider: LlmProviderConfig | null;
  setProviders: (updater: (current: LlmProviderConfig[]) => LlmProviderConfig[]) => void;
  setSelectedIndex: (index: number) => void;
  onSave: () => Promise<void>;
}) {
  const updateProvider = (patch: Partial<LlmProviderConfig>) => {
    setProviders((current) => current.map((provider, index) => (index === selectedIndex ? { ...provider, ...patch } : provider)));
  };
  const updateModel = (modelIndex: number, patch: Partial<LlmModelEntry>) => {
    setProviders((current) =>
      current.map((provider, providerIndex) =>
        providerIndex === selectedIndex
          ? {
              ...provider,
              models: provider.models.map((model, index) => (index === modelIndex ? { ...model, ...patch } : model)),
            }
          : provider,
      ),
    );
  };

  return (
    <section>
      <Header title="Providers" onSave={onSave} busy={busy} />
      <div className="flex flex-col gap-4 xl:flex-row">
        <div className="w-full shrink-0 xl:w-56">
          <div className="overflow-hidden rounded-md border border-slate-200">
            {providers.map((provider, index) => (
              <button
                key={`${provider.id}-${index}`}
                type="button"
                onClick={() => setSelectedIndex(index)}
                className={`flex w-full items-center gap-2 border-b border-slate-100 px-3 py-2 text-left text-sm last:border-0 ${
                  selectedIndex === index ? "bg-blue-50 text-blue-700" : "text-slate-700 hover:bg-slate-50"
                }`}
              >
                <span className={`h-2 w-2 rounded-full ${provider.enabled !== false ? "bg-emerald-500" : "bg-slate-300"}`} />
                <span className="min-w-0 flex-1 truncate">{provider.name || "Unnamed"}</span>
                <span className="text-xs text-slate-400">{provider.models.length}</span>
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={() => {
              setProviders((current) => [
                ...current,
                { id: "", name: "New Provider", type: "openai", apiHost: "", apiKey: "", enabled: true, models: [] },
              ]);
              setSelectedIndex(providers.length);
            }}
            className="mt-2 flex w-full items-center justify-center gap-1 rounded-md border border-dashed border-slate-300 py-1.5 text-xs text-slate-500 hover:border-slate-400 hover:text-slate-700"
          >
            <Plus size={13} />
            Add Provider
          </button>
        </div>

        {selectedProvider != null && (
          <div className="min-w-0 flex-1 space-y-4">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Field label="Name" value={selectedProvider.name} onChange={(value) => updateProvider({ name: value })} />
              <SelectField
                label="Type"
                value={selectedProvider.type}
                options={[
                  { value: "openai", label: "OpenAI Compatible" },
                  { value: "anthropic", label: "Anthropic" },
                  { value: "gemini", label: "Gemini" },
                ]}
                onChange={(value) => updateProvider({ type: value as LlmProviderConfig["type"] })}
              />
              <Field
                label="API Host"
                value={selectedProvider.apiHost}
                onChange={(value) => updateProvider({ apiHost: value })}
                className="sm:col-span-2"
              />
              <Field
                label="API Key"
                type="password"
                value={selectedProvider.apiKey}
                onChange={(value) => updateProvider({ apiKey: value })}
                className="sm:col-span-2"
              />
            </div>
            <label className="flex items-center gap-2 text-sm text-slate-700">
              <input type="checkbox" checked={selectedProvider.enabled !== false} onChange={(event) => updateProvider({ enabled: event.target.checked })} />
              Enabled
            </label>
            <div>
              <div className="mb-2 flex items-center justify-between">
                <h3 className="text-sm font-medium text-slate-800">Models</h3>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      void api.discoverModels(selectedProvider).then((result) => {
                        setProviders((current) =>
                          current.map((provider, index) =>
                            index === selectedIndex
                              ? {
                                  ...provider,
                                  models: result.models.map((model) => ({
                                    id: "",
                                    name: model.name,
                                    model: model.id,
                                    maxTokens: 4096,
                                    temperature: 0.3,
                                  })),
                                }
                              : provider,
                          ),
                        );
                      });
                    }}
                    className="rounded-md border border-slate-200 px-2 py-1 text-xs text-slate-600 hover:bg-slate-50"
                  >
                    <RefreshCw size={12} className="mr-1 inline" />
                    Discover
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setProviders((current) =>
                        current.map((provider, index) =>
                          index === selectedIndex
                            ? {
                                ...provider,
                                models: [...provider.models, { id: "", name: "New Model", model: "", maxTokens: 4096, temperature: 0.3 }],
                              }
                            : provider,
                        ),
                      )
                    }
                    className="rounded-md border border-slate-200 px-2 py-1 text-xs text-slate-600 hover:bg-slate-50"
                  >
                    <Plus size={12} className="mr-1 inline" />
                    Add
                  </button>
                </div>
              </div>
              <div className="space-y-2">
                {selectedProvider.models.map((model, index) => (
                  <div
                    key={`${model.id}-${index}`}
                    className="grid grid-cols-2 gap-2 rounded-md border border-slate-200 p-2 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)_90px_80px_32px]"
                  >
                    <Field label="Name" value={model.name} onChange={(value) => updateModel(index, { name: value })} />
                    <Field label="Model" value={model.model} onChange={(value) => updateModel(index, { model: value })} />
                    <Field label="Tokens" value={String(model.maxTokens)} onChange={(value) => updateModel(index, { maxTokens: Number(value) || 4096 })} />
                    <Field label="Temp" value={String(model.temperature)} onChange={(value) => updateModel(index, { temperature: Number(value) || 0 })} />
                    <button
                      type="button"
                      onClick={() =>
                        setProviders((current) =>
                          current.map((provider, providerIndex) =>
                            providerIndex === selectedIndex ? { ...provider, models: provider.models.filter((_, modelIndex) => modelIndex !== index) } : provider,
                          ),
                        )
                      }
                      aria-label="Remove model"
                      title="Remove model"
                      className="self-end justify-self-start rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-600 xl:mt-5"
                    >
                      <Trash2 size={15} />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}

function RolesSection({
  busy,
  modelOptions,
  roles,
  setRoles,
  onSave,
}: {
  busy: boolean;
  modelOptions: Array<{ id: string; label: string }>;
  roles: LlmRoleAssignments;
  setRoles: (roles: LlmRoleAssignments) => void;
  onSave: () => Promise<void>;
}) {
  const setRole = (path: string, value: string) => {
    if (path === "defaultModelId" || path === "planner" || path === "answer" || path === "summarizer") {
      setRoles({ ...roles, [path]: value });
      return;
    }
    const key = path.replace("deepResearch.", "") as keyof LlmRoleAssignments["deepResearch"];
    setRoles({ ...roles, deepResearch: { ...roles.deepResearch, [key]: value } });
  };

  return (
    <section>
      <Header title="LLM Roles" onSave={onSave} busy={busy} />
      <div className="max-w-2xl space-y-3">
        <RoleSelect label="Default" value={roles.defaultModelId} options={modelOptions} onChange={(value) => setRole("defaultModelId", value)} />
        <div className="rounded-md border border-slate-200">
          {["planner", "answer", "summarizer"].map((role) => (
            <RoleSelect
              key={role}
              label={role}
              value={resolveRoleModelId(roles, role)}
              options={modelOptions}
              inheritValue={roles[role as "planner" | "answer" | "summarizer"] === ""}
              onChange={(value) => setRole(role, value === roles.defaultModelId ? "" : value)}
            />
          ))}
        </div>
        <div className="rounded-md border border-slate-200">
          {(["coordinator", "researcher", "evaluator", "writer"] as const).map((role) => (
            <RoleSelect
              key={role}
              label={`DR ${role}`}
              value={resolveRoleModelId(roles, `deepResearch.${role}`)}
              options={modelOptions}
              inheritValue={roles.deepResearch[role] === ""}
              onChange={(value) => setRole(`deepResearch.${role}`, value === roles.defaultModelId ? "" : value)}
            />
          ))}
        </div>
      </div>
    </section>
  );
}

function EmbeddingSection({
  busy,
  embedding,
  setEmbedding,
  onSave,
}: {
  busy: boolean;
  embedding: EmbeddingConfig;
  setEmbedding: (config: EmbeddingConfig) => void;
  onSave: () => Promise<void>;
}) {
  return (
    <section className="max-w-xl">
      <Header title="Embedding" onSave={onSave} busy={busy} />
      <div className="space-y-3">
        <SelectField
          label="Provider"
          value={embedding.provider}
          options={["siliconflow", "openai", "vllm"].map((value) => ({ value, label: value }))}
          onChange={(value) => setEmbedding({ ...embedding, provider: value as EmbeddingConfig["provider"] })}
        />
        <Field label="Base URL" value={embedding.baseUrl} onChange={(value) => setEmbedding({ ...embedding, baseUrl: value })} />
        <Field label="API Key" type="password" value={embedding.apiKey} onChange={(value) => setEmbedding({ ...embedding, apiKey: value })} />
        <Field label="Model" value={embedding.model} onChange={(value) => setEmbedding({ ...embedding, model: value })} />
        <Field label="Dimensions" value={String(embedding.dimensions)} onChange={(value) => setEmbedding({ ...embedding, dimensions: Number(value) || embedding.dimensions })} />
      </div>
    </section>
  );
}

function RerankerSection({
  busy,
  reranker,
  setReranker,
  onSave,
}: {
  busy: boolean;
  reranker: RerankerConfig;
  setReranker: (config: RerankerConfig) => void;
  onSave: () => Promise<void>;
}) {
  return (
    <section className="max-w-xl">
      <Header title="Reranker" onSave={onSave} busy={busy} />
      <div className="space-y-3">
        <SelectField
          label="Provider"
          value={reranker.provider}
          options={["siliconflow", "openai", "vllm"].map((value) => ({ value, label: value }))}
          onChange={(value) => setReranker({ ...reranker, provider: value as RerankerConfig["provider"] })}
        />
        <Field label="Base URL" value={reranker.baseUrl} onChange={(value) => setReranker({ ...reranker, baseUrl: value })} />
        <Field label="API Key" type="password" value={reranker.apiKey} onChange={(value) => setReranker({ ...reranker, apiKey: value })} />
        <Field label="Model" value={reranker.model} onChange={(value) => setReranker({ ...reranker, model: value })} />
        <Field label="Top N" value={String(reranker.topN)} onChange={(value) => setReranker({ ...reranker, topN: Number(value) || reranker.topN })} />
      </div>
    </section>
  );
}

function HealthSection({ busy, results, onRun }: { busy: boolean; results: HealthResult[]; onRun: () => Promise<void> }) {
  return (
    <section>
      <Header title="Health Check" onSave={onRun} busy={busy} saveLabel="Run" />
      <div className="max-w-2xl overflow-hidden rounded-md border border-slate-200">
        {results.length === 0 && <div className="px-4 py-3 text-sm text-slate-400">No results</div>}
        {results.map((result) => (
          <div key={result.service} className="flex items-center gap-3 border-b border-slate-100 px-4 py-3 text-sm last:border-0">
            <span
              className={`h-2 w-2 rounded-full ${
                result.status === "ok" ? "bg-emerald-500" : result.status === "skipped" ? "bg-slate-300" : "bg-red-500"
              }`}
            />
            <span className="min-w-0 flex-1 truncate text-slate-700">{result.service}</span>
            <span className="text-xs text-slate-400">{result.latencyMs != null ? `${result.latencyMs}ms` : result.status}</span>
            {result.error != null && <span className="max-w-xs truncate text-xs text-red-600">{result.error}</span>}
          </div>
        ))}
      </div>
    </section>
  );
}

function Header({ title, onSave, busy, saveLabel = "Save" }: { title: string; onSave: () => Promise<void>; busy: boolean; saveLabel?: string }) {
  return (
    <div className="mb-5 flex items-center justify-between">
      <h1 className="text-lg font-semibold text-slate-950">{title}</h1>
      <button
        type="button"
        onClick={() => void onSave()}
        disabled={busy}
        className="flex items-center gap-1.5 rounded-md bg-blue-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50"
      >
        <Save size={14} />
        {busy ? "Working..." : saveLabel}
      </button>
    </div>
  );
}

function RoleSelect({
  label,
  value,
  options,
  inheritValue,
  onChange,
}: {
  label: string;
  value: string;
  options: Array<{ id: string; label: string }>;
  inheritValue?: boolean;
  onChange: (value: string) => void;
}) {
  return (
    <label className="flex items-center gap-3 border-b border-slate-100 px-3 py-2.5 text-sm last:border-0">
      <span className="w-36 shrink-0 text-slate-600">{label}</span>
      <select value={value} onChange={(event) => onChange(event.target.value)} className="min-w-0 flex-1 rounded-md border border-slate-200 bg-white px-2 py-1.5 text-sm outline-none focus:border-blue-400">
        <option value="">Unassigned</option>
        {options.map((option) => (
          <option key={option.id} value={option.id}>
            {option.label}
          </option>
        ))}
      </select>
      {inheritValue === true && <span className="text-xs text-slate-400">Default</span>}
    </label>
  );
}

function Field({
  label,
  value,
  onChange,
  type = "text",
  className = "",
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  type?: "text" | "password";
  className?: string;
}) {
  return (
    <label className={`block min-w-0 ${className}`}>
      <span className="text-xs font-medium text-slate-500">{label}</span>
      <input
        type={type}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="mt-1 block w-full min-w-0 rounded-md border border-slate-200 px-2.5 py-1.5 text-sm outline-none focus:border-blue-400 focus:ring-2 focus:ring-blue-100"
      />
    </label>
  );
}

function SelectField({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: string;
  options: Array<{ value: string; label: string }>;
  onChange: (value: string) => void;
}) {
  return (
    <label className="block min-w-0">
      <span className="text-xs font-medium text-slate-500">{label}</span>
      <select
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="mt-1 block w-full min-w-0 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-sm outline-none focus:border-blue-400 focus:ring-2 focus:ring-blue-100"
      >
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </label>
  );
}
