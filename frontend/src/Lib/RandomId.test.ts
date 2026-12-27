import { afterEach, describe, expect, it, vi } from "vitest";
import { randomShortId } from "@/Lib/RandomId";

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

describe("randomShortId", () => {
  it("uses crypto.randomUUID when available", () => {
    const randomUUID = vi.fn(() => "a1b2c3d4-e5f6-4789-abcd-ef0123456789");
    const getRandomValues = vi.fn();
    mockGlobalCrypto({ randomUUID, getRandomValues });

    expect(randomShortId(8)).toBe("a1b2c3d4");
    expect(randomUUID).toHaveBeenCalledTimes(1);
    expect(getRandomValues).not.toHaveBeenCalled();
  });

  it("strips dashes from crypto.randomUUID when length exceeds 8", () => {
    mockGlobalCrypto({ randomUUID: () => "a1b2c3d4-e5f6-4789-abcd-ef0123456789" });
    expect(randomShortId(12)).toBe("a1b2c3d4e5f6");
  });

  it("falls back to crypto.getRandomValues when randomUUID is undefined (non-secure HTTP context)", () => {
    const getRandomValues = vi.fn((arr: Uint8Array) => {
      arr.set([0x0a, 0xbc, 0x01, 0xff]);
      return arr;
    });
    mockGlobalCrypto({ randomUUID: undefined, getRandomValues });

    expect(randomShortId(8)).toBe("0abc01ff");
    expect(getRandomValues).toHaveBeenCalledTimes(1);
  });

  it("falls back to Math.random when crypto is unavailable", () => {
    mockGlobalCrypto(undefined);
    vi.spyOn(Math, "random").mockReturnValue(0.5);

    const id = randomShortId(8);
    expect(id).toMatch(/^[0-9a-f]{8}$/u);
    expect(id).toBe("80000000");
  });

  it("returns empty string for non-positive lengths", () => {
    expect(randomShortId(0)).toBe("");
    expect(randomShortId(-4)).toBe("");
  });
});
