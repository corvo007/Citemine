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
  ScanText,
  ScrollText,
  Search,
  Server,
  SlidersHorizontal,
  X,
} from "lucide-react";
import { Button, cn } from "@/Components/Ui";
import { hasUnsavedEdits, storedSettingsOf, takeSavedSection } from "@/Features/Settings/Drafts";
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
  network: Globe,
  mcp: Plug,
  server: Server,
  health: Activity,
  logs: ScrollText,
  about: Info,
};

function settingsNavGroups(showMcp: boolean): Array<{ labelKey: string; items: SettingsSection[] }> {
  const systemItems: SettingsSection[] = [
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
  // The open section is the URL's `?section=`, so it can be linked to (from a notice that needs a
  // setting), reloaded and shared; switching sections replaces it rather than adding history.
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
  const showSuccess = (msg: UiMessage) => setToast({ message: msg, tone: "success" });
  const showError = (msg: UiMessage) => setToast({ message: msg, tone: "danger" });
  const [healthResults, setHealthResults] = useState<HealthResult[]>([]);
  const [showMcpNav, setShowMcpNav] = useState(true);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (settings == null && !loading) void load();
  }, [load, loading, settings]);

  // Each section edits a draft of the saved settings. The drafts are taken once; after that a save
  // takes back only the section it wrote, so unsaved edits in the other sections survive it. A
  // preset replaces every setting, so applying one takes all drafts again.
  const keepProviderSelected = (count: number) =>
    setSelectedProviderIndex((index) => Math.min(index, Math.max(count - 1, 0)));
  const takeDrafts = useCallback((from: SettingsResponse) => {
    setDrafts(storedSettingsOf(from));
    keepProviderSelected(from.llmProviders.length);
  }, []);
  const draftsTaken = useRef(false);
  // One section changes its own part of the drafts.
  const setDraft = useCallback(
    <K extends keyof StoredSettings>(key: K, next: (current: StoredSettings[K]) => StoredSettings[K]) =>
      setDrafts((current) => (current == null ? current : { ...current, [key]: next(current[key]) })),
    [],
  );
  // Takes one section back from the saved settings — after its save (what the server stored), or to
  // discard its edits — and leaves the other sections' edits as they are.
  const takeSaved = (section: SettingsSection, saved: SettingsResponse) => {
    setDrafts((current) => (current == null ? current : takeSavedSection(current, section, saved)));
    if (section === "providers") keepProviderSelected(saved.llmProviders.length);
  };

  useEffect(() => {
    if (settings == null || draftsTaken.current) return;
    draftsTaken.current = true;
    takeDrafts(settings);
  }, [settings, takeDrafts]);

  useEffect(() => {
    if (settings == null) return;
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
  }, [settings]);

  // Save/apply outcomes show as a transient toast instead of a banner that sits above the form.
  useEffect(() => {
    if (toast == null) return;
    const timeout = toast.tone === "danger" ? 8000 : 4000;
    const timer = window.setTimeout(() => setToast(null), timeout);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const providers = useMemo(() => drafts?.llmProviders ?? [], [drafts]);
  // A disabled service's models stay choosable but say so: a run refuses a required role on one.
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

  // Removing a provider also clears the role assignments that pointed at its models, so the
  // roles section does not keep offering entries that no longer exist.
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
  // The sections whose Save would change the saved settings, in the order the navigation lists them.
  const unsaved = navGroups.flatMap((group) => group.items).filter((section) =>
    hasUnsavedEdits(section, drafts, settings),
  );

  // A section's setter replaces its part of the drafts.
  const put =
    <K extends keyof StoredSettings>(key: K) =>
    (value: StoredSettings[K]) =>
      setDraft(key, () => value);

  // After a section's save, the saved settings are reloaded and the section takes what was stored.
  const reloadSaved = async (section: SettingsSection) => {
    await load();
    const { settings: saved, error: loadError } = useSettingsStore.getState();
    if (saved != null && loadError == null) takeSaved(section, saved);
  };

  const saveProviders = async () => {
    // Validate client-side so one bad row doesn't 422 the whole batch with a cryptic error.
    const missingModel = providers.some((provider) => provider.models.some((model) => model.model.trim().length === 0));
    // The backend validates apiHost on ALL providers — require an http(s) address.
    const invalidHost = providers.some((provider) => !isHttpUrl(provider.apiHost));
    if (missingModel || invalidHost) {
      showError({ key: "settings.saveFailValidation" });
      return;
    }
    await runAction({ key: "settings.savedProviders" }, async () => {
      const saved = await api.saveLlmProviders(providers);
      // The save unsets roles on removed models; the roles draft follows without losing its own edits.
      setDraft("llmRoleAssignments", (current) => keepOfferedModels(current, saved));
      await reloadSaved("providers");
    });
  };

  const saveZotero = async () => {
    await runAction({ key: "settings.savedZotero" }, async () => {
      await api.saveZotero(zotero);
      await reloadSaved("zotero");
    });
  };

  // Lists the provider's models with the form's current values and changes nothing: the providers
  // section asks which of them to add. Null when the listing failed (the reason is shown).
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

  const saveRoles = async () => {
    await runAction({ key: "settings.savedRoles" }, async () => {
      await api.saveLlmRoles(roles);
      await reloadSaved("roles");
    });
  };

  const saveEmbedding = async () => {
    await runAction({ key: "settings.savedEmbedding" }, async () => {
      await api.saveEmbedding(embedding);
      await reloadSaved("embedding");
    });
  };

  const saveReranker = async () => {
    await runAction({ key: "settings.savedReranker" }, async () => {
      await api.saveReranker(reranker);
      await reloadSaved("reranker");
    });
  };

  const saveSearch = async () => {
    await runAction({ key: "settings.savedSearch" }, async () => {
      await api.saveSearch(buildSearchBody(onlineSearch, contactEmail, journalQuality));
      await reloadSaved("search");
    });
  };

  const saveRetrieval = async () => {
    await runAction({ key: "settings.savedRetrieval" }, async () => {
      await api.saveRetrieval(buildRetrievalBody(retrieval));
      await reloadSaved("retrieval");
    });
  };

  const saveIngestion = async () => {
    await runAction({ key: "settings.savedIngestion" }, async () => {
      await api.saveIngestion(buildIngestionBody(ocr, retrieval));
      await reloadSaved("ingestion");
    });
  };

  const saveDeepResearch = async () => {
    await runAction({ key: "settings.savedDeepResearch" }, async () => {
      await api.saveDeepResearch(deepResearch);
      await reloadSaved("deepResearch");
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
      showError({ key: "settings.presetsLoadFailed", values: { message: readError(err) } });
    }
  }

  const savePreset = async () => {
    const name = presetName.trim();
    if (name.length === 0) {
      showError({ key: "settings.enterPresetName" });
      return;
    }
    if (!presetNameSchema.safeParse(name).success) {
      showError({ key: "settings.invalidPresetName" });
      return;
    }
    await runAction({ key: "settings.presetSaved" }, async () => {
      // A preset is a snapshot of the saved settings: unsaved edits in the sections are not part of it.
      await api.savePreset(name, storedSettingsOf(settings));
      await refreshPresets();
    });
  };

  const applyPreset = async () => {
    const name = presetName.trim();
    if (name.length === 0) {
      showError({ key: "settings.selectPresetFirst" });
      return;
    }
    await runAction({ key: "settings.presetApplied" }, async () => {
      const preset = await api.getPreset(name);
      await api.applyPreset(name, preset, keepCredentials);
      await load();
      const applied = useSettingsStore.getState().settings;
      if (applied != null) takeDrafts(applied);
      await refreshPresets();
      // An older preset may leave required roles without a usable model; say so now, not at the next run.
      const missing = applied == null ? [] : rolesWithoutUsableModel(applied.llmProviders, applied.llmRoleAssignments);
      if (missing.length === 0) return undefined;
      const roleNames = missing.map((role) => t(ROLE_LABEL_KEYS[role])).join(t("settings.roleSeparator"));
      return { key: "settings.presetAppliedRolesMissing", values: { roles: roleNames } };
    });
  };

  const deletePreset = async () => {
    const name = presetName.trim();
    if (name.length === 0) {
      showError({ key: "settings.selectPresetFirst" });
      return;
    }
    await runAction({ key: "settings.presetDeleted" }, async () => {
      await api.deletePreset(name);
      setPresetName("");
      await refreshPresets();
    });
  };

  /** Runs a save or preset action; the action may return a message to show instead of `success`. */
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
                onSave={saveRoles}
              />
            )}
            {active === "embedding" && (
              <EmbeddingSection
                busy={busy}
                embedding={embedding}
                setEmbedding={put("embedding")}
                onSave={saveEmbedding}
              />
            )}
            {active === "reranker" && (
              <RerankerSection busy={busy} reranker={reranker} setReranker={put("reranker")} onSave={saveReranker} />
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
                onSave={saveSearch}
              />
            )}
            {active === "retrieval" && (
              <RetrievalSection
                busy={busy}
                retrieval={retrieval}
                setRetrieval={put("retrieval")}
                onSave={saveRetrieval}
              />
            )}
            {active === "ingestion" && (
              <IngestionSection
                busy={busy}
                ocr={ocr}
                setOcr={put("ocr")}
                retrieval={retrieval}
                setRetrieval={put("retrieval")}
                onSave={saveIngestion}
              />
            )}
            {active === "deepResearch" && (
              <DeepResearchSection
                busy={busy}
                config={deepResearch}
                setConfig={put("deepResearch")}
                onSave={saveDeepResearch}
              />
            )}
            {active === "zotero" && (
              <ZoteroSection busy={busy} config={zotero} setConfig={put("zotero")} onSave={saveZotero} />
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
