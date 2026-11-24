import type { Metadata } from "next";
import Link from "next/link";
import { AbstractVersusBody } from "@/components/Home/AbstractVersusBody";
import { Accuracy } from "@/components/Home/Accuracy";
import { getCopy } from "@/components/Home/Copy";
import { Faq, Sources } from "@/components/Home/Faq";
import { GetStarted } from "@/components/Home/GetStarted";
import { Hero } from "@/components/Home/Hero";
import { Reports } from "@/components/Home/Reports";
import { Session } from "@/components/Home/Session";
import { Tools } from "@/components/Home/Tools";
import { i18n } from "@/lib/i18n";
import { githubUrl } from "@/lib/shared";

export function generateStaticParams() {
  return i18n.languages.map((lang) => ({ lang }));
}

export async function generateMetadata({ params }: PageProps<"/[lang]">): Promise<Metadata> {
  const { lang } = await params;
  const { meta } = getCopy(lang);
  return {
    title: { absolute: meta.title },
    description: meta.description,
    openGraph: { title: meta.title, description: meta.description, type: "website" },
  };
}

export default async function HomePage({ params }: PageProps<"/[lang]">) {
  const { lang } = await params;
  const copy = getCopy(lang);

  return (
    <>
      <Hero copy={copy} />
      <AbstractVersusBody copy={copy.why} />
      <Session copy={copy.how} />
      <Reports copy={copy.reports} downloadLabel={copy.download.label} />
      <Accuracy copy={copy.accuracy} />
      <Tools copy={copy.tools} />
      <Faq copy={copy.faq} />
      <GetStarted copy={copy.start} downloadLabel={copy.download.label} />
      <Sources copy={copy.sources} />
      <footer className="border-t border-fd-border px-5 py-8 md:px-8">
        <div className="mx-auto flex w-full max-w-[1120px] flex-wrap items-center justify-between gap-x-8 gap-y-3 text-sm text-fd-muted-foreground">
          <p>CiteMine · {copy.footer.license}</p>
          <p className="flex gap-6">
            <Link href={`/${lang}/docs`} className="hover:text-fd-foreground">
              {copy.footer.docs}
            </Link>
            <a href={githubUrl} className="hover:text-fd-foreground">
              {copy.footer.source}
            </a>
          </p>
        </div>
      </footer>
    </>
  );
}
