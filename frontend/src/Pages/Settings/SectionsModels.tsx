import { Check, Plus, RefreshCw, Trash2, X } from "lucide-react";
import { useContext, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { roleModelId, type LlmRoleName } from "@/Types/ModelRoles";
import { ROLE_LABEL_KEYS } from "@/Lib/ModelRoles";
import { newModelEntry, providerConnectionKey } from "./Factories";
import { ModelDiscoveryDialog } from "./ModelDiscovery";
import { ModelTest } from "./ModelTest";
import { ServicesEmptyState } from "./ServicesEmptyState";
import { UnsavedEdits } from "./Fields";
import type {
  DiscoveredModel,
  EmbeddingConfig,
  LlmModelEntry,
  LlmProviderConfig,
  LlmRoleAssignments,
  RerankerConfig,
} from "@/Lib/Api/Types";
import { CheckboxField, Field, Header, NumberField, RoleSelect, SelectField, TextAreaField } from "./Fields";

export function ProvidersSection({
  busy,
  providers,
  selectedIndex,
  selectedProvider,
  setProviders,
  setSelectedIndex,
  onDiscover,
  onSave,
  onDelete,
}: {
  busy: boolean;
  providers: LlmProviderConfig[];
  selectedIndex: number;
  selectedProvider: LlmProviderConfig | null;
  setProviders: (updater: (current: LlmProviderConfig[]) => LlmProviderConfig[]) => void;
  setSelectedIndex: (index: number) => void;
  /** The provider's models as listed with the form's values, or null when that failed. */
  onDiscover: (provider: LlmProviderConfig) => Promise<DiscoveredModel[] | null>;
  onSave: () => Promise<void>;
  /** Removes the provider from the draft; the change is written by the section's Save. */
  onDelete: (index: number) => void;
}) {
  const { t } = useTranslation();
  const unsaved = useContext(UnsavedEdits);
  // Deleting asks once, inline in the list row, instead of a browser confirm dialog.
  const [confirmIndex, setConfirmIndex] = useState<number | null>(null);
  // Keyboard focus is not dropped when the confirmation closes: "cancel" returns it to the row's delete
  // button, "delete" moves it to the row now in that place (or to "add service" when none is left).
  const listRef = useRef<HTMLDivElement>(null);
  const addRef = useRef<HTMLButtonElement>(null);
  const [refocus, setRefocus] = useState<{ index: number; target: "delete" | "row" } | null>(null);
  // Discovered models wait here for the user to pick which to add to the provider they were listed for.
  const [discovery, setDiscovery] = useState<{ index: number; connection: string; models: DiscoveredModel[] } | null>(
    null,
  );
  const discoveryProvider = discovery == null ? undefined : providers[discovery.index];
  const selection = useRef({ providers, selectedIndex });
  selection.current = { providers, selectedIndex };
  // Closing the picker returns focus to "Discover", which lost it while disabled during the listing.
  const discoverRef = useRef<HTMLButtonElement>(null);
  const discoveryShown = useRef(false);
  useEffect(() => {
    if (discovery != null) discoveryShown.current = true;
    else if (discoveryShown.current) {
      discoveryShown.current = false;
      discoverRef.current?.focus();
    }
  }, [discovery]);
  useEffect(() => {
    if (refocus == null) return;
    const rows = listRef.current?.querySelectorAll<HTMLElement>("[data-provider-row]");
    const row = rows?.[Math.min(refocus.index, rows.length - 1)];
    const target = row?.querySelector<HTMLElement>(refocus.target === "delete" ? "[data-delete]" : "button");
    (target ?? addRef.current)?.focus();
    setRefocus(null);
  }, [refocus]);
  const addProvider = () => {
    setProviders((current) => [
      ...current,
      { id: "", name: t("settings.newProvider"), type: "openai", apiHost: "", apiKey: "", enabled: true, models: [] },
    ]);
    setSelectedIndex(providers.length);
  };
  const updateProvider = (patch: Partial<LlmProviderConfig>) => {
    setProviders((current) =>
      current.map((provider, index) => (index === selectedIndex ? { ...provider, ...patch } : provider)),
    );
  };
  const addModels = (providerIndex: number, entries: LlmModelEntry[]) => {
    setProviders((current) =>
      current.map((provider, index) =>
        index === providerIndex ? { ...provider, models: [...provider.models, ...entries] } : provider,
      ),
    );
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

  if (providers.length === 0) {
    return (
      <section>
        <Header
          title={t("settings.navProviders")}
          description={t("settings.providersDesc")}
          onSave={unsaved != null ? onSave : undefined}
          busy={busy}
        />
        <ServicesEmptyState busy={busy} onAdd={addProvider} buttonRef={addRef} />
      </section>
    );
  }

  return (
    <section>
      <Header
        title={t("settings.navProviders")}
        description={t("settings.providersDesc")}
        onSave={onSave}
        busy={busy}
      />
      <div className="flex flex-col gap-5 md:flex-row md:items-start">
        <div className="w-full shrink-0 md:w-56">
          <div ref={listRef} className="overflow-hidden rounded-lg border border-line bg-surface">
            {providers.map((provider, index) => (
              <div
                key={`${provider.id}-${index}`}
                data-provider-row
                className={`group flex w-full items-center gap-1 border-b border-line pl-3 pr-1.5 text-sm last:border-0 ${
                  selectedIndex === index
                    ? "bg-accent-soft font-medium text-accent-ink"
                    : "text-ink-2 hover:bg-surface-2"
                }`}
              >
                <button
                  type="button"
                  onClick={() => setSelectedIndex(index)}
                  className="flex min-w-0 flex-1 items-center gap-2 py-2.5 text-left"
                >
                  <span
                    className={`h-2 w-2 shrink-0 rounded-full ${provider.enabled !== false ? "bg-ok" : "bg-line-strong"}`}
                  />
                  <span className="min-w-0 flex-1 truncate">{provider.name || t("settings.unnamed")}</span>
                  <span className="font-mono text-xs text-faint">{provider.models.length}</span>
                </button>
                {confirmIndex === index ? (
                  <span className="flex shrink-0 items-center gap-0.5">
                    <button
                      type="button"
                      title={t("settings.deleteProvider")}
                      aria-label={t("settings.deleteProvider")}
                      onClick={() => {
                        setConfirmIndex(null);
                        onDelete(index);
                        setRefocus({ index, target: "row" });
                      }}
                      className="rounded p-1 text-danger hover:bg-danger-soft"
                    >
                      <Check size={13} />
                    </button>
                    <button
                      type="button"
                      autoFocus
                      title={t("common.cancel")}
                      aria-label={t("common.cancel")}
                      onClick={() => {
                        setConfirmIndex(null);
                        setRefocus({ index, target: "delete" });
                      }}
                      className="rounded p-1 text-muted hover:bg-surface-2"
                    >
                      <X size={13} />
                    </button>
                  </span>
                ) : (
                  <button
                    type="button"
                    data-delete
                    disabled={busy}
                    title={t("settings.deleteProvider")}
                    aria-label={t("settings.deleteProvider")}
                    onClick={() => setConfirmIndex(index)}
                    className="shrink-0 rounded p-1 text-faint opacity-0 transition-opacity hover:bg-danger-soft hover:text-danger focus-visible:opacity-100 group-hover:opacity-100 disabled:cursor-not-allowed"
                  >
                    <Trash2 size={13} />
                  </button>
                )}
              </div>
            ))}
          </div>
          <button
            ref={addRef}
            type="button"
            onClick={addProvider}
            className="mt-2 flex h-8 w-full items-center justify-center gap-1 rounded-md border border-dashed border-line-strong text-xs font-medium text-muted transition-colors hover:border-line-strong hover:bg-surface-2 hover:text-ink"
          >
            <Plus size={13} />
            {t("settings.addProvider")}
          </button>
        </div>

        {selectedProvider != null && (
          <div className="min-w-0 flex-1 space-y-5">
            <div className="rounded-xl border border-line bg-paper/50 p-4">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <Field
                  label={t("settings.name")}
                  value={selectedProvider.name}
                  onChange={(value) => updateProvider({ name: value })}
                />
                <SelectField
                  label={t("settings.type")}
                  value={selectedProvider.type}
                  options={[
                    { value: "openai", label: t("settings.typeOpenai") },
                    { value: "anthropic", label: "Anthropic" },
                    { value: "gemini", label: "Gemini" },
                  ]}
                  onChange={(value) => updateProvider({ type: value as LlmProviderConfig["type"] })}
                />
                <Field
                  label="API Host"
                  value={selectedProvider.apiHost}
                  placeholder="https://api.openai.com/v1"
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
              <div className="mt-4 flex flex-wrap items-start justify-between gap-4 border-t border-line pt-3.5">
                <CheckboxField
                  label={t("settings.enable")}
                  checked={selectedProvider.enabled !== false}
                  onChange={(enabled) => updateProvider({ enabled })}
                />
                <ModelTest key={`${selectedProvider.id}-${selectedIndex}`} provider={selectedProvider} busy={busy} />
              </div>
            </div>
            <div>
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-semibold text-ink">{t("settings.models")}</h3>
                  <p className="mt-0.5 text-xs text-muted">
                    {t(
                      selectedProvider.type === "anthropic"
                        ? "settings.anthropicGenerationDefaults"
                        : "settings.generationDefaults",
                    )}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    ref={discoverRef}
                    type="button"
                    disabled={busy || selectedProvider.apiHost.trim().length === 0}
                    onClick={() =>
                      void onDiscover(selectedProvider).then((models) => {
                        const current = selection.current.providers[selectedIndex];
                        const connection = providerConnectionKey(selectedProvider);
                        if (
                          models != null &&
                          selection.current.selectedIndex === selectedIndex &&
                          current != null &&
                          providerConnectionKey(current) === connection
                        ) {
                          setDiscovery({ index: selectedIndex, connection, models });
                        }
                      })
                    }
                    className="inline-flex h-8 items-center gap-1.5 rounded-md border border-line bg-surface px-2.5 text-xs font-medium text-ink-2 transition-colors hover:border-line-strong hover:bg-surface-2 hover:text-ink disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <RefreshCw size={12} />
                    {t("settings.discover")}
                  </button>
                  <button
                    type="button"
                    onClick={() => addModels(selectedIndex, [newModelEntry(t("settings.newModel"), "")])}
                    className="inline-flex h-8 items-center gap-1.5 rounded-md border border-line bg-surface px-2.5 text-xs font-medium text-ink-2 transition-colors hover:border-line-strong hover:bg-surface-2 hover:text-ink"
                  >
                    <Plus size={12} />
                    {t("settings.add")}
                  </button>
                </div>
              </div>
              <div className="space-y-3">
                {selectedProvider.models.map((model, index) => (
                  // Card header holds the model badge and delete button; the 6 fields sit in a symmetric 3x2 grid.
                  <div
                    key={`${model.id}-${index}`}
                    className="rounded-xl border border-line bg-surface p-3.5 shadow-card"
                  >
                    <div className="mb-2.5 flex items-center justify-between gap-2 border-b border-line/70 pb-2">
                      <div className="flex min-w-0 items-center gap-2">
                        <span className="inline-flex h-5 min-w-5 shrink-0 items-center justify-center rounded bg-surface-2 px-1.5 font-mono text-[11px] font-medium text-muted">
                          #{index + 1}
                        </span>
                        <span className="truncate text-xs font-semibold text-ink">
                          {model.name || model.model || t("settings.newModel")}
                        </span>
                        {model.model.trim().length > 0 && model.name !== model.model && (
                          <span className="hidden truncate font-mono text-[11px] text-faint sm:inline">
                            {model.model}
                          </span>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          setProviders((current) =>
                            current.map((provider, providerIndex) =>
                              providerIndex === selectedIndex
                                ? {
                                    ...provider,
                                    models: provider.models.filter((_, modelIndex) => modelIndex !== index),
                                  }
                                : provider,
                            ),
                          )
                        }
                        aria-label={t("settings.removeModel")}
                        title={t("settings.removeModel")}
                        className="shrink-0 rounded-md p-1 text-faint transition-colors hover:bg-danger-soft hover:text-danger"
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                      <Field
                        label={t("settings.name")}
                        value={model.name}
                        onChange={(value) => updateModel(index, { name: value })}
                      />
                      <Field
                        label={t("settings.modelId")}
                        value={model.model}
                        onChange={(value) => updateModel(index, { model: value })}
                      />
                      {/* Context window and pricing are looked up by this name; a relay's alias needs the real one. */}
                      <Field
                        label={t("settings.baseModel")}
                        value={model.baseModel ?? ""}
                        placeholder={model.model}
                        title={t("settings.baseModelHint")}
                        onChange={(value) =>
                          updateModel(index, { baseModel: value.trim().length > 0 ? value : undefined })
                        }
                      />
                      <NumberField
                        optional
                        label={t("settings.maxTokens")}
                        placeholder={t("settings.thinkingProvider")}
                        value={model.maxTokens}
                        onChange={(value) => updateModel(index, { maxTokens: value })}
                      />
                      <NumberField
                        optional
                        label={t("settings.temperature")}
                        placeholder={t("settings.thinkingProvider")}
                        value={model.temperature}
                        step="0.1"
                        onChange={(value) => updateModel(index, { temperature: value })}
                      />
                      <SelectField
                        label={t("settings.thinking")}
                        value={model.thinking ?? "provider"}
                        options={[
                          { value: "provider", label: t("settings.thinkingProvider") },
                          { value: "enabled", label: t("settings.thinkingOn") },
                          { value: "disabled", label: t("settings.thinkingOff") },
                        ]}
                        onChange={(value) =>
                          updateModel(index, {
                            thinking:
                              value === "enabled" || value === "disabled" || value === "provider" ? value : undefined,
                          })
                        }
                      />
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}
      </div>
      {discovery != null &&
        discoveryProvider != null &&
        providerConnectionKey(discoveryProvider) === discovery.connection && (
          <ModelDiscoveryDialog
            providerName={discoveryProvider.name || t("settings.unnamed")}
            discovered={discovery.models}
            existing={new Set(discoveryProvider.models.map((model) => model.model))}
            onAdd={(picked) => {
              addModels(
                discovery.index,
                picked.map((model) => newModelEntry(model.name, model.id)),
              );
              setDiscovery(null);
            }}
            onClose={() => setDiscovery(null)}
          />
        )}
    </section>
  );
}

export function RolesSection({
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
  const { t } = useTranslation();
  // What is chosen is what is saved: an empty choice stays empty, it does not follow another role.
  const setRole = (role: LlmRoleName, value: string) => {
    if (role === "planner" || role === "answer" || role === "judge" || role === "summarizer") {
      setRoles({ ...roles, [role]: value });
      return;
    }
    setRoles({ ...roles, deepResearch: { ...roles.deepResearch, [role]: value } });
  };
  const roleSelect = (role: LlmRoleName) => (
    <RoleSelect
      key={role}
      label={t(ROLE_LABEL_KEYS[role])}
      value={roleModelId(roles, role)}
      options={modelOptions}
      optional={role === "judge" || role === "summarizer"}
      hint={
        role === "judge"
          ? t("settings.roleJudgeHint")
          : role === "summarizer"
            ? t("settings.roleSummarizerHint")
            : undefined
      }
      onChange={(value) => setRole(role, value)}
    />
  );

  return (
    <section>
      <Header title={t("settings.navRoles")} description={t("settings.rolesDesc")} onSave={onSave} busy={busy} />
      <div className="max-w-3xl space-y-3">
        <div className="rounded-md border border-line">
          {(["planner", "answer", "judge", "summarizer"] as const).map(roleSelect)}
        </div>
        <div className="rounded-md border border-line">
          {(["coordinator", "researcher", "evaluator", "writer"] as const).map(roleSelect)}
        </div>
      </div>
    </section>
  );
}

export function EmbeddingSection({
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
  const { t } = useTranslation();
  return (
    <section>
      <Header
        title={t("settings.navEmbedding")}
        description={t("settings.embeddingDesc")}
        onSave={onSave}
        busy={busy}
      />
      <div className="grid max-w-3xl grid-cols-1 gap-3 sm:grid-cols-2">
        <SelectField
          label={t("settings.provider")}
          value={embedding.provider}
          options={["siliconflow", "openai", "vllm"].map((value) => ({ value, label: value }))}
          onChange={(value) => setEmbedding({ ...embedding, provider: value as EmbeddingConfig["provider"] })}
        />
        <Field
          label={t("settings.model")}
          value={embedding.model}
          onChange={(value) => setEmbedding({ ...embedding, model: value })}
        />
        <Field
          label="Base URL"
          value={embedding.baseUrl}
          onChange={(value) => setEmbedding({ ...embedding, baseUrl: value })}
          className="sm:col-span-2"
        />
        <Field
          label="API Key"
          type="password"
          value={embedding.apiKey}
          onChange={(value) => setEmbedding({ ...embedding, apiKey: value })}
          className="sm:col-span-2"
        />
        <NumberField
          label={t("settings.dimensions")}
          value={embedding.dimensions}
          onChange={(value) => setEmbedding({ ...embedding, dimensions: value })}
        />
        <NumberField
          label={t("settings.maxInputChars")}
          value={embedding.maxInputChars}
          onChange={(value) => setEmbedding({ ...embedding, maxInputChars: value })}
        />
        <NumberField
          label={t("settings.timeoutMs")}
          value={embedding.timeoutMs}
          onChange={(value) => setEmbedding({ ...embedding, timeoutMs: value })}
        />
        <NumberField
          label={t("settings.batchSize")}
          value={embedding.batchSize ?? 64}
          onChange={(value) => setEmbedding({ ...embedding, batchSize: value })}
        />
        <NumberField
          label={t("settings.concurrency")}
          value={embedding.concurrency ?? 1}
          onChange={(value) => setEmbedding({ ...embedding, concurrency: value })}
        />
      </div>
    </section>
  );
}

export function RerankerSection({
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
  const { t } = useTranslation();
  return (
    <section>
      <Header title={t("settings.navReranker")} description={t("settings.rerankerDesc")} onSave={onSave} busy={busy} />
      <div className="grid max-w-3xl grid-cols-1 gap-3 sm:grid-cols-2">
        <SelectField
          label={t("settings.provider")}
          value={reranker.provider}
          options={["siliconflow", "openai", "vllm"].map((value) => ({ value, label: value }))}
          onChange={(value) => setReranker({ ...reranker, provider: value as RerankerConfig["provider"] })}
        />
        <Field
          label={t("settings.model")}
          value={reranker.model}
          onChange={(value) => setReranker({ ...reranker, model: value })}
        />
        <Field
          label="Base URL"
          value={reranker.baseUrl}
          onChange={(value) => setReranker({ ...reranker, baseUrl: value })}
          className="sm:col-span-2"
        />
        <Field
          label="API Key"
          type="password"
          value={reranker.apiKey}
          onChange={(value) => setReranker({ ...reranker, apiKey: value })}
          className="sm:col-span-2"
        />
        <NumberField
          label={t("settings.topN")}
          value={reranker.topN}
          onChange={(value) => setReranker({ ...reranker, topN: value })}
        />
        <NumberField
          label={t("settings.maxInputChars")}
          value={reranker.maxInputChars}
          onChange={(value) => setReranker({ ...reranker, maxInputChars: value })}
        />
        <NumberField
          label={t("settings.timeoutMs")}
          value={reranker.timeoutMs}
          onChange={(value) => setReranker({ ...reranker, timeoutMs: value })}
        />
        <TextAreaField
          label={t("settings.instruction")}
          value={reranker.instruction ?? ""}
          onChange={(value) => setReranker({ ...reranker, instruction: value })}
          className="sm:col-span-2"
        />
      </div>
    </section>
  );
}
