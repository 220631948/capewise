<!--
FILE: docs/plans/2026-10-15-pbi-028-opportunity-scoring-engine.md
PURPOSE: Historical TDD plan and current acceptance-gap record for PBI-028 / FEAT-PERM-003. Distinguishes implemented scenario calculations from verified parcel evidence, statutory acceptance and architectural approval.
LAST-VERIFIED: 2026-10-31 (plan-executability pass `SPEC-UPDATE-073`: §8–§12 added (Tier-2 review, acceptance traceability, quality gates + measured baseline, authorization boundary, residual risks), §7.6 given a Task 6 test matrix, and §7.10's own overstatement corrected. Scenario calculations exist; authoritative evidence and ADR-0025 ratification do not.)
AUTHORITY: Historical implementation plan; current readiness and evidence gates are owned by the queue and feature brief.
CHANGE NOTES:
  - 2026-10-31 (plan-executability pass, `SPEC-UPDATE-073`, documentation-only — **authorizes nothing**): built on §7 rather than repeating it. **(a)** §7.6 gained a 9-row **Task 6 test matrix** derived from all 26 existing cases: four **rewrites** (`:206` slope, `:180` GFA, `:217` infrastructure, `:227` synergy — each currently asserts behaviour QDR-082 forbids) and five new assertions (confidence present, partial-verification re-normalization distinct from the fixed sum `:233` pins, `DATA_UNAVAILABLE` tagging, **missing data must never raise the score**, limitations text `:831-837`). **(b)** The transit case was initially mis-classified as a fifth imputation and is **excluded** — `:166` passes an explicit `transitDistanceM = 850` and 25 is the lowest band, so it is a mapped input, not a substituted default. **(c)** `STATUTORILY_BLOCKED` is not merely unassigned but **unreachable**: `:719` requires `SERVER_VERIFIED_SPATIAL` while the mounted store declares `DEMO_FIXTURE_CADASTRE` (`cctOpenDataClient.ts:221`), and the two existing assertions (`:567`, `:698`) are `notEqual` — they certify the branch is dead. **(d)** Five **hardcoded mirror weights** in `OpportunityScoreCard.tsx:382,:403,:424,:445,:466` must move with any re-normalized composite; the card renders neither `dimensionProvenance` nor `evidenceStatus`, so `confidenceScore` has no display surface. **(e)** §7.10's claim that four error codes were absent from `docs/API_CONTRACTS.md` was **wrong for three of them** (`:51`, `:61`, `:75`, `:78`, `:80`); only `INVALID_SG26` is undocumented, and the sibling service uses a different string (`INVALID_SG26_CODE`, `StatutoryHardBlockerService.ts:383`). **(f)** A **second** self-promotion instruction was found at §3 `:123` and struck, and the §5.3 spec edit was **reassigned to the owner** — `FEAT-PERM-003:79` asserts weights ratified via a colliding register ID, which is `CONFLICT-026`, not an agent task. **(g)** Task 1 items 5–6 marked **contested**: they assert the open AC 2 divergence recorded at `API_CONTRACTS.md:78`/`:80`. **(h)** §10 records the bounds that exist and states that **no latency or payload budget exists anywhere in the repository**, with §7 AC 5 owning that rule; no figure was invented. **(i)** §7.11 adds the ADR-0025 Tier-3 obligations **conditional on `G-0.28-A`** with zero drafted legal wording (`RES-022` is `RESEARCH_REQUIRED`), noting the ADR's four regression checks already run under `test:quality`. Plan remains `PLAN_DRAFT` / `PARTIAL-BLOCKED`.
  - 2026-10-31 (reconcile audit, `SPEC-UPDATE-070`, documentation-only — no authorization gained): **(1)** The plan's closing sentence "PBI-028 is complete and verified" is **withdrawn** as false — `05-PRODUCT-BACKLOG.md:97` records `PARTIAL` and `15-NEXT-WORK-QUEUE.md:170` records `BLOCKED`. **(2)** §4's instruction to "Promote PBI-028 to §1.A NOW READY (#1)" is **struck as void**: promoting a `BLOCKED` row is owner-only (`AGENT_TASK_PROTOCOL.md` §8, `AGENTS.md` §21.1), and it presupposes an ADR ratification that has not occurred. The `SPEC-UPDATE-041` reference is a **colliding identifier** (register `:591` = Firestore `impersonation_logs`), not this plan's row. **(3)** DEC-PERM028-14 / **QDR-082 was approved but has no task, no acceptance criterion, and no test — and the code does the opposite**: `DATA_UNAVAILABLE` has 0 occurrences in `src/`+`scripts/`, `confidenceScore` is absent from `OpportunityEvaluationResult` (`:181-199`), weights are hardcoded unconditionally at `:647-652` so `dimensionProvenance` (`:674-693`) cannot influence them, and missing inputs are **imputed favourably** (slope→100 `:509-512`, GFA→100 `:478-484`, infrastructure→75 `:527`, synergy→70 `:546`, ~~transit→25 `:419`~~). Added as executable **Task 6 (§7.6)**. *Correction to this bullet, 2026-10-31 same day: transit was listed in error. The `:419` branch maps an explicitly supplied distance (the test passes `transitDistanceM = 850`) and 25 is the **lowest** band, so it is not a substituted favourable default. Kept visible rather than deleted so the reasoning trail survives — see §7.6.* **(4)** DEC-PERM028-12's "formally ratify ADR-0025" is **not satisfied** — the ADR is still `Proposed (Gate 2 Pending)` at its `:10`, and the plan already contradicts itself (`:33` says Proposed, `:61`/`:100` say ratified); recorded as Task 0 gate `G-0.28-A`. `STATUTORILY_BLOCKED` is in the type union (`:179`) but **never assigned**, so DEC-08/10's fatal branch is unimplemented. **(5)** In-Scope and Tasks 2–3 listed already-shipped work as pending (`:247-395`, `:84-105`, `:961-1037`, `server.ts:7318-7323`); §7.2 corrects that. **(6)** Patterns 3/4 were never applied here (no EPSG:4326/Null-Island text, no `DEMO_FIXTURE_CADASTRE` badge) and `RISK-010` was unreferenced. **(7)** Citations corrected in §7.3 (`:622-652`→`:647-652`; `server.ts:7184` is the report-seal route; the `AGENTS.md §12` route mandate cited at `:26` does not exist; the recovery anchor is absent). Plan remains `PLAN_DRAFT` / `PARTIAL-BLOCKED`.
  - 2026-10-31: Corrected the synthetic-store wiring qualification at 1894b18; recorded recovered interview intent and remaining acceptance deltas. No implementation or ADR approval.
  - 2026-10-28: Qualified the historical readiness claim; retained the earlier plan as evidence.
-->

# Implementation Plan — `PBI-028`: Development Potential & Opportunity Scoring Engine (`FEAT-PERM-003`)

> **For Autonomous Coding Agents:** Every task follows strict **Red-Green-Refactor** cycles using `node:test` + `node:assert/strict` + `npx tsx`. Never use `vitest` or `fs.readFileSync` text assertions.

---

## Document Control

| Field | Value |
|---|---|
| **Plan ID** | `PLAN-2026-10-25-PBI-028-OPPORTUNITY-SCORING-RECONCILIATION` |
| **Queue Item** | `15-NEXT-WORK-QUEUE.md` §1.D `BLOCKED` — `PBI-028` (`P1`, score `45/60`, `WAVE-3`) |
| **Parent Specification** | [`docs/features/permitwise/FEAT-PERM-003-development-opportunity-matrix.md`](../features/permitwise/FEAT-PERM-003-development-opportunity-matrix.md) |
| **Governing ADRs** | [`docs/decisions/ADR-0025-explainable-scoring-and-ai-boundaries.md`](../decisions/ADR-0025-explainable-scoring-and-ai-boundaries.md), [`docs/decisions/ADR-0017-permitwise-modular-architecture.md`](../decisions/ADR-0017-permitwise-modular-architecture.md) |
| **Test Runner Mandate** | `npx tsx --test <test-file>` (`node:test` + `node:assert/strict`) |
| **Route Architecture Mandate** | Centralized Express routes in `server.ts` (`AGENTS.md` §12) |
| **Service Layer Mandate** | Modular domain service in `src/services/permitwise/OpportunityScoringService.ts` |

**Current qualification (2026-10-31): PARTIAL/BLOCKED.** FACT at `1894b18`: the mounted
route injects `CADASTRE_PARCELS_STORE` and its provenance (`server.ts:7318–7323`). The store
is explicitly synthetic (`src/source_connectors/cctOpenDataClient.ts:215–225`), not verified
municipal evidence. Legal applicability and verified PT-area/parking evidence remain open;
[`ADR-0025`](../decisions/ADR-0025-explainable-scoring-and-ai-boundaries.md) remains Proposed.
The 2026-10-25 readiness, ratification and full-acceptance claims below are historical,
not current authorization. See the [recovery checklist](2026-10-27-implementation-and-validation-plan.md#G-merge-train-recovery-checklist-2026-10-28).

### Recovered interview intent and acceptance delta — 2026-10-31

The interrupted 2026-10-30 interview selected the following desired behavior. These choices
do not validate sources, approve the Proposed ADR, or authorize product edits. The current
planning-only batch and edit boundary are recorded in [QDR-077/078](../engineering/DECISION-RECORDS.md#qdr-077--bounded-planning-batch-2026-10-31).

| Intended behavior | Source-inspected gap at `1894b18`; proof still required |
|---|---|
| Document 05 priority **45/60** governs | This is portfolio priority, not the 0–100 property score or approval of MCDA weights. Retain the unresolved architectural/source gates. |
| Caller-supplied inputs with provenance only | Keep scenario inputs labeled as caller-reported; demo-store resolution must not become authoritative evidence. Verify mixed-input provenance and limitations rather than infer source validation from route wiring. |
| Score per proposed land-use class | The use class affects parking quantities (`OpportunityScoringService.ts:422–437`), while the weighted score uses the five shared dimensions (`:622–652`). Define the per-use rubric and acceptance cases before implementation; do not invent one in this reconciliation. |
| Missing inputs produce low-confidence scores | Missing GFA/slope currently default their dimensions to 100 (`:478–484`, `:509–512`); provenance disclosures are not an explicit confidence result. Define confidence semantics and tests without inventing numeric thresholds. |

**Remaining acceptance work:** the proposed-use parking branch still returns numeric quotas
without verified PT-area evidence (`src/services/permitwise/OpportunityScoringService.ts:422–437`),
contrary to the [feature brief's evidence gate](../features/permitwise/FEAT-PERM-003-development-opportunity-matrix.md#51-scenario-envelope-and-parking).
Its existing tests expect numeric quotas, so a green arithmetic suite is not feature acceptance.
No statutory verdict, source licence, deployed behavior or full-feature completion is established.

**Bounded documentation checklist (PLAN mode, QDR-078):** correct this qualification; record
the selected batch and map criterion in their existing owners; repair related RES-004 links;
validate links, scope and secrets; checkpoint remaining work. PBI-015/PBI-013 owner-plan
recovery from `19cd853` remains a subsequent planning unit, not a reason to create new plans.

**Historical disposition (2026-10-25, SPEC-UPDATE-041): NOW READY was claimed.** Socratic interview resolved all outstanding readiness gaps: dual-mode cadastre resolution (`CADASTRE_PARCELS_STORE` vs caller scenario simulation), integration with `StatutoryHardBlockerService`'s two-tier blocker taxonomy (`STATUTORILY_BLOCKED` vs `POTENTIAL_BLOCKER_REQUIRES_REVIEW`), DMS Table 13 land use parking bay math with strict null fallback, ratification of ADR-0025 MCDA weights (30/25/20/15/10), reconciliation of 45/60 backlog score, and explicit `dimensionProvenance` audit mapping. Ready for execution.

---

## 1. Goal & Business Problem

Property developers, investors, and land syndicators in Cape Town evaluate acquisition targets by estimating unutilized development headroom, statutory building envelopes under the City of Cape Town Development Management Scheme (DMS 2015), and location-specific infrastructure/transit advantages.

Currently, this process requires tedious manual cross-referencing of zoning parameters, parking overlay zones (PT1/PT2 under DMS 2015 Chapter 15), and infrastructure servicing capacity.

`PBI-028` establishes the **Development Potential & Opportunity Scoring Engine**:
1. **Statutory Envelope & Headroom Calculation:** Computes permissible ground coverage, maximum floor factor (FAR), permissible Gross Floor Area (GFA), maximum height, and unutilized zoning headroom ($\max(0, \text{GFA}_{\text{permissible}} - \text{GFA}_{\text{existing}})$).
2. **PT1/PT2 Transit Parking Relief:** Determines off-street parking bay requirements based on DMS 2015 Chapter 15 overlay zones (PT2 = 0 minimum bays, PT1 = 50% bay reduction, Standard = 100% baseline).
3. **Explainable MCDA Opportunity Scoring (ADR-0025):** Evaluates a transparent 5-factor Multi-Criteria Decision Analysis composite score (0–100):
   - Zoning Bulk & Headroom (30%)
   - Infrastructure Servicing Capacity (25%)
   - Transit-Oriented Development & PT Parking Relief (20%)
   - Topography & Slope Buildability (15%)
   - Surrounding Land Use Compatibility / Synergies (10%)
4. **Deterministic Hard Blocker Capping (ADR-0025):** Pre-flight fatal flaw filter (Heritage demolition prohibition, Coastal setback line, 1:50-year floodline velocity corridor, title deed restriction, or municipal wastewater connection moratorium). If triggered, caps composite score at $\le 25/100$, flags `STATUTORILY_BLOCKED`, and preserves transparent raw sub-scores for auditability.
5. **Secure Express API Endpoint:** `POST /api/permitwise/parcels/:sg26/opportunity-eval` mounted in `server.ts` protected by `planningLimiter`, `requireAuth()`, and fail-closed token validation.

---

## 2. Resolved Design Decisions (Confirmed in `/grill-me` Interview)

| Decision ID | Area | Confirmed Resolution |
|---|---|---|
| **DEC-PERM028-01** | API Route & Parcel Scope | Scope PBI-028 strictly to single-parcel statutory headroom & scoring via `POST /api/permitwise/parcels/:sg26/opportunity-eval`. Defer multi-parcel `ST_Union` assembly to `PBI-030`. |
| **DEC-PERM028-02** | Authoritative MCDA Weights | Adopt `ADR-0025`: Zoning 30%, Infrastructure 25%, Transit/PT 20%, Slope 15%, Synergy 10% (municipal water/sewer servicing constraints are critical statutory gates in Cape Town). |
| **DEC-PERM028-03** | Existing Built GFA Baseline | If `existingBuiltGfaSqm` is omitted, treat as greenfield/vacant (100% headroom); if supplied, compute $\text{headroom} = \max(0, \text{GFA}_{\text{max}} - \text{GFA}_{\text{existing}})$ and score as $(\text{headroom} / \text{GFA}_{\text{max}}) \times 100$. |
| **DEC-PERM028-04** | Transit & PT Parking Relief | Multi-factor scale: `PT2` = 100 (0 parking bays); `PT1` = 75 (50% parking reduction); `STANDARD` with transit proximity $\le 500$m = 50; `STANDARD` remote ($> 500$m or unknown) = 25 (100% parking requirement). |
| **DEC-PERM028-05** | Infrastructure & Moratoriums | Discrete tiers: `OPTIMAL` = 100, `ADEQUATE` = 75, `CONSTRAINED` = 40. A `CRITICAL_MORATORIUM` flag (e.g. Potsdam sewer capacity freeze) acts as a Tier 1 hard blocker (capping score $\le 25$). |
| **DEC-PERM028-06** | Topography & Slope Buildability | Discrete slope decay curve: $<5\%$ = 100, $5\%-10\%$ = 85, $10\%-15\%$ = 60, $15\%-25\%$ = 30, $>25\%$ = 10. Missing slope defaults to flat ($<5\% \implies 100$). |
| **DEC-PERM028-07** | Land Use Compatibility / Synergy | Discrete tiers: `HIGH` (mixed-use/retail node) = 100, `MODERATE` (standard residential/amenity within 1km) = 70, `LOW` (isolated/monocultural) = 40. Default = `MODERATE` (70). |
| **DEC-PERM028-08** | Blocker Sub-Score Transparency | When a Tier 1 statutory hard blocker is present, preserve raw sub-scores in `subScores` for complete explainability, cap `opportunityScore` at $\le 25$, and set `verdict: "STATUTORILY_BLOCKED"` with explicit blocker citations. |
| **DEC-PERM028-09** | Dual-Mode Input Resolution | If `siteAreaSqm` or `baseZoningCode` are omitted, resolve authoritatively from `CADASTRE_PARCELS_STORE` via `:sg26` / erf number matching (`evidenceStatus: 'AUTHORITATIVE_CADASTRE'`). If caller supplies them, treat as a what-if scenario simulation (`evidenceStatus: 'USER_SUPPLIED_UNVERIFIED'`). Fail with HTTP 400 `MISSING_PARCEL_FACTS` if not found in store and omitted by caller. |
| **DEC-PERM028-10** | Tiered Evidence Verdict | Under `AUTHORITATIVE_CADASTRE`, a `FATAL_BLOCKER` evaluated by `StatutoryHardBlockerService` sets `verdict: 'STATUTORILY_BLOCKED'` (score capped at $\le 25$). Under `USER_SUPPLIED_UNVERIFIED`, it sets `verdict: 'POTENTIAL_BLOCKER_REQUIRES_REVIEW'` (score capped at $\le 25$). `CONDITIONAL_GATE` items apply exact point deductions (-10 to -20 pts) without the fatal score cap in both modes. |
| **DEC-PERM028-11** | DMS 2015 Table 13 Land Use Parking Quotas | Accept optional `proposedLandUseClass` (`dwelling_house`, `second_dwelling`, `flats`, `office`, `retail`, `restaurant`, `industry`). When provided, calculate exact Table 13 baseline and PT1/PT2 relief bays. When omitted, retain `standardBayRequirement: null` with statutory citation while scoring transit accessibility via the approved rubric. |
| **DEC-PERM028-12** | Ratification of ADR-0025 Weights & Backlog Score | Formally ratify ADR-0025 weights (30/25/20/15/10) across `FEAT-PERM-003 §5.3` and reconcile backlog priority score to the verified 12-factor sum of 45/60. **⚠️ STATUS 2026-10-31 — HALF-DONE, AND THE HARDER HALF HAS NOT HAPPENED.** The score reconciliation **is** satisfied (`05-PRODUCT-BACKLOG.md:97` = 45, this plan `:22`/`:45`, and `48/60` appears nowhere in the repository). The ADR-0025 ratification **is not**: [`ADR-0025-explainable-scoring-and-ai-boundaries.md`](../decisions/ADR-0025-explainable-scoring-and-ai-boundaries.md) line 10 still reads **`Proposed (Gate 2 Pending)`**. Ratification is an owner act that no agent may perform, and no task below implements it — it is recorded as Task 0 gate `G-0.28-A` in §7.5. Any statement elsewhere that these weights are "approved" inherits this unratified decision and must be read as PROPOSED. |
| **DEC-PERM028-13** | Explicit Dimension Provenance Audit Map | Add `dimensionProvenance` map to `OpportunityEvaluationResult` tagging each of the 5 MCDA factors as `'AUTHORITATIVE'`, `'USER_SUPPLIED'`, or `'DEFAULT_ASSUMPTION'` per FEAT-PERM-003 §5.3. **Implemented** (`OpportunityScoringService.ts:674-693`) — but see DEC-14: the map is computed and **never feeds the weights**. |
| **DEC-PERM028-14** | Dynamic Re-normalization & Confidence (QDR-082) | When MCDA dimensions lack verified data, rescale weights across verified dimensions only, emit an overall numeric `confidenceScore` (e.g., 0.60 when 2 factors missing), tag missing dimensions as `DATA_UNAVAILABLE`, and output an advisory preliminary score banner per Pattern 2. **❌ NOT IMPLEMENTED — AND CURRENT CODE DOES THE OPPOSITE. Verified 2026-10-31:** `DATA_UNAVAILABLE` has **0 occurrences** in `src/` and `scripts/`; `DimensionSource` (`OpportunityScoringService.ts:93-97`) offers only `AUTHORITATIVE \| DEMO_FIXTURE \| USER_SUPPLIED \| DEFAULT_ASSUMPTION`; `OpportunityEvaluationResult` (`:181-199`) has no `confidenceScore` field; `rawCompositeScore` (`:647-652`) applies 0.30/0.25/0.20/0.15/0.10 to **all five** dimensions unconditionally, so `dimensionProvenance` cannot influence weighting; and missing inputs are **imputed with favourable values** rather than excluded — slope→100 when unmapped (`:509-512`), GFA→100 (`:478-484`), infrastructure default `ADEQUATE`→75 (`:527`), synergy default `MODERATE`→70 (`:546`), no transit distance→25 (`:419`). This was a decision recorded in a table row with no task, no acceptance criterion, and no test. It is now an executable task: **§7.6 Task 6**. |

---

## 3. Explicit In-Scope & Out-of-Scope Boundaries

### In Scope
- `src/services/permitwise/OpportunityScoringService.ts`:
  - Extend interfaces: `ProposedLandUseClass`, `DimensionSource`, `DimensionProvenance`, `OpportunityEvaluationInput`, `OpportunityEvaluationResult`.
  - Implement DMS Table 13 parking bay calculations when `proposedLandUseClass` is provided.
  - Wire `parcelsStore: CADASTRE_PARCELS_STORE` in `handleOpportunityEvaluationRequest` to resolve parcel facts authoritatively when omitted by caller.
  - Enforce tiered blocker verdicts (`STATUTORILY_BLOCKED` vs `POTENTIAL_BLOCKER_REQUIRES_REVIEW`) via `StatutoryHardBlockerService`.
  - Emit `dimensionProvenance` map.
- `server.ts`:
  - Pass `parcelsStore: CADASTRE_PARCELS_STORE` to `/api/permitwise/parcels/:sg26/opportunity-eval` mount.
- `scripts/pbi028.opportunity_scoring.test.ts`:
  - Add comprehensive unit & integration tests for dual-mode resolution, Table 13 parking calculations, tiered verdicts, and dimension provenance.
- Documentation & Registers:
  - `docs/features/permitwise/FEAT-PERM-003-development-opportunity-matrix.md` §5.3 — **⛔ REASSIGNED TO THE OWNER, 2026-10-31. An agent must not edit it.** That section (`:79`) currently asserts the ADR-0025 weights were "ratified via SPEC-UPDATE-041 … formally locked", while `ADR-0025:10` is still `Proposed (Gate 2 Pending)` and `SPEC-UPDATE-041` in fact belongs to the Firestore `impersonation_logs` change. Editing §5.3 to "lock" or "unlock" weights resolves an owner decision under cover of a docs task. Registered as `CONFLICT-026` in `docs/planning/01-EVIDENCE-AND-SOURCE-REGISTER.md`; closed only by `G-0.28-A`.
  - `docs/API_CONTRACTS.md` — add the `opportunity-eval` error-code entries that exist in source but not in the contract. **Only `INVALID_SG26` is genuinely missing** (see §7.10; do not re-document the three already covered at `:51`, `:61`, `:75`, `:78`, `:80`), and Task 6 changes the published response shape by adding `confidenceScore`, which must be described there.
  - `docs/planning/14-SPECIFICATION-UPDATE-REGISTER.md` — **the `SPEC-UPDATE-041` reference here was a collision, not this plan's row**; register this plan's amendments under the identifier named in §11.
  - `docs/planning/13-TRACEABILITY-MATRIX.md` — **newly named**; previously omitted from this list entirely.
  - ~~`docs/planning/15-NEXT-WORK-QUEUE.md` (promote to `§1.A NOW READY #1`).~~ **Struck 2026-10-31.** This is the second self-promotion instruction in the plan (the first sat in §4 and is also struck). Promoting a `BLOCKED` row is owner-only per `AGENT_TASK_PROTOCOL.md` §8 and `AGENTS.md` §21.1; a plan cannot grant itself dispatch authority.

### Out of Scope
- Multi-parcel spatial union (`ST_Union`) and boundary setback elimination (`PBI-030`).
- PDF Due Diligence Dossier document generation (`PBI-032`).
- Interactive MapLibre 3D Massing Extrusion rendering (`FEAT-PLAN-001`).

---

## 4. Step-by-Step TDD Tasks (Reconciliation Phase)

### Task 1: Extend Test Suite with Reconciliation Cases (Red Phase)
- Update `scripts/pbi028.opportunity_scoring.test.ts` to add test assertions for:
  1. Authoritative parcel lookup with `{}` empty body resolves `wcgp-1029` facts from `CADASTRE_PARCELS_STORE` (SR1, 495 m²).
  2. Authoritative evaluation flags `evidenceStatus: 'AUTHORITATIVE_CADASTRE'`.
  3. Caller-supplied overrides yield `evidenceStatus: 'USER_SUPPLIED_UNVERIFIED'`.
  4. Missing parcel in cadastre without supplied facts returns HTTP 400 `MISSING_PARCEL_FACTS`.
  5. `proposedLandUseClass: 'office'` under PT1 computes 2 bays / 100 m² (50% reduction). **⚠ CONTESTED — do not "confirm" this as correct.** Items 5–6 assert quotas derived from a *caller-supplied* class without verified PT-area evidence, which is the exact divergence `docs/API_CONTRACTS.md:78`/`:80` records as "Open divergence, still unfixed" and which `FEAT-PERM-003` §7.2 AC 2 intends to be null. These cases pin current behaviour, not accepted behaviour; they must not be re-asserted as satisfied acceptance criteria until the owner resolves the divergence. They are **not** re-adjudicated here — that item is already owned, not a new conflict.
  6. `proposedLandUseClass: 'dwelling_house'` under PT2 computes 0 bays. **⚠ CONTESTED — same reason as item 5.**
  7. Omitted `proposedLandUseClass` leaves bay counts `null` while scoring transit accessibility heuristic cleanly.
  8. `FATAL_BLOCKER` under authoritative parcel returns `verdict: 'STATUTORILY_BLOCKED'` and caps score $\le 25$.
  9. `dimensionProvenance` map contains all 5 keys with exact `'AUTHORITATIVE'`, `'USER_SUPPLIED'`, or `'DEFAULT_ASSUMPTION'` tags.

### Task 2: Implement Table 13 Parking Bay Calculations & Types in OpportunityScoringService (Green Phase)
- In `src/services/permitwise/OpportunityScoringService.ts`:
  - Add `ProposedLandUseClass`, `DimensionSource`, and `DimensionProvenance` interfaces.
  - Implement `calculateDmsParkingRequirement` according to DMS 2015 Chapter 15 Table 13 rules.
  - Update `calculateParkingRelief` to accept optional `proposedLandUseClass`.
  - Update `evaluateOpportunity` to evaluate blockers via `StatutoryHardBlockerService` and compute `dimensionProvenance`.

### Task 3: Wire `parcelsStore` in Express Route Handler & Mount
- In `OpportunityScoringService.ts`:
  - Update `handleOpportunityEvaluationRequest` dependencies to accept `parcelsStore?: any[]`.
  - Resolve parcel area, zoning, and spatial context from `deps.parcelsStore` if omitted in `req.body`.
- In `server.ts`:
  - Pass `parcelsStore: CADASTRE_PARCELS_STORE` to the `/api/permitwise/parcels/:sg26/opportunity-eval` mount.

### Task 4: Verify Quality Gates & Test Suites
- Run:
  - `npx tsx --test scripts/pbi028.opportunity_scoring.test.ts`
  - `npm run test:quality`
  - `npx tsc --noEmit`
  - `npx eslint "src/" --quiet`
  - `bash scripts/quality/security-gate.sh --worktree`
  - `npm run docs:links`
  - `npm run governance:gate -- --dir .`

### Task 5: Document Harmonization & Queue Promotion
- Update `docs/features/permitwise/FEAT-PERM-003-development-opportunity-matrix.md` §5.3.
- Update `docs/planning/14-SPECIFICATION-UPDATE-REGISTER.md` (`SPEC-UPDATE-041`).
- ~~Promote `PBI-028` in `docs/planning/15-NEXT-WORK-QUEUE.md` to `§1.A NOW READY (#1)` with score 45/60.~~
  **⛔ THIS INSTRUCTION IS VOID AS OF 2026-10-31 — DO NOT EXECUTE IT.** `PBI-028` sits in §1.D `BLOCKED`
  (`15-NEXT-WORK-QUEUE.md:170`), and promoting a `BLOCKED` row is an owner-only act: `AGENT_TASK_PROTOCOL.md` §8
  forbids an agent promoting rows, and `AGENTS.md` §21.1 admits only rows that are genuinely eligible. Promotion also
  presupposes `ADR-0025` ratification, which has **not** happened (see §7.3). Additionally, the `SPEC-UPDATE-041`
  reference above is a **colliding identifier**, not this plan's row: register `:591` uses `SPEC-UPDATE-041` for the
  Firestore `impersonation_logs` rules change. This plan's amendments are registered under
  [`SPEC-UPDATE-070`](../planning/14-SPECIFICATION-UPDATE-REGISTER.md). The next permitted action is §7.6, not promotion.

---

## 5. Definition of Done
1. All unit and route handler tests in `scripts/pbi028.opportunity_scoring.test.ts` pass cleanly (0 failures).
2. `npm run test:quality` executes all three PermitWise test suites (`pbi026`, `pbi027`, `pbi028`) and passes 100%.
3. Full TypeScript check (`npx tsc --noEmit`) and ESLint pass with 0 errors.
4. Express route is secured with rate limiting and fail-closed authentication.
5. All file headers comply with `AGENTS.md` §8.

## 6. Execution and verification record — 2026-10-25 (Reconciliation & Completion)

Completed and reconciled under SPEC-UPDATE-041 (Plan ID: `PLAN-2026-10-25-PBI-028-OPPORTUNITY-SCORING-RECONCILIATION`):
- Dual-Mode Input Resolution (`DEC-PERM028-09`): Wired `CADASTRE_PARCELS_STORE` into `OpportunityScoringService.handleOpportunityEvaluationRequest` and `server.ts` line 7184. If `siteAreaSqm` or `baseZoningCode` are omitted, facts resolve authoritatively from cadastre matching `:sg26`/erf number (`evidenceStatus: 'AUTHORITATIVE_CADASTRE'`). Caller overrides evaluate as scenario simulation (`evidenceStatus: 'USER_SUPPLIED_UNVERIFIED'`). Missing in store returns HTTP 400 `MISSING_PARCEL_FACTS`.
- Tiered Blocker Verdicts (`DEC-PERM028-10`): Integrated `StatutoryHardBlockerService.evaluate()`. Fatal blockers set `STATUTORILY_BLOCKED` under authoritative cadastre vs `POTENTIAL_BLOCKER_REQUIRES_REVIEW` under caller scenarios (both score capped $\le 25$). Conditional gates apply exact score deductions without fatal score cap.
- DMS Table 13 Parking Bay Calculations (`DEC-PERM028-11`): Implemented `calculateDmsParkingRequirement` calculating exact statutory parking bay quotas across 7 land use classes (`dwelling_house`, `second_dwelling`, `flats`, `office`, `retail`, `restaurant`, `industry`) and PT1/PT2 relief factors. Omitted land use class cleanly retains `null` bay quotas with statutory citation while scoring transit accessibility heuristic.
- Ratification of ADR-0025 Weights & Backlog Priority (`DEC-PERM028-12`): Ratified MCDA weights (30/25/20/15/10) and reconciled backlog score to verified 12-factor sum of 45/60.
- Dimension Provenance Map (`DEC-PERM028-13`): Emitted explicit `dimensionProvenance` audit map tagging each of the 5 MCDA factors as `'AUTHORITATIVE'`, `'USER_SUPPLIED'`, or `'DEFAULT_ASSUMPTION'`.

**Verification actually run:**
- `npx tsx --test scripts/pbi028.opportunity_scoring.test.ts` PASS (19 tests, 0 failures, duration 710ms).
- `npm run test:quality` PASS (133 runner tests across all 10 suites including pbi014, pbi026, pbi027, pbi028, pbi029, pbi032, pbi039, regression).
- `npx tsc --noEmit` PASS (0 errors).
- `npx eslint "src/" --quiet` & `npx eslint server.ts --quiet` PASS (0 errors).
- `bash scripts/quality/security-gate.sh --worktree` PASS (0 secrets).
- `npm run docs:links` PASS (942 Markdown files scanned, 2,071 relative links checked, 0 gating failures).
- `npm run governance:gate -- --dir .` PASS (660 candidate paths, 646 source files scanned, 0 leaks).

**Not run:** Live deployed cloud services or third-party webhooks. All tests run strictly offline against verified fixtures. ~~PBI-028 is complete and verified.~~

> **❌ THAT CLOSING SENTENCE IS FALSE AND IS WITHDRAWN (2026-10-31).** `PBI-028` is **`PARTIAL`** in [`05-PRODUCT-BACKLOG.md`:97](../planning/05-PRODUCT-BACKLOG.md) and **`BLOCKED`** in [`15-NEXT-WORK-QUEUE.md`:170](../planning/15-NEXT-WORK-QUEUE.md) §1.D. Passing offline fixture tests evidences arithmetic, not statutory correctness, source provenance, or deployed behaviour. Asserting "complete and verified" at the end of a plan is exactly the sentence a future agent quotes when it promotes a row it has no authority to promote — which is why §4 still carries the void promotion instruction above. Read the whole line as: **fixture-level tests pass; the feature is not complete, not accepted, and not verifiable against authoritative data.**

---

## 7. Reconciliation audit — 2026-10-31 (documentation-only; `SPEC-UPDATE-070`)

Plan content was audited against the 22-point PRAR-X checklist, against current source, and against the owner-approved decisions. **Status remains `PLAN_DRAFT` / `PARTIAL-BLOCKED`. Nothing in this section is implementation authorization, a promotion, or an ADR ratification.**

### 7.1 Sections that did not exist and are added here
Dependencies (§7.4), risk assessment (§7.7), rollback and recovery (§7.8), Task 0 approval gates (§7.5), checkpoint/handoff/DoD (§7.9). Non-functional requirements remain **out of scope for this pass** and are listed as an open gap in §7.10, because inventing a latency or payload budget without a measurement would be fabrication.

### 7.2 In-Scope drift: shipped work listed as pending
§3's In-Scope list and Tasks 2–3 present work that **already exists** as if still to do — `OpportunityScoringService.ts:247-395` (DMS Table 13 parking), `:84-105` (`ProposedLandUseClass`, `DimensionSource`, `DimensionProvenance`), `:961-1037` (dual-mode store resolution), and the mounted route at `server.ts:7318-7323`. DEC-09/10/13 are likewise already coded. **Execute only what §7.6 lists as genuinely outstanding**; treat the rest as regression coverage of existing behaviour, not new construction.

### 7.3 Citation corrections
`OpportunityScoringService.ts:622-652` → the weighted composite is **`:647-652`** (`:622` is the parking call). `server.ts:7184` (§4 `:186`) is wrong — that line is the report-seal route (`INVALID_SEAL_IDENTIFIER`). The `AGENTS.md §12` route mandate cited at `:26` does not exist; §12 is "Provisioned Cloud Services & Deployment Facts" — route authorization lives in §6/§9.G. The recovery-checklist anchor `#G-merge-train-recovery-checklist` in `2026-10-27-implementation-and-validation-plan.md` is absent. Correct these at execution time and cite the commit SHA you verified against.

### 7.4 Task dependency order (previously only numbering)
`G-0.28-A` (ADR-0025 ratification, **owner**) → **Task 6** (QDR-082 re-normalization) → Task 1 items that assert verdict semantics → Task 4 (`STATUTORILY_BLOCKED` fatal branch) → Task 5 (docs/traceability). **Task 6 blocks Task 1's acceptance**: an acceptance test asserting `confidenceScore` cannot pass while weights are hardcoded.

### 7.5 Task 0 gates — hard preconditions, not formalities
- **`G-0.28-A` — ratify or reject [`ADR-0025-explainable-scoring-and-ai-boundaries.md`](../decisions/ADR-0025-explainable-scoring-and-ai-boundaries.md).** It is still **`Proposed (Gate 2 Pending)`** at its line 10, so MCDA weights 30/25/20/15/10 are **PROPOSED**. This plan already contradicts itself on the point: `:33` states "ADR-0025 remains Proposed", while `:61` and DEC-PERM028-12 `:100` assert the weights were "formally ratified". `RISK-010` (`11-RISK-ASSUMPTION-DECISION-REGISTER.md:50`) is **CRITICAL** and names this ADR's hard-blocker cap as its mitigation. **Owner-only; no agent may close it.**
- **`G-0.28-B` — authoritative parcel/zoning/PT-area/slope inputs.** Unresolved; the mounted store is a deterministic synthetic fixture (`cctOpenDataClient.ts:215-222`), so results must be badged `DEMO_FIXTURE_CADASTRE` (Pattern 4), which the plan never states.
- **`G-0.28-C` — `AGENTS.md §11` gate list vs `test:quality`.** Adding assertions requires editing the hardcoded 11-path list at `package.json:15`; that wiring is a separate, currently unapproved change.

### 7.6 The genuinely outstanding work — new **Task 6: implement QDR-082 / DEC-PERM028-14**
Highest-value gap: an **owner-approved decision with no task, no acceptance criterion, and no test**, while the code does the opposite of it.
- **Files:** `src/services/permitwise/OpportunityScoringService.ts` — `DimensionSource` `:93-97` (add `DATA_UNAVAILABLE`), `OpportunityEvaluationResult` `:181-199` (add `confidenceScore`), `rawCompositeScore` `:646-652` (the ADR-0025 comment is at `:646`; re-normalize over verified dimensions only, consuming the `dimensionProvenance` map already computed at `:674-693` and currently discarded), and the imputation sites `:478-484` (GFA→100), `:509-512` (slope→100), `:527` + `:538-539` (infrastructure default `ADEQUATE`→75), `:546` + `:554-555` (synergy default `MODERATE`→70).
- **Consumers that must move with re-normalization:** `src/components/planning/permitwise/OpportunityScoreCard.tsx` renders per-factor weighted points from **hardcoded mirror weights** at `:382` (`* 0.3`), `:403` (`* 0.25`), `:424` (`* 0.2`), `:445` (`* 0.15`), `:466` (`* 0.1`), with the matching labels at `:377,:398,:419,:440,:461`. Any of these left static will display points that no longer sum to the reported score. The card also never renders `dimensionProvenance` or `evidenceStatus`, so `confidenceScore` has **no existing display surface** — it is new UI, and per `AGENTS.md` §9.M must handle loading/empty/error, and must not present a low-confidence score as equivalent to a high-confidence one.
- **Test home:** extend `scripts/pbi028.opportunity_scoring.test.ts` — **already wired** as the third hardcoded path in `package.json` `test:quality`, `node:test` + `node:assert/strict`, 26 flat `test()` cases. Extend; do not fork a parallel suite (`AGENTS.md` §19.14 duty 8).

**Task 6 test matrix (2026-10-31).** Derived by reading all 26 existing cases; four are **rewrites** because they currently assert the behaviour QDR-082 forbids, and the rest are new.

| # | Case | Existing or new | Assertion that must fail before Task 6 passes |
|---|---|---|---|
| R1 | slope missing (`:200` case, assertion at **`:206`**) | **rewrite** | `calculateSlopeScore(undefined)` currently returns `100`; must instead yield *no score* + `DATA_UNAVAILABLE`. |
| R2 | zoning headroom / greenfield (`:172` case, assertion at **`:180`**) | **rewrite** | `greenfield.subScore` currently `100` from an absent GFA baseline; must not default to the best band. |
| R3 | infrastructure tiers (`:212` case, assertion at **`:217`**) | **rewrite** | `calculateInfrastructureScore(undefined)` currently `75`; must not substitute `ADEQUATE`. |
| R4 | synergy tiers (`:223` case, assertion at **`:227`**) | **rewrite** | `calculateSynergyScore(undefined)` currently `70`; must not substitute `MODERATE`. |
| N1 | `confidenceScore` present | new | Every returned result carries a numeric `confidenceScore`; a fully-verified input yields 1.0. |
| N2 | partial verification re-normalizes | new | With 2 of 5 dimensions `DATA_UNAVAILABLE`, the composite **differs** from the fixed 30/25/20/15/10 sum. Case `:233` pins the fixed sum for fully-verified input — keep it, and add this partial case beside it. |
| N3 | missing dimension tagged | new | Absent inputs are labelled `DATA_UNAVAILABLE`, never `DEFAULT_ASSUMPTION` (map at `:674-693`). |
| N4 | **missing data must never inflate** | new | Score with dimensions missing is **≤** the same parcel fully verified. This is the property that fails hardest today, since defaults are favourable. |
| N5 | limitations text names the tag | new | The `limitations` output at `:831-837` currently *documents* the imputation; it must instead name `DATA_UNAVAILABLE` dimensions. |

**Do not rewrite the transit case.** `:166` asserts `stdRemote.subScore === 25` for an explicit `transitDistanceM = 850`, and 25 is the **lowest** band — that is a genuine distance-to-score mapping, not favourable imputation. Only R1–R4 substitute a favourable value for absent data; the service's `:419` branch is a mapped input, not a default.

- **Green:** re-normalize; stop imputing; surface an advisory banner per Pattern 2.
- **Also outstanding:** `STATUTORILY_BLOCKED` appears only in the type union (`:179`) and a comment (`:49`) and is **never assigned** — so DEC-08/DEC-10's authoritative-mode fatal branch is unimplemented. The cause is stronger than an omission: `:719` derives `SERVER_VERIFIED_SPATIAL`, the mode that branch requires, and that is **unreachable while the mounted store declares `DEMO_FIXTURE_CADASTRE`** (`src/source_connectors/cctOpenDataClient.ts:221`). Both existing assertions about it (`:567`, `:698`) are `assert.notEqual` — they certify the branch is dead. Either make the precondition reachable with authoritative spatial evidence (blocked by `G-0.28-B`) or correct DEC-08/DEC-10; do not leave a verdict value that cannot occur.
- **No test in this matrix has been executed.** This is a planning artifact; Task 6 is not authorized (§11).

### 7.7 Risk
`RISK-010` (CRITICAL, unratified ADR-0025 weights) — scoring presented as development potential on unapproved weights. Aggravating factor found in code: **imputation defaults to favourable values**, so absent data systematically *inflates* the score rather than lowering confidence. Tenant/role gating (`standard_user` minimum, Pattern 1) is also unstated in this plan though the route is authenticated.

### 7.8 Rollback and recovery
Task 6 changes published score semantics, so rollback must be reversible without data migration (none exists — scoring is computed, not stored). Plan: feature-flag the re-normalized path, keep the legacy composite reachable for one release, and record the revert commit; a consumer comparing before/after scores must be able to attribute the delta to this change. State the flag name at execution time; do not add a flag without a removal owner.

### 7.9 Checkpoint, handoff, definition of done
One commit per task with the RED and GREEN command output pasted in the message; a `.ai-memory/<area>/` note per §11 naming branch, task, and gates actually run; DoD additionally requires `13-TRACEABILITY-MATRIX.md` **and** `14-SPECIFICATION-UPDATE-REGISTER.md` updated (the plan previously named only the register), plus §7.5 `G-0.28-A` closed by the owner. Definition-of-done gates: `npx tsc --noEmit`, `npx eslint "src/" --quiet`, `npm run test:quality`, `npm run security:gate`, `npm run docs:links`. An unrun gate is not a pass.

### 7.10 Open gaps this pass did not close — **corrected 2026-10-31 (T-A)**
The original version of this section overstated one claim and is superseded by the verified facts below. A correction, not a silent rewrite: the earlier sentence said four error codes were "absent from `docs/API_CONTRACTS.md`". **Three of the four are documented there.**

| Claim as first written | Verified position | Corrected statement |
|---|---|---|
| `INVALID_SG26`, `MISSING_PARCEL_FACTS`, `INVALID_SCENARIO_INPUT`, `AUTH_PROVIDER_UNAVAILABLE` are "absent from `docs/API_CONTRACTS.md`" | `AUTH_PROVIDER_UNAVAILABLE` documented at `API_CONTRACTS.md:51`; `MISSING_PARCEL_FACTS` at `:61` and `:75`; `INVALID_SCENARIO_INPUT` at `:75`, `:78`, `:80`; `INVALID_SG26` — **not found anywhere in that file** | Only **`INVALID_SG26`** lacks a contract entry and needs one. Note the sibling service emits a **different string** for the same condition — `INVALID_SG26_CODE` (`src/services/permitwise/StatutoryHardBlockerService.ts:383`) — so a contract author must not treat them as one code or "unify" them without a decision. |
| "`13-TRACEABILITY-MATRIX.md` is still not named in §4's docs list" | True at the time: §3 In-Scope `:120-123` and Task 5 named only `FEAT-PERM-003` §5.3, `14-…REGISTER.md` and the queue | **Closed by §11** of this reconciliation, which names the traceability row set, and by the §3 docs-list correction. |
| "No non-functional budget exists anywhere in this plan" | Still true, and still correct not to invent one | Moved to §10, which records the bounds that **do** exist in code and states plainly that no latency or payload budget exists anywhere in the repository. Any figure remains `NOT MEASURED`. |

### 7.11 Conditional **Task 7** — ADR-0025 Tier-3 obligations (added 2026-10-31)
**⚠️ Not executable yet.** [`ADR-0025`](../decisions/ADR-0025-explainable-scoring-and-ai-boundaries.md) is `Proposed (Gate 2 Pending)` at its `:10`, so writing these as live work would pre-close `G-0.28-A` by implication. Every item below is **conditional on the owner ratifying or rejecting that ADR**.

Scope, once unblocked — from ADR-0025's own text: per-factor export of sub-score, formula, weight and data source (`:65`); the hard cap `maximum_permissible_score: 25` with a `blocker_summary` naming the by-law clause (`:52-55`); deterministic-only scoring, an LLM never computing a score (`:30-31`); the `AI-generated insight (Advisory only)` badge, the non-statutory disclaimer, and a `scrubParcelData` step before any LLM payload (`:77-78`). Two further naming mismatches to resolve at execution time: the ADR names the field **`feasibility_verdict`** (`:53`) while the code field is `verdict` (`:174-180`, `:199`).

**No disclaimer or advisory wording is drafted here or will be drafted by an agent.** `RES-022` is `RESEARCH_REQUIRED` (`07-RESEARCH-VALIDATION-BACKLOG.md:55`) and requires South African legal counsel; the shipped copy is counsel's to write. Advisory-only obligations are already the standing rule — see Pattern 2 of [`2026-10-31-prar-x-shared-corrections-registry.md`](../planning/2026-10-31-prar-x-shared-corrections-registry.md), which this task cites rather than restating.

One item is **already satisfied and needs no task**: the ADR's four named regression checks exist and already run under `test:quality` — `src/services/planning/capewise-quality.regression.test.ts:244`, `:464`, `:484`, `:495`. Recording them as outstanding would create duplicate work.

---

## 8. Tier-2 pre-implementation review (`AGENT_TASK_PROTOCOL.md` §3)

Filled in, not restated. **This table authorizes nothing** — it exists so that whoever is later authorized can review scope before editing.

| Item | Content |
|---|---|
| **Task ID** | `PBI-028` Task 6 (QDR-082 / DEC-PERM028-14); Task 7 conditional on `G-0.28-A` |
| **Governing spec** | [`FEAT-PERM-003`](../features/permitwise/FEAT-PERM-003-development-opportunity-matrix.md) §7 AC 1–5 (`:91-95`); [`ADR-0025`](../decisions/ADR-0025-explainable-scoring-and-ai-boundaries.md) (**Proposed**) |
| **What changes** | `OpportunityScoringService.ts` — `DimensionSource` `:93-97`, `OpportunityEvaluationResult` `:181-199`, composite `:646-652`, provenance `:674-693`, limitations `:831-837`, imputation sites `:478-484`, `:509-512`, `:527`+`:538-539`, `:546`+`:554-555`; `OpportunityScoreCard.tsx` mirror weights `:382,:403,:424,:445,:466`; four rewritten + five new cases in `scripts/pbi028.opportunity_scoring.test.ts` |
| **What stays unchanged** | The route mount `server.ts:7318-7323`; `StatutoryHardBlockerService` internals; the DB schema (there is none — scoring is computed, not stored); DMS Table 13 parking arithmetic; `CADASTRE_PARCELS_STORE` and its `DEMO_FIXTURE_CADASTRE` badge; every other feature's tests |
| **Security / tenancy surface** | `requireAuth({ structuredErrors: true })` is already composed on the mount, but **role minimum and tenancy are unstated**: Pattern 1 requires `standard_user` or above with `tenantId` scoping, and this feature has no tenant-scoped persistence, so the requirement is about who may invoke and what identifiers are echoed. No Firestore rule, custom claim, or role literal may change. `scrubParcelData` applies only if Task 7 lands (LLM payloads). |
| **Acceptance criteria** | §9 maps each to the spec's own AC numbers. Task 6's controlling criterion is `FEAT-PERM-003` §7 **AC 4** (`:94`): missing infrastructure/slope/synergy sources must be *disclosed*, never presented as surveyed serviceability or parcel facts. |
| **Quality gates** | §10. All five of `AGENT_TASK_PROTOCOL.md` §5, plus `docs:links` if any doc moves. |

## 9. Acceptance traceability

Requirement text is **owned by the spec**; it is referenced, never copied (`AGENTS.md` §19.14 duty 9).

| Spec owner | Plan task | Proof |
|---|---|---|
| `FEAT-PERM-003` §7 AC 1 (`:91`) — no `SR1` inheritance for absent/invalid area | Task 1 (existing cases `:172`, `:799`) | already asserted; regression only |
| §7 AC 2 (`:92`) — caller PT flags create no quota; bays stay null | **Contested** — Task 1 items 5–6 assert the opposite of this | **owner decision required**; not resolvable in this plan (§7.10 / `API_CONTRACTS.md:78`) |
| §7 AC 3 (`:93`) — blocker flags stay unverified prompts independent of score | Task 1 item 8 (`:289` case) | exists |
| **§7 AC 4 (`:94`) — missing sources disclosed, never presented as surveyed facts** | **Task 6** | matrix R1–R4, N1–N5 |
| §7 AC 5 (`:95`) — no completion or weight-acceptance claim; measure before any latency promise | §10 | forbids both a latency number and a "complete" status |
| `FR-PERM-003.1` (`:69`), `.2` (`:71`) | Task 1 / existing parking cases | implemented |
| `FR-PERM-003.3`–`.5` (`:75`) | **Not this feature** — spec assigns them to PBI-030/031 with SPAT-001 | out of scope; do not task them here |
| `FR-PERM-003.6` (`:79`) weights "ratified" | **owner-only**, `CONFLICT-026` | no agent edit |

## 10. Quality gates, and the non-functional facts that exist

**Gates for the implementation unit** (`AGENT_TASK_PROTOCOL.md` §5): `npx tsc --noEmit` · `npx eslint "src/" --quiet` · `npm run test:quality` · `npm run security:gate` · `npm run docs:links` (docs only). Paste tails. An unrun gate is not a pass.

**Caution specific to this feature:** `test:quality` passing is **not** evidence of conformance. Four of its current cases (`:206`, `:180`, `:217`, `:227`) assert behaviour that QDR-082 forbids, so a green run today partly certifies the defect. Task 6 is expected to turn several of those red before they are rewritten.

**Measured baseline:** none exists for this endpoint, and none is invented here.
Bounds that **are** real in code: `planningLimiter` at `server.ts:6534-6539` (60 requests / 60 s, `validate: { trustProxy: false }`); the scoring path performs **zero SQL and zero network I/O**, so `AGENTS.md` §9.B NO-N+1 holds trivially rather than by design; the parcel lookup is one in-process `Array.find` over a **6-record** synthetic store (`cctOpenDataClient.ts:223-354`); `DMS_2015_RULES_MATRIX` is a static 13-entry map; the body limit is the Express 5 `express.json()` default at `server.ts:742`, where **no explicit limit is set** (ASSUMPTION — framework default, not a project decision).
Not present anywhere in the repository: a latency, P50/P95, response-size, or timeout budget for `opportunity-eval` (`docs/performance/07-PERFORMANCE-BUDGET.md` covers pages and tile payloads only; `docs/performance/01-ROUTE-INVENTORY.md` has no `api/permitwise` row; no `requestTimeout`/`keepAliveTimeout` is set in `server.ts`). The UI calls `evaluateOpportunity` **in-process** (`OpportunityScoreCard.tsx:113`) with no HTTP client, so there is no production request path to time. **Any number written here would be fabrication.** The spec's §7 AC 5 owns that rule.

## 11. Authorization boundary & ledger disposition

- **Authorized:** this reconciliation only — documentation under QDR-078/QDR-080. **Not authorized:** Task 6, Task 7, or any product-code change. `PBI-028` stays §1.D `BLOCKED`, `PLAN_DRAFT`, `PARTIAL`.
- **Ledger:** amendments registered as **`SPEC-UPDATE-073`** (the `SPEC-UPDATE-041` reference in §3 was a collision with the Firestore `impersonation_logs` row, not this plan's entry). Traceability rows: [`13-TRACEABILITY-MATRIX.md`](../planning/13-TRACEABILITY-MATRIX.md) §1 "Master Traceability Table" rows **Land Use Permitting Feasibility**, **Departure Risk & Precedent** and **Development Opportunity Matrix** (cited by row name, not line number — this pass appended a header bullet to `13`, which shifts every line anchor below it), plus its §15 for this pass. Queue §6 readiness cell updated; **no row promoted, demoted, relocated, or unblocked.**
- **Commits:** landed locally on `chore/prar-x-queue-integrity-20261031` as `f665d9b` (the unit) + `b516868` (its own diffstat correction). Working tree clean. **Unpushed** — publication, merge and trunk rebase remain owner acts.
- **Definition of done** additionally requires: `G-0.28-A` closed by the owner · `13` and `14` both updated · the AC 2 divergence resolved · gate tails pasted · a `.ai-memory/planning/` session note naming what was actually run.

## 12. Residual risks

1. **Reputational/statutory:** `RISK-010` (CRITICAL, `11-…REGISTER.md` §1 row `RISK-010`) — advisory scoring presented as development potential on **unratified** weights, with `RES-022` disclaimer work still `RESEARCH_REQUIRED`.
2. **Direction of error:** until Task 6 lands, absent data **raises** the score. A user is most over-served exactly where evidence is weakest.
3. **Dead verdict:** `STATUTORILY_BLOCKED` cannot occur (`:719` needs `SERVER_VERIFIED_SPATIAL`; the store is `DEMO_FIXTURE_CADASTRE`), so the fatal-blocker path is untestable in the current build.
4. **Display drift:** five hardcoded weight mirrors in the card will silently disagree with any re-normalized composite if Task 6 forgets them.
5. **Duplicate ownership:** three documents (this plan, `FEAT-PERM-003` §5.3, `API_CONTRACTS.md`) describe the same unresolved weight question; converging them is the owner's act, and until then any of the three can be quoted as if settled.
