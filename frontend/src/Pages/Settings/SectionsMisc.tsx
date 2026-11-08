import { Activity, Play, RefreshCw, Save, Trash2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import type {
  DeepResearchConfig,
  HealthReason,
  HealthResult,
  JournalQualityConfig,
  RetrievalConfig,
} from "@/Lib/Api/Types";
import { EmptyState } from "@/Components/Ui";
import { ActionButton, CheckboxField, Field, Header, NumberField, SectionBlock, SelectField } from "./Fields";

const HEALTH_STATUS_KEYS: Record<HealthResult["status"], string> = {
  ok: "settings.healthOk",
  error: "settings.healthError",
  skipped: "settings.healthSkipped",
};

const HEALTH_REASON_KEYS: Record<HealthReason, string> = {
  no_probe: "settings.healthNoProbe",
  missing_base_url: "settings.healthMissingBaseUrl",
  not_probed: "settings.healthNotProbed",
  no_match: "settings.healthNoMatch",
};

export function RetrievalSection({
  busy,
  retrieval,
  setRetrieval,
  onSave,
}: {
  busy: boolean;
  retrieval: RetrievalConfig;
  setRetrieval: (config: RetrievalConfig) => void;
  onSave: () => Promise<void>;
}) {
  const { t } = useTranslation();
  return (
    <section>
      <Header
        title={t("settings.navRetrieval")}
        description={t("settings.retrievalDesc")}
        onSave={onSave}
        busy={busy}
      />
      <div className="grid max-w-3xl grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
        <NumberField
          label={t("settings.ftsWeight")}
          value={retrieval.ftsWeight}
          step="0.1"
          onChange={(ftsWeight) => setRetrieval({ ...retrieval, ftsWeight })}
        />
        <NumberField
          label={t("settings.annWeight")}
          value={retrieval.annWeight}
          step="0.1"
          onChange={(annWeight) => setRetrieval({ ...retrieval, annWeight })}
        />
        <NumberField label="RRF K" value={retrieval.rrfK} onChange={(rrfK) => setRetrieval({ ...retrieval, rrfK })} />
        <NumberField
          label={t("settings.maxCandidates")}
          value={retrieval.maxCandidates}
          onChange={(maxCandidates) => setRetrieval({ ...retrieval, maxCandidates })}
        />
        <NumberField
          label={t("settings.minRerankScore")}
          value={retrieval.minRerankScore}
          step="0.01"
          onChange={(minRerankScore) => setRetrieval({ ...retrieval, minRerankScore })}
        />
        <NumberField
          label={t("settings.answerPassages")}
          hint={t("settings.answerPassagesHint")}
          value={retrieval.answerPassages}
          onChange={(answerPassages) => setRetrieval({ ...retrieval, answerPassages })}
        />
        <NumberField
          label={t("settings.judgeConcurrency")}
          hint={t("settings.judgeConcurrencyHint")}
          value={retrieval.judgeConcurrency}
          onChange={(judgeConcurrency) => setRetrieval({ ...retrieval, judgeConcurrency })}
        />
      </div>
    </section>
  );
}

/** Journal impact-factor tiers and EasyScholar lookups, attached to online search candidates. */
export function JournalQualityBlock({
  journalQuality,
  setJournalQuality,
}: {
  journalQuality: JournalQualityConfig;
  setJournalQuality: (config: JournalQualityConfig) => void;
}) {
  const { t } = useTranslation();
  const easyScholar = journalQuality.easyScholar ?? { enabled: false, secretKey: "" };
  const setTier = (patch: Partial<JournalQualityConfig["tierThresholds"]>) =>
    setJournalQuality({ ...journalQuality, tierThresholds: { ...journalQuality.tierThresholds, ...patch } });
  return (
    <SectionBlock title={t("settings.journalQuality")}>
      <div className="space-y-3">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <NumberField
            label={t("settings.cacheTtlDays")}
            value={journalQuality.cacheTtlDays}
            onChange={(cacheTtlDays) => setJournalQuality({ ...journalQuality, cacheTtlDays })}
          />
          <NumberField
            label={t("settings.tierMinIf", { tier: 1 })}
            value={journalQuality.tierThresholds.tier1MinIf}
            step="0.1"
            onChange={(tier1MinIf) => setTier({ tier1MinIf })}
          />
          <NumberField
            label={t("settings.tierMinIf", { tier: 2 })}
            value={journalQuality.tierThresholds.tier2MinIf}
            step="0.1"
            onChange={(tier2MinIf) => setTier({ tier2MinIf })}
          />
          <NumberField
            label={t("settings.tierMinIf", { tier: 3 })}
            value={journalQuality.tierThresholds.tier3MinIf}
            step="0.1"
            onChange={(tier3MinIf) => setTier({ tier3MinIf })}
          />
        </div>
        <div className="rounded-lg border border-line bg-surface p-3">
          <div className="mb-2.5 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className={`h-2 w-2 rounded-full ${easyScholar.enabled ? "bg-ok" : "bg-line-strong"}`} />
              <span className="text-sm font-medium text-ink">EasyScholar</span>
            </div>
            <CheckboxField
              label={t("settings.enable")}
              checked={easyScholar.enabled}
              onChange={(enabled) => setJournalQuality({ ...journalQuality, easyScholar: { ...easyScholar, enabled } })}
              compact
            />
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field
              label={t("settings.easyScholarSecret")}
              type="password"
              value={easyScholar.secretKey}
              onChange={(secretKey) =>
                setJournalQuality({ ...journalQuality, easyScholar: { ...easyScholar, secretKey } })
              }
            />
          </div>
        </div>
      </div>
    </SectionBlock>
  );
}

export function DeepResearchSection({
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
  const { t } = useTranslation();
  return (
    <section>
      <Header
        title={t("settings.navDeepResearch")}
        description={t("settings.deepResearchDesc")}
        onSave={onSave}
        busy={busy}
      />
      <div className="grid max-w-3xl grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
        <NumberField
          label={t("settings.maxRounds")}
          value={config.maxRounds}
          onChange={(maxRounds) => setConfig({ ...config, maxRounds })}
        />
        <NumberField
          label={t("settings.maxStepsPerAgent")}
          value={config.maxStepsPerAgent}
          onChange={(maxStepsPerAgent) => setConfig({ ...config, maxStepsPerAgent })}
        />
        <NumberField
          label={t("settings.coordinatorSteps")}
          value={config.maxCoordinatorSteps}
          onChange={(maxCoordinatorSteps) => setConfig({ ...config, maxCoordinatorSteps })}
        />
        <NumberField
          label={t("settings.writerSteps")}
          value={config.maxWriterSteps}
          onChange={(maxWriterSteps) => setConfig({ ...config, maxWriterSteps })}
        />
        <NumberField
          label={t("settings.evaluatorSteps")}
          value={config.maxEvaluatorSteps}
          onChange={(maxEvaluatorSteps) => setConfig({ ...config, maxEvaluatorSteps })}
        />
        <NumberField
          label={t("settings.reviewerSteps")}
          value={config.maxReviewerSteps}
          onChange={(maxReviewerSteps) => setConfig({ ...config, maxReviewerSteps })}
        />
        <NumberField
          label={t("settings.parallelAgents")}
          value={config.maxParallelAgents}
          onChange={(maxParallelAgents) => setConfig({ ...config, maxParallelAgents })}
        />
      </div>
    </section>
  );
}

export function PresetsSection({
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
  const { t } = useTranslation();
  return (
    <section>
      <Header
        title={t("settings.presetsTitle")}
        description={t("settings.presetsDesc")}
        onSave={onRefresh}
        busy={busy}
        saveLabel={t("settings.refresh")}
        icon={RefreshCw}
        variant="secondary"
      />
      <div className="max-w-3xl space-y-4">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
          <SelectField
            label={t("settings.existingPreset")}
            value={presets.includes(presetName) ? presetName : ""}
            options={[
              { value: "", label: t("settings.selectPreset") },
              ...presets.map((name) => ({ value: name, label: name })),
            ]}
            onChange={setPresetName}
          />
          <Field label={t("settings.presetName")} value={presetName} onChange={setPresetName} />
        </div>
        <CheckboxField label={t("settings.keepCredentials")} checked={keepCredentials} onChange={setKeepCredentials} />
        <div className="flex flex-wrap gap-2">
          <ActionButton label={t("settings.saveCurrent")} icon={Save} busy={busy} onClick={onSave} />
          <ActionButton label={t("settings.apply")} icon={RefreshCw} busy={busy} onClick={onApply} />
          <ActionButton label={t("settings.delete")} icon={Trash2} busy={busy} onClick={onDelete} tone="danger" />
        </div>
      </div>
    </section>
  );
}

export function HealthSection({
  busy,
  results,
  onRun,
}: {
  busy: boolean;
  results: HealthResult[];
  onRun: () => Promise<void>;
}) {
  const { t } = useTranslation();
  return (
    <section>
      <Header
        title={t("settings.navHealth")}
        description={t("settings.healthDesc")}
        onSave={onRun}
        busy={busy}
        saveLabel={t("settings.run")}
        icon={Play}
      />
      {results.length === 0 && (
        <EmptyState
          icon={Activity}
          title={t("settings.noResults")}
          description={t("settings.healthEmptyDesc")}
          className="mt-12"
        />
      )}
      <div className={results.length === 0 ? "hidden" : "max-w-3xl overflow-hidden rounded-md border border-line"}>
        {results.map((result) => (
          <div
            key={result.service}
            className="flex items-center gap-3 border-b border-line px-4 py-3 text-sm last:border-0"
          >
            <span
              className={`h-2 w-2 rounded-full ${
                result.status === "ok" ? "bg-ok" : result.status === "skipped" ? "bg-line-strong" : "bg-danger"
              }`}
            />
            <span className="min-w-0 flex-1 truncate text-ink-2">{result.service}</span>
            <span className="text-xs text-faint">
              {result.latencyMs != null ? `${result.latencyMs}ms` : t(HEALTH_STATUS_KEYS[result.status])}
            </span>
            {(result.reason != null || result.error != null) && (
              <span className={`max-w-xs truncate text-xs ${result.status === "error" ? "text-danger" : "text-muted"}`}>
                {result.reason != null ? t(HEALTH_REASON_KEYS[result.reason]) : result.error}
              </span>
            )}
          </div>
        ))}
      </div>
    </section>
  );
}
