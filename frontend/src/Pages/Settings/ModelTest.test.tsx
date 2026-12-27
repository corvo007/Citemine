import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { api } from "@/Lib/Api/Client";
import type { LlmProviderConfig, ModelTestResponse } from "@/Lib/Api/Types";
import { ModelTest } from "./ModelTest";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const provider: LlmProviderConfig = {
  id: "service",
  name: "Draft service",
  type: "openai",
  apiHost: "https://example.com/v1",
  apiKey: "draft-key",
  enabled: true,
  models: [
    { id: "first", name: "First", model: "first" },
    { id: "second", name: "Second", model: "second", maxTokens: 1024, temperature: 0, thinking: "provider" },
  ],
};

it("tests the selected model with its current parameters through generation, not discovery", async () => {
  const test = vi
    .spyOn(api, "testModel")
    .mockResolvedValue({ model: "second", latencyMs: 20, text: "OK", finishReason: "stop" });
  const discover = vi.spyOn(api, "discoverModels");
  render(<ModelTest provider={provider} busy={false} />);
  fireEvent.change(screen.getByRole("combobox", { name: "测试模型" }), { target: { value: "second" } });
  fireEvent.click(screen.getByRole("button", { name: "测试" }));
  expect(await screen.findByRole("status")).toHaveTextContent("second 生成正常");
  expect(screen.getByRole("status")).toHaveTextContent("OK");
  expect(test).toHaveBeenCalledWith({ provider, model: provider.models[1] }, expect.any(AbortSignal));
  expect(discover).not.toHaveBeenCalled();
});

it("does not claim success when the generation endpoint rejects the model", async () => {
  vi.spyOn(api, "testModel").mockRejectedValue(new Error("Model is not available for this key"));
  render(<ModelTest provider={provider} busy={false} />);
  fireEvent.click(screen.getByRole("button", { name: "测试" }));
  expect(await screen.findByRole("status")).toHaveTextContent("Model is not available for this key");
  expect(screen.getByRole("status")).not.toHaveTextContent("生成正常");
});

it("cancels an obsolete test and ignores its late result after the draft connection changes", async () => {
  let complete: (response: ModelTestResponse) => void = () => {
    throw new Error("Request not started");
  };
  const pending = new Promise<ModelTestResponse>((resolve) => {
    complete = resolve;
  });
  const test = vi.spyOn(api, "testModel").mockReturnValue(pending);
  const { rerender } = render(<ModelTest provider={provider} busy={false} />);
  fireEvent.click(screen.getByRole("button", { name: "测试" }));
  expect(screen.getByRole("button", { name: "测试中…" })).toBeDisabled();
  rerender(<ModelTest provider={{ ...provider, apiHost: "https://changed.example/v1" }} busy={false} />);
  expect(test.mock.calls[0]?.[1]?.aborted).toBe(true);
  await act(async () => {
    complete({ model: "first", latencyMs: 10, text: "OBSOLETE", finishReason: "stop" });
    await pending;
  });
  expect(screen.queryByRole("status")).toBeNull();
  expect(screen.queryByText("OBSOLETE")).toBeNull();
  expect(screen.getByRole("button", { name: "测试" })).toBeEnabled();
});

it("requires a configured model without preventing discovery of an empty service", () => {
  render(<ModelTest provider={{ ...provider, models: [] }} busy={false} />);
  expect(screen.getByRole("combobox", { name: "测试模型" })).toHaveTextContent("先添加模型");
  expect(screen.getByRole("button", { name: "测试" })).toBeDisabled();
});
