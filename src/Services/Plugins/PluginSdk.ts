/**
 * Staged registration context factory for `@citemine/plugin-sdk`.
 *
 * Bridges runtime plugins to all 7 data & extraction provider categories without exposing
 * `getSettings()`, `db`, `node:fs`, or other providers' credentials.
 */

import { randomBytes } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { basename, dirname } from "node:path";
import { Impit } from "impit";
import { CookieJar } from "tough-cookie";
import { z } from "zod";
import { sniffContent } from "@/Lib/Acquisition/ContentSniff";
import { classifyHtmlBytes } from "@/Lib/Acquisition/HtmlChallengeDetector";
import { BadRequestError, ConflictError, ProviderError } from "@/Lib/Errors/ApiError";
import { createNodeTlsClient, getActiveGlobalProxyUrl, hasCustomNodeCaBundle, http } from "@/Lib/HttpClient";
import { log } from "@/Lib/Logger";
import { ensureBaseFields, fullTextRuleRuntimeSchema, mergeAbortSignal } from "@/Lib/Plugins/PluginContract";
import { invokeWithPluginHandle, type PluginRuntimeHandle } from "@/Lib/Plugins/PluginLoader";
import {
  extractProviderUiDescriptor,
  flaggedFields,
  literalDiscriminator,
  missingRequired,
  sanitizePluginSchemaMeta,
} from "@/Lib/ProviderRouting/ProviderFields";
import {
  isBuiltinProviderId,
  type DatabaseAdapter,
  type DownloadProviderFactory,
  type OcrProviderEntry,
  type PdfSourceProviderFactory,
  type SearchProviderEntry,
} from "@/Lib/ProviderRouting/ProviderRegistry";
import { normalizeProxyUrlForImpit } from "@/Lib/Proxy";
import type { FullTextAdapter, FullTextStrategyRule } from "@/Providers/FullText/Types";
import type { ReferenceAdapter } from "@/Providers/References/Types";
import { getSettings } from "@/Services/Settings";
import { databaseResourceSchema, type DatabaseSourceInfo, type RegisteredPluginDatabaseSource } from "@/Types/Database";
import { PLUGIN_HOST_API_VERSION, pluginIdSchema, type PluginRegisteredProviders } from "@/Types/Plugins";
import type { RegisteredPluginReferenceEntry, RegisteredPluginSchemaEntry } from "@/Types/ProviderSettings";
import {
  PLUGIN_SDK_MODULE,
  pluginUtilities,
  type ClaimedProviderIds,
  type PluginActivationContext,
  type PluginDomainDatabaseSpec,
  type PluginDownloadAdapterSpec,
  type PluginFullTextAdapterSpec,
  type PluginLogger,
  type PluginOcrAdapterSpec,
  type PluginPdfSourceAdapterSpec,
  type PluginSearchAdapterSpec,
  type StagedPluginArtifacts,
} from "./PluginSdkTypes";

export { PLUGIN_SDK_MODULE, pluginUtilities };
export type * from "./PluginSdkTypes";

function createRateLimitedPluginLogger(pluginId: string): PluginLogger {
  let windowStart = Date.now();
  let countInWindow = 0;
  const MAX_PER_10S = 120;

  const allow = (): boolean => {
    const now = Date.now();
    if (now - windowStart >= 10_000) {
      windowStart = now;
      countInWindow = 0;
    }
    countInWindow++;
    return countInWindow <= MAX_PER_10S;
  };

  return {
    debug(msg, extra) {
      if (allow()) log.debug({ ...extra, module: "Plugin", plugin: pluginId }, msg);
    },
    info(msg, extra) {
      if (allow()) log.info({ ...extra, module: "Plugin", plugin: pluginId }, msg);
    },
    warn(msg, extra) {
      if (allow()) log.warn({ ...extra, module: "Plugin", plugin: pluginId }, msg);
    },
    error(msg, extra) {
      if (allow()) log.error({ ...extra, module: "Plugin", plugin: pluginId }, msg);
    },
  };
}

export function createStagedPluginContext(
  pluginId: string,
  handle: PluginRuntimeHandle,
  claimedByOthers: ClaimedProviderIds,
): { ctx: PluginActivationContext; artifacts: StagedPluginArtifacts; seal: () => void } {
  let sealed = false;
  const assertOpen = (): void => {
    if (sealed) {
      throw new BadRequestError(
        `[Plugin:${pluginId}] Registrations are only permitted synchronously or before activate() resolves`,
      );
    }
  };

  const search = new Map<string, SearchProviderEntry>();
  const download = new Map<string, DownloadProviderFactory>();
  const ocr = new Map<string, OcrProviderEntry>();
  const pdfSource = new Map<string, PdfSourceProviderFactory>();
  const reference = new Map<string, ReferenceAdapter>();
  const fullText = new Map<string, FullTextAdapter>();
  const database = new Map<string, DatabaseAdapter>();

  const ocrSchemas: RegisteredPluginSchemaEntry[] = [];
  const searchSchemas: RegisteredPluginSchemaEntry[] = [];
  const downloadSchemas: RegisteredPluginSchemaEntry[] = [];
  const pdfSourceSchemas: RegisteredPluginSchemaEntry[] = [];
  const fullTextSchemas: RegisteredPluginSchemaEntry[] = [];
  const databaseSchemas: RegisteredPluginSchemaEntry[] = [];
  const referenceEntries: RegisteredPluginReferenceEntry[] = [];
  const databaseInfos: RegisteredPluginDatabaseSource[] = [];
  const secretFieldsByProvider: Record<string, string[]> = {};

  const assertFunction = (fn: unknown, label: string): void => {
    if (typeof fn !== "function") {
      throw new BadRequestError(`[Plugin:${pluginId}] ${label} must be a function`);
    }
  };

  const assertIdAvailable = (
    category: keyof ClaimedProviderIds,
    id: string,
    ownMap: ReadonlyMap<string, unknown>,
  ): void => {
    const parsed = pluginIdSchema.safeParse(id);
    if (!parsed.success) {
      throw new BadRequestError(
        `[Plugin:${pluginId}] Invalid ${category} provider ID "${id}": must match /^[a-z0-9][a-z0-9_-]{0,63}$/`,
      );
    }
    if (isBuiltinProviderId(category, id)) {
      throw new ConflictError(`[Plugin:${pluginId}] Cannot override built-in ${category} provider "${id}"`);
    }
    if (category === "reference") {
      // Reference providers share credentials ONLY with same-owner Search providers; block colliding with
      // any built-in Search ID (e.g. "core") or another plugin's Search ID.
      if (isBuiltinProviderId("search", id) || claimedByOthers.search.has(id)) {
        throw new ConflictError(
          `[Plugin:${pluginId}] Reference provider "${id}" conflicts with a Search provider owned by another source`,
        );
      }
    }
    if (category === "search" && claimedByOthers.reference.has(id)) {
      throw new ConflictError(
        `[Plugin:${pluginId}] Search provider "${id}" conflicts with a Reference provider owned by another plugin`,
      );
    }
    if (claimedByOthers[category].has(id) || ownMap.has(id)) {
      throw new ConflictError(`[Plugin:${pluginId}] ${category} provider "${id}" is already registered`);
    }
  };

  const prepareSchema = (
    category: "ocr" | "search" | "download" | "pdfSource" | "fullText" | "database",
    rawSchema: z.ZodObject<z.ZodRawShape>,
    baseDefaults: z.ZodRawShape,
    ownMap: ReadonlyMap<string, unknown>,
  ): { provider: string; schema: z.ZodObject<z.ZodRawShape> } => {
    if (!(rawSchema instanceof z.ZodObject)) {
      throw new BadRequestError(`[Plugin:${pluginId}] ${category} schema must be a z.object(...)`);
    }
    // Sanitize `.meta({ id })` BEFORE `ensureBaseFields` or any validation that could throw, so
    // `z.globalRegistry._idmap` never retains the original plugin schema closure!
    sanitizePluginSchemaMeta(rawSchema);
    const provider = literalDiscriminator(rawSchema, "provider");
    if (provider == null) {
      throw new BadRequestError(`[Plugin:${pluginId}] ${category} schema must declare \`provider: z.literal("<id>")\``);
    }
    assertIdAvailable(category, provider, ownMap);
    const withBase = ensureBaseFields(rawSchema, baseDefaults);
    const sanitized = sanitizePluginSchemaMeta(withBase);
    extractProviderUiDescriptor(sanitized, "plugin", pluginId);
    const secrets = flaggedFields(sanitized, "secret");
    if (secrets.length > 0) {
      const merged = new Set([...(secretFieldsByProvider[provider] ?? []), ...secrets]);
      secretFieldsByProvider[provider] = [...merged];
    }
    return { provider, schema: sanitized };
  };

  const timers = handle.createManagedTimers();
  const pluginLogger = createRateLimitedPluginLogger(pluginId);

  const ctx: PluginActivationContext = {
    pluginId,
    apiVersion: PLUGIN_HOST_API_VERSION,
    signal: handle.lifecycleAc.signal,
    timers,
    log: pluginLogger,
    utils: pluginUtilities,
    http: {
      fetch(url, opts = {}) {
        return http.fetch(url, {
          ...opts,
          signal: mergeAbortSignal(opts.signal ?? undefined, handle.lifecycleAc.signal),
        });
      },
    },
    createCookieJar() {
      return new CookieJar();
    },
    createHttpSession(opts = {}) {
      const jar = opts.cookieJar ?? new CookieJar();
      const timeoutMs = opts.timeoutMs ?? 15_000;
      const explicitProxy =
        opts.proxyUrl != null && opts.proxyUrl.trim().length > 0
          ? normalizeProxyUrlForImpit(opts.proxyUrl.trim())
          : undefined;
      if (hasCustomNodeCaBundle() && explicitProxy == null) {
        const nodeClient = createNodeTlsClient(jar, timeoutMs);
        return {
          fetch(resource, init = {}) {
            return nodeClient.fetch(resource, {
              ...init,
              signal: mergeAbortSignal(init.signal ?? undefined, handle.lifecycleAc.signal),
            });
          },
        };
      }
      const effectiveProxy = explicitProxy ?? getActiveGlobalProxyUrl(opts.targetUrl);
      const client = new Impit({
        ...(opts.browser != null ? { browser: opts.browser } : {}),
        cookieJar: jar,
        timeout: timeoutMs,
        ...(effectiveProxy != null ? { proxyUrl: effectiveProxy } : {}),
      });
      return {
        fetch(resource, init = {}) {
          return client.fetch(resource, {
            ...init,
            signal: mergeAbortSignal(init.signal ?? undefined, handle.lifecycleAc.signal),
          });
        },
      };
    },
    onDispose(fn) {
      handle.addDisposable(fn);
    },
    registerSearch<C = Record<string, unknown>>(spec: PluginSearchAdapterSpec<C>) {
      assertOpen();
      if (spec?.adapter == null || typeof spec.adapter !== "object") {
        throw new BadRequestError(`[Plugin:${pluginId}] registerSearch requires an adapter object`);
      }
      assertFunction(spec.adapter.search, "search adapter.search");
      if (spec.adapter.searchPlan != null) assertFunction(spec.adapter.searchPlan, "search adapter.searchPlan");
      if (spec.adapter.lookupTitles != null) assertFunction(spec.adapter.lookupTitles, "search adapter.lookupTitles");
      const { provider, schema } = prepareSchema(
        "search",
        spec.schema,
        {
          enabled: z.boolean().default(true),
          timeoutMs: z.number().int().positive().default(15_000),
        },
        search,
      );
      const searchPlanFn = spec.adapter.searchPlan;
      const lookupTitlesFn = spec.adapter.lookupTitles;
      const entry: SearchProviderEntry = {
        parallelRewrites: spec.adapter.parallelRewrites === true,
        search: (cfg, plan, plain, limit, sig) =>
          invokeWithPluginHandle(handle, sig, async (s) => {
            const out = await spec.adapter.search(cfg as C, plan, plain, limit, s);
            if (!Array.isArray(out)) {
              throw new ProviderError(`[Plugin:${pluginId}] search() must return an array`, provider, false);
            }
            return out;
          }),
        searchPlan:
          searchPlanFn != null
            ? (cfg, plan, limit, options, sig) =>
                invokeWithPluginHandle(handle, sig, async (s) => {
                  const out = await searchPlanFn(cfg as C, plan, limit, options, s);
                  if (!Array.isArray(out)) {
                    throw new ProviderError(`[Plugin:${pluginId}] searchPlan() must return an array`, provider, false);
                  }
                  return out;
                })
            : null,
        lookupTitles:
          lookupTitlesFn != null
            ? (cfg, titles, sig) => invokeWithPluginHandle(handle, sig, (s) => lookupTitlesFn(cfg as C, titles, s))
            : null,
      };
      search.set(provider, entry);
      searchSchemas.push({ provider, pluginId, schema });
    },
    registerReference(spec) {
      assertOpen();
      if (spec?.adapter == null || typeof spec.adapter !== "object") {
        throw new BadRequestError(`[Plugin:${pluginId}] registerReference requires an adapter object`);
      }
      assertFunction(spec.adapter.paperReferences, "reference adapter.paperReferences");
      assertFunction(spec.adapter.referenceIds, "reference adapter.referenceIds");
      assertFunction(spec.adapter.works, "reference adapter.works");
      assertIdAvailable("reference", spec.provider, reference);
      const title = typeof spec.title === "string" ? spec.title.trim() : "";
      if (title.length === 0) {
        throw new BadRequestError(`[Plugin:${pluginId}] Reference provider "${spec.provider}" requires a title`);
      }
      const wrapped: ReferenceAdapter = {
        paperReferences(paper, limit, cfg, sig) {
          if (handle.aborted || handle.draining) return null;
          const merged = mergeAbortSignal(sig, handle.lifecycleAc.signal);
          const maybePromise = spec.adapter.paperReferences(paper, limit, cfg, merged);
          if (maybePromise == null) return null;
          return invokeWithPluginHandle(handle, sig, () => maybePromise);
        },
        referenceIds: (papers, cfg, sig) =>
          invokeWithPluginHandle(handle, sig, (s) => spec.adapter.referenceIds(papers, cfg, s)),
        works: (ids, cfg, sig) => invokeWithPluginHandle(handle, sig, (s) => spec.adapter.works(ids, cfg, s)),
      };
      reference.set(spec.provider, wrapped);
      referenceEntries.push({ provider: spec.provider, title, pluginId });
    },
    registerPdfSource<C = Record<string, unknown>>(spec: PluginPdfSourceAdapterSpec<C>) {
      assertOpen();
      if (spec?.adapter == null || typeof spec.adapter !== "object") {
        throw new BadRequestError(`[Plugin:${pluginId}] registerPdfSource requires an adapter object`);
      }
      assertFunction(spec.adapter.resolve, "pdfSource adapter.resolve");
      const { provider, schema } = prepareSchema(
        "pdfSource",
        spec.schema,
        {
          enabled: z.boolean().default(true),
          skipHeadValidation: z.boolean().default(false),
        },
        pdfSource,
      );
      pdfSource.set(provider, (cfg, doi, sig) =>
        invokeWithPluginHandle(handle, sig, async (s) => {
          const urls = await spec.adapter.resolve(cfg as C, doi, s);
          if (!Array.isArray(urls) || urls.some((u) => typeof u !== "string")) {
            throw new ProviderError(`[Plugin:${pluginId}] resolve() must return string[]`, provider, false);
          }
          return urls;
        }),
      );
      pdfSourceSchemas.push({ provider, pluginId, schema });
    },
    registerDownload<C = Record<string, unknown>>(spec: PluginDownloadAdapterSpec<C>) {
      assertOpen();
      if (spec?.adapter == null || typeof spec.adapter !== "object") {
        throw new BadRequestError(`[Plugin:${pluginId}] registerDownload requires an adapter object`);
      }
      assertFunction(spec.adapter.download, "download adapter.download");
      const { provider, schema } = prepareSchema(
        "download",
        spec.schema,
        {
          enabled: z.boolean().default(true),
          timeoutMs: z.number().int().positive().default(30_000),
        },
        download,
      );
      const factory: DownloadProviderFactory = (cfg, url, savePath, timeoutMs, sig) =>
        invokeWithPluginHandle(handle, sig, async (s) => {
          const res = await spec.adapter.download({ config: cfg as C, url, timeoutMs, signal: s });
          s.throwIfAborted();
          const status = res?.httpStatus ?? 200;
          if (status < 200 || status >= 300) {
            throw new Error(`PDF download failed: ${status} from ${url}`);
          }
          if (res == null || !(res.bytes instanceof Uint8Array) || res.bytes.byteLength === 0) {
            throw new Error(`PDF download empty: ${url}`);
          }
          const sniffed = sniffContent(res.bytes);
          if (sniffed !== "pdf") {
            const tag = sniffed === "html" ? classifyHtmlBytes(res.bytes, url) : sniffed;
            throw new Error(`Downloaded content is not a PDF (${tag}): ${url}`);
          }
          await mkdir(dirname(savePath), { recursive: true });
          const tmpPath = `${savePath}.${randomBytes(4).toString("hex")}.tmp`;
          try {
            await writeFile(tmpPath, res.bytes);
            s.throwIfAborted();
            await rename(tmpPath, savePath);
          } catch (err) {
            await rm(tmpPath, { force: true }).catch(() => undefined);
            throw err;
          }
          return { httpStatus: status, bodySize: res.bytes.byteLength };
        });
      download.set(provider, factory);
      downloadSchemas.push({ provider, pluginId, schema });
    },
    registerFullText<C = Record<string, unknown>>(spec: PluginFullTextAdapterSpec<C>) {
      assertOpen();
      if (spec?.adapter == null || typeof spec.adapter !== "object") {
        throw new BadRequestError(`[Plugin:${pluginId}] registerFullText requires an adapter object`);
      }
      assertFunction(spec.adapter.extract, "fullText adapter.extract");
      if (!Array.isArray(spec.rules) || spec.rules.length === 0) {
        throw new BadRequestError(`[Plugin:${pluginId}] FullText provider must declare at least one strategy rule`);
      }
      const validatedRules: FullTextStrategyRule[] = spec.rules.map((r) => fullTextRuleRuntimeSchema.parse(r));
      const { provider, schema } = prepareSchema(
        "fullText",
        spec.schema,
        {
          enabled: z.boolean().default(true),
          timeoutMs: z.number().int().positive().default(30_000),
        },
        fullText,
      );
      const wrapped: FullTextAdapter = {
        rules: validatedRules,
        extract: (input) =>
          invokeWithPluginHandle(handle, input.signal, (s) =>
            spec.adapter.extract({
              ...input,
              providerConfig: input.providerConfig as C,
              signal: s,
            }),
          ),
      };
      fullText.set(provider, wrapped);
      fullTextSchemas.push({ provider, pluginId, schema });
    },
    registerOcr<C = Record<string, unknown>>(spec: PluginOcrAdapterSpec<C>) {
      assertOpen();
      if (spec?.adapter == null || typeof spec.adapter !== "object") {
        throw new BadRequestError(`[Plugin:${pluginId}] registerOcr requires an adapter object`);
      }
      assertFunction(spec.adapter.parse, "ocr adapter.parse");
      const { provider, schema } = prepareSchema("ocr", spec.schema, { enabled: z.boolean().default(true) }, ocr);
      const entry: OcrProviderEntry = {
        prewarm: null,
        parse: (cfg, pdfPath, options) =>
          invokeWithPluginHandle(handle, options?.signal, async (s) => {
            const pdfBuf = await readFile(pdfPath);
            s.throwIfAborted();
            const regions = await spec.adapter.parse({
              config: cfg as C,
              pdfBytes: new Uint8Array(pdfBuf.buffer, pdfBuf.byteOffset, pdfBuf.byteLength),
              fileName: basename(pdfPath),
              skipImages: options?.skipImages === true,
              signal: s,
            });
            if (!Array.isArray(regions)) {
              throw new ProviderError(`[Plugin:${pluginId}] parse() must return ContentRegion[]`, provider, false);
            }
            return regions;
          }),
      };
      ocr.set(provider, entry);
      ocrSchemas.push({ provider, pluginId, schema });
    },
    registerDomainDatabase<C = Record<string, unknown>>(spec: PluginDomainDatabaseSpec<C>) {
      assertOpen();
      if (spec?.adapter == null || typeof spec.adapter !== "object") {
        throw new BadRequestError(`[Plugin:${pluginId}] registerDomainDatabase requires an adapter object`);
      }
      assertFunction(spec.adapter.search, "domain database adapter.search");
      assertFunction(spec.adapter.read, "domain database adapter.read");
      if (!(spec.info.mentionPattern instanceof RegExp)) {
        throw new BadRequestError(`[Plugin:${pluginId}] Database "${spec.source}" mentionPattern must be a RegExp`);
      }
      const parsedResources = z
        .array(databaseResourceSchema)
        .default([])
        .parse(spec.info.resources ?? []);
      const info: DatabaseSourceInfo = {
        displayName: z.string().min(1).max(120).parse(spec.info.displayName),
        category: z.enum(["clinical_regulatory", "scientific"]).parse(spec.info.category),
        mentionPattern: spec.info.mentionPattern,
        taxonId: spec.info.taxonId === true,
        resources: parsedResources,
        dataCursorIdPrefix: spec.info.dataCursorIdPrefix ?? null,
      };
      const guide = z.string().min(1).parse(spec.adapter.guide);

      let resolveConfig: () => C = () => ({}) as C;
      let isUsable: (() => boolean) | undefined;
      if (spec.schema != null) {
        if (!(spec.schema instanceof z.ZodObject)) {
          throw new BadRequestError(`[Plugin:${pluginId}] database schema must be a z.object(...)`);
        }
        sanitizePluginSchemaMeta(spec.schema);
        const schemaId = literalDiscriminator(spec.schema, "provider");
        if (schemaId !== spec.source) {
          throw new BadRequestError(
            `[Plugin:${pluginId}] Database schema provider "${schemaId ?? ""}" must match source "${spec.source}"`,
          );
        }
        const curMeta = spec.schema.meta() ?? {};
        const titled =
          typeof curMeta.title === "string" && curMeta.title.length > 0
            ? spec.schema
            : spec.schema.meta({ ...curMeta, title: info.displayName });
        const { schema } = prepareSchema("database", titled, { enabled: z.boolean().default(true) }, database);
        databaseSchemas.push({ provider: spec.source, pluginId, schema });
        const readParsed = () => {
          const saved = getSettings().onlineSearch.databaseProviders.find((p) => p.provider === spec.source);
          return schema.parse(saved ?? { provider: spec.source });
        };
        isUsable = () => {
          const parsed = readParsed();
          return parsed["enabled"] !== false && missingRequired(schema, parsed).length === 0;
        };
        resolveConfig = () => {
          const parsed = readParsed();
          if (parsed["enabled"] === false) {
            throw new BadRequestError(`Database "${info.displayName}" (${spec.source}) is disabled in Settings.`);
          }
          const missing = missingRequired(schema, parsed);
          if (missing.length > 0) {
            throw new BadRequestError(
              `Database "${info.displayName}" (${spec.source}) requires configuration (${missing.join(", ")}) in Settings.`,
            );
          }
          return parsed as C;
        };
      } else {
        assertIdAvailable("database", spec.source, database);
      }

      const wrapped: DatabaseAdapter = {
        guide,
        examples: spec.adapter.examples ?? [],
        ...(spec.adapter.impliedValues != null ? { impliedValues: spec.adapter.impliedValues } : {}),
        ...(isUsable != null ? { isUsable } : {}),
        search: (params, sig) =>
          invokeWithPluginHandle(handle, sig, (s) => spec.adapter.search(params, s, resolveConfig())),
        read: (params, sig) =>
          invokeWithPluginHandle(handle, sig, (s) => spec.adapter.read(params, s, resolveConfig())),
      };
      database.set(spec.source, wrapped);
      databaseInfos.push({ source: spec.source, pluginId, info, ...(isUsable != null ? { isUsable } : {}) });
    },
  };

  const artifacts: StagedPluginArtifacts = {
    search,
    download,
    ocr,
    pdfSource,
    reference,
    fullText,
    database,
    ocrSchemas,
    searchSchemas,
    downloadSchemas,
    pdfSourceSchemas,
    fullTextSchemas,
    databaseSchemas,
    referenceEntries,
    databaseInfos,
    secretFieldsByProvider,
    toRegisteredSummary(): PluginRegisteredProviders {
      return {
        ocr: [...ocr.keys()],
        search: [...search.keys()],
        download: [...download.keys()],
        pdfSource: [...pdfSource.keys()],
        fullText: [...fullText.keys()],
        reference: [...reference.keys()],
        databases: [...database.keys()],
      };
    },
  };

  return {
    ctx: Object.freeze(ctx),
    artifacts,
    seal: () => {
      sealed = true;
    },
  };
}
