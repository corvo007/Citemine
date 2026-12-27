import { BrowserConnectorCard } from "./BrowserConnectorCard";
import { useTranslation } from "react-i18next";
import type {
  DatabaseProviderConfig,
  DownloadProviderConfig,
  FullTextProviderConfig,
  JournalQualityConfig,
  OcrConfig,
  OcrProviderConfig,
  OnlineSearchConfig,
  PdfSourceProviderConfig,
  ProviderCatalog,
  ReferenceProviderConfig,
  RetrievalConfig,
  SearchProviderConfig,
} from "@/Lib/Api/Types";
import { CheckboxField, Field, Header, NumberField, ProviderGroup, ProviderRow, SelectField } from "./Fields";
import { ConfiguredProviderCard, UnloadedProviderTombstoneRow } from "./ProviderSchemaFields";
import { JournalQualityBlock } from "./JournalQualityBlock";
import { LocalModelsProgress } from "@/Features/LocalModels/LocalModelsProgress";
import {
  DEFAULT_BUILTIN_PROVIDER_CATALOG,
  createDatabaseProvider,
  createDownloadProvider,
  createFullTextProvider,
  createOcrProvider,
  createPdfSourceProvider,
  createSearchProvider,
  optionsFromDescriptors,
} from "./Factories";

function setSearchField(p: SearchProviderConfig, name: string, value: string | number | boolean): SearchProviderConfig {
  return { ...p, [name]: value, provider: p.provider, enabled: p.enabled, timeoutMs: name === "timeoutMs" && typeof value === "number" ? value : p.timeoutMs };
}

function setPdfSourceField(p: PdfSourceProviderConfig, name: string, value: string | number | boolean): PdfSourceProviderConfig {
  return { ...p, [name]: value, provider: p.provider, enabled: p.enabled, skipHeadValidation: name === "skipHeadValidation" && typeof value === "boolean" ? value : p.skipHeadValidation };
}

function setDownloadField(p: DownloadProviderConfig, name: string, value: string | number | boolean): DownloadProviderConfig {
  return { ...p, [name]: value, provider: p.provider, enabled: p.enabled, timeoutMs: name === "timeoutMs" && typeof value === "number" ? value : p.timeoutMs };
}

function setFullTextField(p: FullTextProviderConfig, name: string, value: string | number | boolean): FullTextProviderConfig {
  return { ...p, [name]: value, provider: p.provider, enabled: p.enabled, timeoutMs: name === "timeoutMs" && typeof value === "number" ? value : p.timeoutMs };
}

function setOcrField(p: OcrProviderConfig, name: string, value: string | number | boolean): OcrProviderConfig {
  return { ...p, [name]: value, provider: p.provider, enabled: p.enabled };
}

function setDatabaseField(p: DatabaseProviderConfig, name: string, value: string | number | boolean): DatabaseProviderConfig {
  return { ...p, [name]: value, provider: p.provider, enabled: p.enabled };
}

export function SearchSection({
  busy,
  onlineSearch,
  setOnlineSearch,
  contactEmail,
  setContactEmail,
  journalQuality,
  setJournalQuality,
  providerCatalog = DEFAULT_BUILTIN_PROVIDER_CATALOG,
  onSave,
}: {
  busy: boolean;
  onlineSearch: OnlineSearchConfig;
  setOnlineSearch: (config: OnlineSearchConfig) => void;
  contactEmail: string;
  setContactEmail: (email: string) => void;
  journalQuality: JournalQualityConfig;
  setJournalQuality: (config: JournalQualityConfig) => void;
  providerCatalog?: ProviderCatalog;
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

        <SearchProviderList onlineSearch={onlineSearch} setOnlineSearch={setOnlineSearch} catalog={providerCatalog} />
        <PdfSourceProviderList
          onlineSearch={onlineSearch}
          setOnlineSearch={setOnlineSearch}
          catalog={providerCatalog}
        />
        <BrowserConnectorCard />
        <DownloadProviderList
          onlineSearch={onlineSearch}
          setOnlineSearch={setOnlineSearch}
          catalog={providerCatalog}
        />
        <FullTextProviderList
          onlineSearch={onlineSearch}
          setOnlineSearch={setOnlineSearch}
          catalog={providerCatalog}
        />
        <ReferenceProviderList
          onlineSearch={onlineSearch}
          setOnlineSearch={setOnlineSearch}
          catalog={providerCatalog}
        />
        {(providerCatalog.databaseConfigs.length > 0 || onlineSearch.databaseProviders.length > 0) && (
          <DatabaseProviderList
            onlineSearch={onlineSearch}
            setOnlineSearch={setOnlineSearch}
            catalog={providerCatalog}
          />
        )}
        <JournalQualityBlock journalQuality={journalQuality} setJournalQuality={setJournalQuality} />
      </div>
    </section>
  );
}

function SearchProviderList({
  onlineSearch,
  setOnlineSearch,
  catalog,
}: {
  onlineSearch: OnlineSearchConfig;
  setOnlineSearch: (config: OnlineSearchConfig) => void;
  catalog: ProviderCatalog;
}) {
  const { t } = useTranslation();
  const providers = onlineSearch.searchProviders;
  const options = optionsFromDescriptors(catalog.search, t);
  const byId = new Map(catalog.search.map((d) => [d.provider, d]));
  const update = (index: number, next: SearchProviderConfig) =>
    setOnlineSearch({
      ...onlineSearch,
      searchProviders: providers.map((provider, i) => (i === index ? next : provider)),
    });
  const remove = (index: number) =>
    setOnlineSearch({ ...onlineSearch, searchProviders: providers.filter((_, i) => i !== index) });
  const add = (provider: string) =>
    setOnlineSearch({ ...onlineSearch, searchProviders: [...providers, createSearchProvider(provider, catalog)] });

  return (
    <ProviderGroup
      title={t("settings.searchSourceTitle")}
      options={options}
      existing={providers.map((p) => p.provider)}
      onAdd={add}
    >
      {providers.map((provider, index) => (
        <ConfiguredProviderCard
          key={`${provider.provider}-${index}`}
          descriptor={byId.get(provider.provider)}
          providerId={provider.provider}
          enabled={provider.enabled !== false}
          config={provider}
          onEnabled={(enabled) => update(index, { ...provider, enabled })}
          onRemove={() => remove(index)}
          onChangeField={(name, value) => update(index, setSearchField(provider, name, value))}
        />
      ))}
    </ProviderGroup>
  );
}

function PdfSourceProviderList({
  onlineSearch,
  setOnlineSearch,
  catalog,
}: {
  onlineSearch: OnlineSearchConfig;
  setOnlineSearch: (config: OnlineSearchConfig) => void;
  catalog: ProviderCatalog;
}) {
  const { t } = useTranslation();
  const providers = onlineSearch.pdfSourceProviders;
  const options = optionsFromDescriptors(catalog.pdfSource, t);
  const byId = new Map(catalog.pdfSource.map((d) => [d.provider, d]));
  const update = (index: number, next: PdfSourceProviderConfig) =>
    setOnlineSearch({
      ...onlineSearch,
      pdfSourceProviders: providers.map((provider, i) => (i === index ? next : provider)),
    });
  const remove = (index: number) =>
    setOnlineSearch({ ...onlineSearch, pdfSourceProviders: providers.filter((_, i) => i !== index) });
  const add = (provider: string) =>
    setOnlineSearch({
      ...onlineSearch,
      pdfSourceProviders: [...providers, createPdfSourceProvider(provider, catalog)],
    });

  return (
    <ProviderGroup
      title={t("settings.pdfSourceTitle")}
      options={options}
      existing={providers.map((p) => p.provider)}
      onAdd={add}
    >
      {providers.map((provider, index) => (
        <ConfiguredProviderCard
          key={`${provider.provider}-${index}`}
          descriptor={byId.get(provider.provider)}
          providerId={provider.provider}
          enabled={provider.enabled !== false}
          config={provider}
          onEnabled={(enabled) => update(index, { ...provider, enabled })}
          onRemove={() => remove(index)}
          onChangeField={(name, value) => update(index, setPdfSourceField(provider, name, value))}
        />
      ))}
    </ProviderGroup>
  );
}

function DownloadProviderList({
  onlineSearch,
  setOnlineSearch,
  catalog,
}: {
  onlineSearch: OnlineSearchConfig;
  setOnlineSearch: (config: OnlineSearchConfig) => void;
  catalog: ProviderCatalog;
}) {
  const { t } = useTranslation();
  const providers = onlineSearch.downloadProviders;
  const options = optionsFromDescriptors(catalog.download, t);
  const byId = new Map(catalog.download.map((d) => [d.provider, d]));
  const update = (index: number, next: DownloadProviderConfig) =>
    setOnlineSearch({
      ...onlineSearch,
      downloadProviders: providers.map((provider, i) => (i === index ? next : provider)),
    });
  const remove = (index: number) =>
    setOnlineSearch({ ...onlineSearch, downloadProviders: providers.filter((_, i) => i !== index) });
  const add = (provider: string) =>
    setOnlineSearch({
      ...onlineSearch,
      downloadProviders: [...providers, createDownloadProvider(provider, catalog)],
    });

  return (
    <ProviderGroup
      title={t("settings.downloadTitle")}
      options={options}
      existing={providers.map((p) => p.provider)}
      onAdd={add}
    >
      {providers.map((provider, index) => (
        <ConfiguredProviderCard
          key={`${provider.provider}-${index}`}
          descriptor={byId.get(provider.provider)}
          providerId={provider.provider}
          enabled={provider.enabled !== false}
          config={provider}
          onEnabled={(enabled) => update(index, { ...provider, enabled })}
          onRemove={() => remove(index)}
          onChangeField={(name, value) => update(index, setDownloadField(provider, name, value))}
        />
      ))}
    </ProviderGroup>
  );
}

function FullTextProviderList({
  onlineSearch,
  setOnlineSearch,
  catalog,
}: {
  onlineSearch: OnlineSearchConfig;
  setOnlineSearch: (config: OnlineSearchConfig) => void;
  catalog: ProviderCatalog;
}) {
  const { t } = useTranslation();
  const providers = onlineSearch.fullTextProviders;
  const options = optionsFromDescriptors(catalog.fullText, t);
  const byId = new Map(catalog.fullText.map((d) => [d.provider, d]));
  const update = (index: number, next: FullTextProviderConfig) =>
    setOnlineSearch({
      ...onlineSearch,
      fullTextProviders: providers.map((provider, i) => (i === index ? next : provider)),
    });
  const remove = (index: number) =>
    setOnlineSearch({ ...onlineSearch, fullTextProviders: providers.filter((_, i) => i !== index) });
  const add = (provider: string) =>
    setOnlineSearch({
      ...onlineSearch,
      fullTextProviders: [...providers, createFullTextProvider(provider, catalog)],
    });

  return (
    <ProviderGroup
      title={t("settings.fullTextTitle")}
      options={options}
      existing={providers.map((p) => p.provider)}
      onAdd={add}
    >
      {providers.map((provider, index) => (
        <ConfiguredProviderCard
          key={`${provider.provider}-${index}`}
          descriptor={byId.get(provider.provider)}
          providerId={provider.provider}
          enabled={provider.enabled !== false}
          config={provider}
          onEnabled={(enabled) => update(index, { ...provider, enabled })}
          onRemove={() => remove(index)}
          onChangeField={(name, value) => update(index, setFullTextField(provider, name, value))}
        />
      ))}
    </ProviderGroup>
  );
}

/** Where reference lists come from, tried in order; each source uses its search source's key. */
function ReferenceProviderList({
  onlineSearch,
  setOnlineSearch,
  catalog,
}: {
  onlineSearch: OnlineSearchConfig;
  setOnlineSearch: (config: OnlineSearchConfig) => void;
  catalog: ProviderCatalog;
}) {
  const { t } = useTranslation();
  const providers = onlineSearch.referenceProviders;
  const options = catalog.reference.map((r) => ({ value: r.provider, label: r.title }));
  const byId = new Map(catalog.reference.map((r) => [r.provider, r]));
  const set = (referenceProviders: ReferenceProviderConfig[]) =>
    setOnlineSearch({ ...onlineSearch, referenceProviders });

  return (
    <ProviderGroup
      title={t("settings.referenceTitle")}
      options={options}
      existing={providers.map((p) => p.provider)}
      onAdd={(provider) => set([...providers, { provider, enabled: true }])}
    >
      <p className="text-xs text-muted">{t("settings.referenceHint")}</p>
      {providers.map((provider, index) => {
        const desc = byId.get(provider.provider);
        if (desc == null) {
          return (
            <UnloadedProviderTombstoneRow
              key={provider.provider}
              provider={provider.provider}
              onRemove={() => set(providers.filter((_, i) => i !== index))}
            />
          );
        }
        return (
          <ProviderRow
            key={provider.provider}
            title={desc.origin === "plugin" ? `${desc.title} (${t("settings.pluginSourceBadge")})` : desc.title}
            enabled={provider.enabled}
            onEnabled={(enabled) => set(providers.map((p, i) => (i === index ? { ...p, enabled } : p)))}
            onRemove={() => set(providers.filter((_, i) => i !== index))}
          />
        );
      })}
    </ProviderGroup>
  );
}

function DatabaseProviderList({
  onlineSearch,
  setOnlineSearch,
  catalog,
}: {
  onlineSearch: OnlineSearchConfig;
  setOnlineSearch: (config: OnlineSearchConfig) => void;
  catalog: ProviderCatalog;
}) {
  const { t } = useTranslation();
  const providers = onlineSearch.databaseProviders;
  const options = optionsFromDescriptors(catalog.databaseConfigs, t);
  const byId = new Map(catalog.databaseConfigs.map((d) => [d.provider, d]));
  const update = (index: number, next: DatabaseProviderConfig) =>
    setOnlineSearch({ ...onlineSearch, databaseProviders: providers.map((p, i) => (i === index ? next : p)) });
  const remove = (index: number) =>
    setOnlineSearch({ ...onlineSearch, databaseProviders: providers.filter((_, i) => i !== index) });
  const add = (provider: string) =>
    setOnlineSearch({ ...onlineSearch, databaseProviders: [...providers, createDatabaseProvider(provider, catalog)] });

  return (
    <ProviderGroup
      title={t("settings.databaseProviderTitle")}
      options={options}
      existing={providers.map((p) => p.provider)}
      onAdd={add}
    >
      <p className="text-xs text-muted">{t("settings.databaseProviderHint")}</p>
      {providers.map((provider, index) => (
        <ConfiguredProviderCard
          key={`${provider.provider}-${index}`}
          descriptor={byId.get(provider.provider)}
          providerId={provider.provider}
          enabled={provider.enabled !== false}
          config={provider}
          onEnabled={(enabled) => update(index, { ...provider, enabled })}
          onRemove={() => remove(index)}
          onChangeField={(name, value) => update(index, setDatabaseField(provider, name, value))}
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
  providerCatalog = DEFAULT_BUILTIN_PROVIDER_CATALOG,
  onSave,
}: {
  busy: boolean;
  ocr: OcrConfig;
  setOcr: (config: OcrConfig) => void;
  retrieval: RetrievalConfig;
  setRetrieval: (config: RetrievalConfig) => void;
  providerCatalog?: ProviderCatalog;
  onSave: () => Promise<void>;
}) {
  const { t } = useTranslation();
  const providers = ocr.providers;
  const options = optionsFromDescriptors(providerCatalog.ocr, t);
  const byId = new Map(providerCatalog.ocr.map((d) => [d.provider, d]));
  const update = (index: number, next: OcrProviderConfig) =>
    setOcr({
      ...ocr,
      providers: providers.map((provider, i) => (i === index ? next : provider)),
    });
  const remove = (index: number) => setOcr({ ...ocr, providers: providers.filter((_, i) => i !== index) });
  const add = (provider: string) =>
    setOcr({ ...ocr, providers: [...providers, createOcrProvider(provider, providerCatalog)] });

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
          options={options}
          existing={providers.map((p) => p.provider)}
          onAdd={add}
        >
          {providers.map((provider, index) => (
            <ConfiguredProviderCard
              key={`${provider.provider}-${index}`}
              descriptor={byId.get(provider.provider)}
              providerId={provider.provider}
              enabled={provider.enabled !== false}
              config={provider}
              onEnabled={(enabled) => update(index, { ...provider, enabled })}
              onRemove={() => remove(index)}
              onChangeField={(name, value) => update(index, setOcrField(provider, name, value))}
            />
          ))}
        </ProviderGroup>
      </div>
    </section>
  );
}
