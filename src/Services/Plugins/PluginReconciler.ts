/**
 * Directory discovery, stage-and-validate activation, and transactional 3-way reconciliation
 * for runtime Provider plugins.
 */

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { BadRequestError } from "@/Lib/Errors/ApiError";
import { errorText } from "@/Lib/Errors/ErrorContext";
import { log } from "@/Lib/Logger";
import { PluginRuntimeHandle, compilePluginEntrypoint, runWithActivationTimeout } from "@/Lib/Plugins/PluginLoader";
import {
  computeDirFingerprint,
  isPluginSafeMode,
  readPluginState,
  writePluginState,
} from "@/Services/Plugins/PluginDiskState";
import {
  allProviderIdsOfSlot,
  collectClaimedByOthers,
  commitActiveSlotsToRegistries,
  validateStagedSlotBeforeCommit,
  type LoadedPluginSlot,
} from "@/Services/Plugins/PluginRegistryCommit";
import {
  PLUGIN_SDK_MODULE,
  createStagedPluginContext,
  type ClaimedProviderIds,
  type PluginActivationContext,
} from "@/Services/Plugins/PluginSdk";
import {
  EMPTY_PLUGIN_REGISTERED_PROVIDERS,
  PLUGIN_HOST_API_VERSION,
  pluginIdSchema,
  pluginManifestEnvelopeSchema,
  pluginManifestSchema,
  type PluginInfo,
  type PluginManifest,
} from "@/Types/Plugins";

const ACTIVATE_TIMEOUT_MS = 5_000;

export async function stagePluginFromDir(
  pluginDir: string,
  manifest: PluginManifest,
  fingerprint: string,
  isSymlink: boolean,
  claimedByOthers: ClaimedProviderIds,
  virtualDir: string = pluginDir,
): Promise<LoadedPluginSlot> {
  const handle = new PluginRuntimeHandle(manifest.id);
  const { ctx, artifacts, seal } = createStagedPluginContext(manifest.id, handle, claimedByOthers);
  try {
    const activate = compilePluginEntrypoint<PluginActivationContext>(
      manifest.id,
      pluginDir,
      manifest.main,
      PLUGIN_SDK_MODULE,
      virtualDir,
    );
    await runWithActivationTimeout(manifest.id, () => activate(ctx), ACTIVATE_TIMEOUT_MS);
    seal();
    const slot: LoadedPluginSlot = { id: manifest.id, fingerprint, manifest, isSymlink, handle, artifacts };
    validateStagedSlotBeforeCommit(slot);
    return slot;
  } catch (err) {
    seal();
    await handle.abortImmediate(1_000);
    throw err;
  }
}

export interface ReconcilePluginsParams {
  pluginsDir: string;
  activeSlots: Map<string, LoadedPluginSlot>;
  currentInfosCount: number;
  forcePluginIds?: ReadonlySet<string>;
  trackRetiringHandle: (pluginId: string, handle: PluginRuntimeHandle) => void;
  abortRetiringGenerations: (pluginId: string) => Array<Promise<void>>;
}

export async function reconcilePluginsDirectory(params: ReconcilePluginsParams): Promise<PluginInfo[] | null> {
  const { pluginsDir, activeSlots, currentInfosCount, forcePluginIds, trackRetiringHandle, abortRetiringGenerations } =
    params;
  if (!existsSync(pluginsDir) && activeSlots.size === 0 && currentInfosCount === 0) return null;

  const state = readPluginState(pluginsDir);
  const safeMode = isPluginSafeMode();
  const entries = existsSync(pluginsDir) ? readdirSync(pluginsDir, { withFileTypes: true }) : [];

  const nextSlots = new Map<string, LoadedPluginSlot>(activeSlots);
  const handlesToDrain: Array<{ pluginId: string; handle: PluginRuntimeHandle }> = [];
  const handlesToAbort: Array<{ pluginId: string; handle: PluginRuntimeHandle }> = [];
  const seenIds = new Set<string>();
  const nextInfos: PluginInfo[] = [];
  const touchedProviders = new Set<string>();
  let stateOwnershipChanged = false;

  const scheduleAbortSlot = (dirName: string): void => {
    const prev = nextSlots.get(dirName);
    if (prev != null) {
      for (const p of allProviderIdsOfSlot(prev)) touchedProviders.add(p);
      nextSlots.delete(dirName);
      handlesToAbort.push({ pluginId: dirName, handle: prev.handle });
    }
    void abortRetiringGenerations(dirName);
  };

  const keepExistingOnReloadFailure = (existing: LoadedPluginSlot, isSymlink: boolean, reason: string): void => {
    nextInfos.push({
      id: existing.id,
      name: existing.manifest.name,
      version: existing.manifest.version,
      apiVersion: existing.manifest.apiVersion,
      description: existing.manifest.description,
      author: existing.manifest.author,
      enabled: true,
      status: "active",
      isSymlink,
      registeredProviders: existing.artifacts.toRegisteredSummary(),
      error: `Reload failed (keeping v${existing.manifest.version} active): ${reason}`,
    });
  };

  for (const dirent of [...entries].sort((a, b) => a.name.localeCompare(b.name))) {
    const dirName = dirent.name;
    if (dirName.startsWith(".") || dirName === "state.json") continue;
    if (!pluginIdSchema.safeParse(dirName).success) {
      log.warn({ module: "PluginManager", dirName }, `Skipping invalid plugin folder name "${dirName}"`);
      continue;
    }

    const pluginDir = join(pluginsDir, dirName);
    const isSymlink = dirent.isSymbolicLink();
    const existing = nextSlots.get(dirName);
    const enabled = state.enabled[dirName] !== false;

    if (isSymlink) {
      try {
        if (!statSync(pluginDir).isDirectory()) continue;
      } catch (err) {
        seenIds.add(dirName);
        if (existing != null && enabled && !safeMode) {
          keepExistingOnReloadFailure(existing, true, `Broken symbolic link: ${errorText(err)}`);
        } else {
          scheduleAbortSlot(dirName);
          nextInfos.push({
            id: dirName,
            name: dirName,
            version: "0.0.0",
            apiVersion: PLUGIN_HOST_API_VERSION,
            description: "",
            author: "",
            enabled,
            status: "error",
            isSymlink: true,
            registeredProviders: state.registeredProviders[dirName] ?? EMPTY_PLUGIN_REGISTERED_PROVIDERS,
            error: `Broken symbolic link: ${errorText(err)}`,
          });
        }
        continue;
      }
    } else if (!dirent.isDirectory()) {
      continue;
    }

    seenIds.add(dirName);
    let envelope;
    try {
      const rawJson: unknown = JSON.parse(readFileSync(join(pluginDir, "manifest.json"), "utf8"));
      envelope = pluginManifestEnvelopeSchema.parse(rawJson);
      if (envelope.id !== dirName) {
        throw new BadRequestError(`manifest.json id "${envelope.id}" must match folder name "${dirName}"`);
      }
    } catch (err) {
      if (existing != null && enabled && !safeMode) {
        log.warn({ module: "PluginManager", plugin: dirName, err }, "Reload manifest invalid; keeping active slot");
        keepExistingOnReloadFailure(existing, isSymlink, `Invalid manifest.json: ${errorText(err)}`);
      } else {
        scheduleAbortSlot(dirName);
        nextInfos.push({
          id: dirName,
          name: dirName,
          version: "0.0.0",
          apiVersion: "unknown",
          description: "",
          author: "",
          enabled,
          status: "error",
          isSymlink,
          registeredProviders: state.registeredProviders[dirName] ?? EMPTY_PLUGIN_REGISTERED_PROVIDERS,
          error: `Invalid manifest.json: ${errorText(err)}`,
        });
      }
      continue;
    }

    if (envelope.apiVersion !== PLUGIN_HOST_API_VERSION) {
      const msg = `Incompatible apiVersion "${envelope.apiVersion}" (host requires "${PLUGIN_HOST_API_VERSION}")`;
      if (existing != null && enabled && !safeMode) {
        log.warn({ module: "PluginManager", plugin: dirName }, `${msg}; keeping previous active slot`);
        keepExistingOnReloadFailure(existing, isSymlink, msg);
      } else {
        scheduleAbortSlot(dirName);
        nextInfos.push({
          id: envelope.id,
          name: envelope.name,
          version: envelope.version,
          apiVersion: envelope.apiVersion,
          description: envelope.description,
          author: envelope.author,
          enabled,
          status: "incompatible",
          isSymlink,
          registeredProviders: state.registeredProviders[dirName] ?? EMPTY_PLUGIN_REGISTERED_PROVIDERS,
          error: msg,
        });
      }
      continue;
    }

    const manifest = pluginManifestSchema.parse(envelope);
    if (!enabled || safeMode) {
      scheduleAbortSlot(dirName);
      nextInfos.push({
        id: manifest.id,
        name: manifest.name,
        version: manifest.version,
        apiVersion: manifest.apiVersion,
        description: manifest.description,
        author: manifest.author,
        enabled,
        status: "disabled",
        isSymlink,
        registeredProviders: state.registeredProviders[dirName] ?? EMPTY_PLUGIN_REGISTERED_PROVIDERS,
        ...(safeMode ? { error: "Skipped because CITEMINE_SAFE_MODE=1 is active" } : {}),
      });
      continue;
    }

    const forced = forcePluginIds?.has(dirName) === true;
    try {
      const fingerprint = computeDirFingerprint(pluginDir, manifest.main);
      if (existing != null && !forced && existing.fingerprint === fingerprint) {
        nextInfos.push({
          id: manifest.id,
          name: manifest.name,
          version: manifest.version,
          apiVersion: manifest.apiVersion,
          description: manifest.description,
          author: manifest.author,
          enabled: true,
          status: "active",
          isSymlink,
          registeredProviders: existing.artifacts.toRegisteredSummary(),
        });
        continue;
      }

      const staged = await stagePluginFromDir(
        pluginDir,
        manifest,
        fingerprint,
        isSymlink,
        collectClaimedByOthers(nextSlots, dirName, state.registeredProviders),
      );
      if (existing != null) {
        for (const p of allProviderIdsOfSlot(existing)) touchedProviders.add(p);
        handlesToDrain.push({ pluginId: dirName, handle: existing.handle });
      }
      for (const p of allProviderIdsOfSlot(staged)) touchedProviders.add(p);
      nextSlots.set(dirName, staged);
      const summary = staged.artifacts.toRegisteredSummary();
      if (JSON.stringify(state.registeredProviders[dirName]) !== JSON.stringify(summary)) {
        state.registeredProviders[dirName] = summary;
        stateOwnershipChanged = true;
      }
      nextInfos.push({
        id: manifest.id,
        name: manifest.name,
        version: manifest.version,
        apiVersion: manifest.apiVersion,
        description: manifest.description,
        author: manifest.author,
        enabled: true,
        status: "active",
        isSymlink,
        registeredProviders: summary,
      });
    } catch (err) {
      log.warn({ module: "PluginManager", plugin: dirName, err }, `Failed to load plugin "${dirName}"`);
      if (existing != null) {
        keepExistingOnReloadFailure(existing, isSymlink, errorText(err));
      } else {
        nextInfos.push({
          id: manifest.id,
          name: manifest.name,
          version: manifest.version,
          apiVersion: manifest.apiVersion,
          description: manifest.description,
          author: manifest.author,
          enabled: true,
          status: "error",
          isSymlink,
          registeredProviders: state.registeredProviders[dirName] ?? EMPTY_PLUGIN_REGISTERED_PROVIDERS,
          error: errorText(err),
        });
      }
    }
  }

  for (const oldId of [...nextSlots.keys()]) {
    if (!seenIds.has(oldId)) scheduleAbortSlot(oldId);
  }

  // Publish the new registry snapshot BEFORE draining/aborting retired handles!
  commitActiveSlotsToRegistries(nextSlots, touchedProviders);
  activeSlots.clear();
  for (const [k, v] of nextSlots) activeSlots.set(k, v);

  if (stateOwnershipChanged && existsSync(pluginsDir)) {
    try {
      writePluginState(pluginsDir, state);
    } catch (err) {
      log.warn({ module: "PluginManager", err }, "Could not persist plugin provider ownership table");
    }
  }

  for (const { pluginId, handle } of handlesToDrain) {
    trackRetiringHandle(pluginId, handle);
    void handle.beginDrain();
  }
  for (const { handle } of handlesToAbort) {
    void handle.abortImmediate();
  }

  return nextInfos;
}
