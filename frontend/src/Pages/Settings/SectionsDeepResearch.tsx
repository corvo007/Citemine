import { useTranslation } from "react-i18next";
import type { DeepResearchConfig } from "@/Lib/Api/Types";
import { Header, NumberField } from "./Fields";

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
