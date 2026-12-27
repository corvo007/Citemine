import { buildIngestionBody, buildRetrievalBody, buildSearchBody } from "@/Features/Settings/Payloads";
import type { SettingsResponse, StoredSettings } from "@/Lib/Api/Types";
import type { SettingsSection } from "@/Lib/SettingsSections";

/**
 * The settings page edits a draft of the stored settings, and each section saves its own part of it.
 * A section holds unsaved edits when the part its Save would write differs from the saved one; a
 * section is taken back from the saved settings without touching the other sections' edits.
 */
interface SectionPart {
  /** What the section's Save writes, read from drafts or from the saved settings alike. */
  written: (settings: StoredSettings) => unknown;
  /** The drafts with this section's part taken from `saved`. */
  takeBack: (drafts: StoredSettings, saved: StoredSettings) => StoredSettings;
}

const SECTION_PARTS: Record<SettingsSection, SectionPart | null> = {
  providers: {
    written: (settings) => settings.llmProviders,
    takeBack: (drafts, saved) => ({ ...drafts, llmProviders: saved.llmProviders }),
  },
  roles: {
    written: (settings) => settings.llmRoleAssignments,
    takeBack: (drafts, saved) => ({ ...drafts, llmRoleAssignments: saved.llmRoleAssignments }),
  },
  embedding: {
    written: (settings) => settings.embedding,
    takeBack: (drafts, saved) => ({ ...drafts, embedding: saved.embedding }),
  },
  reranker: {
    written: (settings) => settings.reranker,
    takeBack: (drafts, saved) => ({ ...drafts, reranker: saved.reranker }),
  },
  search: {
    written: (settings) => buildSearchBody(settings.onlineSearch, settings.contactEmail, settings.journalQuality),
    takeBack: (drafts, saved) => ({
      ...drafts,
      onlineSearch: saved.onlineSearch,
      contactEmail: saved.contactEmail,
      journalQuality: saved.journalQuality,
    }),
  },
  // Local recall and ingestion each save a part of `retrieval`, so each takes back only its part.
  retrieval: {
    written: (settings) => buildRetrievalBody(settings.retrieval),
    takeBack: (drafts, saved) => ({
      ...drafts,
      retrieval: { ...drafts.retrieval, ...buildRetrievalBody(saved.retrieval).retrieval },
    }),
  },
  ingestion: {
    written: (settings) => buildIngestionBody(settings.ocr, settings.retrieval),
    takeBack: (drafts, saved) => {
      const { ocr, minArticleWords, skipImages } = buildIngestionBody(saved.ocr, saved.retrieval);
      return { ...drafts, ocr, retrieval: { ...drafts.retrieval, minArticleWords, skipImages } };
    },
  },
  deepResearch: {
    written: (settings) => settings.deepResearch,
    takeBack: (drafts, saved) => ({ ...drafts, deepResearch: saved.deepResearch }),
  },
  zotero: {
    written: (settings) => settings.zotero,
    takeBack: (drafts, saved) => ({ ...drafts, zotero: saved.zotero }),
  },
  // Nothing to save: presets act on the saved settings, plugins hot-apply immediately, and health / logs / about only read state.
  plugins: null,
  network: null,
  presets: null,
  mcp: null,
  health: null,
  logs: null,
  server: null,
  about: null,
};

/** The stored part of the loaded settings: what the sections edit, and what a preset snapshots. */
export function storedSettingsOf(settings: SettingsResponse): StoredSettings {
  return {
    contactEmail: settings.contactEmail,
    network: settings.network,
    zotero: settings.zotero,
    llmProviders: settings.llmProviders,
    llmRoleAssignments: settings.llmRoleAssignments,
    embedding: settings.embedding,
    reranker: settings.reranker,
    ocr: settings.ocr,
    retrieval: settings.retrieval,
    journalQuality: settings.journalQuality,
    onlineSearch: settings.onlineSearch,
    deepResearch: settings.deepResearch,
    ...(settings.pluginSecretFields != null ? { pluginSecretFields: settings.pluginSecretFields } : {}),
  };
}

/**
 * Refresh any section in `drafts` that has no unsaved edits compared to `prevSaved` when the server
 * settings update externally (e.g. after a plugin hot-reload or cross-tab mutation).
 */
export function refreshCleanDraftSections(
  drafts: StoredSettings,
  prevSaved: StoredSettings,
  nextSaved: StoredSettings,
): StoredSettings {
  let updated = drafts;
  for (const key of Object.keys(SECTION_PARTS) as SettingsSection[]) {
    if (!hasUnsavedEdits(key, drafts, prevSaved)) {
      updated = takeSavedSection(updated, key, nextSaved);
    }
  }
  return {
    ...updated,
    ...(nextSaved.pluginSecretFields != null ? { pluginSecretFields: nextSaved.pluginSecretFields } : {}),
  };
}

/** Whether saving the section would change the saved settings. */
export function hasUnsavedEdits(section: SettingsSection, drafts: StoredSettings, saved: StoredSettings): boolean {
  const part = SECTION_PARTS[section];
  return part != null && !sameJson(part.written(drafts), part.written(saved));
}

/** The drafts with one section taken back from the saved settings; the other sections keep their edits. */
export function takeSavedSection(drafts: StoredSettings, section: SettingsSection, saved: StoredSettings): StoredSettings {
  return SECTION_PARTS[section]?.takeBack(drafts, saved) ?? drafts;
}

/** Equal as JSON bodies are: a key whose value is undefined counts as absent, and key order does not matter. */
function sameJson(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a) || Array.isArray(b)) {
    return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((item, index) => sameJson(item, b[index]));
  }
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
  const left = new Map<string, unknown>(Object.entries(a));
  const right = new Map<string, unknown>(Object.entries(b));
  return [...new Set([...left.keys(), ...right.keys()])].every((key) => sameJson(left.get(key), right.get(key)));
}
