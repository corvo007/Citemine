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
  RetrievalConfig,
  SearchProviderConfig,
} from "@/types/api";
import { CheckboxField, Field, Header, NumberField, ProviderGroup, ProviderRow, SelectField } from "./fields";
import { JournalQualityBlock } from "./sections-misc";
import {
  DOWNLOAD_PROVIDER_OPTIONS,
  FULLTEXT_PROVIDER_OPTIONS,
  OCR_PROVIDER_OPTIONS,
  PDF_SOURCE_OPTIONS,
  SEARCH_PROVIDER_OPTIONS,
  createDownloadProvider,
  createFullTextProvider,
  createOcrProvider,
  createPdfSourceProvider,
  createSearchProvider,
  labelFor,
} from "./factories";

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
      <Header title={t("settings.navSearch")} onSave={onSave} busy={busy} />
      <div className="space-y-6">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <NumberField
            label="Max Results"
            value={onlineSearch.maxResults}
            onChange={(value) => setOnlineSearch({ ...onlineSearch, maxResults: value })}
          />
          <NumberField
            label="Over Fetch"
            value={onlineSearch.overFetchMultiplier}
            step="0.5"
            onChange={(value) => setOnlineSearch({ ...onlineSearch, overFetchMultiplier: value })}
          />
          <NumberField
            label="Target Ingested"
            value={onlineSearch.targetIngested}
            onChange={(value) => setOnlineSearch({ ...onlineSearch, targetIngested: value })}
          />
          <NumberField
            label="Top Candidates"
            value={onlineSearch.topCandidates}
            onChange={(value) => setOnlineSearch({ ...onlineSearch, topCandidates: value })}
          />
          <NumberField
            label="Initial Concurrency"
            value={onlineSearch.initialConcurrency}
            onChange={(value) => setOnlineSearch({ ...onlineSearch, initialConcurrency: value })}
          />
          <NumberField
            label="Max Concurrency"
            value={onlineSearch.maxConcurrency}
            onChange={(value) => setOnlineSearch({ ...onlineSearch, maxConcurrency: value })}
          />
          <NumberField
            label="Stall Threshold ms"
            value={onlineSearch.stallThresholdMs}
            onChange={(value) => setOnlineSearch({ ...onlineSearch, stallThresholdMs: value })}
          />
          <SelectField
            label="Acquisition"
            value={onlineSearch.acquisitionMode}
            options={[
              { value: "race", label: "Race" },
              { value: "fallback", label: "Fallback" },
            ]}
            onChange={(value) =>
              setOnlineSearch({ ...onlineSearch, acquisitionMode: value as OnlineSearchConfig["acquisitionMode"] })
            }
          />
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label="Contact Email" value={contactEmail} onChange={setContactEmail} />
          <CheckboxField
            label={t("settings.s2Recommendations")}
            hint={t("settings.s2RecommendationsHint")}
            className="sm:pt-6"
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

        <SearchProviderList onlineSearch={onlineSearch} setOnlineSearch={setOnlineSearch} />
        <PdfSourceProviderList onlineSearch={onlineSearch} setOnlineSearch={setOnlineSearch} />
        <BrowserConnectorCard />
        <DownloadProviderList onlineSearch={onlineSearch} setOnlineSearch={setOnlineSearch} />
        <FullTextProviderList onlineSearch={onlineSearch} setOnlineSearch={setOnlineSearch} />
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
  const update = (index: number, patch: Partial<SearchProviderConfig>) =>
    setOnlineSearch({
      ...onlineSearch,
      searchProviders: providers.map((provider, i) =>
        i === index ? ({ ...provider, ...patch } as SearchProviderConfig) : provider,
      ),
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
          onEnabled={(enabled) => update(index, { enabled })}
          onRemove={() => remove(index)}
        >
          <NumberField
            label="Timeout ms"
            value={provider.timeoutMs}
            onChange={(timeoutMs) => update(index, { timeoutMs })}
          />
          {"proxyUrl" in provider && (
            <Field
              label="Proxy URL"
              type="password"
              autoComplete="off"
              data-1p-ignore
              data-lpignore="true"
              data-bwignore="true"
              value={provider.proxyUrl}
              onChange={(proxyUrl) => update(index, { proxyUrl } as Partial<SearchProviderConfig>)}
            />
          )}
          {"apiKey" in provider && (
            <Field
              label="API Key"
              type="password"
              autoComplete="off"
              data-1p-ignore
              data-lpignore="true"
              data-bwignore="true"
              value={provider.apiKey ?? ""}
              onChange={(apiKey) => update(index, { apiKey } as Partial<SearchProviderConfig>)}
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
  const update = (index: number, patch: Partial<PdfSourceProviderConfig>) =>
    setOnlineSearch({
      ...onlineSearch,
      pdfSourceProviders: providers.map((provider, i) =>
        i === index ? ({ ...provider, ...patch } as PdfSourceProviderConfig) : provider,
      ),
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
          onEnabled={(enabled) => update(index, { enabled })}
          onRemove={() => remove(index)}
        >
          {"mirror" in provider && (
            <Field
              label="Mirror"
              value={provider.mirror}
              onChange={(mirror) => update(index, { mirror } as Partial<PdfSourceProviderConfig>)}
            />
          )}
          {"email" in provider && (
            <Field
              label="Email"
              value={provider.email}
              onChange={(email) => update(index, { email } as Partial<PdfSourceProviderConfig>)}
            />
          )}
          {"token" in provider && (
            <Field
              label="Token"
              type="password"
              autoComplete="off"
              data-1p-ignore
              data-lpignore="true"
              data-bwignore="true"
              value={provider.token}
              onChange={(token) => update(index, { token } as Partial<PdfSourceProviderConfig>)}
            />
          )}
          {"timeoutMs" in provider && (
            <NumberField
              label="Timeout ms"
              value={provider.timeoutMs}
              onChange={(timeoutMs) => update(index, { timeoutMs })}
            />
          )}
          {"skipHeadValidation" in provider && (
            <CheckboxField
              label="Skip HEAD"
              checked={provider.skipHeadValidation}
              onChange={(skipHeadValidation) =>
                update(index, { skipHeadValidation } as Partial<PdfSourceProviderConfig>)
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
  const update = (index: number, patch: Partial<DownloadProviderConfig>) =>
    setOnlineSearch({
      ...onlineSearch,
      downloadProviders: providers.map((provider, i) =>
        i === index ? ({ ...provider, ...patch } as DownloadProviderConfig) : provider,
      ),
    });
  const remove = (index: number) =>
    setOnlineSearch({ ...onlineSearch, downloadProviders: providers.filter((_, i) => i !== index) });
  const add = (provider: DownloadProviderConfig["provider"]) =>
    setOnlineSearch({ ...onlineSearch, downloadProviders: [...providers, createDownloadProvider(provider)] });

  return (
    <ProviderGroup
      title={t("settings.downloadTitle")}
      options={DOWNLOAD_PROVIDER_OPTIONS}
      existing={providers.map((p) => p.provider)}
      onAdd={add}
    >
      {providers.map((provider, index) => (
        <ProviderRow
          key={`${provider.provider}-${index}`}
          title={labelFor(DOWNLOAD_PROVIDER_OPTIONS, provider.provider)}
          enabled={provider.enabled !== false}
          onEnabled={(enabled) => update(index, { enabled })}
          onRemove={() => remove(index)}
        >
          <NumberField
            label="Timeout ms"
            value={provider.timeoutMs}
            onChange={(timeoutMs) => update(index, { timeoutMs })}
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
  const update = (index: number, patch: Partial<FullTextProviderConfig>) =>
    setOnlineSearch({
      ...onlineSearch,
      fullTextProviders: providers.map((provider, i) =>
        i === index ? ({ ...provider, ...patch } as FullTextProviderConfig) : provider,
      ),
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
          onEnabled={(enabled) => update(index, { enabled })}
          onRemove={() => remove(index)}
        >
          {"apiKey" in provider && (
            <Field
              label="API Key"
              type="password"
              autoComplete="off"
              data-1p-ignore
              data-lpignore="true"
              data-bwignore="true"
              value={provider.apiKey}
              onChange={(apiKey) => update(index, { apiKey } as Partial<FullTextProviderConfig>)}
            />
          )}
          {"insttoken" in provider && (
            <Field
              label="Inst Token"
              type="password"
              autoComplete="off"
              data-1p-ignore
              data-lpignore="true"
              data-bwignore="true"
              value={provider.insttoken}
              onChange={(insttoken) => update(index, { insttoken } as Partial<FullTextProviderConfig>)}
            />
          )}
          <NumberField
            label="Timeout ms"
            value={provider.timeoutMs}
            onChange={(timeoutMs) => update(index, { timeoutMs })}
          />
          {provider.provider === "html_scraper" && (
            <p className="text-sm text-muted">
              Browser Fallback: deprecated and disabled. HTTP extraction remains available.
            </p>
          )}
        </ProviderRow>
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
  const update = (index: number, patch: Partial<OcrProviderConfig>) =>
    setOcr({
      ...ocr,
      providers: providers.map((provider, i) =>
        i === index ? ({ ...provider, ...patch } as OcrProviderConfig) : provider,
      ),
    });
  const remove = (index: number) => setOcr({ ...ocr, providers: providers.filter((_, i) => i !== index) });
  const add = (provider: OcrProviderConfig["provider"]) =>
    setOcr({ ...ocr, providers: [...providers, createOcrProvider(provider)] });

  return (
    <section>
      <Header title={t("settings.navIngestion")} description={t("settings.ingestionDesc")} onSave={onSave} busy={busy} />
      <div className="space-y-6">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
          <NumberField
            label="Min Article Words"
            value={retrieval.minArticleWords}
            onChange={(minArticleWords) => setRetrieval({ ...retrieval, minArticleWords })}
          />
          <CheckboxField
            label={t("settings.skipImages")}
            hint={t("settings.skipImagesHint")}
            className="sm:pt-6"
            checked={retrieval.skipImages}
            onChange={(skipImages) => setRetrieval({ ...retrieval, skipImages })}
          />
        </div>
        <SelectField
          label="OCR Mode"
          value={ocr.ocrMode}
          options={[
            { value: "fallback", label: "Fallback" },
            { value: "race", label: "Race" },
          ]}
          onChange={(ocrMode) => setOcr({ ...ocr, ocrMode: ocrMode as OcrConfig["ocrMode"] })}
        />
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
              onEnabled={(enabled) => update(index, { enabled })}
              onRemove={() => remove(index)}
            >
              {"serviceUrl" in provider && (
                <Field
                  label="Service URL"
                  value={provider.serviceUrl}
                  onChange={(serviceUrl) => update(index, { serviceUrl } as Partial<OcrProviderConfig>)}
                />
              )}
              {"token" in provider && (
                <Field
                  label="Token"
                  type="password"
                  autoComplete="off"
                  data-1p-ignore
                  data-lpignore="true"
                  data-bwignore="true"
                  value={provider.token}
                  onChange={(token) => update(index, { token } as Partial<OcrProviderConfig>)}
                />
              )}
              {"apiKey" in provider && (
                <Field
                  label="API Key"
                  type="password"
                  autoComplete="off"
                  data-1p-ignore
                  data-lpignore="true"
                  data-bwignore="true"
                  value={provider.apiKey}
                  onChange={(apiKey) => update(index, { apiKey } as Partial<OcrProviderConfig>)}
                />
              )}
              {"modelVersion" in provider && (
                <SelectField
                  label="Model"
                  value={provider.modelVersion}
                  options={[
                    { value: "pipeline", label: "Pipeline" },
                    { value: "vlm", label: "VLM" },
                  ]}
                  onChange={(modelVersion) => update(index, { modelVersion } as Partial<OcrProviderConfig>)}
                />
              )}
              {"apiUrl" in provider && (
                <Field
                  label="API URL"
                  value={provider.apiUrl}
                  onChange={(apiUrl) => update(index, { apiUrl } as Partial<OcrProviderConfig>)}
                />
              )}
              {"timeoutMs" in provider && (
                <NumberField
                  label="Timeout ms"
                  value={provider.timeoutMs}
                  onChange={(timeoutMs) => update(index, { timeoutMs })}
                />
              )}
              {"confidenceThreshold" in provider && (
                <NumberField
                  label="Confidence"
                  value={provider.confidenceThreshold}
                  step="0.05"
                  onChange={(confidenceThreshold) =>
                    update(index, { confidenceThreshold } as Partial<OcrProviderConfig>)
                  }
                />
              )}
              {"enableTableRecognition" in provider && (
                <CheckboxField
                  label={t("settings.tableRecognition")}
                  checked={provider.enableTableRecognition}
                  onChange={(enableTableRecognition) =>
                    update(index, { enableTableRecognition } as Partial<OcrProviderConfig>)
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
