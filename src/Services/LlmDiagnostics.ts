import { ProviderError } from "@/Lib/Errors/ApiError";
import { streamChat } from "@/Providers/LLM";
import { llmProviderSchema, type ModelTestBody } from "@/Types/Settings";
import { modelTestResponseSchema, type ModelTestResponse } from "@/Types/LlmDiagnostics";

/** Exercise the same adapter and generation settings used by queries, without saving any settings. */
export async function testLlmModel(body: ModelTestBody, signal?: AbortSignal): Promise<ModelTestResponse> {
  const config = llmProviderSchema.parse({
    ...body.model,
    provider: body.provider.type,
    providerName: body.provider.name || body.provider.type,
    baseUrl: body.provider.apiHost,
    apiKey: body.provider.apiKey,
  });
  const deadline = AbortSignal.timeout(30_000);
  const combined = signal != null ? AbortSignal.any([signal, deadline]) : deadline;
  const start = Date.now();
  let text = "";
  let finishReason = "";
  for await (const chunk of streamChat(
    "This is a connection test. Reply with OK only.",
    "Reply with OK.",
    config,
    combined,
    undefined,
    (reason) => {
      finishReason = reason;
    },
  ))
    text += chunk;
  if (text.trim().length === 0) {
    throw new ProviderError(
      `${config.model}: test returned no text (finish_reason=${finishReason || "unknown"})`,
      config.provider,
      false,
    );
  }
  return modelTestResponseSchema.parse({ model: config.model, latencyMs: Date.now() - start, text, finishReason });
}
