import { zhCN } from "@fumadocs/language/zh-cn";
import { uiTranslations } from "fumadocs-ui/i18n";
import type { BaseLayoutProps } from "fumadocs-ui/layouts/shared";
import Image from "next/image";
import { i18n } from "./i18n";
import { appName, githubUrl } from "./shared";

export const translations = i18n
  .translations()
  .extend(uiTranslations())
  .preset("zh", zhCN())
  .add({
    zh: { displayName: "中文" },
    en: { displayName: "English" },
  });

export function baseOptions(locale: string): BaseLayoutProps {
  const isZh = locale === "zh";
  const prefix = isZh ? "/zh" : "/en";

  return {
    nav: {
      url: prefix,
      title: (
        <>
          <Image
            src="/logo.svg"
            alt=""
            width={24}
            height={24}
            className="rounded-[5px] dark:ring-1 dark:ring-white/25"
          />
          {appName}
        </>
      ),
    },
    links: [
      {
        text: isZh ? "首页" : "Home",
        url: prefix,
      },
      {
        text: isZh ? "综述样例" : "Sample reviews",
        url: `${prefix}/reports`,
      },
      {
        text: isZh ? "下载" : "Download",
        url: `${prefix}/docs/getting-started#download`,
        active: "none",
      },
    ],
    githubUrl,
  };
}
