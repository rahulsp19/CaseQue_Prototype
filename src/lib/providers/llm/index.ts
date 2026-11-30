import { extractFactsWithRules } from "./rule-extractor";
import {
  createGeminiLlmProvider,
  createOpenAiLlmProvider,
} from "./real-provider";
import { createMockLlmProvider } from "./mock-provider";
import {
  ExtractionMode,
  LlmExtractionInput,
  LlmExtractionProvider,
} from "./types";

let overrideProvider: LlmExtractionProvider | null = null;

export function getConfiguredLlmProvider(): LlmExtractionProvider | null {
  if (overrideProvider) return overrideProvider;

  const requested = (process.env.LLM_PROVIDER || "").trim().toLowerCase();
  if (requested === "mock") {
    return createMockLlmProvider();
  }
  if (requested === "openai" && process.env.OPENAI_API_KEY?.trim()) {
    return createOpenAiLlmProvider();
  }
  if (requested === "gemini" && process.env.GEMINI_API_KEY?.trim()) {
    return createGeminiLlmProvider();
  }

  // Auto-select real provider when credentials exist
  if (process.env.GEMINI_API_KEY?.trim()) {
    return createGeminiLlmProvider();
  }
  if (process.env.OPENAI_API_KEY?.trim()) {
    return createOpenAiLlmProvider();
  }

  return null;
}

export function setLlmProviderForTest(
  provider: LlmExtractionProvider | null
): void {
  overrideProvider = provider;
}

export async function extractCandidateFactsWithFallback(
  input: LlmExtractionInput
): Promise<{
  candidates: ReturnType<typeof extractFactsWithRules>;
  mode: ExtractionMode;
  provider: string;
  model: string;
  fallbackUsed: boolean;
  fallbackReason: string | null;
}> {
  const provider = getConfiguredLlmProvider();
  if (!provider || !provider.isConfigured()) {
    return {
      candidates: extractFactsWithRules(input.segments, {
        targetFieldKey: input.targetFieldKey,
      }),
      mode: "rule-fallback",
      provider: "rule-extractor",
      model: "deterministic-rules-v1",
      fallbackUsed: true,
      fallbackReason: "No LLM API key configured; running deterministic rule fallback.",
    };
  }

  try {
    const result = await provider.extract(input);
    return {
      candidates: result.candidates,
      mode: result.mode,
      provider: result.provider,
      model: result.model,
      fallbackUsed: result.mode !== "llm",
      fallbackReason:
        result.mode === "mock" ? "Configured LLM_PROVIDER=mock." : null,
    };
  } catch (error) {
    const reason =
      error instanceof Error
        ? error.message
        : "LLM provider failed unexpectedly.";
    return {
      candidates: extractFactsWithRules(input.segments, {
        targetFieldKey: input.targetFieldKey,
      }),
      mode: "rule-fallback",
      provider: "rule-extractor",
      model: "deterministic-rules-v1",
      fallbackUsed: true,
      fallbackReason: `${reason} Fell back to deterministic rule extractor.`,
    };
  }
}

export * from "./types";
export { extractFactsWithRules } from "./rule-extractor";
export {
  createGeminiLlmProvider,
  createOpenAiLlmProvider,
} from "./real-provider";
export { createMockLlmProvider } from "./mock-provider";
