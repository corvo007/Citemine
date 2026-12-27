import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter, Outlet } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "./App";
import { useSettingsStore } from "@/Stores/SettingsStore";
import type { SettingsResponse } from "@/Lib/Api/Types";

vi.mock("./Layout", () => ({
  Layout: () => <Outlet />,
}));

vi.mock("./Pages/SearchPage", () => ({
  SearchPage: () => <div>search page</div>,
}));

vi.mock("./Pages/DrPage", () => ({
  DrPage: () => <div>dr page</div>,
}));

vi.mock("./Pages/PapersPage", () => ({
  PapersPage: () => <div>papers page</div>,
}));

vi.mock("./Pages/SettingsPage", () => ({
  SettingsPage: () => <div>settings page</div>,
}));

vi.mock("./Pages/OnboardingPage", () => ({
  OnboardingPage: () => <div>onboarding page</div>,
}));

afterEach(() => {
  cleanup();
});

describe("configured app guard", () => {
  beforeEach(() => {
    window.localStorage.clear();
    useSettingsStore.setState({ settings: configuredSettings(), loading: false, error: null });
  });

  it("requires configuration even when an obsolete browser preference is set", async () => {
    window.localStorage.setItem("citemine.demoMode", "1");
    const settings = configuredSettings();
    useSettingsStore.setState({
      settings: {
        ...settings,
        llmProviders: [],
        embedding: { ...settings.embedding, baseUrl: "" },
        reranker: { ...settings.reranker, baseUrl: "" },
      },
    });

    render(
      <MemoryRouter initialEntries={["/search"]}>
        <App />
      </MemoryRouter>,
    );

    expect(await screen.findByText("onboarding page")).toBeInTheDocument();
    expect(screen.queryByText("search page")).not.toBeInTheDocument();
  });

  it("waits for settings to load before redirecting to onboarding", async () => {
    const load = vi.fn(async () => {
      useSettingsStore.setState({ settings: configuredSettings(), loading: false, error: null });
    });
    useSettingsStore.setState({ settings: null, loading: false, error: null, load });

    render(
      <MemoryRouter initialEntries={["/search"]}>
        <App />
      </MemoryRouter>,
    );

    expect(screen.queryByText("onboarding page")).not.toBeInTheDocument();
    expect(await screen.findByText("search page")).toBeInTheDocument();
    expect(load).toHaveBeenCalledTimes(1);
  });
});

function configuredSettings(): SettingsResponse {
  return {
    llmProviders: [
      {
        id: "prov",
        name: "Provider",
        type: "openai",
        apiHost: "https://llm.example/v1",
        apiKey: "sk-live",
        enabled: true,
        models: [
          { id: "planner-model", name: "Planner", model: "planner-model", maxTokens: 8192, temperature: 0.2 },
          { id: "answer-model", name: "Answer", model: "answer-model", maxTokens: 8192, temperature: 0.2 },
        ],
      },
    ],
    llmRoleAssignments: {
      planner: "planner-model",
      answer: "answer-model",
      judge: "answer-model",
      summarizer: "answer-model",
      deepResearch: {
        coordinator: "answer-model",
        researcher: "answer-model",
        evaluator: "answer-model",
        writer: "answer-model",
      },
    },
    embedding: { provider: "openai", baseUrl: "http://127.0.0.1:8001", apiKey: "", model: "embedding" },
    reranker: { provider: "openai", baseUrl: "http://127.0.0.1:8002", apiKey: "", model: "reranker" },
  } as SettingsResponse;
}
