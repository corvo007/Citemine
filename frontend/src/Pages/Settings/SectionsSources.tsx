import { BrowserConnectorCard } from "./BrowserConnectorCard";
import { useTranslation } from "react-i18next";
import type {
  DownloadProviderConfig,
  FullTextProviderConfig,
  JournalQualityConfig,
  OcrConfig,
  OcrProviderConfig,
  OnlineSearchConfig,
  PdfSourceProviderConfig,
  ReferenceProviderConfig,
  RetrievalConfig,
  SearchProviderConfig,
} from "@/Lib/Api/Types";
import { CheckboxField, Field, Header, NumberField, ProviderGroup, ProviderRow, SelectField } from "./Fields";
import { JournalQualityBlock } from "./JournalQualityBlock";
import { LocalModelsProgress } from "@/Features/LocalModels/LocalModelsProgress";
import {
  FULLTEXT_PROVIDER_OPTIONS,
  OCR_PROVIDER_OPTIONS,
  PDF_SOURCE_OPTIONS,
  REFERENCE_PROVIDER_OPTIONS,
  SEARCH_PROVIDER_OPTIONS,
  createDownloadProvider,
  createFullTextProvider,
  createOcrProvider,
  createPdfSourceProvider,
  createSearchProvider,
  downloadProviderOptions,
  labelFor,
} from "./Factories";

export function SearchSection({
  busy,
  onlineSearch,
  setOnlineSearch,
  contactEmail,
  setContactEmail,
  journalQuality,
  setJournalQuality,
  onSave,
}: {
  busy: boolean;
  onlineSearch: OnlineSearchConfig;
  setOnlineSearch: (config: OnlineSearchConfig) => void;
  contactEmail: string;
  setContactEmail: (email: string) => void;
  journalQuality: JournalQualityConfig;
  setJournalQuality: (config: JournalQualityConfig) => void;
  onSave: () => Promise<void>;
}) {
  const { t } = useTranslation();
  return (
    <section>
      <Header title={t("settings.navSearch")} description={t("settings.searchDesc")} onSave={onSave} busy={busy} />
      <div className="space-y-6">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <NumberField
            label={t("settings.maxResults")}
            value={onlineSearch.maxResults}
            onChange={(value) => setOnlineSearch({ ...onlineSearch, maxResults: value })}
          />
          <NumberField
            label={t("settings.overFetch")}
            value={onlineSearch.overFetchMultiplier}
            step="0.5"
            onChange={(value) => setOnlineSearch({ ...onlineSearch, overFetchMultiplier: value })}
          />
          <NumberField
            label={t("settings.targetIngested")}
            value={onlineSearch.targetIngested}
            onChange={(value) => setOnlineSearch({ ...onlineSearch, targetIngested: value })}
          />
          <NumberField
            label={t("settings.topCandidates")}
            value={onlineSearch.topCandidates}
            onChange={(value) => setOnlineSearch({ ...onlineSearch, topCandidates: value })}
          />
          <NumberField
            label={t("settings.initialConcurrency")}
            value={onlineSearch.initialConcurrency}
            onChange={(value) => setOnlineSearch({ ...onlineSearch, initialConcurrency: value })}
          />
          <NumberField
            label={t("settings.maxConcurrency")}
            value={onlineSearch.maxConcurrency}
            onChange={(value) => setOnlineSearch({ ...onlineSearch, maxConcurrency: value })}
          />
          <NumberField
            label={t("settings.stallThresholdMs")}
            value={onlineSearch.stallThresholdMs}
            onChange={(value) => setOnlineSearch({ ...onlineSearch, stallThresholdMs: value })}
          />
          <SelectField
            label={t("settings.acquisition")}
            value={onlineSearch.acquisitionMode}
            options={[
              { value: "race", label: t("settings.modeRace") },
              { value: "fallback", label: t("settings.modeFallback") },
            ]}
            onChange={(acquisitionMode) => setOnlineSearch({ ...onlineSearch, acquisitionMode })}
          />
        </div>

        <div className="space-y-3">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label={t("settings.contactEmail")} value={contactEmail} onChange={setContactEmail} />
          </div>
          <div className="grid grid-cols-1 gap-2 rounded-lg border border-line bg-paper/50 p-3.5 sm:grid-cols-2">
            <CheckboxField
              label={t("settings.s2Recommendations")}
              hint={t("settings.s2RecommendationsHint")}
              className="sm:col-span-2"
              checked={onlineSearch.s2Recommendations}
              onChange={(s2Recommendations) => setOnlineSearch({ ...onlineSearch, s2Recommendations })}
            />
            <CheckboxField
              label={t("settings.enableFullTextApi")}
              checked={onlineSearch.fullText.enabled}
              onChange={(enabled) =>
                setOnlineSearch({ ...onlineSearch, fullText: { ...onlineSearch.fullText, enabled } })
              }
            />
            <CheckboxField
              label={t("settings.fullTextFallbackPdf")}
              checked={onlineSearch.fullText.fallbackToPdf}
              onChange={(fallbackToPdf) =>
                setOnlineSearch({ ...onlineSearch, fullText: { ...onlineSearch.fullText, fallbackToPdf } })
              }
            />
          </div>
        </div>

        <SearchProviderList onlineSearch={onlineSearch} setOnlineSearch={setOnlineSearch} />
        <PdfSourceProviderList onlineSearch={onlineSearch} setOnlineSearch={setOnlineSearch} />
        <BrowserConnectorCard />
        <DownloadProviderList onlineSearch={onlineSearch} setOnlineSearch={setOnlineSearch} />
        <FullTextProviderList onlineSearch={onlineSearch} setOnlineSearch={setOnlineSearch} />
        <ReferenceProviderList onlineSearch={onlineSearch} setOnlineSearch={setOnlineSearch} />
        <JournalQualityBlock journalQuality={journalQuality} setJournalQuality={setJournalQuality} />
      </div>
    </section>
  );
}

function SearchProviderList({
  onlineSearch,
  setOnlineSearch,
}: {
  onlineSearch: OnlineSearchConfig;
  setOnlineSearch: (config: OnlineSearchConfig) => void;
}) {
  const { t } = useTranslation();
  const providers = onlineSearch.searchProviders;
  const update = (index: number, next: SearchProviderConfig) =>
    setOnlineSearch({
      ...onlineSearch,
      searchProviders: providers.map((provider, i) => (i === index ? next : provider)),
    });
  const remove = (index: number) =>
    setOnlineSearch({ ...onlineSearch, searchProviders: providers.filter((_, i) => i !== index) });
  const add = (provider: SearchProviderConfig["provider"]) =>
    setOnlineSearch({ ...onlineSearch, searchProviders: [...providers, createSearchProvider(provider)] });

  return (
    <ProviderGroup
      title={t("settings.searchSourceTitle")}
      options={SEARCH_PROVIDER_OPTIONS}
      existing={providers.map((p) => p.provider)}
      onAdd={add}
    >
      {providers.map((provider, index) => (
        <ProviderRow
          key={`${provider.provider}-${index}`}
          title={labelFor(SEARCH_PROVIDER_OPTIONS, provider.provider)}
          enabled={provider.enabled !== false}
          onEnabled={(enabled) => update(index, { ...provider, enabled })}
          onRemove={() => remove(index)}
        >
          <NumberField
            label={t("settings.timeoutMs")}
            value={provider.timeoutMs}
            onChange={(timeoutMs) => update(index, { ...provider, timeoutMs })}
          />
          {"proxyUrl" in provider && (
            <Field
              label={t("settings.proxyUrl")}
              type="password"
              value={provider.proxyUrl}
              onChange={(proxyUrl) => update(index, { ...provider, proxyUrl })}
            />
          )}
          {"apiKey" in provider && (
            <Field
              label="API Key"
              type="password"
              value={provider.apiKey ?? ""}
              onChange={(apiKey) => update(index, { ...provider, apiKey })}
            />
          )}
        </ProviderRow>
      ))}
    </ProviderGroup>
  );
}

function PdfSourceProviderList({
  onlineSearch,
  setOnlineSearch,
}: {
  onlineSearch: OnlineSearchConfig;
  setOnlineSearch: (config: OnlineSearchConfig) => void;
}) {
  const { t } = useTranslation();
  const providers = onlineSearch.pdfSourceProviders;
  const update = (index: number, next: PdfSourceProviderConfig) =>
    setOnlineSearch({
      ...onlineSearch,
      pdfSourceProviders: providers.map((provider, i) => (i === index ? next : provider)),
    });
  const remove = (index: number) =>
    setOnlineSearch({ ...onlineSearch, pdfSourceProviders: providers.filter((_, i) => i !== index) });
  const add = (provider: PdfSourceProviderConfig["provider"]) =>
    setOnlineSearch({ ...onlineSearch, pdfSourceProviders: [...providers, createPdfSourceProvider(provider)] });

  return (
    <ProviderGroup
      title={t("settings.pdfSourceTitle")}
      options={PDF_SOURCE_OPTIONS}
      existing={providers.map((p) => p.provider)}
      onAdd={add}
    >
      {providers.map((provider, index) => (
        <ProviderRow
          key={`${provider.provider}-${index}`}
          title={labelFor(PDF_SOURCE_OPTIONS, provider.provider)}
          enabled={provider.enabled !== false}
          onEnabled={(enabled) => update(index, { ...provider, enabled })}
          onRemove={() => remove(index)}
        >
          {"mirror" in provider && (
            <Field
              label={t("settings.mirror")}
              value={provider.mirror}
              onChange={(mirror) => update(index, { ...provider, mirror })}
            />
          )}
          {"email" in provider && (
            <Field
              label={t("settings.email")}
              value={provider.email}
              onChange={(email) => update(index, { ...provider, email })}
            />
          )}
          {"token" in provider && (
            <Field
              label="Token"
              type="password"
              value={provider.token}
              onChange={(token) => update(index, { ...provider, token })}
            />
          )}
          {"timeoutMs" in provider && (
            <NumberField
              label={t("settings.timeoutMs")}
              value={provider.timeoutMs}
              onChange={(timeoutMs) => update(index, { ...provider, timeoutMs })}
            />
          )}
          {"skipHeadValidation" in provider && (
            <CheckboxField
              label={t("settings.skipHead")}
              className="sm:col-span-2 xl:col-span-3"
              checked={provider.skipHeadValidation}
              onChange={(skipHeadValidation) =>
                update(index, { ...provider, skipHeadValidation })
              }
            />
          )}
        </ProviderRow>
      ))}
    </ProviderGroup>
  );
}

function DownloadProviderList({
  onlineSearch,
  setOnlineSearch,
}: {
  onlineSearch: OnlineSearchConfig;
  setOnlineSearch: (config: OnlineSearchConfig) => void;
}) {
  const { t } = useTranslation();
  const providers = onlineSearch.downloadProviders;
  const options = downloadProviderOptions(t);
  const update = (index: number, next: DownloadProviderConfig) =>
    setOnlineSearch({
      ...onlineSearch,
      downloadProviders: providers.map((provider, i) => (i === index ? next : provider)),
    });
  const remove = (index: number) =>
    setOnlineSearch({ ...onlineSearch, downloadProviders: providers.filter((_, i) => i !== index) });
  const add = (provider: DownloadProviderConfig["provider"]) =>
    setOnlineSearch({ ...onlineSearch, downloadProviders: [...providers, createDownloadProvider(provider)] });

  return (
    <ProviderGroup
      title={t("settings.downloadTitle")}
      options={options}
      existing={providers.map((p) => p.provider)}
      onAdd={add}
    >
      {providers.map((provider, index) => (
        <ProviderRow
          key={`${provider.provider}-${index}`}
          title={labelFor(options, provider.provider)}
          enabled={provider.enabled !== false}
          onEnabled={(enabled) => update(index, { ...provider, enabled })}
          onRemove={() => remove(index)}
        >
          <NumberField
            label={t("settings.timeoutMs")}
            value={provider.timeoutMs}
            onChange={(timeoutMs) => update(index, { ...provider, timeoutMs })}
          />
        </ProviderRow>
      ))}
    </ProviderGroup>
  );
}

function FullTextProviderList({
  onlineSearch,
  setOnlineSearch,
}: {
  onlineSearch: OnlineSearchConfig;
  setOnlineSearch: (config: OnlineSearchConfig) => void;
}) {
  const { t } = useTranslation();
  const providers = onlineSearch.fullTextProviders;
  const update = (index: number, next: FullTextProviderConfig) =>
    setOnlineSearch({
      ...onlineSearch,
      fullTextProviders: providers.map((provider, i) => (i === index ? next : provider)),
    });
  const remove = (index: number) =>
    setOnlineSearch({ ...onlineSearch, fullTextProviders: providers.filter((_, i) => i !== index) });
  const add = (provider: FullTextProviderConfig["provider"]) =>
    setOnlineSearch({ ...onlineSearch, fullTextProviders: [...providers, createFullTextProvider(provider)] });

  return (
    <ProviderGroup
      title={t("settings.fullTextTitle")}
      options={FULLTEXT_PROVIDER_OPTIONS}
      existing={providers.map((p) => p.provider)}
      onAdd={add}
    >
      {providers.map((provider, index) => (
        <ProviderRow
          key={`${provider.provider}-${index}`}
          title={labelFor(FULLTEXT_PROVIDER_OPTIONS, provider.provider)}
          enabled={provider.enabled !== false}
          onEnabled={(enabled) => update(index, { ...provider, enabled })}
          onRemove={() => remove(index)}
        >
          {"apiKey" in provider && (
            <Field
              label="API Key"
              type="password"
              value={provider.apiKey}
              onChange={(apiKey) => update(index, { ...provider, apiKey })}
            />
          )}
          {"insttoken" in provider && (
            <Field
              label={t("settings.instToken")}
              type="password"
              value={provider.insttoken}
              onChange={(insttoken) => update(index, { ...provider, insttoken })}
            />
          )}
          <NumberField
            label={t("settings.timeoutMs")}
            value={provider.timeoutMs}
            onChange={(timeoutMs) => update(index, { ...provider, timeoutMs })}
          />
        </ProviderRow>
      ))}
    </ProviderGroup>
  );
}

/** Where reference lists come from, tried in order; each source uses its search source's key. */
function ReferenceProviderList({
  onlineSearch,
  setOnlineSearch,
}: {
  onlineSearch: OnlineSearchConfig;
  setOnlineSearch: (config: OnlineSearchConfig) => void;
}) {
  const { t } = useTranslation();
  const providers = onlineSearch.referenceProviders;
  const set = (referenceProviders: ReferenceProviderConfig[]) =>
    setOnlineSearch({ ...onlineSearch, referenceProviders });

  return (
    <ProviderGroup
      title={t("settings.referenceTitle")}
      options={REFERENCE_PROVIDER_OPTIONS}
      existing={providers.map((p) => p.provider)}
      onAdd={(provider) => set([...providers, { provider, enabled: true }])}
    >
      <p className="text-xs text-muted">{t("settings.referenceHint")}</p>
      {providers.map((provider, index) => (
        <ProviderRow
          key={provider.provider}
          title={labelFor(REFERENCE_PROVIDER_OPTIONS, provider.provider)}
          enabled={provider.enabled}
          onEnabled={(enabled) => set(providers.map((p, i) => (i === index ? { ...p, enabled } : p)))}
          onRemove={() => set(providers.filter((_, i) => i !== index))}
        />
      ))}
    </ProviderGroup>
  );
}

/** How a paper's body gets into the index: the indexing threshold, image skipping, and the OCR providers. */
export function IngestionSection({
  busy,
  ocr,
  setOcr,
  retrieval,
  setRetrieval,
  onSave,
}: {
  busy: boolean;
  ocr: OcrConfig;
  setOcr: (config: OcrConfig) => void;
  retrieval: RetrievalConfig;
  setRetrieval: (config: RetrievalConfig) => void;
  onSave: () => Promise<void>;
}) {
  const { t } = useTranslation();
  const providers = ocr.providers;
  const update = (index: number, next: OcrProviderConfig) =>
    setOcr({
      ...ocr,
      providers: providers.map((provider, i) => (i === index ? next : provider)),
    });
  const remove = (index: number) => setOcr({ ...ocr, providers: providers.filter((_, i) => i !== index) });
  const add = (provider: OcrProviderConfig["provider"]) =>
    setOcr({ ...ocr, providers: [...providers, createOcrProvider(provider)] });

  return (
    <section>
      <Header
        title={t("settings.navIngestion")}
        description={t("settings.ingestionDesc")}
        onSave={onSave}
        busy={busy}
      />
      <div className="space-y-6">
        <div className="space-y-3">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <NumberField
              label={t("settings.minArticleWords")}
              value={retrieval.minArticleWords}
              onChange={(minArticleWords) => setRetrieval({ ...retrieval, minArticleWords })}
            />
            <SelectField
              label={t("settings.ocrMode")}
              value={ocr.ocrMode}
              options={[
                { value: "fallback", label: t("settings.modeFallback") },
                { value: "race", label: t("settings.modeRace") },
              ]}
              onChange={(ocrMode) => setOcr({ ...ocr, ocrMode })}
            />
          </div>
          <div className="rounded-lg border border-line bg-paper/50 px-3.5 py-2">
            <CheckboxField
              label={t("settings.skipImages")}
              hint={t("settings.skipImagesHint")}
              checked={retrieval.skipImages}
              onChange={(skipImages) => setRetrieval({ ...retrieval, skipImages })}
            />
          </div>
        </div>
        {providers.some((p) => p.provider === "local_docling" && p.enabled !== false) && <LocalModelsProgress showReady />}
        <ProviderGroup
          title={t("settings.ocrProviderTitle")}
          options={OCR_PROVIDER_OPTIONS}
          existing={providers.map((p) => p.provider)}
          onAdd={add}
        >
          {providers.map((provider, index) => (
            <ProviderRow
              key={`${provider.provider}-${index}`}
              title={labelFor(OCR_PROVIDER_OPTIONS, provider.provider)}
              enabled={provider.enabled !== false}
              onEnabled={(enabled) => update(index, { ...provider, enabled })}
              onRemove={() => remove(index)}
            >
              {"token" in provider && (
                <Field
                  label="Token"
                  type="password"
                  value={provider.token}
                  onChange={(token) => update(index, { ...provider, token })}
                />
              )}
              {"apiKey" in provider && (
                <Field
                  label="API Key"
                  type="password"
                  value={provider.apiKey}
                  onChange={(apiKey) => update(index, { ...provider, apiKey })}
                />
              )}
              {"modelVersion" in provider && (
                <SelectField
                  label={t("settings.model")}
                  value={provider.modelVersion}
                  options={[
                    { value: "pipeline", label: "Pipeline" },
                    { value: "vlm", label: "VLM" },
                  ]}
                  onChange={(modelVersion) => update(index, { ...provider, modelVersion })}
                />
              )}
              {"apiUrl" in provider && (
                <Field
                  label="API URL"
                  value={provider.apiUrl}
                  onChange={(apiUrl) => update(index, { ...provider, apiUrl })}
                />
              )}
              {"timeoutMs" in provider && (
                <NumberField
                  label={t("settings.timeoutMs")}
                  value={provider.timeoutMs}
                  onChange={(timeoutMs) => update(index, { ...provider, timeoutMs })}
                />
              )}
              {"confidenceThreshold" in provider && (
                <NumberField
                  label={t("settings.confidence")}
                  value={provider.confidenceThreshold}
                  step="0.05"
                  onChange={(confidenceThreshold) =>
                    update(index, { ...provider, confidenceThreshold })
                  }
                />
              )}
              {"enableTableRecognition" in provider && (
                <CheckboxField
                  label={t("settings.tableRecognition")}
                  className="sm:col-span-2 xl:col-span-3"
                  checked={provider.enableTableRecognition}
                  onChange={(enableTableRecognition) =>
                    update(index, { ...provider, enableTableRecognition })
                  }
                />
              )}
            </ProviderRow>
          ))}
        </ProviderGroup>
      </div>
    </section>
  );
}
