import { and, asc, desc, eq, inArray, max, sql } from "drizzle-orm";
import crypto from "node:crypto";
import { computeCompleteness } from "@/core/completeness";
import { FIELD_SPEC_MAP, FieldKey, isValidFieldKey } from "@/core/fields";
import {
  evaluateApprovalEligibility,
  evaluateExportEligibility,
} from "@/core/gates";
import { detectConflicts, syncFactConflictStatuses } from "@/core/merging";
import { canonicalizeFactValue, normalizeDisplayValue } from "@/core/normalizers";
import { deriveWorkflowState, hasActiveReopen } from "@/core/workflow-status";
import { CaseCueDatabase, getDb } from "./index";
import {
  AuditEventRow,
  CaseRow,
  FactRow,
  TranscriptSegmentRow,
  auditEvents,
  cases,
  facts,
  transcriptSegments,
} from "./schema";
import {
  AuditAction,
  AuditEventDto,
  CaseDetailDto,
  CaseStatus,
  CaseSummaryDto,
  EvidenceStatus,
  FactDto,
  FactOrigin,
  IntakeLanguage,
  SegmentLanguageCode,
  SegmentSourceType,
  SpeakerRole,
  TranscriptSegmentDto,
  getDefaultSegmentLanguage,
  getSegmentLanguageLabel,
} from "@/types/intake";

export class NotFoundError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "NotFoundError";
  }
}

export class ConsentRequiredError extends Error {
  constructor(
    message = "Caller consent must be recorded before capturing transcript."
  ) {
    super(message);
    this.name = "ConsentRequiredError";
  }
}

export class CaseApprovedError extends Error {
  constructor(
    message = "Approved cases are read-only. Reopen the case before making changes."
  ) {
    super(message);
    this.name = "CaseApprovedError";
  }
}

export class ConflictActionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ConflictActionError";
  }
}

export class ApprovalBlockedError extends Error {
  blockers: string[];

  constructor(message: string, blockers: string[] = []) {
    super(message);
    this.name = "ApprovalBlockedError";
    this.blockers = blockers;
  }
}

export class ExportBlockedError extends Error {
  constructor(
    message = "Export is blocked until the case record has been explicitly approved."
  ) {
    super(message);
    this.name = "ExportBlockedError";
  }
}

function parseUnclearTokens(raw: string | null): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed)
      ? parsed.filter((item): item is string => typeof item === "string")
      : [];
  } catch {
    return [];
  }
}

function mapSegmentRow(row: TranscriptSegmentRow): TranscriptSegmentDto {
  return {
    id: row.id,
    caseId: row.caseId,
    sequence: row.sequence,
    speaker: row.speaker as SpeakerRole,
    languageCode: row.languageCode as SegmentLanguageCode,
    languageLabel: row.languageLabel,
    text: row.text,
    originalText: row.originalText || row.text,
    englishTranslation: row.englishTranslation ?? null,
    edited: row.edited,
    confidence: row.confidence,
    unclearTokens: parseUnclearTokens(row.unclearTokensJson),
    sourceType: row.sourceType as SegmentSourceType,
    createdAt: row.createdAt,
  };
}

function mapFactRow(row: FactRow): FactDto {
  return {
    id: row.id,
    caseId: row.caseId,
    fieldKey: row.fieldKey,
    valueJson: row.valueJson,
    displayValue: row.displayValue,
    sourceSegmentId: row.sourceSegmentId ?? null,
    sourceQuote: row.sourceQuote ?? null,
    confidence: row.confidence,
    origin: row.origin as FactOrigin,
    evidenceStatus: row.evidenceStatus as EvidenceStatus,
    verificationBasis: row.verificationBasis ?? null,
    verifiedBy: row.verifiedBy ?? null,
    verifiedAt: row.verifiedAt ?? null,
    conflictGroupId: row.conflictGroupId ?? null,
    resolutionReason: row.resolutionReason ?? null,
    resolvedBy: row.resolvedBy ?? null,
    resolvedAt: row.resolvedAt ?? null,
    active: row.active,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function mapAuditRow(row: AuditEventRow): AuditEventDto {
  return {
    id: row.id,
    caseId: row.caseId,
    action: row.action as AuditAction,
    fieldKey: row.fieldKey ?? null,
    factId: row.factId ?? null,
    summary: row.summary,
    oldValue: row.oldValue ?? null,
    newValue: row.newValue ?? null,
    reason: row.reason ?? null,
    actor: row.actor,
    createdAt: row.createdAt,
  };
}

function mapCaseSummary(
  row: CaseRow,
  segmentCount: number,
  caseFacts: FactDto[],
  caseAuditTrail: ReadonlyArray<Pick<AuditEventDto, "action" | "createdAt">> = []
): CaseSummaryDto {
  const conflicts = detectConflicts(caseFacts);
  const completeness = computeCompleteness(caseFacts, conflicts);
  const activeFactCount = caseFacts.filter((f) => f.active).length;
  const status = row.status as CaseStatus;
  const approvedAt = row.approvedAt ?? null;
  const wasReopened = hasActiveReopen(status, caseAuditTrail);
  const derived = deriveWorkflowState({
    status,
    consented: row.consented,
    approvedAt,
    segmentCount,
    factCount: activeFactCount,
    completeness,
    conflicts,
    activeFacts: caseFacts,
    wasReopened,
  });

  return {
    id: row.id,
    caseNumber: row.caseNumber,
    title: row.title,
    caseworkerName: row.caseworkerName,
    status,
    language: row.language as IntakeLanguage,
    consented: row.consented,
    consentedAt: row.consentedAt,
    disclosureVersion: row.disclosureVersion,
    approvedAt,
    approvedBy: row.approvedBy ?? null,
    segmentCount,
    factCount: activeFactCount,
    requiredComplete: completeness.requiredComplete,
    requiredTotal: completeness.requiredTotal,
    importantComplete: completeness.importantComplete,
    importantTotal: completeness.importantTotal,
    weightedScore: completeness.weightedScore,
    conflictCount: conflicts.filter((c) => !c.resolved).length,
    unclearCount: derived.unclearCount,
    workflowStatus: derived.workflowStatus,
    queueBucket: derived.queueBucket,
    wasReopened: derived.wasReopened,
    urgencyRank: derived.urgencyRank,
    complaintType: derived.complaintType,
    nextSuggestedAction: derived.nextSuggestedAction,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function generateCaseNumber(now: Date): string {
  const year = now.getFullYear();
  const suffix = crypto.randomInt(1000, 9999);
  const timePart = String(now.getTime()).slice(-3);
  return `CC-${year}-${suffix}${timePart}`;
}

function recordAuditEvent(
  db: CaseCueDatabase,
  event: {
    caseId: string;
    action: AuditAction;
    summary: string;
    actor: string;
    fieldKey?: string | null;
    factId?: string | null;
    oldValue?: string | null;
    newValue?: string | null;
    reason?: string | null;
    createdAt?: string;
  }
): void {
  db.insert(auditEvents)
    .values({
      id: crypto.randomUUID(),
      caseId: event.caseId,
      action: event.action,
      fieldKey: event.fieldKey ?? null,
      factId: event.factId ?? null,
      summary: event.summary,
      oldValue: event.oldValue ?? null,
      newValue: event.newValue ?? null,
      reason: event.reason ?? null,
      actor: event.actor,
      createdAt: event.createdAt ?? new Date().toISOString(),
    })
    .run();
}

export function listCases(db: CaseCueDatabase = getDb()): CaseSummaryDto[] {
  const caseRows = db
    .select()
    .from(cases)
    .orderBy(desc(cases.updatedAt))
    .all();

  const segmentCounts = new Map<string, number>();
  for (const row of db
    .select({
      caseId: transcriptSegments.caseId,
      count: sql<number>`count(*)`.mapWith(Number),
    })
    .from(transcriptSegments)
    .groupBy(transcriptSegments.caseId)
    .all()) {
    segmentCounts.set(row.caseId, row.count);
  }

  const factsByCase = new Map<string, FactDto[]>();
  for (const row of db
    .select()
    .from(facts)
    .where(eq(facts.active, true))
    .all()) {
    const mapped = mapFactRow(row);
    const list = factsByCase.get(row.caseId) ?? [];
    list.push(mapped);
    factsByCase.set(row.caseId, list);
  }

  const auditsByCase = new Map<
    string,
    Array<Pick<AuditEventDto, "action" | "createdAt">>
  >();
  for (const row of db
    .select({
      caseId: auditEvents.caseId,
      action: auditEvents.action,
      createdAt: auditEvents.createdAt,
    })
    .from(auditEvents)
    .where(inArray(auditEvents.action, ["approve", "reopen"]))
    .orderBy(asc(auditEvents.createdAt))
    .all()) {
    const list = auditsByCase.get(row.caseId) ?? [];
    list.push({
      action: row.action as AuditAction,
      createdAt: row.createdAt,
    });
    auditsByCase.set(row.caseId, list);
  }

  return caseRows.map((row) =>
    mapCaseSummary(
      row,
      segmentCounts.get(row.id) ?? 0,
      factsByCase.get(row.id) ?? [],
      auditsByCase.get(row.id) ?? []
    )
  );
}

export function createCase(
  input: {
    title?: string;
    caseworkerName?: string;
    language?: IntakeLanguage;
  },
  db: CaseCueDatabase = getDb()
): CaseDetailDto {
  const now = new Date();
  const iso = now.toISOString();
  const id = crypto.randomUUID();
  const caseworkerName = input.caseworkerName?.trim() || "Caseworker";
  const title = input.title?.trim() || "New Case Intake";

  const row: CaseRow = {
    id,
    caseNumber: generateCaseNumber(now),
    title,
    caseworkerName,
    status: "draft",
    language: input.language || "auto",
    consented: false,
    consentedAt: null,
    disclosureVersion: "v1.0-intake-consent",
    approvedAt: null,
    approvedBy: null,
    approvalOverrideReason: null,
    createdAt: iso,
    updatedAt: iso,
  };

  db.transaction((tx) => {
    tx.insert(cases).values(row).run();
    recordAuditEvent(tx as unknown as CaseCueDatabase, {
      caseId: id,
      action: "create",
      summary: `Created case ${row.caseNumber}: "${title}"`,
      actor: caseworkerName,
      createdAt: iso,
    });
  });

  const detail = getCaseById(id, db);
  if (!detail) {
    throw new NotFoundError(`Case "${id}" was not found after creation.`);
  }
  return detail;
}

export function getCaseById(
  caseId: string,
  db: CaseCueDatabase = getDb()
): CaseDetailDto | null {
  const caseRow = db.select().from(cases).where(eq(cases.id, caseId)).get();
  if (!caseRow) {
    return null;
  }

  const segmentRows = db
    .select()
    .from(transcriptSegments)
    .where(eq(transcriptSegments.caseId, caseId))
    .orderBy(asc(transcriptSegments.sequence), asc(transcriptSegments.createdAt))
    .all();

  const factRows = db
    .select()
    .from(facts)
    .where(eq(facts.caseId, caseId))
    .orderBy(asc(facts.createdAt))
    .all();

  const auditRows = db
    .select()
    .from(auditEvents)
    .where(eq(auditEvents.caseId, caseId))
    .orderBy(asc(auditEvents.createdAt))
    .all();

  const mappedFacts = syncFactConflictStatuses(factRows.map(mapFactRow)).facts;

  return {
    id: caseRow.id,
    caseNumber: caseRow.caseNumber,
    title: caseRow.title,
    caseworkerName: caseRow.caseworkerName,
    status: caseRow.status as CaseStatus,
    language: caseRow.language as IntakeLanguage,
    consented: caseRow.consented,
    consentedAt: caseRow.consentedAt,
    disclosureVersion: caseRow.disclosureVersion,
    approvedAt: caseRow.approvedAt ?? null,
    approvedBy: caseRow.approvedBy ?? null,
    approvalOverrideReason: caseRow.approvalOverrideReason ?? null,
    createdAt: caseRow.createdAt,
    updatedAt: caseRow.updatedAt,
    segments: segmentRows.map(mapSegmentRow),
    facts: mappedFacts,
    auditEvents: auditRows.map(mapAuditRow),
  };
}

export function updateCase(
  caseId: string,
  input: {
    title?: string;
    caseworkerName?: string;
    language?: IntakeLanguage;
    consented?: boolean;
  },
  db: CaseCueDatabase = getDb()
): CaseDetailDto {
  const existing = db.select().from(cases).where(eq(cases.id, caseId)).get();
  if (!existing) {
    throw new NotFoundError(`Case "${caseId}" was not found.`);
  }
  if (existing.status === "approved") {
    throw new CaseApprovedError();
  }

  const nowIso = new Date().toISOString();
  const nextConsented =
    input.consented !== undefined ? input.consented : existing.consented;
  const nextConsentedAt =
    input.consented === undefined
      ? existing.consentedAt
      : input.consented
      ? existing.consentedAt || nowIso
      : null;

  db.transaction((tx) => {
    tx.update(cases)
      .set({
        title: input.title !== undefined ? input.title.trim() : existing.title,
        caseworkerName:
          input.caseworkerName !== undefined
            ? input.caseworkerName.trim()
            : existing.caseworkerName,
        language:
          input.language !== undefined ? input.language : existing.language,
        consented: nextConsented,
        consentedAt: nextConsentedAt,
        updatedAt: nowIso,
      })
      .where(eq(cases.id, caseId))
      .run();

    if (input.consented !== undefined && input.consented !== existing.consented) {
      recordAuditEvent(tx as unknown as CaseCueDatabase, {
        caseId,
        action: "consent",
        summary: input.consented
          ? "Recorded caller consent for intake documentation"
          : "Withdrew caller consent",
        oldValue: String(existing.consented),
        newValue: String(input.consented),
        actor: existing.caseworkerName,
        createdAt: nowIso,
      });
    }
  });

  const updated = getCaseById(caseId, db);
  if (!updated) {
    throw new NotFoundError(`Case "${caseId}" was not found after update.`);
  }
  return updated;
}

export function deleteCase(
  caseId: string,
  db: CaseCueDatabase = getDb()
): boolean {
  const existing = db
    .select({ id: cases.id, status: cases.status })
    .from(cases)
    .where(eq(cases.id, caseId))
    .get();
  if (!existing) {
    return false;
  }
  if (existing.status === "approved") {
    throw new CaseApprovedError();
  }
  db.delete(cases).where(eq(cases.id, caseId)).run();
  return true;
}

export function assertCaseReadyForCapture(
  caseId: string,
  db: CaseCueDatabase = getDb()
): CaseRow {
  const caseRow = db.select().from(cases).where(eq(cases.id, caseId)).get();
  if (!caseRow) {
    throw new NotFoundError(`Case "${caseId}" was not found.`);
  }
  if (caseRow.status === "approved") {
    throw new CaseApprovedError();
  }
  if (!caseRow.consented) {
    throw new ConsentRequiredError();
  }
  return caseRow;
}

export function addTranscriptSegment(
  caseId: string,
  input: {
    speaker: SpeakerRole;
    languageCode?: SegmentLanguageCode;
    text: string;
    originalText?: string;
    englishTranslation?: string | null;
    confidence?: number;
    unclearTokens?: string[];
    sourceType?: SegmentSourceType;
    auditAction?: AuditAction;
    auditSummary?: string;
  },
  db: CaseCueDatabase = getDb()
): TranscriptSegmentDto {
  const caseRow = assertCaseReadyForCapture(caseId, db);

  const languageCode =
    input.languageCode ??
    getDefaultSegmentLanguage(caseRow.language as IntakeLanguage);
  const nowIso = new Date().toISOString();
  const trimmedText = input.text.trim();
  const originalText = input.originalText?.trim() || trimmedText;

  let createdRow!: TranscriptSegmentRow;

  db.transaction((tx) => {
    const seqRow = tx
      .select({ maxSeq: max(transcriptSegments.sequence) })
      .from(transcriptSegments)
      .where(eq(transcriptSegments.caseId, caseId))
      .get();

    const nextSequence = (seqRow?.maxSeq ?? 0) + 1;
    createdRow = {
      id: crypto.randomUUID(),
      caseId,
      sequence: nextSequence,
      speaker: input.speaker,
      languageCode,
      languageLabel: getSegmentLanguageLabel(languageCode),
      text: trimmedText,
      originalText,
      englishTranslation: input.englishTranslation ?? null,
      edited: originalText !== trimmedText,
      confidence: input.confidence ?? 1.0,
      unclearTokensJson: input.unclearTokens?.length
        ? JSON.stringify(input.unclearTokens)
        : null,
      sourceType: input.sourceType ?? "manual",
      createdAt: nowIso,
    };

    tx.insert(transcriptSegments).values(createdRow).run();
    tx.update(cases)
      .set({
        status: caseRow.status === "draft" ? "reviewing" : caseRow.status,
        updatedAt: nowIso,
      })
      .where(eq(cases.id, caseId))
      .run();

    recordAuditEvent(tx as unknown as CaseCueDatabase, {
      caseId,
      action: input.auditAction ?? "transcript_add",
      summary:
        input.auditSummary ??
        `Added ${input.speaker} transcript segment #${nextSequence}`,
      newValue: trimmedText,
      actor: caseRow.caseworkerName,
      createdAt: nowIso,
    });
  });

  return mapSegmentRow(createdRow);
}

export function updateTranscriptSegment(
  caseId: string,
  segmentId: string,
  text: string,
  db: CaseCueDatabase = getDb()
): TranscriptSegmentDto {
  const caseRow = db.select().from(cases).where(eq(cases.id, caseId)).get();
  if (!caseRow) {
    throw new NotFoundError(`Case "${caseId}" was not found.`);
  }
  if (caseRow.status === "approved") {
    throw new CaseApprovedError();
  }
  if (!caseRow.consented) {
    throw new ConsentRequiredError();
  }

  const existing = db
    .select()
    .from(transcriptSegments)
    .where(eq(transcriptSegments.id, segmentId))
    .get();

  if (!existing || existing.caseId !== caseId) {
    throw new NotFoundError(`Transcript segment "${segmentId}" was not found.`);
  }

  const nowIso = new Date().toISOString();
  const trimmed = text.trim();

  db.transaction((tx) => {
    tx.update(transcriptSegments)
      .set({ text: trimmed, edited: true })
      .where(eq(transcriptSegments.id, segmentId))
      .run();

    tx.update(cases)
      .set({ updatedAt: nowIso })
      .where(eq(cases.id, caseId))
      .run();

    recordAuditEvent(tx as unknown as CaseCueDatabase, {
      caseId,
      action: "transcript_edit",
      summary: `Edited transcript segment #${existing.sequence}`,
      oldValue: existing.text,
      newValue: trimmed,
      actor: caseRow.caseworkerName,
      createdAt: nowIso,
    });
  });

  return mapSegmentRow({ ...existing, text: trimmed, edited: true });
}

export function deleteTranscriptSegment(
  caseId: string,
  segmentId: string,
  db: CaseCueDatabase = getDb()
): boolean {
  const caseRow = db.select().from(cases).where(eq(cases.id, caseId)).get();
  if (!caseRow) {
    return false;
  }
  if (caseRow.status === "approved") {
    throw new CaseApprovedError();
  }

  const existing = db
    .select()
    .from(transcriptSegments)
    .where(eq(transcriptSegments.id, segmentId))
    .get();

  if (!existing || existing.caseId !== caseId) {
    return false;
  }

  const nowIso = new Date().toISOString();

  db.transaction((tx) => {
    tx.delete(transcriptSegments)
      .where(eq(transcriptSegments.id, segmentId))
      .run();
    tx.update(cases)
      .set({ updatedAt: nowIso })
      .where(eq(cases.id, caseId))
      .run();

    recordAuditEvent(tx as unknown as CaseCueDatabase, {
      caseId,
      action: "transcript_delete",
      summary: `Removed transcript segment #${existing.sequence}`,
      oldValue: existing.text,
      actor: caseRow.caseworkerName,
      createdAt: nowIso,
    });
  });

  return true;
}

export function syncCaseFactsFromMerge(
  caseId: string,
  input: {
    mergedFacts: FactDto[];
    auditSummary: string;
    actor: string;
  },
  db: CaseCueDatabase = getDb()
): CaseDetailDto {
  const existingCase = db.select().from(cases).where(eq(cases.id, caseId)).get();
  if (!existingCase) {
    throw new NotFoundError(`Case "${caseId}" was not found.`);
  }
  if (existingCase.status === "approved") {
    throw new CaseApprovedError();
  }

  const nowIso = new Date().toISOString();
  const existingFacts = db
    .select()
    .from(facts)
    .where(eq(facts.caseId, caseId))
    .all();
  const existingById = new Map(existingFacts.map((f) => [f.id, f]));

  db.transaction((tx) => {
    for (const fact of input.mergedFacts) {
      const prev = existingById.get(fact.id);
      if (!prev) {
        tx.insert(facts)
          .values({
            id: fact.id,
            caseId,
            fieldKey: fact.fieldKey,
            valueJson: fact.valueJson,
            displayValue: fact.displayValue,
            sourceSegmentId: fact.sourceSegmentId,
            sourceQuote: fact.sourceQuote,
            confidence: fact.confidence,
            origin: fact.origin,
            evidenceStatus: fact.evidenceStatus,
            verificationBasis: fact.verificationBasis,
            verifiedBy: fact.verifiedBy,
            verifiedAt: fact.verifiedAt,
            conflictGroupId: fact.conflictGroupId,
            resolutionReason: fact.resolutionReason,
            resolvedBy: fact.resolvedBy,
            resolvedAt: fact.resolvedAt,
            active: fact.active,
            createdAt: fact.createdAt,
            updatedAt: fact.updatedAt,
          })
          .run();
      } else if (
        prev.valueJson !== fact.valueJson ||
        prev.displayValue !== fact.displayValue ||
        prev.confidence !== fact.confidence ||
        prev.origin !== fact.origin ||
        prev.evidenceStatus !== fact.evidenceStatus ||
        prev.conflictGroupId !== fact.conflictGroupId ||
        prev.sourceSegmentId !== fact.sourceSegmentId ||
        prev.sourceQuote !== fact.sourceQuote ||
        prev.active !== fact.active
      ) {
        tx.update(facts)
          .set({
            valueJson: fact.valueJson,
            displayValue: fact.displayValue,
            confidence: fact.confidence,
            origin: fact.origin,
            evidenceStatus: fact.evidenceStatus,
            conflictGroupId: fact.conflictGroupId,
            sourceSegmentId: fact.sourceSegmentId,
            sourceQuote: fact.sourceQuote,
            active: fact.active,
            updatedAt: nowIso,
          })
          .where(eq(facts.id, fact.id))
          .run();
      }
    }

    tx.update(cases)
      .set({
        status:
          existingCase.status === "draft" ? "reviewing" : existingCase.status,
        updatedAt: nowIso,
      })
      .where(eq(cases.id, caseId))
      .run();

    recordAuditEvent(tx as unknown as CaseCueDatabase, {
      caseId,
      action: "analyze",
      summary: input.auditSummary,
      actor: input.actor,
      createdAt: nowIso,
    });
  });

  const updated = getCaseById(caseId, db);
  if (!updated) {
    throw new NotFoundError(`Case "${caseId}" was not found after analysis.`);
  }
  return updated;
}

export function editOrCreateCaseFact(
  caseId: string,
  factId: string,
  input: {
    fieldKey?: FieldKey;
    displayValue: string;
  },
  db: CaseCueDatabase = getDb()
): CaseDetailDto {
  const existingCase = db.select().from(cases).where(eq(cases.id, caseId)).get();
  if (!existingCase) {
    throw new NotFoundError(`Case "${caseId}" was not found.`);
  }
  if (existingCase.status === "approved") {
    throw new CaseApprovedError();
  }

  const nowIso = new Date().toISOString();
  const caseFacts = db
    .select()
    .from(facts)
    .where(eq(facts.caseId, caseId))
    .all()
    .map(mapFactRow);

  let targetFieldKey: FieldKey;
  let oldDisplayValue: string | null = null;
  let updatedFactId: string;
  let nextFacts: FactDto[];

  if (factId === "new") {
    if (!input.fieldKey || !isValidFieldKey(input.fieldKey)) {
      throw new ConflictActionError(
        "A valid fieldKey is required when adding a new fact."
      );
    }
    targetFieldKey = input.fieldKey;
    const displayValue = normalizeDisplayValue(
      targetFieldKey,
      input.displayValue
    );
    const valueJson = canonicalizeFactValue(targetFieldKey, displayValue);
    updatedFactId = crypto.randomUUID();

    // Deactivate prior active non-conflicting machine claims on single-value edits?
    // Keep existing active facts if conflict-sensitive and distinct, otherwise replace prior active facts for clean manual override.
    const spec = FIELD_SPEC_MAP[targetFieldKey];
    const filtered = spec.conflictSensitive
      ? caseFacts
      : caseFacts.map((f) =>
          f.active && f.fieldKey === targetFieldKey
            ? { ...f, active: false, updatedAt: nowIso }
            : f
        );

    nextFacts = [
      ...filtered,
      {
        id: updatedFactId,
        caseId,
        fieldKey: targetFieldKey,
        valueJson,
        displayValue,
        sourceSegmentId: null,
        sourceQuote: null,
        confidence: 1,
        origin: "caseworker",
        evidenceStatus: "Claimed",
        verificationBasis: null,
        verifiedBy: null,
        verifiedAt: null,
        conflictGroupId: null,
        resolutionReason: null,
        resolvedBy: null,
        resolvedAt: null,
        active: true,
        createdAt: nowIso,
        updatedAt: nowIso,
      },
    ];
  } else {
    const existingFact = caseFacts.find((f) => f.id === factId);
    if (!existingFact) {
      throw new NotFoundError(`Fact "${factId}" was not found.`);
    }
    targetFieldKey = existingFact.fieldKey as FieldKey;
    oldDisplayValue = existingFact.displayValue;
    updatedFactId = existingFact.id;

    const displayValue = normalizeDisplayValue(
      targetFieldKey,
      input.displayValue
    );
    const valueJson = canonicalizeFactValue(targetFieldKey, displayValue);
    const valueChanged = valueJson !== existingFact.valueJson;

    nextFacts = caseFacts.map((f) =>
      f.id === factId
        ? {
            ...f,
            displayValue,
            valueJson,
            origin: "caseworker",
            confidence: 1,
            evidenceStatus:
              f.evidenceStatus === "Verified" && !valueChanged
                ? "Verified"
                : "Claimed",
            verificationBasis: valueChanged ? null : f.verificationBasis,
            verifiedBy: valueChanged ? null : f.verifiedBy,
            verifiedAt: valueChanged ? null : f.verifiedAt,
            updatedAt: nowIso,
          }
        : f
    );
  }

  const synced = syncFactConflictStatuses(nextFacts);
  const spec = FIELD_SPEC_MAP[targetFieldKey];
  const finalFact = synced.facts.find((f) => f.id === updatedFactId);

  db.transaction((tx) => {
    for (const f of synced.facts) {
      const existsInDb = caseFacts.some((orig) => orig.id === f.id);
      if (!existsInDb) {
        tx.insert(facts)
          .values({
            id: f.id,
            caseId,
            fieldKey: f.fieldKey,
            valueJson: f.valueJson,
            displayValue: f.displayValue,
            sourceSegmentId: f.sourceSegmentId,
            sourceQuote: f.sourceQuote,
            confidence: f.confidence,
            origin: f.origin,
            evidenceStatus: f.evidenceStatus,
            verificationBasis: f.verificationBasis,
            verifiedBy: f.verifiedBy,
            verifiedAt: f.verifiedAt,
            conflictGroupId: f.conflictGroupId,
            resolutionReason: f.resolutionReason,
            resolvedBy: f.resolvedBy,
            resolvedAt: f.resolvedAt,
            active: f.active,
            createdAt: f.createdAt,
            updatedAt: f.updatedAt,
          })
          .run();
      } else {
        tx.update(facts)
          .set({
            displayValue: f.displayValue,
            valueJson: f.valueJson,
            origin: f.origin,
            confidence: f.confidence,
            evidenceStatus: f.evidenceStatus,
            verificationBasis: f.verificationBasis,
            verifiedBy: f.verifiedBy,
            verifiedAt: f.verifiedAt,
            conflictGroupId: f.conflictGroupId,
            active: f.active,
            updatedAt: f.updatedAt,
          })
          .where(eq(facts.id, f.id))
          .run();
      }
    }

    tx.update(cases)
      .set({
        status:
          existingCase.status === "draft" ? "reviewing" : existingCase.status,
        updatedAt: nowIso,
      })
      .where(eq(cases.id, caseId))
      .run();

    recordAuditEvent(tx as unknown as CaseCueDatabase, {
      caseId,
      action: "fact_edit",
      fieldKey: targetFieldKey,
      factId: updatedFactId,
      summary: `${factId === "new" ? "Added" : "Edited"} ${spec.label}: "${
        finalFact?.displayValue ?? input.displayValue
      }"`,
      oldValue: oldDisplayValue,
      newValue: finalFact?.displayValue ?? input.displayValue,
      actor: existingCase.caseworkerName,
      createdAt: nowIso,
    });
  });

  const updated = getCaseById(caseId, db);
  if (!updated) {
    throw new NotFoundError(`Case "${caseId}" was not found after edit.`);
  }
  return updated;
}

export function verifyCaseFact(
  caseId: string,
  factId: string,
  input: {
    basis: string;
    verifiedBy?: string;
  },
  db: CaseCueDatabase = getDb()
): CaseDetailDto {
  const existingCase = db.select().from(cases).where(eq(cases.id, caseId)).get();
  if (!existingCase) {
    throw new NotFoundError(`Case "${caseId}" was not found.`);
  }
  if (existingCase.status === "approved") {
    throw new CaseApprovedError();
  }

  const factRow = db.select().from(facts).where(eq(facts.id, factId)).get();
  if (!factRow || factRow.caseId !== caseId || !factRow.active) {
    throw new NotFoundError(`Active fact "${factId}" was not found.`);
  }

  const caseFacts = db
    .select()
    .from(facts)
    .where(eq(facts.caseId, caseId))
    .all()
    .map(mapFactRow);
  const activeConflicts = detectConflicts(caseFacts);
  const inConflict = activeConflicts.some(
    (c) => c.fieldKey === factRow.fieldKey
  );
  if (factRow.evidenceStatus === "Conflicting" || inConflict) {
    throw new ConflictActionError(
      "Resolve the conflict on this field before verifying a claim."
    );
  }

  const nowIso = new Date().toISOString();
  const actor = input.verifiedBy?.trim() || existingCase.caseworkerName;
  const basis = input.basis.trim();
  const spec = FIELD_SPEC_MAP[factRow.fieldKey as FieldKey];

  db.transaction((tx) => {
    tx.update(facts)
      .set({
        evidenceStatus: "Verified",
        verificationBasis: basis,
        verifiedBy: actor,
        verifiedAt: nowIso,
        updatedAt: nowIso,
      })
      .where(eq(facts.id, factId))
      .run();

    tx.update(cases)
      .set({ updatedAt: nowIso })
      .where(eq(cases.id, caseId))
      .run();

    recordAuditEvent(tx as unknown as CaseCueDatabase, {
      caseId,
      action: "fact_verify",
      fieldKey: factRow.fieldKey,
      factId,
      summary: `Verified ${spec?.label ?? factRow.fieldKey} (${factRow.displayValue})`,
      newValue: factRow.displayValue,
      reason: basis,
      actor,
      createdAt: nowIso,
    });
  });

  const updated = getCaseById(caseId, db);
  if (!updated) {
    throw new NotFoundError(`Case "${caseId}" was not found after verify.`);
  }
  return updated;
}

export function resolveCaseConflict(
  caseId: string,
  conflictId: string,
  input: {
    chosenFactId?: string | null;
    resolvedValue: string;
    reason: string;
    resolvedBy?: string;
  },
  db: CaseCueDatabase = getDb()
): CaseDetailDto {
  const existingCase = db.select().from(cases).where(eq(cases.id, caseId)).get();
  if (!existingCase) {
    throw new NotFoundError(`Case "${caseId}" was not found.`);
  }
  if (existingCase.status === "approved") {
    throw new CaseApprovedError();
  }

  const caseFacts = db
    .select()
    .from(facts)
    .where(eq(facts.caseId, caseId))
    .all()
    .map(mapFactRow);

  const conflicts = detectConflicts(caseFacts);
  const targetConflict = conflicts.find((c) => c.id === conflictId);
  if (!targetConflict) {
    throw new NotFoundError(
      `Open conflict "${conflictId}" was not found on this case.`
    );
  }

  const nowIso = new Date().toISOString();
  const actor = input.resolvedBy?.trim() || existingCase.caseworkerName;
  const reason = input.reason.trim();
  const displayValue = normalizeDisplayValue(
    targetConflict.fieldKey,
    input.resolvedValue
  );
  const valueJson = canonicalizeFactValue(
    targetConflict.fieldKey,
    displayValue
  );

  const chosenMatch = input.chosenFactId
    ? targetConflict.assertions.find((a) => a.id === input.chosenFactId)
    : undefined;

  const competingSummary = targetConflict.assertions
    .map((a) => a.displayValue)
    .join(" vs ");

  const resolvedFactId = chosenMatch?.id ?? crypto.randomUUID();

  db.transaction((tx) => {
    // Deactivate all active facts on this field (including any pre-existing duplicate rows) before setting winner
    tx.update(facts)
      .set({
        active: false,
        resolutionReason: reason,
        resolvedBy: actor,
        resolvedAt: nowIso,
        updatedAt: nowIso,
      })
      .where(
        and(
          eq(facts.caseId, caseId),
          eq(facts.fieldKey, targetConflict.fieldKey),
          eq(facts.active, true)
        )
      )
      .run();

    if (chosenMatch) {
      tx.update(facts)
        .set({
          displayValue,
          valueJson,
          confidence: 1,
          evidenceStatus: "Claimed",
          conflictGroupId: null,
          resolutionReason: reason,
          resolvedBy: actor,
          resolvedAt: nowIso,
          active: true,
          updatedAt: nowIso,
        })
        .where(eq(facts.id, chosenMatch.id))
        .run();
    } else {
      const firstAssertion = targetConflict.assertions[0];
      tx.insert(facts)
        .values({
          id: resolvedFactId,
          caseId,
          fieldKey: targetConflict.fieldKey,
          valueJson,
          displayValue,
          sourceSegmentId: firstAssertion?.sourceSegmentId ?? null,
          sourceQuote: firstAssertion?.sourceQuote ?? null,
          confidence: 1,
          origin: "caseworker",
          evidenceStatus: "Claimed",
          verificationBasis: null,
          verifiedBy: null,
          verifiedAt: null,
          conflictGroupId: null,
          resolutionReason: reason,
          resolvedBy: actor,
          resolvedAt: nowIso,
          active: true,
          createdAt: nowIso,
          updatedAt: nowIso,
        })
        .run();
    }

    tx.update(cases)
      .set({ updatedAt: nowIso })
      .where(eq(cases.id, caseId))
      .run();

    recordAuditEvent(tx as unknown as CaseCueDatabase, {
      caseId,
      action: "conflict_resolve",
      fieldKey: targetConflict.fieldKey,
      factId: resolvedFactId,
      summary: `Resolved ${targetConflict.fieldLabel} conflict (${competingSummary}) -> ${displayValue}`,
      oldValue: competingSummary,
      newValue: displayValue,
      reason,
      actor,
      createdAt: nowIso,
    });
  });

  const updated = getCaseById(caseId, db);
  if (!updated) {
    throw new NotFoundError(
      `Case "${caseId}" was not found after conflict resolution.`
    );
  }
  return updated;
}

export function approveCase(
  caseId: string,
  input: {
    approverName: string;
    confirmed: boolean;
    overrideReason?: string;
  },
  db: CaseCueDatabase = getDb()
): CaseDetailDto {
  const detail = getCaseById(caseId, db);
  if (!detail) {
    throw new NotFoundError(`Case "${caseId}" was not found.`);
  }
  if (detail.status === "approved") {
    throw new CaseApprovedError("Case is already approved.");
  }

  const conflicts = detectConflicts(detail.facts);
  const completeness = computeCompleteness(detail.facts, conflicts);
  const eligibility = evaluateApprovalEligibility({
    consented: detail.consented,
    completeness,
    conflicts,
    approverName: input.approverName,
    overrideReason: input.overrideReason,
    confirmed: input.confirmed,
  });

  if (!eligibility.eligible) {
    throw new ApprovalBlockedError(
      eligibility.blockers[0] || "Case is not eligible for approval.",
      eligibility.blockers
    );
  }

  const nowIso = new Date().toISOString();
  const approver = input.approverName.trim();
  const overrideReason = eligibility.requiresOverride
    ? input.overrideReason?.trim() || null
    : null;

  db.transaction((tx) => {
    tx.update(cases)
      .set({
        status: "approved",
        approvedAt: nowIso,
        approvedBy: approver,
        approvalOverrideReason: overrideReason,
        updatedAt: nowIso,
      })
      .where(eq(cases.id, caseId))
      .run();

    recordAuditEvent(tx as unknown as CaseCueDatabase, {
      caseId,
      action: "approve",
      summary: overrideReason
        ? `Approved intake record with override (${completeness.requiredComplete}/${completeness.requiredTotal} required)`
        : `Approved intake record and locked read-only (${completeness.requiredComplete}/${completeness.requiredTotal} required)`,
      reason: overrideReason,
      actor: approver,
      createdAt: nowIso,
    });
  });

  const updated = getCaseById(caseId, db);
  if (!updated) {
    throw new NotFoundError(`Case "${caseId}" was not found after approval.`);
  }
  return updated;
}

export function reopenCase(
  caseId: string,
  input: {
    reopenedBy?: string;
    reason?: string;
  } = {},
  db: CaseCueDatabase = getDb()
): CaseDetailDto {
  const existingCase = db.select().from(cases).where(eq(cases.id, caseId)).get();
  if (!existingCase) {
    throw new NotFoundError(`Case "${caseId}" was not found.`);
  }
  if (existingCase.status !== "approved") {
    throw new ConflictActionError("Only approved cases can be reopened.");
  }

  const nowIso = new Date().toISOString();
  const actor = input.reopenedBy?.trim() || existingCase.caseworkerName;
  const reason = input.reason?.trim() || null;

  db.transaction((tx) => {
    tx.update(cases)
      .set({
        status: "reviewing",
        approvedAt: null,
        approvedBy: null,
        approvalOverrideReason: null,
        updatedAt: nowIso,
      })
      .where(eq(cases.id, caseId))
      .run();

    recordAuditEvent(tx as unknown as CaseCueDatabase, {
      caseId,
      action: "reopen",
      summary: "Reopened approved case for editing (requires reapproval)",
      reason,
      actor,
      createdAt: nowIso,
    });
  });

  const updated = getCaseById(caseId, db);
  if (!updated) {
    throw new NotFoundError(`Case "${caseId}" was not found after reopen.`);
  }
  return updated;
}

export interface CaseExportPayload {
  exportedAt: string;
  exportVersion: "1.0";
  exportFormat: "json" | "pdf";
  disclaimer: string;
  case: {
    id: string;
    caseNumber: string;
    title: string;
    caseworkerName: string;
    status: CaseStatus;
    language: IntakeLanguage;
    consented: boolean;
    consentedAt: string | null;
    disclosureVersion: string;
    approvedAt: string | null;
    approvedBy: string | null;
    approvedWithException: boolean;
    approvalOverrideReason: string | null;
    createdAt: string;
    updatedAt: string;
  };
  completeness: ReturnType<typeof computeCompleteness>;
  facts: FactDto[];
  segments: TranscriptSegmentDto[];
  auditEvents: AuditEventDto[];
}

export function exportApprovedCase(
  caseId: string,
  options: {
    format?: "json" | "pdf";
    exportedBy?: string;
    recordAudit?: boolean;
  } = {},
  db: CaseCueDatabase = getDb()
): CaseExportPayload {
  const detail = getCaseById(caseId, db);
  if (!detail) {
    throw new NotFoundError(`Case "${caseId}" was not found.`);
  }

  const eligibility = evaluateExportEligibility({
    status: detail.status,
    approvedAt: detail.approvedAt,
    approvedBy: detail.approvedBy,
  });

  if (!eligibility.allowed) {
    throw new ExportBlockedError(eligibility.reason ?? undefined);
  }

  const format = options.format ?? "json";
  const nowIso = new Date().toISOString();
  const actor =
    options.exportedBy?.trim() || detail.approvedBy || detail.caseworkerName;

  if (options.recordAudit !== false) {
    recordAuditEvent(db, {
      caseId,
      action: "export",
      newValue: format,
      summary:
        format === "pdf"
          ? `Printed / exported PDF intake record ${detail.caseNumber}`
          : `Exported JSON intake record ${detail.caseNumber}`,
      actor,
      createdAt: nowIso,
    });
  }

  const refreshed = getCaseById(caseId, db) ?? detail;
  const activeFacts = refreshed.facts.filter((f) => f.active);
  const conflicts = detectConflicts(activeFacts);
  const completeness = computeCompleteness(activeFacts, conflicts);

  return {
    exportedAt: nowIso,
    exportVersion: "1.0",
    exportFormat: format,
    disclaimer:
      "Information in this record reflects worker-reported statements and caseworker documentation. Approval confirms the intake record was reviewed and does not constitute independent verification of all claims or determination of legal merit.",
    case: {
      id: refreshed.id,
      caseNumber: refreshed.caseNumber,
      title: refreshed.title,
      caseworkerName: refreshed.caseworkerName,
      status: refreshed.status,
      language: refreshed.language,
      consented: refreshed.consented,
      consentedAt: refreshed.consentedAt,
      disclosureVersion: refreshed.disclosureVersion,
      approvedAt: refreshed.approvedAt,
      approvedBy: refreshed.approvedBy,
      approvedWithException: Boolean(
        refreshed.approvalOverrideReason?.trim()
      ),
      approvalOverrideReason: refreshed.approvalOverrideReason,
      createdAt: refreshed.createdAt,
      updatedAt: refreshed.updatedAt,
    },
    completeness,
    facts: activeFacts,
    segments: refreshed.segments,
    auditEvents: refreshed.auditEvents,
  };
}
