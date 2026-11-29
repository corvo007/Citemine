import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { i18n } from "@/Lib/I18n";
import userEvent from "@testing-library/user-event";
import { api } from "@/Lib/Api/Client";
import { FeedbackButtons } from "./FeedbackButtons";

describe("FeedbackButtons", () => {
  beforeEach(async () => {
    await i18n.changeLanguage("zh");
  });
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("sends the rating, the chosen reasons and the comment, and says the run goes with it", async () => {
    const user = userEvent.setup();
    const saved = {
      queryId: "q-1",
      followUpId: "fu-1",
      rating: "down" as const,
      tags: ["missed_key_paper" as const],
      comment: "No sotorasib trials",
      sent: true,
      updatedAt: "2026-11-29 12:00:00",
    };
    const submit = vi.spyOn(api, "submitFeedback").mockResolvedValue(saved);
    const onSaved = vi.fn();
    render(<FeedbackButtons queryId="q-1" followUpId="fu-1" current={null} onSaved={onSaved} />);

    await user.click(screen.getByRole("button", { name: "没帮助" }));
    expect(screen.getByText(/本次的问题、证据与回答会随反馈一起发给/u)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "漏了关键论文" }));
    await user.type(screen.getByRole("textbox", { name: "补充说明" }), "No sotorasib trials");
    await user.click(screen.getByRole("button", { name: "发送反馈" }));

    expect(submit).toHaveBeenCalledWith({
      queryId: "q-1",
      followUpId: "fu-1",
      rating: "down",
      tags: ["missed_key_paper"],
      comment: "No sotorasib trials",
    });
    expect(onSaved).toHaveBeenCalledWith(saved);
    expect(screen.queryByRole("button", { name: "发送反馈" })).not.toBeInTheDocument();
  });

  it("offers only the reasons of the chosen rating and shows the stored rating pressed", async () => {
    const user = userEvent.setup();
    render(
      <FeedbackButtons
        queryId="q-1"
        current={{
          queryId: "q-1",
          followUpId: null,
          rating: "up",
          tags: [],
          comment: null,
          sent: true,
          updatedAt: null,
        }}
        onSaved={vi.fn()}
      />,
    );
    expect(screen.getByRole("button", { name: "有帮助" })).toHaveAttribute("aria-pressed", "true");
    await user.click(screen.getByRole("button", { name: "有帮助" }));
    expect(screen.getByRole("button", { name: "省了时间" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "漏了关键论文" })).not.toBeInTheDocument();
  });
});
