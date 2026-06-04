import { useEffect, useMemo, useState } from "react";
import {
  Activity,
  BarChart3,
  BrainCircuit,
  Cpu,
  Database,
  FileSearch,
  FlaskConical,
  Plus,
  RefreshCw,
  Save,
  Search,
  ShieldCheck,
  SlidersHorizontal,
  Trash2,
} from "lucide-react";
import { buildRetrievalBody, buildSearchBody } from "@/features/settings/payloads";
import { api } from "@/lib/api/client";
import { resolveRoleModelId, useSettingsStore } from "@/stores/settingsStore";
import type {
  DeepResearchConfig,
  DownloadProviderConfig,
  EmbeddingConfig,
  FullTextProviderConfig,
  HealthResult,
  JournalQualityConfig,
  LlmModelEntry,
  LlmProviderConfig,
  LlmRoleAssignments,
  OcrConfig,
  OcrProviderConfig,
  OnlineSearchConfig,
  PdfSourceProviderConfig,
  RerankerConfig,
  RetrievalConfig,
  SearchProviderConfig,
  StoredSettings,
} from "@/types/api";

type Section =
  | "providers"
  | "roles"
  | "embedding"
  | "reranker"
  | "search"
  | "retrieval"
  | "ocr"
  | "deepResearch"
  | "presets"
  | "health";

const NAV_ITEMS: Array<{ key: Section; label: string; icon: typeof Database }> = [
  { key: "providers", label: "LLM 服务", icon: Database },
  { key: "roles", label: "模型角色", icon: Cpu },
  { key: "embedding", label: "Embedding", icon: BarChart3 },
  { key: "reranker", label: "Reranker", icon: SlidersHorizontal },
  { key: "search", label: "在线检索", icon: Search },
  { key: "retrieval", label: "本地召回", icon: FileSearch },
  { key: "ocr", label: "OCR", icon: ShieldCheck },
  { key: "deepResearch", label: "Deep Research", icon: FlaskConical },
  { key: "presets", label: "预设", icon: BrainCircuit },
  { key: "health", label: "健康检查", icon: Activity },
];

const SEARCH_PROVIDER_OPTIONS: Array<{ value: SearchProviderConfig["provider"]; label: string }> = [
  { value: "semantic_scholar", label: "Semantic Scholar" },
  { value: "crossref", label: "CrossRef" },
  { value: "openalex", label: "OpenAlex" },
  { value: "arxiv", label: "arXiv" },
  { value: "pubmed", label: "PubMed" },
  { value: "biorxiv", label: "bioRxiv" },
  { value: "google_scholar", label: "Google Scholar" },
  { value: "core", label: "CORE" },
];

const PDF_SOURCE_OPTIONS: Array<{ value: PdfSourceProviderConfig["provider"]; label: string }> = [
  { value: "oa_direct", label: "OA Direct" },
  { value: "unpaywall", label: "Unpaywall" },
  { value: "scihub", label: "Sci-Hub" },
  { value: "wiley_tdm", label: "Wiley TDM" },
];

const DOWNLOAD_PROVIDER_OPTIONS: Array<{ value: DownloadProviderConfig["provider"]; label: string }> = [
  { value: "fetch", label: "Fetch" },
  { value: "browser", label: "Browser" },
];

const FULLTEXT_PROVIDER_OPTIONS: Array<{ value: FullTextProviderConfig["provider"]; label: string }> = [
  { value: "html_scraper", label: "HTML Scraper" },
  { value: "elsevier_api", label: "Elsevier API" },
  { value: "springer_api", label: "Springer API" },
];

const OCR_PROVIDER_OPTIONS: Array<{ value: OcrProviderConfig["provider"]; label: string }> = [
  { value: "local_docling", label: "Local Docling" },
  { value: "paddleocr", label: "PaddleOCR" },
  { value: "mineru", label: "MinerU" },
  { value: "glm_ocr", label: "GLM OCR" },
];

export function SettingsPage() {
  const { settings, loading, error, load } = useSettingsStore();
  const [active, setActive] = useState<Section>("providers");
  const [providers, setProviders] = useState<LlmProviderConfig[]>([]);
  const [selectedProviderIndex, setSelectedProviderIndex] = useState(0);
  const [roles, setRoles] = useState<LlmRoleAssignments | null>(null);
  const [embedding, setEmbedding] = useState<EmbeddingConfig | null>(null);
  const [reranker, setReranker] = useState<RerankerConfig | null>(null);
  const [onlineSearch, setOnlineSearch] = useState<OnlineSearchConfig | null>(null);
  const [retrieval, setRetrieval] = useState<RetrievalConfig | null>(null);
  const [journalQuality, setJournalQuality] = useState<JournalQualityConfig | null>(null);
  const [contactEmail, setContactEmail] = useState("");
  const [ocr, setOcr] = useState<OcrConfig | null>(null);
  const [deepResearch, setDeepResearch] = useState<DeepResearchConfig | null>(null);
  const [presets, setPresets] = useState<string[]>([]);
  const [presetName, setPresetName] = useState("");
  const [keepCredentials, setKeepCredentials] = useState(true);
  const [message, setMessage] = useState<string | null>(null);
  const [healthResults, setHealthResults] = useState<HealthResult[]>([]);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (settings == null && !loading) void load();
  }, [load, loading, settings]);

  useEffect(() => {
    if (settings == null) return;
    setProviders(settings.llmProviders);
    setSelectedProviderIndex((index) => Math.min(index, Math.max(settings.llmProviders.length - 1, 0)));
    setRoles(settings.llmRoleAssignments);
    setEmbedding(settings.embedding);
    setReranker(settings.reranker);
    setOnlineSearch(settings.onlineSearch);
    setRetrieval(settings.retrieval);
    setJournalQuality(settings.journalQuality);
    setContactEmail(settings.contactEmail);
    setOcr(settings.ocr);
    setDeepResearch(settings.deepResearch);
  }, [settings]);

  useEffect(() => {
    if (settings == null) return;
    void refreshPresets();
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
  if (
    settings == null ||
    roles == null ||
    embedding == null ||
    reranker == null ||
    onlineSearch == null ||
    retrieval == null ||
    journalQuality == null ||
    ocr == null ||
    deepResearch == null
  ) {
    return (
      <div className="p-6">
        <button type="button" onClick={() => void load()} className="rounded-md bg-blue-600 px-3 py-1.5 text-sm font-medium text-white">
          重新加载
        </button>
      </div>
    );
  }

  const saveProviders = async () => {
    await runAction("LLM 服务已保存", async () => {
      const saved = await api.saveLlmProviders(providers);
      setProviders(saved);
      await load();
    });
  };

  const saveRoles = async () => {
    await runAction("模型角色已保存", async () => {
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

  const saveSearch = async () => {
    await runAction("在线检索已保存", async () => {
      await api.saveSearch(buildSearchBody(onlineSearch));
      await load();
    });
  };

  const saveRetrieval = async () => {
    await runAction("本地召回已保存", async () => {
      await api.saveRetrieval(buildRetrievalBody(retrieval, journalQuality, contactEmail));
      await load();
    });
  };

  const saveOcr = async () => {
    await runAction("OCR 已保存", async () => {
      await api.saveOcr(ocr);
      await load();
    });
  };

  const saveDeepResearch = async () => {
    await runAction("Deep Research 已保存", async () => {
      await api.saveDeepResearch(deepResearch);
      await load();
    });
  };

  const runHealthcheck = async () => {
    await runAction("健康检查完成", async () => {
      const result = await api.healthcheck(["all"]);
      setHealthResults(result.results);
    });
  };

  async function refreshPresets() {
    try {
      setPresets(await api.listPresets());
    } catch {
      setPresets([]);
    }
  }

  const snapshot = (): StoredSettings => ({
    contactEmail,
    llmProviders: providers,
    llmRoleAssignments: roles,
    embedding,
    reranker,
    ocr,
    retrieval,
    journalQuality,
    onlineSearch,
    deepResearch,
  });

  const savePreset = async () => {
    const name = presetName.trim();
    if (name.length === 0) {
      setMessage("请输入预设名称");
      return;
    }
    await runAction("预设已保存", async () => {
      await api.savePreset(name, snapshot());
      await refreshPresets();
    });
  };

  const applyPreset = async () => {
    const name = presetName.trim();
    if (name.length === 0) {
      setMessage("请选择预设");
      return;
    }
    await runAction("预设已应用", async () => {
      const preset = await api.getPreset(name);
      await api.applyPreset(name, preset, keepCredentials);
      await load();
      await refreshPresets();
    });
  };

  const deletePreset = async () => {
    const name = presetName.trim();
    if (name.length === 0) {
      setMessage("请选择预设");
      return;
    }
    await runAction("预设已删除", async () => {
      await api.deletePreset(name);
      setPresetName("");
      await refreshPresets();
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
    <div className="flex h-full min-h-0 flex-col bg-white lg:flex-row">
      <nav className="shrink-0 border-b border-slate-200 bg-slate-50 p-2 lg:w-56 lg:border-b-0 lg:border-r lg:p-3">
        <div className="flex gap-1 overflow-x-auto lg:block lg:overflow-visible">
          {NAV_ITEMS.map((item) => (
            <button
              key={item.key}
              type="button"
              onClick={() => setActive(item.key)}
              className={`mb-0 flex shrink-0 items-center gap-2 rounded-md px-2.5 py-1.5 text-sm lg:mb-1 lg:w-full ${
                active === item.key ? "bg-blue-50 font-medium text-blue-700" : "text-slate-600 hover:bg-slate-100"
              }`}
            >
              <item.icon size={15} />
              <span className="whitespace-nowrap">{item.label}</span>
            </button>
          ))}
        </div>
      </nav>

      <div className="min-h-0 min-w-0 flex-1 overflow-y-auto p-4 lg:p-6">
        <div className="max-w-5xl">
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
          {active === "search" && (
            <SearchSection busy={busy} onlineSearch={onlineSearch} setOnlineSearch={setOnlineSearch} onSave={saveSearch} />
          )}
          {active === "retrieval" && (
            <RetrievalSection
              busy={busy}
              retrieval={retrieval}
              setRetrieval={setRetrieval}
              journalQuality={journalQuality}
              setJournalQuality={setJournalQuality}
              contactEmail={contactEmail}
              setContactEmail={setContactEmail}
              onSave={saveRetrieval}
            />
          )}
          {active === "ocr" && <OcrSection busy={busy} ocr={ocr} setOcr={setOcr} onSave={saveOcr} />}
          {active === "deepResearch" && (
            <DeepResearchSection busy={busy} config={deepResearch} setConfig={setDeepResearch} onSave={saveDeepResearch} />
          )}
          {active === "presets" && (
            <PresetsSection
              busy={busy}
              presets={presets}
              presetName={presetName}
              setPresetName={setPresetName}
              keepCredentials={keepCredentials}
              setKeepCredentials={setKeepCredentials}
              onRefresh={refreshPresets}
              onSave={savePreset}
              onApply={applyPreset}
              onDelete={deletePreset}
            />
          )}
          {active === "health" && <HealthSection busy={busy} results={healthResults} onRun={runHealthcheck} />}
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
      <Header title="LLM 服务" onSave={onSave} busy={busy} />
      <div className="flex flex-col gap-4 xl:flex-row">
        <div className="w-full shrink-0 xl:w-60">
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
                <span className="min-w-0 flex-1 truncate">{provider.name || "未命名"}</span>
                <span className="text-xs text-slate-400">{provider.models.length}</span>
              </button>
            ))}
            {providers.length === 0 && <div className="px-3 py-2 text-sm text-slate-400">暂无服务</div>}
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
            添加服务
          </button>
        </div>

        {selectedProvider != null && (
          <div className="min-w-0 flex-1 space-y-4">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Field label="名称" value={selectedProvider.name} onChange={(value) => updateProvider({ name: value })} />
              <SelectField
                label="类型"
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
            <CheckboxField label="启用" checked={selectedProvider.enabled !== false} onChange={(enabled) => updateProvider({ enabled })} />
            <div>
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-medium text-slate-800">模型</h3>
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
                    发现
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
                    添加
                  </button>
                </div>
              </div>
              <div className="space-y-2">
                {selectedProvider.models.map((model, index) => (
                  <div
                    key={`${model.id}-${index}`}
                    className="grid grid-cols-2 gap-2 rounded-md border border-slate-200 p-2 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)_90px_80px_32px]"
                  >
                    <Field label="名称" value={model.name} onChange={(value) => updateModel(index, { name: value })} />
                    <Field label="Model" value={model.model} onChange={(value) => updateModel(index, { model: value })} />
                    <NumberField label="Tokens" value={model.maxTokens} onChange={(value) => updateModel(index, { maxTokens: value })} />
                    <NumberField label="Temp" value={model.temperature} step="0.1" onChange={(value) => updateModel(index, { temperature: value })} />
                    <button
                      type="button"
                      onClick={() =>
                        setProviders((current) =>
                          current.map((provider, providerIndex) =>
                            providerIndex === selectedIndex ? { ...provider, models: provider.models.filter((_, modelIndex) => modelIndex !== index) } : provider,
                          ),
                        )
                      }
                      aria-label="移除模型"
                      title="移除模型"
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
      <Header title="模型角色" onSave={onSave} busy={busy} />
      <div className="max-w-2xl space-y-3">
        <RoleSelect label="默认模型" value={roles.defaultModelId} options={modelOptions} onChange={(value) => setRole("defaultModelId", value)} />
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
    <section>
      <Header title="Embedding" onSave={onSave} busy={busy} />
      <div className="grid max-w-3xl grid-cols-1 gap-3 sm:grid-cols-2">
        <SelectField
          label="Provider"
          value={embedding.provider}
          options={["siliconflow", "openai", "vllm"].map((value) => ({ value, label: value }))}
          onChange={(value) => setEmbedding({ ...embedding, provider: value as EmbeddingConfig["provider"] })}
        />
        <Field label="Model" value={embedding.model} onChange={(value) => setEmbedding({ ...embedding, model: value })} />
        <Field label="Base URL" value={embedding.baseUrl} onChange={(value) => setEmbedding({ ...embedding, baseUrl: value })} className="sm:col-span-2" />
        <Field label="API Key" type="password" value={embedding.apiKey} onChange={(value) => setEmbedding({ ...embedding, apiKey: value })} className="sm:col-span-2" />
        <NumberField label="Dimensions" value={embedding.dimensions} onChange={(value) => setEmbedding({ ...embedding, dimensions: value })} />
        <NumberField label="Max Input Chars" value={embedding.maxInputChars} onChange={(value) => setEmbedding({ ...embedding, maxInputChars: value })} />
        <NumberField label="Timeout ms" value={embedding.timeoutMs} onChange={(value) => setEmbedding({ ...embedding, timeoutMs: value })} />
        <NumberField label="Batch Size" value={embedding.batchSize ?? 64} onChange={(value) => setEmbedding({ ...embedding, batchSize: value })} />
        <NumberField label="Concurrency" value={embedding.concurrency ?? 1} onChange={(value) => setEmbedding({ ...embedding, concurrency: value })} />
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
    <section>
      <Header title="Reranker" onSave={onSave} busy={busy} />
      <div className="grid max-w-3xl grid-cols-1 gap-3 sm:grid-cols-2">
        <SelectField
          label="Provider"
          value={reranker.provider}
          options={["siliconflow", "openai", "vllm"].map((value) => ({ value, label: value }))}
          onChange={(value) => setReranker({ ...reranker, provider: value as RerankerConfig["provider"] })}
        />
        <Field label="Model" value={reranker.model} onChange={(value) => setReranker({ ...reranker, model: value })} />
        <Field label="Base URL" value={reranker.baseUrl} onChange={(value) => setReranker({ ...reranker, baseUrl: value })} className="sm:col-span-2" />
        <Field label="API Key" type="password" value={reranker.apiKey} onChange={(value) => setReranker({ ...reranker, apiKey: value })} className="sm:col-span-2" />
        <NumberField label="Top N" value={reranker.topN} onChange={(value) => setReranker({ ...reranker, topN: value })} />
        <NumberField label="Max Input Chars" value={reranker.maxInputChars} onChange={(value) => setReranker({ ...reranker, maxInputChars: value })} />
        <NumberField label="Timeout ms" value={reranker.timeoutMs} onChange={(value) => setReranker({ ...reranker, timeoutMs: value })} />
        <TextAreaField label="Instruction" value={reranker.instruction ?? ""} onChange={(value) => setReranker({ ...reranker, instruction: value })} className="sm:col-span-2" />
      </div>
    </section>
  );
}

function SearchSection({
  busy,
  onlineSearch,
  setOnlineSearch,
  onSave,
}: {
  busy: boolean;
  onlineSearch: OnlineSearchConfig;
  setOnlineSearch: (config: OnlineSearchConfig) => void;
  onSave: () => Promise<void>;
}) {
  return (
    <section>
      <Header title="在线检索" onSave={onSave} busy={busy} />
      <div className="space-y-6">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <NumberField label="Max Results" value={onlineSearch.maxResults} onChange={(value) => setOnlineSearch({ ...onlineSearch, maxResults: value })} />
          <NumberField
            label="Over Fetch"
            value={onlineSearch.overFetchMultiplier}
            step="0.5"
            onChange={(value) => setOnlineSearch({ ...onlineSearch, overFetchMultiplier: value })}
          />
          <NumberField label="Target Ingested" value={onlineSearch.targetIngested} onChange={(value) => setOnlineSearch({ ...onlineSearch, targetIngested: value })} />
          <NumberField label="Top Candidates" value={onlineSearch.topCandidates} onChange={(value) => setOnlineSearch({ ...onlineSearch, topCandidates: value })} />
          <NumberField
            label="Initial Concurrency"
            value={onlineSearch.initialConcurrency}
            onChange={(value) => setOnlineSearch({ ...onlineSearch, initialConcurrency: value })}
          />
          <NumberField label="Max Concurrency" value={onlineSearch.maxConcurrency} onChange={(value) => setOnlineSearch({ ...onlineSearch, maxConcurrency: value })} />
          <NumberField
            label="Stall Threshold ms"
            value={onlineSearch.stallThresholdMs}
            onChange={(value) => setOnlineSearch({ ...onlineSearch, stallThresholdMs: value })}
          />
          <SelectField
            label="Acquisition"
            value={onlineSearch.acquisitionMode}
            options={[
              { value: "race", label: "Race" },
              { value: "fallback", label: "Fallback" },
            ]}
            onChange={(value) => setOnlineSearch({ ...onlineSearch, acquisitionMode: value as OnlineSearchConfig["acquisitionMode"] })}
          />
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <CheckboxField
            label="启用全文 API/HTML"
            checked={onlineSearch.fullText.enabled}
            onChange={(enabled) => setOnlineSearch({ ...onlineSearch, fullText: { ...onlineSearch.fullText, enabled } })}
          />
          <CheckboxField
            label="全文失败回退 PDF"
            checked={onlineSearch.fullText.fallbackToPdf}
            onChange={(fallbackToPdf) => setOnlineSearch({ ...onlineSearch, fullText: { ...onlineSearch.fullText, fallbackToPdf } })}
          />
        </div>

        <SearchProviderList onlineSearch={onlineSearch} setOnlineSearch={setOnlineSearch} />
        <PdfSourceProviderList onlineSearch={onlineSearch} setOnlineSearch={setOnlineSearch} />
        <DownloadProviderList onlineSearch={onlineSearch} setOnlineSearch={setOnlineSearch} />
        <FullTextProviderList onlineSearch={onlineSearch} setOnlineSearch={setOnlineSearch} />
      </div>
    </section>
  );
}

function SearchProviderList({
  onlineSearch,
  setOnlineSearch,
}: {
  onlineSearch: OnlineSearchConfig;
  setOnlineSearch: (config: OnlineSearchConfig) => void;
}) {
  const providers = onlineSearch.searchProviders;
  const update = (index: number, patch: Partial<SearchProviderConfig>) =>
    setOnlineSearch({ ...onlineSearch, searchProviders: providers.map((provider, i) => (i === index ? ({ ...provider, ...patch } as SearchProviderConfig) : provider)) });
  const remove = (index: number) => setOnlineSearch({ ...onlineSearch, searchProviders: providers.filter((_, i) => i !== index) });
  const add = (provider: SearchProviderConfig["provider"]) => setOnlineSearch({ ...onlineSearch, searchProviders: [...providers, createSearchProvider(provider)] });

  return (
    <ProviderGroup title="搜索源" options={SEARCH_PROVIDER_OPTIONS} existing={providers.map((p) => p.provider)} onAdd={add}>
      {providers.map((provider, index) => (
        <ProviderRow
          key={`${provider.provider}-${index}`}
          title={labelFor(SEARCH_PROVIDER_OPTIONS, provider.provider)}
          enabled={provider.enabled !== false}
          onEnabled={(enabled) => update(index, { enabled })}
          onRemove={() => remove(index)}
        >
          <NumberField label="Timeout ms" value={provider.timeoutMs} onChange={(timeoutMs) => update(index, { timeoutMs })} />
          {"apiKey" in provider && (
            <Field label="API Key" type="password" value={provider.apiKey ?? ""} onChange={(apiKey) => update(index, { apiKey } as Partial<SearchProviderConfig>)} />
          )}
        </ProviderRow>
      ))}
    </ProviderGroup>
  );
}

function PdfSourceProviderList({
  onlineSearch,
  setOnlineSearch,
}: {
  onlineSearch: OnlineSearchConfig;
  setOnlineSearch: (config: OnlineSearchConfig) => void;
}) {
  const providers = onlineSearch.pdfSourceProviders;
  const update = (index: number, patch: Partial<PdfSourceProviderConfig>) =>
    setOnlineSearch({
      ...onlineSearch,
      pdfSourceProviders: providers.map((provider, i) => (i === index ? ({ ...provider, ...patch } as PdfSourceProviderConfig) : provider)),
    });
  const remove = (index: number) => setOnlineSearch({ ...onlineSearch, pdfSourceProviders: providers.filter((_, i) => i !== index) });
  const add = (provider: PdfSourceProviderConfig["provider"]) => setOnlineSearch({ ...onlineSearch, pdfSourceProviders: [...providers, createPdfSourceProvider(provider)] });

  return (
    <ProviderGroup title="PDF 来源" options={PDF_SOURCE_OPTIONS} existing={providers.map((p) => p.provider)} onAdd={add}>
      {providers.map((provider, index) => (
        <ProviderRow
          key={`${provider.provider}-${index}`}
          title={labelFor(PDF_SOURCE_OPTIONS, provider.provider)}
          enabled={provider.enabled !== false}
          onEnabled={(enabled) => update(index, { enabled })}
          onRemove={() => remove(index)}
        >
          {"mirror" in provider && <Field label="Mirror" value={provider.mirror} onChange={(mirror) => update(index, { mirror } as Partial<PdfSourceProviderConfig>)} />}
          {"email" in provider && <Field label="Email" value={provider.email} onChange={(email) => update(index, { email } as Partial<PdfSourceProviderConfig>)} />}
          {"token" in provider && <Field label="Token" type="password" value={provider.token} onChange={(token) => update(index, { token } as Partial<PdfSourceProviderConfig>)} />}
          {"timeoutMs" in provider && <NumberField label="Timeout ms" value={provider.timeoutMs} onChange={(timeoutMs) => update(index, { timeoutMs })} />}
          {"skipHeadValidation" in provider && (
            <CheckboxField
              label="Skip HEAD"
              checked={provider.skipHeadValidation}
              onChange={(skipHeadValidation) => update(index, { skipHeadValidation } as Partial<PdfSourceProviderConfig>)}
            />
          )}
        </ProviderRow>
      ))}
    </ProviderGroup>
  );
}

function DownloadProviderList({
  onlineSearch,
  setOnlineSearch,
}: {
  onlineSearch: OnlineSearchConfig;
  setOnlineSearch: (config: OnlineSearchConfig) => void;
}) {
  const providers = onlineSearch.downloadProviders;
  const update = (index: number, patch: Partial<DownloadProviderConfig>) =>
    setOnlineSearch({
      ...onlineSearch,
      downloadProviders: providers.map((provider, i) => (i === index ? ({ ...provider, ...patch } as DownloadProviderConfig) : provider)),
    });
  const remove = (index: number) => setOnlineSearch({ ...onlineSearch, downloadProviders: providers.filter((_, i) => i !== index) });
  const add = (provider: DownloadProviderConfig["provider"]) => setOnlineSearch({ ...onlineSearch, downloadProviders: [...providers, createDownloadProvider(provider)] });

  return (
    <ProviderGroup title="下载器" options={DOWNLOAD_PROVIDER_OPTIONS} existing={providers.map((p) => p.provider)} onAdd={add}>
      {providers.map((provider, index) => (
        <ProviderRow
          key={`${provider.provider}-${index}`}
          title={labelFor(DOWNLOAD_PROVIDER_OPTIONS, provider.provider)}
          enabled={provider.enabled !== false}
          onEnabled={(enabled) => update(index, { enabled })}
          onRemove={() => remove(index)}
        >
          <NumberField label="Timeout ms" value={provider.timeoutMs} onChange={(timeoutMs) => update(index, { timeoutMs })} />
        </ProviderRow>
      ))}
    </ProviderGroup>
  );
}

function FullTextProviderList({
  onlineSearch,
  setOnlineSearch,
}: {
  onlineSearch: OnlineSearchConfig;
  setOnlineSearch: (config: OnlineSearchConfig) => void;
}) {
  const providers = onlineSearch.fullTextProviders;
  const update = (index: number, patch: Partial<FullTextProviderConfig>) =>
    setOnlineSearch({
      ...onlineSearch,
      fullTextProviders: providers.map((provider, i) => (i === index ? ({ ...provider, ...patch } as FullTextProviderConfig) : provider)),
    });
  const remove = (index: number) => setOnlineSearch({ ...onlineSearch, fullTextProviders: providers.filter((_, i) => i !== index) });
  const add = (provider: FullTextProviderConfig["provider"]) => setOnlineSearch({ ...onlineSearch, fullTextProviders: [...providers, createFullTextProvider(provider)] });

  return (
    <ProviderGroup title="全文 Provider" options={FULLTEXT_PROVIDER_OPTIONS} existing={providers.map((p) => p.provider)} onAdd={add}>
      {providers.map((provider, index) => (
        <ProviderRow
          key={`${provider.provider}-${index}`}
          title={labelFor(FULLTEXT_PROVIDER_OPTIONS, provider.provider)}
          enabled={provider.enabled !== false}
          onEnabled={(enabled) => update(index, { enabled })}
          onRemove={() => remove(index)}
        >
          {"apiKey" in provider && <Field label="API Key" type="password" value={provider.apiKey} onChange={(apiKey) => update(index, { apiKey } as Partial<FullTextProviderConfig>)} />}
          {"insttoken" in provider && <Field label="Inst Token" type="password" value={provider.insttoken} onChange={(insttoken) => update(index, { insttoken } as Partial<FullTextProviderConfig>)} />}
          {"capsolverApiKey" in provider && (
            <Field label="Capsolver Key" type="password" value={provider.capsolverApiKey} onChange={(capsolverApiKey) => update(index, { capsolverApiKey } as Partial<FullTextProviderConfig>)} />
          )}
          <NumberField label="Timeout ms" value={provider.timeoutMs} onChange={(timeoutMs) => update(index, { timeoutMs })} />
          {"browserFallback" in provider && (
            <CheckboxField
              label="Browser Fallback"
              checked={provider.browserFallback}
              onChange={(browserFallback) => update(index, { browserFallback } as Partial<FullTextProviderConfig>)}
            />
          )}
        </ProviderRow>
      ))}
    </ProviderGroup>
  );
}

function RetrievalSection({
  busy,
  retrieval,
  setRetrieval,
  journalQuality,
  setJournalQuality,
  contactEmail,
  setContactEmail,
  onSave,
}: {
  busy: boolean;
  retrieval: RetrievalConfig;
  setRetrieval: (config: RetrievalConfig) => void;
  journalQuality: JournalQualityConfig;
  setJournalQuality: (config: JournalQualityConfig) => void;
  contactEmail: string;
  setContactEmail: (email: string) => void;
  onSave: () => Promise<void>;
}) {
  const easyScholar = journalQuality.easyScholar ?? { enabled: false, secretKey: "" };

  return (
    <section>
      <Header title="本地召回" onSave={onSave} busy={busy} />
      <div className="space-y-6">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
          <NumberField label="FTS Weight" value={retrieval.ftsWeight} step="0.1" onChange={(ftsWeight) => setRetrieval({ ...retrieval, ftsWeight })} />
          <NumberField label="ANN Weight" value={retrieval.annWeight} step="0.1" onChange={(annWeight) => setRetrieval({ ...retrieval, annWeight })} />
          <NumberField label="RRF K" value={retrieval.rrfK} onChange={(rrfK) => setRetrieval({ ...retrieval, rrfK })} />
          <NumberField label="Max Candidates" value={retrieval.maxCandidates} onChange={(maxCandidates) => setRetrieval({ ...retrieval, maxCandidates })} />
          <NumberField
            label="Min Rerank Score"
            value={retrieval.minRerankScore}
            step="0.01"
            onChange={(minRerankScore) => setRetrieval({ ...retrieval, minRerankScore })}
          />
          <Field label="Contact Email" value={contactEmail} onChange={setContactEmail} />
          <CheckboxField label="跳过图片向量" checked={retrieval.skipImages} onChange={(skipImages) => setRetrieval({ ...retrieval, skipImages })} />
        </div>

        <SectionBlock title="期刊质量">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <NumberField label="Cache TTL Days" value={journalQuality.cacheTtlDays} onChange={(cacheTtlDays) => setJournalQuality({ ...journalQuality, cacheTtlDays })} />
            <NumberField
              label="Tier 1 IF"
              value={journalQuality.tierThresholds.tier1MinIf}
              step="0.1"
              onChange={(tier1MinIf) => setJournalQuality({ ...journalQuality, tierThresholds: { ...journalQuality.tierThresholds, tier1MinIf } })}
            />
            <NumberField
              label="Tier 2 IF"
              value={journalQuality.tierThresholds.tier2MinIf}
              step="0.1"
              onChange={(tier2MinIf) => setJournalQuality({ ...journalQuality, tierThresholds: { ...journalQuality.tierThresholds, tier2MinIf } })}
            />
            <NumberField
              label="Tier 3 IF"
              value={journalQuality.tierThresholds.tier3MinIf}
              step="0.1"
              onChange={(tier3MinIf) => setJournalQuality({ ...journalQuality, tierThresholds: { ...journalQuality.tierThresholds, tier3MinIf } })}
            />
            <CheckboxField
              label="EasyScholar"
              checked={easyScholar.enabled}
              onChange={(enabled) => setJournalQuality({ ...journalQuality, easyScholar: { ...easyScholar, enabled } })}
            />
            <Field
              label="EasyScholar Secret"
              type="password"
              value={easyScholar.secretKey}
              onChange={(secretKey) => setJournalQuality({ ...journalQuality, easyScholar: { ...easyScholar, secretKey } })}
              className="sm:col-span-2"
            />
          </div>
        </SectionBlock>
      </div>
    </section>
  );
}

function OcrSection({
  busy,
  ocr,
  setOcr,
  onSave,
}: {
  busy: boolean;
  ocr: OcrConfig;
  setOcr: (config: OcrConfig) => void;
  onSave: () => Promise<void>;
}) {
  const providers = ocr.providers;
  const update = (index: number, patch: Partial<OcrProviderConfig>) =>
    setOcr({ ...ocr, providers: providers.map((provider, i) => (i === index ? ({ ...provider, ...patch } as OcrProviderConfig) : provider)) });
  const remove = (index: number) => setOcr({ ...ocr, providers: providers.filter((_, i) => i !== index) });
  const add = (provider: OcrProviderConfig["provider"]) => setOcr({ ...ocr, providers: [...providers, createOcrProvider(provider)] });

  return (
    <section>
      <Header title="OCR" onSave={onSave} busy={busy} />
      <div className="space-y-6">
        <SelectField
          label="Mode"
          value={ocr.ocrMode}
          options={[
            { value: "fallback", label: "Fallback" },
            { value: "race", label: "Race" },
          ]}
          onChange={(ocrMode) => setOcr({ ...ocr, ocrMode: ocrMode as OcrConfig["ocrMode"] })}
        />
        <ProviderGroup title="OCR Provider" options={OCR_PROVIDER_OPTIONS} existing={providers.map((p) => p.provider)} onAdd={add}>
          {providers.map((provider, index) => (
            <ProviderRow
              key={`${provider.provider}-${index}`}
              title={labelFor(OCR_PROVIDER_OPTIONS, provider.provider)}
              enabled={provider.enabled !== false}
              onEnabled={(enabled) => update(index, { enabled })}
              onRemove={() => remove(index)}
            >
              {"serviceUrl" in provider && <Field label="Service URL" value={provider.serviceUrl} onChange={(serviceUrl) => update(index, { serviceUrl } as Partial<OcrProviderConfig>)} />}
              {"token" in provider && <Field label="Token" type="password" value={provider.token} onChange={(token) => update(index, { token } as Partial<OcrProviderConfig>)} />}
              {"apiKey" in provider && <Field label="API Key" type="password" value={provider.apiKey} onChange={(apiKey) => update(index, { apiKey } as Partial<OcrProviderConfig>)} />}
              {"modelVersion" in provider && (
                <SelectField
                  label="Model"
                  value={provider.modelVersion}
                  options={[
                    { value: "pipeline", label: "Pipeline" },
                    { value: "vlm", label: "VLM" },
                  ]}
                  onChange={(modelVersion) => update(index, { modelVersion } as Partial<OcrProviderConfig>)}
                />
              )}
              {"apiUrl" in provider && <Field label="API URL" value={provider.apiUrl} onChange={(apiUrl) => update(index, { apiUrl } as Partial<OcrProviderConfig>)} />}
              {"timeoutMs" in provider && <NumberField label="Timeout ms" value={provider.timeoutMs} onChange={(timeoutMs) => update(index, { timeoutMs })} />}
              {"confidenceThreshold" in provider && (
                <NumberField
                  label="Confidence"
                  value={provider.confidenceThreshold}
                  step="0.05"
                  onChange={(confidenceThreshold) => update(index, { confidenceThreshold } as Partial<OcrProviderConfig>)}
                />
              )}
              {"enableTableRecognition" in provider && (
                <CheckboxField
                  label="表格识别"
                  checked={provider.enableTableRecognition}
                  onChange={(enableTableRecognition) => update(index, { enableTableRecognition } as Partial<OcrProviderConfig>)}
                />
              )}
            </ProviderRow>
          ))}
        </ProviderGroup>
      </div>
    </section>
  );
}

function DeepResearchSection({
  busy,
  config,
  setConfig,
  onSave,
}: {
  busy: boolean;
  config: DeepResearchConfig;
  setConfig: (config: DeepResearchConfig) => void;
  onSave: () => Promise<void>;
}) {
  return (
    <section>
      <Header title="Deep Research" onSave={onSave} busy={busy} />
      <div className="grid max-w-3xl grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
        <NumberField label="Max Rounds" value={config.maxRounds} onChange={(maxRounds) => setConfig({ ...config, maxRounds })} />
        <NumberField label="Max Steps / Agent" value={config.maxStepsPerAgent} onChange={(maxStepsPerAgent) => setConfig({ ...config, maxStepsPerAgent })} />
        <NumberField label="Coordinator Steps" value={config.maxCoordinatorSteps} onChange={(maxCoordinatorSteps) => setConfig({ ...config, maxCoordinatorSteps })} />
        <NumberField label="Writer Steps" value={config.maxWriterSteps} onChange={(maxWriterSteps) => setConfig({ ...config, maxWriterSteps })} />
        <NumberField label="Evaluator Steps" value={config.maxEvaluatorSteps} onChange={(maxEvaluatorSteps) => setConfig({ ...config, maxEvaluatorSteps })} />
        <NumberField label="Reviewer Steps" value={config.maxReviewerSteps} onChange={(maxReviewerSteps) => setConfig({ ...config, maxReviewerSteps })} />
        <NumberField label="Parallel Agents" value={config.maxParallelAgents} onChange={(maxParallelAgents) => setConfig({ ...config, maxParallelAgents })} />
      </div>
    </section>
  );
}

function PresetsSection({
  busy,
  presets,
  presetName,
  setPresetName,
  keepCredentials,
  setKeepCredentials,
  onRefresh,
  onSave,
  onApply,
  onDelete,
}: {
  busy: boolean;
  presets: string[];
  presetName: string;
  setPresetName: (name: string) => void;
  keepCredentials: boolean;
  setKeepCredentials: (keep: boolean) => void;
  onRefresh: () => Promise<void>;
  onSave: () => Promise<void>;
  onApply: () => Promise<void>;
  onDelete: () => Promise<void>;
}) {
  return (
    <section>
      <div className="mb-5 flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-lg font-semibold text-slate-950">预设</h1>
        <button
          type="button"
          onClick={() => void onRefresh()}
          disabled={busy}
          className="flex items-center gap-1.5 rounded-md border border-slate-200 px-3 py-1.5 text-sm font-medium text-slate-600 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
        >
          <RefreshCw size={14} />
          刷新
        </button>
      </div>
      <div className="max-w-2xl space-y-4">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
          <SelectField
            label="已有预设"
            value={presets.includes(presetName) ? presetName : ""}
            options={[{ value: "", label: "选择预设" }, ...presets.map((name) => ({ value: name, label: name }))]}
            onChange={setPresetName}
          />
          <Field label="预设名称" value={presetName} onChange={setPresetName} />
        </div>
        <CheckboxField label="应用时保留 Credentials" checked={keepCredentials} onChange={setKeepCredentials} />
        <div className="flex flex-wrap gap-2">
          <ActionButton label="保存当前" icon={Save} busy={busy} onClick={onSave} />
          <ActionButton label="应用" icon={RefreshCw} busy={busy} onClick={onApply} />
          <ActionButton label="删除" icon={Trash2} busy={busy} onClick={onDelete} tone="danger" />
        </div>
      </div>
    </section>
  );
}

function HealthSection({ busy, results, onRun }: { busy: boolean; results: HealthResult[]; onRun: () => Promise<void> }) {
  return (
    <section>
      <Header title="健康检查" onSave={onRun} busy={busy} saveLabel="运行" />
      <div className="max-w-2xl overflow-hidden rounded-md border border-slate-200">
        {results.length === 0 && <div className="px-4 py-3 text-sm text-slate-400">暂无结果</div>}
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

function Header({ title, onSave, busy, saveLabel = "保存" }: { title: string; onSave: () => Promise<void>; busy: boolean; saveLabel?: string }) {
  return (
    <div className="mb-5 flex flex-wrap items-center justify-between gap-2">
      <h1 className="text-lg font-semibold text-slate-950">{title}</h1>
      <button
        type="button"
        onClick={() => void onSave()}
        disabled={busy}
        className="flex items-center gap-1.5 rounded-md bg-blue-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50"
      >
        <Save size={14} />
        {busy ? "处理中" : saveLabel}
      </button>
    </div>
  );
}

function SectionBlock({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div>
      <h2 className="mb-3 text-sm font-semibold text-slate-800">{title}</h2>
      {children}
    </div>
  );
}

function ProviderGroup<T extends string>({
  title,
  options,
  existing,
  onAdd,
  children,
}: {
  title: string;
  options: Array<{ value: T; label: string }>;
  existing: string[];
  onAdd: (value: T) => void;
  children: React.ReactNode;
}) {
  const [value, setValue] = useState(options[0]?.value ?? ("" as T));
  const available = options.filter((option) => !existing.includes(option.value));

  useEffect(() => {
    if (available.length > 0 && !available.some((option) => option.value === value)) setValue(available[0].value);
  }, [available, value]);

  return (
    <SectionBlock title={title}>
      <div className="space-y-2">
        {children}
        {existing.length === 0 && <div className="rounded-md border border-dashed border-slate-200 px-3 py-2 text-sm text-slate-400">暂无配置</div>}
        <div className="flex max-w-md gap-2">
          <select
            value={value}
            disabled={available.length === 0}
            onChange={(event) => setValue(event.target.value as T)}
            className="min-w-0 flex-1 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-sm outline-none focus:border-blue-400 focus:ring-2 focus:ring-blue-100 disabled:bg-slate-50 disabled:text-slate-400"
          >
            {available.length === 0 ? (
              <option value="">全部已添加</option>
            ) : (
              available.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))
            )}
          </select>
          <button
            type="button"
            disabled={available.length === 0}
            onClick={() => onAdd(value)}
            className="flex items-center gap-1 rounded-md border border-slate-200 px-2.5 py-1.5 text-sm text-slate-600 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Plus size={14} />
            添加
          </button>
        </div>
      </div>
    </SectionBlock>
  );
}

function ProviderRow({
  title,
  enabled,
  onEnabled,
  onRemove,
  children,
}: {
  title: string;
  enabled: boolean;
  onEnabled: (enabled: boolean) => void;
  onRemove: () => void;
  children: React.ReactNode;
}) {
  return (
    <div className="rounded-md border border-slate-200 p-3">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className={`h-2 w-2 rounded-full ${enabled ? "bg-emerald-500" : "bg-slate-300"}`} />
          <h3 className="text-sm font-medium text-slate-800">{title}</h3>
        </div>
        <div className="flex items-center gap-2">
          <CheckboxField label="启用" checked={enabled} onChange={onEnabled} compact />
          <button type="button" onClick={onRemove} aria-label="移除" title="移除" className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-600">
            <Trash2 size={15} />
          </button>
        </div>
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">{children}</div>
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
      <select
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="min-w-0 flex-1 rounded-md border border-slate-200 bg-white px-2 py-1.5 text-sm outline-none focus:border-blue-400"
      >
        <option value="">未分配</option>
        {options.map((option) => (
          <option key={option.id} value={option.id}>
            {option.label}
          </option>
        ))}
      </select>
      {inheritValue === true && <span className="text-xs text-slate-400">默认</span>}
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

function NumberField({
  label,
  value,
  onChange,
  step = "1",
  className = "",
}: {
  label: string;
  value: number;
  onChange: (value: number) => void;
  step?: string;
  className?: string;
}) {
  return (
    <label className={`block min-w-0 ${className}`}>
      <span className="text-xs font-medium text-slate-500">{label}</span>
      <input
        type="number"
        step={step}
        value={Number.isFinite(value) ? String(value) : ""}
        onChange={(event) => {
          const parsed = Number(event.target.value);
          onChange(Number.isFinite(parsed) ? parsed : value);
        }}
        className="mt-1 block w-full min-w-0 rounded-md border border-slate-200 px-2.5 py-1.5 text-sm outline-none focus:border-blue-400 focus:ring-2 focus:ring-blue-100"
      />
    </label>
  );
}

function TextAreaField({
  label,
  value,
  onChange,
  className = "",
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  className?: string;
}) {
  return (
    <label className={`block min-w-0 ${className}`}>
      <span className="text-xs font-medium text-slate-500">{label}</span>
      <textarea
        value={value}
        onChange={(event) => onChange(event.target.value)}
        rows={3}
        className="mt-1 block w-full min-w-0 resize-y rounded-md border border-slate-200 px-2.5 py-1.5 text-sm outline-none focus:border-blue-400 focus:ring-2 focus:ring-blue-100"
      />
    </label>
  );
}

function SelectField({
  label,
  value,
  options,
  onChange,
  className = "",
}: {
  label: string;
  value: string;
  options: Array<{ value: string; label: string }>;
  onChange: (value: string) => void;
  className?: string;
}) {
  return (
    <label className={`block min-w-0 ${className}`}>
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

function CheckboxField({
  label,
  checked,
  onChange,
  compact = false,
}: {
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  compact?: boolean;
}) {
  return (
    <label className={`flex min-w-0 items-center gap-2 text-sm text-slate-700 ${compact ? "" : "py-1.5"}`}>
      <input type="checkbox" checked={checked} onChange={(event) => onChange(event.target.checked)} />
      <span className="truncate">{label}</span>
    </label>
  );
}

function ActionButton({
  label,
  icon: Icon,
  busy,
  onClick,
  tone = "default",
}: {
  label: string;
  icon: typeof Save;
  busy: boolean;
  onClick: () => Promise<void>;
  tone?: "default" | "danger";
}) {
  return (
    <button
      type="button"
      onClick={() => void onClick()}
      disabled={busy}
      className={`flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-medium disabled:cursor-not-allowed disabled:opacity-50 ${
        tone === "danger" ? "border border-red-200 text-red-600 hover:bg-red-50" : "border border-slate-200 text-slate-600 hover:bg-slate-50"
      }`}
    >
      <Icon size={14} />
      {label}
    </button>
  );
}

function labelFor<T extends string>(options: Array<{ value: T; label: string }>, value: T): string {
  return options.find((option) => option.value === value)?.label ?? value;
}

function createSearchProvider(provider: SearchProviderConfig["provider"]): SearchProviderConfig {
  switch (provider) {
    case "semantic_scholar":
      return { provider, enabled: true, apiKey: "", timeoutMs: 15000 };
    case "core":
      return { provider, enabled: true, apiKey: "", timeoutMs: 15000 };
    case "google_scholar":
      return { provider, enabled: true, timeoutMs: 30000 };
    case "semantic_scholar_browser":
      return { provider, enabled: false, timeoutMs: 30000 };
    case "arxiv_browser":
      return { provider, enabled: false, timeoutMs: 30000 };
    default:
      return { provider, enabled: true, timeoutMs: 15000 } as SearchProviderConfig;
  }
}

function createPdfSourceProvider(provider: PdfSourceProviderConfig["provider"]): PdfSourceProviderConfig {
  switch (provider) {
    case "scihub":
      return { provider, enabled: true, mirror: "https://sci-hub.se", timeoutMs: 10000, skipHeadValidation: false };
    case "unpaywall":
      return { provider, enabled: true, email: "", timeoutMs: 10000, skipHeadValidation: true };
    case "wiley_tdm":
      return { provider, enabled: true, token: "", timeoutMs: 30000, skipHeadValidation: true };
    case "oa_direct":
      return { provider, enabled: true, skipHeadValidation: false };
  }
}

function createDownloadProvider(provider: DownloadProviderConfig["provider"]): DownloadProviderConfig {
  return { provider, enabled: true, timeoutMs: provider === "browser" ? 60000 : 30000 };
}

function createFullTextProvider(provider: FullTextProviderConfig["provider"]): FullTextProviderConfig {
  switch (provider) {
    case "elsevier_api":
      return { provider, enabled: true, apiKey: "", insttoken: "", timeoutMs: 30000 };
    case "springer_api":
      return { provider, enabled: true, apiKey: "", timeoutMs: 30000 };
    case "html_scraper":
      return { provider, enabled: true, timeoutMs: 30000, capsolverApiKey: "", browserFallback: false };
  }
}

function createOcrProvider(provider: OcrProviderConfig["provider"]): OcrProviderConfig {
  switch (provider) {
    case "paddleocr":
      return { provider, enabled: true, serviceUrl: "http://127.0.0.1:8000", token: "", timeoutMs: 30000 };
    case "mineru":
      return { provider, enabled: true, token: "", modelVersion: "vlm", apiUrl: "https://mineru.net/api/v4", timeoutMs: 180000 };
    case "glm_ocr":
      return { provider, enabled: true, apiKey: "", timeoutMs: 60000 };
    case "local_docling":
      return { provider, enabled: true, confidenceThreshold: 0.25, enableTableRecognition: true };
  }
}
