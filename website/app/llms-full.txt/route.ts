import { getLLMText, source } from "@/lib/source";

export const revalidate = false;

export async function GET() {
  const pages = [...source.getPages("zh"), ...source.getPages("en")];
  const sections = await Promise.all(pages.map(getLLMText));

  return new Response(sections.join("\n\n---\n\n"), {
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
    },
  });
}
