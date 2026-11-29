import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { dirname, join } from "node:path";
import { resolveDataDir } from "@/Lib/Paths";
import { telemetryStateSchema, type TelemetryState } from "@/Types/Telemetry";

/**
 * This installation's telemetry consent and identity, in its own file beside the database: a settings
 * preset copied to another machine must not carry the install ID or the consent with it.
 */
export function telemetryStatePath(): string {
  return join(resolveDataDir(), "telemetry.json");
}

export function readTelemetryState(): TelemetryState {
  const path = telemetryStatePath();
  if (!existsSync(path)) return telemetryStateSchema.parse({});
  return telemetryStateSchema.parse(JSON.parse(readFileSync(path, "utf8")));
}

function writeTelemetryState(state: TelemetryState): TelemetryState {
  const path = telemetryStatePath();
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.tmp`;
  writeFileSync(tmp, JSON.stringify(telemetryStateSchema.parse(state), null, 2), "utf8");
  renameSync(tmp, path);
  return state;
}

export function updateTelemetryState(patch: Partial<TelemetryState>): TelemetryState {
  return writeTelemetryState({ ...readTelemetryState(), ...patch });
}

/**
 * This installation's ID, created on first use: telemetry starts with it (on by default), and feedback,
 * sent whatever the switch says, is filed under it.
 */
export function ensureInstallId(): string {
  const state = readTelemetryState();
  if (state.installId != null) return state.installId;
  const installId = randomUUID();
  writeTelemetryState({ ...state, installId });
  return installId;
}

/** A client showed the notice: it is not shown again. It does not start or stop anything. */
export function acknowledgeTelemetryNotice(): TelemetryState {
  const state = readTelemetryState();
  if (state.noticeShownAt != null) return state;
  return writeTelemetryState({ ...state, noticeShownAt: new Date().toISOString() });
}
