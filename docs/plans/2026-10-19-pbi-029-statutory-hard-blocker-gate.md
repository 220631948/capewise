<!--
FILE: docs/plans/2026-10-19-pbi-029-statutory-hard-blocker-gate.md
PURPOSE: Conditional planning package for PBI-029; records current behavior, unresolved authority/scoring decisions, future implementation sequence and acceptance evidence.
LAST-VERIFIED: 2026-10-19 (source inspection and documentation validation only; no product acceptance)
CHANGE NOTES:
  - 2026-10-19: Reconciled inherited execution-ready claims under QDR-064/065 and SPEC-UPDATE-035; retained P0/52 priority, repaired portable links, and made implementation conditional on Task 0.
-->

# PBI-029 — Statutory Hard Blocker Gate: Conditional Implementation Plan

> **Status:** BLOCKED — conditional plan; no implementation authorization.
> **Planning authority:** [QDR-064/065](../engineering/DECISION-RECORDS.md); five-file documentation remediation only.
> **Backlog:** PBI-029, COMPLIANCE, P0, score 52/60, WAVE-3; [owner record](../planning/05-PRODUCT-BACKLOG.md).
> **Dispatch authority:** [Document 15](../planning/15-NEXT-WORK-QUEUE.md); this plan does not grant dispatch.

**Goal:** Prepare an evidence-qualified, explainable parcel-constraint assessment that prevents favorable aggregate scores from hiding material concerns without presenting unverified flags as statutory prohibitions.

**Architecture:** Reuse the existing TypeScript PermitWise services and centralized Express application. A shared evaluator, separate endpoint and shared UI card remain candidate changes, subject to Task 0; this document does not accept those interfaces or either Proposed ADR.

**Tech stack observed:** TypeScript, Express, React, node:test/node:assert via tsx. No new dependencies or infrastructure are approved.

## 1. Authority, scope and unresolved proposals

The governing [FEAT-PERM-002](../features/permitwise/FEAT-PERM-002-departure-risk-engine.md) is PARTIAL / Level B. Its FR-PERM-002.1/002.2 and acceptance criteria require source/date/geometry/accuracy and legal applicability to be distinguished from numeric scores. Caller flags remain unverified; missing evidence requires review. An overlay intersection or heritage grade alone does not establish a non-relaxable prohibition.

[ADR-0025](../decisions/ADR-0025-explainable-scoring-and-ai-boundaries.md) and [ADR-0017](../decisions/ADR-0017-permitwise-modular-architecture.md) are both Proposed (Gate 2 Pending). Their text is a proposal, including paragraphs headed Decision. [PBI-028](2026-10-15-pbi-028-opportunity-scoring-engine.md) remains PARTIAL/BLOCKED for authoritative inputs, licensing/provenance, parking evidence and scoring reconciliation. The [Definition of Ready](../planning/12-QUALITY-GATES.md) is not satisfied by authoring this plan.

The inherited draft proposed five fatal categories (heritage, coastal, flood, road reserve and sewer moratorium), an opportunity/feasibility cap of 25, departure risk pinned to 100, a heritage-grade split, and a slope threshold of 25% with a score of 10. It also proposed a new blocker-check endpoint and three evidence-state labels. These are retained as **unaccepted alternatives**, not requirements or legal findings. ADR-0025's proposal differs in its flood threshold and title-deed category. Task 0 must reconcile the set, applicability, score directions and thresholds against the feature contract and reviewed sources. No automatic legal conclusion follows from the category names.

**Global constraints:** Preserve current authorization and tenant boundaries; WGS84 GeoJSON uses [longitude, latitude]; reject Null Island for spatial analysis; use the existing design tokens; retain PII protections and structured user-safe errors. Do not treat missing input as a clear site or a trusted source. No migrations, deployment, payment flow, new dependencies, AI scoring or architectural ratification are part of this planning amendment. Preserve unrelated working-tree changes. Git mutations require separate authorization.

## 2. Current technical state (source inspected 2026-10-19)

| Component | Observed behavior | Planning implication |
|---|---|---|
| `src/services/permitwise/DepartureDeltaService.ts:356-494` | Evaluates four boolean context flags; caps feasibility at 25 on an active finding and sets SEVERE_BLOCKER. It does not pin numeric risk to 100. | Existing behavior is not proof of authoritative detection or legal correctness. Tests must expose differences from the eventual accepted contract. |
| `src/services/permitwise/DepartureDeltaService.ts:605-629` | Starts with caller spatialContext and may overlay four parcel-store fields; includes a default SR1 route baseline. | Trace each value to its real origin. Review source-qualified/unsupported baselines under FR-PERM-002.3/002.4; do not assume parcel-store fields are verified geometry evidence. |
| `src/services/permitwise/OpportunityScoringService.ts:408-490` | Caller flags produce review messages, POTENTIAL_BLOCKER_REQUIRES_REVIEW and a scenario cap; output evidenceStatus is USER_SUPPLIED_UNVERIFIED. | Preserve the unverified/review boundary; this cap is not an accepted statutory or risk calibration. |
| `server.ts:7041-7057` | Existing departure-eval and opportunity-eval POST routes compose planningLimiter and requireAuth with structured errors. | Reuse established route composition. Authentication alone does not prove tenant/resource authorization. |
| `src/components/planning/permitwise/DepartureDeltaSimulator.tsx` and `OpportunityScoreCard.tsx` | UI imports domain services for local evaluation. | Updating only a route would leave local consumers inconsistent; inventory both before integration. |
| `package.json` test:quality | Registers PBI-026, PBI-027, PBI-028 and planning regression files through tsx --test. | Future PBI-029 tests require explicit registration. No PBI-029 test pass is claimed here. |

Line references are inspection pointers, not durable execution coordinates. Re-read source at implementation intake. The branch also has pre-existing massing/dossier edits and untracked source; their ownership and correctness are outside this package.

## 3. Task 0 — required decisions and evidence before engineering intake

All rows below are OPEN. Named roles are required reviewers, not evidence that people have been assigned or have approved anything.

| Gate | Required owner/evidence | Exit condition |
|---|---|---|
| Dependency disposition | Product/technical owner; PBI-028 blocked row and relevant ENAB-021/023/024 and DATA-006/007/012 records in the existing traceability matrix | Verify prerequisites or explicitly accept a bounded dependency change in their owning documents. A local scenario API does not clear source or legal blockers. |
| Rules and legal applicability | Domain/legal reviewer; current authoritative rule text, effective date, jurisdiction, permitted exceptions and proposal-specific applicability; RES-022 disposition | Resolve heritage grade vs actual restriction, coastal/flood geometry and applicable thresholds, title-deed/road distinctions and servicing moratoria. Record reviewed sources; research or overlay membership alone is insufficient. No laws are certified by this plan. |
| Scoring acceptance | Product/architecture owner; FEAT-PERM-002 and FEAT-PERM-003 vs ADR-0025 alternatives | Explicitly accept directions, factor weights, missing-data treatment, blocker overrides and thresholds. Review opportunity-high and risk-high independently; any cap/pinning requires its own acceptance and calibration evidence. |
| Evidence acquisition and trust | Data/security owners; source rights, access, freshness, coverage, accuracy, geometry and retrieval failure evidence | Define server-established provenance and parcel/proposal binding. A client must not promote its own evidence to authoritative status. Missing/stale/ambiguous sources produce review/unavailable, never a clear-site inference. |
| Contracts and compatibility | Technical/security owners; existing consumers and mounted route contracts | Decide whether an evaluator extraction and separate endpoint are needed; accept concrete request/result/error types, evidence representation and compatibility handling. Distinguish public parcel facts from tenant-private evidence; bind access to verified identity/membership and ignore caller tenant claims as authority. |
| UX and release authority | Product/UX/security owners; mapped default/loading/success/empty/error/unauthorized/forbidden/offline/slow/retry/partial states | Accept accessible wording and state behavior without statutory certainty from unknown evidence. Record specific implementation approval only after DoR evidence and queue reconciliation. |

**Task 0 stop rule:** Until all applicable rows have accepted evidence/dispositions, do not begin Tasks 1-4, promote PBI-029, accept either ADR, invent a request schema, or implement the inherited numeric/route proposals. Completing this documentation amendment leaves Task 0 OPEN. If decisions change the feature or ADR, obtain a separately named edit scope and synchronize the canonical traceability owner.

## 4. Conditional future implementation sequence

These are future activities, not executable coding instructions or approval in this session. After Task 0, revise this plan with accepted signatures, concrete fixtures, expected values and exact compatibility policy before seeking implementation approval. The absence of those decisions is deliberate and blocks engineering intake.

### Task 1 — accepted domain contract and evaluator behavior

**Candidate files:** `src/services/permitwise/DepartureDeltaService.ts`, `OpportunityScoringService.ts`; create `src/services/permitwise/StatutoryHardBlockerGate.ts` only if Task 0 accepts an extraction. Planned test path: `scripts/pbi029.statutory_hard_blocker_gate.test.ts`.

- [ ] Recheck source, ownership, accepted Task 0 records and fixture permissions; use the existing service before adding an abstraction.
- [ ] Write node:test behavior cases from the accepted evidence/rule/score matrix. Include caller-only, missing, stale and ambiguous evidence and trusted-provenance spoofing.
- [ ] Run `npx tsx --test scripts/pbi029.statutory_hard_blocker_gate.test.ts`; capture the intended behavioral failure, not a syntax/import failure.
- [ ] Implement the accepted pure evaluation behavior and minimal delegation; preserve explicit unverified outcomes and nullable/undefined baseline reasons where required.
- [ ] Re-run the targeted test to green and the registered PBI-027/028 suites to detect compatibility regressions. Expected outputs and migrations depend on the accepted contract; do not invent them at execution time.

### Task 2 — server evidence and authorized API integration

**Candidate files:** `server.ts`, the accepted PermitWise service/handler files and the same planned test file. The separate `POST /api/permitwise/parcels/:sg26/blocker-check` route remains an alternative, not an accepted public API.

- [ ] Write mounted/in-process HTTP tests for accepted request validation, limiter/auth composition, invalid credentials, unavailable verification, resource/tenant denial and source timeouts.
- [ ] Demonstrate RED, implement the accepted server-only evidence acquisition and identity-bound access, then demonstrate GREEN.
- [ ] Exercise trusted evidence spoofing and mismatched parcel/proposal/source versions. Keep tenant-private payloads out of shared caches and logs; missing providers must not cause retry loops or fabricate facts.
- [ ] Verify response/error compatibility for existing clients; source confidence and legal applicability remain separate from successful authentication. Any real external requests require their own authorization.

### Task 3 — consistent UI and review states

**Candidate files:** `src/components/planning/permitwise/DepartureDeltaSimulator.tsx`, `OpportunityScoreCard.tsx`; create `StatutoryBlockerAlertCard.tsx` only if the accepted UX needs shared rendering.

- [ ] Add meaningful interaction tests for review/unknown/available evidence and failure/retry states before the implementation.
- [ ] Integrate accepted results in both local and API consumers; do not let a UI-only or route-only change preserve contradictory verdicts.
- [ ] Verify keyboard/focus, accessible text and non-color status cues; use sanctioned tokens. Check 390px, 768px and 1440px viewports in a real interactive browser.
- [ ] Verify an unchanged scenario remains reproducible and partial evidence cannot appear as statutory clearance or a validated approval probability.

### Task 4 — registration, regression and handoff

**Candidate files:** `package.json` for test:quality registration, affected source headers and existing API/feature/plan owners under separately approved implementation scope. Change CI only if its existing test:quality invocation cannot execute the accepted tests.

- [ ] Register the behavioral suite; prove actual runner execution and inspect failures/skips rather than source-text registration assertions.
- [ ] Run the applicable gates in Section 6; collect command tails and browser artifacts.
- [ ] Update canonical documentation and handoff with actual local/deployed boundaries; do not claim source authority or hosted CI from local tests.

## 5. Requirements-to-acceptance and future test traceability

These rows reference existing feature requirements; they allocate no new canonical requirement/test IDs. All runtime scenarios below are NOT RUN in this documentation task.

| Requirement / boundary | Future step and observable acceptance | Required test evidence |
|---|---|---|
| FR-PERM-002.1/002.2; feature DoD 1 | Tasks 1-3: caller/overlay concern stays visibly unverified/review; source/date/geometry/accuracy and applicable legal basis are separate from score. | Table-driven domain and UI cases: each supported concern, multiple concerns, absent/stale/conflicting evidence. No definitive prohibition from a flag alone. |
| FR-PERM-002.3/002.4; feature DoD 2/3 | Task 1: positive scenario baseline 10m and proposal 15m yield 50%; zero/unknown baseline is undefined with reason; no assumed SR1/parking rights. | Arithmetic/unsupported-baseline regressions including setback direction; review present route defaults against the accepted contract. |
| FR-PERM-002.5/002.6/002.7; feature DoD 5 | Tasks 1/3: accepted opportunity and risk directions stay distinct; unknown evidence cannot yield a clean/LOW-risk inference. | Boundary cases around each accepted threshold and combination; no approval probability, tribunal outcome or fixed application window without accepted authority. Numeric expected values await Task 0. |
| Feature DoD 4; root tenancy/provenance contract | Task 2: unauthenticated/invalid credentials fail; unavailable verification fails closed; unauthorized tenant/private evidence is denied; caller cannot assert trusted provenance. | Mounted HTTP tests with verified principals and isolated tenant fixtures, plus missing-provider/time-out and malformed-input cases. Never use real customer data as fixtures. |
| Root UX, spatial and operational contracts | Tasks 2/3: source failure returns review/unavailable and preserves user input; coordinate errors are explicit; statuses remain keyboard-accessible and readable. | GIS fixtures for ordering/range/Null Island and geometry validation where spatial acquisition is accepted; UI states and actual browser contrast/focus/viewport evidence. No new spatial pipeline is inferred from this row. |

**Risks:** False legal certainty and cross-tenant disclosure have high impact; source freshness/licensing and duplicate local/server logic are concrete unresolved risks. Likelihood is not measured. Mitigate through Task 0, server-bound evidence, qualified rule review, shared accepted behavior and negative acceptance tests. No real-data, load, legal or production acceptance is claimed.

## 6. Validation, release and conversational handoff

**This documentation package:** Verify only the five approved files changed from the approval baseline; preserve existing source/untracked-file content; validate headers and portable links with `npm run docs:links`; independently review dependency/ADR/approval consistency and the Section 5 coverage. Record actual results in SPEC-UPDATE-035. No product test is needed to establish a documentation correction, and no runtime pass may be inferred.

**Future authorized implementation:** Targeted node:test RED/GREEN first, then `npm run test:quality`, `npx tsc --noEmit`, `npx eslint src/ --quiet`, `npm run build`, applicable `npm run security:gate` / `npm run security:scan`, `npm run governance:gate`, and `npm run docs:links`. Run `npm run compliance:check` for provenance/tenancy changes; manual regulatory assessment remains separate. Include mounted HTTP, applicable emulator isolation and real interactive-browser evidence; do not claim PASS for skips or unavailable infrastructure. Follow canonical security/Git gates; no commit, push, release or deployment is authorized by this plan.

**Handoff:** Baseline HEAD 0ce58dcae6682c723186f0f70420506e9018d984 on feat/pbi029-massing-and-feasibility-dossier. Planning reconciliation is authorized by QDR-065; implementation remains BLOCKED. Next safe action is owner/domain review of Task 0 evidence and decisions, followed by an explicitly scoped contract/plan amendment. Future rollout/rollback monitoring must be settled with the accepted API/storage scope; no schema, operational or deployment change is authorized here.
