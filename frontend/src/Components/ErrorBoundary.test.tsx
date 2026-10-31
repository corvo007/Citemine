import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { i18n } from "@/Lib/I18n";
import { ErrorBoundary } from "./ErrorBoundary";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

let broken = true;
function Page({ name }: { name: string }) {
  if (broken) throw new Error(`Cannot read properties of undefined (reading 'paperId') in ${name}`);
  return <p>{name} content</p>;
}

it("shows a page's render failure in place, keeps the shell, and renders again on retry or another page", () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  broken = true;
  const view = (page: string) => (
    <div>
      <nav>shell</nav>
      <ErrorBoundary resetKey={page}>
        <Page name={page} />
      </ErrorBoundary>
    </div>
  );
  const app = render(view("papers"));
  expect(screen.getByText("shell")).toBeInTheDocument();
  expect(screen.getByRole("alert")).toHaveTextContent(i18n.t("errors.renderTitle"));
  expect(screen.getByRole("alert")).toHaveTextContent("reading 'paperId'");

  broken = false;
  fireEvent.click(screen.getByRole("button", { name: i18n.t("common.retry") }));
  expect(screen.getByText("papers content")).toBeInTheDocument();

  broken = true;
  app.rerender(view("search"));
  expect(screen.getByRole("alert")).toBeInTheDocument();
  broken = false;
  app.rerender(view("papers"));
  expect(screen.getByText("papers content")).toBeInTheDocument();
});
