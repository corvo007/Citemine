import { HomeLayout } from "fumadocs-ui/layouts/home";
import { getCopy } from "@/components/Home/Copy";
import { baseOptions } from "@/lib/layout.shared";
import { releasesUrl } from "@/lib/shared";

export default async function Layout({ params, children }: LayoutProps<"/[lang]">) {
  const { lang } = await params;
  const { nav } = getCopy(lang);

  return (
    <HomeLayout
      {...baseOptions(lang)}
      links={[
        { text: nav.docs, url: `/${lang}/docs`, active: "nested-url" },
        {
          type: "custom",
          secondary: true,
          children: (
            <a
              href={releasesUrl}
              className="inline-flex h-8 items-center rounded-md bg-fd-primary px-3.5 text-sm font-semibold text-fd-primary-foreground transition-[filter] hover:brightness-110 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-fd-ring"
            >
              {nav.download}
            </a>
          ),
        },
      ]}
    >
      {children}
    </HomeLayout>
  );
}
