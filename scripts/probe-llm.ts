import { initializeDatabase } from "@/DB/Seed";
import { chatComplete } from "@/Providers/LLM";
import { getSettings } from "@/Services/Settings";
import { resolveModel } from "@/Types/Settings";

await initializeDatabase();

const modelIds = process.argv.slice(2);
if (modelIds.length === 0) throw new Error("Usage: yarn tsx scripts/probe-llm.ts <model-id> [...model-id]");

const settings = getSettings();
for (const modelId of modelIds) {
  const config = { ...resolveModel(settings.llmProviders, modelId), maxTokens: 8, temperature: 0 };
  try {
    const response = await chatComplete("Reply with exactly OK.", "Ping", config, AbortSignal.timeout(30_000));
    console.log(`${modelId}: OK (${JSON.stringify(response.trim().slice(0, 40))})`);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.log(`${modelId}: ERROR (${message.slice(0, 240)})`);
  }
}
