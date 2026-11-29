import os from "node:os";
import { execFileSync } from "node:child_process";
import { readFileSync, statfsSync } from "node:fs";
import { log } from "@/Lib/Logger";
import { resolveDataDir } from "@/Lib/Paths";
import { sentrySetScope } from "@/Lib/Telemetry/Sentry";
import { setNativeCrashTags } from "@/Lib/Native/CrashReporting";
import { isTelemetryActive, track } from "@/Lib/Telemetry/Telemetry";
import type { EventProperties, LocalSystemInfo } from "@/Types/Telemetry";

/**
 * The machine a failure happened on, for crash reports and usage: the OS by its product version (macOS
 * 15.2, Windows build, Linux distribution), whether x64 code runs translated (Rosetta, Windows on Arm)
 * or in a virtual machine, the CPU and memory, free space where the data lives, and, once local PDF
 * extraction has loaded its models, the CPU features, GPUs and backends the native addon runs on.
 *
 * Sent once as `system_info` (and again with the native part as `local_extraction_system`), and set on
 * the Sentry scope and the native crash reporter so every later report carries it.
 */

function run(command: string, args: string[]): string | null {
  try {
    return execFileSync(command, args, { encoding: "utf8", timeout: 3000, windowsHide: true }).trim();
  } catch (err) {
    log.debug({ module: "SystemInfo", command, err }, "System probe failed");
    return null;
  }
}

function linuxRelease(): string | null {
  try {
    const text = readFileSync("/etc/os-release", "utf8");
    return /^PRETTY_NAME="?([^"\n]+)"?/m.exec(text)?.[1] ?? null;
  } catch (err) {
    log.debug({ module: "SystemInfo", err }, "No /etc/os-release");
    return null;
  }
}

/** macOS 15.2 / Windows 10.0.26100 / Ubuntu 24.04.1 LTS. */
function osProduct(): string {
  if (process.platform === "darwin") return `macOS ${run("sw_vers", ["-productVersion"]) ?? os.release()}`;
  if (process.platform === "win32") return `Windows ${os.version()} ${os.release()}`;
  return linuxRelease() ?? `${os.type()} ${os.release()}`;
}

/** x64 code on an Arm machine: Rosetta 2 on macOS, Prism on Windows on Arm. */
function translated(): boolean | null {
  if (process.arch !== "x64") return false;
  if (process.platform === "darwin") return run("sysctl", ["-in", "sysctl.proc_translated"]) === "1";
  if (process.platform === "win32") {
    const machine = process.env["PROCESSOR_ARCHITEW6432"] ?? process.env["PROCESSOR_ARCHITECTURE"];
    return machine === "ARM64";
  }
  return null;
}

/** The hypervisor the OS reports, if any (best effort; null when it cannot tell). */
function virtualMachine(): string | null {
  if (process.platform === "darwin") return run("sysctl", ["-in", "kern.hv_vmm_present"]) === "1" ? "yes" : "no";
  if (process.platform === "linux") {
    try {
      const flags = readFileSync("/proc/cpuinfo", "utf8");
      return /\bhypervisor\b/.test(flags) ? (run("systemd-detect-virt", []) ?? "yes") : "no";
    } catch (err) {
      log.debug({ module: "SystemInfo", err }, "No /proc/cpuinfo");
      return null;
    }
  }
  return null;
}

function freeDiskGb(): number | null {
  try {
    const fs = statfsSync(resolveDataDir());
    return Math.round((fs.bavail * fs.bsize) / 1024 ** 3);
  } catch (err) {
    log.debug({ module: "SystemInfo", err }, "Free space unknown");
    return null;
  }
}

export interface MachineSummary {
  os_product: string;
  os_release: string;
  arch: string;
  translated: boolean | null;
  virtual_machine: string | null;
  cpu_model: string | null;
  cpu_speed_mhz: number | null;
  cpu_count: number;
  memory_gb: number;
  free_memory_gb: number;
  data_disk_free_gb: number | null;
  node_version: string;
  electron_version: string | null;
}

export function machineSummary(): MachineSummary {
  const cpu = os.cpus()[0];
  return {
    os_product: osProduct(),
    os_release: os.release(),
    arch: process.arch,
    translated: translated(),
    virtual_machine: virtualMachine(),
    cpu_model: cpu?.model.trim() ?? null,
    cpu_speed_mhz: cpu?.speed ?? null,
    cpu_count: os.cpus().length,
    memory_gb: Math.round(os.totalmem() / 1024 ** 3),
    free_memory_gb: Math.round(os.freemem() / 1024 ** 3),
    data_disk_free_gb: freeDiskGb(),
    node_version: process.version,
    electron_version: process.env["CITEMINE_ELECTRON_VERSION"] ?? null,
  };
}

/** `system_info` and the Sentry scope, once telemetry is on. */
export function reportMachine(): void {
  if (!isTelemetryActive()) return;
  const machine = machineSummary();
  track("system_info", { ...machine });
  sentrySetScope(
    {
      os_product: machine.os_product,
      translated: String(machine.translated),
      virtual_machine: machine.virtual_machine ?? "unknown",
      memory_gb: String(machine.memory_gb),
    },
    { machine: { ...machine } },
  );
  setNativeCrashTags({ os_product: machine.os_product, cpu_model: machine.cpu_model ?? "unknown" });
}

const GPU_TYPE = ["discrete", "integrated", "virtual", "software"];
const GPU_VENDOR: Record<number, string> = {
  0x1002: "AMD",
  0x10de: "NVIDIA",
  0x8086: "Intel",
  0x106b: "Apple",
  0x5143: "Qualcomm",
  0x13b5: "Arm",
};

/** Vulkan's packed version: major.minor.patch. */
function vulkanVersion(value: number): string {
  return `${value >>> 22}.${(value >>> 12) & 0x3ff}.${value & 0xfff}`;
}

/**
 * What local extraction runs on, from the extraction thread once its models are loaded: the CPU
 * features docext can use, the Vulkan devices, and the layout / table backends (with why the GPU was
 * refused, when it was). An event, Sentry tags and native crash tags, so a slow or crashing extraction
 * is read against the hardware it ran on.
 */
export function reportLocalExtractionSystem(info: LocalSystemInfo): void {
  const features = Object.entries(info.cpu)
    .filter(([name, value]) => value === true && name !== "count" && name !== "bigCount")
    .map(([name]) => name);
  const gpus = info.gpus.map(
    (gpu) =>
      `${gpu.name} [${GPU_VENDOR[gpu.vendorId] ?? `0x${gpu.vendorId.toString(16)}`} ${GPU_TYPE[gpu.type] ?? gpu.type}] driver ${gpu.driverVersion} vulkan ${vulkanVersion(gpu.apiVersion)}`,
  );
  log.info(
    { module: "LocalExtractor", layout: info.layoutBackend, table: info.tableBackend, features, gpus },
    `Local extraction on ${info.layoutBackend ?? "?"} (layout) / ${info.tableBackend ?? "?"} (tables)`,
  );
  if (!isTelemetryActive()) return;
  const properties: EventProperties = {
    layout_backend: info.layoutBackend,
    layout_fallback_reason: info.layoutFallbackReason,
    table_backend: info.tableBackend,
    ort_version: info.ortVersion,
    cpu_features: features,
    gpu_count: info.gpus.length,
    gpus,
  };
  track("local_extraction_system", properties);
  const tags = {
    layout_backend: info.layoutBackend ?? "none",
    table_backend: info.tableBackend ?? "none",
    gpu: info.gpus[0]?.name ?? "none",
    cpu_avx2: String(info.cpu["avx2"] ?? "n/a"),
  };
  sentrySetScope(tags, { local_extraction: { ...properties } });
  setNativeCrashTags(tags);
}
