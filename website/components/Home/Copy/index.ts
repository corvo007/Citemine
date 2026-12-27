import { en } from "./En";
import type { HomeCopy } from "./Types";
import { zh } from "./Zh";

export type { HomeCopy };

export function getCopy(lang: string): HomeCopy {
  return lang === "en" ? en : zh;
}
