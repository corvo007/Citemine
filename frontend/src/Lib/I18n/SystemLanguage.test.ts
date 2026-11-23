import { expect, it } from "vitest";
import { systemLanguage } from "@/Lib/I18n";

it("follows the system's first Chinese or English preference, English otherwise", () => {
  expect(systemLanguage(["zh-CN", "en-US"])).toBe("zh");
  expect(systemLanguage(["zh-Hant-TW"])).toBe("zh");
  expect(systemLanguage(["en-US", "zh-CN"])).toBe("en");
  expect(systemLanguage(["ja-JP", "zh-CN"])).toBe("zh");
  expect(systemLanguage(["ja-JP"])).toBe("en");
  expect(systemLanguage([])).toBe("en");
});
