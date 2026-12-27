import { useEffect, useMemo, useRef, useState, useCallback } from "react";
import { useTranslation } from "react-i18next";
import { useSearchParams } from "react-router-dom";
import {
  Activity,
  AlertCircle,
  BarChart3,
  BrainCircuit,
  Cpu,
  Database,
  FileSearch,
  FlaskConical,
  Globe,
  Info,
  LibraryBig,
  Plug,
  Puzzle,
  ScanText,
  ScrollText,
  Search,
  Server,
  SlidersHorizontal,
  X,
} from "lucide-react";
import { Button, cn } from "@/Components/Ui";
import {
  hasUnsavedEdits,
  refreshCleanDraftSections,
  storedSettingsOf,
  takeSavedSection,
} from "@/Features/Settings/Drafts";
import { buildIngestionBody, buildRetrievalBody, buildSearchBody } from "@/Features/Settings/Payloads";
import { api } from "@/Lib/Api/Client";
import { isHttpUrl } from "@/Lib/HttpUrl";
import { isDesktopApp } from "@/Lib/Platform";
import { ROLE_LABEL_KEYS, rolesWithoutUsableModel } from "@/Lib/ModelRoles";
import { daemonLogSourceSchema } from "@/Types/Daemon";
import { presetNameSchema } from "@/Types/Preset";
import { isSettingsSection, SECTION_LABEL_KEYS, type SettingsSection } from "@/Lib/SettingsSections";
import { readError } from "@/Lib/Errors";
import { messageText, type UiMessage } from "@/Lib/I18n/Message";
import { useAuthStore } from "@/Stores/AuthStore";
import { useSettingsStore } from "@/Stores/SettingsStore";
import type {
  DiscoveredModel,
  HealthResult,
  LlmProviderConfig,
  SettingsResponse,
  StoredSettings,
} from "@/Lib/Api/Types";
import { EmbeddingSection, RerankerSection } from "./Settings/SectionsEmbeddingReranker";
import { ProvidersSection, RolesSection } from "./Settings/SectionsModels";
import { IngestionSection, SearchSection } from "./Settings/SectionsSources";
import { keepOfferedModels } from "./Settings/Factories";
import { AboutSection } from "./Settings/SectionsAbout";
import { DeepResearchSection } from "./Settings/SectionsDeepResearch";
import { HealthSection } from "./Settings/SectionsHealth";
import { LogsSection } from "./Settings/SectionsLogs";
import { McpSection } from "./Settings/SectionsMcp";
import { NetworkSection } from "./Settings/SectionsNetwork";
import { PluginsSection, usePluginUpdatesSubscription } from "./Settings/SectionsPlugins";
import { PresetsSection } from "./Settings/SectionsPresets";
import { RetrievalSection } from "./Settings/SectionsRetrieval";
import { ServerSection } from "./Settings/SectionsServer";
import { ZoteroSection } from "./Settings/SectionsZotero";
import { UnsavedEdits } from "./Settings/Fields";
import { LeaveGuard } from "./Settings/LeaveGuard";

const NAV_ICONS: Record<SettingsSection, typeof Database> = {
  zotero: LibraryBig,
  providers: Database,
  roles: Cpu,
  embedding: BarChart3,
  reranker: SlidersHorizontal,
  search: Search,
  retrieval: FileSearch,
  ingestion: ScanText,
  deepResearch: FlaskConical,
  presets: BrainCircuit,
  plugins: Puzzle,
  network: Globe,
  mcp: Plug,
  server: Server,
  health: Activity,
  logs: ScrollText,
  about: Info,
};

function settingsNavGroups(showMcp: boolean): Array<{ labelKey: string; items: SettingsSection[] }> {
  const systemItems: SettingsSection[] = [
    "plugins",
    "network",
    ...(showMcp ? (["mcp"] as const) : []),
    "presets",
    ...(!isDesktopApp() ? (["server"] as const) : []),
    "health",
    "logs",
    "about",
  ];
  return [
    { labelKey: "settings.groupModels", items: ["providers", "roles", "embedding", "reranker"] },
    { labelKey: "settings.groupRetrieval", items: ["search", "retrieval", "ingestion", "zotero"] },
    { labelKey: "settings.groupResearch", items: ["deepResearch"] },
    { labelKey: "settings.groupSystem", items: systemItems },
  ];
}

export function SettingsPage() {
  const { t } = useTranslation();
  const { settings, loading, error, load } = useSettingsStore();
  const [searchParams, setSearchParams] = useSearchParams();
  const requestedSection = searchParams.get("section");
  const active: SettingsSection = isSettingsSection(requestedSection) ? requestedSection : "providers";
  const parsedLogSource = daemonLogSourceSchema.safeParse(searchParams.get("source"));
  const requestedLogSource = parsedLogSource.success ? parsedLogSource.data : undefined;
  const setActive = (section: SettingsSection) => setSearchParams({ section }, { replace: true });
  const [drafts, setDrafts] = useState<StoredSettings | null>(null);
  const [selectedProviderIndex, setSelectedProviderIndex] = useState(0);
  const [presets, setPresets] = useState<string[]>([]);
  const [presetName, setPresetName] = useState("");
  const [keepCredentials, setKeepCredentials] = useState(true);
  const [toast, setToast] = useState<{ message: UiMessage; tone: "success" | "danger" } | null>(null);
  const showSuccess = useCallback((msg: UiMessage) => setToast({ message: msg, tone: "success" }), []);
  const showError = useCallback((msg: UiMessage) => setToast({ message: msg, tone: "danger" }), []);
  const [healthResults, setHealthResults] = useState<HealthResult[]>([]);
  const [showMcpNav, setShowMcpNav] = useState(true);
  const [busy, setBusy] = useState(false);
  const [pluginRefreshTick, setPluginRefreshTick] = useState(0);

  // Fetch fresh settings on mount (or if cleared) without redundant double calls.
  useEffect(() => {
    void load();
  }, [load]);

  const keepProviderSelected = (count: number) =>
    setSelectedProviderIndex((index) => Math.min(index, Math.max(count - 1, 0)));
  const takeDrafts = useCallback((from: SettingsResponse) => {
    setDrafts(storedSettingsOf(from));
    keepProviderSelected(from.llmProviders.length);
  }, []);
  const prevSavedRef = useRef<SettingsResponse | null>(null);

  const setDraft = useCallback(
    <K extends keyof StoredSettings>(key: K, next: (current: StoredSettings[K]) => StoredSettings[K]) =>
      setDrafts((current) => (current == null ? current : { ...current, [key]: next(current[key]) })),
    [],
  );

  const takeSaved = (section: SettingsSection, saved: SettingsResponse) => {
    setDrafts((current) => (current == null ? current : takeSavedSection(current, section, saved)));
    if (section === "providers") keepProviderSelected(saved.llmProviders.length);
  };

  const handleExternalPluginUpdate = useCallback(() => {
    setPluginRefreshTick((n) => n + 1);
    void load();
  }, [load]);
  usePluginUpdatesSubscription(handleExternalPluginUpdate);

  // Initialize drafts on first load, and merge clean sections when settings reload externally (e.g. plugin changes).
  useEffect(() => {
    if (settings == null) return;
    const prev = prevSavedRef.current;
    prevSavedRef.current = settings;
    if (prev == null) {
      takeDrafts(settings);
      return;
    }
    setDrafts((cur) => (cur == null ? storedSettingsOf(settings) : refreshCleanDraftSections(cur, prev, settings)));
  }, [settings, takeDrafts]);

  const refreshPresets = useCallback(async () => {
    try {
      setPresets(await api.listPresets());
    } catch (err) {
      showError({ key: "settings.presetsLoadFailed", values: { message: readError(err) } });
    }
  }, [showError]);

  const mcpProbedRef = useRef(false);
  useEffect(() => {
    if (settings == null || mcpProbedRef.current) return;
    mcpProbedRef.current = true;
    void refreshPresets();
    const controller = new AbortController();
    void api
      .getMcpClients(controller.signal)
      .then((res) => {
        if (!controller.signal.aborted) {
          setShowMcpNav(res.unavailableReason !== "container" && res.unavailableReason !== "remote");
        }
      })
      .catch(() => {
        /* Keep default nav state if the probe fails. */
      });
    return () => controller.abort();
  }, [settings, refreshPresets]);

  useEffect(() => {
    if (toast == null) return;
    const timeout = toast.tone === "danger" ? 8000 : 4000;
    const timer = window.setTimeout(() => setToast(null), timeout);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const providers = useMemo(() => drafts?.llmProviders ?? [], [drafts]);
  const modelOptions = useMemo(
    () =>
      providers.flatMap((provider) =>
        provider.models.map((model) => ({
          id: model.id,
          label: `${provider.name} / ${model.name || model.model}${provider.enabled === false ? t("settings.serviceDisabledSuffix") : ""}`,
        })),
      ),
    [providers, t],
  );
  const selectedProvider = providers[selectedProviderIndex] ?? providers[0] ?? null;

  const deleteProvider = useCallback(
    (index: number) => {
      if (providers[index] == null) return;
      const remaining = providers.filter((_, i) => i !== index);
      setDraft("llmProviders", () => remaining);
      setSelectedProviderIndex((current) => Math.max(0, Math.min(current, providers.length - 2)));
      setDraft("llmRoleAssignments", (current) => keepOfferedModels(current, remaining));
    },
    [providers, setDraft],
  );

  if (loading && settings == null) return <div className="p-6 text-sm text-muted">{t("common.loadingSettings")}</div>;
  if (error != null) {
    return (
      <div className="space-y-3 p-6">
        <div className="text-sm text-danger">{messageText(error)}</div>
        <div className="flex flex-wrap gap-2">
          <Button variant="soft" onClick={() => void load()}>
            {t("common.retry")}
          </Button>
          {!isDesktopApp() && (
            <Button variant="primary" icon={Server} onClick={() => useAuthStore.getState().openDialog()}>
              {t("auth.configureServer")}
            </Button>
          )}
        </div>
      </div>
    );
  }
  if (settings == null || drafts == null) {
    return (
      <div className="flex flex-wrap gap-2 p-6">
        <Button variant="primary" onClick={() => void load()}>
          {t("common.reload")}
        </Button>
        {!isDesktopApp() && (
          <Button variant="soft" icon={Server} onClick={() => useAuthStore.getState().openDialog()}>
            {t("auth.configureServer")}
          </Button>
        )}
      </div>
    );
  }

  const { llmRoleAssignments: roles, embedding, reranker, onlineSearch, retrieval, journalQuality } = drafts;
  const { contactEmail, zotero, ocr, deepResearch } = drafts;
  const navGroups = settingsNavGroups(showMcpNav);
  const unsaved = navGroups.flatMap((group) => group.items).filter((section) =>
    hasUnsavedEdits(section, drafts, settings),
  );

  const put =
    <K extends keyof StoredSettings>(key: K) =>
    (value: StoredSettings[K]) =>
      setDraft(key, () => value);

  async function runAction(success: UiMessage, action: () => Promise<UiMessage | undefined | void>) {
    setBusy(true);
    setToast(null);
    try {
      const outcome = await action();
      showSuccess(outcome ?? success);
    } catch (err) {
      showError(readError(err));
    } finally {
      setBusy(false);
    }
  }

  const reloadSaved = async (section: SettingsSection) => {
    await load();
    const { settings: saved, error: loadError } = useSettingsStore.getState();
    if (saved != null && loadError == null) takeSaved(section, saved);
  };

  const saveSection = (section: SettingsSection, msgKey: string, writeFn: () => Promise<unknown>) => () =>
    runAction({ key: msgKey }, async () => {
      await writeFn();
      await reloadSaved(section);
    });

  const saveProviders = async () => {
    const missingModel = providers.some((provider) => provider.models.some((model) => model.model.trim().length === 0));
    const invalidHost = providers.some((provider) => !isHttpUrl(provider.apiHost));
    if (missingModel || invalidHost) {
      showError({ key: "settings.saveFailValidation" });
      return;
    }
    await runAction({ key: "settings.savedProviders" }, async () => {
      const saved = await api.saveLlmProviders(providers);
      setDraft("llmRoleAssignments", (current) => keepOfferedModels(current, saved));
      await reloadSaved("providers");
    });
  };

  const discoverModels = async (provider: LlmProviderConfig): Promise<DiscoveredModel[] | null> => {
    setBusy(true);
    setToast(null);
    try {
      return (await api.discoverModels(provider)).models;
    } catch (err) {
      showError(readError(err));
      return null;
    } finally {
      setBusy(false);
    }
  };

  const runHealthcheck = () =>
    runAction({ key: "settings.healthDone" }, async () => {
      setHealthResults((await api.healthcheck(["all"])).results);
    });

  const savePreset = async () => {
    const name = presetName.trim();
    if (name.length === 0) return showError({ key: "settings.enterPresetName" });
    if (!presetNameSchema.safeParse(name).success) return showError({ key: "settings.invalidPresetName" });
    await runAction({ key: "settings.presetSaved" }, async () => {
      await api.savePreset(name, storedSettingsOf(settings));
      await refreshPresets();
    });
  };

  const applyPreset = async () => {
    const name = presetName.trim();
    if (name.length === 0) return showError({ key: "settings.selectPresetFirst" });
    await runAction({ key: "settings.presetApplied" }, async () => {
      const preset = await api.getPreset(name);
      await api.applyPreset(name, preset, keepCredentials);
      await load();
      const applied = useSettingsStore.getState().settings;
      if (applied != null) takeDrafts(applied);
      await refreshPresets();
      const missing = applied == null ? [] : rolesWithoutUsableModel(applied.llmProviders, applied.llmRoleAssignments);
      if (missing.length === 0) return undefined;
      const roleNames = missing.map((role) => t(ROLE_LABEL_KEYS[role])).join(t("settings.roleSeparator"));
      return { key: "settings.presetAppliedRolesMissing", values: { roles: roleNames } };
    });
  };

  const deletePreset = async () => {
    const name = presetName.trim();
    if (name.length === 0) return showError({ key: "settings.selectPresetFirst" });
    await runAction({ key: "settings.presetDeleted" }, async () => {
      await api.deletePreset(name);
      setPresetName("");
      await refreshPresets();
    });
  };

  return (
    <div className="relative flex h-full min-h-0 flex-col bg-paper lg:flex-row">
      <nav className="shrink-0 border-b border-line bg-paper px-2 py-2 lg:w-56 lg:border-b-0 lg:px-3 lg:py-4">
        <div className="flex gap-1 overflow-x-auto lg:block lg:overflow-visible">
          {navGroups.map((group) => (
            <div key={group.labelKey} className="flex shrink-0 gap-1 lg:mb-4 lg:block">
              <div className="hidden px-2.5 pb-1 text-[11px] font-semibold uppercase tracking-wider text-muted lg:block">
                {t(group.labelKey)}
              </div>
              {group.items.map((key) => {
                const Icon = NAV_ICONS[key];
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
                    <Icon size={15} />
                    <span className="whitespace-nowrap">{t(SECTION_LABEL_KEYS[key])}</span>
                    {unsaved.includes(key) && (
                      <span
                        title={t("settings.unsavedEdits")}
                        className="h-1.5 w-1.5 shrink-0 rounded-full bg-warn lg:ml-auto"
                      >
                        <span className="sr-only">{t("settings.unsavedMark")}</span>
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          ))}
        </div>
      </nav>

      <div className="min-h-0 min-w-0 flex-1 overflow-y-auto bg-surface p-4 sm:p-6 lg:my-2 lg:mr-2 lg:rounded-lg lg:border lg:border-line lg:p-8 lg:shadow-card">
        <div className="max-w-4xl">
          {toast != null && (
            <div
              role={toast.tone === "danger" ? "alert" : "status"}
              className={cn(
                "fixed bottom-5 right-5 z-30 flex max-w-md items-start gap-2.5 whitespace-pre-line rounded-lg border px-4 py-3 text-sm shadow-float animate-rise",
                toast.tone === "danger"
                  ? "border-danger/40 bg-surface text-danger shadow-danger/10"
                  : "border-line bg-ink text-paper",
              )}
            >
              {toast.tone === "danger" && <AlertCircle size={16} className="mt-0.5 shrink-0 text-danger" />}
              <div className="flex-1 min-w-0 leading-relaxed">{messageText(toast.message)}</div>
              <button
                type="button"
                onClick={() => setToast(null)}
                className={cn(
                  "shrink-0 rounded p-0.5 transition-colors",
                  toast.tone === "danger" ? "hover:bg-danger-soft text-danger" : "hover:bg-white/10 text-paper/80",
                )}
                aria-label={t("common.close")}
              >
                <X size={15} />
              </button>
            </div>
          )}
          <UnsavedEdits.Provider
            value={unsaved.includes(active) ? { discard: () => takeSaved(active, settings) } : null}
          >
            {active === "providers" && (
              <ProvidersSection
                busy={busy}
                providers={providers}
                selectedIndex={selectedProviderIndex}
                selectedProvider={selectedProvider}
                setProviders={(update) => setDraft("llmProviders", update)}
                setSelectedIndex={setSelectedProviderIndex}
                onDiscover={discoverModels}
                onSave={saveProviders}
                onDelete={deleteProvider}
              />
            )}
            {active === "roles" && (
              <RolesSection
                busy={busy}
                modelOptions={modelOptions}
                roles={roles}
                setRoles={put("llmRoleAssignments")}
                onSave={saveSection("roles", "settings.savedRoles", () => api.saveLlmRoles(roles))}
              />
            )}
            {active === "embedding" && (
              <EmbeddingSection
                busy={busy}
                embedding={embedding}
                setEmbedding={put("embedding")}
                onSave={saveSection("embedding", "settings.savedEmbedding", () => api.saveEmbedding(embedding))}
              />
            )}
            {active === "reranker" && (
              <RerankerSection
                busy={busy}
                reranker={reranker}
                setReranker={put("reranker")}
                onSave={saveSection("reranker", "settings.savedReranker", () => api.saveReranker(reranker))}
              />
            )}
            {active === "search" && (
              <SearchSection
                busy={busy}
                onlineSearch={onlineSearch}
                setOnlineSearch={put("onlineSearch")}
                contactEmail={contactEmail}
                setContactEmail={put("contactEmail")}
                journalQuality={journalQuality}
                setJournalQuality={put("journalQuality")}
                providerCatalog={settings.providerCatalog}
                onSave={saveSection("search", "settings.savedSearch", () =>
                  api.saveSearch(buildSearchBody(onlineSearch, contactEmail, journalQuality)),
                )}
              />
            )}
            {active === "retrieval" && (
              <RetrievalSection
                busy={busy}
                retrieval={retrieval}
                setRetrieval={put("retrieval")}
                onSave={saveSection("retrieval", "settings.savedRetrieval", () =>
                  api.saveRetrieval(buildRetrievalBody(retrieval)),
                )}
              />
            )}
            {active === "ingestion" && (
              <IngestionSection
                busy={busy}
                ocr={ocr}
                setOcr={put("ocr")}
                retrieval={retrieval}
                setRetrieval={put("retrieval")}
                providerCatalog={settings.providerCatalog}
                onSave={saveSection("ingestion", "settings.savedIngestion", () =>
                  api.saveIngestion(buildIngestionBody(ocr, retrieval)),
                )}
              />
            )}
            {active === "deepResearch" && (
              <DeepResearchSection
                busy={busy}
                config={deepResearch}
                setConfig={put("deepResearch")}
                onSave={saveSection("deepResearch", "settings.savedDeepResearch", () =>
                  api.saveDeepResearch(deepResearch),
                )}
              />
            )}
            {active === "zotero" && (
              <ZoteroSection
                busy={busy}
                config={zotero}
                setConfig={put("zotero")}
                onSave={saveSection("zotero", "settings.savedZotero", () => api.saveZotero(zotero))}
              />
            )}
            {active === "plugins" && (
              <PluginsSection
                canOpenLocalFolder={showMcpNav}
                externalRefreshTick={pluginRefreshTick}
                onCatalogChanged={load}
                onSuccess={showSuccess}
                onError={showError}
              />
            )}
            {active === "network" && (
              <NetworkSection
                proxy={drafts.network.proxy}
                onSaved={() => {
                  void load();
                  showSuccess({ key: "network.savedNotice" });
                }}
              />
            )}
            {active === "mcp" && <McpSection onSuccess={showSuccess} onError={showError} />}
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
            {active === "server" && !isDesktopApp() && <ServerSection onSuccess={showSuccess} />}
            {active === "health" && <HealthSection busy={busy} results={healthResults} onRun={runHealthcheck} />}
            {active === "logs" && (
              <LogsSection initialSource={requestedLogSource} onSuccess={showSuccess} onError={showError} />
            )}
            {active === "about" && (
              <AboutSection
                onOpenLogs={() => setActive("logs")}
                onSuccess={showSuccess}
                onError={showError}
              />
            )}
          </UnsavedEdits.Provider>
        </div>
      </div>
      <LeaveGuard sections={unsaved} />
    </div>
  );
}
