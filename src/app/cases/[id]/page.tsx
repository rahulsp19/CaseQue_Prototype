"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { ArrowLeft, Loader2 } from "lucide-react";
import { AppShell } from "@/components/shared/AppShell";
import { IntakeWorkspace } from "@/components/intake/IntakeWorkspace";
import { NewCaseModal } from "@/components/intake/NewCaseModal";
import { StatusBanner } from "@/components/shared/StatusBanner";
import {
  PollBatchTranscriptionResponseDto,
  TranscribeAudioRequestPayload,
  addSegmentApi,
  analyzeCaseApi,
  approveCaseApi,
  createCaseApi,
  deleteSegmentApi,
  editFactApi,
  exportCaseJsonApi,
  fetchCaseById,
  pollBatchTranscriptionApi,
  reopenCaseApi,
  resolveConflictApi,
  transcribeAudioApi,
  updateCaseApi,
  updateSegmentApi,
  verifyFactApi,
} from "@/lib/api/intake-client";
import { FieldKey } from "@/core/fields";
import {
  CaseDetailDto,
  IntakeLanguage,
  SegmentLanguageCode,
  SpeakerRole,
} from "@/types/intake";

export default function CaseWorkspacePage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const caseId = typeof params?.id === "string" ? params.id : "";

  const [caseRecord, setCaseRecord] = useState<CaseDetailDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [newCaseOpen, setNewCaseOpen] = useState(false);
  const [creatingCase, setCreatingCase] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  const loadCase = useCallback(async () => {
    if (!caseId) return;
    setLoading(true);
    setLoadError(null);
    try {
      const data = await fetchCaseById(caseId);
      setCaseRecord(data);
    } catch (error) {
      setCaseRecord(null);
      setLoadError(
        error instanceof Error ? error.message : "Failed to load saved case."
      );
    } finally {
      setLoading(false);
    }
  }, [caseId]);

  useEffect(() => {
    void loadCase();
  }, [loadCase]);

  const handleUpdateCase = async (payload: {
    title?: string;
    language?: IntakeLanguage;
    consented?: boolean;
  }) => {
    if (!caseRecord) return;
    const updated = await updateCaseApi(caseRecord.id, payload);
    setCaseRecord(updated);
  };

  const handleAddSegment = async (payload: {
    speaker: SpeakerRole;
    languageCode: SegmentLanguageCode;
    text: string;
    originalText?: string;
    confidence?: number;
    sourceType?: "manual" | "stt" | "seed";
  }) => {
    if (!caseRecord) return;
    await addSegmentApi(caseRecord.id, payload);
    const refreshed = await fetchCaseById(caseRecord.id);
    setCaseRecord(refreshed);
  };

  const handleTranscribeAudio = async (
    payload: TranscribeAudioRequestPayload
  ) => {
    if (!caseRecord) {
      throw new Error("No active case loaded.");
    }
    const res = await transcribeAudioApi(caseRecord.id, payload);
    if (res.segment) {
      const refreshed = await fetchCaseById(caseRecord.id);
      setCaseRecord(refreshed);
    }
    return res;
  };

  const handlePollBatchJob = async (
    jobId: string,
    params: {
      speaker: SpeakerRole;
      mode: "transcribe" | "codemix";
      previewOnly?: boolean;
    }
  ): Promise<PollBatchTranscriptionResponseDto> => {
    if (!caseRecord) {
      throw new Error("No active case loaded.");
    }
    const res = await pollBatchTranscriptionApi(caseRecord.id, jobId, params);
    if (res.segment) {
      const refreshed = await fetchCaseById(caseRecord.id);
      setCaseRecord(refreshed);
    }
    return res;
  };

  const handleAnalyzeCase = async (options?: { targetFieldKey?: FieldKey }) => {
    if (!caseRecord) {
      throw new Error("No active case loaded.");
    }
    const res = await analyzeCaseApi(caseRecord.id, options);
    setCaseRecord(res.case);
    return res.analysis;
  };

  const handleEditFact = async (payload: {
    factId: string;
    fieldKey?: FieldKey;
    displayValue: string;
  }) => {
    if (!caseRecord) return;
    const updated = await editFactApi(caseRecord.id, payload.factId, {
      fieldKey: payload.fieldKey,
      displayValue: payload.displayValue,
    });
    setCaseRecord(updated);
  };

  const handleVerifyFact = async (payload: {
    factId: string;
    basis: string;
  }) => {
    if (!caseRecord) return;
    const updated = await verifyFactApi(caseRecord.id, payload.factId, {
      basis: payload.basis,
    });
    setCaseRecord(updated);
  };

  const handleResolveConflict = async (payload: {
    conflictId: string;
    chosenFactId?: string | null;
    resolvedValue: string;
    reason: string;
  }) => {
    if (!caseRecord) return;
    const updated = await resolveConflictApi(
      caseRecord.id,
      payload.conflictId,
      {
        chosenFactId: payload.chosenFactId,
        resolvedValue: payload.resolvedValue,
        reason: payload.reason,
      }
    );
    setCaseRecord(updated);
  };

  const handleApproveCase = async (payload: {
    approverName: string;
    confirmed: true;
    overrideReason?: string;
  }) => {
    if (!caseRecord) return;
    const updated = await approveCaseApi(caseRecord.id, payload);
    setCaseRecord(updated);
  };

  const handleReopenCase = async () => {
    if (!caseRecord) return;
    const updated = await reopenCaseApi(caseRecord.id, {
      reopenedBy: caseRecord.caseworkerName,
    });
    setCaseRecord(updated);
  };

  const handleExportCase = async (format: "json" | "pdf" = "json") => {
    if (!caseRecord) {
      throw new Error("No active case loaded.");
    }
    const payload = await exportCaseJsonApi(caseRecord.id, format);
    const refreshed = await fetchCaseById(caseRecord.id);
    setCaseRecord(refreshed);
    return payload;
  };

  const handleUpdateSegment = async (segmentId: string, text: string) => {
    if (!caseRecord) return;
    await updateSegmentApi(caseRecord.id, segmentId, text);
    const refreshed = await fetchCaseById(caseRecord.id);
    setCaseRecord(refreshed);
  };

  const handleDeleteSegment = async (segmentId: string) => {
    if (!caseRecord) return;
    await deleteSegmentApi(caseRecord.id, segmentId);
    const refreshed = await fetchCaseById(caseRecord.id);
    setCaseRecord(refreshed);
  };

  const handleCreateCase = async (payload: {
    title?: string;
    caseworkerName?: string;
    language: IntakeLanguage;
  }) => {
    setCreatingCase(true);
    setCreateError(null);
    try {
      const created = await createCaseApi(payload);
      setNewCaseOpen(false);
      router.push(`/cases/${created.id}`);
    } catch (error) {
      setCreateError(
        error instanceof Error ? error.message : "Failed to create case."
      );
    } finally {
      setCreatingCase(false);
    }
  };

  return (
    <AppShell
      activeCaseLabel={caseRecord?.caseNumber.slice(-4)}
      onOpenNewCase={() => {
        setCreateError(null);
        setNewCaseOpen(true);
      }}
    >
      {loading ? (
        <div className="flex h-full min-h-[360px] flex-col items-center justify-center px-6 py-16 text-center">
          <Loader2 className="h-6 w-6 animate-spin text-[#0F5C4D] dark:text-[#48B89F]" />
          <p className="mt-3 text-[13px] font-medium text-[#6B6B6B] dark:text-[#A1A09A]">
            Loading saved intake workspace...
          </p>
        </div>
      ) : loadError || !caseRecord ? (
        <div className="mx-auto max-w-lg px-6 py-14">
          <StatusBanner
            status={{
              kind: "error",
              message: loadError || "Case record could not be loaded.",
            }}
            onRetry={() => void loadCase()}
          />
          <div className="mt-4">
            <Link
              href="/"
              className="inline-flex items-center gap-1.5 rounded-full border border-[#DCD7CC] bg-white px-4 py-2 text-[12.5px] font-medium text-[#1A1A1A] hover:bg-[#F5F3EC] dark:border-[#343434] dark:bg-[#252525] dark:text-[#F3F2EE]"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Back to Case List
            </Link>
          </div>
        </div>
      ) : (
        <IntakeWorkspace
          caseRecord={caseRecord}
          onUpdateCase={handleUpdateCase}
          onAddSegment={handleAddSegment}
          onTranscribeAudio={handleTranscribeAudio}
          onPollBatchJob={handlePollBatchJob}
          onAnalyzeCase={handleAnalyzeCase}
          onEditFact={handleEditFact}
          onVerifyFact={handleVerifyFact}
          onResolveConflict={handleResolveConflict}
          onApproveCase={handleApproveCase}
          onReopenCase={handleReopenCase}
          onExportCase={handleExportCase}
          onUpdateSegment={handleUpdateSegment}
          onDeleteSegment={handleDeleteSegment}
        />
      )}

      <NewCaseModal
        open={newCaseOpen}
        submitting={creatingCase}
        errorMessage={createError}
        onClose={() => setNewCaseOpen(false)}
        onCreate={handleCreateCase}
      />
    </AppShell>
  );
}
