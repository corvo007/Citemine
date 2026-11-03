import { Activity, Check, Plus, RefreshCw, Trash2, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { messageText, type UiMessage } from "@/Lib/I18n/Message";
import { roleModelId, type LlmRoleName } from "@/Types/ModelRoles";
import { ROLE_LABEL_KEYS } from "@/Lib/ModelRoles";
import { newModelEntry } from "./Factories";
import { ModelDiscoveryDialog } from "./ModelDiscovery";
import type {
  DiscoveredModel,
  EmbeddingConfig,
  LlmModelEntry,
  LlmProviderConfig,
  LlmRoleAssignments,
  RerankerConfig,
} from "@/Lib/Api/Types";
import { CheckboxField, Field, Header, NumberField, RoleSelect, SelectField, TextAreaField } from "./Fields";

/** Outcome of probing a provider's API host with the values currently in the form (saved or not). */
export type ProviderTestResult =
  | { status: "ok"; latencyMs: number; modelCount: number }
  | { status: "error"; message: UiMessage };

export function ProvidersSection({
  busy,
  providers,
  selectedIndex,
  selectedProvider,
  setProviders,
  setSelectedIndex,
  onDiscover,
  onTest,
  testResult,
  onSave,
  onDelete,
  roles,
}: {
  busy: boolean;
  providers: LlmProviderConfig[];
  selectedIndex: number;
  selectedProvider: LlmProviderConfig | null;
  /** Role assignments decide which thinking default an unchosen model entry shows. */
  roles: LlmRoleAssignments | null;
  setProviders: (updater: (current: LlmProviderConfig[]) => LlmProviderConfig[]) => void;
  setSelectedIndex: (index: number) => void;
  /** The provider's models as listed with the form's values, or null when that failed. */
  onDiscover: (provider: LlmProviderConfig) => Promise<DiscoveredModel[] | null>;
  onTest: (provider: LlmProviderConfig, index: number) => Promise<void>;
  testResult: { index: number; result: ProviderTestResult } | null;
  onSave: () => Promise<void>;
  /** Removes the provider from the draft; the change is written by the section's Save. */
  onDelete: (index: number) => void;
}) {
  const { t } = useTranslation();
  // Deleting asks once, inline in the list row, instead of a browser confirm dialog.
  const [confirmIndex, setConfirmIndex] = useState<number | null>(null);
  // Keyboard focus is not dropped when the confirmation closes: "cancel" returns it to the row's delete
  // button, "delete" moves it to the row now in that place (or to "add service" when none is left).
  const listRef = useRef<HTMLDivElement>(null);
  const addRef = useRef<HTMLButtonElement>(null);
  const [refocus, setRefocus] = useState<{ index: number; target: "delete" | "row" } | null>(null);
  // Discovered models wait here for the user to pick which to add to the provider they were listed for.
  const [discovery, setDiscovery] = useState<{ index: number; models: DiscoveredModel[] } | null>(null);
  const discoveryProvider = discovery == null ? undefined : providers[discovery.index];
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

  return (
    <section>
      <Header title={t("settings.navProviders")} onSave={onSave} busy={busy} />
      <div className="flex flex-col gap-4 xl:flex-row">
        <div className="w-full shrink-0 xl:w-60">
          <div ref={listRef} className="overflow-hidden rounded-md border border-line">
            {providers.map((provider, index) => (
              <div
                key={`${provider.id}-${index}`}
                data-provider-row
                className={`group flex w-full items-center gap-1 border-b border-line pl-3 pr-1.5 text-sm last:border-0 ${
                  selectedIndex === index ? "bg-accent-soft text-accent-ink" : "text-ink-2 hover:bg-surface-2"
                }`}
              >
                <button
                  type="button"
                  onClick={() => setSelectedIndex(index)}
                  className="flex min-w-0 flex-1 items-center gap-2 py-2 text-left"
                >
                  <span
                    className={`h-2 w-2 shrink-0 rounded-full ${provider.enabled !== false ? "bg-ok" : "bg-line-strong"}`}
                  />
                  <span className="min-w-0 flex-1 truncate">{provider.name || t("settings.unnamed")}</span>
                  <span className="text-xs text-faint">{provider.models.length}</span>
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
            {providers.length === 0 && <div className="px-3 py-2 text-sm text-faint">{t("settings.noProviders")}</div>}
          </div>
          <button
            ref={addRef}
            type="button"
            onClick={() => {
              setProviders((current) => [
                ...current,
                {
                  id: "",
                  name: t("settings.newProvider"),
                  type: "openai",
                  apiHost: "",
                  apiKey: "",
                  enabled: true,
                  models: [],
                },
              ]);
              setSelectedIndex(providers.length);
            }}
            className="mt-2 flex w-full items-center justify-center gap-1 rounded-md border border-dashed border-line-strong py-1.5 text-xs text-muted hover:border-line-strong hover:text-ink"
          >
            <Plus size={13} />
            {t("settings.addProvider")}
          </button>
        </div>

        {selectedProvider != null && (
          <div className="min-w-0 flex-1 space-y-4">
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
            <CheckboxField
              label={t("settings.enable")}
              checked={selectedProvider.enabled !== false}
              onChange={(enabled) => updateProvider({ enabled })}
            />
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={busy || selectedProvider.apiHost.trim().length === 0}
                onClick={() => void onTest(selectedProvider, selectedIndex)}
                className="rounded-md border border-line px-2 py-1 text-xs text-ink-2 hover:bg-surface-2 disabled:cursor-not-allowed disabled:opacity-50"
              >
                <Activity size={12} className="mr-1 inline" />
                {t("settings.test")}
              </button>
              {testResult != null && testResult.index === selectedIndex && (
                <span
                  className={`min-w-0 truncate text-xs ${testResult.result.status === "ok" ? "text-ok" : "text-danger"}`}
                >
                  {testResult.result.status === "ok"
                    ? t("settings.testOk", { count: testResult.result.modelCount, ms: testResult.result.latencyMs })
                    : t("settings.testFailed", { message: messageText(testResult.result.message) })}
                </span>
              )}
            </div>
            <div>
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-medium text-ink">{t("settings.models")}</h3>
                <div className="flex items-center gap-2">
                  <button
                    ref={discoverRef}
                    type="button"
                    disabled={busy || selectedProvider.apiHost.trim().length === 0}
                    onClick={() =>
                      void onDiscover(selectedProvider).then((models) => {
                        if (models != null) setDiscovery({ index: selectedIndex, models });
                      })
                    }
                    className="rounded-md border border-line px-2 py-1 text-xs text-ink-2 hover:bg-surface-2 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <RefreshCw size={12} className="mr-1 inline" />
                    {t("settings.discover")}
                  </button>
                  <button
                    type="button"
                    onClick={() => addModels(selectedIndex, [newModelEntry(t("settings.newModel"), "")])}
                    className="rounded-md border border-line px-2 py-1 text-xs text-ink-2 hover:bg-surface-2"
                  >
                    <Plus size={12} className="mr-1 inline" />
                    {t("settings.add")}
                  </button>
                </div>
              </div>
              <div className="space-y-2">
                {selectedProvider.models.map((model, index) => (
                  // Two rows of three aligned columns: names on top, generation settings below. One row of
                  // seven left each name a few characters wide in the provider pane.
                  <div
                    key={`${model.id}-${index}`}
                    className="grid grid-cols-2 gap-x-2 gap-y-3 rounded-md border border-line p-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)_minmax(0,1fr)_28px]"
                  >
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
                    <button
                      type="button"
                      onClick={() =>
                        setProviders((current) =>
                          current.map((provider, providerIndex) =>
                            providerIndex === selectedIndex
                              ? { ...provider, models: provider.models.filter((_, modelIndex) => modelIndex !== index) }
                              : provider,
                          ),
                        )
                      }
                      aria-label={t("settings.removeModel")}
                      title={t("settings.removeModel")}
                      className="self-end justify-self-start rounded p-1.5 text-faint hover:bg-danger-soft hover:text-danger"
                    >
                      <Trash2 size={15} />
                    </button>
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
                      value={model.thinking ?? thinkingDefaultFor(model.id, roles)}
                      options={thinkingOptions(model, roles, t)}
                      onChange={(value) =>
                        updateModel(index, {
                          thinking:
                            value === "enabled" || value === "disabled" || value === "provider" ? value : undefined,
                        })
                      }
                    />
                    <p className="col-span-2 text-xs leading-5 text-faint sm:col-span-4">
                      {t(
                        selectedProvider.type === "anthropic"
                          ? "settings.anthropicGenerationDefaults"
                          : "settings.generationDefaults",
                      )}
                    </p>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}
      </div>
      {discovery != null && discoveryProvider != null && (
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

/**
 * Thinking default for an entry that has no choice yet, mirroring `resolveAllRoles` on the backend:
 * entries used only by Deep Research roles run with thinking on, everything else off.
 */
function thinkingDefaultFor(modelId: string, roles: LlmRoleAssignments | null): "enabled" | "disabled" {
  if (roles == null || modelId.length === 0) return "disabled";
  const quickSearch = [roles.planner, roles.answer, roles.summarizer];
  const deepResearch = Object.values(roles.deepResearch);
  return deepResearch.includes(modelId) && !quickSearch.includes(modelId) ? "enabled" : "disabled";
}

function thinkingOptions(
  model: LlmModelEntry,
  roles: LlmRoleAssignments | null,
  t: (key: string) => string,
): Array<{ value: string; label: string }> {
  const fallback = model.thinking == null ? thinkingDefaultFor(model.id, roles) : null;
  const suffix = (value: "enabled" | "disabled") => (fallback === value ? t("settings.thinkingDefaultSuffix") : "");
  return [
    { value: "enabled", label: `${t("settings.thinkingOn")}${suffix("enabled")}` },
    { value: "disabled", label: `${t("settings.thinkingOff")}${suffix("disabled")}` },
    { value: "provider", label: t("settings.thinkingProvider") },
  ];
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
    if (role === "planner" || role === "answer" || role === "summarizer") {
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
      optional={role === "summarizer"}
      onChange={(value) => setRole(role, value)}
    />
  );

  return (
    <section>
      <Header title={t("settings.navRoles")} description={t("settings.rolesDesc")} onSave={onSave} busy={busy} />
      <div className="max-w-2xl space-y-3">
        <div className="rounded-md border border-line">
          {(["planner", "answer", "summarizer"] as const).map(roleSelect)}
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
      <Header title={t("settings.navEmbedding")} onSave={onSave} busy={busy} />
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
      <Header title={t("settings.navReranker")} onSave={onSave} busy={busy} />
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
