import { NextResponse } from "next/server";
import { FieldKey, isValidFieldKey } from "@/core/fields";
import { mergeCandidateFacts } from "@/core/merging";
import {
  CaseApprovedError,
  ConsentRequiredError,
  NotFoundError,
  assertCaseReadyForCapture,
  getCaseById,
  syncCaseFactsFromMerge,
} from "@/db/intake-repository";
import {
  extractCandidateFactsWithFallback,
  extractFactsWithRules,
} from "@/lib/providers/llm";

export const dynamic = "force-dynamic";

interface RouteContext {
  params: Promise<{ id: string }>;
}

export async function POST(request: Request, context: RouteContext) {
  const { id } = await context.params;

  let targetFieldKey: FieldKey | undefined;
  try {
    const contentType = request.headers.get("content-type") ?? "";
    if (contentType.includes("application/json")) {
      const body = (await request.json().catch(() => null)) as {
        targetFieldKey?: unknown;
      } | null;
      if (
        body &&
        typeof body.targetFieldKey === "string" &&
        isValidFieldKey(body.targetFieldKey)
      ) {
        targetFieldKey = body.targetFieldKey;
      }
    }
  } catch {
    targetFieldKey = undefined;
  }

  try {
    assertCaseReadyForCapture(id);
  } catch (error) {
    if (error instanceof NotFoundError) {
      return NextResponse.json({ error: error.message }, { status: 404 });
    }
    if (error instanceof CaseApprovedError) {
      return NextResponse.json({ error: error.message }, { status: 409 });
    }
    if (error instanceof ConsentRequiredError) {
      return NextResponse.json({ error: error.message }, { status: 403 });
    }
    console.error("POST /api/cases/[id]/analyze precheck failed:", error);
    return NextResponse.json(
      { error: "Failed to verify case state before analysis." },
      { status: 500 }
    );
  }

  const caseRecord = getCaseById(id);
  if (!caseRecord) {
    return NextResponse.json({ error: "Case not found." }, { status: 404 });
  }

  if (caseRecord.segments.length === 0) {
    return NextResponse.json(
      {
        error:
          "Add or transcribe at least one transcript segment before extracting facts.",
      },
      { status: 400 }
    );
  }

  try {
    const extraction = await extractCandidateFactsWithFallback({
      caseId: id,
      language: caseRecord.language,
      segments: caseRecord.segments,
      targetFieldKey,
    });

    let mode = extraction.mode;
    let provider = extraction.provider;
    let model = extraction.model;
    let fallbackUsed = extraction.fallbackUsed;
    let fallbackReason = extraction.fallbackReason;

    let merged = mergeCandidateFacts(
      caseRecord.facts,
      extraction.candidates,
      caseRecord.segments,
      id,
      undefined,
      { targetFieldKey }
    );

    // If the LLM returned candidates but ALL were rejected as ungrounded, fall back safely
    if (
      mode === "llm" &&
      extraction.candidates.length > 0 &&
      merged.addedCount === 0 &&
      merged.rejectedCount === extraction.candidates.length
    ) {
      const ruleCandidates = extractFactsWithRules(caseRecord.segments, {
        targetFieldKey,
      });
      merged = mergeCandidateFacts(
        caseRecord.facts,
        ruleCandidates,
        caseRecord.segments,
        id,
        undefined,
        { targetFieldKey }
      );
      mode = "rule-fallback";
      provider = "rule-extractor";
      model = "deterministic-rules-v1";
      fallbackUsed = true;
      fallbackReason =
        "LLM produced only ungrounded candidates; fell back to deterministic rule extractor.";
    }

    const updatedCase = syncCaseFactsFromMerge(id, {
      mergedFacts: merged.facts,
      auditSummary: `Extracted facts via ${provider} (${mode}): +${merged.addedCount} added, ${merged.rejectedCount} ungrounded skipped, ${merged.conflicts.length} active conflicts`,
      actor: `${provider} (${model})`,
    });

    return NextResponse.json({
      case: updatedCase,
      analysis: {
        mode,
        provider,
        model,
        addedCount: merged.addedCount,
        rejectedCount: merged.rejectedCount,
        conflictCount: merged.conflicts.length,
        fallbackUsed,
        fallbackReason,
      },
    });
  } catch (error) {
    if (error instanceof CaseApprovedError) {
      return NextResponse.json({ error: error.message }, { status: 409 });
    }
    console.error("POST /api/cases/[id]/analyze failed:", error);
    return NextResponse.json(
      { error: "Failed to analyze transcript and persist facts." },
      { status: 500 }
    );
  }
}
