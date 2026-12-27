import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { useState } from "react";
import type { DiscoveredModel, LlmProviderConfig, LlmRoleAssignments } from "@/Lib/Api/Types";
import { ProvidersSection, RolesSection } from "./SectionsModels";
import { newModelEntry } from "./Factories";

afterEach(cleanup);

it("discovers models for a service before it has any configured models", async () => {
  const provider: LlmProviderConfig = {
    id: "new",
    name: "Draft",
    type: "anthropic",
    apiHost: "https://example.com",
    apiKey: "draft",
    enabled: true,
    models: [],
  };
  const discover = vi.fn().mockResolvedValue([{ id: "claude-test", name: "Claude Test" }]);
  render(
    <ProvidersSection
      busy={false}
      providers={[provider]}
      selectedIndex={0}
      selectedProvider={provider}
      setProviders={vi.fn()}
      setSelectedIndex={vi.fn()}
      onDiscover={discover}
      onSave={vi.fn()}
      onDelete={vi.fn()}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "发现" }));
  expect(await screen.findByRole("dialog")).toHaveTextContent("claude-test");
  expect(discover).toHaveBeenCalledWith(provider);
});

it("does not open a late discovery result after switching to another service", async () => {
  let complete: (models: DiscoveredModel[]) => void = () => {
    throw new Error("No request");
  };
  const pending = new Promise<DiscoveredModel[]>((resolve) => {
    complete = resolve;
  });
  const first: LlmProviderConfig = {
    id: "first",
    name: "First",
    type: "openai",
    apiHost: "https://first.example/v1",
    apiKey: "",
    enabled: true,
    models: [],
  };
  const second = { ...first, id: "second", name: "Second" };
  const props = {
    busy: false,
    providers: [first, second],
    setProviders: vi.fn(),
    setSelectedIndex: vi.fn(),
    onDiscover: vi.fn(() => pending),
    onSave: vi.fn(),
    onDelete: vi.fn(),
  };
  const { rerender } = render(<ProvidersSection {...props} selectedIndex={0} selectedProvider={first} />);
  fireEvent.click(screen.getByRole("button", { name: "发现" }));
  rerender(<ProvidersSection {...props} selectedIndex={1} selectedProvider={second} />);
  await act(async () => {
    complete([{ id: "late-model", name: "Late" }]);
    await pending;
  });
  expect(screen.queryByRole("dialog")).toBeNull();
});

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
        onSave={async () => {
          save(JSON.stringify(providers));
        }}
        onDelete={vi.fn()}
      />
    );
  }
  render(<Form />);
  const thinking = screen.getByRole("combobox", { name: "思考" });
  expect(thinking).toHaveValue("provider");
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
  expect(save).toHaveBeenLastCalledWith(expect.not.stringContaining('"thinking"'));
  fireEvent.change(thinking, { target: { value: "disabled" } });
  fireEvent.click(screen.getByRole("button", { name: "保存" }));
  expect(save).toHaveBeenLastCalledWith(expect.stringContaining('"thinking":"disabled"'));
  fireEvent.change(thinking, { target: { value: "provider" } });
  fireEvent.change(temperature, { target: { value: "0" } });
  fireEvent.blur(temperature);
  fireEvent.click(screen.getByRole("button", { name: "保存" }));
  expect(save).toHaveBeenLastCalledWith(expect.stringContaining('"temperature":0'));
  expect(newModelEntry("New", "gpt-6.1-sol")).not.toHaveProperty("maxTokens");
  expect(newModelEntry("New", "gpt-6.1-sol")).not.toHaveProperty("temperature");
  expect(newModelEntry("New", "gpt-6.1-sol")).not.toHaveProperty("thinking");
});

const roles: LlmRoleAssignments = {
  planner: "flash",
  answer: "",
  judge: "",
  summarizer: "",
  deepResearch: { coordinator: "flash", researcher: "flash", evaluator: "flash", writer: "flash" },
};

function row(label: string): HTMLElement {
  const element = screen.getByText(label).closest("label");
  if (element == null) throw new Error(`no row for ${label}`);
  return element;
}

it("shows one selector per role with what is saved, marks the required ones and offers 不配置 for the judge and the summarizer", () => {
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

  // Eight roles, and no default model to fall back on.
  expect(screen.getAllByRole("combobox")).toHaveLength(8);
  expect(screen.queryByText("默认模型")).toBeNull();

  const answer = within(row("回答")).getByRole("combobox");
  expect(answer).toHaveValue("");
  expect(answer).toHaveAttribute("aria-invalid", "true");
  expect(within(answer).getAllByRole("option")[0]).toHaveTextContent("未选择模型");
  expect(within(row("回答")).getByTestId("role-requirement")).toHaveTextContent("必填");

  for (const label of ["证据判读", "上下文压缩"]) {
    const optional = within(row(label)).getByRole("combobox");
    expect(optional).toHaveAttribute("aria-invalid", "false");
    expect(within(optional).getAllByRole("option")[0]).toHaveTextContent("不配置");
    expect(within(row(label)).getByTestId("role-requirement")).toHaveTextContent("可选");
  }

  expect(within(row("DR 写作")).getByRole("combobox")).toHaveValue("flash");

  // What is chosen is what is saved: emptying a role leaves it empty.
  fireEvent.change(within(row("查询规划")).getByRole("combobox"), { target: { value: "" } });
  expect(setRoles).toHaveBeenLastCalledWith({ ...roles, planner: "" });
  fireEvent.change(within(row("DR 协调者")).getByRole("combobox"), { target: { value: "" } });
  expect(setRoles).toHaveBeenLastCalledWith({ ...roles, deepResearch: { ...roles.deepResearch, coordinator: "" } });
  fireEvent.change(within(row("证据判读")).getByRole("combobox"), { target: { value: "flash" } });
  expect(setRoles).toHaveBeenLastCalledWith({ ...roles, judge: "flash" });
});
