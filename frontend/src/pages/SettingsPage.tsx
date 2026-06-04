import { useEffect, useMemo, useState } from "react";
import {
  Activity,
  BarChart3,
  BrainCircuit,
  Cpu,
  Database,
  FileSearch,
  FlaskConical,
  Search,
  ShieldCheck,
  SlidersHorizontal,
} from "lucide-react";
import { buildRetrievalBody, buildSearchBody } from "@/features/settings/payloads";
import { api } from "@/lib/api/client";
import { useSettingsStore } from "@/stores/settingsStore";
import type {
  DeepResearchConfig,
  EmbeddingConfig,
  HealthResult,
  JournalQualityConfig,
  LlmProviderConfig,
  LlmRoleAssignments,
  OcrConfig,
  OnlineSearchConfig,
  RerankerConfig,
  RetrievalConfig,
  StoredSettings,
} from "@/types/api";
import {
  EmbeddingSection,
  ProvidersSection,
  RerankerSection,
  RolesSection,
} from "./settings/sections-models";
import { OcrSection, SearchSection } from "./settings/sections-sources";
import {
  DeepResearchSection,
  HealthSection,
  PresetsSection,
  RetrievalSection,
} from "./settings/sections-misc";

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
    // Validate client-side so one empty row doesn't 422 the whole batch with a cryptic error.
    const missingModel = providers.some((provider) => provider.models.some((model) => model.model.trim().length === 0));
    // The backend validates apiHost (z.string().url()) on ALL providers, enabled or not.
    const missingHost = providers.some((provider) => provider.apiHost.trim().length === 0);
    if (missingModel || missingHost) {
      setMessage("保存失败：请为每个模型填写 Model 字段，并为已启用的服务填写 API Host");
      return;
    }
    await runAction("LLM 服务已保存", async () => {
      const saved = await api.saveLlmProviders(providers);
      setProviders(saved);
      await load();
    });
  };

  // Discover available models WITHOUT destroying existing entries — appending only
  // genuinely new models preserves each model's id so LLM role assignments never orphan.
  const discoverModels = async (provider: LlmProviderConfig, index: number) => {
    await runAction("已更新模型列表", async () => {
      const result = await api.discoverModels(provider);
      setProviders((current) =>
        current.map((entry, entryIndex) => {
          if (entryIndex !== index) return entry;
          const existing = new Set(entry.models.map((model) => model.model));
          const additions = result.models
            .filter((discovered) => !existing.has(discovered.id))
            .map((discovered) => ({ id: "", name: discovered.name, model: discovered.id, maxTokens: 4096, temperature: 0.3 }));
          return { ...entry, models: [...entry.models, ...additions] };
        }),
      );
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
              onDiscover={discoverModels}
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
