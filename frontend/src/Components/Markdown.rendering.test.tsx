import { cleanup, render } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { Markdown } from "./Markdown";

const parsed = vi.hoisted(() => vi.fn());
vi.mock("react-markdown", () => ({
  default: ({ children }: { children: string }) => {
    parsed(children);
    return <div>{children}</div>;
  },
}));
afterEach(() => {
  cleanup();
  parsed.mockClear();
});

it("does not reparse unchanged content and still responds to content or citation changes", () => {
  const citations = { evidenceById: new Map() };
  const page = render(<Markdown content="Original" citations={citations} />);
  page.rerender(<Markdown content="Original" citations={citations} />);
  expect(parsed).toHaveBeenCalledTimes(1);
  page.rerender(<Markdown content="Streaming addition" citations={citations} />);
  expect(parsed).toHaveBeenCalledTimes(2);
  page.rerender(<Markdown content="Streaming addition" citations={{ evidenceById: new Map() }} />);
  expect(parsed).toHaveBeenCalledTimes(3);
});
