import { afterEach, describe, expect, it, vi } from "vitest";
import { newModelEntry } from "@/Pages/Settings/Factories";

const originalCryptoDescriptor = Object.getOwnPropertyDescriptor(globalThis, "crypto");

function mockGlobalCrypto(value: unknown) {
  Object.defineProperty(globalThis, "crypto", {
    configurable: true,
    writable: true,
    value,
  });
}

afterEach(() => {
  vi.restoreAllMocks();
  if (originalCryptoDescriptor != null) {
    Object.defineProperty(globalThis, "crypto", originalCryptoDescriptor);
  }
});

describe("newModelEntry", () => {
  it("generates a model_<8-hex> id when crypto.randomUUID is available", () => {
    mockGlobalCrypto({ randomUUID: () => "deadbeef-1234-5678-9abc-def012345678" });
    expect(newModelEntry("GPT-4o", "gpt-4o")).toEqual({
      id: "model_deadbeef",
      name: "GPT-4o",
      model: "gpt-4o",
    });
  });

  it("generates a model_<8-hex> id in non-secure HTTP contexts where crypto.randomUUID is undefined", () => {
    mockGlobalCrypto({
      randomUUID: undefined,
      getRandomValues: (arr: Uint8Array) => {
        arr.set([0x12, 0x34, 0xab, 0xcd]);
        return arr;
      },
    });
    expect(newModelEntry("DeepSeek", "deepseek-chat")).toEqual({
      id: "model_1234abcd",
      name: "DeepSeek",
      model: "deepseek-chat",
    });
  });

  it("still generates a valid model id when globalThis.crypto is completely absent", () => {
    mockGlobalCrypto(undefined);
    const entry = newModelEntry("Fallback", "fallback-model");
    expect(entry.id).toMatch(/^model_[0-9a-f]{8}$/u);
    expect(entry.name).toBe("Fallback");
    expect(entry.model).toBe("fallback-model");
  });
});
