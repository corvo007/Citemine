import Image from "next/image";
import Link from "next/link";
import { i18n } from "@/lib/i18n";
import { releasesUrl } from "@/lib/shared";

const copy = {
  zh: {
    title: "替你读文献，每句话都回得到原文",
    subtitle:
      "面向药学与生物医药研究者的开源证据检索引擎。读论文全文与表格，对照临床试验登记和 FDA / EMA 监管数据，答案和综述里的每个事实都标着出处。",
    download: "下载",
    docs: "阅读文档",
    screenshotAlt: "CiteMine 快搜",
  },
  en: {
    title: "It reads the papers for you, and every sentence leads back to the source",
    subtitle:
      "An open-source evidence retrieval engine for pharmacy and biomedical researchers. It reads the body text and the tables, cross-checks trial registries and FDA / EMA records, and marks every fact with where it came from.",
    download: "Download",
    docs: "Read the docs",
    screenshotAlt: "CiteMine Quick Search",
  },
};

export function generateStaticParams() {
  return i18n.languages.map((lang) => ({ lang }));
}

export default async function HomePage({ params }: PageProps<"/[lang]">) {
  const { lang } = await params;
  const t = lang === "en" ? copy.en : copy.zh;
  const docsHref = `/${lang}/docs`;

  return (
    <main className="flex flex-1 flex-col items-center gap-8 px-4 py-16 text-center">
      <h1 className="max-w-3xl text-3xl font-bold md:text-4xl">{t.title}</h1>
      <p className="max-w-2xl text-fd-muted-foreground">{t.subtitle}</p>
      <div className="flex gap-3">
        <a href={releasesUrl} className="rounded-lg bg-fd-primary px-5 py-2 font-medium text-fd-primary-foreground">
          {t.download}
        </a>
        <Link href={docsHref} className="rounded-lg border px-5 py-2 font-medium">
          {t.docs}
        </Link>
      </div>
      <Image
        src="/screenshots/quick-search.png"
        alt={t.screenshotAlt}
        width={2000}
        height={1250}
        className="max-w-5xl rounded-xl border shadow-lg"
        priority
      />
    </main>
  );
}
