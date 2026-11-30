import { FactDto, TranscriptSegmentDto } from "@/types/intake";
import { FIELD_SPEC_MAP, FieldKey, FieldTier } from "./fields";
import { CandidateFactInput, groundCandidateBatch } from "./grounding";
import { canonicalizeFactValue } from "./normalizers";

export function getCanonicalFactKey(fact: {
  fieldKey: string;
  valueJson: string;
  displayValue: string;
}): string {
  const key = fact.fieldKey as FieldKey;
  if (fact.displayValue.trim()) {
    return canonicalizeFactValue(key, fact.displayValue);
  }
  return fact.valueJson.trim().toLowerCase().replace(/\s+/g, " ");
}

function assertionPriorityScore(fact: FactDto): number {
  let score = fact.confidence;
  if (fact.evidenceStatus === "Verified") score += 100;
  else if (fact.origin === "caseworker") score += 50;
  return score;
}

export interface ConflictRecord {
  id: string;
  fieldKey: FieldKey;
  fieldLabel: string;
  tier: FieldTier;
  assertions: FactDto[];
  resolved: boolean;
}

export interface MergeFactsResult {
  facts: FactDto[];
  conflicts: ConflictRecord[];
  addedCount: number;
  rejectedCount: number;
  conflictCreatedCount: number;
}

export function detectConflicts(facts: ReadonlyArray<FactDto>): ConflictRecord[] {
  const activeByField = new Map<FieldKey, FactDto[]>();

  for (const fact of facts) {
    if (!fact.active) continue;
    const key = fact.fieldKey as FieldKey;
    const spec = FIELD_SPEC_MAP[key];
    if (!spec || !spec.conflictSensitive) continue;

    const list = activeByField.get(key) ?? [];
    list.push(fact);
    activeByField.set(key, list);
  }

  const conflicts: ConflictRecord[] = [];

  for (const [fieldKey, assertions] of activeByField.entries()) {
    const byCanonicalKey = new Map<string, FactDto>();
    for (const assertion of assertions) {
      const canonicalKey = getCanonicalFactKey(assertion);
      const existing = byCanonicalKey.get(canonicalKey);
      if (
        !existing ||
        assertionPriorityScore(assertion) > assertionPriorityScore(existing)
      ) {
        byCanonicalKey.set(canonicalKey, assertion);
      }
    }

    if (byCanonicalKey.size > 1) {
      const spec = FIELD_SPEC_MAP[fieldKey];
      const conflictId =
        assertions.find((a) => a.conflictGroupId)?.conflictGroupId ??
        `conflict-${fieldKey}`;
      conflicts.push({
        id: conflictId,
        fieldKey,
        fieldLabel: spec.label,
        tier: spec.tier,
        assertions: Array.from(byCanonicalKey.values()),
        resolved: false,
      });
    }
  }

  return conflicts;
}

export function syncFactConflictStatuses(facts: ReadonlyArray<FactDto>): {
  facts: FactDto[];
  conflicts: ConflictRecord[];
} {
  const conflicts = detectConflicts(facts);
  const conflictByField = new Map(conflicts.map((c) => [c.fieldKey, c]));

  const updated = facts.map((fact) => {
    if (!fact.active) return fact;
    const conflict = conflictByField.get(fact.fieldKey as FieldKey);
    if (conflict) {
      return {
        ...fact,
        evidenceStatus: "Conflicting" as const,
        conflictGroupId: conflict.id,
      };
    }

    // If a fact was previously Conflicting but competing claim was deactivated/resolved
    if (fact.evidenceStatus === "Conflicting") {
      return {
        ...fact,
        evidenceStatus:
          fact.confidence < 0.6 ? ("Unclear" as const) : ("Claimed" as const),
        conflictGroupId: null,
      };
    }

    return fact;
  });

  return { facts: updated, conflicts: detectConflicts(updated) };
}

export function mergeCandidateFacts(
  existingFacts: ReadonlyArray<FactDto>,
  candidates: ReadonlyArray<CandidateFactInput>,
  segments: ReadonlyArray<TranscriptSegmentDto>,
  caseId: string,
  nowIso: string = new Date().toISOString(),
  options?: { targetFieldKey?: FieldKey }
): MergeFactsResult {
  const { grounded, rejected } = groundCandidateBatch(candidates, segments);
  const nextFacts: FactDto[] = existingFacts.map((f) => ({ ...f }));
  let addedCount = 0;

  // Collapse any legacy active duplicates that share the same fieldKey + canonical value
  const primaryByFieldAndCanonical = new Map<string, FactDto>();
  for (const fact of nextFacts) {
    if (!fact.active) continue;
    const canonicalKey = getCanonicalFactKey(fact);
    fact.valueJson = canonicalKey;
    const dedupeKey = `${fact.fieldKey}::${canonicalKey}`;
    const existing = primaryByFieldAndCanonical.get(dedupeKey);
    if (!existing) {
      primaryByFieldAndCanonical.set(dedupeKey, fact);
      continue;
    }

    if (assertionPriorityScore(fact) > assertionPriorityScore(existing)) {
      if (!fact.sourceSegmentId && existing.sourceSegmentId) {
        fact.sourceSegmentId = existing.sourceSegmentId;
        fact.sourceQuote = existing.sourceQuote;
      }
      existing.active = false;
      existing.updatedAt = nowIso;
      primaryByFieldAndCanonical.set(dedupeKey, fact);
    } else {
      if (!existing.sourceSegmentId && fact.sourceSegmentId) {
        existing.sourceSegmentId = fact.sourceSegmentId;
        existing.sourceQuote = fact.sourceQuote;
      }
      fact.active = false;
      fact.updatedAt = nowIso;
    }
  }

  for (const candidate of grounded) {
    const activeForField = nextFacts.filter(
      (f) => f.active && f.fieldKey === candidate.fieldKey
    );

    const exactMatch = activeForField.find(
      (f) => getCanonicalFactKey(f) === candidate.valueJson
    );
    if (exactMatch) {
      // Backfill missing source quote or upgrade unclear machine confidence on confirmation
      const canUpgradeExact =
        exactMatch.evidenceStatus !== "Verified" &&
        exactMatch.evidenceStatus !== "Conflicting" &&
        exactMatch.origin !== "caseworker" &&
        candidate.confidence > exactMatch.confidence;

      if (!exactMatch.sourceSegmentId && candidate.sourceSegmentId) {
        exactMatch.sourceSegmentId = candidate.sourceSegmentId;
        exactMatch.sourceQuote = candidate.sourceQuote;
        exactMatch.updatedAt = nowIso;
      }

      if (canUpgradeExact) {
        exactMatch.confidence = candidate.confidence;
        exactMatch.origin = candidate.origin;
        if (exactMatch.evidenceStatus === "Unclear" && candidate.evidenceStatus === "Claimed") {
          exactMatch.evidenceStatus = "Claimed";
        }
        exactMatch.updatedAt = nowIso;
      }
      continue;
    }

    const spec = FIELD_SPEC_MAP[candidate.fieldKey];

    // Never auto-overwrite an explicitly verified or caseworker-resolved fact on non-conflict fields
    const hasProtectedFact = activeForField.some(
      (f) => f.evidenceStatus === "Verified" || f.origin === "caseworker"
    );
    if (hasProtectedFact && !spec.conflictSensitive) {
      continue;
    }

    // For non-conflict-sensitive fields with an older machine-extracted claim:
    // allow upgrading existing unclear/low-confidence (< 0.75) facts when answering a targeted
    // follow-up or when a strictly higher-confidence (>= 0.75) grounded extraction arrives.
    if (activeForField.length > 0 && !spec.conflictSensitive) {
      const maxExistingConfidence = Math.max(
        ...activeForField.map((f) => f.confidence)
      );
      const isUnclearOrLowConfidence = activeForField.every(
        (f) => f.evidenceStatus === "Unclear" || f.confidence < 0.75
      );
      const isTargetedClarification =
        options?.targetFieldKey === candidate.fieldKey &&
        candidate.confidence >= maxExistingConfidence;
      const isStrongerUpgrade =
        candidate.fieldKey !== "complaint_description" &&
        candidate.confidence >= 0.75 &&
        candidate.confidence > maxExistingConfidence;

      if (!isUnclearOrLowConfidence || (!isTargetedClarification && !isStrongerUpgrade)) {
        continue;
      }

      const [primary, ...extras] = activeForField;
      for (const extra of extras) {
        extra.active = false;
        extra.updatedAt = nowIso;
      }
      primary.valueJson = candidate.valueJson;
      primary.displayValue = candidate.displayValue;
      primary.sourceSegmentId = candidate.sourceSegmentId;
      primary.sourceQuote = candidate.sourceQuote;
      primary.confidence = candidate.confidence;
      primary.origin = candidate.origin;
      primary.evidenceStatus = candidate.evidenceStatus;
      primary.updatedAt = nowIso;
      addedCount += 1;
      continue;
    }

    const newFact: FactDto = {
      id: globalThis.crypto.randomUUID(),
      caseId,
      fieldKey: candidate.fieldKey,
      valueJson: candidate.valueJson,
      displayValue: candidate.displayValue,
      sourceSegmentId: candidate.sourceSegmentId,
      sourceQuote: candidate.sourceQuote,
      confidence: candidate.confidence,
      origin: candidate.origin,
      evidenceStatus: candidate.evidenceStatus,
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
    };

    nextFacts.push(newFact);
    addedCount += 1;
  }

  const synced = syncFactConflictStatuses(nextFacts);
  const prevConflictCount = detectConflicts(existingFacts).length;

  return {
    facts: synced.facts,
    conflicts: synced.conflicts,
    addedCount,
    rejectedCount: rejected.length,
    conflictCreatedCount: Math.max(
      0,
      synced.conflicts.length - prevConflictCount
    ),
  };
}
