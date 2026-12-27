import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { LightboxProps } from "yet-another-react-lightbox";
import { afterEach, expect, it, vi } from "vitest";
import { writePngImage } from "@/Features/Export/Clipboard";
import { imageToPng } from "@/Lib/ImagePng";
import { ImagePreview } from "./ImagePreview";

vi.mock("@/Features/Export/Clipboard", () => ({
  writePngImage: vi.fn(async (source: Promise<string>) => {
    await source;
  }),
}));
vi.mock("@/Lib/ImagePng", () => ({ imageToPng: vi.fn() }));
vi.mock("yet-another-react-lightbox", () => ({
  default: ({ slides, toolbar, render, carousel }: LightboxProps) => (
    <div role="dialog">
      <img
        alt="预览图"
        src={slides[0].type === "image" || slides[0].type == null ? slides[0].src : ""}
        {...(typeof carousel.imageProps === "function" ? carousel.imageProps(slides[0]) : carousel.imageProps)}
      />
      {toolbar.buttons}
      {render.controls?.()}
    </div>
  ),
}));
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

it("copies a Mermaid PNG from the toolbar and the image's context menu", async () => {
  const pngSource = vi.fn(async () => "data:image/png;base64,png");
  render(
    <ImagePreview source="data:image/svg+xml,preview" pngSource={pngSource}>
      <figure>Figure</figure>
    </ImagePreview>,
  );
  await userEvent.click(screen.getByRole("button", { name: "点击放大查看" }));
  await userEvent.click(screen.getByRole("button", { name: "复制 PNG" }));
  expect(await screen.findByRole("button", { name: "已复制" })).toBeInTheDocument();
  fireEvent.contextMenu(screen.getByRole("img"), { clientX: 500, clientY: 300 });
  await userEvent.click(screen.getByRole("menuitem", { name: "复制 PNG" }));
  expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  expect(pngSource).toHaveBeenCalledTimes(2);
  expect(await vi.mocked(writePngImage).mock.calls[1][0]).toBe("data:image/png;base64,png");
  expect(imageToPng).not.toHaveBeenCalled();
});

it("shows the copy error inside the preview", async () => {
  vi.mocked(writePngImage).mockRejectedValueOnce(new Error("Permission denied"));
  render(
    <ImagePreview source="preview.png" pngSource={async () => "png"}>
      <figure>Figure</figure>
    </ImagePreview>,
  );
  await userEvent.click(screen.getByRole("button", { name: "点击放大查看" }));
  await userEvent.click(screen.getByRole("button", { name: "复制 PNG" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("复制失败：Permission denied");
});
