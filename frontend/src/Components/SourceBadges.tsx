import { AlertTriangle, Image as ImageIcon, Table as TableIcon } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Badge, type BadgeTone } from "@/Components/Ui";
import type { EvidenceEvent } from "@/Stores/QueryStore";
import { fulltextSourceSchema } from "@/Types/Library";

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

const FULLTEXT_SOURCE_KEYS = {
  html_api: "papers.fulltextHtml",
  pdf_ocr: "papers.fulltextPdf",
  cross_library: "papers.fulltextReused",
  abstract_only: "papers.fulltextAbstractOnly",
} as const;

/** Where a paper's text came from, in words (the stored value, "html_api", is the code's name for it). */
export function FulltextSourceBadge({ source }: { source: string | null | undefined }) {
  const { t } = useTranslation();
  if (source == null) return null;
  const known = fulltextSourceSchema.safeParse(source);
  return <Badge tone="outline">{known.success ? t(FULLTEXT_SOURCE_KEYS[known.data]) : source}</Badge>;
}

const REVIEW_TAG = /综述|荟萃|系统评价|转述|\bmeta\b|\b(?:reviews?|cited)\b/iu;
/** Explicit bench settings only: "细胞" alone also sits inside tumour names such as 胶质母细胞瘤. */
const BENCH_TAG = /体外|细胞系|细胞培养|类器官|计算模拟|分子对接|\b(?:in vitro|in silico|docking|cell lines?|cell culture|organoids?)\b/iu;
/** Checked before the clinical family, so "临床前" and model systems never read as human evidence. Only a disease model counts: 大语言模型 and 联立方程模型 are not animals. */
const PRECLINICAL_TAG =
  /动物|小鼠|大鼠|仓鼠|裸鼠|家兔|灵长类|临床前|体内|异种移植|(?:瘤|癌|病|炎|损伤)模型|\b(?:mouse|mice|murine|rats?|hamsters?|rabbits?|animal|in vivo|xenograft|preclinical)\b/iu;
const CLINICAL_TAG =
  /临床|随机|双盲|安慰剂|队列|病例|受试者|志愿者|患者|人体|\b(?:clinical|phase|rct|cohort|trial|patients?|volunteers)\b/iu;

/**
 * The tone a study tag is shown in: green for human clinical evidence, amber as the warning that a
 * figure comes from animals or another preclinical model, purple for bench and computational work,
 * grey for secondary literature, outline for populations and other conditions.
 */
export function studyTagTone(tag: string): BadgeTone {
  if (REVIEW_TAG.test(tag)) return "neutral";
  if (BENCH_TAG.test(tag)) return "struct";
  if (PRECLINICAL_TAG.test(tag)) return "warn";
  if (CLINICAL_TAG.test(tag)) return "ok";
  return "outline";
}

/** A badge for study design, experimental model, or cohort tags (e.g. [临床 III 期], [小鼠模型], [实体瘤患者]). */
export function StudyTagBadge({ tag }: { tag: string }) {
  const tone = studyTagTone(tag);
  return (
    <Badge tone={tone} title={tag}>
      {tag}
    </Badge>
  );
}
