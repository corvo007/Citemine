import { useTranslation } from "react-i18next";
import { ExternalLink } from "lucide-react";
import { Markdown } from "@/components/Markdown";
import { Badge } from "@/components/ui";
import { authorYearLine } from "@/lib/paperLabel";
import type { ReportReferenceDetail } from "./report-references";
import { TrialFacts, readTrialFacts } from "./trial-details";
import { asRecord } from "./shared";

/** A database record's frozen sections, as the Markdown they were cited from. */
function databaseSections(snapshot: Record<string, unknown>): string {
  if (!Array.isArray(snapshot.sections)) return "";
  return snapshot.sections
    .map((item) => asRecord(item))
    .filter((section) => typeof section.text === "string")
    .map((section) => (typeof section.title === "string" ? `**${section.title}**\n\n${section.text}` : section.text))
    .join("\n\n");
}

function SourceLink({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      className="inline-flex h-5 items-center gap-1 rounded bg-accent-soft px-1.5 text-[11px] font-medium text-accent-ink hover:brightness-95"
    >
      {children}
    </a>
  );
}

/** Drawer body for a report reference: who wrote it, where it is, and the passage the report cites. */
export function ReferenceInspector({ reference }: { reference: ReportReferenceDetail }) {
  const { t } = useTranslation();
  const isPaper = reference.kind === "paper";
  return (
    <div className="space-y-4">
      <div className="space-y-1">
        {isPaper && (
          <div className="text-sm text-ink-2">
            {authorYearLine(reference.authors, reference.year, t("search.unknownAuthors"))}
          </div>
        )}
        {isPaper && <div className="text-xs text-muted">{reference.journal ?? t("search.journalUnknown")}</div>}
        {!isPaper && <div className="text-sm text-ink-2">{reference.label}</div>}
        <div className="flex flex-wrap items-center gap-1.5 pt-1.5">
          <Badge tone="neutral" mono>
            [{reference.refNum}]
          </Badge>
          {reference.quartile != null && <Badge tone="neutral">{reference.quartile}</Badge>}
          {reference.pageNumber != null && (
            <Badge tone="neutral">{t("search.pageLabel", { page: reference.pageNumber })}</Badge>
          )}
          {reference.accessDate != null && (
            <Badge tone="neutral">{t("dr.accessed", { date: reference.accessDate })}</Badge>
          )}
          {reference.doi != null && <SourceLink href={`https://doi.org/${reference.doi}`}>DOI</SourceLink>}
          {reference.pmid != null && (
            <SourceLink href={`https://pubmed.ncbi.nlm.nih.gov/${reference.pmid}/`}>PubMed</SourceLink>
          )}
          {reference.url != null && (
            <SourceLink href={reference.url}>
              <ExternalLink size={10} /> {t("dr.openRecord")}
            </SourceLink>
          )}
        </div>
      </div>

      {reference.content.length > 0 && (
        <div>
          <div className="mb-1.5 text-[11px] font-medium uppercase tracking-wide text-faint">{t("dr.citedPassage")}</div>
          <div className="rounded-lg border border-line bg-surface p-4">
            <Markdown content={reference.content} />
          </div>
        </div>
      )}
      {reference.kind === "clinical_trial" && (
        <div className="rounded-lg border border-line bg-surface p-4">
          <TrialFacts facts={readTrialFacts(reference.snapshot)} full />
        </div>
      )}
      {reference.kind === "database_record" && databaseSections(reference.snapshot).length > 0 && (
        <div className="rounded-lg border border-line bg-surface p-4">
          <Markdown content={databaseSections(reference.snapshot)} />
        </div>
      )}
    </div>
  );
}
