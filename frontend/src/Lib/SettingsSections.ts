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
  | "plugins"
  | "network"
  | "mcp"
  | "server"
  | "health"
  | "logs"
  | "about";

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
  plugins: "settings.navPlugins",
  network: "settings.navNetwork",
  mcp: "settings.navMcp",
  server: "settings.navServer",
  health: "settings.navHealth",
  logs: "settings.navLogs",
  about: "settings.navAbout",
};

export function isSettingsSection(value: unknown): value is SettingsSection {
  return typeof value === "string" && Object.hasOwn(SECTION_LABEL_KEYS, value);
}

export function settingsSectionPath(section: SettingsSection, params?: Record<string, string>): string {
  const query = new URLSearchParams({ section, ...params });
  return `/settings?${query.toString()}`;
}
