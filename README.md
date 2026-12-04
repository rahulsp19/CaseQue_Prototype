<p align="center">
  <img src="public/casecue-logo-full.png" alt="CaseCue — Voice-First Case Intake Copilot" width="320" />
</p>

<h1 align="center">CaseCue</h1>

<p align="center">
  <strong>Every conversation. Every detail. Every next step.</strong>
</p>

<p align="center">
  Voice-first, AI-assisted case intake copilot for Indian helpline operators, labour-rights caseworkers, and legal-aid teams.
</p>

<p align="center">
  <img src="https://img.shields.io/badge/Next.js-15-black?style=flat-square" alt="Next.js 15" />
  <img src="https://img.shields.io/badge/React-19-149eca?style=flat-square" alt="React 19" />
  <img src="https://img.shields.io/badge/TypeScript-5.8-3178c6?style=flat-square" alt="TypeScript 5.8" />
  <img src="https://img.shields.io/badge/SQLite-Drizzle_ORM-0f766e?style=flat-square" alt="SQLite + Drizzle ORM" />
  <img src="https://img.shields.io/badge/Status-Hackathon_Prototype-d97706?style=flat-square" alt="Hackathon Prototype" />
</p>

---

**CaseCue** helps frontline intake teams document multilingual worker complaints—such as unpaid wages, sudden termination, and contractor disputes—into structured, source-attributed, human-reviewable case records.

CaseCue **assists caseworkers; it does not replace them**. Speech-to-text and LLM extraction only propose draft transcripts and candidate facts. Completeness scoring, conflict detection, evidence tracking, and approval gates are enforced deterministically, and human caseworkers verify every record before sign-off.

---

## Table of Contents

- [Product Demonstration](#product-demonstration)
- [The Problem](#the-problem)
- [How CaseCue Works](#how-casecue-works)
- [Key Features](#key-features)
- [Architecture](#architecture)
- [Technology Stack](#technology-stack)
- [Project Structure](#project-structure)
- [Getting Started](#getting-started)
- [Environment Variables](#environment-variables)
- [Docker Deployment](#docker-deployment)
- [Demo Walkthrough](#demo-walkthrough)
- [API Endpoints](#api-endpoints)
- [Safety, Privacy, and Limitations](#safety-privacy-and-limitations)
- [Testing](#testing)
- [Current Limitations and Future Improvements](#current-limitations-and-future-improvements)
- [Hackathon Context and Credits](#hackathon-context-and-credits)

---

## Product Demonstration

> **Note for Maintainers:** Repository screenshot files have not been committed under `docs/` yet. Capture the screens below from the running application and add the files under a relative path such as `docs/screenshots/` before hackathon submission.

- **Main Casework Queue (`/`)** — _Placeholder: Add `docs/screenshots/case-queue.png` showing case status filters (`Needs follow-up`, `Ready for review`, `Approved`), search, completeness progress, and next recommended actions._
- **Intake Workspace (`/cases/[id]` — Intake Tab)** — _Placeholder: Add `docs/screenshots/intake-workspace.png` showing verbal consent gate, voice recorder bar, original-script timeline, and contextual next-question sidebar._
- **Case Details & Conflicts / Review & Approval (`/cases/[id]?tab=details` & `?tab=review`)** — _Placeholder: Add `docs/screenshots/details-and-review.png` showing grouped 19-field claims (`Claimed` / `Verified` / `Unclear` / `Conflicting`), side-by-side conflict resolution, approval checklist, and audit log._
- **Exported Printable / PDF Report** — _Placeholder: Add `docs/screenshots/export-report.png` showing the print-formatted report (`PrintableCaseReport`) with evidence status badges, source quotes, and audit summary._
- **Demo Video** — `[Add Demo Video URL Here]` _(Placeholder for walkthrough recording link)_

---

## The Problem

Frontline labour-rights helplines and legal-aid clinics take intake primarily over phone calls and in-person interviews:

- **Multilingual, code-mixed speech:** Workers commonly speak Telugu, Hindi, Tamil, English, or mixed phrases (e.g., `"pandrah hazaar"`, `"Mesthri Venkat Rao కింద"`), making English-only notes unreliable.
- **High cognitive load:** Operators must listen empathetically while trying not to miss dates, contractor identities, wage terms, or payments already received.
- **Repeated follow-ups:** Missing details often go unnoticed until later review, forcing callbacks that delay assistance.
- **Preserving contradictions:** Workers or contractors sometimes state conflicting figures across turns (e.g., `₹15,000` vs `₹12,000`). Silently overwriting one number destroys evidentiary traceability.
- **Audit and prep overhead:** Turning raw call notes into a structured record that clearly separates worker claims from verified facts takes significant caseworker time.

Generic transcription apps only produce flat text. **CaseCue** goes beyond transcription by pairing original-script dialogue with deterministic completeness checks, evidence status (`Claimed` vs `Verified` vs `Unclear` vs `Conflicting`), verbatim source quote links, prioritized follow-up questions, conflict resolution logs, and approval-gated exports.

---

## How CaseCue Works

1. **Create a Case:** The caseworker creates an intake case with primary language selection (`Auto-detect`, `Telugu + English`, `Hindi + English`, `Tamil + English`, or `English`).
2. **Record Caller Consent:** Audio recording, manual transcript capture, and AI fact extraction remain blocked on both client and server until verbal caller consent is confirmed (`v1.0-intake-consent`).
3. **Capture Statements (Voice or Manual):** During the call or interview, the caseworker records up to 3 minutes per segment using the browser microphone or types statements manually (`Caller / Worker` or `Caseworker`).
4. **Transcribe Speech (Optional Server STT):** When `SARVAM_API_KEY` is configured, recordings (`<= 30s` via REST or `> 30s` up to `3m` via Sarvam Batch API / client WAV chunking) are transcribed in `transcribe` or `codemix` mode using Sarvam `saaras:v4`.
5. **Review, Edit, and Save Transcript:** The caseworker previews audio playback, edits transcription errors if needed, and saves the chronological segment to SQLite while preserving `originalText`.
6. **Extract Candidate Facts:** AI extraction (Gemini `gemini-2.5-flash` or OpenAI `gpt-4o-mini` when configured) or the deterministic rule extractor proposes structured candidate facts across 19 intake fields—strictly grounded to verbatim quotes in `src/core/grounding.ts`.
7. **Deterministic Completeness & Conflict Detection:** Pure domain rules (`src/core/`) compute weighted completeness (7 Required, 10 Important, 2 Optional fields) and flag differing values on conflict-sensitive fields rather than overwriting them.
8. **Prioritized Follow-Up Questions:** CaseCue surfaces up to 3 next questions strictly ranked (`P1` Required conflicts -> `P2` Missing required -> `P3` Unclear required -> `P4` Important conflicts -> `P5` Missing/unclear important), with English, Hindi, Telugu, and Tamil prompts plus transcript tracking (`Asked` vs unasked).
9. **Ask & Capture Targeted Answers:** Caseworkers can log prompts directly to the transcript (`Log Prompt` / `Ask`), reply via voice (`Answer via Voice`), or enter answers inline (`Type Answer & Re-analyze`), passing the target field context so short or unclear answers update SQLite cleanly.
10. **Verify & Resolve Conflicts:** In **Case Details**, caseworkers edit facts inline, mark individual claims `Verified` with a required written basis, and resolve competing claims with a written resolution reason while keeping audit history.
11. **Review & Approve:** In **Review & Approval**, an approval checklist enforces consent, approver name, confirmation, and—if required fields are missing or conflicts remain—a written override reason (`>= 5` characters). Approval locks the case as read-only (`status = "approved"`).
12. **Audit-Logged Export or Reopen:** Approved cases export as JSON (`POST` or side-effect-free `GET /api/cases/[id]/export`) or Print / Save PDF (`window.print()`). Recording both actions logs an `export` audit event. Reopening unlocks editing and immediately revokes export eligibility until re-approved.

![CaseCue End-to-End Intake Workflow](docs/diagrams/casecue-workflow.png)

---

## Key Features

- **Voice-First Intake Bar:** Record (`<= 3 min`), pause/resume, inspect duration/strategy (`<= 30s` REST vs batch/chunked fallback), replay audio in memory, and edit transcripts before saving (`src/components/intake/VoiceRecorderBar.tsx`).
- **Multilingual Speech-to-Text (`saaras:v4`):** Supports `Auto-detect`, `English (en-IN)`, `Hindi (hi-IN)`, `Telugu (te-IN)`, and `Tamil (ta-IN)` in `transcribe` or `codemix` mode (`src/lib/providers/stt/sarvam-provider.ts`).
- **Original-Script Preservation:** Stores verbatim caller text (`originalText`), editable `text`, optional `englishTranslation`, script typography (`Noto Sans Devanagari`, `Noto Sans Telugu`, `Noto Sans Tamil`), and unclear-token markers.
- **Manual Transcript Fallback:** Full manual entry, speaker role selection (`caller` / `caseworker`), inline segment editing, and segment deletion—functional with zero external API keys.
- **Structured Fact Extraction & Grounding:** Extracts 19 labour-intake fields across 4 categories (`Worker Details`, `Employment Details`, `Wages & Payments`, `Complaint & Evidence`) and rejects hallucinated/ungrounded LLM quotes in `src/core/grounding.ts`.
- **Deterministic Completeness Scoring:** Evaluates weighted coverage (`weight = 3` required, `2` important, `1` optional) and classifies every field as `Missing`, `Unclear`, `Needs confirmation`, `Conflicting`, or `Complete`.
- **Non-Destructive Conflict Detection & Resolution:** Preserves all competing values on 11 conflict-sensitive fields (`worker_location`, `employer_contractor`, `work_start_date`, `promised_wage`, etc.) until a caseworker chooses or enters a confirmed value with a written resolution reason.
- **Context-Aware Follow-Up Prompts:** Ranks follow-up questions across `P1`–`P5`, provides pre-translated prompts (`english`, `hindi`, `telugu`, `tamil`), tracks whether a prompt was already logged by the caseworker, and routes `targetFieldKey` so concise replies resolve missing or unclear fields cleanly.
- **Claimed vs. Verified Evidence Semantics:** Clearly distinguishes worker-reported `Claimed` values from `Verified` facts backed by a mandatory written `verificationBasis` (`e.g., "Checked UPI screenshot"`).
- **Server-Enforced Consent Gate:** API routes (`/segments`, `/transcribe`, `/analyze`) reject writes with HTTP `403` unless `consented = true`.
- **Immutable Audit Trail:** Logs timestamped events in `audit_events` for `create`, `consent`, `segment_add`, `segment_edit`, `segment_delete`, `analyze`, `fact_edit`, `fact_verify`, `conflict_resolve`, `approve`, `reopen`, and `export`.
- **Approval Locking & Reopen Workflow:** Approving locks edits/deletions (`HTTP 409`); reopening returns the case to editable status (`draft`/`reviewing`) and revokes export until re-approved.
- **Server-Gated Export (JSON & Printable/PDF):** Both `POST /api/cases/[id]/export` and side-effect-free `GET /api/cases/[id]/export` block unapproved or reopened cases (`HTTP 403`). Downloadable JSON includes structured metadata, completeness, conflict history, facts, segments, and audit events; Print / Save PDF renders `PrintableCaseReport` via browser print stylesheets with an audit log recorded beforehand.
- **Local SQLite Persistence & Demo Seeding:** Uses `better-sqlite3` (WAL mode + foreign keys) with idempotent seeding of 3 synthetic demo cases.

---

## Architecture

CaseCue follows a **monolithic Next.js App Router + local SQLite** architecture with a strict separation between **AI/STT suggestions** and **deterministic domain enforcement**:

![CaseCue System Architecture and Trust Boundaries](docs/diagrams/casecue-architecture.png)

### Trust Boundaries & Separation of Concerns

| Component | Responsibility | Trust Level |
| :--- | :--- | :--- |
| **Speech-to-Text (`sarvam-provider.ts`)** | Produces draft transcript text from browser audio | Unverified speech-to-text output; editable before saving |
| **LLM Extraction (`real-provider.ts` / `rule-extractor.ts`)** | Proposes `{ fieldKey, displayValue, sourceSegmentId, sourceQuote }` | Advisory candidate facts only |
| **Grounding & Normalizers (`src/core/grounding.ts`, `normalizers.ts`)** | Verifies every machine candidate has a verbatim quote in a stored segment and normalizes Indian amounts (`"pandrah hazaar"` -> `₹15,000`), dates, and phone numbers | Deterministic rejection of ungrounded candidates |
| **Domain Engine (`src/core/completeness.ts`, `merging.ts`, `followups.ts`, `gates.ts`)** | Computes completeness, preserves conflicts, ranks P1–P5 follow-ups, and enforces consent/approval/export rules | Deterministic & unit-tested |
| **Human Caseworker (`UI + API`)** | Records consent, edits transcripts, verifies facts with written basis, resolves conflicts with written reason, and approves/reopens records | Authoritative human sign-off |

---

## Technology Stack

| Layer | Technology | Purpose |
| :--- | :--- | :--- |
| **Frontend** | Next.js 15 (`^15.2.3`), React 19 (`^19.0.0`), Tailwind CSS v4 (`^4.0.14`), Lucide Icons (`lucide-react`) | App Router pages, 3-tab intake workspace, printable report, light/dark UI |
| **Language** | TypeScript (`^5.8.2`, strict mode) | Shared domain logic, UI, and API type safety |
| **Backend API** | Next.js Route Handlers (`src/app/api/**`) | Server-side consent, STT proxy, fact analysis, approval, export, health, seeding |
| **Database** | SQLite via `better-sqlite3` (`^13.2.0`) | Zero-setup local relational persistence in WAL mode |
| **ORM & Migrations** | Drizzle ORM (`^0.45.4`) & Drizzle Kit (`^0.31.11`) | Schema definitions (`src/db/schema.ts`), queries, and SQLite migrations (`drizzle/`) |
| **Validation** | Zod (`^3.24.2`) | Request payload validation and LLM JSON schema enforcement |
| **Speech-to-Text** | Sarvam AI `saaras:v4` REST & Batch Job API (`src/lib/providers/stt/`) | Multilingual Indian speech transcription (`transcribe` & `codemix`) |
| **LLM Extraction** | Google Gemini (`gemini-2.5-flash`) / OpenAI (`gpt-4o-mini`) + deterministic rule fallback (`src/lib/providers/llm/`) | Structured candidate extraction with automatic rule-based fallback |
| **Testing** | Vitest (`^5.1.2`), Playwright (`^1.65.1`), ESLint (`^9.39.5`) | Unit, route integration, and Chromium E2E testing |
| **Deployment** | Docker (`node:22-slim`), Docker Compose | Reproducible containerized build with persistent `/app/data` SQLite volume |

---

## Project Structure

![CaseCue Repository and Module Structure](docs/diagrams/casecue-project-structure.png)

---

## Getting Started

### Prerequisites

- **Node.js:** v20+ or v22+ recommended (`Dockerfile` uses `node:22-slim`; verified locally on Node `v24.22.1`)
- **npm:** Included with Node.js (with native C++ build toolchain if `better-sqlite3` needs source compilation on your OS)
- **Docker & Docker Compose** _(optional, for containerized deployment)_

### Local Installation & Setup

1. **Clone the repository and enter the project directory:**

   ```bash
   git clone https://github.com/pranav-pachn/CaseQue_Prototype.git
   cd CaseQue_Prototype
   ```

2. **Install dependencies:**

   ```bash
   npm install
   ```

3. **Configure environment variables:**

   ```bash
   cp .env.example .env
   ```

   _Note: On Windows PowerShell, use `Copy-Item .env.example .env`. You can leave `SARVAM_API_KEY`, `GEMINI_API_KEY`, and `OPENAI_API_KEY` blank to run locally with manual transcript entry and deterministic rule extraction._

4. **Initialize the SQLite schema and seed demo data:**

   The application auto-creates SQLite tables in `CASEQUE_DB_PATH` (`./data/casecue.db`) on first access, or you can push the Drizzle schema explicitly and run the idempotent demo seeder:

   ```bash
   npm run db:push
   npm run db:seed
   ```

   You can also seed demo cases directly from the UI via the **Load Demo Cases** button (`POST /api/seed`).

5. **Start the development server:**

   ```bash
   npm run dev
   ```

   Open **`http://localhost:3000`** in your browser.

---

## Environment Variables

All variables are read **server-side only** (none are exposed via `NEXT_PUBLIC_*`). See [`.env.example`](.env.example).

| Variable | Required? | Description | Default / Example |
| :--- | :--- | :--- | :--- |
| `CASEQUE_DB_PATH` | Optional | Path to the SQLite database file (`:memory:` supported for tests) | `./data/casecue.db` (Docker: `/app/data/casecue.db`) |
| `CASEQUE_AUTO_SEED` | Optional | When `"true"`, runs the idempotent demo case seeder on Docker container startup | `true` in `.env.example` & `docker-compose.yml` |
| `CASEQUE_PORT` | Optional | Host port mapped to container port `3000` by Docker Compose | `3000` |
| `SARVAM_API_KEY` | Optional | Sarvam AI API subscription key (`saaras:v4`) for server-side voice transcription | _(empty)_ |
| `LLM_PROVIDER` | Optional | Explicitly select `"gemini"`, `"openai"`, or `"mock"` instead of auto-detection | _(empty — auto-selects Gemini then OpenAI if keyed)_ |
| `GEMINI_API_KEY` | Optional | Google Gemini API key (`gemini-2.5-flash`) for structured candidate fact extraction | _(empty)_ |
| `OPENAI_API_KEY` | Optional | OpenAI API key (`gpt-4o-mini`) for structured candidate fact extraction | _(empty)_ |
| `LLM_API_KEY` | Optional | Checked only as a fallback presence indicator in `GET /api/health`; extraction adapters read `GEMINI_API_KEY` or `OPENAI_API_KEY` | _(unset)_ |

### Running Without External API Keys

CaseCue works completely locally with **zero external credentials**:

- **Without `SARVAM_API_KEY`:** `GET /api/health` reports `providers.stt = "manual-fallback"` and `/api/cases/[id]/transcribe` returns HTTP `503` (`MISSING_API_KEY`). Case creation, consent enforcement, manual transcript entry, follow-ups, verification, conflict resolution, approval, and exports all continue to function.
- **Without `GEMINI_API_KEY` / `OPENAI_API_KEY`:** `POST /api/cases/[id]/analyze` automatically runs `extractFactsWithRules` (`mode: "rule-fallback"`) to extract structured claims (Indian currency words/amounts, dates, phone numbers, job types, contractor/worker names, and targeted follow-up answers) deterministically. If a configured LLM times out, errors, or returns only ungrounded facts, CaseCue also falls back safely to `rule-extractor`.

---

## Docker Deployment

The repository includes a multi-stage [`Dockerfile`](Dockerfile) (`node:22-slim` with Next.js standalone build + bundled seeder) and [`docker-compose.yml`](docker-compose.yml).

1. **Start the container (builds image, seeds 3 demo cases, maps port 3000):**

   ```bash
   docker compose up --build
   ```

   Pass optional API keys via `.env` or your shell environment before running `docker compose up --build`.

2. **Verify application and database health:**

   ```bash
   curl http://localhost:3000/api/health
   ```

   Expected response includes `"status": "ok"`, `"database": { "driver": "sqlite", "ok": true }`, and current STT/LLM mode status.

3. **Persistence details:**
   - SQLite database lives at `/app/data/casecue.db` inside the named volume `casecue_data` so cases survive container restarts.
   - Mapped port defaults to `${CASEQUE_PORT:-3000}:3000`.

4. **Stop the application:**

   ```bash
   docker compose down
   ```

   To also delete the persistent SQLite volume (`casecue_data`):

   ```bash
   docker compose down -v
   ```

---

## Demo Walkthrough

After seeding (`npm run db:seed` or clicking **Load Demo Cases** on `/`), three synthetic demo cases are available:

| Case # | Case Name | Initial State | Purpose |
| :--- | :--- | :--- | :--- |
| `CC-2026-1001` | **Ramesh Naik — Construction Mason Wage Claim** | `Needs follow-up` (`4/7` required) | Demonstrates multilingual Telugu/English intake, missing required fields, and prioritized follow-up questions |
| `CC-2026-1002` | **Raju Verma — Construction Site Wage Claim** | `Ready for review` (`7/7` required, `1` conflict) | Demonstrates conflicting promised wage statements (`₹15,000` vs `₹12,000`) requiring human resolution |
| `CC-2026-1003` | **Kavita Devi — Domestic Work Unpaid Wages** | `Needs follow-up` / Reviewable (`7/7` required, `0` conflicts) | Demonstrates complete intake ready for human verification, approval, and export |

### Step-by-Step Walkthrough

1. **Open the queue (`/`)**: Filter between `Needs follow-up`, `Ready for review`, and `Approved`, or search by worker name/case number.
2. **Open an incomplete case (`CC-2026-1001`)**: Confirm consent details in the header compact indicator (or create a `+ New Case` to test the consent-first gate before capture unlocks).
3. **Capture or enter a statement**:
   - _With `SARVAM_API_KEY`:_ Click **Record** in `VoiceRecorderBar`, speak a statement, preview playback, edit the draft transcript if needed, and save.
   - _No API key required:_ Type a statement in **Manual Transcript** or click **Type Answer & Re-analyze** under **Suggested next question** (e.g., `"Started 10 August 2026, promised wage ₹18,000 for unpaid wages."`) and click **Save Answer & Update Facts**.
4. **Extract facts & update completeness**: Click **Extract Facts** (or save+analyze). Without LLM keys this uses `deterministic-rules-v1`; with `GEMINI_API_KEY` or `OPENAI_API_KEY` it calls Gemini/OpenAI and still enforces deterministic quote grounding. Completeness updates automatically (`4/7` -> `6/7`).
5. **Review follow-up prompts**: Notice **Suggested next question** dynamically shifts priority (e.g., `P2` missing wage/start date -> `P3` unclear complaint description). Test **Log Prompt** to mark a prompt as `Asked` in the timeline.
6. **Inspect & resolve a conflict (`CC-2026-1002`)**: Open **Case Details** (`?tab=details`), inspect competing statements for **Promised Wage** (`₹15,000` vs `₹12,000`) with verbatim source quotes, select or enter the confirmed value, provide a resolution reason, and click **Resolve Conflict**.
7. **Verify a fact**: On any field row in **Case Details**, click **Verify**, record a basis (e.g., `"Confirmed from worker's WhatsApp message screenshot"`), and observe the badge change from `Claimed` to `Verified`.
8. **Approve the case (`?tab=review`)**: Open **Review & Approval**, check completeness blockers (or supply a `>= 5`-character override reason if approving an incomplete case), enter an approver name, confirm, and click **Approve**.
9. **Export or reopen**: Click **Export** in the header to download the JSON bundle or open the Print / Save PDF report (`POST /api/cases/[id]/export` records an `export` audit event before download/print). Optionally click **Reopen** to confirm edits unlock and export re-locks immediately.

---

## API Endpoints

All API handlers live under `src/app/api/`:

| Method & Route | Purpose |
| :--- | :--- |
| `GET /api/health` | Checks SQLite health and active STT / LLM provider modes |
| `POST /api/seed` | Idempotently inserts the 3 synthetic demo cases |
| `GET /api/cases` | Lists saved cases with completeness and workflow status summaries |
| `POST /api/cases` | Creates a new draft case |
| `GET /api/cases/[id]` | Fetches full case details, segments, facts, and audit events |
| `PATCH /api/cases/[id]` | Updates case metadata (`title`, `caseworkerName`, `language`, `consented`) |
| `DELETE /api/cases/[id]` | Deletes a non-approved case (`409` if approved) |
| `POST /api/cases/[id]/segments` | Appends a transcript segment (`403` without consent, `409` if approved) |
| `PATCH /api/cases/[id]/segments/[segmentId]` | Edits a transcript segment with audit logging |
| `DELETE /api/cases/[id]/segments/[segmentId]` | Deletes a transcript segment with audit logging |
| `POST /api/cases/[id]/transcribe` | Transcribes `<= 30s` audio via REST or starts/merges `> 30s` chunked/batch Sarvam STT |
| `GET /api/cases/[id]/transcribe/[jobId]` | Polls Sarvam batch STT job status (`previewOnly` or save directly) |
| `POST /api/cases/[id]/analyze` | Runs LLM or rule extraction, grounds candidates, merges conflicts, optionally hints `targetFieldKey` |
| `PATCH /api/cases/[id]/facts/[factId]` | Edits a fact value as `caseworker` |
| `POST /api/cases/[id]/facts/[factId]/verify` | Marks a fact `Verified` with a required `basis` |
| `POST /api/cases/[id]/conflicts/[conflictId]/resolve` | Resolves an active conflict with confirmed value and `reason` |
| `POST /api/cases/[id]/approve` | Validates approval gate / override reason, locks case as `approved`, and logs audit |
| `POST /api/cases/[id]/reopen` | Reopens an approved case, revoking export access and logging audit |
| `GET /api/cases/[id]/export` | Side-effect-free JSON attachment download for approved cases (`403` if not approved) |
| `POST /api/cases/[id]/export` | Audits JSON or PDF/print export (`audit_events`) and returns approved case payload |

---

## Safety, Privacy, and Limitations

- **Documentation aid only — not legal advice:** CaseCue does not evaluate legal merit, eligibility for statutory relief, or worker credibility.
- **Claims are never treated as verified automatically:** Worker statements and AI-extracted values enter as `Claimed` (or `Unclear` when segment confidence `< 0.6`). A human caseworker must explicitly record a `Verified` status and written `verificationBasis`.
- **AI outputs are advisory and fallible:** LLM and rule extractors can misclassify or miss nuance; grounding strictly enforces source-quote presence, and caseworkers can edit any fact or transcript segment before approval.
- **Conflicts are preserved rather than overwritten:** Differing values on conflict-sensitive fields stay flagged as `Conflicting` until a caseworker picks or enters a resolved value with a written reason.
- **Consent-first capture:** No audio transcription, transcript entry, or extraction is permitted until `consented = true` is persisted.
- **Audio & transcript handling:** Raw microphone recordings remain in browser memory only during capture and preview and are **not stored in SQLite or server disk by default**. When `SARVAM_API_KEY`, `GEMINI_API_KEY`, or `OPENAI_API_KEY` is configured, audio chunks or transcript text are transmitted over HTTPS to those third-party providers for processing.
- **Prototype status & sensitive data warning:** This repository is a **hackathon prototype**. SQLite data (`data/casecue.db`) and exported JSON/PDF files contain unencrypted text and personal details, and the app does not include user authentication, role-based access control, encryption at rest, or automated PII redaction. **Use synthetic or demo data only** unless independently audited, secured, and hardened for real sensitive case records.

---

## Testing

All verification commands below are configured in [`package.json`](package.json) and were run cleanly against the current codebase:

| Check | Command | Verified Result |
| :--- | :--- | :--- |
| **Type checking** | `npm run typecheck` | Passed (`tsc --noEmit`, 0 errors) |
| **Linting** | `npm run lint` | Passed (`next lint`, 0 errors; 2 pre-existing `@next/next/no-img-element` warnings in `src/components/shared/Sidebar.tsx`) |
| **Unit & API route integration tests** | `npm test` | Passed (`vitest run`: 11 test files, 46 tests covering domain core, WAV chunker, Sarvam/LLM adapters, SQLite repository, and API routes) |
| **Production build** | `npm run build` | Passed (`next build`, standalone output) |
| **End-to-end tests** | `npm run test:e2e` | Passed (`playwright test`: 3 Chromium flows using isolated temp SQLite DB + `LLM_PROVIDER=mock`) |

---

## Current Limitations and Future Improvements

### Known Limitations in This Prototype

- **Single-operator workspace:** No authentication, login sessions, or role-based permissions (`caseworker` vs `supervisor` accounts are metadata fields, not auth boundaries).
- **Browser print for PDF export:** Print / Save PDF uses `window.print()` with [`PrintableCaseReport`](src/components/intake/ExportPanel.tsx) rather than generating an encrypted or watermarked server-side PDF binary.
- **No automated PII redaction or retention policy:** JSON exports include the full transcript, contact fields, and audit log without a redacted-export toggle.
- **Rule-fallback language coverage:** When `GEMINI_API_KEY` / `OPENAI_API_KEY` are unset, `rule-extractor.ts` relies primarily on English/Hinglish keywords, ₹/spoken amount patterns, and date/phone regexes; richer Telugu/Tamil/Hindi colloquial phrasing requires an LLM key.
- **Desktop (`electron/`) scaffolding is legacy:** `electron/main.js` expects a static `out/` directory, whereas `next.config.ts` builds `output: "standalone"` for full-stack Next.js API + SQLite routes. Desktop packaging is not currently active.

### Planned Next Steps

- Multi-user authentication, supervisor sign-off roles, and organization isolation.
- Optional redacted JSON/PDF export mode hiding phone numbers and raw caller identifiers for aggregate reporting.
- Automatic `englishTranslation` generation during live Sarvam STT turns (currently populated in seed data and manual/test fixtures).
- Expanded regional language unit/eval test fixtures for Hindi, Telugu, and Tamil colloquial phrasing.

---

## Hackathon Context and Credits

Built as a prototype for the **Scaler x Wispr Flow Hackathon** — focused on voice-first workflows where accuracy, auditability, and human accountability matter.

- **Repository:** `https://github.com/pranav-pachn/CaseQue_Prototype`
- **Demo Video:** `[Add Demo Video Link]`
- **Team Members:** `[Add Team Member Names & Roles]`
- **Contact:** `[Add Contact Email / Links]`
