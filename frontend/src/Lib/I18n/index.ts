import i18n from "i18next";
import { initReactI18next } from "react-i18next";
import { resources } from "@/Lib/I18n/Resources";
import { notifyDesktopLanguage } from "@/Lib/Platform";

export const LANG_STORAGE_KEY = "citemine.lang";

/** The system's first Chinese or English preference; English for any other language. */
export function systemLanguage(preferred: readonly string[]): "zh" | "en" {
  const first = preferred.map((tag) => tag.toLowerCase()).find((tag) => tag.startsWith("zh") || tag.startsWith("en"));
  return first?.startsWith("zh") === true ? "zh" : "en";
}

/** The language the user chose, else the system's. */
function initialLanguage(): "zh" | "en" {
  const saved = typeof localStorage !== "undefined" ? localStorage.getItem(LANG_STORAGE_KEY) : null;
  if (saved === "en" || saved === "zh") return saved;
  return systemLanguage(typeof navigator !== "undefined" ? navigator.languages : []);
}

i18n.on("languageChanged", (language) => {
  if (typeof document !== "undefined") document.documentElement.lang = language === "zh" ? "zh-CN" : "en";
});

void i18n.use(initReactI18next).init({
  resources,
  lng: initialLanguage(),
  fallbackLng: "en",
  interpolation: { escapeValue: false },
});

/** Switch language and persist the choice across reloads. */
export function setLanguage(lang: "zh" | "en"): void {
  void i18n.changeLanguage(lang);
  if (typeof localStorage !== "undefined") localStorage.setItem(LANG_STORAGE_KEY, lang);
  notifyDesktopLanguage(lang);
}

export { i18n };
