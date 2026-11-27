import { loader } from "fumadocs-core/source";
import { lucideIconsPlugin } from "fumadocs-core/source/lucide-icons";
import { defineDocs } from "fumadocs-mdx/macro";
import { metaSchema, pageSchema } from "fumadocs-core/source/schema";
import { i18n } from "./i18n";
import { docsRoute } from "./shared";

const docs = defineDocs({
  dir: "content/docs",
  docs: {
    schema: pageSchema,
    postprocess: {
      includeProcessedMarkdown: true,
    },
  },
  meta: {
    schema: metaSchema,
  },
});

export const source = loader({
  i18n,
  baseUrl: docsRoute,
  source: docs.toFumadocsSource(),
  plugins: [lucideIconsPlugin()],
});

export type DocPage = NonNullable<ReturnType<typeof source.getPage>>;

export async function getLLMText(page: DocPage): Promise<string> {
  const processed = await page.data.getText("processed");
  const description = page.data.description ? `\n> ${page.data.description}\n` : "";
  return `# ${page.data.title} (${page.url})${description}\n${processed}`;
}
