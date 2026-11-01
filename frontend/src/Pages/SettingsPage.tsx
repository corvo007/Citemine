import { useEffect, useMemo, useRef, useState, useCallback } from "react";
import { useTranslation } from "react-i18next";
import { useSearchParams } from "react-router-dom";
import {
  Activity,
  BarChart3,
  BrainCircuit,
  Cpu,
  Database,
  FileSearch,
  FlaskConical,
  LibraryBig,
  ScanText,
  Search,
  SlidersHorizontal,
} from "lucide-react";
import { Button } from "@/Components/Ui";
import { buildIngestionBody, buildRetrievalBody, buildSearchBody } from "@/Features/Settings/Payloads";
import { api } from "@/Lib/Api/Client";
import { readError } from "@/Lib/Errors";
import { messageText, type UiMessage } from "@/Lib/I18n/Message";
import { useSettingsStore } from "@/Stores/SettingsStore";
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
  SettingsResponse,
  StoredSettings,
  ZoteroConfig,
} from "@/Lib/Api/Types";
import {
  EmbeddingSection,
  ProvidersSection,
  type ProviderTestResult,
  RerankerSection,
  RolesSection,
} from "./Settings/SectionsModels";
import { IngestionSection, SearchSection } from "./Settings/SectionsSources";
import { keepOfferedModels, newModelId } from "./Settings/Factories";
import { DeepResearchSection, HealthSection, PresetsSection, RetrievalSection } from "./Settings/SectionsMisc";
import { ZoteroSection } from "./Settings/SectionsZotero";

type Section =
  | "zotero"
  | "providers"
  | "roles"
  | "embedding"
  | "reranker"
  | "search"
  | "retrieval"
  | "ingestion"
  | "deepResearch"
  | "presets"
  | "health";

const NAV_ITEMS: Record<Section, { labelKey: string; icon: typeof Database }> = {
  zotero: { labelKey: "settings.navZotero", icon: LibraryBig },
  providers: { labelKey: "settings.navProviders", icon: Database },
  roles: { labelKey: "settings.navRoles", icon: Cpu },
  embedding: { labelKey: "settings.navEmbedding", icon: BarChart3 },
  reranker: { labelKey: "settings.navReranker", icon: SlidersHorizontal },
  search: { labelKey: "settings.navSearch", icon: Search },
  retrieval: { labelKey: "settings.navRetrieval", icon: FileSearch },
  ingestion: { labelKey: "settings.navIngestion", icon: ScanText },
  deepResearch: { labelKey: "settings.navDeepResearch", icon: FlaskConical },
  presets: { labelKey: "settings.navPresets", icon: BrainCircuit },
  health: { labelKey: "settings.navHealth", icon: Activity },
};

const NAV_GROUPS: Array<{ labelKey: string; items: Section[] }> = [
  { labelKey: "settings.groupModels", items: ["providers", "roles", "embedding", "reranker"] },
  { labelKey: "settings.groupRetrieval", items: ["search", "retrieval", "ingestion", "zotero"] },
  { labelKey: "settings.groupResearch", items: ["deepResearch"] },
  { labelKey: "settings.groupSystem", items: ["presets", "health"] },
];

/** `?section=zotero` opens that section (links from the places that need a setting). */
function isSection(value: string | null): value is Section {
  return value != null && Object.hasOwn(NAV_ITEMS, value);
}

/** Matches the backend's z.string().url() — a parseable http(s) URL (rejects "localhost:8000"). */
function isValidUrl(value: string): boolean {
  try {
    const url = new URL(value.trim());
    return url.protocol === "http:" || url.protocol === "https:";
  } catch {
    return false;
  }
}

export function SettingsPage() {
  const { t } = useTranslation();
  const { settings, loading, error, load } = useSettingsStore();
  const [searchParams] = useSearchParams();
  const [active, setActive] = useState<Section>(() => {
    const requested = searchParams.get("section");
    return isSection(requested) ? requested : "providers";
  });
  const [providers, setProviders] = useState<LlmProviderConfig[]>([]);
  const [selectedProviderIndex, setSelectedProviderIndex] = useState(0);
  const [roles, setRoles] = useState<LlmRoleAssignments | null>(null);
  const [embedding, setEmbedding] = useState<EmbeddingConfig | null>(null);
  const [reranker, setReranker] = useState<RerankerConfig | null>(null);
  const [onlineSearch, setOnlineSearch] = useState<OnlineSearchConfig | null>(null);
  const [retrieval, setRetrieval] = useState<RetrievalConfig | null>(null);
  const [journalQuality, setJournalQuality] = useState<JournalQualityConfig | null>(null);
  const [contactEmail, setContactEmail] = useState("");
  const [zotero, setZotero] = useState<ZoteroConfig | null>(null);
  const [ocr, setOcr] = useState<OcrConfig | null>(null);
  const [deepResearch, setDeepResearch] = useState<DeepResearchConfig | null>(null);
  const [presets, setPresets] = useState<string[]>([]);
  const [presetName, setPresetName] = useState("");
  const [keepCredentials, setKeepCredentials] = useState(true);
  const [message, setMessage] = useState<UiMessage | null>(null);
  const [healthResults, setHealthResults] = useState<HealthResult[]>([]);
  const [providerTest, setProviderTest] = useState<{ index: number; result: ProviderTestResult } | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (settings == null && !loading) void load();
  }, [load, loading, settings]);

  // Each section edits a draft of the saved settings. The drafts are taken once; after that a save
  // refreshes only what it wrote, so unsaved edits in the other sections survive it. A preset
  // replaces every setting, so applying one takes all drafts again.
  const takeDrafts = useCallback((from: SettingsResponse) => {
    setProviders(from.llmProviders);
    setSelectedProviderIndex((index) => Math.min(index, Math.max(from.llmProviders.length - 1, 0)));
    setRoles(from.llmRoleAssignments);
    setEmbedding(from.embedding);
    setReranker(from.reranker);
    setOnlineSearch(from.onlineSearch);
    setRetrieval(from.retrieval);
    setJournalQuality(from.journalQuality);
    setContactEmail(from.contactEmail);
    setZotero(from.zotero);
    setOcr(from.ocr);
    setDeepResearch(from.deepResearch);
  }, []);
  const draftsTaken = useRef(false);

  useEffect(() => {
    if (settings == null || draftsTaken.current) return;
    draftsTaken.current = true;
    takeDrafts(settings);
  }, [settings, takeDrafts]);

  useEffect(() => {
    if (settings == null) return;
    void refreshPresets();
  }, [settings]);

  // Save/apply outcomes show as a transient toast instead of a banner that sits above the form.
  useEffect(() => {
    if (message == null) return;
    const timer = window.setTimeout(() => setMessage(null), 4000);
    return () => window.clearTimeout(timer);
  }, [message]);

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

  // Removing a provider also clears the role assignments that pointed at its models, so the
  // roles section does not keep offering entries that no longer exist.
  const deleteProvider = useCallback(
    (index: number) => {
      if (providers[index] == null) return;
      const remaining = providers.filter((_, i) => i !== index);
      setProviders(remaining);
      setSelectedProviderIndex((current) => Math.max(0, Math.min(current, providers.length - 2)));
      setRoles((current) => (current == null ? current : keepOfferedModels(current, remaining)));
    },
    [providers],
  );

  if (loading && settings == null) return <div className="p-6 text-sm text-muted">{t("common.loadingSettings")}</div>;
  if (error != null) return <div className="p-6 text-sm text-danger">{messageText(error)}</div>;
  if (
    settings == null ||
    roles == null ||
    embedding == null ||
    reranker == null ||
    onlineSearch == null ||
    retrieval == null ||
    journalQuality == null ||
    zotero == null ||
    ocr == null ||
    deepResearch == null
  ) {
    return (
      <div className="p-6">
        <Button variant="primary" onClick={() => void load()}>
          {t("common.reload")}
        </Button>
      </div>
    );
  }

  const saveProviders = async () => {
    // Validate client-side so one bad row doesn't 422 the whole batch with a cryptic error.
    const missingModel = providers.some((provider) => provider.models.some((model) => model.model.trim().length === 0));
    // The backend validates apiHost (z.string().url()) on ALL providers — require a parseable URL.
    const invalidHost = providers.some((provider) => !isValidUrl(provider.apiHost));
    if (missingModel || invalidHost) {
      setMessage({ key: "settings.saveFailValidation" });
      return;
    }
    await runAction({ key: "settings.savedProviders" }, async () => {
      const saved = await api.saveLlmProviders(providers);
      setProviders(saved);
      // The save unsets roles on removed models; the roles draft follows without losing its own edits.
      setRoles(keepOfferedModels(roles, saved));
      await load();
    });
  };

  const saveZotero = async () => {
    await runAction({ key: "settings.savedZotero" }, async () => {
      setZotero(await api.saveZotero(zotero));
      await load();
    });
  };

  // Discover available models WITHOUT destroying existing entries — appending only
  // genuinely new models preserves each model's id so LLM role assignments never orphan.
  const discoverModels = async (provider: LlmProviderConfig, index: number) => {
    await runAction({ key: "settings.modelsUpdated" }, async () => {
      const result = await api.discoverModels(provider);
      setProviders((current) =>
        current.map((entry, entryIndex) => {
          if (entryIndex !== index) return entry;
          const existing = new Set(entry.models.map((model) => model.model));
          const additions = result.models
            .filter((discovered) => !existing.has(discovered.id))
            .map((discovered) => ({
              id: newModelId(),
              name: discovered.name,
              model: discovered.id,
              maxTokens: 4096,
              temperature: 0.3,
            }));
          return { ...entry, models: [...entry.models, ...additions] };
        }),
      );
    });
  };

  // Probe the provider with the form's current values: the same /models call Discover uses,
  // but reported as reachability + latency instead of being merged into the model list.
  const testProvider = async (provider: LlmProviderConfig, index: number) => {
    setBusy(true);
    setProviderTest(null);
    const start = performance.now();
    try {
      const result = await api.discoverModels(provider);
      setProviderTest({
        index,
        result: { status: "ok", latencyMs: Math.round(performance.now() - start), modelCount: result.models.length },
      });
    } catch (err) {
      setProviderTest({
        index,
        result: { status: "error", message: readError(err) },
      });
    } finally {
      setBusy(false);
    }
  };

  const saveRoles = async () => {
    await runAction({ key: "settings.savedRoles" }, async () => {
      await api.saveLlmRoles(roles);
      await load();
    });
  };

  const saveEmbedding = async () => {
    await runAction({ key: "settings.savedEmbedding" }, async () => {
      await api.saveEmbedding(embedding);
      await load();
    });
  };

  const saveReranker = async () => {
    await runAction({ key: "settings.savedReranker" }, async () => {
      await api.saveReranker(reranker);
      await load();
    });
  };

  const saveSearch = async () => {
    await runAction({ key: "settings.savedSearch" }, async () => {
      await api.saveSearch(buildSearchBody(onlineSearch, contactEmail, journalQuality));
      await load();
    });
  };

  const saveRetrieval = async () => {
    await runAction({ key: "settings.savedRetrieval" }, async () => {
      await api.saveRetrieval(buildRetrievalBody(retrieval));
      await load();
    });
  };

  const saveIngestion = async () => {
    await runAction({ key: "settings.savedIngestion" }, async () => {
      await api.saveIngestion(buildIngestionBody(ocr, retrieval));
      await load();
    });
  };

  const saveDeepResearch = async () => {
    await runAction({ key: "settings.savedDeepResearch" }, async () => {
      await api.saveDeepResearch(deepResearch);
      await load();
    });
  };

  const runHealthcheck = async () => {
    await runAction({ key: "settings.healthDone" }, async () => {
      const result = await api.healthcheck(["all"]);
      setHealthResults(result.results);
    });
  };

  async function refreshPresets() {
    try {
      setPresets(await api.listPresets());
    } catch (err) {
      setMessage({ key: "settings.presetsLoadFailed", values: { message: readError(err) } });
    }
  }

  const snapshot = (): StoredSettings => ({
    contactEmail,
    zotero,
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
      setMessage({ key: "settings.enterPresetName" });
      return;
    }
    await runAction({ key: "settings.presetSaved" }, async () => {
      await api.savePreset(name, snapshot());
      await refreshPresets();
    });
  };

  const applyPreset = async () => {
    const name = presetName.trim();
    if (name.length === 0) {
      setMessage({ key: "settings.selectPresetFirst" });
      return;
    }
    await runAction({ key: "settings.presetApplied" }, async () => {
      const preset = await api.getPreset(name);
      await api.applyPreset(name, preset, keepCredentials);
      await load();
      const applied = useSettingsStore.getState().settings;
      if (applied != null) takeDrafts(applied);
      await refreshPresets();
    });
  };

  const deletePreset = async () => {
    const name = presetName.trim();
    if (name.length === 0) {
      setMessage({ key: "settings.selectPresetFirst" });
      return;
    }
    await runAction({ key: "settings.presetDeleted" }, async () => {
      await api.deletePreset(name);
      setPresetName("");
      await refreshPresets();
    });
  };

  async function runAction(success: UiMessage, action: () => Promise<void>) {
    setBusy(true);
    setMessage(null);
    try {
      await action();
      setMessage(success);
    } catch (err) {
      setMessage(readError(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="relative flex h-full min-h-0 flex-col bg-surface lg:flex-row">
      <nav className="shrink-0 border-b border-line bg-paper px-2 py-2 lg:w-60 lg:border-b-0 lg:border-r lg:px-3 lg:py-4">
        <div className="flex gap-1 overflow-x-auto lg:block lg:overflow-visible">
          {NAV_GROUPS.map((group) => (
            <div key={group.labelKey} className="flex shrink-0 gap-1 lg:mb-4 lg:block">
              <div className="hidden px-2.5 pb-1 text-[11px] font-semibold uppercase tracking-wider text-muted lg:block">
                {t(group.labelKey)}
              </div>
              {group.items.map((key) => {
                const item = NAV_ITEMS[key];
                const isActive = active === key;
                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setActive(key)}
                    aria-current={isActive ? "page" : undefined}
                    className={`flex h-8 shrink-0 items-center gap-2 rounded-md px-2.5 text-sm transition-colors lg:w-full ${
                      isActive
                        ? "bg-accent-soft font-medium text-accent-ink"
                        : "text-ink-2 hover:bg-surface-2 hover:text-ink"
                    }`}
                  >
                    <item.icon size={15} />
                    <span className="whitespace-nowrap">{t(item.labelKey)}</span>
                  </button>
                );
              })}
            </div>
          ))}
        </div>
      </nav>

      <div className="min-h-0 min-w-0 flex-1 overflow-y-auto p-4 sm:p-6 lg:p-8">
        <div className="max-w-5xl">
          {message != null && (
            <div
              role="status"
              className="fixed bottom-5 right-5 z-30 max-w-md rounded-lg border border-line bg-ink px-4 py-2.5 text-sm text-paper shadow-float animate-rise"
            >
              {messageText(message)}
            </div>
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
              onTest={testProvider}
              testResult={providerTest}
              onSave={saveProviders}
              onDelete={deleteProvider}
              roles={roles}
            />
          )}
          {active === "roles" && (
            <RolesSection
              busy={busy}
              modelOptions={modelOptions}
              roles={roles}
              setRoles={setRoles}
              onSave={saveRoles}
            />
          )}
          {active === "embedding" && (
            <EmbeddingSection busy={busy} embedding={embedding} setEmbedding={setEmbedding} onSave={saveEmbedding} />
          )}
          {active === "reranker" && (
            <RerankerSection busy={busy} reranker={reranker} setReranker={setReranker} onSave={saveReranker} />
          )}
          {active === "search" && (
            <SearchSection
              busy={busy}
              onlineSearch={onlineSearch}
              setOnlineSearch={setOnlineSearch}
              contactEmail={contactEmail}
              setContactEmail={setContactEmail}
              journalQuality={journalQuality}
              setJournalQuality={setJournalQuality}
              onSave={saveSearch}
            />
          )}
          {active === "retrieval" && (
            <RetrievalSection busy={busy} retrieval={retrieval} setRetrieval={setRetrieval} onSave={saveRetrieval} />
          )}
          {active === "ingestion" && (
            <IngestionSection
              busy={busy}
              ocr={ocr}
              setOcr={setOcr}
              retrieval={retrieval}
              setRetrieval={setRetrieval}
              onSave={saveIngestion}
            />
          )}
          {active === "deepResearch" && (
            <DeepResearchSection
              busy={busy}
              config={deepResearch}
              setConfig={setDeepResearch}
              onSave={saveDeepResearch}
            />
          )}
          {active === "zotero" && (
            <ZoteroSection busy={busy} config={zotero} setConfig={setZotero} onSave={saveZotero} />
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
