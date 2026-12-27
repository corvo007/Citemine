import type { Command } from "commander";
import { z } from "zod";
import { ensureDaemon, daemonFetch } from "@/Lib/Server/DaemonClient";
import { mcpDatabaseSearchSchema, mcpDatabaseReadSchema, databaseRecordSchema } from "@/Types/Database";
import {
  searchTrialsBodySchema,
  getTrialBodySchema,
  getDrugLabelBodySchema,
  getDrugSafetyBodySchema,
  type TrialSearchPage,
  type ClinicalTrialDetail,
  type FdaDrugLabelLookup,
  type FdaAdverseEventSummary,
} from "@/Types/Domain";
import { formatDatabaseRecord } from "@/Providers/Domain/DatabaseShared";
import { formatTrialList, formatTrialDetail } from "@/Providers/Domain/ClinicalTrialsFormat";
import { formatDrugLabelLookup, formatDrugSafety } from "@/Providers/Domain/OpenFdaFormat";

const optionsSchema = z.object({
  params: z.string().default("{}"),
  json: z.boolean().default(false),
  cursor: z.string().optional(),
  dataCursor: z.string().optional(),
  section: z.string().optional(),
  maxChars: z.coerce.number().optional(),
  pageSize: z.coerce.number().optional(),
  taxonId: z.coerce.number().optional(),
  resource: z.string().optional(),
});
function parameters(options: unknown) {
  const p = optionsSchema.parse(options);
  const extra = z.record(z.string(), z.json()).parse(JSON.parse(p.params));
  return {
    options: p,
    body: {
      ...extra,
      ...Object.fromEntries(
        Object.entries(p).filter(([key, value]) => !["params", "json"].includes(key) && value != null),
      ),
    },
  };
}
function print(value: unknown): void {
  process.stdout.write((typeof value === "string" ? value : JSON.stringify(value, null, 2)) + "\n");
}
function common(command: Command): Command {
  return command
    .option("--params <json>", "Additional validated API parameters", "{}")
    .option("--json", "Return the full structured response")
    .option("--cursor <cursor>", "Continue a previous page")
    .option("--data-cursor <cursor>", "Open Targets underlying evidence nextDataCursor")
    .option("--page-size <n>", "Search page size")
    .option("--section <name>", "Record section or raw")
    .option("--max-chars <n>", "Text page size (1000–16000)");
}
export function registerDomainCommands(program: Command, signal: AbortSignal): void {
  const domain = program.command("domain").description("Query public scientific databases and read complete records");
  domain.command("guide").action(async () => {
    await ensureDaemon();
    print(await daemonFetch("/api/domain/databases/guide", { signal }));
  });
  common(domain.command("search <source> <query>"))
    .option("--taxon-id <id>", "NCBI organism ID")
    .option("--resource <type>", "Source-specific resource")
    .action(async (source: string, query: string, opts: unknown) => {
      const { body } = parameters(opts),
        params = mcpDatabaseSearchSchema.parse({ ...body, source, query });
      await ensureDaemon();
      print(await daemonFetch("/api/domain/databases/search", { body: params, signal }));
    });
  common(domain.command("read <source> <id>")).action(async (source: string, id: string, opts: unknown) => {
    const { body, options } = parameters(opts),
      params = mcpDatabaseReadSchema.parse({ ...body, source, id });
    await ensureDaemon();
    const record = databaseRecordSchema.parse(
      await daemonFetch("/api/domain/databases/read", { body: params, signal }),
    );
    print(options.json ? record : formatDatabaseRecord(record, params));
  });
  common(domain.command("trials <term>")).action(async (term: string, opts: unknown) => {
    const { body, options } = parameters(opts),
      params = searchTrialsBodySchema.parse({ ...body, term });
    await ensureDaemon();
    const page = await daemonFetch<TrialSearchPage>("/api/domain/clinical-trials/search", { body: params, signal });
    print(options.json ? page : formatTrialList(page.trials, page));
  });
  common(domain.command("trial <nctId>")).action(async (nctId: string, opts: unknown) => {
    const { body, options } = parameters(opts),
      params = getTrialBodySchema.parse({ ...body, nctId });
    await ensureDaemon();
    const { trial } = await daemonFetch<{ trial: ClinicalTrialDetail | null }>("/api/domain/clinical-trials/detail", {
      body: params,
      signal,
    });
    print(options.json ? trial : trial == null ? "Trial not found." : formatTrialDetail(trial, undefined, params));
  });
  common(domain.command("label"))
    .description("FDA SPL discovery/read; supply drugName or setId in --params")
    .action(async (opts: unknown) => {
      const { body, options } = parameters(opts),
        params = getDrugLabelBodySchema.parse(body);
      await ensureDaemon();
      const { result } = await daemonFetch<{ result: FdaDrugLabelLookup }>("/api/domain/fda/drug-label", {
        body: params,
        signal,
      });
      print(options.json ? result : formatDrugLabelLookup(result, params.sections, params));
    });
  common(domain.command("safety <drugName>")).action(async (drugName: string, opts: unknown) => {
    const { body, options } = parameters(opts),
      params = getDrugSafetyBodySchema.parse({ ...body, drugName });
    await ensureDaemon();
    const { summary } = await daemonFetch<{ summary: FdaAdverseEventSummary | null }>("/api/domain/fda/drug-safety", {
      body: params,
      signal,
    });
    print(options.json ? summary : summary == null ? "No matching reports." : formatDrugSafety(summary));
  });
}
