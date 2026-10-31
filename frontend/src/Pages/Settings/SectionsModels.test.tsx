import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { LlmRoleAssignments } from "@/Lib/Api/Types";
import { RolesSection } from "./SectionsModels";

afterEach(cleanup);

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
