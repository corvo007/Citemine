/** Windows reports exception exits as large codes, recognisable in hex (0xC06D007E); POSIX codes stay decimal. */
export function formatExitCode(code: number): string {
  return code > 255 || code < 0 ? `0x${(code >>> 0).toString(16).toUpperCase().padStart(8, "0")}` : String(code);
}
