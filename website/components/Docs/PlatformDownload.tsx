"use client";

import { ArrowUpRight, Download, Monitor } from "lucide-react";
import { useSyncExternalStore } from "react";
import { latestReleaseUrl, releasesUrl } from "@/lib/shared";

type Platform = "mac" | "win" | "linux" | "mobile" | "unknown";

function detectPlatform(): Platform {
  if (typeof navigator === "undefined") return "unknown";
  const ua = navigator.userAgent.toLowerCase();
  // Desktop-mode iPadOS Safari reports "Macintosh" in UA with multi-touch support.
  const isTouchMac = ua.includes("mac") && typeof navigator.maxTouchPoints === "number" && navigator.maxTouchPoints > 1;
  if (isTouchMac || /iphone|ipad|ipod|android|mobile|harmonyos|windows phone/.test(ua)) {
    return "mobile";
  }
  if (ua.includes("mac")) return "mac";
  if (ua.includes("win")) return "win";
  if (ua.includes("linux")) return "linux";
  return "unknown";
}

const subscribe = () => () => {};
const getServerSnapshot = (): Platform => "unknown";

const LABELS = {
  zh: {
    mac: "前往下载 macOS 版 (.dmg · 最新版)",
    win: "前往下载 Windows 版 (.exe · 最新版)",
    linux: "前往下载 Linux 版 (.AppImage · 最新版)",
    unknown: "前往 GitHub Releases 下载最新版",
    allReleases: "查看全部平台安装包与历史版本",
    mobileTitle: "请在桌面端打开下载",
    mobileDesc: "CiteMine 目前提供 macOS、Windows 与 Linux 桌面版，请在电脑浏览器中打开此页面下载安装。",
    mobileLink: "查看 GitHub Releases",
  },
  en: {
    mac: "Get macOS (.dmg · Latest Release)",
    win: "Get Windows (.exe · Latest Release)",
    linux: "Get Linux (.AppImage · Latest Release)",
    unknown: "Get Latest Release on GitHub",
    allReleases: "View all platform installers & history",
    mobileTitle: "Open on desktop to download",
    mobileDesc: "CiteMine is a desktop app for macOS, Windows, and Linux. Open this page on your computer to download and install.",
    mobileLink: "View GitHub Releases",
  },
} as const;

export function PlatformDownload({ lang = "zh" }: { lang?: "zh" | "en" }) {
  const platform = useSyncExternalStore(subscribe, detectPlatform, getServerSnapshot);
  const copy = LABELS[lang];

  if (platform === "mobile") {
    return (
      <div className="not-prose my-4 flex items-start gap-3 rounded-xl border border-fd-border bg-fd-card p-4">
        <Monitor aria-hidden className="mt-0.5 size-5 shrink-0 text-fd-primary" />
        <div className="min-w-0 flex-1 space-y-1.5">
          <div className="text-sm font-semibold text-fd-foreground">{copy.mobileTitle}</div>
          <p className="text-xs leading-relaxed text-fd-muted-foreground">{copy.mobileDesc}</p>
          <a
            href={releasesUrl}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 pt-0.5 text-xs font-medium text-fd-primary transition-opacity hover:opacity-80"
          >
            {copy.mobileLink}
            <ArrowUpRight aria-hidden className="size-3.5" />
          </a>
        </div>
      </div>
    );
  }

  return (
    <div className="not-prose my-4 flex flex-wrap items-center gap-3 rounded-xl border border-fd-border bg-fd-card p-4">
      <a
        href={latestReleaseUrl}
        target="_blank"
        rel="noreferrer"
        className="inline-flex h-10 items-center justify-center gap-2 rounded-full bg-fd-primary px-5 text-sm font-semibold text-fd-primary-foreground transition-[filter,translate] duration-150 hover:brightness-110 active:translate-y-px"
      >
        <Download aria-hidden className="size-4" />
        {copy[platform]}
      </a>
      <a
        href={releasesUrl}
        target="_blank"
        rel="noreferrer"
        className="inline-flex items-center gap-1 text-xs font-medium text-fd-muted-foreground transition-colors hover:text-fd-foreground"
      >
        {copy.allReleases}
        <ArrowUpRight aria-hidden className="size-3.5" />
      </a>
    </div>
  );
}
