import { z } from "zod";

/** A preset's file name under ${DATA_DIR}/presets. Free of backend imports, so the client checks a name too. */
export const presetNameSchema = z
  .string()
  .regex(/^[A-Za-z0-9_.-]+$/, "Preset names use letters, digits, _ . and - only");
