/**
 * Runtime Provider Plugin Manager — serialized zero-restart hot-reload, `.zip` atomic installation,
 * symlink-safe uninstallation, retiring-handle lifecycle tracking, and bounded shutdown draining.
 */

import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, renameSync, rmSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { z } from "zod";
import { BadRequestError, NotFoundError, isApiError } from "@/Lib/Errors/ApiError";
import { errorText } from "@/Lib/Errors/ErrorContext";
import { log } from "@/Lib/Logger";
import { resolvePluginsDir } from "@/Lib/Paths";
import type { PluginRuntimeHandle } from "@/Lib/Plugins/PluginLoader";
import { extractPluginZipToStaging } from "@/Lib/Plugins/PluginZip";
import { buildProviderCatalog } from "@/Lib/ProviderRouting/ProviderRegistry";
import {
  assertPluginImportAllowed,
  computeDirFingerprint,
  isPluginSafeMode,
  openPluginsDirectory,
  pathExistsLexically,
  readPluginState,
  removePluginTargetOnUninstall,
  safeRemovePathSync,
  sweepStagingAndTrash,
  writePluginState,
} from "@/Services/Plugins/PluginDiskState";
import { reconcilePluginsDirectory, stagePluginFromDir } from "@/Services/Plugins/PluginReconciler";
import {
  allProviderIdsOfSlot,
  allProviderIdsOfSummary,
  collectClaimedByOthers,
  commitActiveSlotsToRegistries,
  type LoadedPluginSlot,
} from "@/Services/Plugins/PluginRegistryCommit";
import { purgePluginProvidersFromSettings } from "@/Services/Settings";
import {
  PLUGIN_HOST_API_VERSION,
  pluginIdSchema,
  pluginListResponseSchema,
  pluginManifestEnvelopeSchema,
  pluginManifestSchema,
  pluginMutationResponseSchema,
  type PluginInfo,
  type PluginListResponse,
  type PluginManifest,
  type PluginMutationResponse,
} from "@/Types/Plugins";
import { getSchemaRegistryVersion } from "@/Types/ProviderSettings";

export { isPluginSafeMode, openPluginsDirectory };

const SHUTDOWN_TIMEOUT_MS = 2_000;

const activeSlots = new Map<string, LoadedPluginSlot>();
const retiringHandlesByPlugin = new Map<string, Set<PluginRuntimeHandle>>();
let currentPluginInfos: PluginInfo[] = [];

// ─── Single-concurrency async mutex ───

let mutexTail: Promise<void> = Promise.resolve();

function runExclusive<T>(task: () => Promise<T>): Promise<T> {
  const result = mutexTail.then(task, task);
  mutexTail = result.then(
    () => undefined,
    () => undefined,
  );
  return result;
}

// ─── Retiring generation tracking (H7) ───

function trackRetiringHandle(pluginId: string, handle: PluginRuntimeHandle): void {
  let set = retiringHandlesByPlugin.get(pluginId);
  if (set == null) {
    set = new Set<PluginRuntimeHandle>();
    retiringHandlesByPlugin.set(pluginId, set);
  }
  set.add(handle);
  handle.onTeardownSettled(() => {
    const cur = retiringHandlesByPlugin.get(pluginId);
    if (cur != null) {
      cur.delete(handle);
      if (cur.size === 0) retiringHandlesByPlugin.delete(pluginId);
    }
  });
}

function abortRetiringGenerations(pluginId: string, timeoutMs?: number): Array<Promise<void>> {
  const set = retiringHandlesByPlugin.get(pluginId);
  if (set == null || set.size === 0) return [];
  retiringHandlesByPlugin.delete(pluginId);
  return [...set].map((h) => h.abortImmediate(timeoutMs));
}

// ─── Live SSE update subscribers ───

type PluginUpdateListener = (payload: { registryVersion: number }) => void;
const updateListeners = new Set<PluginUpdateListener>();

export function subscribePluginUpdates(listener: PluginUpdateListener): () => void {
  updateListeners.add(listener);
  return () => {
    updateListeners.delete(listener);
  };
}

function broadcastPluginsUpdated(): void {
  const payload = { registryVersion: getSchemaRegistryVersion() };
  for (const listener of updateListeners) {
    try {
      listener(payload);
    } catch (err) {
      log.warn({ module: "PluginManager", err }, "Plugin update SSE observer failed");
    }
  }
}

async function reconcilePluginsInternal(forcePluginIds?: ReadonlySet<string>): Promise<void> {
  const nextInfos = await reconcilePluginsDirectory({
    pluginsDir: resolvePluginsDir(),
    activeSlots,
    currentInfosCount: currentPluginInfos.length,
    forcePluginIds,
    trackRetiringHandle,
    abortRetiringGenerations,
  });
  if (nextInfos != null) currentPluginInfos = nextInfos;
}

function buildMutationResponse(): PluginMutationResponse {
  return pluginMutationResponseSchema.parse({
    pluginsDir: resolvePluginsDir(),
    safeMode: isPluginSafeMode(),
    plugins: currentPluginInfos,
    providerCatalog: buildProviderCatalog(),
  });
}

// ─── Public Lifecycle & Management Operations ───

export async function initializePlugins(): Promise<void> {
  await runExclusive(async () => {
    const pluginsDir = resolvePluginsDir();
    if (existsSync(pluginsDir)) sweepStagingAndTrash(pluginsDir);
    await reconcilePluginsInternal();
    const activeCount = currentPluginInfos.filter((p) => p.status === "active").length;
    if (currentPluginInfos.length > 0) {
      log.info(
        { module: "PluginManager", active: activeCount, discovered: currentPluginInfos.length },
        `Initialized runtime plugins (${activeCount}/${currentPluginInfos.length} active)`,
      );
    }
  });
}

export function getPluginListResponse(): PluginListResponse {
  return pluginListResponseSchema.parse({
    pluginsDir: resolvePluginsDir(),
    safeMode: isPluginSafeMode(),
    plugins: currentPluginInfos,
  });
}

export function listPluginInfos(): PluginInfo[] {
  return currentPluginInfos;
}

export async function reloadAllPlugins(): Promise<PluginMutationResponse> {
  return runExclusive(async () => {
    await reconcilePluginsInternal();
    broadcastPluginsUpdated();
    return buildMutationResponse();
  });
}

export async function reloadSinglePlugin(pluginId: string): Promise<PluginMutationResponse> {
  const id = pluginIdSchema.parse(pluginId);
  return runExclusive(async () => {
    if (!pathExistsLexically(join(resolvePluginsDir(), id))) {
      throw new NotFoundError(`Plugin "${id}" not found`);
    }
    await reconcilePluginsInternal(new Set([id]));
    broadcastPluginsUpdated();
    return buildMutationResponse();
  });
}

export async function setPluginEnabled(pluginId: string, enabled: boolean): Promise<PluginMutationResponse> {
  const id = pluginIdSchema.parse(pluginId);
  return runExclusive(async () => {
    const pluginsDir = resolvePluginsDir();
    if (!pathExistsLexically(join(pluginsDir, id))) {
      throw new NotFoundError(`Plugin "${id}" not found`);
    }
    const state = readPluginState(pluginsDir);
    state.enabled[id] = enabled;
    writePluginState(pluginsDir, state);
    if (!enabled) {
      void Promise.allSettled(abortRetiringGenerations(id));
    }
    await reconcilePluginsInternal();
    broadcastPluginsUpdated();
    return buildMutationResponse();
  });
}

export async function importPluginZip(zipBytes: Uint8Array): Promise<PluginMutationResponse> {
  assertPluginImportAllowed();
  return runExclusive(async () => {
    assertPluginImportAllowed();
    const pluginsDir = resolvePluginsDir();
    mkdirSync(pluginsDir, { recursive: true });
    const stagingRoot = join(pluginsDir, ".staging");
    const { stageDir, manifestRaw } = extractPluginZipToStaging(zipBytes, stagingRoot);

    let manifest: PluginManifest;
    let finalDir = "";
    try {
      const envParsed = pluginManifestEnvelopeSchema.safeParse(manifestRaw);
      if (!envParsed.success) {
        throw new BadRequestError(`Invalid manifest.json: ${z.prettifyError(envParsed.error)}`);
      }
      if (envParsed.data.apiVersion !== PLUGIN_HOST_API_VERSION) {
        throw new BadRequestError(
          `Incompatible plugin apiVersion "${envParsed.data.apiVersion}" (host requires "${PLUGIN_HOST_API_VERSION}")`,
        );
      }
      manifest = pluginManifestSchema.parse(envParsed.data);
      finalDir = join(pluginsDir, manifest.id);
      if (dirname(resolve(finalDir)) !== resolve(pluginsDir)) {
        throw new BadRequestError("Invalid plugin target path");
      }
    } catch (err) {
      rmSync(stageDir, { recursive: true, force: true });
      throw err;
    }

    const state = readPluginState(pluginsDir);
    const shouldEnable = state.enabled[manifest.id] ?? true;
    const claimed = collectClaimedByOthers(activeSlots, manifest.id, state.registeredProviders);
    let fingerprint: string;
    let stagedSlot: LoadedPluginSlot | null = null;
    try {
      fingerprint = computeDirFingerprint(stageDir, manifest.main);
      if (shouldEnable) {
        stagedSlot = await stagePluginFromDir(stageDir, manifest, fingerprint, false, claimed, finalDir);
      }
    } catch (err) {
      rmSync(stageDir, { recursive: true, force: true });
      throw isApiError(err) ? err : new BadRequestError(`Plugin activation failed: ${errorText(err)}`);
    }

    let backupDir: string | null = null;
    if (pathExistsLexically(finalDir)) {
      backupDir = join(stagingRoot, `backup-${manifest.id}-${randomBytes(4).toString("hex")}`);
      renameSync(finalDir, backupDir);
    }

    const prevSlot = activeSlots.get(manifest.id);
    try {
      renameSync(stageDir, finalDir);
      const nextSlots = new Map(activeSlots);
      const touched = new Set<string>();
      if (prevSlot != null) {
        for (const p of allProviderIdsOfSlot(prevSlot)) touched.add(p);
      }
      if (stagedSlot != null) {
        for (const p of allProviderIdsOfSlot(stagedSlot)) touched.add(p);
        nextSlots.set(manifest.id, stagedSlot);
        state.registeredProviders[manifest.id] = stagedSlot.artifacts.toRegisteredSummary();
      } else {
        nextSlots.delete(manifest.id);
      }
      state.enabled[manifest.id] = shouldEnable;

      commitActiveSlotsToRegistries(nextSlots, touched);
      writePluginState(pluginsDir, state);

      activeSlots.clear();
      for (const [k, v] of nextSlots) activeSlots.set(k, v);
      if (prevSlot != null) {
        trackRetiringHandle(manifest.id, prevSlot.handle);
        void prevSlot.handle.beginDrain();
      }
    } catch (err) {
      if (stagedSlot != null) await stagedSlot.handle.abortImmediate(1_000);
      rmSync(stageDir, { recursive: true, force: true });
      try {
        safeRemovePathSync(finalDir, pluginsDir);
      } catch (rmErr) {
        log.warn({ module: "PluginManager", err: rmErr }, "Rollback cleanup of target dir failed");
      }
      if (backupDir != null && pathExistsLexically(backupDir)) {
        try {
          renameSync(backupDir, finalDir);
        } catch (restoreErr) {
          log.error({ module: "PluginManager", err: restoreErr }, "Failed to restore plugin backup dir on rollback");
        }
      }
      throw isApiError(err) ? err : new BadRequestError(`Plugin installation failed: ${errorText(err)}`);
    }

    if (backupDir != null) {
      try {
        safeRemovePathSync(backupDir, pluginsDir);
      } catch (err) {
        log.warn({ module: "PluginManager", err }, "Deferred cleanup of plugin upgrade backup to next startup");
      }
    }

    await reconcilePluginsInternal();
    broadcastPluginsUpdated();
    return buildMutationResponse();
  });
}

export async function uninstallPlugin(
  pluginId: string,
  opts: { purgeSettings?: boolean } = {},
): Promise<PluginMutationResponse> {
  const id = pluginIdSchema.parse(pluginId);
  return runExclusive(async () => {
    const pluginsDir = resolvePluginsDir();
    const targetPath = join(pluginsDir, id);
    if (dirname(resolve(targetPath)) !== resolve(pluginsDir) || resolve(targetPath) === resolve(pluginsDir)) {
      throw new BadRequestError("Invalid plugin path");
    }

    const existsOnDisk = pathExistsLexically(targetPath);
    const prevSlot = activeSlots.get(id);
    const state = existsSync(pluginsDir) ? readPluginState(pluginsDir) : { enabled: {}, registeredProviders: {} };
    const persistedProviders = state.registeredProviders[id] ?? null;

    if (
      !existsOnDisk &&
      prevSlot == null &&
      persistedProviders == null &&
      !currentPluginInfos.some((p) => p.id === id)
    ) {
      throw new NotFoundError(`Plugin "${id}" not found`);
    }

    const prevProviders = prevSlot != null ? prevSlot.artifacts.toRegisteredSummary() : persistedProviders;
    const touched = new Set<string>(prevProviders != null ? allProviderIdsOfSummary(prevProviders) : []);

    await removePluginTargetOnUninstall(id, targetPath, pluginsDir);

    if (prevSlot != null) {
      activeSlots.delete(id);
      void prevSlot.handle.abortImmediate();
    }
    void Promise.allSettled(abortRetiringGenerations(id));

    if (existsSync(pluginsDir)) {
      let stateDirty = false;
      if (id in state.enabled) {
        delete state.enabled[id];
        stateDirty = true;
      }
      if (opts.purgeSettings === true && id in state.registeredProviders) {
        delete state.registeredProviders[id];
        stateDirty = true;
      }
      if (stateDirty) writePluginState(pluginsDir, state);
    }

    await reconcilePluginsInternal();
    commitActiveSlotsToRegistries(activeSlots, touched);

    if (opts.purgeSettings === true && prevProviders != null) {
      purgePluginProvidersFromSettings(prevProviders);
    }

    broadcastPluginsUpdated();
    return buildMutationResponse();
  });
}

export async function shutdownPlugins(): Promise<void> {
  const handles: PluginRuntimeHandle[] = [...activeSlots.values()].map((s) => s.handle);
  activeSlots.clear();
  for (const set of retiringHandlesByPlugin.values()) {
    for (const h of set) handles.push(h);
  }
  retiringHandlesByPlugin.clear();
  if (handles.length === 0) return;

  let timer: NodeJS.Timeout | undefined;
  const ceiling = new Promise<void>((resolve) => {
    timer = globalThis.setTimeout(() => resolve(), SHUTDOWN_TIMEOUT_MS);
    timer.unref();
  });
  try {
    await Promise.race([
      Promise.allSettled(handles.map((h) => h.abortImmediate(SHUTDOWN_TIMEOUT_MS))).then(() => undefined),
      ceiling,
    ]);
  } finally {
    if (timer != null) globalThis.clearTimeout(timer);
  }
}
