import { useState } from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { api } from "@/Lib/Api/Client";
import { ZoteroSection } from "./SectionsZotero";
import type { ZoteroConfig } from "@/Lib/Api/Types";
import { setLanguage } from "@/Lib/I18n";

afterEach(() => vi.restoreAllMocks());

it("tests the edited address and token, distinguishes Bridge failure with its reason, and saves the same configuration", async () => {
  setLanguage("zh");
  const test = vi.spyOn(api, "testZotero").mockResolvedValue({
    available: true,
    error: null,
    bridgeAvailable: false,
    bridgeError: "Debug Bridge error: 401 Unauthorized — invalid token",
  });
  const save = vi.spyOn(api, "saveZotero").mockImplementation(async (config) => config);
  function Form() {
    const [config, setConfig] = useState<ZoteroConfig>({
      baseUrl: "http://localhost:23119",
      bbtToken: "",
      timeoutMs: 30000,
      pathMappings: [],
    });
    return (
      <ZoteroSection
        busy={false}
        config={config}
        setConfig={setConfig}
        onSave={async () => {
          await api.saveZotero(config);
        }}
      />
    );
  }
  render(<Form />);
  fireEvent.change(screen.getByLabelText("服务地址"), { target: { value: "http://host.docker.internal:23119" } });
  const token = screen.getByLabelText("Debug Bridge Token");
  expect(token).toHaveAttribute("type", "password");
  fireEvent.change(token, { target: { value: "user-token" } });
  fireEvent.click(screen.getByRole("button", { name: "测试" }));
  await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Debug Bridge: 失败"));
  expect(screen.getByRole("status")).toHaveTextContent("Debug Bridge error: 401 Unauthorized — invalid token");
  expect(test).toHaveBeenCalledWith(
    expect.objectContaining({ baseUrl: "http://host.docker.internal:23119", bbtToken: "user-token" }),
  );
  fireEvent.click(screen.getByRole("button", { name: "保存" }));
  await waitFor(() => expect(save).toHaveBeenCalledWith(expect.objectContaining({ bbtToken: "user-token" })));
});
