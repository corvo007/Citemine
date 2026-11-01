/** The sections of the settings page, by the names `?section=` uses; links from elsewhere open one. */
export type SettingsSection =
  | "zotero"
  | "providers"
  | "roles"
  | "embedding"
  | "reranker"
  | "search"
  | "retrieval"
  | "ingestion"
  | "deepResearch"
  | "presets"
  | "health";

export const SECTION_LABEL_KEYS: Record<SettingsSection, string> = {
  zotero: "settings.navZotero",
  providers: "settings.navProviders",
  roles: "settings.navRoles",
  embedding: "settings.navEmbedding",
  reranker: "settings.navReranker",
  search: "settings.navSearch",
  retrieval: "settings.navRetrieval",
  ingestion: "settings.navIngestion",
  deepResearch: "settings.navDeepResearch",
  presets: "settings.navPresets",
  health: "settings.navHealth",
};

export function isSettingsSection(value: unknown): value is SettingsSection {
  return typeof value === "string" && Object.hasOwn(SECTION_LABEL_KEYS, value);
}

export function settingsSectionPath(section: SettingsSection): string {
  return `/settings?section=${section}`;
}
