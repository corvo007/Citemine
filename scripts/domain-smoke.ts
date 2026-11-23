/**
 * Live smoke check of every search_database source, from the samples each provider ships.
 *
 *   yarn test:domain              all sources
 *   yarn test:domain uniprot geo  only these
 *
 * Per sample: the search returns hits; the record reads; for sources with their own formatter,
 * every non-null raw leaf value appears in the rendered sections (except values the source declares
 * it writes implicitly), core sections exist, and the default read lists every section. Per source:
 * the shared optional parameters it does not declare are rejected before any request.
 */
import { listDatabaseProviders } from "@/Lib/ProviderRouting/ProviderRegistry";
import { readDatabase, searchDatabase } from "@/Providers/Domain/Databases";
import { formatDatabaseRecord } from "@/Providers/Domain/DatabaseShared";
import { BadRequestError } from "@/Lib/Errors/ApiError";
import { DATABASE_SOURCES, type DatabaseRecord } from "@/Types/Database";

type Json = DatabaseRecord["raw"];
function leafValues(value: Json, out: string[] = []): string[] {
  if (Array.isArray(value)) value.forEach((item) => leafValues(item, out));
  else if (value != null && typeof value === "object") Object.values(value).forEach((item) => leafValues(item, out));
  // A multi-line leaf (SOFT text, extracted page text) is checked line by line: sections may split it.
  else if (value != null)
    out.push(
      ...String(value)
        .split(/\r?\n/u)
        .map((line) => line.trim())
        .filter((line) => line.length > 0),
    );
  return out;
}
async function rejects(run: () => Promise<unknown>): Promise<boolean> {
  try {
    await run();
    return false;
  } catch (error) {
    return error instanceof BadRequestError;
  }
}

const only = new Set(process.argv.slice(2));
const failures: string[] = [];
const fail = (message: string): void => {
  failures.push(message);
  console.log("  FAIL " + message);
};

for (const provider of listDatabaseProviders()) {
  const { source } = provider;
  if (only.size > 0 && !only.has(source)) continue;
  console.log(source);
  const info = DATABASE_SOURCES[source];
  if (!info.taxonId && !(await rejects(() => searchDatabase({ source, query: "x", pageSize: 1, taxonId: 9606 }))))
    fail(`${source}: taxonId accepted though not declared`);
  if (
    info.resources.length === 0 &&
    !(await rejects(() => searchDatabase({ source, query: "x", pageSize: 1, resource: "target" })))
  )
    fail(`${source}: resource accepted though not declared`);
  if (info.dataCursorIdPrefix == null && !(await rejects(() => readDatabase({ source, id: "x", dataCursor: "x" }))))
    fail(`${source}: dataCursor accepted though not declared`);

  for (const example of provider.examples) {
    try {
      const page = await searchDatabase({
        source,
        query: example.query,
        pageSize: 3,
        ...(example.taxonId == null ? {} : { taxonId: example.taxonId }),
        ...(example.resource == null ? {} : { resource: example.resource }),
      });
      if (page.items.length === 0) fail(`${source}: search "${example.query}" returned no hits`);
      const record = await readDatabase({ source, id: example.id });
      const core = record.coreSections ?? [];
      // IDs and titles are shown to the reader too (index, "### title"), so a value may sit in one.
      const all = record.sections.map((s) => [s.id, s.title, s.text].join("\n")).join("\n");
      let note = `${record.sections.length} sections, ${all.length} characters`;
      if (core.length > 0) {
        const implied = new Set(provider.impliedValues ?? []);
        const missing = [...new Set(leafValues(record.raw))].filter((leaf) => !implied.has(leaf) && !all.includes(leaf));
        if (missing.length > 0)
          fail(`${source} ${example.id}: ${missing.length} raw values missing, e.g. ${JSON.stringify(missing.slice(0, 3))}`);
        const view = formatDatabaseRecord(record, { maxChars: 16000 });
        const unlisted = record.sections.filter((section) => !view.includes(`- ${section.id}: `));
        if (unlisted.length > 0) fail(`${source} ${example.id}: default read does not list ${unlisted.map((s) => s.id)}`);
        const coreChars = record.sections
          .filter((section) => core.includes(section.id))
          .reduce((sum, section) => sum + section.text.length, 0);
        note += `, core ${core.join("/")} ${coreChars} characters`;
      }
      console.log(`  ok ${example.id}: ${note}`);
    } catch (error) {
      fail(`${source} ${example.id}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
}

console.log(failures.length === 0 ? "\nAll checks passed." : `\n${failures.length} failure(s).`);
process.exitCode = failures.length === 0 ? 0 : 1;
