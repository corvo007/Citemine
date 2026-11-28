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

/** The notice has been shown: the install ID exists from now on, never before. */
export function acknowledgeTelemetryNotice(): TelemetryState {
  const state = readTelemetryState();
  if (state.noticeShownAt != null && state.installId != null) return state;
  return writeTelemetryState({
    ...state,
    installId: state.installId ?? randomUUID(),
    noticeShownAt: state.noticeShownAt ?? new Date().toISOString(),
  });
}
