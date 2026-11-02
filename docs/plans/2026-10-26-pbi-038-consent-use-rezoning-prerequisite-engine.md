<!--
FILE: docs/plans/2026-10-26-pbi-038-consent-use-rezoning-prerequisite-engine.md
PURPOSE: Plan-complete TDD specification for PBI-038 / FEAT-PERM-001 (server-side Consent Use & Rezoning Prerequisite Engine with curated statutory checklist, dual citations, fail-closed coverage, and authenticated-only route).
LAST-VERIFIED: 2026-10-30 (gate status census §5.1; prior 2026-10-26 PLAN MODE authoring + Task 0 sourcing pre-read; no product code, test, configuration or queue promotion applied)
AUTHORITY: Planning artifact only — implementation is NOT authorized (G-0.4 CLOSED 2026-10-30; G-0.1/G-0.2/G-0.2b/G-0.3/G-0.5 remain OPEN; queue item stays BLOCKED)
CHANGE NOTES:
  - 2026-10-30 (PRAR-X reconcile pass): added §5.1 gate status census; recorded G-0.4 CLOSED on its already-recorded QDR-067 evidence with owner sign-off issued in the 2026-10-30 orchestration session. No other gate closed, no decision in §3 changed, no authorization created.
  - 2026-10-26 (Task 0 sourcing pre-read): added the §5 blocking finding — live/statutory zone codes are `R1`/`R2` (no `SR*`), R1/R2 contain mis-tiered rows, and the guest-house 6-room ceiling is not in `SRC-062`. Tasks 1–2 and the schedule version are blocked until G-0.1/G-0.2 close; no decision in §3 changed.
  - 2026-10-26: Authored from a six-round owner interview (QDR-066…QDR-068). Records resolved decisions, five Task 0 gates, the target contract, seven TDD tasks, acceptance traceability and the exact authorization boundary. No implementation authority is created by this document.
-->

# Implementation Plan — `PBI-038`: Automated Consent Use & Rezoning Prerequisite Engine (`FEAT-PERM-001`)

> **For autonomous coding agents:** this plan is **plan-complete, not dispatchable**. `15-NEXT-WORK-QUEUE.md` keeps `PBI-038` in `§1.D BLOCKED`. Do not start Task 1 until (a) every Task 0 gate below has a recorded outcome and (b) the owner has issued an explicit implementation approval naming this plan. Reading this plan is not approval.

---

## Document Control

| Field | Value |
|---|---|
| **Plan ID** | `PLAN-2026-10-26-PBI-038-CONSENT-PREREQUISITE-ENGINE` |
| **Queue Item** | `PBI-038` — `P1`, score `44/60`, `WAVE-3`, `FEAT-PERM-001` (queue `§1.D BLOCKED`) |
| **Parent Specification** | [`FEAT-PERM-001`](../features/permitwise/FEAT-PERM-001-permit-feasibility-screener.md) (Level B; `PARTIAL`) |
| **Prerequisite Spec** | [`2026-10-31-pbi-038-consent-engine-spec.md`](../planning/2026-10-31-pbi-038-consent-engine-spec.md) (Resolves G-0.1..G-0.5, QDR-087) |
| **Backlog Owner Row** | [`05-PRODUCT-BACKLOG.md`](../planning/05-PRODUCT-BACKLOG.md) `PBI-038` (re-minted identity per `DEC-016`) |
| **Related ADRs** | [`ADR-0017`](../decisions/ADR-0017-permitwise-modular-architecture.md) — **Proposed, not approved**; [`ADR-0024`](../decisions/ADR-0024-gis-data-provenance-and-spatial-compute.md) |
| **Governing Risks** | `RISK-019` (2026 Amendment By-law), `RISK-012` (divergent DMS schedules), `RES-022` (`RESEARCH_REQUIRED`) |
| **Test Runner Mandate** | `tsx --test` (`node:test` + `node:assert/strict`), registered in `package.json` `test:quality` |
| **Implementation Status** | `PLAN_COMPLETE` / `NOT_AUTHORIZED` |

**Disposition.** The owner selected PBI-038 as the planning target and confirmed that "implementation-ready" means *plan-complete with named Task 0 gates*, not queue-promoted. This plan therefore encodes every resolved decision, the exact contract, and the gates that must close before a single product line changes. `PBI-038` stays `BLOCKED` in the queue; no capability claim is created.

---

## 1. Goal & Business Problem

A prospective buyer or planner can already see a parcel's zoning schedule in the drawer, but cannot get an authoritative answer to the operational question: *"for this concept, which municipal application must I actually lodge, and what must I submit with it?"*

Today ([`dms2015RulesMatrix.ts:842`](../../src/services/permitwise/dms2015RulesMatrix.ts)) a substring matcher answers a narrow version of that question **in the browser** ([`PermitRightsMatrixView.tsx:95`](../../src/components/planning/permitwise/PermitRightsMatrixView.tsx)). It is:

- **client-side**, so the verdict is advisory in the weakest sense and cannot be audited;
- **scale-blind**, so "guest house (6 rooms)" and "guest house" are indistinguishable because `conditions` are free text;
- **fail-open in the wrong direction**, because an unknown use falls through to `REZONING_REQUIRED` with `Section 42(a)` as if that were a finding, and an unrecognised zone resolves to fallback rules before the same fallthrough;
- **incomplete**, because it returns no submission checklist and no structured citation object.

PBI-038 closes exactly those four gaps and nothing else:

1. **Server-side resolution** of a concept (canonical use name, free text, or both) against the parcel's base zone.
2. **Structured verdict model** — one `primaryVerdict` plus every applicable `pathways[]` entry, so a concept that needs consent *and* touches a departure condition is not flattened into one word.
3. **Curated, citation-backed checklist** per pathway, versioned and explicitly marked unreviewed until legal sign-off.
4. **Fail-closed coverage** — an unsupported zone or unresolvable concept returns `INSUFFICIENT_EVIDENCE`; it never invents an application type.

---

## 2. Verified Current State

FACT (source read 2026-10-26 unless stated):

| Claim | Evidence |
|---|---|
| Canonical rights matrix is an in-memory record of **12 zones** (`SR1, SR2, GR1, GR2, GR4, GB1, GB4, GB7, MU1, MU2, GI1, GI2`). | `DMS_2015_RULES_MATRIX` at [`dms2015RulesMatrix.ts:104`](../../src/services/permitwise/dms2015RulesMatrix.ts); key count re-derived from source this session. |
| Zone resolution normalises case and accepts prefix matches, then returns fallback rules for anything else. | `getDmsZoningRules` at `dms2015RulesMatrix.ts:663-678`; `createFallbackRules` at `:680`. |
| Intent matching is keyword substring (`kw.includes(queryLower)`), returns `null` for unknown intent, and emits `REZONING_REQUIRED` / `Section 42(a)` as the terminal fallback. | `matchLandUseIntent` at `dms2015RulesMatrix.ts:842-910`. |
| `DmsUseEntry` has no machine-readable scale field; conditions are `string[]`. | `DmsUseEntry` at `dms2015RulesMatrix.ts:55-63`; SR1 guest house entry at `:175-180` ("up to 6 guest rooms"). |
| SR1 is the only zone whose guest house row carries the "exceeding 3 guest rooms (up to 6)" ceiling in prose. | `dms2015RulesMatrix.ts:175-180`; SR2/GR rows at `:229`, `:312` differ. |
| The verdict currently runs in the client and renders a badge; there is no route for it. | [`PermitRightsMatrixView.tsx:95`](../../src/components/planning/permitwise/PermitRightsMatrixView.tsx) `matchLandUseIntent`; PermitWise route block has only `zoning-feasibility`, `departure-eval`, `opportunity-eval` at [`server.ts:7038`](../../server.ts), `:7049`, `:7060`. |
| Guest exposure is the existing `GET /api/permitwise/parcels/:sg26/zoning-feasibility` (top-3 primary uses, no additional/consent rows). | `filterForGuestView` at [`PermitFeasibilityService.ts:120`](../../src/services/permitwise/PermitFeasibilityService.ts); route at `server.ts:7038`. |
| `planningLimiter` = 60 req/min; `requireAuth({ structuredErrors: true })` returns `401 UNAUTHENTICATED` on a missing bearer token. | `server.ts:6293-6298`, `:549-556`. |
| No `dms_zoning_schedules` table exists in `src/db` or Drizzle config; the only references are documentation. | `rg "dms_zoning_schedules"` → `FEAT-PERM-001` §8.2 and `01-EVIDENCE-AND-SOURCE-REGISTER.md` only. |
| `AuditAction` is an open union (`| string`), and `AuditLogService.logEvent` accepts `correlationId`. | [`AuditLogService.ts:34-100,263`](../../src/services/audit/AuditLogService.ts). |
| The suite that guards this area is wired and passing (92 tests, 0 failed) on the current tree. | `npm run test:quality`, 2026-10-26, this session. |

INFERENCE: the existing matcher is reusable for string→use resolution, but it cannot be reused as the verdict engine without changing its fail-open fallback. Removing that fallback in place would change the drawer's behaviour for guests; hence the new module resolves through the same mapping data and leaves `matchLandUseIntent` behaviour intact for the existing client path.

---

## 3. Resolved Decisions (owner interview, 2026-10-26)

| ID | Area | Resolution |
|---|---|---|
| `DEC-PERM038-01` | Classification input | Accept `canonicalUse` (preferred), `intentQuery`, or both; the server resolves aliases. `canonicalUse` wins when both are present, and the response reports `matchedVia`. |
| `DEC-PERM038-02` | Verdict model | `primaryVerdict` plus `pathways[]`. `primaryVerdict` is the **most onerous** applicable pathway. |
| `DEC-PERM038-03` | Precedence | `REZONING_REQUIRED` > `CONSENT_REQUIRED` > `DEPARTURE_REQUIRED` > `ADDITIONAL_USE` > `PRIMARY_RIGHT`. |
| `DEC-PERM038-04` | §42(b) boundary | Hybrid but **use-level only**. The engine may emit a `DEPARTURE_REQUIRED` pathway when a use-level ceiling is exceeded; it never computes numeric departure deltas (owned by `PBI-027`). |
| `DEC-PERM038-05` | Statutory source | Versioned in-memory `DMS_2015_RULES_MATRIX` behind a `DmsScheduleRepository` adapter — a **documented deviation** from `FEAT-PERM-001` §8.2's `dms_zoning_schedules` table, which does not exist in code. |
| `DEC-PERM038-06` | Checklist | Curated module keyed by pathway, citation-backed and versioned, exported with `CHECKLIST_PROVENANCE.status = 'CURATED_UNVERIFIED'` until Task 0 legal review. |
| `DEC-PERM038-07` | Route exposure | New route is **authenticated only**. The existing guest `GET zoning-feasibility` surface is unchanged. |
| `DEC-PERM038-08` | UI | `PermitRightsMatrixView` calls the route for authenticated users; add the 10 UI states and a ≥300 ms debounce on intent input. Guest path keeps the local matrix. |
| `DEC-PERM038-09` | Unsupported zones | Fail closed: `status: INSUFFICIENT_EVIDENCE`, `coverage.zoneCovered: false`, **no** `applicationType`. Never fall through to rezoning. |
| `DEC-PERM038-10` | `PBI-026` gate | Engine treats only the 12 matrix zones as covered; coverage outside them is `INSUFFICIENT_EVIDENCE`. Promotion of the gate is a Task 0 dependency, not an assumption. |
| `DEC-PERM038-11` | `RISK-019` | Task 0 statutory diff is a gate. Implementation lands behind a flag; nothing is released until the diff is recorded. Re-verification trigger: **2026-12-01**. |
| `DEC-PERM038-12` | Audit | Route stays stateless and echoes a `correlationId`. No write on read; audit happens at the dossier/export boundary via the existing `AuditLogService`. |
| `DEC-PERM038-13` | Citations | Structured dual citation per pathway: `applicationType` (MPBL `s42(i)`) **and** `schemeReference` (DMS `Item 21(c)`), each carrying `statutoryVersion`, `sourceRef`, `retrievedAt`. |
| `DEC-PERM038-14` | Test oracle | Independent curated fixtures plus a drift assertion against the matrix. Fixtures are reviewed in Task 0; a fixture that merely restates the code proves nothing. |
| `DEC-PERM038-15` | Scale conditions | Add structured `scaleConditions` to accepted `DmsUseEntry` rows. A concept whose scale cannot be assessed returns `status: AMBIGUOUS` with `reason: 'CONDITION_ASSESSMENT_REQUIRED'` — never a silent consent verdict. |
| `DEC-PERM038-16` | Result contract | HTTP `200` with a discriminated `status: 'CLASSIFIED' | 'AMBIGUOUS' | 'INSUFFICIENT_EVIDENCE'`. Transport/auth/rate failures keep `400`/`401`/`403`/`429`. |
| `DEC-PERM038-17` | Rollout | Server flag `PERMITWISE_PREREQUISITE_ENGINE_ENABLED`, **default off**; disabled route returns `503 FEATURE_DISABLED` without touching the matrix. |
| `DEC-PERM038-18` | Exclusions | No Drizzle migration, no by-law watcher (`PBI-035`), no numeric departure engine (`PBI-027`), no paid entitlement integration. |
| `DEC-PERM038-19` | Ledger | Keep `PBI-038` `BLOCKED`; add this plan link and the Task 0 gates; do not promote. |

---

## 4. Scope Boundaries

### In scope (when authorized)

- `src/services/permitwise/dms2015RulesMatrix.ts` — add `DmsScaleCondition`, optional `scaleConditions`, `DMS_SCHEDULE_VERSION`, and an exported `resolveStatutoryUseName()`; refactor the existing private mapping lookup to use it (no behaviour change to `matchLandUseIntent`).
- `src/services/permitwise/DmsScheduleRepository.ts` — thin adapter interface plus in-memory implementation.
- `src/services/permitwise/ConsentPrerequisiteService.ts` — classification, precedence, coverage, result assembly.
- `src/services/permitwise/consentPrerequisiteChecklist.ts` — curated checklist + provenance constant.
- `server.ts` — one route mount behind the flag.
- `src/components/planning/permitwise/PermitRightsMatrixView.tsx` — authenticated server call, debounce, state handling.
- `scripts/pbi038.consent_prerequisite.test.ts` + `package.json` `test:quality` registration.
- Documentation sync: `FEAT-PERM-001` (requires separate approval — see G-0.5), this plan, `14-SPECIFICATION-UPDATE-REGISTER.md`.

### Out of scope

- Numeric departure deltas, coverage/FAR/height variance maths (`PBI-027`).
- Statutory hard blockers (`PBI-029`).
- Opportunity scoring (`PBI-028`) and dossier generation (`PBI-032`).
- New persistence, Firestore collections, Drizzle tables or migrations.
- Guest exposure of consent/additional schedules (unchanged `FEAT-PERM-001` §9 tier).
- Paid entitlement or export gating.
- Automated by-law change detection (`PBI-035`).

---

## 5. Task 0 Gates (must close before Task 1)

> **Fill-in worksheets:** [`2026-10-26-pbi-038-task0-gate-worksheets.md`](2026-10-26-pbi-038-task0-gate-worksheets.md) — G-0.1 amendment-diff questions and G-0.2 per-row review of all 130 coded rows, generated from the matrix. The worksheets close nothing; they exist so the reviewer signs specific rows instead of a general promise.

> **Pre-implementation finding (2026-10-26, `SRC-062`/`SRC-063` — preliminary, no gate closed):** the first source read contradicts three assumptions this plan relies on.
>
> 1. **Zone vocabulary.** The current scheme and the live CoCT zoning feed use **`R1`/`R2`**, not `SR1`/`SR2`; `getDmsZoningRules('R1')` returns fallback rules and `DMS_2015_RULES_MATRIX['R1']` is `undefined`. Fixtures that use only `SR1` would not exercise the production vocabulary.
> 2. **R1 tiers.** *Home occupation* and *open space* are not primary uses (additional and consent respectively), and the R1 consent list has 22 entries, not 6.
> 3. **Guest-house ceiling.** The 2025 `guest house` definition sets no 6-room ceiling; it is defined as exceeding the B&B cap of **3 rooms / 6 paying guests** (`Item 24(a)`). Acceptance tests 2–3 (`guest_rooms: 6 → SATISFIED`, `9 → DEPARTURE_REQUIRED`) assert a rule that is not in the fetched text.
>
> **Consequence:** Task 1 fixtures, Task 2 `scaleConditions` and the `DMS_SCHEDULE_VERSION` value are blocked until G-0.1/G-0.2 close. The enum, verdict precedence and route contract are unaffected. This note changes no decision in §3 and closes no gate; worksheet §1.1 records the evidence.

| Gate | Question | Owner | Evidence required | Blocks |
|---|---|---|---|---|
| **G-0.1** | Does the 2026 Amendment By-law (wef 2026-09-11, further commencement 2026-12-01 per `RISK-019`) change any primary/additional/consent row in the 12-zone matrix? | Legal / Town Planning Lead | Dated diff note against `RISK-019`; either "no change for the 12 zones" with the sections compared, or the corrected rows | Tasks 2–4 and any release |
| **G-0.2** | Is each of the 12 zones' use tables faithful to the gazetted scheme (not the seed brief)? | Town Planning Lead | Per-zone sign-off table with source page/section per row | Tasks 2, 5; `coverage.zoneCovered` claims |
| **G-0.3** | Is the curated submission checklist legally adequate, and is the disclaimer sufficient under `RES-022`? | Legal Counsel / Planning Lead | Reviewed checklist text; `CHECKLIST_PROVENANCE` flipped to `VERIFIED` with reviewer + date, or edits applied | Any response that returns a checklist |
| **G-0.4** | Does the plan accidentally rely on Proposed `ADR-0017` or treat `RES-022` as resolved? | Owner / Architect | Recorded QDR acknowledgement that the route does not ratify `ADR-0017` and `RES-022` remains `RESEARCH_REQUIRED` | Task 5 |
| **G-0.5** | Reconcile `CONSENT_USE_REQUIRED` (backlog) vs `CONSENT_REQUIRED` (`FEAT-PERM-001` §6.1 FR-6, matrix `RegulatoryStatus`), and add the checklist requirement to the feature spec | Owner + docs-writer | Explicit edit approval for `FEAT-PERM-001`; the edit records the synonym and the checklist FR | Release; spec-completeness claim |

**Canonical enum ruling for this plan (no code change):** `CONSENT_REQUIRED` is the machine value, because it is the existing `RegulatoryStatus` member ([`dms2015RulesMatrix.ts:85`](../../src/services/permitwise/dms2015RulesMatrix.ts)) and the value specified by `FEAT-PERM-001` FR-6. `CONSENT_USE_REQUIRED` is a **backlog/display synonym only** and must not be introduced as a second enum member.

**Gate handling rule:** if G-0.1 finds a material change, the matrix update is its own reviewed change before the engine is built — never a silent side-effect of "finishing the feature". If G-0.2 fails for a zone, that zone leaves the covered set and the coverage constant is reduced accordingly.

### 5.1 Gate status census (2026-10-30)

| Gate | Status | Recorded by / when | Evidence |
|---|---|---|---|
| G-0.1 | `OPEN` | — | Worksheet §2; gazetted DMS text and the standalone 2026 amending instrument still `NOT FETCHED` (worksheet §2.1) |
| G-0.2 | `OPEN` | — | Worksheet §3; 130/130 coded rows unticked; `R1↔SR1` key/alias decision outstanding |
| G-0.2b (worksheet sub-gate) | `OPEN` | — | Guest-house ceiling to be withdrawn pending official text; B&B `guests` metric missing from `DmsScaleMetric` |
| G-0.3 | `OPEN` | — | Closing artifact: reviewed checklist + `CHECKLIST_PROVENANCE` → `VERIFIED` with reviewer + date; depends on `RES-022` disposition |
| G-0.4 | **`CLOSED` 2026-10-30** | Owner sign-off via explicit instruction in the 2026-10-30 PRAR-X orchestration session; recorded by the session's planning lane | The required evidence was already on record: QDR-067 "Scope and approval" states `RES-022` remains `RESEARCH_REQUIRED` and `ADR-0017` remains Proposed, not ratified ([`DECISION-RECORDS.md:809-816`](../engineering/DECISION-RECORDS.md)). Only the mapping of that record to this gate was missing. |
| G-0.5 | `OPEN` | — | Closing artifact: explicit edit approval for `FEAT-PERM-001` recording the `CONSENT_USE_REQUIRED` synonym (ruling made at QDR-066, `DECISION-RECORDS.md:806`) plus the checklist FR |

**Boundary:** G-0.4's closure is the only status change recorded here. Implementation approval remains `NOT GRANTED`: promotion still requires the remaining gates closed **and** an explicit owner instruction naming `PLAN-2026-10-26-PBI-038-CONSENT-PREREQUISITE-ENGINE` (§5.1 does not substitute for either).

---

## 6. Target Contract

### 6.1 Types (new module; names final unless a reviewer objects)

```ts
export type DmsScaleMetric = 'guest_rooms' | 'bedrooms' | 'floor_area_sqm' | 'children';

export interface DmsScaleCondition {
  metric: DmsScaleMetric;
  max?: number;
  min?: number;
  citation?: string;
}

export type PrerequisiteVerdict =
  | RegulatoryStatus            // PRIMARY_RIGHT | ADDITIONAL_USE | CONSENT_REQUIRED | REZONING_REQUIRED
  | 'DEPARTURE_REQUIRED'
  | 'INSUFFICIENT_EVIDENCE';

export interface StatutoryCitation {
  citation: string;             // e.g. 'Section 42(i) Consent Use'
  sourceRef: string;            // e.g. 'CoCT MPBL Item 21(c)'
  statutoryVersion: string;     // DMS_SCHEDULE_VERSION
  retrievedAt: string;          // ISO 8601
}

export interface PrerequisitePathway {
  verdict: PrerequisiteVerdict;
  basis: 'USE_CLASSIFICATION' | 'USE_SCALE_CEILING';
  applicationType?: StatutoryCitation;
  schemeReference: StatutoryCitation;
}

export interface ConsentPrerequisiteResult {
  status: 'CLASSIFIED' | 'AMBIGUOUS' | 'INSUFFICIENT_EVIDENCE';
  correlationId: string;
  sg26: string;
  zoning: { code: string; name: string; category: DmsZoneCategory };
  concept: { resolvedStatutoryUse?: string; matchedVia: 'CANONICAL' | 'ALIAS' | 'NONE' };
  primaryVerdict: PrerequisiteVerdict | 'AMBIGUOUS';
  pathways: PrerequisitePathway[];
  conditionAssessment?: 'SATISFIED' | 'NOT_SATISFIED' | 'NOT_ASSESSABLE';
  checklist?: ChecklistItem[];                  // CLASSIFIED only
  ambiguity?: { reason: 'UNKNOWN_INTENT' | 'MULTIPLE_USE_MATCHES' | 'CONDITION_ASSESSMENT_REQUIRED'; candidates?: string[] };
  coverage: { zoneCovered: boolean; matrixZones: number; matrixVersion: string };
  statutoryNotice: string;
  evaluatedAt: string;
}
```

`ChecklistItem = { id: string; label: string; required: boolean; citation: StatutoryCitation | null }` — `citation: null` is permitted only for procedural items (e.g. "signed owner authorisation") and must carry a `note` naming why no statutory clause applies.

### 6.2 Route

`POST /api/permitwise/parcels/:sg26/consent-prerequisite` — `planningLimiter` + `requireAuth({ structuredErrors: true })`.

```jsonc
// request
{
  "canonicalUse": "Guest house",           // optional
  "intentQuery": "guest house 6 rooms",    // optional; at least one required
  "scale": { "guest_rooms": 6 }            // optional
}
```

| Situation | HTTP | `code` / `status` |
|---|---|---|
| Flag off | 503 | `FEATURE_DISABLED` |
| Missing/invalid SG26 | 400 | `INVALID_SG26_CODE` |
| Neither `canonicalUse` nor `intentQuery` | 400 | `MISSING_CONCEPT` |
| `scale` value not a finite positive number | 400 | `INVALID_SCALE` |
| No/invalid bearer token | 401 | `UNAUTHENTICATED` |
| Rate limited | 429 | `RATE_LIMITED` |
| Zone outside the 12 | 200 | `status: INSUFFICIENT_EVIDENCE` |
| Intent resolves to nothing | 200 | `status: INSUFFICIENT_EVIDENCE`, reason `UNKNOWN_INTENT` |
| Multiple statutory uses match | 200 | `status: AMBIGUOUS`, reason `MULTIPLE_USE_MATCHES` |
| Scale required but absent/insufficient | 200 | `status: AMBIGUOUS`, reason `CONDITION_ASSESSMENT_REQUIRED` |
| Resolved | 200 | `status: CLASSIFIED` + checklist |

`correlationId` = `x-trace-id` when present, else a generated `prereq_<timestamp>_<rand>`; echoed in the body and never persisted by this route.

### 6.3 Checklist module

Keyed by verdict, each item citation-backed:

- `CONSENT_REQUIRED` — consent application form; motivating affidavit; site development plan; neighbour notification evidence (where applicable); service/utility confirmation; owner authorisation.
- `REZONING_REQUIRED` — rezoning application form; motivation report; land-use/transport commentary; public participation record; owner authorisation.
- `DEPARTURE_REQUIRED` (use-level) — departure application form; motivation limited to the use-level condition; plans; owner authorisation.

Every item is `required: true` until G-0.3 says otherwise. The response also returns `CHECKLIST_PROVENANCE` so a caller can see it is unreviewed.

---

## 7. TDD Tasks

Every task is Red → Green → Refactor. Test runner: `npx tsx --test scripts/pbi038.consent_prerequisite.test.ts`. Do not use `vitest`, and do not assert on file text.

### Task 1 — Failing suite (Red)

Create `scripts/pbi038.consent_prerequisite.test.ts` with independent fixtures (not imported from the matrix) and the drift assertion:

1. SR1 + `"guest house"` → `CLASSIFIED`, `primaryVerdict: 'CONSENT_REQUIRED'`, `applicationType.citation === 'Section 42(i) Consent Use'`, `schemeReference.sourceRef === 'CoCT MPBL Item 21(c)'`.
2. SR1 + `"guest house"` + `scale.guest_rooms: 6` → still `CONSENT_REQUIRED`, `conditionAssessment: 'SATISFIED'`.
3. SR1 + `"guest house"` + `scale.guest_rooms: 9` → `DEPARTURE_REQUIRED` pathway, `basis: 'USE_SCALE_CEILING'`, **no** numeric delta in the payload.
4. SR1 + `"guest house"` without scale → `AMBIGUOUS`, `CONDITION_ASSESSMENT_REQUIRED`, no checklist.
5. Unsupported zone `"XX9"` → `INSUFFICIENT_EVIDENCE`, `coverage.zoneCovered === false`, `applicationType` absent on every pathway.
6. Unknown intent `"helipad"` → `INSUFFICIENT_EVIDENCE`, `UNKNOWN_INTENT` — **not** `REZONING_REQUIRED` (this is the regression that matters).
7. `"warehouse"` on SR1 → `REZONING_REQUIRED` (genuine negative).
8. `"granny flat"` on SR1 → `ADDITIONAL_USE`, no consent pathway.
9. Route: missing bearer → 401 `UNAUTHENTICATED`; flag off → 503 `FEATURE_DISABLED`; missing concept → 400 `MISSING_CONCEPT`; invalid scale → 400 `INVALID_SCALE`; valid request → 200 and `correlationId` echoed from `x-trace-id`.
10. Drift guard: for each of the 12 zones, every fixture use name exists in the matrix with the fixture's expected verdict; a mismatch fails with the zone and use named.
11. No leakage: response JSON contains no `AGENTS.md`/`§` governance markers and no `surface-950`.

**Done:** suite fails for the right reason (module missing), and the fixture table is reviewable by the planning lead under G-0.2.

### Task 2 — Schedule types and resolver extraction

- Add `DmsScaleCondition`, `DmsScaleMetric`, optional `scaleConditions` to `DmsUseEntry`.
- Add `export const DMS_SCHEDULE_VERSION = 'DMS-2015+2026-amendment@2026-10-26'` (value confirmed by G-0.1; see `RISK-019`).
- Add `export function resolveStatutoryUseName(query: string): string | null` and refactor `matchLandUseIntent` to call it. Existing PBI-026 tests must stay green unchanged.
- Populate `scaleConditions` only where G-0.2 signed the row (initially: SR1 guest house `{ metric: 'guest_rooms', max: 6 }` if confirmed).

**Done:** `pbi026` suite still passes with zero edits to its assertions; new resolver has direct unit tests.

### Task 3 — `DmsScheduleRepository`

`src/services/permitwise/DmsScheduleRepository.ts`:

```ts
export interface DmsScheduleRepository {
  readonly version: string;
  readonly zoneCodes: readonly string[];
  getZone(code: string): DmsZoneRules | null;   // null = uncovered, never fallback rules
}
export class InMemoryDmsScheduleRepository implements DmsScheduleRepository { /* wraps DMS_2015_RULES_MATRIX */ }
```

`getZone` must return `null` for unknown codes — the fail-closed contract starts here. The interface is the seam for a future Drizzle-backed store; **no migration is written in this plan**.

**Done:** test proves `getZone('XX9') === null` and `zoneCodes.length === 12`.

### Task 4 — `ConsentPrerequisiteService`

Resolution order: `canonicalUse` → alias table → `intentQuery` → alias table → none.

Rules:

- Coverage check **before** any classification (G-0.2 set).
- Build every applicable pathway; `primaryVerdict` = max by `DEC-PERM038-03` precedence.
- Scale condition present but not supplied → `AMBIGUOUS` / `CONDITION_ASSESSMENT_REQUIRED`.
- Scale exceeds `max` → add `DEPARTURE_REQUIRED` pathway with `basis: 'USE_SCALE_CEILING'` and a `note` stating numeric departure computation belongs to `PBI-027`.
- Multiple distinct statutory uses matched from free text → `AMBIGUOUS` / `MULTIPLE_USE_MATCHES` with candidates; no checklist.
- Emit `statutoryNotice` from the matrix, never a second copy of the disclaimer.

**Done:** tests 1–8 pass; every pathway carries both citations.

### Task 5 — Checklist module

`consentPrerequisiteChecklist.ts` with `CHECKLIST_PROVENANCE = { status: 'CURATED_UNVERIFIED', version: '1', reviewedAt: null, reviewer: null }`. Returned only for `CLASSIFIED`. G-0.3 flips it to `VERIFIED`; the code must not hardcode `VERIFIED` before then.

**Done:** test asserts `CLASSIFIED` includes a non-empty checklist and `AMBIGUOUS`/`INSUFFICIENT_EVIDENCE` include none; provenance is `CURATED_UNVERIFIED` on the current tree.

### Task 6 — Route handler and mount

- `handleConsentPrerequisiteRequest(req, res, deps)` in the service file, mirroring `handleZoningFeasibilityRequest`'s structural typing (no Express import in the service).
- `server.ts`: read `PERMITWISE_PREREQUISITE_ENGINE_ENABLED === 'true'` at request time (not module load), return `503 FEATURE_DISABLED` when off, otherwise delegate with `adminApp` and `CADASTRE_PARCELS_STORE` for zone lookup only.
- No audit write in the route (`DEC-PERM038-12`).

**Done:** tests 9 pass; existing PermitWise routes unchanged; `npx tsc --noEmit` clean.

### Task 7 — Client refactor

In `PermitRightsMatrixView.tsx`:

- Authenticated + flag-enabled: call the route, debounce ≥300 ms, render the verdict card (verdict badge, resolved use, pathway list, dual citations, condition assessment, checklist disclosure, ambiguity/coverage chips) and an expandable evidence panel.
- Guest: unchanged local matrix path (top-3 primary uses, paywall).
- Handle the 10 UI states explicitly: loading, success, empty (no pathways), error, unauthorized, forbidden, offline, slow (>3 s hint), retry, partial failure (route OK but checklist missing).
- Never render `§` governance markers in UI text.

**Done:** component test asserts authenticated path issues exactly one request after the debounce and renders the citation text; no request is issued for guests.

### Task 8 — Registration and documentation sync

- Append `scripts/pbi038.consent_prerequisite.test.ts` to `package.json` `test:quality`.
- Sync `FEAT-PERM-001` **only after G-0.5 approval**; otherwise record the pending edit in `14-SPECIFICATION-UPDATE-REGISTER.md`.
- Update `15-NEXT-WORK-QUEUE.md` on completion with the wired command and the actual count — no count is claimed before it runs.

---

## 8. Acceptance Traceability

| Backlog / spec acceptance | Task | Assertion |
|---|---|---|
| SR1 + "Guest House (6 rooms)" → consent, citing MPBL `s42(i)` and DMS chapter | 1.1–1.2 | `applicationType.citation`, `schemeReference.sourceRef` |
| Checklist returned with the classification | 1.1, 5 | non-empty `checklist`, provenance present |
| Rezoning discriminated from consent | 1.7 | `REZONING_REQUIRED` with `Section 42(a)` |
| §42(b) not conflated with numeric departure | 1.3, 4 | `DEPARTURE_REQUIRED` only at use-level; no delta fields |
| Unknown zone/use never permitted or "rezoning by default" | 1.5–1.6 | `INSUFFICIENT_EVIDENCE` |
| Verdict authority is server-side | 6, 7 | route test + client issues request |
| `FEAT-PERM-001` §9 guest tier unchanged | 7 | no request for guests |

---

## 9. Quality Gates (run and paste tails)

```
npx tsc --noEmit
npx eslint "src/" --quiet
npm run test:quality        # must include the new suite and its actual count
npm run security:scan
npm run security:gate
npm run compliance:check
npm run docs:links
npm run governance:gate -- --dir .
```

Plus `git diff --stat` review for unrelated churn (the working tree already contains unrelated map/`server.ts` edits — they must not be absorbed into this task's diff).

---

## 10. Authorization Boundary & Ledger Disposition

- This document authorizes **nothing**. It records decisions and a sequence.
- `PBI-038` remains `§1.D BLOCKED` with this plan attached and G-0.1…G-0.5 listed.
- `FEAT-PERM-001` is **not** edited by this authoring task; G-0.5 owns that edit.
- No ADR is accepted: `ADR-0017` stays Proposed; `RES-022` stays `RESEARCH_REQUIRED`; `RISK-019` stays open.
- Starting Task 1 requires: G-0.1…G-0.5 closed **and** an owner instruction naming this Plan ID.

---

## 11. Residual Risks

| Risk | Consequence | Mitigation |
|---|---|---|
| G-0.1 reveals a 2026 amendment affecting a covered row | Verdicts would be knowingly stale | Matrix update is a separate reviewed change; `DMS_SCHEDULE_VERSION` must change with it |
| Curated checklist ships unreviewed | Legal exposure in a paid artifact | `CURATED_UNVERIFIED` is returned to callers; no dossier export may consume it before G-0.3 |
| Scale conditions are incomplete for non-SR1 zones | Silent consent verdicts | `AMBIGUOUS` / `CONDITION_ASSESSMENT_REQUIRED` is the default when a condition cannot be evaluated |
| Client keeps a local path | Temporary verdict divergence | Guest path is display-only; the authenticated path is the only auditable one, and the doc records the boundary |
| Flag-off drift | Route exists but is dead | Test 9 pins `503 FEATURE_DISABLED`; release checklist names the env var |

---

*End of Plan — `PLAN-2026-10-26-PBI-038-CONSENT-PREREQUISITE-ENGINE`*
