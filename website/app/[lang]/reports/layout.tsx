import { ArrowUpRight } from "lucide-react";
import Link from "next/link";
import { getCopy } from "@/components/Home/Copy";
import { HomeNavbar } from "@/components/Home/Navbar";
import { appName, githubUrl } from "@/lib/shared";

export default async function ReportsLayout({
  params,
  children,
}: {
  params: Promise<{ lang: string }>;
  children: React.ReactNode;
}) {
  const { lang } = await params;
  const copy = getCopy(lang);

  return (
    <div className="flex min-h-screen flex-col">
      <HomeNavbar lang={lang} copy={copy.nav} />
      <main className="flex-1">{children}</main>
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
