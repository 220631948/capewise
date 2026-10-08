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
export type DealStage = 'lead' | 'screening' | 'statutory_review' | 'offer' | 'due_diligence' | 'closed';

export interface DealRecord {
  id: string;
  tenantId: string;
  title: string;
  parcelId: string;
  erfNumber: string;
  allotmentArea: string;
  stage: DealStage;
  targetPurchasePriceZar: number;
  projectedGdvZar: number;
  assignedUserId: string;
  statutorySnapshot: {
    zoningCode: string;
    valuationZar: number;
    monthlyRatesZar: number;
    frozenAt: string;
  };
  dueDiligenceChecklist: {
    zoningVerified: boolean;
    ratesCleared: boolean;
    servitudesInspected: boolean;
    environmentalScreened: boolean;
  };
  createdAt: string;
  updatedAt: string;
}
```

---

## 18. API Requirements
- `GET /api/deals`: Returns all deals for authenticated tenant.
- `POST /api/deals`: Creates new deal.
- `PATCH /api/deals/:id`: Updates deal stage or underwriting metrics.
- `POST /api/deals/:id/memo`: Triggers Investment Committee PDF generation.

---

## 19. Authorization Matrix
- **`standard_user`:** Can create and edit assigned deals.
- **`tenant_admin`:** Can reassign deals, modify pipeline stages, and manage team members.
- **`Guest`:** Forbidden.

---

## 20. Entitlement & Commercial Access
- Gated via `requireEntitlement('deals_pipeline_crm')`. Free users limited to 3 personal deals.

---

## 21. Integration Requirements
- Integrates with Firestore real-time listeners for live multi-user card drag synchronization.

---

## 22. GIS Requirements
- Clicking on any deal card centers the map on the linked parcel polygon.

---

## 23. AI Requirements
- Spatial AI agent can analyze deal notes and suggest statutory checklist items based on property zoning.

---

## 24. Loading, Empty, Error & Offline States
- **Empty Column:** Displays dashed drop target: "Drag deals here or click + to add."

---

## 25. Accessibility Requirements
- Keyboard drag-and-drop accessible via `Space` to pick up, arrow keys to move, `Space` to drop.

---

## 26. Security & Privacy
- Deals are strictly private to the creating tenant organization.

---

## 27. Observability & Logging
- Logged: `{ event: 'deal_stage_changed', dealId, fromStage, toStage, tenantId }`.

---

## 28. Analytics & Funnel Metrics
- Average deal cycle time from `Lead` to `Closed`.

---

## 29. Acceptance Criteria
- `GIVEN` an active Team subscription
- `WHEN` an analyst creates a deal from Erf 5678 and drags it across pipeline columns
- `THEN` the stage updates in real time for all active team members
- `AND` the exported Investment Committee memo compiles the exact frozen statutory rates numbers.

---

## 30. Dependencies
- Upstream: `PBI-001` (Auth Parity), `PBI-004` (Billing), `CAP-009` (Deals Board).

---

## 31. Research Questions
- None. Core components exist in `src/pages/app/DealsPage.tsx`.

---

## 32. Risks
- Data conflict if two users edit deal notes concurrently; resolved via Firestore optimistic locking.

---

## 33. Rollout Considerations
- Release to early property developer beta testers in Wave 3.

---

## 34. Success Metrics
- > 60% of Team tier subscribers maintain >= 5 active deals on their board.

---

## 35. Definition of Ready (DoR)
- [x] All 37 sections specified.
- [x] `DealsPage.tsx` verified in repository.
- [ ] Stage-gate validation logic implemented.

---

## 36. Definition of Done (DoD)
- [ ] Collaborative real-time updates verified between two browser sessions.
- [ ] IC Memo export tested.
- [ ] Team tier paywall active.

---

## 37. Traceability Matrix
- **PRD:** `PRD-FR-028`
- **TRD:** `TRD-ARCH-002`
- **FLOW:** `FLOW-008`
- **UX:** `UX-028`
- **DB:** `DB-ENT-012`
- **CAP:** `CAP-009`
- **BACKLOG:** `PBI-014`
- **RESEARCH:** None

---
*End of Feature Specification FEAT-COLL-001*
