import type { DrDomainEvidence, DrEvidenceItem, DrReportReference } from "@/Types/DeepResearch";
import type { DomainReference } from "@/Types/DomainReference";

/**
 * A frozen registry, regulator or database record as a reference numbered `refNum`: what a report's
 * reference list stores, and what a follow-up stores for a record it cites. The complete snapshot
 * goes with it, so `DomainEvidenceStore.restoreReportReferences` can bring the record back.
 */
export function domainReference(evidence: DrDomainEvidence, refNum: number): DomainReference {
  switch (evidence.kind) {
    case "database_record":
      return { ...evidence, refNum };
    case "clinical_trial":
      return {
        kind: "clinical_trial",
        refNum,
        canonicalId: evidence.canonicalId,
        nctId: evidence.nctId,
        title: evidence.snapshot.title,
        phase: evidence.snapshot.phase,
        status: evidence.snapshot.status,
        hasResults: evidence.snapshot.hasResults,
        accessDate: evidence.accessDate,
        url: evidence.url,
        snapshot: evidence.snapshot,
      };
    case "fda_label":
      return {
        kind: "fda_label",
        refNum,
        canonicalId: evidence.canonicalId,
        setId: evidence.setId,
        brandNames: [...evidence.snapshot.brandNames],
        genericNames: [...evidence.snapshot.genericNames],
        applicationNumbers: [...evidence.snapshot.applicationNumbers],
        productTypes: [...evidence.snapshot.productTypes],
        effectiveTime: evidence.snapshot.effectiveTime,
        version: evidence.snapshot.version,
        accessDate: evidence.accessDate,
        url: evidence.url,
        sourceUrl: evidence.sourceUrl,
        identity: evidence.identity,
        snapshot: evidence.snapshot,
      };
    case "fda_safety":
      return {
        kind: "fda_safety",
        refNum,
        canonicalId: evidence.canonicalId,
        drugName: evidence.snapshot.identity.matchedConcept.name,
        totalReportCount: evidence.snapshot.totalReportCount,
        seriousReportCount: evidence.snapshot.seriousReportCount,
        deathReportCount: evidence.snapshot.deathReportCount,
        datasetLastUpdated: evidence.snapshot.datasetLastUpdated,
        accessDate: evidence.accessDate,
        url: evidence.url,
        snapshot: evidence.snapshot,
      };
  }
}

/**
 * A cited record as the run's events carry it to the page, without the provider's raw payload
 * (`rawRecord`, about half a megabyte for a trial with posted results). The page shows the typed
 * fields; the raw payload serves agents' section reads, so the run's store, its checkpoint (resume)
 * and the report's stored references (follow-ups) keep it.
 */
export function withoutRawRecord(item: DrEvidenceItem): DrEvidenceItem;
export function withoutRawRecord(item: DrReportReference): DrReportReference;
export function withoutRawRecord(item: DrEvidenceItem | DrReportReference): DrEvidenceItem | DrReportReference {
  switch (item.kind) {
    case "clinical_trial": {
      const { rawRecord, ...snapshot } = item.snapshot;
      return rawRecord === undefined ? item : { ...item, snapshot };
    }
    case "fda_label": {
      const { rawRecord, ...snapshot } = item.snapshot;
      return rawRecord === undefined ? item : { ...item, snapshot };
    }
    default:
      return item;
  }
}
