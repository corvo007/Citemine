import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { i18n } from "@/Lib/I18n";
import { writePlainText } from "./Clipboard";
import { CopyButton } from "./CopyButton";

describe("CopyButton", () => {
  afterEach(cleanup);

  it("says the copy landed", async () => {
    await i18n.changeLanguage("zh");
    render(<CopyButton surface="answer" label="复制答案" write={() => Promise.resolve()} />);
    await userEvent.click(screen.getByRole("button", { name: "复制答案" }));
    expect(await screen.findByRole("button", { name: "已复制" })).toBeInTheDocument();
  });

  it("shows why a copy failed, and clears it on the next try", async () => {
    await i18n.changeLanguage("zh");
    const write = vi
      .fn<() => Promise<void>>()
      .mockRejectedValueOnce(new Error("Document is not focused."))
      .mockResolvedValueOnce(undefined);
    render(<CopyButton surface="answer" label="复制答案" write={write} />);
    await userEvent.click(screen.getByRole("button", { name: "复制答案" }));
    expect(await screen.findByText("复制失败：Document is not focused.")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "复制答案" }));
    expect(await screen.findByRole("button", { name: "已复制" })).toBeInTheDocument();
    expect(screen.queryByText(/复制失败/u)).not.toBeInTheDocument();
  });

  it("fails the copy when building it throws", async () => {
    await i18n.changeLanguage("zh");
    render(
      <CopyButton
        surface="report"
        label="复制报告"
        write={() => {
          throw new Error("bad report");
        }}
      />,
    );
    await userEvent.click(screen.getByRole("button", { name: "复制报告" }));
    expect(await screen.findByText("复制失败：bad report")).toBeInTheDocument();
  });
});

describe("writePlainText without the async clipboard", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("rejects with the reason when the browser refuses the copy event", async () => {
    await i18n.changeLanguage("zh");
    vi.stubGlobal("navigator", { ...navigator, clipboard: undefined });
    document.execCommand = vi.fn(() => false);
    await expect(writePlainText("[Smith 2024] Title")).rejects.toThrow("浏览器拒绝访问剪贴板");
  });
});
