<!--
FILE: docs/audits/PERMITWISE_EVIDENCE_DOSSIER.md
PURPOSE: Module-level, evidence-verified audit dossier for the PermitWise land-use permitting capability as implemented on this branch. Records what the code does, how it is wired, what is unverified, and which claims in the planning registers must be corrected.
LAST-VERIFIED: 2026-10-14
AUTHORITY: High (Forensic Evidence Dossier — implementation state only; grants no authorization)
CHANGE NOTES:
  - 2026-10-14: created by the repository-verified documentation audit. Twelve findings (DOC-AUDIT-PW-01..12) established by static inspection at HEAD 5eab8fc. No application code was modified, no test was executed, no runtime or cloud probe was performed.
-->

# PermitWise Evidence Dossier — 2026-10-14

**Status:** PARTIAL (capability exists and is reachable; acceptance is incomplete)
**Knowledge category:** Implementation state (evidence), not intent
**Canonical owner:** this file owns *module-level PermitWise forensic evidence*. It does **not** own implementation status platform-wide ([`IMPLEMENTATION_VERIFICATION_MATRIX.md`](IMPLEMENTATION_VERIFICATION_MATRIX.md), per [`../DOCUMENTATION_MAP.md`](../DOCUMENTATION_MAP.md) §4.4), nor backlog IDs ([`../planning/05-PRODUCT-BACKLOG.md`](../planning/05-PRODUCT-BACKLOG.md)), nor risk IDs ([`../planning/11-RISK-ASSUMPTION-DECISION-REGISTER.md`](../planning/11-RISK-ASSUMPTION-DECISION-REGISTER.md)).
**Audited Git revision:** `5eab8fc5dc1b7d2d5aa3cfe12ef46bcb750a7afe` (`feat/permitwise-pbi027`), clean working tree at inspection
**Verification date:** 2026-10-14
**Evidence quality:** E1 direct source evidence for every finding. No E2 (test-execution) or E3 (runtime) evidence exists for any PermitWise claim — see DOC-AUDIT-PW-09.
**Export sensitivity:** INTERNAL — contains unremediated security findings. Not for NotebookLM until remediated (see §8).

---

## 1. Scope and method

Static inspection only: file reads, `grep`, `sed`, `git show --stat`. Read-only. No linters, type checkers, builds, tests, servers, migrations or cloud calls were run, because this batch edits no code.

Surfaces inspected: `src/services/permitwise/` (3 modules), `src/components/planning/permitwise/` (2 components), `src/components/planning/ParcelPlanningTab.tsx`, `server.ts` route registrations, `src/agent-core/tools/` registry, `src/db/schema.ts`, `src/db/postgres-planning-schema.sql`, `firestore.rules`, `scripts/pbi026.permit_rights_matrix.test.ts`, `scripts/pbi027.departure_delta.test.ts`, `package.json`.

Deliberate distinction kept throughout: **code presence** ≠ **wiring** ≠ **tested behaviour** ≠ **runtime confirmation** ≠ **documented intention**.

## 2. What shipped (FACT, from `git show --stat`)

| Commit | Added | Modified |
|---|---|---|
| `be2da97` (PBI-026) | `src/services/permitwise/dms2015RulesMatrix.ts`, `src/services/permitwise/PermitFeasibilityService.ts`, `src/components/planning/permitwise/PermitRightsMatrixView.tsx`, `scripts/pbi026.permit_rights_matrix.test.ts` | `server.ts`, `src/components/planning/ParcelPlanningTab.tsx`, `docs/planning/15-NEXT-WORK-QUEUE.md` |
| `5eab8fc` (PBI-027) | `src/services/permitwise/DepartureDeltaService.ts`, `src/components/planning/permitwise/DepartureDeltaSimulator.tsx`, `scripts/pbi027.departure_delta.test.ts` | `server.ts`, `src/components/planning/ParcelPlanningTab.tsx`, `src/services/permitwise/dms2015RulesMatrix.ts`, `docs/planning/15-NEXT-WORK-QUEUE.md` |

Both commits live on `feat/permitwise-pbi027`. Neither is on trunk (`origin/master`).

## 3a. Reconciliation with the concurrent `AUDIT-2026-10` platform pass

A sibling audit pass is writing to this repository at the same revision and has independently registered overlapping findings under the `docs/audits/` families:

| Dossier finding | Sibling ID (already owned there) | Relationship |
|---|---|---|
| PW-01 (unauthenticated `departure-eval`) | `R-SEC-09` / `SEC-010` | Same defect, independently reached. **`R-SEC-09`/`SEC-010` are canonical**; `RISK-011` in `11-RISK-ASSUMPTION-DECISION-REGISTER.md` is the planning-side row and must not be read as a second vulnerability. |
| PW-02 (shadowed `mock-`/`test-` fail-open branch) | noted inside `R-SEC-09` as the asymmetric comparison to `PermitFeasibilityService.ts:181-208` | This dossier adds the **fail-open direction** (absent dependency ⇒ admitted) that the platform row does not state. |
| PW-03 / PW-04 (client-side tiering, no client caller) | `R-SEC-10` / `SEC-011`, and "dead exposure" in `R-SEC-09` | Same defects. Cite `R-SEC-10` for the tiering/verdict-location claim. |
| PW-05, PW-06, PW-07, PW-08, PW-09, PW-10, PW-11, PW-12 | **no sibling ID** | Owned here and by `11-RISK` / `01-CONFLICT` only: SR1 fallback across 11 zones, caller-asserted blockers, divergent duplicate DMS schedule, absent persistence, unexecuted test gate, absent provenance, register-vs-code ID drift, PBI-029 overlap. |
| PBI-026 acceptance criteria naming a non-existent route | `R-DOC-05` | The sibling owns the documentation-defect claim for `03-FEATURE-PORTFOLIO.md:369,383,397`; this dossier records the same defect class inside `05` §4 and does not open a second register. |

The sibling pass also created `docs/audits/AUDIT-2026-10-{EXECUTION-LEDGER,DOCUMENT-OWNERSHIP,SESSION-HANDOFF}.md`. That is a **different placement decision** from `DEC-017`/`CONFLICT-020` recorded here (ledger and handoff in gitignored `.ai-memory/`, no ownership register beside `DOCUMENTATION_MAP.md`), and it modified `AGENTS.md` §15 despite the protected-file gate. Neither is undone by this dossier; the discrepancy is reported to the operator instead.

## 3b. Findings

### DOC-AUDIT-PW-01 — `departure-eval` endpoint performs no authentication · **CRITICAL**
`POST /api/permitwise/parcels/:sg26/departure-eval` is registered with `planningLimiter` and nothing else (`server.ts:7021-7026`). `DepartureRouteDeps` declares `verifyToken` (`DepartureDeltaService.ts:493`) and `adminApp` (`:494`); `server.ts:7023` supplies `adminApp`; **the handler body (`:501` onward) never references either**. Any network caller can obtain a statutory departure risk verdict, feasibility score and hard-blocker report for any SG26 parcel with no credential.
This directly contradicts [`ADR-0017`](../decisions/ADR-0017-permitwise-modular-architecture.md), which mandates `RequireAuth` + `TenantAuthGuard` and server-side-only verdicts for `/api/permitwise/*`. Recorded as `CONFLICT-018` and `RISK-011`.

### DOC-AUDIT-PW-02 — Latent fail-open paywall bypass on `zoning-feasibility` · **HIGH**
`handleZoningFeasibilityRequest` resolves identity in an `else if` chain: `verifyToken` → `adminApp` → **`bearerToken.startsWith('mock-') || bearerToken.startsWith('test-')` ⇒ `isAuthenticated = true`** (`PermitFeasibilityService.ts:186-209`, bypass branch `:195-199`). Today `server.ts:7012` passes `adminApp`, so the branch is shadowed and **not reachable**. It becomes reachable the moment that dependency is absent or the route is mounted elsewhere — the guard fails open rather than closed. Not currently exploitable; recorded so it is never re-assumed safe.

### DOC-AUDIT-PW-03 — Guest tiering is the only boundary, and the client re-implements it
The handler returns the filtered view only when `isAuthenticated` is false (`:246` onward). No tenant, entitlement, or role check exists beyond "has a valid ID token". The UI independently re-implements the paywall client-side via `useAuth()` in `PermitRightsMatrixView.tsx`; hiding content in the DOM is not authority (`AGENTS.md` §6, `docs/AGENTS.md`).

### DOC-AUDIT-PW-04 — The client never calls the API it ships
`grep -rn "api/permitwise" src/` returns **only four documentation-comment occurrences** (`PermitFeasibilityService.ts:17,152`, `DepartureDeltaService.ts:22,499`) and zero request call sites. `ParcelPlanningTab.tsx` renders `PermitRightsMatrixView` and `DepartureDeltaSimulator` with **local module calls**. The two Express routes are therefore server-side surfaces reachable only by direct HTTP clients — which is exactly why PW-01 matters.

### DOC-AUDIT-PW-05 — 11 of 12 zones are assessed with SR1's setback and parking defaults · **HIGH correctness risk**
`dms2015RulesMatrix.ts` declares 12 zones (`SR1 SR2 GR1 GR2 GR4 GB1 GB4 GB7 MU1 MU2 GI1 GI2`). Every zone carries `maxHeightM` / `maxFloorFactor` / `maxCoveragePct`, but **only SR1** populates `streetSetbackM: 3.5`, `commonSetbackM: 3.0`, `parkingRules` (`dms2015RulesMatrix.ts:197-199`). The calculator substitutes `rules.streetSetbackM ?? 3.5` (`DepartureDeltaService.ts:250`), `?? 3.0` (`:281`) and `parkingRules?.standardRatio ?? 1.0` (`:316`) — values that are **SR1's own**. A commercial (GB1) or industrial (GI1) departure is therefore measured against residential setbacks with no indication that the figure is a fallback. Also: `getDmsZoningRules` matches with `cleanCode.startsWith(key)` over `Object.keys` order, so `SR1` resolves for any code beginning `SR`.

### DOC-AUDIT-PW-06 — Hard blockers are caller-asserted, not derived · **HIGH**
`evaluateHardBlockers` (`:420`) emits four always-present findings — `HERITAGE_GRADE_1_OR_2`, `COASTAL_HAZARD_BUFFER`, `STORMWATER_100YR_FLOODLINE`, `STATUTORY_ROAD_RESERVATION` — each `severity: 'FATAL_BLOCKER'` (`:438,:453,:468,:482`), and `active` is set purely from booleans the **request body supplies** (`ParcelSpatialContext`, with two accepted spellings per flag, e.g. `isCoastalSetback` or `isCoastalSetbackZone`). Any blocker active ⇒ `riskCategory = 'SEVERE_BLOCKER'` (`:383`) and the score is capped `≤ 25`. **A caller who omits the flags receives an uncapped score**, so the statutory gate is advisory to whoever posts the request. No overlay geometry, heritage register, or flood-line is consulted.

### DOC-AUDIT-PW-07 — A second, divergent DMS 2015 authority already exists
`src/services/planning/DevelopmentRightsService.ts` carries its own schedules — `COMMERCIAL_ZONES_CONFIG:105` and `GENERAL_RESIDENTIAL_CONFIG:177`, with `floorFactor`, `coveragePct`, `maxHeightM`, `streetSetbackM`, `commonSetbackM`, `rearSetbackM` (GR1 `streetSetbackM: 3.0` there vs the `?? 3.5` fallback in PW-05). `dms2015RulesMatrix.ts` imports and references neither. Two independent statutory tables now disagree on the same parcels. Recorded as `CONFLICT-019` and `RISK-012`; research spike `RES-025`.

### DOC-AUDIT-PW-08 — No persistence, no agent surface, no in-memory escape
Both routes resolve parcels from `CADASTRE_PARCELS_STORE`, an in-memory array exported by `src/source_connectors/cctOpenDataClient.ts` (`server.ts:212`). No permit, assessment, or departure collection/table exists in `src/db/schema.ts` (only `users`, `propertyNotes`, `fieldObservations`, `propertyLeads`), in `src/db/postgres-planning-schema.sql` (only `properties`, `valuation_bands`, `property_observations`, `evidence`), or in `firestore.rules`. `grep` for PermitWise in `src/agent-core/` returns **nothing** — no tool is registered, so the agent cannot reach this capability. `ADR-0017`/`ADR-0020` mandate `permit_feasibility_assessments` with tenant RLS; none exists. Assumption under test recorded as `ASM-009`.

### DOC-AUDIT-PW-09 — Completion claims are backed by no executed gate · **HIGH (measurement integrity)**
`scripts/pbi026.permit_rights_matrix.test.ts` declares 13 tests and `scripts/pbi027.departure_delta.test.ts` declares 8 (both counted by `grep -c`, 2026-10-14). `npm run test:quality` is `tsx src/services/planning/capewise-quality.regression.test.ts` (`package.json:15`) — neither suite is invoked by it or by any CI workflow. **Four** of the 21 tests are `fs.readFileSync` string-presence assertions on `server.ts`, `ParcelPlanningTab.tsx` and `PermitRightsMatrixView.tsx` (`pbi026:241,:254,:275`; `pbi027:289`) — they assert that text exists, not that behaviour holds. The queue's "13/13" and "8/8 passing" entries at `15-NEXT-WORK-QUEUE.md:108-109` therefore have no wired command behind them. Both suites were **NOT RUN** by this audit.

### DOC-AUDIT-PW-10 — Statutory provenance is absent
The modules embed only disclaimer prose — `STATUTORY_DISCLAIMER` (`dms2015RulesMatrix.ts:98`) and `STATUTORY_NOTICE` (`DepartureDeltaService.ts:135`) — stating the output is "indicative statutory intelligence" and not a zoning certificate. There is **no** licence, dataset version, gazette date, retrieval date, or attribution anywhere in `src/services/permitwise/`, against [`ADR-0024`](../decisions/ADR-0024-gis-data-provenance-and-spatial-compute.md) and [`../GIS_DATA_GOVERNANCE.md`](../GIS_DATA_GOVERNANCE.md). Enabler gap `DATA-012`.

### DOC-AUDIT-PW-11 — Register-versus-code identity drift
`5eab8fc` shipped the Section 42 departure delta calculator and hard blocker engine under the label **PBI-027**, and rewrote `15-NEXT-WORK-QUEUE.md` to match, while `05-PRODUCT-BACKLOG.md:85-86` still defines PBI-027 as "Automated Consent Use & Rezoning Prerequisite Engine" (`FEAT-PERM-001`) and PBI-028 as the delta calculator. The consent-use/rezoning prerequisite **engine** was never built as such: `matchLandUseIntent` (`dms2015RulesMatrix.ts:842-910`) does classify an intent string into `PRIMARY_RIGHT` / `CONSENT_REQUIRED` / `REZONING_REQUIRED`, but only **client-side** (`PermitRightsMatrixView.tsx:95`), returns no statutory submission checklist, and is not reachable from any route — `PermitFeasibilityService.ts` names it in a comment (`:27`) and never calls it. Recorded as `PBI-038`. Resolution per `DEC-016`: commits arbitrate; the un-built engine is re-minted as `PBI-038`. Recorded as `CONFLICT-017`.

### DOC-AUDIT-PW-12 — Scope overlap between PBI-029 and shipped code
`PBI-029` "Statutory Hard Blocker Gate … deterministic ≤25 cap" (`05-PRODUCT-BACKLOG.md:87`, echoed at `15:170`) describes behaviour already present in `evaluateHardBlockers` under PBI-027 (PW-06). What is genuinely unimplemented is the **overlay clipping** behind it — heritage, coastal and slope constraints are caller-supplied flags, not derived from spatial data. `PBI-029` is therefore re-scoped rather than cancelled. Recorded as `CONFLICT-022` and `OQ-004`.

## 4. Wiring verdicts (no guessing)

| Surface | Reachable? | Evidence |
|---|---|---|
| UI | **YES** | `ParcelPlanningTab.tsx` sub-views render both components; path `RightDetailDrawer.tsx:1619` → `MapPage.tsx:6871`, and `drawer/PlanningTab.tsx:85` |
| Express | **YES** | `server.ts:7010` (GET zoning-feasibility), `server.ts:7021` (POST departure-eval) |
| Client → API | **NO** | zero call sites (PW-04) |
| agent-core tool | **NO** | no match in `src/agent-core/` |
| Firestore / Postgres | **NO** | no collection, table, or rule (PW-08) |
| Test gate | **NO** | in no wired command or workflow (PW-09) |
| Deployed | **UNKNOWN** | branch not merged to trunk; no runtime or cloud probe performed |

## 5. Implementation status vocabulary applied

- DMS 2015 rights matrix engine — **PARTIAL** (code present, UI wired, 11/12 zones incomplete ⇒ PW-05)
- §42 departure delta calculator — **PARTIAL** (code present, unauthenticated ⇒ PW-01, blockers advisory ⇒ PW-06)
- Consent use / rezoning prerequisite **engine** — **PARTIAL classifier / engine NOT IMPLEMENTED** (`PBI-038`): `matchLandUseIntent` classifies client-side only, with no checklist and no route
- Opportunity scoring engine (`PBI-028`, `FEAT-PERM-003`) — **PLANNED**
- Archival dossier, cryptographic seal, job queue, scheme-amendment detection (`PBI-032`..`035`) — **PLANNED**
- Tenant isolation / persistence / agent exposure — **NOT STARTED** (PW-08)

## 6. Checks performed and checks deliberately not run

**Performed (read-only):** `git status --porcelain` (clean), `git rev-parse HEAD`, `git show --stat` ×2, targeted `grep`/`sed`/`wc` on the files above, ID-family census across `docs/planning/`.
**NOT_RUN, reason "this batch edits no code":** `npm run test:quality`, `npx tsc --noEmit`, `npx eslint`, `npm run build`, `npm run security:gate`, `npm run compliance:check`. **NOT_APPLICABLE:** `npm run docs:specs` (validates `docs/specifications/`, not `docs/planning/`). No test in PW-09 was executed; absence of a run is reported as absence, never as a pass.

## 7. Outstanding questions

- `OQ-004` — should `PBI-029` collapse into the shipped `evaluateHardBlockers()`? (Recommendation: re-scope to overlay clipping; see PW-12.)
- Which schedule wins where `dms2015RulesMatrix.ts` and `DevelopmentRightsService.ts` disagree — and who owns that decision (`RES-025`, `PO/GIS`)?
- Is `CADASTRE_PARCELS_STORE` adequate as the statutory data source for a paid feasibility verdict (`ASM-009`)?

## 8. NotebookLM export sensitivity

**Classification: REVIEW_REQUIRED, not READY.** PW-01/PW-02/PW-06 describe unremediated authorisation gaps, and PW-10 shows unlicensed statutory data. Under [`../notebooklm/SOURCE_MANIFEST.md`](../notebooklm/SOURCE_MANIFEST.md) this dossier may not enter the master notebook until `PBI-036`/`PBI-037` close. No secret value, credential, connection string, tenant record, or personal data appears in this file: the hard-coded invite literals referenced by `CONFLICT-009` are cited by path only, and none is reproduced here.

## 9. References

[`../planning/01-EVIDENCE-AND-SOURCE-REGISTER.md`](../planning/01-EVIDENCE-AND-SOURCE-REGISTER.md) (`SRC-041`..`045`, `CONFLICT-017`..`021`) · [`../planning/11-RISK-ASSUMPTION-DECISION-REGISTER.md`](../planning/11-RISK-ASSUMPTION-DECISION-REGISTER.md) (`RISK-011`, `RISK-012`, `ASM-009`, `DEC-016`, `DEC-017`) · [`../planning/15-NEXT-WORK-QUEUE.md`](../planning/15-NEXT-WORK-QUEUE.md) · [`../plans/2026-10-14-pbi-036-permitwise-route-authorization-and-test-registration.md`](../plans/2026-10-14-pbi-036-permitwise-route-authorization-and-test-registration.md) · [`ARCHITECTURE_RISKS.md`](ARCHITECTURE_RISKS.md) (`R-SEC-09`) · [`IMPLEMENTATION_VERIFICATION_MATRIX.md`](IMPLEMENTATION_VERIFICATION_MATRIX.md) (`SEC-010`) · [`../decisions/ADR-0017-permitwise-modular-architecture.md`](../decisions/ADR-0017-permitwise-modular-architecture.md) · [`../features/permitwise/FEAT-PERM-001-permit-feasibility-screener.md`](../features/permitwise/FEAT-PERM-001-permit-feasibility-screener.md) · [`../features/permitwise/FEAT-PERM-002-departure-risk-engine.md`](../features/permitwise/FEAT-PERM-002-departure-risk-engine.md)

*End of dossier.*
