import { describe, expect, it } from "vitest";
import {
  FIELD_SPECS,
  canonicalizeFactValue,
  computeCompleteness,
  deriveWorkflowState,
  detectConflicts,
  evaluateApprovalEligibility,
  evaluateExportEligibility,
  generatePrioritizedFollowups,
  groundCandidateBatch,
  hasActiveReopen,
  inferTargetFieldKeyFromQuestion,
  mergeCandidateFacts,
  syncFactConflictStatuses,
} from "@/core";
import { FactDto, TranscriptSegmentDto } from "@/types/intake";

function makeSegment(
  overrides: Partial<TranscriptSegmentDto> = {}
): TranscriptSegmentDto {
  return {
    id: "seg-1",
    caseId: "case-1",
    sequence: 1,
    speaker: "caller",
    languageCode: "hi-IN",
    languageLabel: "हिन्दी + EN",
    text: "मेरा नाम Raju Verma है, Okhla Delhi में factory helper हूँ। pandrah hazaar बोला था।",
    originalText:
      "मेरा नाम Raju Verma है, Okhla Delhi में factory helper हूँ। pandrah hazaar बोला था।",
    englishTranslation: null,
    edited: false,
    confidence: 0.92,
    unclearTokens: [],
    sourceType: "manual",
    createdAt: "2026-11-29T10:00:00.000Z",
    ...overrides,
  };
}

function makeFact(overrides: Partial<FactDto> = {}): FactDto {
  return {
    id: "fact-1",
    caseId: "case-1",
    fieldKey: "worker_name",
    valueJson: JSON.stringify("Raju Verma"),
    displayValue: "Raju Verma",
    sourceSegmentId: "seg-1",
    sourceQuote: "Raju Verma",
    confidence: 0.95,
    origin: "rule",
    evidenceStatus: "Claimed",
    verificationBasis: null,
    verifiedBy: null,
    verifiedAt: null,
    conflictGroupId: null,
    resolutionReason: null,
    resolvedBy: null,
    resolvedAt: null,
    active: true,
    createdAt: "2026-11-29T10:00:00.000Z",
    updatedAt: "2026-11-29T10:00:00.000Z",
    ...overrides,
  };
}

describe("core domain intelligence", () => {
  it("normalizes Indian spoken amounts, dates, frequencies, and phone numbers", () => {
    expect(canonicalizeFactValue("promised_wage", "pandrah hazaar")).toBe(
      JSON.stringify({ amount: 15000, currency: "INR" })
    );
    expect(canonicalizeFactValue("promised_wage", "₹15,000")).toBe(
      JSON.stringify({ amount: 15000, currency: "INR" })
    );
    expect(canonicalizeFactValue("work_start_date", "10 August 2026")).toBe(
      JSON.stringify("2026-08-10")
    );
    expect(canonicalizeFactValue("work_start_date", "10/08/2026")).toBe(
      JSON.stringify("2026-08-10")
    );
    expect(canonicalizeFactValue("wage_frequency", "mahina")).toBe(
      JSON.stringify("monthly")
    );
    expect(canonicalizeFactValue("worker_contact", "+91 98104 33210")).toBe(
      JSON.stringify("9810433210")
    );
  });

  it("grounds valid quotes, rejects hallucinated facts, and marks low-confidence segments Unclear", () => {
    const cleanSeg = makeSegment({ id: "seg-clean", confidence: 0.93 });
    const noisySeg = makeSegment({
      id: "seg-noisy",
      sequence: 2,
      text: "काम 10 August 2026 को शुरू हुआ था...",
      originalText: "काम 10 August 2026 को शुरू हुआ था...",
      confidence: 0.48,
    });

    const { grounded, rejected } = groundCandidateBatch(
      [
        {
          fieldKey: "worker_name",
          displayValue: "Raju Verma",
          sourceSegmentId: "seg-clean",
          sourceQuote: "मेरा नाम Raju Verma है",
          confidence: 0.95,
          origin: "llm",
        },
        {
          fieldKey: "work_start_date",
          displayValue: "10 August 2026",
          sourceSegmentId: "seg-noisy",
          sourceQuote: "10 August 2026",
          confidence: 0.9,
          origin: "llm",
        },
        {
          // Hallucinated contractor not present anywhere in transcript
          fieldKey: "employer_contractor",
          displayValue: "Invented Contractor",
          sourceSegmentId: "seg-clean",
          sourceQuote: "Invented Contractor told me",
          confidence: 0.99,
          origin: "llm",
        },
      ],
      [cleanSeg, noisySeg]
    );

    expect(grounded).toHaveLength(2);
    expect(grounded[0].evidenceStatus).toBe("Claimed"); // never auto-Verified
    expect(grounded[1].evidenceStatus).toBe("Unclear"); // capped by noisy segment (< 0.6)
    expect(grounded[1].confidence).toBe(0.48);

    expect(rejected).toHaveLength(1);
    expect(rejected[0].candidate.fieldKey).toBe("employer_contractor");
  });

  it("merges equivalent claims without duplication and preserves conflicting wages & dates", () => {
    const seg1 = makeSegment({
      id: "seg-1",
      text: "Contractor ने pandrah hazaar बोला था, काम 10 August 2026 से शुरू हुआ।",
      originalText:
        "Contractor ने pandrah hazaar बोला था, काम 10 August 2026 से शुरू हुआ।",
    });
    const seg2 = makeSegment({
      id: "seg-2",
      sequence: 2,
      text: "बाद में बोला ₹12,000 मिलेगा, और काम 18 August 2026 को शुरू बताया।",
      originalText:
        "बाद में बोला ₹12,000 मिलेगा, और काम 18 August 2026 को शुरू बताया।",
    });

    const initialFacts = [
      makeFact({
        id: "f-wage-15",
        fieldKey: "promised_wage",
        valueJson: canonicalizeFactValue("promised_wage", "pandrah hazaar"),
        displayValue: "₹15,000",
        sourceSegmentId: "seg-1",
        sourceQuote: "pandrah hazaar",
      }),
      makeFact({
        id: "f-date-10",
        fieldKey: "work_start_date",
        valueJson: canonicalizeFactValue("work_start_date", "10 August 2026"),
        displayValue: "10 August 2026",
        sourceSegmentId: "seg-1",
        sourceQuote: "10 August 2026",
      }),
    ];

    // Equivalent "₹15,000" should dedupe; "₹12,000" and "18 August 2026" must create conflicts
    const merged = mergeCandidateFacts(
      initialFacts,
      [
        {
          fieldKey: "promised_wage",
          displayValue: "15000",
          sourceSegmentId: "seg-1",
          sourceQuote: "pandrah hazaar",
          origin: "llm",
        },
        {
          fieldKey: "promised_wage",
          displayValue: "₹12,000",
          sourceSegmentId: "seg-2",
          sourceQuote: "₹12,000",
          origin: "llm",
        },
        {
          fieldKey: "work_start_date",
          displayValue: "18 August 2026",
          sourceSegmentId: "seg-2",
          sourceQuote: "18 August 2026",
          origin: "llm",
        },
      ],
      [seg1, seg2],
      "case-1"
    );

    expect(merged.addedCount).toBe(2);
    expect(merged.conflicts).toHaveLength(2);
    expect(merged.conflicts.map((c) => c.fieldKey).sort()).toEqual([
      "promised_wage",
      "work_start_date",
    ]);

    const wageAssertions = merged.facts.filter(
      (f) => f.active && f.fieldKey === "promised_wage"
    );
    expect(wageAssertions).toHaveLength(2);
    expect(wageAssertions.every((f) => f.evidenceStatus === "Conflicting")).toBe(
      true
    );
  });

  it("computes weighted completeness separately from required completion and flags missing/unclear/conflicting fields", () => {
    const facts: FactDto[] = [
      makeFact({ id: "f1", fieldKey: "worker_name" }),
      makeFact({
        id: "f2",
        fieldKey: "worker_location",
        valueJson: JSON.stringify("Delhi"),
        displayValue: "Delhi",
      }),
      makeFact({
        id: "f3",
        fieldKey: "work_start_date",
        valueJson: JSON.stringify("2026-08-10"),
        displayValue: "10 August 2026",
        confidence: 0.5,
        evidenceStatus: "Unclear",
      }),
      makeFact({
        id: "f4",
        fieldKey: "promised_wage",
        valueJson: canonicalizeFactValue("promised_wage", "15000"),
        displayValue: "₹15,000",
      }),
      makeFact({
        id: "f5",
        fieldKey: "promised_wage",
        valueJson: canonicalizeFactValue("promised_wage", "12000"),
        displayValue: "₹12,000",
      }),
      // Important field complete should raise weighted score without hiding required gaps
      makeFact({
        id: "f6",
        fieldKey: "worker_contact",
        valueJson: JSON.stringify("9810433210"),
        displayValue: "98104 33210",
      }),
    ];

    const summary = computeCompleteness(facts);
    expect(summary.requiredTotal).toBe(7);
    expect(summary.requiredComplete).toBe(2); // worker_name, worker_location
    expect(summary.fieldStatuses.work_start_date).toBe("Unclear");
    expect(summary.fieldStatuses.promised_wage).toBe("Conflicting");
    expect(summary.fieldStatuses.employer_contractor).toBe("Missing");
    expect(summary.importantComplete).toBe(1);
    expect(summary.weightedScore).toBeGreaterThan(0);
    expect(summary.weightedScore).toBeLessThan(50);
    expect(summary.blockerReasons).toEqual([
      "1 required conflict unresolved",
      "3 required fields missing",
      "1 required field needs clarity or confirmation",
    ]);
  });

  it("prioritizes follow-ups in strict order 1..5 and caps at 3 questions", () => {
    const facts: FactDto[] = [
      // Required conflict: promised_wage
      makeFact({
        id: "w1",
        fieldKey: "promised_wage",
        valueJson: canonicalizeFactValue("promised_wage", "15000"),
        displayValue: "₹15,000",
      }),
      makeFact({
        id: "w2",
        fieldKey: "promised_wage",
        valueJson: canonicalizeFactValue("promised_wage", "12000"),
        displayValue: "₹12,000",
      }),
      // Unclear required: work_start_date
      makeFact({
        id: "d1",
        fieldKey: "work_start_date",
        valueJson: JSON.stringify("August"),
        displayValue: "August",
        confidence: 0.45,
        evidenceStatus: "Unclear",
      }),
      // Important conflict: amount_received
      makeFact({
        id: "a1",
        fieldKey: "amount_received",
        valueJson: canonicalizeFactValue("amount_received", "5000"),
        displayValue: "₹5,000",
      }),
      makeFact({
        id: "a2",
        fieldKey: "amount_received",
        valueJson: canonicalizeFactValue("amount_received", "3000"),
        displayValue: "₹3,000",
      }),
    ];

    const conflicts = detectConflicts(facts);
    const completeness = computeCompleteness(facts, conflicts);
    const followups = generatePrioritizedFollowups(completeness, conflicts);

    expect(followups).toHaveLength(3);
    // Priority 1 must be required conflict (promised_wage), followed by missing required fields
    expect(followups[0].priorityRank).toBe(1);
    expect(followups[0].fieldKey).toBe("promised_wage");
    expect(followups[1].priorityRank).toBe(2);
    expect(followups[2].priorityRank).toBe(2);

    // When all required fields are complete, unclear/important conflicts appear in order
    const allReqCompleteFacts: FactDto[] = FIELD_SPECS.filter(
      (s) => s.tier === "required"
    ).map((s, idx) =>
      makeFact({
        id: `req-${idx}`,
        fieldKey: s.key,
        valueJson: JSON.stringify(`val-${idx}`),
        displayValue: `val-${idx}`,
      })
    );
    // Add important conflict + leave important fields missing
    allReqCompleteFacts.push(
      makeFact({
        id: "imp-c1",
        fieldKey: "amount_received",
        valueJson: canonicalizeFactValue("amount_received", "5000"),
        displayValue: "₹5,000",
      }),
      makeFact({
        id: "imp-c2",
        fieldKey: "amount_received",
        valueJson: canonicalizeFactValue("amount_received", "3000"),
        displayValue: "₹3,000",
      })
    );

    const c2 = detectConflicts(allReqCompleteFacts);
    const comp2 = computeCompleteness(allReqCompleteFacts, c2);
    const fq2 = generatePrioritizedFollowups(comp2, c2);
    expect(fq2[0].priorityRank).toBe(4);
    expect(fq2[0].fieldKey).toBe("amount_received");
    expect(fq2[1].priorityRank).toBe(5);
  });

  it("enforces approval gates, override reasons, and export restrictions", () => {
    const completeRequiredFacts: FactDto[] = FIELD_SPECS.filter(
      (s) => s.tier === "required"
    ).map((s, idx) =>
      makeFact({
        id: `req-${idx}`,
        fieldKey: s.key,
        valueJson: JSON.stringify(`val-${idx}`),
        displayValue: `val-${idx}`,
      })
    );

    const completeSummary = computeCompleteness(completeRequiredFacts);

    // Missing consent cannot be approved even with override reason
    const noConsent = evaluateApprovalEligibility({
      consented: false,
      completeness: completeSummary,
      conflicts: [],
      approverName: "Priya Sharma",
      overrideReason: "Emergency override",
      confirmed: true,
    });
    expect(noConsent.eligible).toBe(false);

    // Complete required + consent + approver + confirmed -> eligible without override
    const ready = evaluateApprovalEligibility({
      consented: true,
      completeness: completeSummary,
      conflicts: [],
      approverName: "Priya Sharma",
      confirmed: true,
    });
    expect(ready.eligible).toBe(true);
    expect(ready.requiresOverride).toBe(false);

    // Incomplete case requires non-empty override reason
    const incompleteSummary = computeCompleteness([]);
    const missingOverride = evaluateApprovalEligibility({
      consented: true,
      completeness: incompleteSummary,
      conflicts: [],
      approverName: "Priya Sharma",
      overrideReason: "",
      confirmed: true,
    });
    expect(missingOverride.eligible).toBe(false);
    expect(missingOverride.requiresOverride).toBe(true);
    expect(missingOverride.overrideValid).toBe(false);

    const withOverride = evaluateApprovalEligibility({
      consented: true,
      completeness: incompleteSummary,
      conflicts: [],
      approverName: "Priya Sharma",
      overrideReason: "Caller hung up abruptly; urgent wage follow-up needed.",
      confirmed: true,
    });
    expect(withOverride.eligible).toBe(true);
    expect(withOverride.requiresOverride).toBe(true);
    expect(withOverride.overrideValid).toBe(true);

    // Export restrictions
    expect(
      evaluateExportEligibility({
        status: "reviewing",
        approvedAt: null,
        approvedBy: null,
      }).allowed
    ).toBe(false);

    expect(
      evaluateExportEligibility({
        status: "approved",
        approvedAt: "2026-11-29T12:00:00.000Z",
        approvedBy: "Priya Sharma",
      }).allowed
    ).toBe(true);
  });

  it("derives consistent workflow status and queue priority without mutating persisted DB status", () => {
    const emptySummary = computeCompleteness([]);
    const draftState = deriveWorkflowState({
      status: "draft",
      consented: false,
      approvedAt: null,
      segmentCount: 0,
      factCount: 0,
      completeness: emptySummary,
      conflicts: [],
      activeFacts: [],
      wasReopened: false,
    });
    expect(draftState.workflowStatus).toBe("Draft");
    expect(draftState.nextSuggestedAction).toBe("Record caller consent");

    const inProgress = deriveWorkflowState({
      status: "reviewing",
      consented: true,
      approvedAt: null,
      segmentCount: 1,
      factCount: 0,
      completeness: emptySummary,
      conflicts: [],
      activeFacts: [],
      wasReopened: false,
    });
    expect(inProgress.workflowStatus).toBe("Intake in progress");
    expect(inProgress.nextSuggestedAction).toBe("Extract structured facts");

    const requiredFields = FIELD_SPECS.filter((f) => f.tier === "required");
    const completeFacts = requiredFields.map((spec, idx) =>
      makeFact({
        id: `rf-${idx}`,
        fieldKey: spec.key,
        valueJson: JSON.stringify("Value"),
        displayValue: spec.key === "job_type" ? "Domestic cook" : "Value",
      })
    );
    const readySummary = computeCompleteness(completeFacts, []);
    const readyState = deriveWorkflowState({
      status: "reviewing",
      consented: true,
      approvedAt: null,
      segmentCount: 2,
      factCount: completeFacts.length,
      completeness: readySummary,
      conflicts: [],
      activeFacts: completeFacts,
      wasReopened: false,
    });
    expect(readyState.workflowStatus).toBe("Ready for review");
    expect(readyState.queueBucket).toBe("ready_for_review");
    expect(readyState.complaintType).toBe("Domestic cook");

    const reopened = hasActiveReopen("reviewing", [
      { action: "approve", createdAt: "2026-11-29T10:00:00.000Z" },
      { action: "reopen", createdAt: "2026-11-29T10:05:00.000Z" },
    ]);
    expect(reopened).toBe(true);
    const reopenedState = deriveWorkflowState({
      status: "reviewing",
      consented: true,
      approvedAt: null,
      segmentCount: 2,
      factCount: completeFacts.length,
      completeness: readySummary,
      conflicts: [],
      activeFacts: completeFacts,
      wasReopened: reopened,
    });
    expect(reopenedState.workflowStatus).toBe("Reopened");
    expect(reopenedState.queueBucket).toBe("ready_for_review");
  });

  it("ignores case/whitespace differences when detecting conflicts and collapses duplicate legacy facts", () => {
    const seg = makeSegment({
      id: "seg-te-1",
      languageCode: "te-IN",
      text: "నేను Madhapur, Hyderabad లో construction mason గా పని చేస్తున్నాను.",
    });

    // Legacy mixed-case valueJson vs canonical lowercased valueJson with identical displayValue
    const legacyRuleLoc = makeFact({
      id: "f-loc-legacy",
      fieldKey: "worker_location",
      valueJson: JSON.stringify("Madhapur, Hyderabad"),
      displayValue: "Madhapur, Hyderabad",
      sourceSegmentId: "seg-te-1",
      sourceQuote: "Madhapur, Hyderabad లో construction mason",
      origin: "rule",
      evidenceStatus: "Conflicting",
    });
    const llmLoc = makeFact({
      id: "f-loc-llm",
      fieldKey: "worker_location",
      valueJson: JSON.stringify("madhapur, hyderabad"),
      displayValue: "Madhapur, Hyderabad",
      sourceSegmentId: "seg-te-1",
      sourceQuote: "Madhapur, Hyderabad",
      origin: "llm",
      evidenceStatus: "Conflicting",
    });

    expect(detectConflicts([legacyRuleLoc, llmLoc])).toHaveLength(0);

    const synced = syncFactConflictStatuses([legacyRuleLoc, llmLoc]);
    expect(synced.conflicts).toHaveLength(0);
    expect(synced.facts.every((f) => f.evidenceStatus === "Claimed")).toBe(true);

    // Merging an equivalent candidate collapses legacy duplicate cleanly with zero new additions or conflicts
    const merged = mergeCandidateFacts(
      [legacyRuleLoc, llmLoc],
      [
        {
          fieldKey: "worker_location",
          displayValue: "Madhapur, Hyderabad",
          sourceSegmentId: "seg-te-1",
          sourceQuote: "Madhapur, Hyderabad",
          origin: "llm",
        },
      ],
      [seg],
      "case-1"
    );
    expect(merged.addedCount).toBe(0);
    expect(merged.conflicts).toHaveLength(0);
    expect(merged.facts.filter((f) => f.active && f.fieldKey === "worker_location")).toHaveLength(1);
  });

  it("tracks asked follow-up prompts, prioritizes unasked items, and boosts coupled P5 fields", () => {
    const baseFacts: FactDto[] = FIELD_SPECS.filter(
      (s) => s.tier === "required"
    ).map((s, idx) =>
      makeFact({
        id: `req-all-${idx}`,
        fieldKey: s.key,
        valueJson: JSON.stringify(s.key === "promised_wage" ? { amount: 15000, currency: "INR" } : `val-${idx}`),
        displayValue: s.key === "promised_wage" ? "₹15,000" : `val-${idx}`,
      })
    );

    const conflicts = detectConflicts(baseFacts);
    const completeness = computeCompleteness(baseFacts, conflicts);

    const firstQueue = generatePrioritizedFollowups(
      completeness,
      conflicts,
      3,
      [],
      baseFacts
    );
    expect(firstQueue[0].askedInTranscript).toBe(false);
    // Since promised_wage and employer_contractor are active, coupled P5 items lead ahead of worker_contact
    expect(["contractor_contact", "wage_frequency", "amount_received", "amount_owed"]).toContain(
      firstQueue[0].fieldKey
    );

    const askedText = firstQueue[0].english;
    expect(inferTargetFieldKeyFromQuestion(askedText)).toBe(firstQueue[0].fieldKey);

    const secondQueue = generatePrioritizedFollowups(
      completeness,
      conflicts,
      3,
      [
        makeSegment({
          id: "seg-cw-1",
          speaker: "caseworker",
          languageCode: "en-IN",
          text: askedText,
          originalText: askedText,
        }),
      ],
      baseFacts
    );
    // Unasked P5 items surface ahead of the already-asked question
    expect(secondQueue[0].fieldKey).not.toBe(firstQueue[0].fieldKey);
    expect(secondQueue[0].askedInTranscript).toBe(false);
  });

  it("upgrades unclear machine facts on targeted clarification without overwriting verified facts", () => {
    const segUnclear = makeSegment({
      id: "seg-unclear",
      sequence: 1,
      confidence: 0.52,
      text: "Not paid full wages...",
      originalText: "Not paid full wages...",
    });
    const segClarified = makeSegment({
      id: "seg-clarified",
      sequence: 2,
      confidence: 0.9,
      text: "Contractor refused to pay ₹18,000 for 3 weeks of mason work.",
      originalText: "Contractor refused to pay ₹18,000 for 3 weeks of mason work.",
    });

    const existingUnclear = makeFact({
      id: "f-comp-unclear",
      fieldKey: "complaint_description",
      valueJson: canonicalizeFactValue("complaint_description", "Not paid full wages..."),
      displayValue: "Not paid full wages...",
      sourceSegmentId: segUnclear.id,
      sourceQuote: "Not paid full wages...",
      confidence: 0.52,
      evidenceStatus: "Unclear",
      origin: "rule",
    });

    const verifiedName = makeFact({
      id: "f-name-verified",
      fieldKey: "worker_name",
      displayValue: "Ramesh Naik",
      valueJson: canonicalizeFactValue("worker_name", "Ramesh Naik"),
      evidenceStatus: "Verified",
      origin: "caseworker",
    });

    const merged = mergeCandidateFacts(
      [existingUnclear, verifiedName],
      [
        {
          fieldKey: "complaint_description",
          displayValue: "Contractor refused to pay ₹18,000 for 3 weeks of mason work.",
          sourceSegmentId: segClarified.id,
          sourceQuote: "Contractor refused to pay ₹18,000 for 3 weeks of mason work.",
          confidence: 0.86,
          origin: "rule",
        },
        {
          fieldKey: "worker_name",
          displayValue: "Wrong Name",
          sourceSegmentId: segClarified.id,
          sourceQuote: "Contractor refused",
          confidence: 0.95,
          origin: "rule",
        },
      ],
      [segUnclear, segClarified],
      "case-1",
      undefined,
      { targetFieldKey: "complaint_description" }
    );

    const updatedComplaint = merged.facts.find(
      (f) => f.active && f.fieldKey === "complaint_description"
    );
    expect(updatedComplaint?.displayValue).toBe(
      "Contractor refused to pay ₹18,000 for 3 weeks of mason work."
    );
    expect(updatedComplaint?.evidenceStatus).toBe("Claimed");
    expect(updatedComplaint?.confidence).toBe(0.86);

    const keptName = merged.facts.find(
      (f) => f.active && f.fieldKey === "worker_name"
    );
    expect(keptName?.displayValue).toBe("Ramesh Naik");
  });
});
