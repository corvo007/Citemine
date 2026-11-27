import { ArrowUpRight } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getCopy } from "@/components/Home/Copy";
import { HomeNavbar } from "@/components/Home/Navbar";
import { getSampleReport, REPORT_SLUGS } from "@/components/Reports/Data";
import { ReportReader } from "@/components/Reports/ReportReader";
import { i18n } from "@/lib/i18n";
import { appName, githubUrl } from "@/lib/shared";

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

  return (
    <div className="flex min-h-screen flex-col">
      <HomeNavbar lang={lang} copy={copy.nav} />
      <main className="flex-1">
        <ReportReader lang={lang} report={report} />
      </main>
      <footer className="border-t border-fd-border bg-fd-background px-5 py-9 md:px-8">
        <div className="mx-auto flex w-full max-w-[1120px] flex-wrap items-center justify-between gap-4 text-sm text-fd-muted-foreground">
          <p>
            {appName} · {copy.footer.license}
          </p>
          <p className="flex items-center gap-6">
            <Link href={`/${lang}/docs`} className="hover:text-fd-foreground">
              {copy.footer.docs}
            </Link>
            <a href={githubUrl} className="inline-flex items-center gap-1 hover:text-fd-foreground">
              <span>{copy.footer.source}</span>
              <ArrowUpRight aria-hidden className="size-3.5" />
            </a>
          </p>
        </div>
      </footer>
    </div>
  );
}
