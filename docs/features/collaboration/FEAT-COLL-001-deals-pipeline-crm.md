<!--
FILE: docs/features/collaboration/FEAT-COLL-001-deals-pipeline-crm.md
PURPOSE: Canonical Level A requirements, observed gaps and conditional PBI-014 workflow planning contract.
LAST-VERIFIED: 2026-10-15 (portfolio reconciliation; source inspection only unless separately stated)
AUTHORITY: High (Product Feature Specification)
CHANGE NOTES:
  - 2026-10-15 (PORTFOLIO-2026-10): Reconciled portfolio maturity, sequencing and feature-specific adverse acceptance; no implementation authorization.
  - Previous note: 2026-10-13 (QDR-025): reconciled ten-stage, tenant/checklist/activity policies and conditional plan; PARTIAL maturity retained, architecture Proposed and execution BLOCKED. Corrected unknown-response recovery and checklist exemption wording after review.
-->

# FEAT-COLL-001 — Institutional Deals Pipeline & Due Diligence Workspaces

## Document Control
- **Status:** `PARTIAL` — source surfaces exist; full data/end-to-end acceptance unverified; see portfolio disposition.
- **Priority:** `P2` (Primary Multi-Seat Team Tier SaaS Expansion Engine — Wave 3)
- **Spec Level:** LEVEL A (37-section specification; implementation readiness BLOCKED)
- **Owner:** Principal Product Architect / Senior Frontend Engineer
- **Product Domain:** Collaboration & Portfolio CRM (`COLL`)
- **Source Documents:** `SRC-007`, `SRC-010`, `SRC-015`, `SRC-023`, `SRC-026`
- **Last Reviewed:** 2026-10-13
- **Plan:** [PBI-014 conditional plan](../../plans/2026-10-13-pbi-014-deals-stage-validation-and-team-activity.md).
- **Architecture / policy:** [ADR-005](../../decisions/ADR-005-deal-workflow-and-activity-atomicity.md) **Proposed**; [QDR-019..025](../../engineering/DECISION-RECORDS.md#qdr-019--pbi-014-planning-selection) records approved intent and documentation scope, not architecture acceptance.

---

## Portfolio disposition — 2026-10-15

- **Evidence classification:** `partially-implemented-verified`. Source inspection and historical test records do not constitute a new runtime acceptance run.
- **Sequence / buyer outcome:** NEXT repeat agent use through PBI-014/021/022; ADR-005 remains Proposed.
- **Required boundary:** Reuse the existing saved-property and workspace owners. Evidence reuse must retain source dates, parcel identity, revision and access; a newer source creates a new assessment rather than rewriting a delivered version.
- **Acceptance / adverse case:** An agent can revisit a saved property and see changed/expired sources; revoking a client handoff prevents further access; stage/activity writes retain the existing atomicity approval gate.
- **Traceability:** [portfolio](../../planning/03-FEATURE-PORTFOLIO.md), [backlog](../../planning/05-PRODUCT-BACKLOG.md), [release gates](../../planning/12-QUALITY-GATES.md), [queue](../../planning/15-NEXT-WORK-QUEUE.md). Documentation approval is not implementation or charging authority. Remaining architecture and performance figures below are proposed targets unless accompanied by dated proof.


## 1. Executive Summary
The existing Deals board and dossier support a property-acquisition workflow; source inspection does not establish server validation or immutable team activity. PBI-014 plans a trustworthy tenant workflow using the canonical ten stages in `src/types/domain.ts`: lead, qualified, site_analysis, due_diligence, valuation, negotiation, offer, under_contract, closed and lost. The owner approved stage/checklist/visibility intent; the transaction and lifecycle architecture remains Proposed. Rates/PDF behavior is separate existing-feature scope, and commercial packaging and retention remain unvalidated hypotheses.

---

## 2. Customer Problem
Property development firms and commercial acquisition syndicates manage multi-million Rand land transactions across fragmented, chaotic tools: spreadsheets for deal tracking, email threads for due diligence notes, and desktop GIS folders for zoning maps. When a team member discovers an infill site or evaluates a statutory rates liability, that intelligence remains trapped in individual heads or local hard drives. Deal milestones are missed, acquisition parameters drift from initial pro-forma models, and partners cannot view pipeline progress in a unified spatial environment.

---

## 3. Target Users
- **Commercial Property Developers:** Managing multi-deal land acquisition funnels across Cape Town corridors.
- **Land Acquisition Directors & Analysts:** Collaborating on zoning departures, offer prices, and feasibility milestones.
- **Commercial Real Estate Broking Teams:** Tracking exclusive listings, mandate deadlines, and client offers.

---

## 4. Jobs To Be Done
- **JTBD 1:** When our acquisitions team identifies a prospective development erf on the map, I want to convert it into a deal card with one click, so that our entire team can collaborate on due diligence notes and underwriting.
- **JTBD 2:** When we advance a property to due diligence or later, I want explicit zoning/rates/title analyst attestations and applicable additional required items to gate entry; attestation does not certify source authenticity or statutory correctness.
- **JTBD 3:** When we present a candidate transaction to our investment committee, I want to generate a 1-click IC Deal Memo PDF compiling all team notes and frozen statutory underwriting.

---

## 5. Business Value
- **Commercial hypothesis:** shared acquisition workflows may support multi-seat retention/expansion; no price or churn outcome is validated by this plan.
- **User value:** reliable state and activity let teams follow acquisition work and recover from denied or uncertain writes.

---

## 6. Commercial Model
Historical packaging proposed R2,450/month for three Team seats, R650 per extra seat and a three-personal-deal limit. These are **HYPOTHESIS (unvalidated)**, not accepted PBI-014 prices or active controls. §20's availability/quota decision, RES-013/RES-017 and commercial research remain open. This documentation assignment implements no paywall or pricing change.

---

## 7. Current CapeWise State
**Observed at 39a7878; runtime checks NOT RUN:** `DealsPage.tsx:399-408,524-546,678-683,1024` has board/selector/bulk stage paths; `useDeals.ts:106-139,153-238` queries by owner, writes directly, mixes session state, defaults missing tenant and catches write failures. `DealDossierDrawer.tsx:206-259` uses generic checklist patches/stage callbacks; `AddDealDialog.tsx:201-249,286-304` creates timestamp-ID gap items and allows arbitrary creation stages. Rules `firestore.rules:337-342` allow tenant reads and broad owner/admin writes without an activity match. The domain supplies ten stages but no required workflow version. No deals API route was found in the inspected server. Existing PDF and invitation capabilities require their own evidence; this task does not certify them.

---

## 8. Gap Analysis
1. Server-controlled stage/checklist/field commands with truthful error and uncertain-outcome recovery.
2. Atomic stage/value/assignee activity, replay/version checks and required audit.
3. Tenant board/feed reads, legacy compatibility, authority/lifecycle decisions and retained dependency/research gates. Comments/invitations are separate feature scope.

---

## 9. In Scope
- Canonical ten-stage graph: owner adjacent forward/backward moves among active stages; explicit mark-lost from any active stage; under_contract to closed; ordinary terminal moves prohibited; tenant/platform admin reopen to negotiation with trimmed reason length at least 10.
- Stable mandatory codes `zoning_confirmed`, `rates_evaluated`, `title_deed_inspected`: exactly one verified record each, no waivers/missing/duplicates. Gate due_diligence and later targets including reopen; applicable additional required items also block. Earlier targets and mark-lost bypass this checklist gate only.
- Immutable activity for stage/value/assignee changes and all existing UI mutation paths. Same-tenant reads; assignment does not confer stage authority. Creation/lifecycle and field permissions use separately accepted ADR-005 choices.
- Proposed atomic history/activity/receipt/required audit, bounded subscriptions, idempotent recovery and no authenticated local success fallback.

---

## 10. Out of Scope
- Direct integration with banking wire transfer systems for paying escrow deposits.
- Legal contract signing (deeds transfer contracts signed outside CapeWise).
- PDF/rates changes, comments, invitation implementation, pricing decisions, legacy transformation, product execution and production operations in this planning assignment.

---

## 11. User Stories
- **`US-FEAT-COLL-01`**: As an analyst, I want to click "Add to Deals" from the parcel drawer, so that the property appears instantly on our team's Kanban board.
- **`US-FEAT-COLL-02`**: As an acquisition director, I want to view our total pipeline value and weighted expected profit across all active deals.
- **`US-FEAT-COLL-03`**: As a partner, I want to click "Export IC Deal Memo" and download a publication-grade investment paper in under 3 seconds.

---

## 12. Functional Requirements
- **`FR-COLL-001`** (former `FR-FEAT-COLL-001`): persist deals with verified tenant authority and same-tenant read visibility; no guessed tenant.
- **`FR-COLL-002`** (former `FR-FEAT-COLL-002`): every stage UI path follows the approved graph and server outcome; optimistic changes reconcile monotonically, confirmed rejection rolls back, unknown outcomes remain pending for reconciliation.
- **`FR-COLL-003`** (former `FR-FEAT-COLL-003`): gate due diligence/later targets/reopen on the three stable verified zoning/rates/title attestations plus applicable additional required items. No missing/duplicate/pending/waived mandatory pass; earlier targets and mark-lost bypass checklist only.
- **`FR-COLL-004`** (former `FR-FEAT-COLL-004`): existing Investment Committee Deal Memo requirement remains separate PDF verification scope; no library/rates rewrite authorized here.
- **`FR-COLL-005`** (former `FR-FEAT-COLL-005`): atomically append immutable server activity for actual stage/value/assignee changes; required privileged audit shares the state transaction.
- **`FR-COLL-006`**: terminal reopen is tenant/platform-admin only, negotiation target, trimmed reason length at least 10, checklist gate required; assignment alone never grants authority.
- **`FR-COLL-007`**: actor-bound digest/receipt replay returns the original authorized result without duplicate effects; changed ID reuse and stale new commands fail distinctly.
- **`FR-COLL-008`**: API and client rules independently prevent cross-tenant access and forged workflow/activity/history; protect create/delete replacement paths.
- **`FR-COLL-009`**: preserve legacy/history data and reject independent integrity/capacity failures for review; no silent initialization, invented attestations/events or truncation. Missing checklist codes alone do not override approved gate exemptions.

---

## 13. Non-Functional Requirements
- **Concurrency target:** <1,000ms commit-to-peer-visible in controlled two-session tests; record environment, 30 operations and median/p95. This is not measured production behavior.
- **Tenant isolation:** client rules and Admin API authorization both require actual denial tests; one cannot prove the other (`TRD-SEC-003`).
- **Reliability:** atomic required writes, bounded queries, monotonic reconciliation and explicit rejection/unknown-outcome recovery; no unbounded history growth or silent truncation.

---

## 14. User Flow

```mermaid
flowchart TD
    A[Analyst Finds Erf 5678 in Claremont on Map] --> B[Opens Parcel Drawer & Clicks 'Add to Deals Pipeline']
    B --> C[Deal Card Created in 'Lead' Column on DealsPage]
    C --> D[Analyst Assigns Team Member & Inputs Target Offer Price]
    D --> E[Team Reviews DMS 2015 Zoning & coctFY2025 Rates]
    E --> F[Adjacent moves through Qualified and Site Analysis]
    F --> G[Owner supplies required zoning/rates/title attestations]
    G --> H[Validated Due Diligence then adjacent later stages]
    H --> I[Clicks 'Generate Investment Committee Deal Memo']
    I --> J[DealMemoPDFReport Compiles Multi-Page Executive Summary]
    J --> K[Deal Approved by Investment Committee]
```

---

## 15. UX / Screen Requirements
- **Kanban Board (`DealsPage.tsx`):**
  - Ten canonical stage columns with drag-and-drop and a labeled keyboard action alternative.
  - Column headers showing total card count and aggregate deal value (ZAR).
  - Search and filter bar (filter by Suburb, Assigned User, or Deal Value).
- **Deal Dossier Drawer (`DealDossierDrawer.tsx`):**
  - Property header with thumbnail map snapshot and Surveyor-General Erf #.
  - Underwriting Metrics: Target Purchase Price, Projected Gross Development Value (GDV), Estimated Rates Liability.
  - Due Diligence Checklist with interactive checkboxes.
  - Proposed bounded team activity view; distinguish analyst attestation from authoritative evidence.

---

## 16. Data Requirements
- Firestore `/deals/{dealId}`: Core deal attributes.
- Proposed Firestore `/deals/{dealId}/activity`: immutable workflow stream, distinct from the existing privileged audit collections; state/activity/receipt/required audit couple in a transaction.

---

## 17. Domain Model

```typescript
// Existing canonical types: src/types/domain.ts, not a second six-stage model.
import type { DealRecord, DealStage, UnderwritingChecklistItem } from '../../../src/types/domain';

// PROPOSED additions; their presence in this spec is not implementation evidence.
type MandatoryRequirement = 'zoning_confirmed' | 'rates_evaluated' | 'title_deed_inspected';
type WorkflowDeal = DealRecord & { tenantId: string; workflowVersion: number };
type WorkflowRequirement = UnderwritingChecklistItem & {
  requirementCode: MandatoryRequirement | `custom:${string}`;
  verifiedByUid?: string;
};
```

The plan's types define command/event/receipt interfaces once. Existing `value`, `assignedTo?: string[]`, `evidenceDossier.dueDiligenceChecklist` and `stageHistory` are retained; the former artificial fields in this section were not a current implementation contract.

---

## 18. API Requirements
**PROPOSED, not existing endpoints:**
- `POST /api/deals`: create a lead with verified owner/tenant and server-managed workflow fields.
- `POST /api/deals/:id/stage`: `{ commandId, expectedVersion, action: 'move'|'reopen', toStage, reason? }`.
- `PATCH /api/deals/:id`: allowlisted value/assignment/ordinary metadata; no stage/history/tenant/owner patch.
- `PUT /api/deals/:id/checklist/:requirementCode`: owner attestation status, server-attributed actor/time; no arbitrary requirement removal or retagging.
- `POST /api/deals/stage/batch`: bounded per-deal commands and `{ results: [{ id, ok, result?, code? }] }`; each deal atomic, batch non-atomic.
- Reads use bounded tenant-scoped Firestore subscriptions; do not add a duplicate unbounded list endpoint. Memo generation remains the existing client component; no server memo route is asserted here.
- See the plan for success/error shapes, authorization-before-replay ordering and proposed lifecycle policy. Missing tenant, illegal transition, checklist block, conflict and unavailable persistence must be distinguishable without disclosing another tenant's record.

---

## 19. Authorization Matrix
**Approved:** tenant members read deals/activity in their tenant. Owners perform ordinary stage moves and marking lost. A tenant admin may reopen any terminal deal in their tenant; an admin who is not the owner cannot perform an ordinary stage move. Platform-admin actions are explicit and audited. Guests cannot use authenticated workflow commands.

**Proposed in ADR-005, acceptance required:** owner/tenant-admin value and assignee edits preserve the current broad edit authority but become allowlisted server commands; owner-only checklist attestations, including correction of terminal legacy deals; ordinary notes/tags preserve the existing owner/admin authority. Terminal freeze applies to stage transitions, not a new blanket prohibition on correcting attestations. Assignee membership source/consistency, lifecycle behavior, and any extra platform overrides remain architectural gates. Assignment alone never grants stage authority.

---

## 20. Entitlement & Commercial Access
**BLOCKED policy contract:** the earlier `requireEntitlement('deals_pipeline_crm')`/Free-three-deals wording was a proposal, not a verified implemented control. `src/server/requireEntitlement.ts:29-121` accepts a feature label but enforces subscription/export usage; it does not count deals. Owner must approve whether PBI-014 retains current deal availability or adds commercial restrictions, plus counting, active/archive treatment and atomic creation limits. Never reuse `exportQuota` as a deal quota or silently bypass `ENAB-005`.

---

## 21. Integration Requirements
- Integrates with Firestore real-time listeners for live multi-user card drag synchronization.
- Reuse existing authenticated request identity and tenant/platform audit paths. Do not call the best-effort audit service inside a retrying transaction; the required audit write must share its transaction.

---

## 22. GIS Requirements
- Clicking on any deal card centers the map on the linked parcel polygon.

---

## 23. AI Requirements
- AI suggestions are outside PBI-014 and cannot satisfy required attestations automatically. Any future parcel/notes egress follows existing PII scrubbing and provenance contracts.

---

## 24. Loading, Empty, Error & Offline States
- **Empty Column:** Displays dashed drop target: "Drag deals here or click + to add."
- **Loading:** stable board/feed skeleton, pending state tied to command ID.
- **Success:** show only after persisted result; replay must not add duplicate success events.
- **Confirmed rejection:** undo optimistic move using the newest persisted record; expose a safe actionable message.
- **Outcome unknown:** after a lost/timeout/disconnected response, retain the same command ID/payload and reconcile by authorized replay/refresh. Do not announce definitive success/failure or overwrite a newer record from an old snapshot.
- **Unauthorized/Forbidden:** sign-in or permission message; disable unavailable actions without treating the UI as enforcement.
- **Offline/Slow network:** disclose unavailable persistence and pending request; no authenticated session-storage success fallback.
- **Retry:** retry the same command ID only for the same intent; conflict refresh requires a new explicit command.
- **Partial failure:** show confirmed successes, confirmed rejections and unknown outcomes separately; retain accepted rows, roll back rejected rows and safely reconcile unknown rows with their original command IDs.
- **Legacy review:** display blocked data without guessed tenant, manufactured checklist completion or fake history.

---

## 25. Accessibility Requirements
- Keyboard drag-and-drop accessible via `Space` to pick up, arrow keys to move, `Space` to drop.
- Provide a labeled stage-action alternative, preserve focus after rejection/reopen, announce results, and use sanctioned tokens. Browser QA must verify actual keyboard/screen-reader behavior rather than infer it from sensors.

---

## 26. Security & Privacy
- Deals are strictly private to the creating tenant organization.
- Same-tenant visibility is deliberate; owner-only visibility in the superseded brief is not the approved policy. Missing/ambiguous legacy tenant records require review. No activity `dealLabel` snapshot may be used to leak an otherwise inaccessible record.
- Client activity creation/update/deletion and protected workflow mutations must all be denied, including owner and platform-admin client attempts. Server authorization is separately mandatory. Reason text is bounded, treated as untrusted input and excluded from general analytics.

---

## 27. Observability & Logging
- Proposed command outcomes carry `traceId`, command ID, deal ID, safe error code and duration. Activity carries server actor, tenant, change and version. Privileged audit uses existing redaction conventions and must persist atomically for reopen/platform actions. Do not log raw notes, emails, credentials or checklist evidence content.

---

## 28. Analytics & Funnel Metrics
- Average deal cycle time from `Lead` to `Closed`.
- Measurement is proposed and gated by `RES-017`; no adoption/latency baseline was measured. Existing analytics consent remains denied by default. No new analytics integration is part of this task.

---

## 29. Acceptance Criteria

**Portfolio acceptance (required in addition to retained target cases):** An agent can revisit a saved property and see changed/expired sources; revoking a client handoff prevents further access; stage/activity writes retain the existing atomicity approval gate.

| ID | GIVEN / WHEN / THEN |
|---|---|
| AC-014-01 | GIVEN an authorized owner and a current version, WHEN an allowed ordinary transition occurs, THEN exactly one deal/version/history/activity change persists. |
| AC-014-02 | GIVEN any client role, WHEN it forges protected fields or activity, THEN rules deny it; an API cross-tenant/non-owner attempt also fails without mutation. |
| AC-014-03 | GIVEN a target at due diligence or later, WHEN any mandatory/applicable requirement is missing, duplicate, pending or waived, THEN the command is blocked; all verified requirements allow an otherwise authorized transition. Missing mandatory codes alone do not block an otherwise authorized mark-lost or earlier-target move. |
| AC-014-04 | GIVEN a terminal deal, WHEN a same-tenant admin reopens with a trimmed reason of at least 10 characters and all applicable attestations, THEN it enters negotiation and required audit persists; ordinary terminal moves fail. |
| AC-014-05 | GIVEN competing current-version commands or a repeated command ID, WHEN executed, THEN only one competing update wins, identical currently authorized replay returns its stored result and changed-content reuse fails. A committed reopen replay succeeds without re-running terminal-state eligibility. |
| AC-014-06 | GIVEN value/assignee changes, WHEN an authorized command succeeds, THEN immutable activity reflects exactly the committed change; invalid membership/value or mandatory audit failure leaves no partial state. |
| AC-014-07 | GIVEN mixed bulk outcomes or a committed transaction whose response is lost, WHEN transport fails, THEN confirmed successes/rejections/unknowns stay distinct; confirmed rejected items roll back, unknown items retain the original command ID and reconcile without duplicate effects or false definitive failure/success. |
| AC-014-08 | GIVEN two authenticated users in one tenant, WHEN a change commits, THEN bounded listeners converge and show the event once; a different tenant cannot read either record or event. |
| AC-014-09 | GIVEN a keyboard user, WHEN moving/reopening or recovering from denial, THEN labeled controls, focus and announcements remain usable. |
| AC-014-10 | GIVEN independently blocking legacy tenant/owner/version/history ambiguity or history capacity exhaustion, WHEN a mutation is attempted, THEN review/capacity failure preserves history and never invents prior events. Missing checklist codes use AC-014-03's target gate and exemptions. |

FR-004 memo acceptance remains separate existing-feature verification; PBI-014 is not permission to alter rates or PDF behavior.

---

## 30. Dependencies
- Technical: `ENAB-001`, `ENAB-003`, `ENAB-005`, `ENAB-014`, `CAP-009`; historical CURRENT labels are not freshly run behavior checks.
- `IMP-016 → IMP-012` is still an unresolved recorded dependency. Inspect and obtain a retain/narrow/remove disposition before implementation; Firestore-only hook evidence does not authorize removing it.
- Architectural: Proposed ADR-005 and its field permissions, membership consistency, lifecycle, history capacity and legacy-version decisions.
- Commercial/research: §20 policy; `RES-013`, `RES-017` and `MS-08` acceptance. No research gate is closed or waived here.

---

## 31. Research Questions
- `RES-013`: repeat-demand evidence and delivery-wave disposition; `RES-017`: measurement taxonomy/baseline.
- Resolve §20 commercial policy and ADR-005 open architectural choices. Their answers are prerequisites, not blank implementation tasks.

---

## 32. Risks
- Source inspection does not prove conflict protection: current generic writes have no workflow version. Proposed version checks address workflow concurrency; notes merge policy remains separate.
- Forged history/activity, missing tenant, stale membership, swallowed audit failure, retry duplication, history growth, and legacy missing attestations are addressed by the plan's denial/failure tests and explicit architectural gates.

---

## 33. Rollout Considerations
- After separate architecture/dependency/implementation authorization, deploy server compatibility before denying legacy client workflow writes; test both upgrade and rollback in emulators, then an approved beta. A rollback must not restore unvalidated protected writes. No deployment or migration is authorized by this document.

---

## 34. Success Metrics
- The earlier >60% / five-active-deals target is an unvalidated retention hypothesis. `RES-013`/`RES-017` must establish sample, window and baseline before commercial acceptance. Technical correctness is measured by AC-014-01..10 independently of this hypothesis.

---

## 35. Definition of Ready (DoR)
- [x] 37 sections present; scoped documentation remediation approved 2026-10-13 (QDR-025).
- [x] Requirements, source evidence, acceptance and conditional plan linked.
- [ ] ADR-005 explicitly accepted and its open choices resolved.
- [ ] IMP-012, commercial access and research/wave dispositions recorded; applicable dependencies behavior-verified.
- [ ] Separate implementation authorization and repository DoR established. Code implementation is a DoD item, not proof of readiness.

---

## 36. Definition of Done (DoD)
- [ ] Collaborative real-time updates verified between two browser sessions.
- [ ] AC-014-01..10 demonstrated with policy/service/API/rules-emulator/browser evidence and applicable quality gates.
- [ ] Legacy compatibility, history growth and rollback verified within separately approved operational scope.
- [ ] Documentation synchronized with actual implementation; no hypothetical deal paywall reported as active.

---

## 37. Traceability Matrix
- **PRD:** `PRD-FR-012` (deal pipeline; FR-028 is evidence provenance)
- **TRD:** `TRD-ARCH-002`
- **FLOW:** `FLOW-008`
- **UX:** `UX-028`
- **DB:** `DB-ENT-016`, `DB-CON-004`; proposed workflow amendment in schema §PBI-014
- **CAP:** `CAP-009`
- **BACKLOG:** `PBI-014`
- **RESEARCH:** `RES-013`, `RES-017`
- **PLAN / TESTS:** [PBI-014 plan](../../plans/2026-10-13-pbi-014-deals-stage-validation-and-team-activity.md#requirements-to-proof); AC-014-01..10 map to tasks and future evidence there.

---
*End of Feature Specification FEAT-COLL-001*
