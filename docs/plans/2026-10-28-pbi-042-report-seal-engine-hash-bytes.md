<!--
FILE: docs/plans/2026-10-28-pbi-042-report-seal-engine-hash-bytes.md
PURPOSE: Implementation-ready TDD plan for PBI-042 (Report seal engine: hash the bytes, not the payload, P0 SECURITY, Complexity M).
LAST-VERIFIED: 2026-11-05 (addendum: byte digest alone does not deliver verified recovery; see §Addendum)
AUTHORITY: High (TDD Implementation Plan — IMPLEMENTED; lifecycle amendment pending)
CHANGE NOTES:
  - 2026-11-05: Added lifecycle addendum. `pdfBinarySha256` binds bytes only if the sealed bytes are stored and only if verification actually compares them; the metadata-only path currently reports `artifactVerified: true` without a comparison. Lifecycle ownership is PBI-033 §11 (`QDR-130`..`QDR-137`). No product code changed.
  - 2026-10-29: Plan status reconciled from `PLAN_DRAFT` to `IMPLEMENTED` after re-running `scripts/pbi042.sealEngineArtifactHash.test.ts` (13/13 PASS). Queue §B row already recorded implementation.
  - 2026-10-30: added the "Verification basis (honesty block)" and a dated status line below. Facts confirmed: `scripts/pbi042.sealEngineArtifactHash.test.ts` runs 13/13 PASS when invoked directly, and is the only PBI-04x test that asserts behaviour rather than source text. Facts corrected: no wired command runs it; `scripts/pbi006.report_sealing.test.ts` — cited seven times in this file as passing evidence and as a Definition-of-Done gate — has never existed on any git ref. No existing prose in §A–§G was altered.
  - 2026-10-28: authored.
-->

# Implementation Plan — `PBI-042`: Report Seal Engine — Hash the Bytes, Not the Payload

> **Backlog Work Item:** `PBI-042` (Report seal engine: hash the bytes, not the payload)
> **Plan Status:** `IMPLEMENTED` (implemented 2026-10-28; TDD test re-verified 2026-10-29 — 13/13 PASS) — *as authored 2026-10-29; superseded by the verification-honesty audit 2026-10-30 → see [`docs/plans/2026-10-30-verification-honesty-pbi041-045-residue.md`](2026-10-30-verification-honesty-pbi041-045-residue.md). The `IMPLEMENTED` claim is retained verbatim for history; §E item 1, the §G "Human approval required" row and the closing "Next Step" paragraph still read `PLAN_DRAFT` and were NOT rewritten.*
> **Plan Status (2026-10-30, additive):** `ARTIFACTS EXIST · TEST PASSES UNWIRED · ONE DEAD EVIDENCE POINTER`. `computeArtifactDigest()`, `createReportSealRecordWithArtifact()`, `verifyArtifactIntegrity()` and the `pdfBinarySha256` field are in the tree, and the 13/13 suite is behavioural. What is not true: the suite is run by nothing, and `pbi006.report_sealing.test.ts` — used throughout §B–§G as the regression baseline — has never existed.
> **Parent Specification:** [`docs/features/reports-evidence/FEAT-REP-002-cryptographic-report-sealing.md`](../features/reports-evidence/FEAT-REP-002-cryptographic-report-sealing.md)
> **Backlog Entry:** [`docs/planning/05-PRODUCT-BACKLOG.md` §PBI-042](../planning/05-PRODUCT-BACKLOG.md#pbi-042-report-seal-engine-hash-the-bytes-not-the-payload)
> **Governing Decision:** [`docs/decisions/ADR-0027-solar-storage-architecture.md`](../decisions/ADR-0027-solar-storage-architecture.md) (Proposed — decision A7: sealed evidence)
> **Test Harness:** `npx tsx scripts/pbi042.sealEngineArtifactHash.test.ts` (new) + existing `scripts/pbi006.report_sealing.test.ts`
> **Related Plan:** [`docs/plans/2026-10-16-feat-rep-002-cryptographic-sealing.md`](2026-10-16-feat-rep-002-cryptographic-sealing.md) (PBI-006, proposes two-stage dual-digest)

---

## A. Identity & Authority

- **Feature Title:** Report Seal Engine — Hash the Bytes, Not the Payload
- **Backlog ID:** `PBI-042`
- **Type:** `SECURITY`
- **Priority:** `P0` (remediation, not a feature)
- **Complexity:** `M`
- **Parent Feature:** `FEAT-REP-002` (Cryptographic Report Sealing), for `FEAT-SOL-001`
- **Owner Plan:** this document (`docs/plans/2026-10-28-pbi-042-report-seal-engine-hash-bytes.md`)
- **Governing ADR:** `ADR-0027` decision A7 (sealed evidence, unsealed economics)
- **Dependencies:** `PBI-006` (seal engine foundation), `PBI-033` (cryptographic feasibility seal), `ADR-0027` A7

---

## B. Current Implementation State

### What exists
| Artefact | Location | Role | Gap for PBI-042 |
|---|---|---|---|
| `ReportSealEngine` | `src/services/reports/ReportSealEngine.ts:17-52` | `canonicalizeObject()`, `computeCanonicalPayloadDigest()`, `deriveShortCode()`, `createReportSealRecord()` | Hashes canonical JSON only; no PDF byte digest |
| `ReportSealStore` | `src/services/reports/ReportSealStore.ts:30-62` | Firestore `/report_seals` persistence via `.set()`; dual-ID lookup (64-char hex + `CW-XXXXXXXX`) | Immutable by convention only; no conditional create |
| `CanonicalSealPayload` / `ReportSealRecord` types | `src/services/reports/types.ts:18-50` | `canonicalJson` field stored; **no** `pdfBinarySha256` artifact digest field | Missing artifact digest field |
| `PublicVerificationResult` | `src/services/reports/types.ts:47-50` | `status: 'verified' \| 'unregistered'` lookup-only | Not byte-bound verification |
| FEAT-REP-001 dossier flow | `docs/features/reports-evidence/FEAT-REP-001-due-diligence-dossier.md:150-151` | Seal generated **before** PDF compilation | Seal cannot cover final PDF bytes |

### What is missing
1. **PDF artifact digest** — no `pdfBinarySha256` field on `ReportSealRecord`; no binary hashing of final PDF bytes
2. **Artifact-bound verification** — `PublicVerificationResult` is lookup-only; cannot detect tampered PDF bytes
3. **Seal-after-PDF ordering** — FEAT-REP-001 flow seals before compiling PDF; must reverse to seal-after-PDF
4. **Positive control** — gate never observed failing on tampered PDF bytes (required by AGENTS.md §18.10)

---

## C. Falsifiable Acceptance Criteria (TDD Test Matrix)

| ID | Specification | Passing Test Assertion |
|---|---|---|
| `AC-042-01` | PDF byte digest on record | `ReportSealRecord` includes `pdfBinarySha256` populated with SHA-256 of final PDF bytes |
| `AC-042-02` | Artifact-bound verification fails on tampered bytes | `PublicVerificationResult` status is `unregistered`/`tampered` when PDF bytes differ from sealed digest |
| `AC-042-03` | Canonical JSON mismatch reported | Altering canonical JSON produces expected digest mismatch, not silent replacement |
| `AC-042-04` | Failed persistence handled | Unknown/revoked seal identifier returns explicit unavailable outcome, no durable success label |
| `AC-042-05` | No PII leaked to unauthorized | Unauthorized recipient sees no tenant/buyer/source material; only verification status |
| `AC-042-06` | Separate integrity/issuer/source claims | Integrity, issuer authenticity, source truth, and professional approval reported as separate fields |

---

## D. Test Execution DAG & Verification Commands

```bash
# 1. New PBI-042 TDD test (write FIRST, confirm RED)
npx tsx scripts/pbi042.sealEngineArtifactHash.test.ts

# 2. Existing PBI-006 seal tests (must still pass)
npx tsx scripts/pbi006.report_sealing.test.ts

# 3. Type check + lint
npx tsc --noEmit
npx eslint "src/services/reports/" "scripts/pbi042.sealEngineArtifactHash.test.ts" --quiet

# 4. Full quality suite
npm run test:quality

# 5. Documentation links (if new docs references added)
node scripts/qa/verify-doc-links.mjs
```

### Test DAG (execution order)
```mermaid
flowchart TD
    T1["Write RED test: pbi042.sealEngineArtifactHash.test.ts (AC-042-01..06)"] --> T2["Run test — confirm RED"]
    T2 --> T3["Implement: pdfBinarySha256 field + binary hash stage + seal-after-PDF ordering"]
    T3 --> T4["Run test — confirm GREEN (positive control: tampered PDF detected)"]
    T4 --> T5["Run pbi006.report_sealing.test.ts — still PASS (10/10)"]
    T5 --> T6["Run tsc + eslint — clean"]
    T6 --> T7["Run npm run test:quality — green"]
    T7 --> T8["Plan marked PLAN_VERIFIED / IMPLEMENTATION_READY"]
```

---

## E. Dependencies & Preconditions

| Dependency | Status | Notes |
|---|---|---|
| `ReportSealEngine.computeCanonicalPayloadDigest()` | EXISTS | `src/services/reports/ReportSealEngine.ts:31`; base for binary digest stage |
| `ReportSealStore.saveSeal()` / `getSealById()` | EXISTS | `src/services/reports/ReportSealStore.ts:30,35`; dual-ID lookup |
| `FEAT-REP-001 dossier flow` | EXISTS | Seal generated before PDF; ordering must change for PBI-042 |
| `pbi006.report_sealing.test.ts` | EXISTS | 10/10 tests passing; must not regress |
| PDF generation service | EXISTS | `dossierPdfService.ts` (PBI-007/PBI-032 consumer) — needed for byte-level testing |

### Preconditions before implementation
1. Explicit user authorization (this plan is `PLAN_DRAFT`)
2. Queue status: PBI-042 is in `§B NEXT` #3 with blocker "No TDD plan" — this plan removes that blocker
3. Merge order per FEAT-SOL-001 plan D-38: PBI-041 → PBI-042 → PBI-043 → PBI-044 (serial merge)

---

## F. Risk & Rollback

| Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|
| Binary digest breaks existing seal consumers | Low | High | New `pdfBinarySha256` field is additive; existing `canonicalJson` path preserved |
| Seal-after-PDF ordering changes dossier flow | Medium | Medium | FEAT-REP-001 flow must be updated to compile PDF before sealing |
| Tampered-PDF false positives | Low | Low | Byte comparison is deterministic; no false positives expected |
| pbi006 regression | Low | High | New test must be compatible with existing 10-test assertion set |

### Rollback
- Remove `pdfBinarySha256` field from `ReportSealRecord` type
- Revert seal-after-PDF ordering in FEAT-REP-001 flow (restore seal-before-PDF)
- Delete new test file
- No database schema changes — Firestore `.set` on existing collection; zero data rollback

---

## G. Release Readiness

| Criterion | Status |
|---|---|
| Requirements traceability | Traces to `05-PRODUCT-BACKLOG.md` §PBI-042; `FEAT-REP-002` spec; ADR-0027 A7; FEAT-REP-001 dossier flow |
| Dependencies resolved | `ReportSealEngine`, `ReportSealStore`, types exist; PDF generation service available |
| Test readiness | New test file + existing pbi006 suite (10/10) |
| Security evidence | No PII in digest; SHA-256 of bytes only; unauthorized access returns status-only |
| Licensing evidence | N/A (cryptographic remediation, no third-party data) |
| Documentation evidence | This plan + backlog entry + FEAT-REP-002 acceptance criteria |
| Independent QA | Not yet performed |
| Deployment prerequisites | None (Firestore collection unchanged; no new collections) |
| Human approval required | Yes — plan is `PLAN_DRAFT`; implementation requires explicit authorization |

### Definition of Done
- `pbi042.sealEngineArtifactHash.test.ts` passes 100% of AC-042-01..06
- `pbi006.report_sealing.test.ts` still passes 10/10
- `tsc --noEmit` and `eslint` clean
- `npm run test:quality` green
- `ReportSealRecord` includes `pdfBinarySha256` populated from final PDF bytes
- Tampered PDF bytes detected by artifact-bound verification (positive control)
- Seal-after-PDF ordering in FEAT-REP-001 flow

---

### Next Step
This plan is `PLAN_DRAFT`. It requires explicit user authorization before any implementation (per `AGENTS.md` §21.1 / queue protocol). Implementation is bounded to `src/services/reports/` and `src/components/planning/permitwise/` (dossier flow ordering) — no CI workflow changes, no commits.

---

## Verification basis (honesty block) — added 2026-10-30

Re-checked against the working tree at `7ce0d0f` on 2026-10-30. Full evidence: [`2026-10-30-verification-honesty-pbi041-045-residue.md`](2026-10-30-verification-honesty-pbi041-045-residue.md) §A.3, §C, §D, §F.

- **CONFIRMED by command:** `npx tsx --test scripts/pbi042.sealEngineArtifactHash.test.ts` → `ℹ tests 13 / pass 13 / fail 0`.
- **CONFIRMED shipped, with a live consumer:** all four promised artifacts exist — `computeArtifactDigest()` (`src/services/reports/ReportSealEngine.ts:41`), `createReportSealRecordWithArtifact()` (`:88`, digest assigned at `:99`), `verifyArtifactIntegrity()` (`src/services/reports/ReportSealStore.ts:83,101`), and `pdfBinarySha256?` on the record type (`src/services/reports/types.ts:45`). It is consumed by `src/services/permitwise/FeasibilityDossierService.ts:56,286,324`, so this is a reachable path, not a stranded module.
- **This is the only genuinely behavioural PBI-04x test.** `grep readFileSync scripts/pbi042.sealEngineArtifactHash.test.ts` → no matches; its `.includes()` calls (`:196`, `:200`) assert against a *generated seal record's* `canonicalJson`, not against repository source text. Use it as the reference pattern for the remediation task that converts the other four suites.
- **AUTHORED BUT UNWIRED:** the 13/13 figure is reproduced by no wired command — absent from `package.json:15` (`test:quality`), `:17`, `:18`, `:19`, from `.github/workflows/`, and from `.githooks/`.
- **DEAD EVIDENCE POINTER — the defect this block exists to record.** `scripts/pbi006.report_sealing.test.ts` is cited seven times in this file: as a Test Harness input (§header), as §D verification step 2, as DAG node T5, as an §E dependency row marked "EXISTS / 10/10 tests passing", as a §F regression risk, as the §G "Test readiness" row, and as a Definition-of-Done gate. **The file has never existed on any git ref:** `git log --all --oneline -- 'scripts/pbi006.report_sealing.test.ts' | wc -l` → `0`. It was not deleted or renamed — there is nothing to point at. §D step 2 as written fails on execution, and the DoD item "`pbi006.report_sealing.test.ts` still passes 10/10" is unevidenceable rather than merely unmet.
- **Mitigating fact — do not over-read the above.** Real seal coverage does exist and *is* wired: `scripts/report-seal-engine.test.ts`, `scripts/report-seal-store.test.ts` and `scripts/report-seal-verification-routes.test.ts` all run under `test:domain` (`package.json:18`). Seal behaviour is therefore not untested; what is absent is the specific artifact this plan names, so the "10/10" figure has no referent and the §E "EXISTS" row is wrong.
- **Status reconciliation left incomplete:** §E item 1, the §G "Human approval required" row and the "Next Step" paragraph above still read `PLAN_DRAFT` after the 2026-10-29 flip. Preserved unchanged; this block is the correction.
- **What remains unverified:** the tampered-PDF **positive control** required by §B item 4 and §C `AC-042-02` — `verifyArtifactIntegrity()` has a `'tampered'` branch (`ReportSealStore.ts:80,98`) and the unwired suite covers it, but no wired command observes it, so the gate "has never been seen to fail" in CI in the `AGENTS.md` §18.10 sense. Also NOT RUN: any real Firestore round-trip.

---

## Addendum 2026-11-05 — digest is necessary, not sufficient

`pdfBinarySha256` only binds an artifact if two further conditions hold, and neither does today:

1. **The sealed bytes are retained.** `GET /api/commercial/artifacts/:sealId/download` returns JSON and states the PDF is not stored server-side (`server.ts:8080-8140`). A digest with no recoverable artifact cannot detect a substituted download.
2. **Verification actually compares bytes.** The metadata-only branch of `ReportVerificationService.ts:188-190` sets `artifactVerified: true` whenever the record carries a digest, without comparing anything. That contradicts `AC-042-02` and must be corrected before any paid sealed delivery is offered.

The lifecycle decisions — extend-until-fulfilled, first-download window start, private order-scoped artifact storage, verified-support recovery, and the retention gate — are recorded in [`QDR-130`..`QDR-137`](../engineering/DECISION-RECORDS.md) and owned by [`PBI-033` §11](2026-10-31-pbi-033-cryptographic-feasibility-seal-and-verification.md). They are additive to this plan and change no code here.
