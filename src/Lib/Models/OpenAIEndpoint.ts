export function isOpenAIEndpoint(address: string): boolean {
  return URL.parse(address)?.hostname === "api.openai.com";
}

/** Native OpenAI API addresses need /v1; compatible services keep their configured path. */
export function openAIBaseUrl(address: string): string {
  const base = address.trim().replace(/\/+$/, "");
  const url = URL.parse(base);
  if (url?.hostname === "api.openai.com" && url.pathname === "/") {
    url.pathname = "/v1";
    return url.href;
  }
  return base;
}

/** GPT-5+ and o-series use the native reasoning/tool protocol on the official service. */
export function usesOpenAIResponses(address: string, model: string): boolean {
  return isOpenAIEndpoint(address) && /^(?:gpt-(?:[5-9]|\d{2,})(?:[.-]|$)|o\d)/i.test(model);
}
