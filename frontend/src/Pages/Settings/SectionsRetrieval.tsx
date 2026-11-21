import { useTranslation } from "react-i18next";
import type { RetrievalConfig } from "@/Lib/Api/Types";
import { Header, NumberField } from "./Fields";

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
          value={retrieval.answerPassages}
          onChange={(answerPassages) => setRetrieval({ ...retrieval, answerPassages })}
        />
        <NumberField
          label={t("settings.judgeConcurrency")}
          value={retrieval.judgeConcurrency}
          onChange={(judgeConcurrency) => setRetrieval({ ...retrieval, judgeConcurrency })}
        />
      </div>
    </section>
  );
}
