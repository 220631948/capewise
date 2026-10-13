<!--
FILE: docs/features/collaboration/FEAT-COLL-001-deals-pipeline-crm.md
PURPOSE: Level A Implementation-Ready Feature Specification for Institutional Deals Pipeline & Due Diligence Workspaces.
LAST-VERIFIED: 2026-10-07
AUTHORITY: High (Product Feature Specification)
-->

# FEAT-COLL-001 — Institutional Deals Pipeline & Due Diligence Workspaces

## Document Control
- **Status:** `PARTIAL` (Kanban deals board and dossier drawer active in code; team activity stream and stage transition validation missing)
- **Priority:** `P2` (Primary Multi-Seat Team Tier SaaS Expansion Engine — Wave 3)
- **Spec Level:** LEVEL A (Implementation-Ready)
- **Owner:** Principal Product Architect / Senior Frontend Engineer
- **Product Domain:** Collaboration & Portfolio CRM (`COLL`)
- **Source Documents:** `SRC-007`, `SRC-010`, `SRC-015`, `SRC-023`, `SRC-026`
- **Last Reviewed:** 2026-10-07

---

## 1. Executive Summary
The Institutional Deals Pipeline & Due Diligence Workspaces feature transforms CapeWise from a single-user spatial search tool into a collaborative deal-execution CRM for property development teams, land acquisition directors, and commercial broking agencies. Anchored by an interactive Kanban pipeline board (`src/pages/app/DealsPage.tsx`), it tracks properties across six statutory acquisition stages (Lead, Screening, Statutory Review, Offer / Negotiation, Due Diligence, Closed). It couples every deal record directly to live cadastral parcels, frozen `coctFY2025()` rates math, and instant 1-click Investment Committee (IC) deal memos. Bundled into Team subscriptions (R2,450/month), it drives multi-seat expansion and high SaaS retention.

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
- **JTBD 2:** When we advance a property through our approval stages, I want the system to enforce statutory checklist criteria (zoning verified, rates cleared, floodline screened) before allowing the deal to move forward.
- **JTBD 3:** When we present a candidate transaction to our investment committee, I want to generate a 1-click IC Deal Memo PDF compiling all team notes and frozen statutory underwriting.

---

## 5. Business Value
- **Drives Multi-Seat ARPU:** Primary motivation for upgrading from single-seat Professional (R850/mo) to 3-seat Team (R2,450/mo) or Enterprise plans.
- **Unassailable Switching Costs:** Once a real estate firm has 15 active development transactions, historical notes, and team files stored inside CapeWise, churn drops to near zero.
- **Connects Search to Execution:** Elevates CapeWise from an occasional lookup utility to the central operating system for property transactions.

---

## 6. Commercial Model
- **Packaging:**
  - **Developer / Team Subscription:** `HYPOTHESIS`: **R2,450 / month**, includes 3 team seats, unlimited active deals, shared pipelines, and deal memo exports.
  - **Additional Team Seats:** R650 / month per extra seat.
  - **Free / Pro Tiers:** Restricted to max 3 personal deals; team sharing and IC memo export locked.

---

## 7. Current CapeWise State
- **Implemented Codebase Assets:**
  - `src/pages/app/DealsPage.tsx`: Interactive Kanban board rendering columns for deal stages.
  - `src/components/deals/dossier/DealDossierDrawer.tsx` (300+ lines): Deal detail drawer displaying frozen statutory rates (`coctFY2025()`), zoning, and underwriting assumptions.
  - `src/components/deals/dossier/DealMemoPDFReport.tsx`: 1-click Investment Committee memo generator.
- **Current Limitations:**
  - Lacks real-time Firestore team activity stream (`deals_activity`).
  - Lacks strict stage-gate validation (users can drag deals to "Closed" without completing due diligence checklists).
  - Multi-tenant team invitation and seat assignment flows not yet fully wired.

---

## 8. Gap Analysis
1. Stage-gate checklist validation engine (`PBI-014`).
2. Real-time collaborative activity feed and team commenting.
3. Multi-seat tenant invitation management UI (`ENAB-003`, `FEAT-ADM-002`).

---

## 9. In Scope
- Six-stage Kanban board: `Lead`, `Screening`, `Statutory Review`, `Offer`, `Due Diligence`, `Closed`.
- Deal creation directly from parcel map drawer or Deals page.
- Direct linking between deal records and cadastral parcel geometries.
- Frozen statutory underwriting snapshot (locks `coctFY2025()` rates and zoning at time of offer).
- Team member assignment and shared notes.
- 1-click Investment Committee Deal Memo PDF export (`DealMemoPDFReport.tsx`).

---

## 10. Out of Scope
- Direct integration with banking wire transfer systems for paying escrow deposits.
- Legal contract signing (deeds transfer contracts signed outside CapeWise).

---

## 11. User Stories
- **`US-FEAT-COLL-01`**: As an analyst, I want to click "Add to Deals" from the parcel drawer, so that the property appears instantly on our team's Kanban board.
- **`US-FEAT-COLL-02`**: As an acquisition director, I want to view our total pipeline value and weighted expected profit across all active deals.
- **`US-FEAT-COLL-03`**: As a partner, I want to click "Export IC Deal Memo" and download a publication-grade investment paper in under 3 seconds.

---

## 12. Functional Requirements
- **`FR-FEAT-COLL-001`**: The system shall persist deal records in Firestore `/deals/{dealId}` scoped to `tenantId`.
- **`FR-FEAT-COLL-002`**: Dragging a deal between Kanban columns shall update `stage` with optimistic UI updates and backend synchronization.
- **`FR-FEAT-COLL-003`**: Advancing to `Due Diligence` shall require all preliminary checklist items (zoning confirmed, rates evaluated, title deed inspected) to be marked complete.
- **`FR-FEAT-COLL-004`**: The system shall compile an Investment Committee Deal Memo PDF using `pdf-lib` via `DealMemoPDFReport.tsx`.
- **`FR-FEAT-COLL-005`**: The system shall append an immutable activity log entry to `/deals/{dealId}/activity` whenever a deal's stage, value, or assigned team member changes.

---

## 13. Non-Functional Requirements
- **Concurrency:** Real-time updates between team members must synchronize in < 1,000ms via Firestore snapshot listeners.
- **Tenant Isolation:** Cross-tenant access strictly blocked by Firestore Security Rules (`TRD-SEC-003`).

---

## 14. User Flow

```mermaid
flowchart TD
    A[Analyst Finds Erf 5678 in Claremont on Map] --> B[Opens Parcel Drawer & Clicks 'Add to Deals Pipeline']
    B --> C[Deal Card Created in 'Lead' Column on DealsPage]
    C --> D[Analyst Assigns Team Member & Inputs Target Offer Price]
    D --> E[Team Reviews DMS 2015 Zoning & coctFY2025 Rates]
    E --> F[Moves Card to 'Statutory Review']
    F --> G[Acquisition Director Reviews Due Diligence Checklist]
    G --> H[Moves Card to 'Offer / Negotiation']
    H --> I[Clicks 'Generate Investment Committee Deal Memo']
    I --> J[DealMemoPDFReport Compiles Multi-Page Executive Summary]
    J --> K[Deal Approved by Investment Committee]
```

---

## 15. UX / Screen Requirements
- **Kanban Board (`DealsPage.tsx`):**
  - Six columns with drag-and-drop cards.
  - Column headers showing total card count and aggregate deal value (ZAR).
  - Search and filter bar (filter by Suburb, Assigned User, or Deal Value).
- **Deal Dossier Drawer (`DealDossierDrawer.tsx`):**
  - Property header with thumbnail map snapshot and Surveyor-General Erf #.
  - Underwriting Metrics: Target Purchase Price, Projected Gross Development Value (GDV), Estimated Rates Liability.
  - Due Diligence Checklist with interactive checkboxes.
  - Team Activity Log tab.

---

## 16. Data Requirements
- Firestore `/deals/{dealId}`: Core deal attributes.
- Firestore `/deals/{dealId}/activity`: Append-only audit stream.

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
- **Error:** undo optimistic move and keep the last persisted record; expose safe actionable message.
- **Unauthorized/Forbidden:** sign-in or permission message; disable unavailable actions without treating the UI as enforcement.
- **Offline/Slow network:** disclose unavailable persistence and pending request; no authenticated session-storage success fallback.
- **Retry:** retry the same command ID only for the same intent; conflict refresh requires a new explicit command.
- **Partial failure:** show every bulk outcome; retain successful results and roll back failed rows.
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
| ID | GIVEN / WHEN / THEN |
|---|---|
| AC-014-01 | GIVEN an authorized owner and a current version, WHEN an allowed ordinary transition occurs, THEN exactly one deal/version/history/activity change persists. |
| AC-014-02 | GIVEN any client role, WHEN it forges protected fields or activity, THEN rules deny it; an API cross-tenant/non-owner attempt also fails without mutation. |
| AC-014-03 | GIVEN a target at due diligence or later, WHEN any mandatory/applicable requirement is missing, duplicate, pending or waived, THEN the command is blocked; all verified requirements allow an otherwise authorized transition. |
| AC-014-04 | GIVEN a terminal deal, WHEN a same-tenant admin reopens with a trimmed reason of at least 10 characters and all applicable attestations, THEN it enters negotiation and required audit persists; ordinary terminal moves fail. |
| AC-014-05 | GIVEN competing current-version commands or a repeated command ID, WHEN executed, THEN only one competing update wins, identical replay returns its stored result, and changed-content reuse fails. |
| AC-014-06 | GIVEN value/assignee changes, WHEN an authorized command succeeds, THEN immutable activity reflects exactly the committed change; invalid membership/value or mandatory audit failure leaves no partial state. |
| AC-014-07 | GIVEN a mixed-success bulk action or unavailable persistence, WHEN the UI receives results, THEN each failed item rolls back and never produces a success toast/local authoritative fallback. |
| AC-014-08 | GIVEN two authenticated users in one tenant, WHEN a change commits, THEN bounded listeners converge and show the event once; a different tenant cannot read either record or event. |
| AC-014-09 | GIVEN a keyboard user, WHEN moving/reopening or recovering from denial, THEN labeled controls, focus and announcements remain usable. |
| AC-014-10 | GIVEN legacy ambiguity or history capacity exhaustion, WHEN a mutation is attempted, THEN review/capacity failure preserves history and never invents prior events. |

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
