<!--
FILE: docs/plans/2026-10-28-pbi-042-report-seal-engine.md
PURPOSE: Conditional TDD execution plan for PBI-042 — Report seal engine: hash the bytes, not the payload.
LAST-VERIFIED: 2026-10-28 (authored; not yet implemented)
STATUS: PLAN_DRAFT — awaiting explicit implementation authorization
CHANGE NOTES:
  - 2026-10-28: Created from FEAT-REP-002 spec (§1–§37) and existing PBI-006 implementation
    (src/services/reports/ReportSealEngine.ts, ReportSealStore.ts, types.ts).
  - PBI-042 is NEXT #3 in 15-NEXT-WORK-QUEUE.md §1.B; no TDD plan exists yet.
  - Serial integration order per PBI-041 plan §6: PBI-041 → 042 → 043 → 044.
  - PBI-041 T1–T5 are implemented and verified; T6 (real artifact seam) remains open but
    is NOT a PBI-042 dependency (PBI-041 plan §6 explicitly excludes PBI-042 from gate deps).
-->

# PBI-042 — Report seal engine: hash the bytes, not the payload

**Plan ID:** `PLAN-2026-10-28-PBI-042-REPORT-SEAL-ENGINE`  
**Mode:** PLAN (not implemented)  
**Parent:** FEAT-REP-002 (docs/features/reports-evidence/FEAT-REP-002-cryptographic-report-sealing.md), Level A, P1  
**Requirement owner:** Document 05, granular PBI-042 acceptance  
**Depends on:** PBI-006 (ReportSealEngine, ReportSealStore exist), PBI-007 (dossier engine)  
**Serial chain position:** #2 after PBI-041, before PBI-043  
**Queue status:** NEXT #3 — no TDD plan exists; this file is that plan

## 1. Problem statement

FEAT-REP-002 FR-FEAT-REP-008 requires: "State what is hashed: canonical evidence JSON and, for a PDF-integrity claim, the final artifact bytes or an explicitly defined verifiable binding scheme."

Current implementation (PBI-006) hashes only the canonical JSON payload (`computeCanonicalPayloadDigest` over `CanonicalSealPayload`). A downloaded PDF can be altered post-generation without the seal detecting it — the seal proves the JSON was sealed, not that the PDF bytes match. PBI-042 closes this gap: **hash the bytes, not just the payload** — bind the seal to the final artifact bytes so artifact-bound verification can detect tampering.

## 2. Governing requirements

| Source | Requirement | Consequence |
|--------|-------------|-------------|
| FEAT-REP-002 FR-FEAT-REP-008 | Hash canonical JSON + final artifact bytes for PDF-integrity claims | Extend engine to compute SHA-256 over PDF bytes |
| FEAT-REP-002 FR-FEAT-REP-009 | Failed persistence must not claim durably registered seal | Store writes must be atomic-verified; failure returns error |
| FEAT-REP-002 FR-FEAT-REP-011 | Separate content integrity, issuer authenticity, source accuracy, professional acceptance | Attestation text must scope claims precisely |
| FEAT-REP-002 FR-FEAT-REP-012 | Unknown/unavailable/revoked/superseded/failed-integrity states distinguishable | Verification result must include integrity status |
| FEAT-REP-002 §16 (Data) | Public metadata minimal; tenant IDs, buyer contact, private material excluded | PublicVerificationResult must not leak PII/tenant data |
| AGENTS.md §3 (Spatial) | EPSG:4326 [lng, lat] interchange; Null-Island rejection | Coordinates validated before sealing |

## 3. Smallest complete scope

**In scope:**
- Extend `CanonicalSealPayload` (types.ts) with optional `pdfSha256` and `pdfByteLength` fields
- Extend `ReportSealEngine` with `computeArtifactDigest(pdfBytes: Buffer): string` and `createArtifactBoundSealRecord(...)`
- Keep `computeCanonicalPayloadDigest` unchanged (backward compatible for non-PDF reports)
- Add `artifactDigest` / `pdfByteLength` to `ReportSealRecord`
- Update `ReportSealStore.saveSeal` to verify persistence (read-back after write) — failed persistence throws, never claims success
- Add tests: artifact digest determinism, artifact-bound record creation, tampered-bytes detection, persistence-failure handling, verification route returns artifact integrity status
- Wire new test files into `test:quality` (append, don't replace)

**Out of scope:**
- QR code generation (`qrcode` package not yet selected per FEAT-REP-002 DoD item)
- Public verification page UI (`VerifyReportPage.tsx` not yet built)
- External blockchain/HSM integration
- Legal/professional acceptance certification
- PBI-043/PBI-044 implementation (separate plans)
- Live provider calls, deployment, Git publication

## 4. File allowlist

| File | Action | Reason |
|------|--------|--------|
| `src/services/reports/types.ts` | Edit | Add `pdfSha256?`, `pdfByteLength?`, `artifactDigest?` to interfaces |
| `src/services/reports/ReportSealEngine.ts` | Edit | Add artifact digest functions; keep existing functions unchanged |
| `src/services/reports/ReportSealStore.ts` | Edit | Add read-back verification in `saveSeal` |
| `scripts/report-seal-engine.test.ts` | Edit | Append artifact digest tests |
| `scripts/report-seal-store.test.ts` | Edit | Append persistence-failure test |
| `scripts/report-seal-verification-routes.test.ts` | Edit | Append artifact integrity verification test |
| `package.json` | Edit | Append new test files to `test:quality` |
| `docs/planning/14-SPECIFICATION-UPDATE-REGISTER.md` | Edit | Register SPEC-UPDATE for PBI-042 plan |
| `docs/planning/15-NEXT-WORK-QUEUE.md` | Edit | Update PBI-042 row to reference this plan |

**Never edit:** dossier/PDF/profile code unrelated to sealing, Firestore rules, migrations, credential stores, lockfiles, unrelated frontend code, PBI-041/PBI-043/PBI-044 source files.

## 5. Task 0 — before engineering intake

| Gate | Required evidence | Current state |
|------|-------------------|---------------|
| G-0 — scope/authority | User approves this Plan ID; explicit instruction to implement | PENDING — this plan presents scope; authorization not yet granted |
| G-1 — API skill | `postman/skills/api-engineer/SKILL.md` available before endpoint work | ABSENT (same as PBI-041 G-1); PBI-042 adds no new endpoints, so G-1 is N/A for engine/store changes only |
| G-2 — stable test baseline | `npm run test:quality` green before edits | Will be run before implementation; PBI-041 T5 established 134/134 baseline |
| G-3 — no PII leakage | PublicVerificationResult excludes tenant IDs, buyer contact, private material | To be verified in implementation tests |

## 6. Dependency-ordered TDD checklist

| Step | Scope | Done condition / proof |
|------|-------|----------------------|
| T1 — types | Add `pdfSha256?`, `pdfByteLength?`, `artifactDigest?` to `CanonicalSealPayload` and `ReportSealRecord` | `tsc --noEmit` exit 0; new fields optional (backward compatible) |
| T2 — engine artifact digest | `computeArtifactDigest`, `createArtifactBoundSealRecord` | SHA-256 over PDF bytes; same bytes → same digest; different bytes → different digest |
| T3 — engine tamper detection | Seal created over bytes A; verification against bytes B (tampered) must fail | `computeArtifactDigest(A) !== computeArtifactDigest(B)`; record integrity flag is false |
| T4 — store persistence verification | `saveSeal` read-back after write; throw on persistence failure | Fake store that fails `.set` → error thrown; no false "durably registered" claim |
| T5 — verification route | Route returns `artifactIntegrity: 'verified' | 'tampered' | 'unregistered'` | Route test asserts correct status for matched/mismatched bytes |
| T6 — CI wiring | New test files appended to `test:quality` | `npm run test:quality` passes with new suites included |
| T7 — docs sync | SPEC-UPDATE-051 row; queue row references this plan | `docs:links` PASS; `docs:specs` OK |

**Order:** T1 → T2 → T3 → T4 → T5 → T6 → T7

## 7. Acceptance criteria

| Criterion | Observable test | Limit |
|-----------|----------------|-------|
| AC-1 artifact digest | Same PDF bytes → same 64-char hex digest; different bytes → different digest | No nonce/timestamp in digest input |
| AC-2 artifact-bound record | `createArtifactBoundSealRecord` sets `artifactDigest` = SHA-256 of bytes, `pdfByteLength` = bytes.length | Backward compatible: records without bytes still work via `computeCanonicalPayloadDigest` |
| AC-3 tamper detection | Seal over bytes A verified against bytes B (single byte changed) → integrity = 'tampered' | No false negatives for single-byte changes |
| AC-4 persistence failure | Store `.set` rejection → `saveSeal` throws; no record claimed as durable | No silent success on failed write |
| AC-5 verification status | Route returns `status: 'verified'` + `artifactIntegrity: 'verified'` when bytes match; `artifactIntegrity: 'tampered'` when mismatched | Public metadata excludes tenantId, generatedByUserId |
| AC-6 regression | All existing seal-engine/store/route tests still pass | 100% of pre-existing tests retained |

## 8. Verification commands

```bash
# Baseline before edits
npm run test:quality

# New test suites
npx tsx --test scripts/report-seal-engine.test.ts
npx tsx --test scripts/report-seal-store.test.ts
npx tsx --test scripts/report-seal-verification-routes.test.ts

# Full quality
npm run test:quality
npx tsc --noEmit
npx eslint "src/" --quiet
npm run docs:links
npm run docs:specs
npm run governance:gate -- --dir .
```

## 9. Open items / risks

- **FEAT-REP-002 DoD item:** QR code generator package (`qrcode`) not yet selected — out of scope for PBI-042 engine work
- **FEAT-REP-002 §26:** Public verification may reveal linked property/tenant info — public fields must be reviewed before UI is built (separate task)
- **PBI-041 T6:** Real artifact seam (commercial assembler rejects restricted manifest) is open — PBI-042 engine work does not depend on it, but full artifact-bound sealing in production does
- **No live provider calls:** All tests use fixtures; no Google Solar, no network

---

**Next action:** Present this plan for explicit implementation authorization. If approved, implement PBI-042 (T1–T7) on a new feature branch, then proceed to PBI-043 and PBI-044 plans in the same serial chain.
