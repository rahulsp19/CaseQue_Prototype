import { CandidateFactInput } from "@/core/grounding";
import {
  EXTRACTION_SYSTEM_PROMPT,
  LlmExtractionInput,
  LlmExtractionProvider,
  LlmExtractionResult,
  LlmProviderError,
  llmExtractionOutputSchema,
} from "./types";

const DEFAULT_TIMEOUT_MS = 20_000;
const GEMINI_MODEL = "gemini-2.5-flash";
const OPENAI_MODEL = "gpt-4o-mini";

function stripJsonFence(raw: string): string {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  return fenced ? fenced[1].trim() : trimmed;
}

function buildTranscriptPrompt(input: LlmExtractionInput): string {
  const lines = input.segments.map((seg) => ({
    segmentId: seg.id,
    sequence: seg.sequence,
    speaker: seg.speaker,
    languageCode: seg.languageCode,
    text: seg.text,
    englishTranslation: seg.englishTranslation,
  }));

  const targetHint = input.targetFieldKey
    ? `\nActive Follow-up Target Field for Latest Caller Answer: ${input.targetFieldKey} (treat concise/direct latest caller answers as addressing this field when applicable)`
    : "";

  return `Case ID: ${input.caseId}
Primary Intake Language: ${input.language}${targetHint}

Transcript segments (JSON):
${JSON.stringify(lines, null, 2)}

Extract structured candidate facts grounded to these segments.`;
}

function parseAndValidateModelJson(rawText: string): CandidateFactInput[] {
  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(stripJsonFence(rawText));
  } catch {
    throw new LlmProviderError(
      "MALFORMED_OUTPUT",
      "LLM returned invalid JSON output.",
      true
    );
  }

  const validated = llmExtractionOutputSchema.safeParse(parsedJson);
  if (!validated.success) {
    throw new LlmProviderError(
      "MALFORMED_OUTPUT",
      `LLM JSON failed schema validation: ${
        validated.error.issues[0]?.message ?? "invalid shape"
      }`,
      true
    );
  }

  return validated.data.candidates.map((c) => ({
    fieldKey: c.fieldKey,
    displayValue: c.displayValue,
    sourceSegmentId: c.sourceSegmentId ?? null,
    sourceQuote: c.sourceQuote ?? null,
    confidence: c.confidence ?? 0.85,
    origin: "llm" as const,
  }));
}

export interface RealLlmAdapterOptions {
  apiKey?: string;
  model?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

export function createGeminiLlmProvider(
  options: RealLlmAdapterOptions = {}
): LlmExtractionProvider {
  const getKey = () =>
    (options.apiKey !== undefined
      ? options.apiKey
      : process.env.GEMINI_API_KEY || ""
    ).trim();
  const model = options.model || GEMINI_MODEL;
  const fetchImpl = options.fetchImpl ?? fetch;

  return {
    name: "gemini",
    model,

    isConfigured(): boolean {
      return Boolean(getKey());
    },

    async extract(input: LlmExtractionInput): Promise<LlmExtractionResult> {
      const apiKey = getKey();
      if (!apiKey) {
        throw new LlmProviderError(
          "MISSING_API_KEY",
          "GEMINI_API_KEY is not configured.",
          false
        );
      }

      const timeoutMs =
        input.timeoutMs ?? options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);

      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
        model
      )}:generateContent?key=${encodeURIComponent(apiKey)}`;

      let res: Response;
      try {
        res = await fetchImpl(url, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            systemInstruction: {
              parts: [{ text: EXTRACTION_SYSTEM_PROMPT }],
            },
            contents: [
              {
                role: "user",
                parts: [{ text: buildTranscriptPrompt(input) }],
              },
            ],
            generationConfig: {
              temperature: 0.1,
              responseMimeType: "application/json",
            },
          }),
          signal: controller.signal,
        });
      } catch (err) {
        if (err instanceof Error && err.name === "AbortError") {
          throw new LlmProviderError("TIMEOUT", "Gemini request timed out.", true);
        }
        throw new LlmProviderError(
          "PROVIDER_ERROR",
          "Failed to reach Gemini API.",
          true
        );
      } finally {
        clearTimeout(timer);
      }

      if (!res.ok) {
        if (res.status === 429) {
          throw new LlmProviderError(
            "RATE_LIMITED",
            "Gemini API rate limit reached.",
            true
          );
        }
        throw new LlmProviderError(
          "PROVIDER_ERROR",
          `Gemini API returned status ${res.status}.`,
          res.status >= 500
        );
      }

      let body: {
        candidates?: Array<{
          content?: { parts?: Array<{ text?: string }> };
        }>;
      };
      try {
        body = (await res.json()) as typeof body;
      } catch {
        throw new LlmProviderError(
          "MALFORMED_OUTPUT",
          "Gemini returned unreadable JSON envelope.",
          true
        );
      }

      const rawText =
        body.candidates?.[0]?.content?.parts?.[0]?.text ?? "";
      if (!rawText) {
        throw new LlmProviderError(
          "MALFORMED_OUTPUT",
          "Gemini response contained no candidate text.",
          true
        );
      }

      return {
        candidates: parseAndValidateModelJson(rawText),
        provider: "gemini",
        model,
        mode: "llm",
      };
    },
  };
}

export function createOpenAiLlmProvider(
  options: RealLlmAdapterOptions = {}
): LlmExtractionProvider {
  const getKey = () =>
    (options.apiKey !== undefined
      ? options.apiKey
      : process.env.OPENAI_API_KEY || ""
    ).trim();
  const model = options.model || OPENAI_MODEL;
  const fetchImpl = options.fetchImpl ?? fetch;

  return {
    name: "openai",
    model,

    isConfigured(): boolean {
      return Boolean(getKey());
    },

    async extract(input: LlmExtractionInput): Promise<LlmExtractionResult> {
      const apiKey = getKey();
      if (!apiKey) {
        throw new LlmProviderError(
          "MISSING_API_KEY",
          "OPENAI_API_KEY is not configured.",
          false
        );
      }

      const timeoutMs =
        input.timeoutMs ?? options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);

      let res: Response;
      try {
        res = await fetchImpl("https://api.openai.com/v1/chat/completions", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${apiKey}`,
          },
          body: JSON.stringify({
            model,
            temperature: 0.1,
            response_format: { type: "json_object" },
            messages: [
              { role: "system", content: EXTRACTION_SYSTEM_PROMPT },
              { role: "user", content: buildTranscriptPrompt(input) },
            ],
          }),
          signal: controller.signal,
        });
      } catch (err) {
        if (err instanceof Error && err.name === "AbortError") {
          throw new LlmProviderError("TIMEOUT", "OpenAI request timed out.", true);
        }
        throw new LlmProviderError(
          "PROVIDER_ERROR",
          "Failed to reach OpenAI API.",
          true
        );
      } finally {
        clearTimeout(timer);
      }

      if (!res.ok) {
        if (res.status === 429) {
          throw new LlmProviderError(
            "RATE_LIMITED",
            "OpenAI API rate limit reached.",
            true
          );
        }
        throw new LlmProviderError(
          "PROVIDER_ERROR",
          `OpenAI API returned status ${res.status}.`,
          res.status >= 500
        );
      }

      let body: {
        choices?: Array<{ message?: { content?: string } }>;
      };
      try {
        body = (await res.json()) as typeof body;
      } catch {
        throw new LlmProviderError(
          "MALFORMED_OUTPUT",
          "OpenAI returned unreadable JSON envelope.",
          true
        );
      }

      const rawText = body.choices?.[0]?.message?.content ?? "";
      if (!rawText) {
        throw new LlmProviderError(
          "MALFORMED_OUTPUT",
          "OpenAI response contained empty content.",
          true
        );
      }

      return {
        candidates: parseAndValidateModelJson(rawText),
        provider: "openai",
        model,
        mode: "llm",
      };
    },
  };
}
