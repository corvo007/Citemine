import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { SearchRunHeader } from "./RunHeader";

afterEach(cleanup);

describe("quick-search run title", () => {
  it("replaces the fallback when a title arrives and reveals the question only on expansion", () => {
    const props = {
      question: "Explain the original research question in detail",
      modeLabel: "Local",
      scopeLabel: "All libraries",
      preferenceLabel: null,
      ingestLabel: null,
      elapsed: null,
      running: true,
      onCancel: () => undefined,
      onNewSearch: () => undefined,
      buildExport: () => {
        throw new Error("Export is not used in this interaction");
      },
      exportDisabled: true,
    };
    const view = render(<SearchRunHeader {...props} title={null} />);
    expect(screen.getByRole("button", { name: /Explain the original/ })).toBeInTheDocument();

    view.rerender(<SearchRunHeader {...props} title="Generated research title" />);
    const folded = screen.getByRole("button", { name: /Generated research title/ });
    expect(folded).toHaveAttribute("title", "Generated research title");
    expect(screen.queryByText(props.question)).not.toBeInTheDocument();

    fireEvent.click(folded);
    expect(screen.getByText(props.question)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { expanded: true }));
    expect(screen.getByRole("button", { name: /Generated research title/ })).toBeInTheDocument();
    expect(screen.queryByText(props.question)).not.toBeInTheDocument();
  });
});
