import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { i18n } from "@/Lib/I18n";
import userEvent from "@testing-library/user-event";
import { ApiError, api } from "@/Lib/Api/Client";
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
      updatedAt: "2026-11-29 12:00:00",
    };
    const submit = vi.spyOn(api, "submitFeedback").mockResolvedValue(saved);
    const onSaved = vi.fn();
    render(<FeedbackButtons queryId="q-1" followUpId="fu-1" current={null} onSaved={onSaved} />);

    await user.click(screen.getByRole("button", { name: "无帮助" }));
    expect(screen.getByText(/提交反馈将附带本次会话内容/u)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "遗漏关键文献" }));
    await user.type(screen.getByRole("textbox", { name: "补充说明" }), "No sotorasib trials");
    await user.click(screen.getByRole("button", { name: "提交反馈" }));

    expect(submit).toHaveBeenCalledWith({
      queryId: "q-1",
      followUpId: "fu-1",
      rating: "down",
      tags: ["missed_key_paper"],
      comment: "No sotorasib trials",
    });
    expect(onSaved).toHaveBeenCalledWith(saved);
    expect(screen.queryByRole("button", { name: "提交反馈" })).not.toBeInTheDocument();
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
          updatedAt: null,
        }}
        onSaved={vi.fn()}
      />,
    );
    expect(screen.getByRole("button", { name: "有帮助" })).toHaveAttribute("aria-pressed", "true");
    await user.click(screen.getByRole("button", { name: "有帮助" }));
    expect(screen.getByRole("button", { name: "显著节省时间" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "遗漏关键文献" })).not.toBeInTheDocument();
  });

  it("says the feedback was not sent when its file could not be queued, and keeps the form open", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "submitFeedback").mockRejectedValue(
      new ApiError(500, { error: "The feedback file could not be queued", code: "FEEDBACK_NOT_QUEUED" }),
    );
    const onSaved = vi.fn();
    render(<FeedbackButtons queryId="q-1" current={null} onSaved={onSaved} />);

    await user.click(screen.getByRole("button", { name: "有帮助" }));
    await user.click(screen.getByRole("button", { name: "提交反馈" }));

    expect(await screen.findByText(/反馈未能发送/u)).toBeInTheDocument();
    expect(onSaved).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "提交反馈" })).toBeInTheDocument();
  });
});
