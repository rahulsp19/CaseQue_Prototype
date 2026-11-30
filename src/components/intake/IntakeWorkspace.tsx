"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  ArrowLeft,
  ArrowRight,
  Check,
  Edit3,
  FileCheck2,
  Loader2,
  Lock,
  Sparkles,
  Unlock,
  X,
} from "lucide-react";
import {
  FieldKey,
  computeCompleteness,
  deriveWorkflowState,
  detectConflicts,
  generatePrioritizedFollowups,
  hasActiveReopen,
} from "@/core";
import {
  CaseDetailDto,
  INTAKE_LANGUAGE_OPTIONS,
  IntakeLanguage,
  SegmentLanguageCode,
  SpeakerRole,
} from "@/types/intake";
import {
  AnalyzeCaseResponseDto,
  PollBatchTranscriptionResponseDto,
  TranscribeAudioRequestPayload,
  TranscribeAudioResponseDto,
} from "@/lib/api/intake-client";
import { CaseDetailsTab } from "@/components/intake/CaseDetailsTab";
import { ConsentGate } from "@/components/intake/ConsentGate";
import {
  ExportPanel,
  PrintableCaseReport,
} from "@/components/intake/ExportPanel";
import { IntakeContextSidebar } from "@/components/intake/IntakeContextSidebar";
import { ManualTranscriptPanel } from "@/components/intake/ManualTranscriptPanel";
import { ReviewApprovalTab } from "@/components/intake/ReviewApprovalTab";
import { FeedbackState, StatusBanner } from "@/components/shared/StatusBanner";
import { WorkflowStatusBadge } from "@/components/shared/WorkflowStatusBadge";

type WorkspaceTab = "intake" | "details" | "review";

interface IntakeWorkspaceProps {
  caseRecord: CaseDetailDto;
  onUpdateCase: (payload: {
    title?: string;
    language?: IntakeLanguage;
    consented?: boolean;
  }) => Promise<void>;
  onAddSegment: (payload: {
    speaker: SpeakerRole;
    languageCode: SegmentLanguageCode;
    text: string;
    originalText?: string;
    confidence?: number;
    sourceType?: "manual" | "stt" | "seed";
  }) => Promise<void>;
  onTranscribeAudio: (
    payload: TranscribeAudioRequestPayload
  ) => Promise<TranscribeAudioResponseDto>;
  onPollBatchJob?: (
    jobId: string,
    params: {
      speaker: SpeakerRole;
      mode: "transcribe" | "codemix";
      previewOnly?: boolean;
    }
  ) => Promise<PollBatchTranscriptionResponseDto>;
  onAnalyzeCase: (options?: {
    targetFieldKey?: FieldKey;
  }) => Promise<AnalyzeCaseResponseDto["analysis"]>;
  onEditFact: (payload: {
    factId: string;
    fieldKey?: FieldKey;
    displayValue: string;
  }) => Promise<void>;
  onVerifyFact: (payload: { factId: string; basis: string }) => Promise<void>;
  onResolveConflict: (payload: {
    conflictId: string;
    chosenFactId?: string | null;
    resolvedValue: string;
    reason: string;
  }) => Promise<void>;
  onApproveCase: (payload: {
    approverName: string;
    confirmed: true;
    overrideReason?: string;
  }) => Promise<void>;
  onReopenCase: () => Promise<void>;
  onExportCase: (format?: "json" | "pdf") => Promise<Record<string, unknown>>;
  onUpdateSegment: (segmentId: string, text: string) => Promise<void>;
  onDeleteSegment: (segmentId: string) => Promise<void>;
}

export function IntakeWorkspace({
  caseRecord,
  onUpdateCase,
  onAddSegment,
  onTranscribeAudio,
  onPollBatchJob,
  onAnalyzeCase,
  onEditFact,
  onVerifyFact,
  onResolveConflict,
  onApproveCase,
  onReopenCase,
  onExportCase,
  onUpdateSegment,
  onDeleteSegment,
}: IntakeWorkspaceProps) {
  const [activeTab, setActiveTab] = useState<WorkspaceTab>("intake");
  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState(caseRecord.title);
  const [metaStatus, setMetaStatus] = useState<FeedbackState>({ kind: "idle" });
  const [consentSaving, setConsentSaving] = useState(false);
  const [consentError, setConsentError] = useState<string | null>(null);
  const [analyzing, setAnalyzing] = useState(false);
  const [analysisBanner, setAnalysisBanner] = useState<FeedbackState>({
    kind: "idle",
  });
  const [highlightedSegmentId, setHighlightedSegmentId] = useState<
    string | null
  >(null);
  const [exportOpen, setExportOpen] = useState(false);
  const [reopening, setReopening] = useState(false);
  const [activeFollowup, setActiveFollowup] = useState<{
    fieldKey?: FieldKey;
    label: string;
    question: string;
  } | null>(null);
  const composerInputRef = useRef<HTMLTextAreaElement | null>(null);
  const voiceRecorderRef = useRef<HTMLDivElement | null>(null);

  const isReadOnly = caseRecord.status === "approved";

  // Safely honor ?tab=intake|details|review on initial load without page reload
  useEffect(() => {
    if (typeof window === "undefined") return;
    const param = new URLSearchParams(window.location.search).get("tab");
    if (param === "details" || param === "review" || param === "intake") {
      setActiveTab(param);
    }
  }, []);

  const switchTab = useCallback((nextTab: WorkspaceTab) => {
    setActiveTab(nextTab);
    if (typeof window !== "undefined") {
      const url = new URL(window.location.href);
      if (nextTab === "intake") {
        url.searchParams.delete("tab");
      } else {
        url.searchParams.set("tab", nextTab);
      }
      window.history.replaceState(null, "", url.pathname + url.search);
    }
  }, []);

  const conflicts = useMemo(
    () => detectConflicts(caseRecord.facts),
    [caseRecord.facts]
  );
  const completeness = useMemo(
    () => computeCompleteness(caseRecord.facts, conflicts),
    [caseRecord.facts, conflicts]
  );
  const followups = useMemo(
    () =>
      generatePrioritizedFollowups(
        completeness,
        conflicts,
        3,
        caseRecord.segments,
        caseRecord.facts
      ),
    [completeness, conflicts, caseRecord.segments, caseRecord.facts]
  );
  const workflow = useMemo(() => {
    const activeFacts = caseRecord.facts.filter((f) => f.active);
    const wasReopened = hasActiveReopen(
      caseRecord.status,
      caseRecord.auditEvents
    );
    return deriveWorkflowState({
      status: caseRecord.status,
      consented: caseRecord.consented,
      approvedAt: caseRecord.approvedAt,
      segmentCount: caseRecord.segments.length,
      factCount: activeFacts.length,
      completeness,
      conflicts,
      activeFacts,
      wasReopened,
    });
  }, [caseRecord, completeness, conflicts]);

  const displayCaseTitle = useMemo(() => {
    const workerName = caseRecord.facts
      .find((f) => f.active && f.fieldKey === "worker_name")
      ?.displayValue?.trim();
    if (
      workerName &&
      (caseRecord.title.startsWith(`${workerName} —`) ||
        caseRecord.title.startsWith(`${workerName} -`))
    ) {
      return workerName;
    }
    return caseRecord.title;
  }, [caseRecord.facts, caseRecord.title]);

  useEffect(() => {
    setTitleDraft(caseRecord.title);
    setEditingTitle(false);
  }, [caseRecord.id, caseRecord.title]);

  const handleSaveTitle = async () => {
    const trimmed = titleDraft.trim();
    if (!trimmed) return;
    if (trimmed === caseRecord.title) {
      setEditingTitle(false);
      return;
    }

    setMetaStatus({ kind: "loading", message: "Saving case title..." });
    try {
      await onUpdateCase({ title: trimmed });
      setEditingTitle(false);
      setMetaStatus({ kind: "success", message: "Case title updated." });
    } catch (error) {
      setMetaStatus({
        kind: "error",
        message:
          error instanceof Error ? error.message : "Failed to save case title.",
      });
    }
  };

  const handleChangeLanguage = async (language: IntakeLanguage) => {
    setMetaStatus({ kind: "loading", message: "Updating intake language..." });
    try {
      await onUpdateCase({ language });
      setMetaStatus({ kind: "success", message: "Intake language updated." });
    } catch (error) {
      setMetaStatus({
        kind: "error",
        message:
          error instanceof Error
            ? error.message
            : "Failed to update intake language.",
      });
    }
  };

  const handleToggleConsent = async (nextConsented: boolean) => {
    setConsentSaving(true);
    setConsentError(null);
    try {
      await onUpdateCase({ consented: nextConsented });
    } catch (error) {
      setConsentError(
        error instanceof Error ? error.message : "Failed to save consent state."
      );
    } finally {
      setConsentSaving(false);
    }
  };

  const handleAnalyze = async (options?: { targetFieldKey?: FieldKey }) => {
    if (analyzing || isReadOnly || !caseRecord.consented) return;
    setAnalyzing(true);
    setAnalysisBanner({
      kind: "loading",
      message: "Extracting and grounding structured facts...",
    });
    const effectiveTarget = options?.targetFieldKey ?? activeFollowup?.fieldKey;
    try {
      const info = await onAnalyzeCase(
        effectiveTarget ? { targetFieldKey: effectiveTarget } : undefined
      );
      const modeLabel = info.fallbackUsed
        ? `Fallback (${info.provider})`
        : `${info.provider} (${info.model})`;
      const reasonSuffix = info.fallbackReason ? ` — ${info.fallbackReason}` : "";
      setAnalysisBanner({
        kind: "success",
        message: `${modeLabel}: +${info.addedCount} facts extracted, ${info.conflictCount} conflicts detected${reasonSuffix}`,
      });
    } catch (error) {
      setAnalysisBanner({
        kind: "error",
        message:
          error instanceof Error ? error.message : "Fact extraction failed.",
      });
    } finally {
      setAnalyzing(false);
    }
  };

  const handleReopen = async () => {
    if (!isReadOnly || reopening) return;
    setReopening(true);
    setMetaStatus({ kind: "loading", message: "Reopening approved case..." });
    try {
      await onReopenCase();
      setMetaStatus({
        kind: "success",
        message:
          "Case reopened for editing. Re-approval is required before export.",
      });
    } catch (error) {
      setMetaStatus({
        kind: "error",
        message:
          error instanceof Error ? error.message : "Failed to reopen case.",
      });
    } finally {
      setReopening(false);
    }
  };

  const handleSaveAndAnalyzeSegment = async (payload: {
    speaker: SpeakerRole;
    languageCode: SegmentLanguageCode;
    text: string;
    originalText?: string;
    confidence?: number;
    sourceType?: "manual" | "stt" | "seed";
    targetFieldKey?: FieldKey;
  }) => {
    const { targetFieldKey, ...segmentPayload } = payload;
    await onAddSegment(segmentPayload);
    await handleAnalyze({
      targetFieldKey: targetFieldKey ?? activeFollowup?.fieldKey,
    });
  };

  const handleFocusVoiceForFollowup = (followup: {
    fieldKey?: FieldKey;
    label: string;
    question: string;
  }) => {
    setActiveFollowup(followup);
    switchTab("intake");
    requestAnimationFrame(() => {
      const voiceEl = voiceRecorderRef.current;
      if (voiceEl) {
        voiceEl.scrollIntoView({ behavior: "smooth", block: "center" });
        const recordBtn = voiceEl.querySelector<HTMLButtonElement>(
          "button[data-record-trigger='true']"
        );
        if (recordBtn && !recordBtn.disabled) {
          recordBtn.focus({ preventScroll: true });
          return;
        }
      }
      const composerEl = composerInputRef.current;
      if (composerEl) {
        composerEl.scrollIntoView({ behavior: "smooth", block: "center" });
        composerEl.focus();
      }
    });
  };

  const handleJumpToSegment = (segmentId: string) => {
    switchTab("intake");
    setHighlightedSegmentId(segmentId);
    requestAnimationFrame(() => {
      document
        .getElementById(`segment-${segmentId}`)
        ?.scrollIntoView({ behavior: "smooth", block: "center" });
    });
  };

  const handleOpenDetails = (scrollToConflicts = false) => {
    switchTab("details");
    if (scrollToConflicts) {
      requestAnimationFrame(() => {
        document
          .getElementById("conflicts-section")
          ?.scrollIntoView({ behavior: "smooth", block: "start" });
      });
    }
  };

  const unresolvedConflictCount = conflicts.filter((c) => !c.resolved).length;
  const extractIsPrimary =
    !isReadOnly &&
    activeTab === "intake" &&
    workflow.workflowStatus === "Intake in progress";

  return (
    <div className="flex flex-col">
      {/* Simplified Case Header + Workflow Tabs */}
      <header className="no-print border-b border-[var(--border-default)] bg-[var(--bg-surface)] px-5 pt-4 sm:px-7">
        <div className="flex flex-col gap-3 xl:flex-row xl:items-center xl:justify-between">
          <div className="flex min-w-0 items-start gap-3">
            <Link
              href="/"
              aria-label="Back to work queue"
              title="Back to Casework"
              className="mt-1 rounded-lg border border-[var(--border-default)] bg-[var(--bg-recessed)] p-1.5 text-[var(--text-secondary)] transition-colors duration-150 hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]"
            >
              <ArrowLeft className="h-4 w-4" />
            </Link>

            <div className="min-w-0 flex-1">
              {editingTitle && !isReadOnly ? (
                <div className="flex items-center gap-1.5">
                  <input
                    type="text"
                    autoFocus
                    value={titleDraft}
                    disabled={metaStatus.kind === "loading"}
                    onChange={(e) => setTitleDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        void handleSaveTitle();
                      } else if (e.key === "Escape") {
                        setTitleDraft(caseRecord.title);
                        setEditingTitle(false);
                      }
                    }}
                    className="w-64 rounded-lg border border-[var(--accent-primary)] bg-[var(--bg-surface)] px-2.5 py-1 text-[16px] font-semibold text-[var(--text-primary)] focus:outline-none sm:w-96"
                  />
                  <button
                    type="button"
                    disabled={metaStatus.kind === "loading" || !titleDraft.trim()}
                    onClick={() => void handleSaveTitle()}
                    aria-label="Save case title"
                    className="rounded-md bg-[var(--accent-primary)] p-1.5 text-white disabled:opacity-50"
                  >
                    {metaStatus.kind === "loading" ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Check className="h-3.5 w-3.5" />
                    )}
                  </button>
                  <button
                    type="button"
                    disabled={metaStatus.kind === "loading"}
                    onClick={() => {
                      setTitleDraft(caseRecord.title);
                      setEditingTitle(false);
                    }}
                    aria-label="Cancel rename"
                    className="rounded-md border border-[var(--border-default)] p-1.5 text-[var(--text-secondary)]"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              ) : (
                <div className="flex items-center gap-2">
                  <h1 className="type-case-name truncate text-[var(--text-primary)]">
                    {displayCaseTitle}
                  </h1>
                  {!isReadOnly && (
                    <button
                      type="button"
                      onClick={() => setEditingTitle(true)}
                      aria-label="Rename case"
                      className="rounded p-1 text-[var(--text-muted)] transition-colors duration-150 hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]"
                    >
                      <Edit3 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              )}

              {/* Unified Metadata Row */}
              <div className="type-meta mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-1.5 text-[var(--text-secondary)]">
                {workflow.complaintType && (
                  <>
                    <span className="font-medium text-[var(--text-primary)]">
                      {workflow.complaintType}
                    </span>
                    <span aria-hidden="true">·</span>
                  </>
                )}
                <span className="type-case-number text-[var(--text-muted)]">
                  Case {caseRecord.caseNumber}
                </span>
                <span aria-hidden="true">·</span>
                <span>Caseworker: {caseRecord.caseworkerName}</span>
                <span aria-hidden="true">·</span>
                {isReadOnly ? (
                  <span className="inline-flex items-center gap-1 rounded-md border border-[var(--accent-primary-border)] bg-[var(--accent-primary-soft)] px-2 py-0.5 text-[12px] font-medium text-[var(--accent-primary)]">
                    <Lock className="h-3 w-3" />
                    Approved (Read-only)
                  </span>
                ) : (
                  <WorkflowStatusBadge status={workflow.workflowStatus} />
                )}
                {caseRecord.consented && (
                  <ConsentGate
                    variant="compact"
                    consented={caseRecord.consented}
                    consentedAt={caseRecord.consentedAt}
                    disclosureVersion={caseRecord.disclosureVersion}
                    readOnly={isReadOnly}
                    saving={consentSaving}
                    error={consentError}
                    onToggleConsent={handleToggleConsent}
                  />
                )}
              </div>
            </div>
          </div>

          {/* Context-Driven Header Actions */}
          <div className="flex shrink-0 flex-wrap items-center gap-2 xl:flex-nowrap">
            <select
              aria-label="Primary intake language"
              value={caseRecord.language}
              disabled={isReadOnly || metaStatus.kind === "loading"}
              onChange={(e) =>
                void handleChangeLanguage(e.target.value as IntakeLanguage)
              }
              className="rounded-lg border border-[var(--border-default)] bg-[var(--bg-recessed)] px-3 py-1.5 text-[13.5px] font-medium text-[var(--text-primary)] focus:border-[var(--accent-primary)] focus:outline-none disabled:opacity-60"
            >
              {INTAKE_LANGUAGE_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>

            {isReadOnly ? (
              <>
                <button
                  type="button"
                  onClick={() => setExportOpen(true)}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent-primary)] px-3.5 py-1.5 text-[14px] font-medium text-white transition-colors duration-150 hover:bg-[var(--accent-primary-hover)]"
                >
                  <FileCheck2 className="h-3.5 w-3.5" />
                  Export
                </button>
                <button
                  type="button"
                  disabled={reopening}
                  onClick={() => void handleReopen()}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-default)] bg-[var(--bg-surface)] px-3.5 py-1.5 text-[14px] font-medium text-[var(--text-primary)] transition-colors duration-150 hover:bg-[var(--bg-subtle)] disabled:opacity-50"
                >
                  {reopening ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Unlock className="h-3.5 w-3.5" />
                  )}
                  {reopening ? "Reopening..." : "Reopen"}
                </button>
              </>
            ) : (
              <>
                {activeTab !== "review" && (
                  <button
                    type="button"
                    disabled={
                      analyzing ||
                      !caseRecord.consented ||
                      caseRecord.segments.length === 0
                    }
                    onClick={() => void handleAnalyze()}
                    className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-[14px] font-medium transition-colors duration-150 disabled:cursor-not-allowed disabled:opacity-45 ${
                      extractIsPrimary
                        ? "bg-[var(--accent-primary)] text-white hover:bg-[var(--accent-primary-hover)]"
                        : "border border-[var(--border-default)] bg-[var(--bg-surface)] text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]"
                    }`}
                  >
                    {analyzing ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Sparkles
                        className={`h-3.5 w-3.5 ${
                          extractIsPrimary
                            ? "text-white"
                            : "text-[var(--accent-primary)]"
                        }`}
                      />
                    )}
                    {analyzing ? "Extracting..." : "Extract Facts"}
                  </button>
                )}

                {activeTab === "details" && workflow.isReadyForReview && (
                  <button
                    type="button"
                    onClick={() => switchTab("review")}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent-primary)] px-3.5 py-1.5 text-[14px] font-medium text-white transition-colors duration-150 hover:bg-[var(--accent-primary-hover)]"
                  >
                    Review & Approve
                    <ArrowRight className="h-3.5 w-3.5" />
                  </button>
                )}
              </>
            )}
          </div>
        </div>

        {(metaStatus.kind !== "idle" || analysisBanner.kind !== "idle") && (
          <div className="mt-3 space-y-2">
            <StatusBanner
              status={metaStatus}
              onDismiss={() => setMetaStatus({ kind: "idle" })}
            />
            <StatusBanner
              status={analysisBanner}
              onDismiss={() => setAnalysisBanner({ kind: "idle" })}
            />
          </div>
        )}

        {/* Primary 3-Tab Workflow Navigation: Intake -> Case Details -> Review & Approval */}
        <nav
          aria-label="Case workspace sections"
          className="mt-4 -mb-px flex items-center gap-1 overflow-x-auto"
        >
          <div role="tablist" aria-label="Workspace views" className="flex gap-1">
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "intake"}
              onClick={() => switchTab("intake")}
              className={`inline-flex shrink-0 items-center gap-2 border-b-2 px-3.5 py-2.5 text-[14px] font-medium transition-colors duration-150 ${
                activeTab === "intake"
                  ? "border-[var(--accent-primary)] text-[var(--accent-primary)]"
                  : "border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              }`}
            >
              <span>Intake</span>
              <span className="tabular-nums text-[12px] text-[var(--text-muted)]">
                {caseRecord.segments.length}
              </span>
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "details"}
              onClick={() => switchTab("details")}
              className={`inline-flex shrink-0 items-center gap-2 border-b-2 px-3.5 py-2.5 text-[14px] font-medium transition-colors duration-150 ${
                activeTab === "details"
                  ? "border-[var(--accent-primary)] text-[var(--accent-primary)]"
                  : "border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              }`}
            >
              <span>Case Details</span>
              {unresolvedConflictCount > 0 ? (
                <span className="tabular-nums text-[12px] font-semibold text-[var(--status-conflict)]">
                  {unresolvedConflictCount}{" "}
                  {unresolvedConflictCount === 1 ? "conflict" : "conflicts"}
                </span>
              ) : (
                <span className="tabular-nums text-[12px] text-[var(--text-muted)]">
                  {completeness.requiredComplete}/{completeness.requiredTotal}
                </span>
              )}
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "review"}
              onClick={() => switchTab("review")}
              className={`inline-flex shrink-0 items-center gap-2 border-b-2 px-3.5 py-2.5 text-[14px] font-medium transition-colors duration-150 ${
                activeTab === "review"
                  ? "border-[var(--accent-primary)] text-[var(--accent-primary)]"
                  : "border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              }`}
            >
              <span>Review & Approval</span>
              <span
                className={`text-[12px] ${
                  isReadOnly
                    ? "font-medium text-[var(--accent-primary)]"
                    : workflow.isReadyForReview
                    ? "font-medium text-[var(--accent-primary)]"
                    : "text-[var(--text-muted)]"
                }`}
              >
                {isReadOnly
                  ? "Approved"
                  : workflow.isReadyForReview
                  ? "Ready"
                  : "Pending"}
              </span>
            </button>
          </div>
        </nav>
      </header>

      {/* Unconsented Banner (Persists across tabs until caller verbal consent is recorded) */}
      {!caseRecord.consented && (
        <div className="no-print border-b border-[var(--border-default)] bg-[var(--bg-canvas)] px-5 py-3.5 sm:px-7">
          <ConsentGate
            variant="banner"
            consented={caseRecord.consented}
            consentedAt={caseRecord.consentedAt}
            disclosureVersion={caseRecord.disclosureVersion}
            readOnly={isReadOnly}
            saving={consentSaving}
            error={consentError}
            onToggleConsent={handleToggleConsent}
          />
        </div>
      )}

      {/* TAB 1: Intake (Conversation 65-70% + Contextual Sidebar 30-35%) */}
      <div
        role="tabpanel"
        aria-label="Intake"
        className={
          activeTab === "intake"
            ? "no-print grid flex-1 grid-cols-1 lg:grid-cols-12"
            : "hidden"
        }
      >
        <div className="flex flex-col lg:col-span-8">
          <ManualTranscriptPanel
            caseLanguage={caseRecord.language}
            consented={caseRecord.consented}
            readOnly={isReadOnly}
            highlightedSegmentId={highlightedSegmentId}
            activeFollowup={activeFollowup}
            onClearActiveFollowup={() => setActiveFollowup(null)}
            segments={caseRecord.segments}
            onAddSegment={onAddSegment}
            onSaveAndAnalyzeSegment={handleSaveAndAnalyzeSegment}
            onTranscribeAudio={onTranscribeAudio}
            onPollBatchJob={onPollBatchJob}
            onUpdateSegment={onUpdateSegment}
            onDeleteSegment={onDeleteSegment}
            composerInputRef={composerInputRef}
            voiceRecorderRef={voiceRecorderRef}
          />
        </div>

        <div className="border-t border-[var(--border-default)] bg-[var(--bg-recessed)]/40 lg:col-span-4 lg:border-t-0 lg:border-l">
          <IntakeContextSidebar
            caseLanguage={caseRecord.language}
            consented={caseRecord.consented}
            readOnly={isReadOnly}
            facts={caseRecord.facts}
            completeness={completeness}
            conflicts={conflicts}
            followups={followups}
            isReadyForReview={workflow.isReadyForReview}
            wasReopened={workflow.wasReopened}
            onAskFollowup={onAddSegment}
            onSaveFollowupAnswerAndAnalyze={handleSaveAndAnalyzeSegment}
            onFocusVoiceForFollowup={handleFocusVoiceForFollowup}
            onOpenDetails={handleOpenDetails}
            onOpenReview={() => switchTab("review")}
          />
        </div>
      </div>

      {/* TAB 2: Case Details */}
      <div
        role="tabpanel"
        aria-label="Case Details"
        className={
          activeTab === "details"
            ? "no-print flex-1 bg-[var(--bg-recessed)]/35"
            : "hidden"
        }
      >
        <CaseDetailsTab
          readOnly={isReadOnly}
          facts={caseRecord.facts}
          completeness={completeness}
          conflicts={conflicts}
          auditEvents={caseRecord.auditEvents}
          onJumpToSegment={handleJumpToSegment}
          onEditFact={onEditFact}
          onVerifyFact={onVerifyFact}
          onResolveConflict={onResolveConflict}
        />
      </div>

      {/* TAB 3: Review & Approval */}
      <div
        role="tabpanel"
        aria-label="Review & Approval"
        className={
          activeTab === "review"
            ? "no-print flex-1 bg-[var(--bg-recessed)]/35"
            : "hidden"
        }
      >
        <ReviewApprovalTab
          caseRecord={caseRecord}
          completeness={completeness}
          conflicts={conflicts}
          wasReopened={workflow.wasReopened}
          reopening={reopening}
          onOpenDetails={handleOpenDetails}
          onOpenIntake={() => switchTab("intake")}
          onOpenExport={() => setExportOpen(true)}
          onReopenCase={handleReopen}
          onApproveCase={async (payload) => {
            await onApproveCase(payload);
            setMetaStatus({
              kind: "success",
              message:
                "Case approved and locked as read-only. Export is now enabled.",
            });
          }}
        />
      </div>

      <ExportPanel
        open={exportOpen}
        caseRecord={caseRecord}
        completeness={completeness}
        conflicts={conflicts}
        onClose={() => setExportOpen(false)}
        onExportRecord={(format) => onExportCase(format)}
      />

      <PrintableCaseReport
        caseRecord={caseRecord}
        completeness={completeness}
        conflicts={conflicts}
      />
    </div>
  );
}
