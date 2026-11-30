import { z } from "zod";
import { FIELD_SPECS, FieldKey, isValidFieldKey } from "@/core/fields";
import { CandidateFactInput } from "@/core/grounding";
import { TranscriptSegmentDto } from "@/types/intake";

const FIELD_KEYS = FIELD_SPECS.map((f) => f.key) as [FieldKey, ...FieldKey[]];

export const llmCandidateSchema = z.object({
  fieldKey: z
    .string()
    .refine((val): val is FieldKey => isValidFieldKey(val), {
      message: "Unsupported fieldKey from LLM output.",
    }),
  displayValue: z.string().trim().min(1).max(500),
  sourceSegmentId: z.string().trim().min(1).nullable().optional(),
  sourceQuote: z.string().trim().min(1).max(400).nullable().optional(),
  confidence: z.number().min(0).max(1).optional(),
});

export const llmExtractionOutputSchema = z.object({
  candidates: z.array(llmCandidateSchema).max(60),
});

export type ExtractionMode = "llm" | "mock" | "rule-fallback";

export class LlmProviderError extends Error {
  code: "MISSING_API_KEY" | "TIMEOUT" | "RATE_LIMITED" | "MALFORMED_OUTPUT" | "PROVIDER_ERROR";
  retryable: boolean;

  constructor(
    code: LlmProviderError["code"],
    message: string,
    retryable = false
  ) {
    super(message);
    this.name = "LlmProviderError";
    this.code = code;
    this.retryable = retryable;
  }
}

export interface LlmExtractionInput {
  caseId: string;
  language: string;
  segments: ReadonlyArray<TranscriptSegmentDto>;
  targetFieldKey?: FieldKey;
  timeoutMs?: number;
}

export interface LlmExtractionResult {
  candidates: CandidateFactInput[];
  provider: string;
  model: string;
  mode: ExtractionMode;
}

export interface LlmExtractionProvider {
  readonly name: string;
  readonly model: string;
  isConfigured(): boolean;
  extract(input: LlmExtractionInput): Promise<LlmExtractionResult>;
}

export const EXTRACTION_SYSTEM_PROMPT = `You are a structured information extraction assistant for CaseCue, a labour-rights helpline intake system in India.
Extract ONLY facts explicitly stated in the provided transcript segments.

Allowed fieldKey values: ${FIELD_KEYS.join(", ")}.

Strict safety rules:
1. NEVER invent or infer missing facts. If a field is not stated, omit it.
2. NEVER resolve contradictions on your own. If two different wages, dates, or names appear, output separate candidate items for each claim with their exact sourceSegmentId and sourceQuote.
3. NEVER mark anything verified, assess credibility, give legal advice, or determine eligibility.
4. NEVER compute or derive an amount owed unless the caller explicitly states the owed amount or confirms all inputs.
5. Every candidate MUST include sourceSegmentId (exact id from input) and sourceQuote (verbatim substring from that segment).
6. Return valid JSON matching: {"candidates":[{"fieldKey":"...","displayValue":"...","sourceSegmentId":"...","sourceQuote":"...","confidence":0.9}]}`;
