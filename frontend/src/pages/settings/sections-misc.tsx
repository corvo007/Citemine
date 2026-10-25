import { RefreshCw, Save, Trash2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { DeepResearchConfig, HealthResult, JournalQualityConfig, RetrievalConfig } from "@/types/api";
import { ActionButton, CheckboxField, Field, Header, NumberField, SectionBlock, SelectField } from "./fields";

export function RetrievalSection({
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
  const { t } = useTranslation();
  const easyScholar = journalQuality.easyScholar ?? { enabled: false, secretKey: "" };

  return (
    <section>
      <Header title={t("settings.navRetrieval")} onSave={onSave} busy={busy} />
      <div className="space-y-6">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
          <NumberField
            label="FTS Weight"
            value={retrieval.ftsWeight}
            step="0.1"
            onChange={(ftsWeight) => setRetrieval({ ...retrieval, ftsWeight })}
          />
          <NumberField
            label="ANN Weight"
            value={retrieval.annWeight}
            step="0.1"
            onChange={(annWeight) => setRetrieval({ ...retrieval, annWeight })}
          />
          <NumberField label="RRF K" value={retrieval.rrfK} onChange={(rrfK) => setRetrieval({ ...retrieval, rrfK })} />
          <NumberField
            label="Max Candidates"
            value={retrieval.maxCandidates}
            onChange={(maxCandidates) => setRetrieval({ ...retrieval, maxCandidates })}
          />
          <NumberField
            label="Min Rerank Score"
            value={retrieval.minRerankScore}
            step="0.01"
            onChange={(minRerankScore) => setRetrieval({ ...retrieval, minRerankScore })}
          />
          <NumberField
            label="Min Article Words"
            value={retrieval.minArticleWords}
            onChange={(minArticleWords) => setRetrieval({ ...retrieval, minArticleWords })}
          />
          <Field label="Contact Email" value={contactEmail} onChange={setContactEmail} />
          <CheckboxField
            label={t("settings.skipImages")}
            checked={retrieval.skipImages}
            onChange={(skipImages) => setRetrieval({ ...retrieval, skipImages })}
          />
        </div>

        <SectionBlock title={t("settings.journalQuality")}>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <NumberField
              label="Cache TTL Days"
              value={journalQuality.cacheTtlDays}
              onChange={(cacheTtlDays) => setJournalQuality({ ...journalQuality, cacheTtlDays })}
            />
            <NumberField
              label="Tier 1 IF"
              value={journalQuality.tierThresholds.tier1MinIf}
              step="0.1"
              onChange={(tier1MinIf) =>
                setJournalQuality({
                  ...journalQuality,
                  tierThresholds: { ...journalQuality.tierThresholds, tier1MinIf },
                })
              }
            />
            <NumberField
              label="Tier 2 IF"
              value={journalQuality.tierThresholds.tier2MinIf}
              step="0.1"
              onChange={(tier2MinIf) =>
                setJournalQuality({
                  ...journalQuality,
                  tierThresholds: { ...journalQuality.tierThresholds, tier2MinIf },
                })
              }
            />
            <NumberField
              label="Tier 3 IF"
              value={journalQuality.tierThresholds.tier3MinIf}
              step="0.1"
              onChange={(tier3MinIf) =>
                setJournalQuality({
                  ...journalQuality,
                  tierThresholds: { ...journalQuality.tierThresholds, tier3MinIf },
                })
              }
            />
            <CheckboxField
              label="EasyScholar"
              checked={easyScholar.enabled}
              onChange={(enabled) => setJournalQuality({ ...journalQuality, easyScholar: { ...easyScholar, enabled } })}
            />
            <Field
              label="EasyScholar Secret"
              type="password"
              autoComplete="off"
              data-1p-ignore
              data-lpignore="true"
              data-bwignore="true"
              value={easyScholar.secretKey}
              onChange={(secretKey) =>
                setJournalQuality({ ...journalQuality, easyScholar: { ...easyScholar, secretKey } })
              }
              className="sm:col-span-2"
            />
          </div>
        </SectionBlock>
      </div>
    </section>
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
      <Header title={t("settings.navDeepResearch")} onSave={onSave} busy={busy} />
      <div className="grid max-w-3xl grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
        <NumberField
          label="Max Rounds"
          value={config.maxRounds}
          onChange={(maxRounds) => setConfig({ ...config, maxRounds })}
        />
        <NumberField
          label="Max Steps / Agent"
          value={config.maxStepsPerAgent}
          onChange={(maxStepsPerAgent) => setConfig({ ...config, maxStepsPerAgent })}
        />
        <NumberField
          label="Coordinator Steps"
          value={config.maxCoordinatorSteps}
          onChange={(maxCoordinatorSteps) => setConfig({ ...config, maxCoordinatorSteps })}
        />
        <NumberField
          label="Writer Steps"
          value={config.maxWriterSteps}
          onChange={(maxWriterSteps) => setConfig({ ...config, maxWriterSteps })}
        />
        <NumberField
          label="Evaluator Steps"
          value={config.maxEvaluatorSteps}
          onChange={(maxEvaluatorSteps) => setConfig({ ...config, maxEvaluatorSteps })}
        />
        <NumberField
          label="Reviewer Steps"
          value={config.maxReviewerSteps}
          onChange={(maxReviewerSteps) => setConfig({ ...config, maxReviewerSteps })}
        />
        <NumberField
          label="Parallel Agents"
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
      <div className="mb-5 flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-lg font-semibold text-ink">{t("settings.presetsTitle")}</h1>
        <button
          type="button"
          onClick={() => void onRefresh()}
          disabled={busy}
          className="flex items-center gap-1.5 rounded-md border border-line px-3 py-1.5 text-sm font-medium text-ink-2 hover:bg-surface-2 disabled:cursor-not-allowed disabled:opacity-50"
        >
          <RefreshCw size={14} />
          {t("settings.refresh")}
        </button>
      </div>
      <div className="max-w-2xl space-y-4">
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
      <Header title={t("settings.navHealth")} onSave={onRun} busy={busy} saveLabel={t("settings.run")} />
      <div className="max-w-2xl overflow-hidden rounded-md border border-line">
        {results.length === 0 && <div className="px-4 py-3 text-sm text-faint">{t("settings.noResults")}</div>}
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
              {result.latencyMs != null ? `${result.latencyMs}ms` : result.status}
            </span>
            {result.error != null && <span className="max-w-xs truncate text-xs text-danger">{result.error}</span>}
          </div>
        ))}
      </div>
    </section>
  );
}
