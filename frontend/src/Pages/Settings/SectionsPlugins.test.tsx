import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { api } from "@/Lib/Api/Client";
import type {
  JournalQualityConfig,
  OnlineSearchConfig,
  PluginListResponse,
  PluginMutationResponse,
  ProviderCatalog,
} from "@/Lib/Api/Types";
import { DEFAULT_BUILTIN_PROVIDER_CATALOG } from "@/Pages/Settings/Factories";
import { PluginsSection } from "@/Pages/Settings/SectionsPlugins";
import { SearchSection } from "@/Pages/Settings/SectionsSources";
import { journalQualityConfigSchema } from "@/Types/ProviderSettings";

const MOCK_JOURNAL_QUALITY: JournalQualityConfig = journalQualityConfigSchema.parse({});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("SearchSection dynamic providerCatalog & tombstones", () => {
  it("renders dynamic plugin fields from providerCatalog and read-only tombstones for unloaded plugins", () => {
    const customCatalog: ProviderCatalog = {
      ...DEFAULT_BUILTIN_PROVIDER_CATALOG,
      registryVersion: 2,
      search: [
        ...DEFAULT_BUILTIN_PROVIDER_CATALOG.search,
        {
          provider: "custom_plugin_search",
          title: "Custom BioSearch",
          publishers: null,
          origin: "plugin",
          pluginId: "bio-plugin",
          defaultConfig: {
            provider: "custom_plugin_search",
            enabled: true,
            apiToken: "",
            timeoutMs: 18000,
          },
          fields: [
            {
              name: "apiToken",
              kind: "string",
              defaultValue: "",
              secret: true,
              required: true,
              label: "BioSearch Secret Token",
            },
            {
              name: "timeoutMs",
              kind: "number",
              integer: true,
              defaultValue: 18000,
              secret: false,
              required: false,
            },
          ],
        },
      ],
      databaseConfigs: [
        {
          provider: "drugbank_pro",
          title: "DrugBank Commercial",
          publishers: null,
          origin: "plugin",
          pluginId: "drugbank-plugin",
          defaultConfig: {
            provider: "drugbank_pro",
            enabled: true,
            apiKey: "",
          },
          fields: [
            {
              name: "apiKey",
              kind: "string",
              defaultValue: "",
              secret: true,
              required: true,
              label: "DrugBank API Key",
            },
          ],
        },
      ],
    };

    const onlineSearch: OnlineSearchConfig = {
      maxResults: 20,
      overFetchMultiplier: 2,
      targetIngested: 8,
      topCandidates: 25,
      initialConcurrency: 3,
      maxConcurrency: 6,
      stallThresholdMs: 5000,
      acquisitionMode: "race",
      fullText: { enabled: true, fallbackToPdf: true },
      pdfSourceProviders: [],
      downloadProviders: [],
      fullTextProviders: [],
      databaseProviders: [
        {
          provider: "drugbank_pro",
          enabled: true,
          apiKey: "db-secret-999",
        },
      ],
      referenceProviders: [],
      searchProviders: [
        {
          provider: "custom_plugin_search",
          enabled: true,
          apiToken: "top-secret",
          timeoutMs: 18000,
        },
        {
          provider: "ghost_unloaded_provider",
          enabled: true,
          hiddenKey: "keep-me",
          timeoutMs: 15000,
        },
      ],
    };

    render(
      <SearchSection
        busy={false}
        onlineSearch={onlineSearch}
        setOnlineSearch={vi.fn()}
        contactEmail=""
        setContactEmail={vi.fn()}
        journalQuality={MOCK_JOURNAL_QUALITY}
        setJournalQuality={vi.fn()}
        providerCatalog={customCatalog}
        onSave={async () => {}}
      />,
    );

    const secretInput = screen.getByLabelText("BioSearch Secret Token");
    expect(secretInput).toHaveAttribute("type", "password");
    expect(secretInput).toHaveValue("top-secret");

    const dbSecretInput = screen.getByLabelText("DrugBank API Key");
    expect(dbSecretInput).toHaveAttribute("type", "password");
    expect(dbSecretInput).toHaveValue("db-secret-999");

    // Unloaded plugin entry renders as a read-only tombstone without exposing secret fields
    const tombstone = screen.getByTestId("unloaded-provider-ghost_unloaded_provider");
    expect(tombstone).toBeInTheDocument();
    expect(screen.queryByDisplayValue("keep-me")).toBeNull();
  });
});

describe("PluginsSection management UI", () => {
  it("lists active, symlink, and broken plugins and dispatches refresh, toggle, and two-step uninstall", async () => {
    const initialList: PluginListResponse = {
      pluginsDir: "/tmp/citemine-install/plugins",
      safeMode: false,
      plugins: [
        {
          id: "europepmc-plus",
          name: "Europe PMC Extended",
          version: "1.0.0",
          apiVersion: "1.0",
          description: "Custom Europe PMC search & references",
          author: "CiteMine",
          enabled: true,
          status: "active",
          isSymlink: true,
          registeredProviders: {
            ocr: [],
            search: ["europepmc_plus"],
            download: [],
            pdfSource: [],
            fullText: [],
            reference: ["europepmc_plus"],
            databases: [],
          },
        },
        {
          id: "broken-plugin",
          name: "broken-plugin",
          version: "0.0.0",
          apiVersion: "unknown",
          description: "",
          author: "",
          enabled: true,
          status: "error",
          isSymlink: false,
          registeredProviders: {
            ocr: [],
            search: [],
            download: [],
            pdfSource: [],
            fullText: [],
            reference: [],
            databases: [],
          },
          error: "Invalid manifest.json: Unexpected end of JSON input",
        },
      ],
    };

    vi.spyOn(api, "getPlugins").mockResolvedValue(initialList);
    const mutateSpy = vi.spyOn(api, "mutatePlugins").mockImplementation(async (body): Promise<PluginMutationResponse> => {
      if (body.action === "uninstall") {
        return {
          ...initialList,
          plugins: initialList.plugins.filter((p) => p.id !== body.pluginId),
          providerCatalog: DEFAULT_BUILTIN_PROVIDER_CATALOG,
        };
      }
      return {
        ...initialList,
        providerCatalog: DEFAULT_BUILTIN_PROVIDER_CATALOG,
      };
    });

    const onCatalogChanged = vi.fn();
    const onSuccess = vi.fn();
    const onError = vi.fn();

    render(
      <PluginsSection
        onCatalogChanged={onCatalogChanged}
        onSuccess={onSuccess}
        onError={onError}
      />,
    );

    await waitFor(() => {
      expect(screen.getByTestId("plugin-card-europepmc-plus")).toBeInTheDocument();
    });
    expect(screen.getByTestId("plugin-card-broken-plugin")).toBeInTheDocument();
    expect(screen.getByText(/Unexpected end of JSON input/)).toBeInTheDocument();

    // 1. Refresh all plugins
    const refreshBtn = screen.getByRole("button", { name: /Refresh|刷新/i });
    fireEvent.click(refreshBtn);
    await waitFor(() => {
      expect(mutateSpy).toHaveBeenCalledWith({ action: "reload_all" });
    });

    // 2. Toggle enabled checkbox on active plugin
    const activeCard = screen.getByTestId("plugin-card-europepmc-plus");
    const checkbox = activeCard.querySelector('input[type="checkbox"]');
    expect(checkbox).not.toBeNull();
    if (checkbox != null) fireEvent.click(checkbox);
    await waitFor(() => {
      expect(mutateSpy).toHaveBeenCalledWith({
        action: "set_enabled",
        pluginId: "europepmc-plus",
        enabled: false,
      });
    });

    // 3. Failed reload surfaces onError instead of misleading green onSuccess toast
    onSuccess.mockClear();
    onError.mockClear();
    mutateSpy.mockResolvedValueOnce({
      ...initialList,
      plugins: initialList.plugins.map((p) =>
        p.id === "europepmc-plus" ? { ...p, error: "Reload failed (keeping v1.0.0 active): syntax error" } : p,
      ),
      providerCatalog: DEFAULT_BUILTIN_PROVIDER_CATALOG,
    });
    const activeButtons = activeCard.querySelectorAll("button");
    const reloadBtn = activeButtons[0];
    if (reloadBtn != null) fireEvent.click(reloadBtn);
    await waitFor(() => {
      expect(mutateSpy).toHaveBeenCalledWith({ action: "reload", pluginId: "europepmc-plus" });
    });
    expect(onError).toHaveBeenCalledWith("Reload failed (keeping v1.0.0 active): syntax error");
    expect(onSuccess).not.toHaveBeenCalled();

    // 4. Two-step uninstall on the broken plugin
    const brokenCard = screen.getByTestId("plugin-card-broken-plugin");
    const buttons = brokenCard.querySelectorAll("button");
    const uninstallBtn = buttons[buttons.length - 1];
    expect(uninstallBtn).toBeDefined();
    if (uninstallBtn != null) fireEvent.click(uninstallBtn);

    const confirmButtons = brokenCard.querySelectorAll("button");
    const confirmBtn = confirmButtons[confirmButtons.length - 1];
    if (confirmBtn != null) fireEvent.click(confirmBtn);

    await waitFor(() => {
      expect(mutateSpy).toHaveBeenCalledWith({ action: "uninstall", pluginId: "broken-plugin" });
    });
    expect(onCatalogChanged).toHaveBeenCalled();
    expect(screen.queryByTestId("plugin-card-broken-plugin")).toBeNull();
  });
});
