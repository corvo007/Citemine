"use client";

import { ThemeSwitch } from "fumadocs-ui/layouts/shared/slots/theme-switch";
import { Download, Languages } from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { appName, githubUrl } from "@/lib/shared";
import type { HomeCopy } from "./Copy/Types";

/** Ultra-minimal 4-item sticky editorial navbar (Docs · GitHub · Lang · Theme · Download). */
export function HomeNavbar({ lang, copy }: { lang: string; copy: HomeCopy["nav"] }) {
  const pathname = usePathname();
  const otherLang = lang === "zh" ? "en" : "zh";
  const switchedPath =
    pathname != null && pathname.startsWith(`/${lang}`)
      ? `/${otherLang}${pathname.slice(lang.length + 1)}`
      : `/${otherLang}`;

  return (
    <header className="sticky top-0 z-40 border-b border-fd-border/75 bg-fd-background/88 backdrop-blur-md">
      <div className="mx-auto flex h-14 w-full max-w-[1120px] items-center justify-between px-5 md:px-8">
        <Link
          href={`/${lang}`}
          className="flex shrink-0 items-center gap-2 rounded-full py-1 pr-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-fd-ring"
        >
          <Image
            src="/logo.svg"
            alt=""
            width={22}
            height={22}
            className="rounded-[5px] dark:ring-1 dark:ring-white/20"
          />
          <span className="font-display text-[15px] font-semibold tracking-tight">{appName}</span>
        </Link>

        <nav aria-label="Primary" className="flex shrink-0 items-center gap-1 sm:gap-2">
          <Link
            href={`/${lang}/docs`}
            className="shrink-0 whitespace-nowrap rounded-full px-2.5 py-1.5 text-[13px] font-medium text-fd-muted-foreground transition-colors hover:text-fd-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-fd-ring sm:px-3"
          >
            {copy.docs}
          </Link>
          <a
            href={githubUrl}
            className="hidden shrink-0 whitespace-nowrap rounded-full px-3 py-1.5 text-[13px] font-medium text-fd-muted-foreground transition-colors hover:text-fd-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-fd-ring sm:inline-flex"
          >
            GitHub
          </a>
          <Link
            href={switchedPath}
            hrefLang={otherLang}
            aria-label={copy.switchLang}
            className="inline-flex h-8 shrink-0 items-center gap-1 whitespace-nowrap rounded-full px-2 text-xs font-medium text-fd-muted-foreground transition-colors hover:bg-fd-muted hover:text-fd-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-fd-ring sm:px-2.5"
          >
            <Languages aria-hidden className="size-3.5 shrink-0" />
            <span>{copy.switchLang}</span>
          </Link>
          <ThemeSwitch
            mode="light-dark"
            className="hidden h-8 shrink-0 border-fd-border/80 bg-fd-background/70 p-0.5 sm:inline-flex [&>svg]:size-6 [&>svg]:p-1"
          />
          <Link
            href={`/${lang}#start`}
            className="ml-0.5 inline-flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full bg-fd-primary px-3 text-[13px] font-semibold text-fd-primary-foreground transition-[filter,transform] hover:brightness-110 active:translate-y-px focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-fd-ring sm:ml-1 sm:px-3.5"
          >
            <Download aria-hidden className="size-3.5 shrink-0" />
            <span>{copy.download}</span>
          </Link>
        </nav>
      </div>
    </header>
  );
}
