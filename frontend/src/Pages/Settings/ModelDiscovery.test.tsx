import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { ModelDiscoveryDialog } from "./ModelDiscovery";

afterEach(cleanup);

const discovered = [
  { id: "Qwen/Qwen3-8B", name: "Qwen/Qwen3-8B" },
  { id: "Qwen/Qwen3-32B", name: "Qwen/Qwen3-32B" },
  { id: "deepseek-ai/DeepSeek-V3", name: "deepseek-ai/DeepSeek-V3" },
  { id: "Qwen/Qwen3-8B", name: "Qwen/Qwen3-8B" },
];

function row(id: string): HTMLElement {
  const element = screen.getByText(id).closest("label");
  if (element == null) throw new Error(`no row for ${id}`);
  return element;
}

it("adds only the picked models, never one the provider already has", () => {
  const onAdd = vi.fn();
  render(
    <ModelDiscoveryDialog
      providerName="SiliconFlow"
      discovered={discovered}
      existing={new Set(["deepseek-ai/DeepSeek-V3"])}
      onAdd={onAdd}
      onClose={vi.fn()}
    />,
  );

  // A model listed twice is offered once; the one already added is shown ticked and cannot be picked.
  expect(screen.getAllByText("Qwen/Qwen3-8B")).toHaveLength(1);
  const present = within(row("deepseek-ai/DeepSeek-V3")).getByRole("checkbox");
  expect(present).toBeChecked();
  expect(present).toBeDisabled();
  expect(within(row("deepseek-ai/DeepSeek-V3")).getByText("已添加")).toBeTruthy();

  // Nothing is added without a pick.
  const add = screen.getByRole("button", { name: /添加 0 个模型/ });
  expect(add).toBeDisabled();

  // The filter narrows the list; "select all" picks only what it shows.
  fireEvent.change(screen.getByLabelText("筛选"), { target: { value: "32b" } });
  expect(screen.queryByText("Qwen/Qwen3-8B")).toBeNull();
  fireEvent.click(screen.getByRole("checkbox", { name: "全选（1 个可添加）" }));
  fireEvent.change(screen.getByLabelText("筛选"), { target: { value: "" } });
  expect(within(row("Qwen/Qwen3-32B")).getByRole("checkbox")).toBeChecked();
  expect(within(row("Qwen/Qwen3-8B")).getByRole("checkbox")).not.toBeChecked();

  fireEvent.click(screen.getByRole("button", { name: /添加 1 个模型/ }));
  expect(onAdd).toHaveBeenCalledWith([{ id: "Qwen/Qwen3-32B", name: "Qwen/Qwen3-32B" }]);
});
