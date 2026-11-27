import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getCopy } from "@/components/Home/Copy";
import { getSampleReport, REPORT_SLUGS } from "@/components/Reports/Data";
import { ReportReader } from "@/components/Reports/ReportReader";
import { i18n } from "@/lib/i18n";
import { appName } from "@/lib/shared";

export function generateStaticParams() {
  return i18n.languages.flatMap((lang) => REPORT_SLUGS.map((slug) => ({ lang, slug })));
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ lang: string; slug: string }>;
}): Promise<Metadata> {
  const { lang, slug } = await params;
  const report = getSampleReport(slug);
  if (report == null) return { title: appName };
  const title = lang === "zh" ? report.titleZh : report.titleEn;
  const description = lang === "zh" ? report.metricsZh : report.metricsEn;
  return {
    title,
    description,
  };
}

export default async function ReportPage({
  params,
}: {
  params: Promise<{ lang: string; slug: string }>;
}) {
  const { lang, slug } = await params;
  const report = getSampleReport(slug);
  if (report == null) notFound();
  const copy = getCopy(lang);
  const switcherItems = copy.reports.items.map((item) => ({
    slug: item.slug,
    field: item.field,
    heading: item.heading,
  }));

  return <ReportReader key={report.slug} lang={lang} report={report} switcherItems={switcherItems} />;
}
