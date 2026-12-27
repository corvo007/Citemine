/**
 * Runtime plugin compiler & lifecycle handle.
 *
 * Uses `vm.compileFunction(code, ["exports", "require", "module", "__filename", "__dirname"])`
 * in the main V8 realm (without `importModuleDynamically` or `produceCachedData`) so unloaded
 * plugin closures are 100% garbage-collectible while sharing `instanceof Error` / `Uint8Array` /
 * `AbortSignal` / `Zod` prototypes with the host and working identically across `tsx`, ESM bundles,
 * and CJS Node Single Executable Applications (SEA).
 */

import * as nodeCrypto from "node:crypto";
import { readFileSync, statSync } from "node:fs";
import * as nodePath from "node:path";
import * as nodeUrl from "node:url";
import * as nodeUtil from "node:util";
import { compileFunction } from "node:vm";
import * as nodeZlib from "node:zlib";
import * as zodNamespace from "zod";
import { BadRequestError, ProviderError, TimeoutError, isApiError } from "@/Lib/Errors/ApiError";
import { log } from "@/Lib/Logger";

export const MAX_MAIN_BUNDLE_BYTES = 10 * 1024 * 1024;
const DEFAULT_DISPOSE_TIMEOUT_MS = 2_000;
const DEFAULT_MAX_DRAIN_MS = 60_000;

const frozenZod = Object.freeze({ ...zodNamespace });
const SAFE_NODE_BUILTINS: Readonly<Record<string, unknown>> = Object.freeze({
  crypto: nodeCrypto,
  "node:crypto": nodeCrypto,
  url: nodeUrl,
  "node:url": nodeUrl,
  zlib: nodeZlib,
  "node:zlib": nodeZlib,
  util: nodeUtil,
  "node:util": nodeUtil,
  path: nodePath,
  "node:path": nodePath,
});

export interface ManagedPluginTimers {
  setTimeout(callback: () => void, ms: number): NodeJS.Timeout;
  clearTimeout(timer: NodeJS.Timeout | undefined): void;
  setInterval(callback: () => void, ms: number): NodeJS.Timeout;
  clearInterval(timer: NodeJS.Timeout | undefined): void;
  delay(ms: number, signal?: AbortSignal): Promise<void>;
}

/**
 * Per-instance lifecycle controller tracking in-flight calls, managed timers, and LIFO disposables.
 *
 * - On hot-reload (`beginDrain()`): if `activeCalls > 0`, existing HTTP calls finish naturally and
 *   the last call triggers `finalizeTeardown()`; new calls immediately route to the new snapshot.
 * - On disable / uninstall / shutdown (`abortImmediate()`): `lifecycleAc.abort()` fires immediately
 *   so in-flight HTTP calls abort and fall through CiteMine's existing provider cascades.
 */
export class PluginRuntimeHandle {
  readonly pluginId: string;
  readonly lifecycleAc = new AbortController();
  activeCalls = 0;
  draining = false;
  aborted = false;

  private teardownPromise: Promise<void> | null = null;
  private drainCeilingTimer: NodeJS.Timeout | undefined;
  private readonly teardownCallbacks: Array<() => void> = [];
  private readonly disposables: Array<() => void | Promise<void>> = [];
  private readonly timers = new Set<NodeJS.Timeout>();
  private readonly intervals = new Set<NodeJS.Timeout>();

  constructor(pluginId: string) {
    this.pluginId = pluginId;
  }

  onTeardownSettled(cb: () => void): void {
    if (this.teardownPromise != null) {
      void this.teardownPromise.finally(cb);
      return;
    }
    this.teardownCallbacks.push(cb);
  }

  addDisposable(fn: () => void | Promise<void>): void {
    if (this.aborted || this.draining) return;
    this.disposables.push(fn);
  }

  createManagedTimers(): ManagedPluginTimers {
    return {
      setTimeout: (callback: () => void, ms: number): NodeJS.Timeout => {
        const handle = globalThis.setTimeout(() => {
          this.timers.delete(handle);
          if (!this.aborted) callback();
        }, ms);
        this.timers.add(handle);
        return handle;
      },
      clearTimeout: (timer: NodeJS.Timeout | undefined): void => {
        if (timer == null) return;
        globalThis.clearTimeout(timer);
        this.timers.delete(timer);
      },
      setInterval: (callback: () => void, ms: number): NodeJS.Timeout => {
        const handle = globalThis.setInterval(() => {
          if (this.aborted) {
            globalThis.clearInterval(handle);
            this.intervals.delete(handle);
            return;
          }
          callback();
        }, ms);
        handle.unref();
        this.intervals.add(handle);
        return handle;
      },
      clearInterval: (timer: NodeJS.Timeout | undefined): void => {
        if (timer == null) return;
        globalThis.clearInterval(timer);
        this.intervals.delete(timer);
      },
      delay: (ms: number, signal?: AbortSignal): Promise<void> => {
        const merged = signal != null ? AbortSignal.any([signal, this.lifecycleAc.signal]) : this.lifecycleAc.signal;
        if (merged.aborted) {
          const abortErr = new Error(`[Plugin:${this.pluginId}] delay aborted`);
          abortErr.name = "AbortError";
          return Promise.reject(abortErr);
        }
        return new Promise<void>((resolve, reject) => {
          const onAbort = (): void => {
            globalThis.clearTimeout(timer);
            this.timers.delete(timer);
            const abortErr = new Error(`[Plugin:${this.pluginId}] delay aborted`);
            abortErr.name = "AbortError";
            reject(abortErr);
          };
          const timer = globalThis.setTimeout(() => {
            this.timers.delete(timer);
            merged.removeEventListener("abort", onAbort);
            resolve();
          }, ms);
          this.timers.add(timer);
          merged.addEventListener("abort", onAbort, { once: true });
        });
      },
    };
  }

  /** Graceful per-call drain used on reload/upgrade: finishes any in-flight call (up to `maxDrainMs`), then disposes. */
  beginDrain(timeoutMs = DEFAULT_DISPOSE_TIMEOUT_MS, maxDrainMs = DEFAULT_MAX_DRAIN_MS): Promise<void> {
    this.draining = true;
    if (this.activeCalls === 0) {
      return this.finalizeTeardown(timeoutMs);
    }
    if (this.drainCeilingTimer == null && this.teardownPromise == null) {
      this.drainCeilingTimer = globalThis.setTimeout(() => {
        this.drainCeilingTimer = undefined;
        log.warn(
          { module: "Plugin", plugin: this.pluginId, activeCalls: this.activeCalls },
          `Plugin "${this.pluginId}" drain exceeded ${maxDrainMs}ms ceiling; forcing teardown`,
        );
        void this.finalizeTeardown(timeoutMs);
      }, maxDrainMs);
      this.drainCeilingTimer.unref();
    }
    return Promise.resolve();
  }

  /** Immediate cancellation used on disable, uninstall, activation failure, or daemon shutdown. */
  abortImmediate(timeoutMs = DEFAULT_DISPOSE_TIMEOUT_MS): Promise<void> {
    this.aborted = true;
    this.draining = true;
    if (!this.lifecycleAc.signal.aborted) {
      this.lifecycleAc.abort();
    }
    return this.finalizeTeardown(timeoutMs);
  }

  finalizeTeardown(timeoutMs = DEFAULT_DISPOSE_TIMEOUT_MS): Promise<void> {
    if (this.teardownPromise != null) return this.teardownPromise;
    this.aborted = true;
    this.draining = true;
    if (this.drainCeilingTimer != null) {
      globalThis.clearTimeout(this.drainCeilingTimer);
      this.drainCeilingTimer = undefined;
    }
    if (!this.lifecycleAc.signal.aborted) {
      this.lifecycleAc.abort();
    }
    for (const timer of this.timers) globalThis.clearTimeout(timer);
    this.timers.clear();
    for (const interval of this.intervals) globalThis.clearInterval(interval);
    this.intervals.clear();

    const notifySettled = (): void => {
      const cbs = this.teardownCallbacks.splice(0, this.teardownCallbacks.length);
      for (const cb of cbs) {
        try {
          cb();
        } catch (err) {
          log.warn({ module: "Plugin", plugin: this.pluginId, err }, "Plugin teardown observer failed");
        }
      }
    };

    const hooks = this.disposables.splice(0, this.disposables.length).reverse();
    if (hooks.length === 0) {
      this.teardownPromise = Promise.resolve().finally(notifySettled);
      return this.teardownPromise;
    }

    const runHooks = async (): Promise<void> => {
      for (const hook of hooks) {
        try {
          await hook();
        } catch (err) {
          log.warn(
            { module: "Plugin", plugin: this.pluginId, err },
            `Plugin "${this.pluginId}" onDispose hook threw during teardown`,
          );
        }
      }
    };

    let timeoutHandle: NodeJS.Timeout | undefined;
    const ceiling = new Promise<void>((resolve) => {
      timeoutHandle = globalThis.setTimeout(() => {
        log.warn(
          { module: "Plugin", plugin: this.pluginId },
          `Plugin "${this.pluginId}" teardown exceeded ${timeoutMs}ms ceiling; continuing`,
        );
        resolve();
      }, timeoutMs);
      timeoutHandle.unref();
    });

    this.teardownPromise = Promise.race([runHooks(), ceiling]).finally(() => {
      if (timeoutHandle != null) globalThis.clearTimeout(timeoutHandle);
      notifySettled();
    });
    return this.teardownPromise;
  }
}

export function attachPluginAttribution(err: unknown, pluginId: string): Error {
  const prefix = `[Plugin:${pluginId}]`;
  if (err instanceof Error) {
    if (err.name === "AbortError") return err;
    if (!err.message.includes(prefix)) {
      err.message = `${prefix} ${err.message}`;
    }
    return err;
  }
  return new ProviderError(`${prefix} ${String(err)}`, pluginId, false);
}

/**
 * Wrap a single async adapter call with reference-counted draining, `AbortSignal.any` merging,
 * and automatic `[Plugin:<id>]` attribution.
 */
export async function invokeWithPluginHandle<T>(
  handle: PluginRuntimeHandle,
  callerSignal: AbortSignal | undefined,
  fn: (signal: AbortSignal) => Promise<T>,
): Promise<T> {
  if (handle.aborted || handle.draining) {
    throw new ProviderError(
      `[Plugin:${handle.pluginId}] Plugin instance is retiring or unloaded`,
      handle.pluginId,
      false,
    );
  }
  callerSignal?.throwIfAborted();
  handle.activeCalls++;
  const signal =
    callerSignal != null ? AbortSignal.any([callerSignal, handle.lifecycleAc.signal]) : handle.lifecycleAc.signal;
  try {
    const result = await fn(signal);
    callerSignal?.throwIfAborted();
    if (handle.aborted || handle.lifecycleAc.signal.aborted) {
      throw new ProviderError(`[Plugin:${handle.pluginId}] Aborted due to plugin unload`, handle.pluginId, false);
    }
    return result;
  } catch (err) {
    callerSignal?.throwIfAborted();
    if (handle.lifecycleAc.signal.aborted && !isApiError(err)) {
      throw new ProviderError(`[Plugin:${handle.pluginId}] Aborted due to plugin unload`, handle.pluginId, false);
    }
    throw attachPluginAttribution(err, handle.pluginId);
  } finally {
    handle.activeCalls--;
    if (handle.draining && handle.activeCalls === 0) {
      void handle.finalizeTeardown();
    }
  }
}

export function createPluginRequire(pluginId: string, sdkModule: unknown): (specifier: string) => unknown {
  const req = (specifier: string): unknown => {
    if (specifier === "@citemine/plugin-sdk") return sdkModule;
    if (specifier === "zod") return frozenZod;
    if (Object.hasOwn(SAFE_NODE_BUILTINS, specifier)) {
      return SAFE_NODE_BUILTINS[specifier];
    }
    throw new Error(`[Plugin:${pluginId}] Disallowed require("${specifier}")`);
  };
  return req;
}

export type CompiledPluginActivate<Ctx> = (ctx: Ctx) => void | Promise<void>;

function getObjectProperty(obj: object, key: string): unknown {
  for (const [k, v] of Object.entries(obj)) {
    if (k === key) return v;
  }
  return undefined;
}

/**
 * Read `<pluginDir>/<mainFile>`, compile via `vm.compileFunction`, evaluate top-level CJS module
 * wrapper with the capability-scoped `require`, and extract `exports.activate`.
 */
export function compilePluginEntrypoint<Ctx>(
  pluginId: string,
  pluginDir: string,
  mainFile: string,
  sdkModule: unknown,
  virtualDir: string = pluginDir,
): CompiledPluginActivate<Ctx> {
  const mainPath = nodePath.join(pluginDir, mainFile);
  const virtualMainPath = nodePath.join(virtualDir, mainFile);
  let stat;
  try {
    stat = statSync(mainPath);
  } catch {
    throw new BadRequestError(`[Plugin:${pluginId}] Entrypoint "${mainFile}" not found`);
  }
  if (!stat.isFile()) {
    throw new BadRequestError(`[Plugin:${pluginId}] Entrypoint "${mainFile}" is not a regular file`);
  }
  if (stat.size > MAX_MAIN_BUNDLE_BYTES) {
    throw new BadRequestError(`[Plugin:${pluginId}] Entrypoint "${mainFile}" exceeds 10 MB limit`);
  }

  const rawCode = readFileSync(mainPath, "utf8");
  const code = rawCode.startsWith("#!") ? rawCode.replace(/^#![^\r\n]*/, "") : rawCode;

  const compiled = compileFunction(code, ["exports", "require", "module", "__filename", "__dirname"], {
    filename: virtualMainPath,
  }) as (
    exportsObj: object,
    requireFn: (id: string) => unknown,
    moduleObj: { exports: unknown },
    filename: string,
    dirname: string,
  ) => void;

  const exportsObj: object = {};
  const moduleObj: { exports: unknown } = { exports: exportsObj };
  const pluginRequire = createPluginRequire(pluginId, sdkModule);

  compiled(exportsObj, pluginRequire, moduleObj, virtualMainPath, virtualDir);

  const exported = moduleObj.exports;
  if (typeof exported === "function") {
    return exported as CompiledPluginActivate<Ctx>;
  }
  if (exported != null && typeof exported === "object") {
    const activateProp = getObjectProperty(exported, "activate");
    if (typeof activateProp === "function") {
      return activateProp as CompiledPluginActivate<Ctx>;
    }
    const def = getObjectProperty(exported, "default");
    if (typeof def === "function") {
      return def as CompiledPluginActivate<Ctx>;
    }
    if (def != null && typeof def === "object") {
      const defActivate = getObjectProperty(def, "activate");
      if (typeof defActivate === "function") {
        return defActivate as CompiledPluginActivate<Ctx>;
      }
    }
  }
  throw new BadRequestError(`[Plugin:${pluginId}] "${mainFile}" must export an activate(ctx) function`);
}

export async function runWithActivationTimeout(
  pluginId: string,
  invokeActivate: () => void | Promise<void>,
  timeoutMs: number,
): Promise<void> {
  let timer: NodeJS.Timeout | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = globalThis.setTimeout(() => {
      reject(new TimeoutError(`[Plugin:${pluginId}] activate() timed out after ${timeoutMs}ms`, pluginId));
    }, timeoutMs);
    timer.unref();
  });
  try {
    await Promise.race([Promise.resolve().then(invokeActivate), deadline]);
  } finally {
    if (timer != null) globalThis.clearTimeout(timer);
  }
}
