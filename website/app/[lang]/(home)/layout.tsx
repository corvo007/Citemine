import { getCopy } from "@/components/Home/Copy";
import { HomeNavbar } from "@/components/Home/Navbar";

export default async function Layout({ params, children }: LayoutProps<"/[lang]">) {
  const { lang } = await params;
  const { nav } = getCopy(lang);

  return (
    <div className="flex min-h-screen flex-col">
      <HomeNavbar lang={lang} copy={nav} />
      <main className="flex-1">{children}</main>
    </div>
  );
}
