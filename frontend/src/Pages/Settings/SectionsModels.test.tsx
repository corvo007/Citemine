import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { useState } from "react";
import type { LlmProviderConfig, LlmRoleAssignments } from "@/Lib/Api/Types";
import { ProvidersSection, RolesSection } from "./SectionsModels";
import { newModelEntry } from "./Factories";

afterEach(cleanup);

it("saves cleared generation settings as unset and preserves an explicit zero temperature", () => {
  const save = vi.fn<(payload: string) => void>();
  function Form() {
    const [providers, setProviders] = useState<LlmProviderConfig[]>([
      {
        id: "openai",
        name: "OpenAI",
        type: "openai",
        apiHost: "https://api.openai.com/v1",
        apiKey: "",
        enabled: true,
        models: [{ id: "sol", name: "Sol", model: "gpt-6.1-sol", maxTokens: 4096, temperature: 0.3 }],
      },
    ]);
    return (
      <ProvidersSection
        busy={false}
        providers={providers}
        selectedIndex={0}
        selectedProvider={providers[0]}
        setProviders={setProviders}
        setSelectedIndex={vi.fn()}
        onDiscover={vi.fn()}
        onTest={vi.fn()}
        testResult={null}
        onSave={async () => {
          save(JSON.stringify(providers));
        }}
        onDelete={vi.fn()}
        roles={roles}
      />
    );
  }
  render(<Form />);
  const max = screen.getByRole("spinbutton", { name: "最大 Token" });
  const temperature = screen.getByRole("spinbutton", { name: "温度" });
  for (const input of [max, temperature]) {
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: "" } });
    fireEvent.blur(input);
    expect(input).toHaveValue(null);
    expect(input).toHaveAttribute("placeholder", "不配置");
  }
  fireEvent.click(screen.getByRole("button", { name: "保存" }));
  expect(save).toHaveBeenLastCalledWith(expect.not.stringContaining('"maxTokens"'));
  expect(save).toHaveBeenLastCalledWith(expect.not.stringContaining('"temperature"'));
  fireEvent.change(temperature, { target: { value: "0" } });
  fireEvent.blur(temperature);
  fireEvent.click(screen.getByRole("button", { name: "保存" }));
  expect(save).toHaveBeenLastCalledWith(expect.stringContaining('"temperature":0'));
  expect(newModelEntry("New", "gpt-6.1-sol")).not.toHaveProperty("maxTokens");
  expect(newModelEntry("New", "gpt-6.1-sol")).not.toHaveProperty("temperature");
});

const roles: LlmRoleAssignments = {
  planner: "flash",
  answer: "",
  summarizer: "",
  deepResearch: { coordinator: "flash", researcher: "flash", evaluator: "flash", writer: "flash" },
};

function row(label: string): HTMLElement {
  const element = screen.getByText(label).closest("label");
  if (element == null) throw new Error(`no row for ${label}`);
  return element;
}

it("shows one selector per role with what is saved, marks the required ones and offers 不配置 for the summarizer", () => {
  const setRoles = vi.fn();
  render(
    <RolesSection
      busy={false}
      modelOptions={[{ id: "flash", label: "SiliconFlow / Flash" }]}
      roles={roles}
      setRoles={setRoles}
      onSave={vi.fn()}
    />,
  );

  // Seven roles, and no default model to fall back on.
  expect(screen.getAllByRole("combobox")).toHaveLength(7);
  expect(screen.queryByText("默认模型")).toBeNull();

  const answer = within(row("回答")).getByRole("combobox");
  expect(answer).toHaveValue("");
  expect(answer).toHaveAttribute("aria-invalid", "true");
  expect(within(answer).getAllByRole("option")[0]).toHaveTextContent("未选择模型");
  expect(within(row("回答")).getByTestId("role-requirement")).toHaveTextContent("必填");

  const summarizer = within(row("总结")).getByRole("combobox");
  expect(summarizer).toHaveAttribute("aria-invalid", "false");
  expect(within(summarizer).getAllByRole("option")[0]).toHaveTextContent("不配置");
  expect(within(row("总结")).getByTestId("role-requirement")).toHaveTextContent("可选");

  expect(within(row("DR 写作")).getByRole("combobox")).toHaveValue("flash");

  // What is chosen is what is saved: emptying a role leaves it empty.
  fireEvent.change(within(row("查询规划")).getByRole("combobox"), { target: { value: "" } });
  expect(setRoles).toHaveBeenLastCalledWith({ ...roles, planner: "" });
  fireEvent.change(within(row("DR 协调者")).getByRole("combobox"), { target: { value: "" } });
  expect(setRoles).toHaveBeenLastCalledWith({ ...roles, deepResearch: { ...roles.deepResearch, coordinator: "" } });
  fireEvent.change(summarizer, { target: { value: "flash" } });
  expect(setRoles).toHaveBeenLastCalledWith({ ...roles, summarizer: "flash" });
});
