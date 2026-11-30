"use client";

import React, { useState } from "react";
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  HelpCircle,
  Loader2,
  MessageSquarePlus,
  Mic,
  Send,
  Sparkles,
} from "lucide-react";
import {
  CompletenessSummary,
  ConflictRecord,
  FIELD_SPECS,
  FieldKey,
  FollowupQuestion,
} from "@/core";
import {
  FactDto,
  IntakeLanguage,
  SegmentLanguageCode,
  SpeakerRole,
  getDefaultSegmentLanguage,
} from "@/types/intake";
import { FeedbackState, StatusBanner } from "@/components/shared/StatusBanner";

interface IntakeContextSidebarProps {
  caseLanguage: IntakeLanguage;
  consented: boolean;
  readOnly: boolean;
  facts: FactDto[];
  completeness: CompletenessSummary;
  conflicts: ConflictRecord[];
  followups: FollowupQuestion[];
  isReadyForReview: boolean;
  wasReopened: boolean;
  onAskFollowup: (payload: {
    speaker: SpeakerRole;
    languageCode: SegmentLanguageCode;
    text: string;
  }) => Promise<void>;
  onSaveFollowupAnswerAndAnalyze: (payload: {
    speaker: SpeakerRole;
    languageCode: SegmentLanguageCode;
    text: string;
    targetFieldKey?: FieldKey;
  }) => Promise<void>;
  onFocusVoiceForFollowup: (followup: {
    fieldKey?: FieldKey;
    label: string;
    question: string;
  }) => void;
  onOpenDetails: (scrollToConflicts?: boolean) => void;
  onOpenReview: () => void;
}

export function IntakeContextSidebar({
  caseLanguage,
  consented,
  readOnly,
  facts,
  completeness,
  conflicts,
  followups,
  isReadyForReview,
  wasReopened,
  onAskFollowup,
  onSaveFollowupAnswerAndAnalyze,
  onFocusVoiceForFollowup,
  onOpenDetails,
  onOpenReview,
}: IntakeContextSidebarProps) {
  const [followupLang, setFollowupLang] = useState<
    "english" | "hindi" | "telugu" | "tamil"
  >("english");
  const [askingId, setAskingId] = useState<string | null>(null);
  const [answeringOpen, setAnsweringOpen] = useState(false);
  const [answerDraft, setAnswerDraft] = useState("");
  const [savingAnswer, setSavingAnswer] = useState(false);
  const [actionStatus, setActionStatus] = useState<FeedbackState>({
    kind: "idle",
  });

  const unresolvedConflicts = conflicts.filter((c) => !c.resolved);
  const primaryFollowup = followups[0] ?? null;
  const secondaryFollowups = followups.slice(1, 3);

  const capturedFieldCount = new Set(
    facts.filter((f) => f.active).map((f) => f.fieldKey)
  ).size;

  const getLangCode = (): SegmentLanguageCode => {
    if (followupLang === "hindi") return "hi-IN";
    if (followupLang === "telugu") return "te-IN";
    if (followupLang === "tamil") return "ta-IN";
    return getDefaultSegmentLanguage(caseLanguage);
  };

  const handleAsk = async (q: FollowupQuestion) => {
    if (!consented || readOnly || askingId) return;
    setAskingId(q.id);
    setActionStatus({
      kind: "loading",
      message: "Logging follow-up prompt to transcript...",
    });
    const langCode: SegmentLanguageCode =
      followupLang === "hindi"
        ? "hi-IN"
        : followupLang === "telugu"
        ? "te-IN"
        : followupLang === "tamil"
        ? "ta-IN"
        : "en-IN";
    try {
      await onAskFollowup({
        speaker: "caseworker",
        languageCode: langCode,
        text: q[followupLang],
      });
      setActionStatus({
        kind: "success",
        message: "Follow-up prompt logged as caseworker statement.",
      });
    } catch (err) {
      setActionStatus({
        kind: "error",
        message:
          err instanceof Error
            ? err.message
            : "Failed to add follow-up prompt.",
      });
    } finally {
      setAskingId(null);
    }
  };

  const handleSaveFollowupAnswer = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = answerDraft.trim();
    if (!trimmed || !consented || readOnly || savingAnswer) return;
    setSavingAnswer(true);
    setActionStatus({
      kind: "loading",
      message: "Saving answer & re-running extraction...",
    });
    try {
      await onSaveFollowupAnswerAndAnalyze({
        speaker: "caller",
        languageCode: getLangCode(),
        text: trimmed,
        targetFieldKey: primaryFollowup?.fieldKey,
      });
      setAnswerDraft("");
      setAnsweringOpen(false);
      setActionStatus({
        kind: "success",
        message:
          "Answer saved to transcript and facts, completeness, and follow-ups updated.",
      });
    } catch (err) {
      setActionStatus({
        kind: "error",
        message:
          err instanceof Error
            ? err.message
            : "Failed to save follow-up answer.",
      });
    } finally {
      setSavingAnswer(false);
    }
  };

  return (
    <aside
      aria-label="Intake assistant sidebar"
      className="flex flex-col divide-y divide-[var(--border-default)]"
    >
      {/* 1. Compact Completeness Summary */}
      <div className="px-5 py-5 sm:px-6">
        <div className="flex items-baseline justify-between gap-2">
          <h2 className="type-section-title text-[var(--text-primary)]">
            Intake Progress
          </h2>
          <span className="type-case-number text-[var(--text-muted)]">
            Weighted: {completeness.weightedScore}%
          </span>
        </div>

        <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[14px]">
          <span className="tabular-nums font-semibold text-[var(--accent-primary)]">
            Required: {completeness.requiredComplete}/{completeness.requiredTotal}
          </span>
          <span className="text-[var(--text-muted)]">·</span>
          <span className="tabular-nums font-medium text-[var(--text-secondary)]">
            Important: {completeness.importantComplete}/{completeness.importantTotal}
          </span>
        </div>

        <div className="mt-2.5 h-1.5 w-full overflow-hidden rounded-full bg-[var(--bg-secondary)]">
          <div
            className="h-full rounded-full bg-[var(--accent-primary)] transition-all duration-200"
            style={{ width: `${completeness.weightedScore}%` }}
          />
        </div>

        {completeness.blockerReasons.length > 0 ? (
          <p className="mt-2.5 text-[13px] font-medium text-[var(--status-warning)]">
            {completeness.blockerReasons[0]}
          </p>
        ) : (
          <p className="mt-2.5 flex items-center gap-1.5 text-[13px] font-medium text-[var(--accent-primary)]">
            <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
            Required details captured · Ready for Case Details / Review
          </p>
        )}

        {wasReopened && !readOnly && (
          <p className="mt-2 rounded-md border border-[var(--status-warning-border)] bg-[var(--status-warning-soft)] px-3 py-2 text-[12.5px] text-[var(--status-warning)]">
            Reopened for editing — re-approval required in Review before export.
          </p>
        )}

        {actionStatus.kind !== "idle" && (
          <div className="mt-3">
            <StatusBanner
              status={actionStatus}
              onDismiss={() => setActionStatus({ kind: "idle" })}
            />
          </div>
        )}
      </div>

      {/* 2. Prominent Single Suggested Next Question + Up to 2 Pending */}
      {!readOnly && (
        <div className="px-5 py-5 sm:px-6">
          {primaryFollowup ? (
            <>
              <div className="rounded-r-lg border-l-2 border-[var(--accent-primary)] bg-[var(--accent-primary-soft)]/50 py-3.5 pr-3.5 pl-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 text-[13.5px] font-semibold text-[var(--accent-primary)]">
                    <HelpCircle className="h-4 w-4" />
                    Suggested next question · P{primaryFollowup.priorityRank}
                  </div>

                  <select
                    aria-label="Follow-up prompt language"
                    value={followupLang}
                    onChange={(e) =>
                      setFollowupLang(
                        e.target.value as
                          | "english"
                          | "hindi"
                          | "telugu"
                          | "tamil"
                      )
                    }
                    className="rounded-md border border-[var(--border-default)] bg-[var(--bg-surface)] px-2.5 py-1 text-[12.5px] font-medium text-[var(--text-primary)]"
                  >
                    <option value="english">English</option>
                    <option value="hindi">हिन्दी</option>
                    <option value="telugu">తెలుగు</option>
                    <option value="tamil">தமிழ்</option>
                  </select>
                </div>

                <p className="type-meta mt-1 text-[var(--text-secondary)]">
                  Why needed: {primaryFollowup.reasonLabel}
                </p>

                <p className="font-indic mt-2 text-[16px] font-medium leading-snug text-[var(--text-primary)]">
                  &ldquo;{primaryFollowup[followupLang]}&rdquo;
                </p>

                <div className="mt-3.5 flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={!consented}
                    onClick={() =>
                      onFocusVoiceForFollowup({
                        fieldKey: primaryFollowup.fieldKey,
                        label: primaryFollowup.reasonLabel,
                        question: primaryFollowup[followupLang],
                      })
                    }
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent-primary)] px-3.5 py-1.5 text-[13.5px] font-medium text-white transition-colors duration-150 hover:bg-[var(--accent-primary-hover)] disabled:opacity-45"
                  >
                    <Mic className="h-3.5 w-3.5" />
                    Answer via Voice
                  </button>

                  <button
                    type="button"
                    disabled={!consented}
                    onClick={() => setAnsweringOpen((v) => !v)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-default)] bg-[var(--bg-surface)] px-3.5 py-1.5 text-[13.5px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] disabled:opacity-45"
                  >
                    <Sparkles className="h-3.5 w-3.5 text-[var(--accent-primary)]" />
                    {answeringOpen ? "Close Reply" : "Type Answer & Re-analyze"}
                  </button>

                  <button
                    type="button"
                    disabled={!consented || askingId === primaryFollowup.id}
                    onClick={() => void handleAsk(primaryFollowup)}
                    className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-[13px] font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)] disabled:opacity-45"
                  >
                    <MessageSquarePlus className="h-3.5 w-3.5" />
                    {primaryFollowup.askedInTranscript ? "Asked · Log Again" : "Log Prompt"}
                  </button>
                </div>

                {answeringOpen && (
                  <form
                    onSubmit={handleSaveFollowupAnswer}
                    className="mt-3 space-y-2 rounded-lg border border-[var(--border-default)] bg-[var(--bg-surface)] p-3"
                  >
                    <textarea
                      aria-label="Follow-up answer"
                      value={answerDraft}
                      disabled={savingAnswer}
                      onChange={(e) => setAnswerDraft(e.target.value)}
                      rows={2}
                      placeholder="Enter worker's answer to update transcript, facts & completeness..."
                      className="font-indic w-full rounded-md border border-[var(--border-default)] bg-[var(--bg-recessed)] p-2.5 text-[15px] text-[var(--text-primary)] focus:border-[var(--accent-primary)] focus:bg-[var(--bg-surface)] focus:outline-none"
                    />
                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        disabled={savingAnswer}
                        onClick={() => setAnsweringOpen(false)}
                        className="rounded-md border border-[var(--border-default)] px-3 py-1 text-[13px] font-medium text-[var(--text-secondary)]"
                      >
                        Cancel
                      </button>
                      <button
                        type="submit"
                        disabled={savingAnswer || !answerDraft.trim()}
                        className="inline-flex items-center gap-1 rounded-md bg-[var(--accent-primary)] px-3 py-1 text-[13px] font-medium text-white disabled:opacity-50"
                      >
                        {savingAnswer ? (
                          <Loader2 className="h-3 w-3 animate-spin" />
                        ) : (
                          <Send className="h-3 w-3" />
                        )}
                        Save Answer & Update Facts
                      </button>
                    </div>
                  </form>
                )}
              </div>

              {secondaryFollowups.length > 0 && (
                <div className="mt-4 space-y-2">
                  <p className="type-field-label text-[var(--text-muted)]">
                    Also pending ({secondaryFollowups.length})
                  </p>
                  {secondaryFollowups.map((item) => (
                    <div
                      key={item.id}
                      className="flex items-start justify-between gap-2 text-[13px]"
                    >
                      <p className="min-w-0 flex-1 text-[var(--text-secondary)]">
                        <span className="mr-1.5 font-semibold text-[var(--text-muted)]">
                          P{item.priorityRank}
                        </span>
                        {item[followupLang]}
                      </p>
                      <button
                        type="button"
                        disabled={!consented || askingId === item.id}
                        onClick={() => void handleAsk(item)}
                        className="shrink-0 text-[12.5px] font-medium text-[var(--accent-primary)] hover:underline disabled:opacity-40"
                      >
                        {item.askedInTranscript ? "Asked" : "Ask"}
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </>
          ) : (
            <div className="rounded-lg border border-[var(--accent-primary-border)] bg-[var(--accent-primary-soft)]/50 px-3.5 py-3 text-[13.5px]">
              <p className="font-medium text-[var(--accent-primary)]">
                No urgent follow-up questions remaining.
              </p>
              <p className="mt-0.5 text-[12.5px] text-[var(--text-secondary)]">
                Review extracted claims in Case Details or proceed to sign-off.
              </p>
            </div>
          )}
        </div>
      )}

      {/* 3. Small Unresolved Conflict Alert (Links to Case Details) */}
      {unresolvedConflicts.length > 0 && (
        <div className="px-5 py-4 sm:px-6">
          <div className="rounded-lg border border-[var(--status-conflict-border)] bg-[var(--status-conflict-soft)] px-3.5 py-3">
            <div className="flex items-center gap-2 text-[13.5px] font-semibold text-[var(--status-conflict)]">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              <span>
                {unresolvedConflicts.length} unresolved{" "}
                {unresolvedConflicts.length === 1 ? "conflict" : "conflicts"}
              </span>
            </div>
            <p className="mt-1 text-[13px] text-[var(--text-secondary)]">
              {unresolvedConflicts.map((c) => c.fieldLabel).join(", ")} — compare differing statements and record confirmed values.
            </p>
            <button
              type="button"
              onClick={() => onOpenDetails(true)}
              className="mt-2 inline-flex items-center gap-1 text-[13px] font-medium text-[var(--status-conflict)] underline-offset-2 hover:underline"
            >
              Resolve in Case Details
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* 4. Contextual Links to Case Details & Review */}
      <div className="px-5 py-4 sm:px-6">
        <div className="space-y-2">
          <button
            type="button"
            onClick={() => onOpenDetails(false)}
            className="flex w-full items-center justify-between rounded-lg border border-[var(--border-default)] bg-[var(--bg-surface)] px-3.5 py-2.5 text-left text-[13.5px] font-medium text-[var(--text-primary)] transition-colors duration-150 hover:bg-[var(--bg-subtle)]"
          >
            <span>
              Open Case Details ({capturedFieldCount}/{FIELD_SPECS.length} fields)
            </span>
            <ArrowRight className="h-4 w-4 text-[var(--text-muted)]" />
          </button>

          {!readOnly && isReadyForReview && (
            <button
              type="button"
              onClick={onOpenReview}
              className="flex w-full items-center justify-between rounded-lg bg-[var(--accent-primary)] px-3.5 py-2.5 text-left text-[13.5px] font-medium text-white transition-colors duration-150 hover:bg-[var(--accent-primary-hover)]"
            >
              <span>Ready — Proceed to Review & Approval</span>
              <ArrowRight className="h-4 w-4" />
            </button>
          )}
        </div>
      </div>
    </aside>
  );
}
