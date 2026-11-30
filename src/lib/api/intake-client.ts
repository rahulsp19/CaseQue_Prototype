import { FieldKey } from "@/core/fields";
import {
  CaseDetailDto,
  CaseSummaryDto,
  IntakeLanguage,
  SegmentLanguageCode,
  SpeakerRole,
  TranscriptSegmentDto,
} from "@/types/intake";

export class ApiError extends Error {
  status: number;
  code?: string;
  retryable?: boolean;

  constructor(
    message: string,
    status: number,
    options?: { code?: string; retryable?: boolean }
  ) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = options?.code;
    this.retryable = options?.retryable;
  }
}

async function parseResponse<T>(res: Response): Promise<T> {
  const data = (await res.json().catch(() => null)) as
    | (T & { error?: string; code?: string; retryable?: boolean })
    | null;

  if (!res.ok) {
    throw new ApiError(
      data?.error || `Request failed (${res.status})`,
      res.status,
      { code: data?.code, retryable: data?.retryable }
    );
  }
  if (!data) {
    throw new ApiError("Empty response from server.", res.status);
  }
  return data;
}

export async function fetchCases(): Promise<CaseSummaryDto[]> {
  const res = await fetch("/api/cases", { cache: "no-store" });
  const data = await parseResponse<{ cases: CaseSummaryDto[] }>(res);
  return data.cases;
}

export async function seedDemoCasesApi(): Promise<{
  insertedCases: number;
  skippedCases: number;
  caseIds: string[];
}> {
  const res = await fetch("/api/seed", { method: "POST" });
  return parseResponse<{
    insertedCases: number;
    skippedCases: number;
    caseIds: string[];
  }>(res);
}

export async function createCaseApi(payload: {
  title?: string;
  caseworkerName?: string;
  language?: IntakeLanguage;
}): Promise<CaseDetailDto> {
  const res = await fetch("/api/cases", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const data = await parseResponse<{ case: CaseDetailDto }>(res);
  return data.case;
}

export async function fetchCaseById(caseId: string): Promise<CaseDetailDto> {
  const res = await fetch(`/api/cases/${encodeURIComponent(caseId)}`, {
    cache: "no-store",
  });
  const data = await parseResponse<{ case: CaseDetailDto }>(res);
  return data.case;
}

export async function updateCaseApi(
  caseId: string,
  payload: {
    title?: string;
    caseworkerName?: string;
    language?: IntakeLanguage;
    consented?: boolean;
  }
): Promise<CaseDetailDto> {
  const res = await fetch(`/api/cases/${encodeURIComponent(caseId)}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const data = await parseResponse<{ case: CaseDetailDto }>(res);
  return data.case;
}

export async function deleteCaseApi(caseId: string): Promise<void> {
  const res = await fetch(`/api/cases/${encodeURIComponent(caseId)}`, {
    method: "DELETE",
  });
  await parseResponse<{ deleted: boolean }>(res);
}

export async function addSegmentApi(
  caseId: string,
  payload: {
    speaker: SpeakerRole;
    languageCode: SegmentLanguageCode;
    text: string;
    originalText?: string;
    confidence?: number;
    sourceType?: "manual" | "stt" | "seed";
  }
): Promise<TranscriptSegmentDto> {
  const res = await fetch(
    `/api/cases/${encodeURIComponent(caseId)}/segments`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }
  );
  const data = await parseResponse<{ segment: TranscriptSegmentDto }>(res);
  return data.segment;
}

export async function updateSegmentApi(
  caseId: string,
  segmentId: string,
  text: string
): Promise<TranscriptSegmentDto> {
  const res = await fetch(
    `/api/cases/${encodeURIComponent(caseId)}/segments/${encodeURIComponent(
      segmentId
    )}`,
    {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text }),
    }
  );
  const data = await parseResponse<{ segment: TranscriptSegmentDto }>(res);
  return data.segment;
}

export async function deleteSegmentApi(
  caseId: string,
  segmentId: string
): Promise<void> {
  const res = await fetch(
    `/api/cases/${encodeURIComponent(caseId)}/segments/${encodeURIComponent(
      segmentId
    )}`,
    {
      method: "DELETE",
    }
  );
  await parseResponse<{ deleted: boolean }>(res);
}

export interface HealthStatusDto {
  status: string;
  providers: {
    stt: "sarvam-configured" | "manual-fallback";
    llm: "configured" | "rule-fallback";
  };
}

export async function fetchHealthApi(): Promise<HealthStatusDto> {
  const res = await fetch("/api/health", { cache: "no-store" });
  return parseResponse<HealthStatusDto>(res);
}

export interface TranscribeAudioRequestPayload {
  audioBlobs: Blob[];
  durationSeconds?: number;
  speaker: SpeakerRole;
  mode: "transcribe" | "codemix";
  languageCode: "auto" | SegmentLanguageCode;
  previewOnly?: boolean;
  asyncBatch?: boolean;
}

export type BatchJobStateDto =
  | "Accepted"
  | "Pending"
  | "Running"
  | "Completed"
  | "Failed";

export interface TranscribeAudioResponseDto {
  segment: TranscriptSegmentDto | null;
  job?: {
    jobId: string;
    state: BatchJobStateDto;
  };
  preview?: {
    text: string;
    speaker: SpeakerRole;
    languageCode: SegmentLanguageCode;
    languageLabel: string;
    confidence: number;
  };
  stt: {
    provider: string;
    model: string;
    modeUsed: "transcribe" | "codemix";
    strategy: "single" | "chunked" | "batch";
    chunkCount: number;
    detectedLanguageCode?: SegmentLanguageCode;
    confidence?: number;
  };
}

export interface PollBatchTranscriptionResponseDto {
  status: BatchJobStateDto;
  segment?: TranscriptSegmentDto | null;
  job?: {
    jobId: string;
    state: BatchJobStateDto;
  };
  error?: string;
  code?: string;
  retryable?: boolean;
  preview?: {
    text: string;
    speaker: SpeakerRole;
    languageCode: SegmentLanguageCode;
    languageLabel: string;
    confidence: number;
  };
  stt?: {
    provider: string;
    model: string;
    modeUsed: "transcribe" | "codemix";
    strategy: "batch";
    chunkCount: number;
    detectedLanguageCode: SegmentLanguageCode;
    confidence: number;
  };
}

function inferClientExt(mimeType: string): string {
  const lower = (mimeType || "").toLowerCase();
  if (lower.includes("wav")) return "wav";
  if (lower.includes("ogg")) return "ogg";
  if (lower.includes("opus")) return "opus";
  if (lower.includes("mp4") || lower.includes("m4a")) return "m4a";
  if (lower.includes("mpeg") || lower.includes("mp3")) return "mp3";
  return "webm";
}

export async function transcribeAudioApi(
  caseId: string,
  payload: TranscribeAudioRequestPayload
): Promise<TranscribeAudioResponseDto> {
  const form = new FormData();
  const blobs = payload.audioBlobs;

  if (blobs.length === 1) {
    const blob = blobs[0];
    form.append("audio", blob, `recording.${inferClientExt(blob.type)}`);
  } else {
    blobs.forEach((blob, idx) => {
      form.append("chunks", blob, `chunk-${idx + 1}.${inferClientExt(blob.type)}`);
    });
  }

  form.append("speaker", payload.speaker);
  form.append("mode", payload.mode);
  form.append("languageCode", payload.languageCode);
  if (typeof payload.durationSeconds === "number") {
    form.append("durationSeconds", String(Math.round(payload.durationSeconds)));
  }
  if (payload.previewOnly) {
    form.append("previewOnly", "true");
  }
  if (payload.asyncBatch) {
    form.append("asyncBatch", "true");
  }

  const res = await fetch(
    `/api/cases/${encodeURIComponent(caseId)}/transcribe`,
    {
      method: "POST",
      body: form,
    }
  );
  return parseResponse<TranscribeAudioResponseDto>(res);
}

export async function pollBatchTranscriptionApi(
  caseId: string,
  jobId: string,
  params: {
    speaker: SpeakerRole;
    mode: "transcribe" | "codemix";
    previewOnly?: boolean;
  }
): Promise<PollBatchTranscriptionResponseDto> {
  const search = new URLSearchParams({
    speaker: params.speaker,
    mode: params.mode,
    previewOnly: params.previewOnly === false ? "false" : "true",
  });
  const res = await fetch(
    `/api/cases/${encodeURIComponent(caseId)}/transcribe/${encodeURIComponent(
      jobId
    )}?${search.toString()}`,
    { cache: "no-store" }
  );
  return parseResponse<PollBatchTranscriptionResponseDto>(res);
}

export interface AnalyzeCaseResponseDto {
  case: CaseDetailDto;
  analysis: {
    mode: "llm" | "mock" | "rule-fallback";
    provider: string;
    model: string;
    addedCount: number;
    rejectedCount: number;
    conflictCount: number;
    fallbackUsed: boolean;
    fallbackReason: string | null;
  };
}

export async function analyzeCaseApi(
  caseId: string,
  options?: { targetFieldKey?: FieldKey }
): Promise<AnalyzeCaseResponseDto> {
  const hasTarget = Boolean(options?.targetFieldKey);
  const res = await fetch(
    `/api/cases/${encodeURIComponent(caseId)}/analyze`,
    {
      method: "POST",
      ...(hasTarget
        ? {
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ targetFieldKey: options?.targetFieldKey }),
          }
        : {}),
    }
  );
  return parseResponse<AnalyzeCaseResponseDto>(res);
}

export async function editFactApi(
  caseId: string,
  factId: string,
  payload: { fieldKey?: string; displayValue: string }
): Promise<CaseDetailDto> {
  const res = await fetch(
    `/api/cases/${encodeURIComponent(caseId)}/facts/${encodeURIComponent(
      factId
    )}`,
    {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }
  );
  const data = await parseResponse<{ case: CaseDetailDto }>(res);
  return data.case;
}

export async function verifyFactApi(
  caseId: string,
  factId: string,
  payload: { basis: string; verifiedBy?: string }
): Promise<CaseDetailDto> {
  const res = await fetch(
    `/api/cases/${encodeURIComponent(caseId)}/facts/${encodeURIComponent(
      factId
    )}/verify`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }
  );
  const data = await parseResponse<{ case: CaseDetailDto }>(res);
  return data.case;
}

export async function resolveConflictApi(
  caseId: string,
  conflictId: string,
  payload: {
    chosenFactId?: string | null;
    resolvedValue: string;
    reason: string;
    resolvedBy?: string;
  }
): Promise<CaseDetailDto> {
  const res = await fetch(
    `/api/cases/${encodeURIComponent(caseId)}/conflicts/${encodeURIComponent(
      conflictId
    )}/resolve`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }
  );
  const data = await parseResponse<{ case: CaseDetailDto }>(res);
  return data.case;
}

export async function approveCaseApi(
  caseId: string,
  payload: {
    approverName: string;
    confirmed: true;
    overrideReason?: string;
  }
): Promise<CaseDetailDto> {
  const res = await fetch(
    `/api/cases/${encodeURIComponent(caseId)}/approve`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }
  );
  const data = await parseResponse<{ case: CaseDetailDto }>(res);
  return data.case;
}

export async function reopenCaseApi(
  caseId: string,
  payload?: { reopenedBy?: string; reason?: string }
): Promise<CaseDetailDto> {
  const res = await fetch(`/api/cases/${encodeURIComponent(caseId)}/reopen`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload ?? {}),
  });
  const data = await parseResponse<{ case: CaseDetailDto }>(res);
  return data.case;
}

export async function exportCaseJsonApi(
  caseId: string,
  format: "json" | "pdf" = "json"
): Promise<Record<string, unknown>> {
  const res = await fetch(`/api/cases/${encodeURIComponent(caseId)}/export`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ format }),
    cache: "no-store",
  });
  return parseResponse<Record<string, unknown>>(res);
}
