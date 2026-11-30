"use client";

import React, { useEffect, useState } from "react";
import {
  Check,
  Edit3,
  Loader2,
  Lock,
  Plus,
  Send,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import { FieldKey } from "@/core/fields";
import {
  IntakeLanguage,
  SEGMENT_LANGUAGE_OPTIONS,
  SegmentLanguageCode,
  SpeakerRole,
  TranscriptSegmentDto,
  getDefaultSegmentLanguage,
} from "@/types/intake";
import { FeedbackState, StatusBanner } from "@/components/shared/StatusBanner";
import { VoiceRecorderBar } from "@/components/intake/VoiceRecorderBar";
import {
  PollBatchTranscriptionResponseDto,
  TranscribeAudioRequestPayload,
  TranscribeAudioResponseDto,
} from "@/lib/api/intake-client";

interface ManualTranscriptPanelProps {
  caseLanguage: IntakeLanguage;
  consented: boolean;
  readOnly?: boolean;
  highlightedSegmentId?: string | null;
  activeFollowup?: {
    fieldKey?: FieldKey;
    label: string;
    question: string;
  } | null;
  onClearActiveFollowup?: () => void;
  segments: TranscriptSegmentDto[];
  onAddSegment: (payload: {
    speaker: SpeakerRole;
    languageCode: SegmentLanguageCode;
    text: string;
    originalText?: string;
    confidence?: number;
    sourceType?: "manual" | "stt" | "seed";
  }) => Promise<void>;
  onSaveAndAnalyzeSegment?: (payload: {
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
  onUpdateSegment: (segmentId: string, text: string) => Promise<void>;
  onDeleteSegment: (segmentId: string) => Promise<void>;
  composerInputRef?: React.RefObject<HTMLTextAreaElement | null>;
  voiceRecorderRef?: React.RefObject<HTMLDivElement | null>;
}

function getScriptMeta(code: SegmentLanguageCode): {
  langAttr: string;
  scriptClass: string;
} {
  if (code === "te-IN") return { langAttr: "te", scriptClass: "script-te" };
  if (code === "hi-IN") return { langAttr: "hi", scriptClass: "script-hi" };
  if (code === "ta-IN") return { langAttr: "ta", scriptClass: "script-ta" };
  return { langAttr: "en", scriptClass: "" };
}

function renderTranscriptWithUnclearTokens(
  text: string,
  confidence: number,
  unclearTokens?: string[]
) {
  if (confidence >= 0.6 && (!unclearTokens || unclearTokens.length === 0)) {
    return text;
  }

  if (unclearTokens && unclearTokens.length > 0) {
    let parts: Array<{ str: string; unclear: boolean }> = [
      { str: text, unclear: false },
    ];
    for (const token of unclearTokens) {
      if (!token) continue;
      const nextParts: Array<{ str: string; unclear: boolean }> = [];
      for (const p of parts) {
        if (p.unclear || !p.str.includes(token)) {
          nextParts.push(p);
          continue;
        }
        const splitIdx = p.str.indexOf(token);
        const before = p.str.slice(0, splitIdx);
        const after = p.str.slice(splitIdx + token.length);
        if (before) nextParts.push({ str: before, unclear: false });
        nextParts.push({ str: token, unclear: true });
        if (after) nextParts.push({ str: after, unclear: false });
      }
      parts = nextParts;
    }

    return parts.map((p, idx) =>
      p.unclear ? (
        <span
          key={idx}
          className="unclear-word"
          title="Low audio confidence — confirm with worker"
        >
          {p.str}
        </span>
      ) : (
        <React.Fragment key={idx}>{p.str}</React.Fragment>
      )
    );
  }

  return (
    <span
      className="unclear-word"
      title="Low audio confidence — confirm with worker"
    >
      {text}
    </span>
  );
}

export function ManualTranscriptPanel({
  caseLanguage,
  consented,
  readOnly = false,
  highlightedSegmentId = null,
  activeFollowup = null,
  onClearActiveFollowup,
  segments,
  onAddSegment,
  onSaveAndAnalyzeSegment,
  onTranscribeAudio,
  onPollBatchJob,
  onUpdateSegment,
  onDeleteSegment,
  composerInputRef,
  voiceRecorderRef,
}: ManualTranscriptPanelProps) {
  const [speaker, setSpeaker] = useState<SpeakerRole>("caller");
  const [languageCode, setLanguageCode] = useState<SegmentLanguageCode>(() =>
    getDefaultSegmentLanguage(caseLanguage)
  );
  const [draftText, setDraftText] = useState("");
  const [saveStatus, setSaveStatus] = useState<FeedbackState>({ kind: "idle" });

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState("");
  const [mutatingSegmentId, setMutatingSegmentId] = useState<string | null>(
    null
  );
  const [expandedOriginals, setExpandedOriginals] = useState<
    Record<string, boolean>
  >({});

  useEffect(() => {
    setLanguageCode(getDefaultSegmentLanguage(caseLanguage));
  }, [caseLanguage]);

  useEffect(() => {
    if (!highlightedSegmentId) return;
    const el = document.getElementById(`segment-${highlightedSegmentId}`);
    el?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }, [highlightedSegmentId]);

  const handleSaveManual = async (runAnalyzeAfter = false) => {
    const trimmed = draftText.trim();
    if (!trimmed || !consented || readOnly || saveStatus.kind === "loading") {
      return;
    }

    setSaveStatus({
      kind: "loading",
      message: runAnalyzeAfter
        ? "Saving statement & updating facts..."
        : "Saving transcript line...",
    });
    try {
      const payload = {
        speaker,
        languageCode,
        text: trimmed,
        sourceType: "manual" as const,
      };
      if (runAnalyzeAfter && onSaveAndAnalyzeSegment) {
        await onSaveAndAnalyzeSegment(payload);
        onClearActiveFollowup?.();
        setSaveStatus({
          kind: "success",
          message:
            "Transcript segment saved to SQLite and case analysis updated.",
        });
      } else {
        await onAddSegment(payload);
        setSaveStatus({
          kind: "success",
          message: "Transcript segment saved to SQLite.",
        });
      }
      setDraftText("");
    } catch (error) {
      setSaveStatus({
        kind: "error",
        message:
          error instanceof Error
            ? error.message
            : "Failed to save transcript line.",
      });
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await handleSaveManual(false);
  };

  const handleSaveEdit = async (segmentId: string) => {
    const trimmed = editDraft.trim();
    if (!trimmed || !consented) return;

    setMutatingSegmentId(segmentId);
    setSaveStatus({ kind: "loading", message: "Updating transcript line..." });
    try {
      await onUpdateSegment(segmentId, trimmed);
      setEditingId(null);
      setSaveStatus({
        kind: "success",
        message: "Transcript segment updated.",
      });
    } catch (error) {
      setSaveStatus({
        kind: "error",
        message:
          error instanceof Error
            ? error.message
            : "Failed to update transcript line.",
      });
    } finally {
      setMutatingSegmentId(null);
    }
  };

  const handleDelete = async (segmentId: string) => {
    setMutatingSegmentId(segmentId);
    setSaveStatus({ kind: "loading", message: "Removing transcript line..." });
    try {
      await onDeleteSegment(segmentId);
      setSaveStatus({
        kind: "success",
        message: "Transcript segment removed.",
      });
    } catch (error) {
      setSaveStatus({
        kind: "error",
        message:
          error instanceof Error
            ? error.message
            : "Failed to delete transcript line.",
      });
    } finally {
      setMutatingSegmentId(null);
    }
  };

  const canEdit = consented && !readOnly;
  const isSubmitting = saveStatus.kind === "loading";
  const hasUnsavedDraft = draftText.trim().length > 0;

  return (
    <section
      aria-label="Conversation and transcript workspace"
      className="flex flex-col"
    >
      {/* Transcript Header */}
      <div className="flex flex-wrap items-baseline justify-between gap-2 px-5 pt-5 pb-3 sm:px-6">
        <div>
          <h2 className="type-section-title text-[var(--text-primary)]">
            Conversation Record
          </h2>
          <p className="type-meta mt-0.5 text-[var(--text-secondary)]">
            Chronological record of worker and caseworker statements in original script.
          </p>
        </div>

        <div className="type-meta flex items-center gap-2.5">
          {hasUnsavedDraft && (
            <span className="font-medium text-[var(--status-warning)]">
              Unsaved draft
            </span>
          )}
          <span className="tabular-nums text-[var(--text-muted)]">
            {segments.length} saved {segments.length === 1 ? "segment" : "segments"}
          </span>
        </div>
      </div>

      {/* Active Follow-Up Prompt Context */}
      {activeFollowup && (
        <div className="mx-5 mb-3 flex flex-wrap items-start justify-between gap-2 rounded-lg border border-[var(--accent-primary-border)] bg-[var(--accent-primary-soft)] px-4 py-2.5 sm:mx-6">
          <div className="min-w-0 flex-1">
            <span className="text-[11px] font-semibold uppercase tracking-wide text-[var(--accent-primary)]">
              Answering follow-up · {activeFollowup.label}
            </span>
            <p className="mt-0.5 text-[13.5px] font-medium text-[var(--text-primary)]">
              {activeFollowup.question}
            </p>
          </div>
          {onClearActiveFollowup && (
            <button
              type="button"
              onClick={onClearActiveFollowup}
              aria-label="Dismiss active follow-up prompt"
              className="rounded p-1 text-[var(--accent-primary)] hover:bg-[var(--bg-surface)]"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      )}

      {/* Integrated Voice Recorder Bar */}
      <VoiceRecorderBar
        consented={consented}
        readOnly={readOnly}
        speaker={speaker}
        activeFollowupLabel={activeFollowup?.label ?? null}
        containerRef={voiceRecorderRef}
        onTranscribeAudio={onTranscribeAudio}
        onPollBatchJob={onPollBatchJob}
        onSaveTranscribedSegment={async (payload) => {
          await onAddSegment(payload);
        }}
        onSaveAndAnalyzeSegment={
          onSaveAndAnalyzeSegment
            ? async (payload) => {
                await onSaveAndAnalyzeSegment(payload);
                onClearActiveFollowup?.();
              }
            : undefined
        }
      />

      {/* Editorial Conversation Timeline (Subtle Dividers, Readable 16px Script) */}
      <div className="px-5 py-2 sm:px-6">
        {segments.length === 0 ? (
          <div className="my-4 flex min-h-[180px] flex-col items-center justify-center rounded-lg border border-dashed border-[var(--border-strong)] bg-[var(--bg-recessed)] px-5 py-8 text-center">
            {!consented && (
              <Lock className="mb-2 h-5 w-5 text-[var(--status-warning)]" />
            )}
            <p className="font-editorial text-[22px] text-[var(--text-primary)]">
              {consented
                ? "Ready to document the conversation."
                : "Consent required before capturing statements."}
            </p>
            <p className="mt-1 max-w-md text-[13px] text-[var(--text-secondary)]">
              {consented
                ? "Record each response above (up to 3 min per segment) during an in-person or speakerphone conversation, or type statements below."
                : "Confirm verbal caller consent above to unlock segment recording and transcript entry."}
            </p>
          </div>
        ) : (
          <div className="divide-y divide-[var(--border-subtle)]">
            {segments.map((seg) => {
              const isEditing = editingId === seg.id;
              const isMutating = mutatingSegmentId === seg.id;
              const isHighlighted = highlightedSegmentId === seg.id;
              const isCaller = seg.speaker === "caller";
              const scriptMeta = getScriptMeta(seg.languageCode);
              const showOriginalDiff =
                seg.edited &&
                seg.originalText.trim() !== "" &&
                seg.originalText.trim() !== seg.text.trim();
              const isOriginalExpanded = Boolean(expandedOriginals[seg.id]);

              return (
                <article
                  key={seg.id}
                  id={`segment-${seg.id}`}
                  className={`group py-5 transition-colors duration-150 ${
                    isHighlighted
                      ? "bg-[var(--accent-primary-soft)]/55 px-3 -mx-3 rounded-lg"
                      : !isCaller
                      ? "bg-[var(--bg-recessed)]/65 px-3 -mx-3 rounded-lg"
                      : ""
                  }`}
                >
                  <div
                    className={`border-l-2 pl-4 ${
                      isCaller
                        ? "border-[var(--accent-primary)]"
                        : "border-[var(--border-strong)]"
                    }`}
                  >
                    {/* Segment Metadata Header */}
                    <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                      <div className="type-meta flex flex-wrap items-center gap-2">
                        <span className="type-case-number text-[var(--text-muted)]">
                          #{seg.sequence}
                        </span>
                        <span
                          className={`font-semibold capitalize ${
                            isCaller
                              ? "text-[var(--accent-primary)]"
                              : "text-[var(--text-secondary)]"
                          }`}
                        >
                          {seg.speaker}
                        </span>
                        <span className="text-[var(--text-muted)]">·</span>
                        <span className="text-[var(--text-secondary)]">
                          {seg.languageLabel}
                        </span>
                        <span className="text-[var(--text-muted)]">·</span>
                        <span className="text-[var(--text-muted)]">
                          {seg.sourceType === "stt"
                            ? "Voice (STT)"
                            : seg.sourceType === "seed"
                            ? "Sample"
                            : "Manual"}
                        </span>
                        {seg.confidence < 0.6 && (
                          <span className="font-medium text-[var(--status-warning)]">
                            · Low clarity ({Math.round(seg.confidence * 100)}%)
                          </span>
                        )}
                        {showOriginalDiff && (
                          <button
                            type="button"
                            onClick={() =>
                              setExpandedOriginals((prev) => ({
                                ...prev,
                                [seg.id]: !prev[seg.id],
                              }))
                            }
                            className="font-medium text-[var(--accent-primary)] underline-offset-2 hover:underline"
                          >
                            · {isOriginalExpanded ? "Hide original" : "Edited (view original)"}
                          </button>
                        )}
                      </div>

                      <div className="flex items-center gap-1.5">
                        <span className="type-case-number text-[var(--text-muted)]">
                          {new Date(seg.createdAt).toLocaleTimeString("en-IN", {
                            hour: "2-digit",
                            minute: "2-digit",
                          })}
                        </span>
                        {canEdit && !isEditing && (
                          <span className="flex items-center gap-0.5 sm:opacity-0 sm:transition-opacity sm:duration-150 sm:group-hover:opacity-100 sm:group-focus-within:opacity-100">
                            <button
                              type="button"
                              disabled={isMutating}
                              onClick={() => {
                                setEditingId(seg.id);
                                setEditDraft(seg.text);
                              }}
                              aria-label={`Edit segment ${seg.sequence}`}
                              className="rounded p-1 text-[var(--text-muted)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)] disabled:opacity-40"
                            >
                              <Edit3 className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              disabled={isMutating}
                              onClick={() => void handleDelete(seg.id)}
                              aria-label={`Delete segment ${seg.sequence}`}
                              className="rounded p-1 text-[var(--text-muted)] hover:bg-[var(--status-danger-soft)] hover:text-[var(--status-danger)] disabled:opacity-40"
                            >
                              {isMutating ? (
                                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                              ) : (
                                <Trash2 className="h-3.5 w-3.5" />
                              )}
                            </button>
                          </span>
                        )}
                      </div>
                    </div>

                    {/* Transcript Body */}
                    {isEditing ? (
                      <div className="mt-2 space-y-2">
                        <textarea
                          lang={scriptMeta.langAttr}
                          value={editDraft}
                          onChange={(e) => setEditDraft(e.target.value)}
                          rows={3}
                          disabled={isMutating}
                          className={`type-transcript w-full rounded-lg border border-[var(--accent-primary)] bg-[var(--bg-surface)] p-3 text-[var(--text-primary)] focus:outline-none ${scriptMeta.scriptClass}`}
                        />
                        <div className="flex items-center justify-end gap-2">
                          <button
                            type="button"
                            disabled={isMutating}
                            onClick={() => setEditingId(null)}
                            className="inline-flex items-center gap-1 rounded-md border border-[var(--border-default)] bg-[var(--bg-surface)] px-3 py-1 text-[13px] font-medium text-[var(--text-secondary)]"
                          >
                            <X className="h-3 w-3" />
                            Cancel
                          </button>
                          <button
                            type="button"
                            disabled={isMutating || !editDraft.trim()}
                            onClick={() => void handleSaveEdit(seg.id)}
                            className="inline-flex items-center gap-1 rounded-md bg-[var(--accent-primary)] px-3 py-1 text-[13px] font-medium text-white disabled:opacity-50"
                          >
                            {isMutating ? (
                              <Loader2 className="h-3 w-3 animate-spin" />
                            ) : (
                              <Check className="h-3 w-3" />
                            )}
                            Save Edit
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div>
                        <p
                          lang={scriptMeta.langAttr}
                          className={`type-transcript whitespace-pre-wrap text-[var(--text-primary)] ${scriptMeta.scriptClass}`}
                        >
                          {renderTranscriptWithUnclearTokens(
                            seg.text,
                            seg.confidence,
                            seg.unclearTokens
                          )}
                        </p>

                        {showOriginalDiff && isOriginalExpanded && (
                          <div className="mt-2.5 rounded-md border border-dashed border-[var(--border-default)] bg-[var(--bg-recessed)] px-3 py-2 text-[14px] text-[var(--text-secondary)]">
                            <span className="mr-1.5 text-[12px] font-medium text-[var(--text-muted)]">
                              Original speech:
                            </span>
                            <span lang={scriptMeta.langAttr} className={scriptMeta.scriptClass}>
                              {seg.originalText}
                            </span>
                          </div>
                        )}

                        {seg.englishTranslation && (
                          <p className="type-translation mt-2.5 border-t border-[var(--border-subtle)] pt-2.5 text-[var(--text-secondary)]">
                            <span className="mr-2 inline-block rounded bg-[var(--bg-secondary)] px-1.5 py-0.5 text-[10.5px] font-semibold uppercase tracking-wide text-[var(--text-secondary)]">
                              EN
                            </span>
                            {seg.englishTranslation}
                          </p>
                        )}
                      </div>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </div>

      {/* Natural Continuation: Manual Transcript Entry */}
      <form
        onSubmit={handleSubmit}
        className="mt-2 border-t border-[var(--border-default)] bg-[var(--bg-recessed)]/60 px-5 py-4 sm:px-6"
      >
        {saveStatus.kind !== "idle" && (
          <div className="mb-3">
            <StatusBanner
              status={saveStatus}
              onDismiss={() => setSaveStatus({ kind: "idle" })}
            />
          </div>
        )}

        <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <div
              role="group"
              aria-label="Speaker role"
              className="inline-flex rounded-lg border border-[var(--border-default)] bg-[var(--bg-surface)] p-0.5"
            >
              {(["caller", "caseworker"] as const).map((role) => (
                <button
                  key={role}
                  type="button"
                  disabled={!canEdit || isSubmitting}
                  onClick={() => setSpeaker(role)}
                  className={`rounded-md px-2.5 py-1 text-[12px] font-medium capitalize transition-colors duration-150 disabled:opacity-50 ${
                    speaker === role
                      ? "bg-[var(--bg-secondary)] text-[var(--text-primary)]"
                      : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                  }`}
                >
                  {role}
                </button>
              ))}
            </div>

            <select
              aria-label="Segment language"
              value={languageCode}
              disabled={!canEdit || isSubmitting}
              onChange={(e) =>
                setLanguageCode(e.target.value as SegmentLanguageCode)
              }
              className="rounded-lg border border-[var(--border-default)] bg-[var(--bg-surface)] px-2.5 py-1 text-[12px] font-medium text-[var(--text-primary)] focus:border-[var(--accent-primary)] focus:outline-none disabled:opacity-50"
            >
              {SEGMENT_LANGUAGE_OPTIONS.map((opt) => (
                <option key={opt.code} value={opt.code}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          <span className="text-[12px] text-[var(--text-muted)]">
            {readOnly
              ? "Approved cases are read-only"
              : consented
              ? hasUnsavedDraft
                ? "Unsaved text · Ctrl+Enter to save"
                : "Manual entry · Ctrl+Enter to save"
              : "Confirm caller consent above to unlock"}
          </span>
        </div>

        <div className="space-y-2.5">
          <textarea
            ref={composerInputRef}
            aria-label="Manual transcript entry"
            value={draftText}
            onChange={(e) => setDraftText(e.target.value)}
            onKeyDown={(e) => {
              if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
                e.preventDefault();
                void handleSaveManual(false);
              }
            }}
            disabled={!canEdit || isSubmitting}
            rows={3}
            placeholder={
              readOnly
                ? "Approved cases are read-only."
                : consented
                ? activeFollowup
                  ? `Type caller response for "${activeFollowup.label}"...`
                  : "Continue the record by typing or pasting caller statements..."
                : "Confirm caller consent above to unlock transcript entry..."
            }
            className="font-indic w-full resize-y rounded-lg border border-[var(--border-default)] bg-[var(--bg-surface)] px-3.5 py-2.5 text-[15px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent-primary)] focus:outline-none disabled:cursor-not-allowed disabled:bg-[var(--bg-subtle)]"
          />

          <div className="flex flex-wrap items-center justify-end gap-2">
            {activeFollowup && onSaveAndAnalyzeSegment && (
              <button
                type="button"
                disabled={!canEdit || isSubmitting || !hasUnsavedDraft}
                onClick={() => void handleSaveManual(true)}
                className="inline-flex h-9 items-center justify-center gap-1.5 rounded-lg border border-[var(--accent-primary-border)] bg-[var(--accent-primary-soft)] px-3.5 text-[12.5px] font-medium text-[var(--accent-primary)] hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
              >
                <Sparkles className="h-3.5 w-3.5" />
                Save Answer & Update Facts
              </button>
            )}

            <button
              type="submit"
              disabled={!canEdit || isSubmitting || !hasUnsavedDraft}
              className="inline-flex h-9 items-center justify-center gap-1.5 rounded-lg bg-[var(--accent-primary)] px-4 text-[14px] font-medium text-white transition-colors duration-150 hover:bg-[var(--accent-primary-hover)] disabled:cursor-not-allowed disabled:opacity-40"
            >
              {isSubmitting ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Plus className="h-3.5 w-3.5" />
              )}
              {isSubmitting ? "Saving..." : "Save Transcript"}
              <Send className="hidden h-3 w-3 sm:inline" />
            </button>
          </div>
        </div>
      </form>
    </section>
  );
}
