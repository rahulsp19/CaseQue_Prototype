import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { POST as analyzeRoute } from "@/app/api/cases/[id]/analyze/route";
import { GET as getCaseRoute } from "@/app/api/cases/[id]/route";
import { getDb } from "@/db";
import {
  addTranscriptSegment,
  createCase,
  updateCase,
} from "@/db/intake-repository";
import { cases } from "@/db/schema";
import {
  LlmProviderError,
  setLlmProviderForTest,
} from "@/lib/providers/llm";

let tempDir = "";

beforeEach(() => {
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "casecue-analyze-route-"));
  process.env.CASEQUE_DB_PATH = path.join(tempDir, "analyze-test.db");
  setLlmProviderForTest(null);
});

afterEach(() => {
  setLlmProviderForTest(null);
  delete process.env.CASEQUE_DB_PATH;
  const g = globalThis as unknown as {
    __casecueDbHandle?: { sqlite: { close: () => void } };
    __casecueDbPath?: string;
  };
  g.__casecueDbHandle?.sqlite.close();
  g.__casecueDbHandle = undefined;
  g.__casecueDbPath = undefined;

  if (tempDir && fs.existsSync(tempDir)) {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

describe("POST /api/cases/[id]/analyze", () => {
  it("enforces consent, approved lock, and non-empty transcript guards", async () => {
    const db = getDb();
    const created = createCase({ title: "Analyze Guard Test" }, db);

    const noConsent = await analyzeRoute(
      new Request(`http://localhost/api/cases/${created.id}/analyze`, {
        method: "POST",
      }),
      { params: Promise.resolve({ id: created.id }) }
    );
    expect(noConsent.status).toBe(403);

    updateCase(created.id, { consented: true }, db);

    const noSegments = await analyzeRoute(
      new Request(`http://localhost/api/cases/${created.id}/analyze`, {
        method: "POST",
      }),
      { params: Promise.resolve({ id: created.id }) }
    );
    expect(noSegments.status).toBe(400);

    db.update(cases)
      .set({ status: "approved", approvedBy: "Supervisor" })
      .where(eq(cases.id, created.id))
      .run();

    const approvedRes = await analyzeRoute(
      new Request(`http://localhost/api/cases/${created.id}/analyze`, {
        method: "POST",
      }),
      { params: Promise.resolve({ id: created.id }) }
    );
    expect(approvedRes.status).toBe(409);
  });

  it("persists grounded LLM facts and skips ungrounded hallucinations", async () => {
    const db = getDb();
    const created = createCase({ title: "LLM Grounding Route Test" }, db);
    updateCase(created.id, { consented: true }, db);
    const seg = addTranscriptSegment(
      created.id,
      {
        speaker: "caller",
        languageCode: "hi-IN",
        text: "मेरा नाम Raju Verma है, Contractor Anil Yadav ने ₹15,000 बोला था।",
      },
      db
    );

    setLlmProviderForTest({
      name: "gemini",
      model: "gemini-2.5-flash",
      isConfigured: () => true,
      async extract() {
        return {
          mode: "llm",
          provider: "gemini",
          model: "gemini-2.5-flash",
          candidates: [
            {
              fieldKey: "worker_name",
              displayValue: "Raju Verma",
              sourceSegmentId: seg.id,
              sourceQuote: "मेरा नाम Raju Verma है",
              confidence: 0.96,
              origin: "llm",
            },
            {
              // Ungrounded hallucination must be filtered by deterministic grounding
              fieldKey: "witnesses",
              displayValue: "Imaginary Witness",
              sourceSegmentId: seg.id,
              sourceQuote: "Imaginary Witness saw everything",
              confidence: 0.99,
              origin: "llm",
            },
          ],
        };
      },
    });

    const res = await analyzeRoute(
      new Request(`http://localhost/api/cases/${created.id}/analyze`, {
        method: "POST",
      }),
      { params: Promise.resolve({ id: created.id }) }
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      analysis: {
        mode: string;
        addedCount: number;
        rejectedCount: number;
        fallbackUsed: boolean;
      };
      case: {
        facts: Array<{ fieldKey: string; displayValue: string; evidenceStatus: string }>;
      };
    };

    expect(body.analysis.mode).toBe("llm");
    expect(body.analysis.fallbackUsed).toBe(false);
    expect(body.analysis.addedCount).toBe(1);
    expect(body.analysis.rejectedCount).toBe(1);
    expect(body.case.facts).toHaveLength(1);
    expect(body.case.facts[0]).toMatchObject({
      fieldKey: "worker_name",
      displayValue: "Raju Verma",
      evidenceStatus: "Claimed",
    });
  });

  it("falls back safely to rule-based extractor when LLM fails or returns only ungrounded facts", async () => {
    const db = getDb();
    const created = createCase({ title: "LLM Fallback Safety Test" }, db);
    updateCase(created.id, { consented: true }, db);
    addTranscriptSegment(
      created.id,
      {
        speaker: "caller",
        languageCode: "hi-IN",
        text: "मेरा नाम Raju Verma है, Contractor Anil Yadav ने ₹15,000 बोला था।",
      },
      db
    );

    // Case A: LLM throws timeout/provider error
    setLlmProviderForTest({
      name: "gemini",
      model: "gemini-2.5-flash",
      isConfigured: () => true,
      async extract() {
        throw new LlmProviderError("TIMEOUT", "Gemini timed out", true);
      },
    });

    const fallbackRes = await analyzeRoute(
      new Request(`http://localhost/api/cases/${created.id}/analyze`, {
        method: "POST",
      }),
      { params: Promise.resolve({ id: created.id }) }
    );
    expect(fallbackRes.status).toBe(200);
    const fallbackJson = (await fallbackRes.json()) as {
      analysis: { mode: string; fallbackUsed: boolean; addedCount: number };
    };
    expect(fallbackJson.analysis.mode).toBe("rule-fallback");
    expect(fallbackJson.analysis.fallbackUsed).toBe(true);
    expect(fallbackJson.analysis.addedCount).toBeGreaterThanOrEqual(3);

    // Case B: LLM returns ONLY hallucinated/ungrounded facts on a fresh case
    const created2 = createCase({ title: "Ungrounded Fallback Test" }, db);
    updateCase(created2.id, { consented: true }, db);
    const seg2 = addTranscriptSegment(
      created2.id,
      {
        speaker: "caller",
        languageCode: "hi-IN",
        text: "मेरा नाम Kavita Devi है, Contractor Sunita Malhotra ने ₹10,000 बोला था।",
      },
      db
    );

    setLlmProviderForTest({
      name: "gemini",
      model: "gemini-2.5-flash",
      isConfigured: () => true,
      async extract() {
        return {
          mode: "llm",
          provider: "gemini",
          model: "gemini-2.5-flash",
          candidates: [
            {
              fieldKey: "worker_name",
              displayValue: "Hallucinated Person",
              sourceSegmentId: seg2.id,
              sourceQuote: "Nonexistent quote",
              origin: "llm",
            },
          ],
        };
      },
    });

    const ungroundedRes = await analyzeRoute(
      new Request(`http://localhost/api/cases/${created2.id}/analyze`, {
        method: "POST",
      }),
      { params: Promise.resolve({ id: created2.id }) }
    );
    expect(ungroundedRes.status).toBe(200);
    const ungroundedJson = (await ungroundedRes.json()) as {
      analysis: { mode: string; fallbackUsed: boolean; addedCount: number };
    };
    expect(ungroundedJson.analysis.mode).toBe("rule-fallback");
    expect(ungroundedJson.analysis.fallbackUsed).toBe(true);
    expect(ungroundedJson.analysis.addedCount).toBeGreaterThanOrEqual(2);

    // Persisted in SQLite
    const getRes = await getCaseRoute(
      new Request(`http://localhost/api/cases/${created2.id}`),
      { params: Promise.resolve({ id: created2.id }) }
    );
    const caseData = (await getRes.json()) as {
      case: { facts: Array<{ fieldKey: string }>; auditEvents: Array<{ action: string }> };
    };
    expect(caseData.case.facts.length).toBeGreaterThanOrEqual(2);
    expect(caseData.case.auditEvents.map((a) => a.action)).toContain("analyze");
  });

  it("persists upgraded unclear facts and targeted bare follow-up answers into SQLite", async () => {
    const db = getDb();
    const created = createCase({ title: "Follow-up Persistence Test" }, db);
    updateCase(created.id, { consented: true }, db);

    // Seed an unclear complaint segment first (confidence 0.52)
    addTranscriptSegment(
      created.id,
      {
        speaker: "caller",
        languageCode: "en-IN",
        text: "Worked last month, unpaid wages issue.",
        confidence: 0.52,
      },
      db
    );

    const firstAnalyze = await analyzeRoute(
      new Request(`http://localhost/api/cases/${created.id}/analyze`, {
        method: "POST",
      }),
      { params: Promise.resolve({ id: created.id }) }
    );
    expect(firstAnalyze.status).toBe(200);

    // Answer P3 complaint clarification explicitly
    addTranscriptSegment(
      created.id,
      {
        speaker: "caller",
        languageCode: "en-IN",
        text: "Contractor refused to pay two weeks salary and threatened to fire me.",
        confidence: 0.9,
      },
      db
    );

    const clarifyRes = await analyzeRoute(
      new Request(`http://localhost/api/cases/${created.id}/analyze`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ targetFieldKey: "complaint_description" }),
      }),
      { params: Promise.resolve({ id: created.id }) }
    );
    expect(clarifyRes.status).toBe(200);

    // Answer contractor_contact with a bare phone number
    addTranscriptSegment(
      created.id,
      {
        speaker: "caller",
        languageCode: "en-IN",
        text: "98765 43210",
        confidence: 0.9,
      },
      db
    );

    const phoneRes = await analyzeRoute(
      new Request(`http://localhost/api/cases/${created.id}/analyze`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ targetFieldKey: "contractor_contact" }),
      }),
      { params: Promise.resolve({ id: created.id }) }
    );
    expect(phoneRes.status).toBe(200);

    // Answer work_start_date with Month YYYY
    addTranscriptSegment(
      created.id,
      {
        speaker: "caller",
        languageCode: "en-IN",
        text: "August 2026",
        confidence: 0.9,
      },
      db
    );

    const dateRes = await analyzeRoute(
      new Request(`http://localhost/api/cases/${created.id}/analyze`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ targetFieldKey: "work_start_date" }),
      }),
      { params: Promise.resolve({ id: created.id }) }
    );
    expect(dateRes.status).toBe(200);

    const getRes = await getCaseRoute(
      new Request(`http://localhost/api/cases/${created.id}`),
      { params: Promise.resolve({ id: created.id }) }
    );
    const persisted = (await getRes.json()) as {
      case: {
        facts: Array<{
          fieldKey: string;
          displayValue: string;
          evidenceStatus: string;
          confidence: number;
          active: boolean;
        }>;
      };
    };

    const activeFacts = persisted.case.facts.filter((f) => f.active);
    const complaint = activeFacts.find((f) => f.fieldKey === "complaint_description");
    expect(complaint?.displayValue).toBe(
      "Contractor refused to pay two weeks salary and threatened to fire me."
    );
    expect(complaint?.evidenceStatus).toBe("Claimed");
    expect(complaint?.confidence).toBeGreaterThanOrEqual(0.75);

    const contractorPhone = activeFacts.find(
      (f) => f.fieldKey === "contractor_contact"
    );
    expect(contractorPhone?.displayValue).toBe("98765 43210");

    const startDate = activeFacts.find((f) => f.fieldKey === "work_start_date");
    expect(startDate?.displayValue).toBe("August 2026");
  });
});
