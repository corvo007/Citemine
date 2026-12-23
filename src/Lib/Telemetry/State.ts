import { existsSync, readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { writeFileAtomicSync } from "@/Lib/Fs/AtomicWrite";
import { log } from "@/Lib/Logger";
import { resolveTelemetryDir } from "@/Lib/Paths";
import { telemetryStateSchema, type TelemetryState } from "@/Types/Telemetry";

let ephemeralInstallId: string | null = null;

/**
 * This installation's telemetry consent and identity, kept in the fixed per-install telemetry
 * directory: changing or copying a data directory must not carry or reset install ID or consent.
 */
export function telemetryStatePath(): string {
  return join(resolveTelemetryDir(), "telemetry.json");
}

export function readTelemetryState(): TelemetryState {
  const path = telemetryStatePath();
  if (!existsSync(path)) return telemetryStateSchema.parse({});
  try {
    return telemetryStateSchema.parse(JSON.parse(readFileSync(path, "utf8")));
  } catch (err) {
    log.warn({ module: "Telemetry", path, err }, "Telemetry state file could not be read; using defaults");
    return telemetryStateSchema.parse({});
  }
}

function writeTelemetryState(state: TelemetryState): TelemetryState {
  const path = telemetryStatePath();
  const validated = telemetryStateSchema.parse(state);
  try {
    writeFileAtomicSync(path, `${JSON.stringify(validated, null, 2)}\n`);
  } catch (err) {
    // A read-only $HOME (e.g. restricted systemd service) must never crash CiteMine startup.
    log.warn({ module: "Telemetry", path, err }, "Telemetry state could not be persisted");
  }
  return validated;
}

export function updateTelemetryState(patch: Partial<TelemetryState>): TelemetryState {
  return writeTelemetryState({ ...readTelemetryState(), ...patch });
}

/** This installation's ID, created on first use; every event, report and file is filed under it. */
export function ensureInstallId(): string {
  const state = readTelemetryState();
  if (state.installId != null) return state.installId;
  if (ephemeralInstallId != null) return ephemeralInstallId;
  const installId = randomUUID();
  ephemeralInstallId = installId;
  writeTelemetryState({ ...state, installId });
  return installId;
}
