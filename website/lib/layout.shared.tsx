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

export function baseOptions(_locale: string): BaseLayoutProps {
  return {
    nav: {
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
    githubUrl,
  };
}
