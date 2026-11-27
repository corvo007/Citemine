import "../global.css";
import { i18nProvider } from "fumadocs-ui/i18n";
import { RootProvider } from "fumadocs-ui/provider/next";
import type { Metadata, Viewport } from "next";
import { Inter, Source_Serif_4 } from "next/font/google";
import localFont from "next/font/local";
import { translations } from "@/lib/layout.shared";

const inter = Inter({ subsets: ["latin"], variable: "--font-inter" });
const sourceSerif = Source_Serif_4({ subsets: ["latin"], variable: "--font-source-serif" });
// Noto Serif SC cut down to the characters the Chinese titles use (scripts/subset-display-font.mjs).
const displaySc = localFont({
  src: "../fonts/DisplaySC.woff2",
  weight: "600",
  variable: "--font-display-sc",
  preload: false,
});

export const metadata: Metadata = {
  title: {
    default: "CiteMine",
    template: "%s | CiteMine",
  },
  icons: { icon: "/logo.svg" },
};

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f6f5f1" },
    { media: "(prefers-color-scheme: dark)", color: "#131416" },
  ],
};

export default async function Layout({ params, children }: LayoutProps<"/[lang]">) {
  const { lang } = await params;

  return (
    <html
      lang={lang}
      data-scroll-behavior="smooth"
      className={`${inter.variable} ${sourceSerif.variable} ${displaySc.variable}`}
      suppressHydrationWarning
    >
      <body className="flex min-h-screen flex-col font-sans antialiased">
        <RootProvider i18n={i18nProvider(translations, lang)}>{children}</RootProvider>
      </body>
    </html>
  );
}
