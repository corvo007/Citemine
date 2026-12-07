/** Settings sections for the embedding and reranker models (each self-contained: its own connection and model). */

import { useTranslation } from "react-i18next";
import type { EmbeddingConfig, RerankerConfig } from "@/Lib/Api/Types";
import { Field, Header, NumberField, SelectField, TextAreaField } from "./Fields";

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
        <NumberField
          optional
          label={t("settings.concurrency")}
          value={reranker.concurrency}
          placeholder="4"
          onChange={(concurrency) => setReranker({ ...reranker, concurrency })}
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
