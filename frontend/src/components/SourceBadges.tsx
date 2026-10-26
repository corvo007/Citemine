import { AlertTriangle, Image as ImageIcon, Table as TableIcon } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Badge } from "@/components/ui";
import type { EvidenceEvent } from "@/stores/queryStore";

/** Evidence kept despite an extraction problem; the tooltip carries the full note. */
export function ExtractionBadge({ issue }: { issue: EvidenceEvent["extractionIssue"] }) {
  const { t } = useTranslation();
  if (issue == null) return null;
  const label =
    issue.kind === "table_image_only"
      ? t("search.extractionImageOnly")
      : issue.kind === "table_structure_unverified"
        ? t("search.extractionUnverified")
        : t("search.extractionGlyphs");
  return (
    <Badge tone="warn" icon={AlertTriangle} title={issue.detail}>
      {label}
    </Badge>
  );
}

/** Quick-search evidence names its object type; a report reference its chunk type ("figure_caption"). */
export function ObjectTypeBadge({ objectType }: { objectType: string | null | undefined }) {
  const { t } = useTranslation();
  if (objectType === "table") {
    return (
      <Badge tone="struct" icon={TableIcon}>
        {t("search.table")}
      </Badge>
    );
  }
  if (objectType === "chart" || objectType === "diagram" || objectType === "image" || objectType === "figure_caption") {
    return (
      <Badge tone="struct" icon={ImageIcon}>
        {t("search.figure")}
      </Badge>
    );
  }
  return null;
}

/** The journal's JCR quartile, as the paper library shows it. */
export function QuartileBadge({ quartile }: { quartile: string | null | undefined }) {
  const { t } = useTranslation();
  const rank = quartile?.match(/^Q([1-4])$/u)?.[1];
  if (quartile == null || rank == null) {
    return (
      <Badge tone="outline" title={t("search.quartileUnknown")}>
        Q?
      </Badge>
    );
  }
  const tone = rank === "1" ? "ok" : rank === "2" ? "accent" : rank === "3" ? "warn" : "neutral";
  return (
    <Badge tone={tone} title={t("search.quartile", { quartile })}>
      {quartile}
    </Badge>
  );
}
