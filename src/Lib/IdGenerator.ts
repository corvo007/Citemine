import { randomBytes } from "node:crypto";

export function generateId(): string {
  return `ctx-${randomBytes(6).toString("hex")}`;
}
