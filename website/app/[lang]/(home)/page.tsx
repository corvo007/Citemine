import { ArrowUpRight } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { CitationProof } from "@/components/Home/CitationProof";
import { ClosingSection } from "@/components/Home/ClosingSection";
import { getCopy } from "@/components/Home/Copy";
import { DeepResearchOutputs } from "@/components/Home/DeepResearchOutputs";
import { HeroStage } from "@/components/Home/HeroStage";
import { WhyBetter } from "@/components/Home/WhyBetter";
import { i18n } from "@/lib/i18n";
import { appName, githubUrl } from "@/lib/shared";

export function generateStaticParams() {
  return i18n.languages.map((lang) => ({ lang }));
}

export async function generateMetadata({ params }: PageProps<"/[lang]">): Promise<Metadata> {
  const { lang } = await params;
  const { meta } = getCopy(lang);
  return {
    title: { absolute: meta.pageTitle },
    description: meta.description,
    openGraph: { title: meta.pageTitle, description: meta.description, type: "website" },
  };
}

export default async function HomePage({ params }: PageProps<"/[lang]">) {
  const { lang } = await params;
  const copy = getCopy(lang);

  return (
    <div>
      <HeroStage lang={lang} copy={copy.hero} downloadLabel={copy.download.label} />
      <WhyBetter copy={copy.whyBetter} />
      <CitationProof copy={copy.proof} />
      <DeepResearchOutputs lang={lang} copy={copy.reports} />
      <ClosingSection lang={lang} copy={copy.closing} downloadLabel={copy.download.label} />
      <footer className="border-t border-fd-border bg-fd-background px-5 py-9 md:px-8">
        <div className="mx-auto w-full max-w-[1120px]">
          <div className="flex flex-wrap items-center justify-between gap-x-8 gap-y-3 text-sm text-fd-muted-foreground">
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
          <p className="mt-4 text-xs leading-relaxed text-fd-muted-foreground/80">{copy.footer.attribution}</p>
        </div>
      </footer>
    </div>
  );
}
