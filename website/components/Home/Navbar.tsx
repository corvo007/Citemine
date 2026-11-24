"use client";

import { ThemeSwitch } from "fumadocs-ui/layouts/shared/slots/theme-switch";
import { Download, Languages, Menu, X } from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/cn";
import { appName, githubUrl } from "@/lib/shared";
import type { HomeCopy } from "./Copy/Types";

const SECTION_IDS = ["workflow", "reports", "tools", "faq"] as const;
type SectionId = (typeof SECTION_IDS)[number];

function GitHubIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className={className}>
      <path d="M12 2C6.477 2 2 6.484 2 12.017c0 4.425 2.865 8.18 6.839 9.504.5.092.682-.217.682-.483 0-.237-.008-.868-.013-1.703-2.782.605-3.369-1.343-3.369-1.343-.454-1.158-1.11-1.466-1.11-1.466-.908-.62.069-.608.069-.608 1.003.07 1.53 1.032 1.53 1.032.892 1.53 2.341 1.088 2.91.832.092-.647.35-1.088.636-1.338-2.22-.253-4.555-1.113-4.555-4.951 0-1.093.39-1.988 1.029-2.688-.103-.253-.446-1.272.098-2.65 0 0 .84-.27 2.75 1.026A9.564 9.564 0 0 1 12 6.844a9.59 9.59 0 0 1 2.504.337c1.909-1.296 2.747-1.027 2.747-1.027.546 1.379.202 2.398.1 2.651.64.7 1.028 1.595 1.028 2.688 0 3.848-2.339 4.695-4.566 4.943.359.309.678.92.678 1.855 0 1.338-.012 2.419-.012 2.747 0 .268.18.58.688.482A10.02 10.02 0 0 0 22 12.017C22 6.484 17.522 2 12 2Z" />
    </svg>
  );
}

/** Floating frosted-glass pill navigation bar with scroll-reactive elevation and section spy. */
export function HomeNavbar({ lang, copy }: { lang: string; copy: HomeCopy["nav"] }) {
  const [scrolled, setScrolled] = useState(false);
  const [activeSection, setActiveSection] = useState<SectionId | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const headerRef = useRef<HTMLDivElement>(null);

  const otherLang = lang === "zh" ? "en" : "zh";
  const sectionLinks: { id: SectionId; label: string }[] = [
    { id: "workflow", label: copy.workflow },
    { id: "reports", label: copy.reports },
    { id: "tools", label: copy.tools },
    { id: "faq", label: copy.faq },
  ];

  useEffect(() => {
    let rafId = 0;

    const update = () => {
      rafId = 0;
      setScrolled(window.scrollY > 16);

      const probeY = Math.min(200, window.innerHeight * 0.28);
      let current: SectionId | null = null;
      for (const id of SECTION_IDS) {
        const el = document.getElementById(id);
        if (el == null) continue;
        const rect = el.getBoundingClientRect();
        if (rect.top <= probeY && rect.bottom > probeY) {
          current = id;
          break;
        }
      }
      setActiveSection(current);
    };

    const onScroll = () => {
      if (rafId !== 0) return;
      rafId = window.requestAnimationFrame(update);
    };

    const onResize = () => {
      if (window.innerWidth >= 1024) setMenuOpen(false);
      onScroll();
    };

    update();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onResize, { passive: true });
    return () => {
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onResize);
      if (rafId !== 0) window.cancelAnimationFrame(rafId);
    };
  }, []);

  useEffect(() => {
    if (!menuOpen) return;

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMenuOpen(false);
    };
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target;
      if (target instanceof Node && headerRef.current != null && !headerRef.current.contains(target)) {
        setMenuOpen(false);
      }
    };

    document.addEventListener("keydown", onKeyDown);
    document.addEventListener("pointerdown", onPointerDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("pointerdown", onPointerDown);
    };
  }, [menuOpen]);

  return (
    <header className="pointer-events-none fixed inset-x-0 top-0 z-50 px-4 pt-3 sm:px-6 sm:pt-4">
      <div ref={headerRef} className="mx-auto w-full max-w-[1120px]">
        <div
          className={cn(
            "pointer-events-auto flex h-12 w-full items-center justify-between gap-2 rounded-full border px-3 transition-all duration-300 sm:h-[52px] sm:px-4",
            scrolled
              ? "border-cm-line-strong/85 bg-fd-card/88 shadow-[0_12px_32px_-12px_rgb(24_24_23/0.16),0_2px_6px_rgb(24_24_23/0.05)] backdrop-blur-xl dark:border-white/15 dark:bg-fd-card/85 dark:shadow-[0_14px_36px_-12px_rgb(0_0_0/0.7)]"
              : "border-fd-border/65 bg-fd-background/78 backdrop-blur-md dark:border-white/10 dark:bg-fd-background/70",
          )}
        >
          <Link
            href={`/${lang}`}
            className="flex shrink-0 items-center gap-2 rounded-full py-1 pr-2 pl-1 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-fd-ring"
          >
            <Image
              src="/logo.svg"
              alt=""
              width={22}
              height={22}
              className="rounded-[5px] dark:ring-1 dark:ring-white/25"
            />
            <span className="font-display text-[15px] font-semibold tracking-tight">{appName}</span>
          </Link>

          <nav aria-label="Primary" className="hidden items-center gap-0.5 lg:flex">
            {sectionLinks.map((item) => {
              const active = activeSection === item.id;
              return (
                <a
                  key={item.id}
                  href={`#${item.id}`}
                  aria-current={active ? "location" : undefined}
                  className={cn(
                    "rounded-full px-3 py-1.5 text-[13px] transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-fd-ring",
                    active
                      ? "bg-fd-muted font-semibold text-fd-foreground"
                      : "font-medium text-fd-muted-foreground hover:bg-fd-muted/65 hover:text-fd-foreground",
                  )}
                >
                  {item.label}
                </a>
              );
            })}
            <span aria-hidden className="mx-1 h-3.5 w-px bg-fd-border" />
            <Link
              href={`/${lang}/docs`}
              className="rounded-full px-3 py-1.5 text-[13px] font-medium text-fd-muted-foreground transition-colors hover:bg-fd-muted/65 hover:text-fd-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-fd-ring"
            >
              {copy.docs}
            </Link>
          </nav>

          <div className="flex shrink-0 items-center gap-1 sm:gap-1.5">
            <Link
              href={`/${otherLang}`}
              hrefLang={otherLang}
              aria-label={copy.switchLang}
              className="inline-flex h-8 items-center gap-1 rounded-full px-2.5 text-xs font-medium text-fd-muted-foreground transition-colors hover:bg-fd-muted hover:text-fd-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-fd-ring"
            >
              <Languages aria-hidden className="size-3.5" />
              <span>{copy.switchLang}</span>
            </Link>

            <ThemeSwitch
              mode="light-dark"
              className="hidden h-8 border-fd-border/80 bg-fd-background/70 p-0.5 sm:inline-flex [&>svg]:size-6 [&>svg]:p-1"
            />

            <a
              href={githubUrl}
              aria-label="GitHub"
              className="hidden h-8 w-8 items-center justify-center rounded-full text-fd-muted-foreground transition-colors hover:bg-fd-muted hover:text-fd-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-fd-ring sm:inline-flex"
            >
              <GitHubIcon className="size-4" />
            </a>

            <a
              href="#start"
              className="inline-flex h-8 items-center gap-1.5 rounded-full bg-fd-primary px-3.5 text-[13px] font-semibold text-fd-primary-foreground transition-[filter,transform] hover:brightness-110 active:translate-y-px focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-fd-ring"
            >
              <Download aria-hidden className="size-3.5" />
              <span>{copy.download}</span>
            </a>

            <button
              type="button"
              aria-expanded={menuOpen}
              aria-label={menuOpen ? copy.closeMenu : copy.menu}
              onClick={() => setMenuOpen((prev) => !prev)}
              className="inline-flex h-8 w-8 items-center justify-center rounded-full text-fd-muted-foreground transition-colors hover:bg-fd-muted hover:text-fd-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-fd-ring lg:hidden"
            >
              {menuOpen ? <X aria-hidden className="size-4" /> : <Menu aria-hidden className="size-4" />}
            </button>
          </div>
        </div>

        {menuOpen && (
          <div className="pointer-events-auto mt-2 rounded-2xl border border-cm-line-strong/85 bg-fd-card/95 p-3 shadow-window backdrop-blur-xl lg:hidden">
            <nav aria-label="Mobile" className="grid gap-1">
              {sectionLinks.map((item) => (
                <a
                  key={item.id}
                  href={`#${item.id}`}
                  onClick={() => setMenuOpen(false)}
                  className={cn(
                    "rounded-xl px-3 py-2 text-sm transition-colors",
                    activeSection === item.id
                      ? "bg-fd-muted font-semibold text-fd-foreground"
                      : "text-fd-muted-foreground hover:bg-fd-muted/65 hover:text-fd-foreground",
                  )}
                >
                  {item.label}
                </a>
              ))}
              <Link
                href={`/${lang}/docs`}
                onClick={() => setMenuOpen(false)}
                className="rounded-xl px-3 py-2 text-sm text-fd-muted-foreground transition-colors hover:bg-fd-muted/65 hover:text-fd-foreground"
              >
                {copy.docs}
              </Link>
            </nav>
            <div className="mt-2.5 flex items-center justify-between border-t border-fd-border px-1 pt-2.5 sm:hidden">
              <a
                href={githubUrl}
                className="inline-flex items-center gap-2 text-xs font-medium text-fd-muted-foreground hover:text-fd-foreground"
              >
                <GitHubIcon className="size-4" />
                <span>GitHub</span>
              </a>
              <ThemeSwitch
                mode="light-dark"
                className="h-8 border-fd-border/80 bg-fd-background/70 p-0.5 [&>svg]:size-6 [&>svg]:p-1"
              />
            </div>
          </div>
        )}
      </div>
    </header>
  );
}
