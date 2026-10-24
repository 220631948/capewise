<!--
FILE: docs/features/permitwise/FEAT-PERM-001-permit-feasibility-screener.md
PURPOSE: Expanded feature brief with source/legal/readiness gates for Land Use Permitting & Zoning Feasibility Screener under CoCT DMS 2015.
LAST-VERIFIED: 2026-10-15 (portfolio reconciliation; source inspection only unless separately stated)
AUTHORITY: High (Product Feature Specification)
CHANGE NOTES: 2026-10-15 (PORTFOLIO-2026-10): Reconciled portfolio maturity, sequencing and feature-specific adverse acceptance; no implementation authorization.
-->

# FEAT-PERM-001 — Land Use Permitting & Zoning Feasibility Screener

## Document Control
- **Status:** `PARTIAL` — source surfaces exist; full data/end-to-end acceptance unverified; see portfolio disposition.
- **Priority:** `P1` (Core Anchor for PermitWise Expansion)
- **Spec Level:** LEVEL B (expanded brief; Level A promotion blocked on complete contracts and evidence)
- **Owner:** Senior Town Planning Lead / GIS Architect
- **Product Domain:** Permitting & Land Use Feasibility (`PERM` / Domain 13)
- **Source Documents:** `SRC-031` (PRD), `SRC-032` (User Stories), `SRC-033` (Architecture), DMS 2015
- **Related ADRs:** `docs/decisions/ADR-0017-permitwise-modular-architecture.md`, `docs/decisions/ADR-0024-gis-data-provenance-and-spatial-compute.md`

---

## Portfolio disposition — 2026-10-15

- **Evidence classification:** `partially-implemented-verified`. Source inspection and historical test records do not constitute a new runtime acceptance run.
- **Sequence / buyer outcome:** Later PermitWise; PBI-026/038 and legal/source gates retained.
- **Required boundary:** Rights matrices are incomplete. Site-specific zoning, amendments, split zoning, approvals and conditions require source evidence and qualified interpretation. Section numbers are not accepted solely because the seed brief cites them.
- **Acceptance / adverse case:** Unsupported zone or unresolved parcel returns requires-review; unknown use/condition is never permitted-by-default; a primary-use label is not a statement that every other approval is unnecessary.
- **Traceability:** [portfolio](../../planning/03-FEATURE-PORTFOLIO.md), [backlog](../../planning/05-PRODUCT-BACKLOG.md), [release gates](../../planning/12-QUALITY-GATES.md), [queue](../../planning/15-NEXT-WORK-QUEUE.md). Documentation approval is not implementation or charging authority. Remaining architecture and performance figures below are proposed targets unless accompanied by dated proof.


## 1. Executive Summary

Rights matrices are incomplete. Site-specific zoning, amendments, split zoning, approvals and conditions require source evidence and qualified interpretation. Section numbers are not accepted solely because the seed brief cites them.

Later PermitWise; PBI-026/038 and legal/source gates retained. Current code is scenario support or partial plumbing, not official planning approval, legal clearance or validated approval probability. Timing/financial targets in inherited seed material are unvalidated hypotheses.

---

## 2. Customer Problem
When evaluating candidate property acquisitions or advising clients on commercial redevelopment, property professionals face severe regulatory friction:
1. Municipal zoning certificates take 7 to 21 business days to issue from the City of Cape Town and cost municipal fees.
2. Understanding whether a proposed use (e.g. boutique hotel, medical consulting rooms, place of instruction, or second dwelling) is a a listed primary/additional/consent use or a use not established by the current schedule requires manual inspection of a 300-page statutory document.
3. Investors frequently acquire residential properties with the intention of operating businesses, only to discover fatal statutory prohibitions after transfer.

---

## 3. Target Users & Personas
- **Property Developers:** Rapidly screening infill parcels for commercial conversion or multi-unit residential yields.
- **Conveyancers & Property Attorneys:** Providing verified statutory land use disclosures during property sales transactions.
- **Architects & Town Planners:** Establishing baseline land use entitlements before drafting concept development proposals.
- **Commercial Property Brokers:** Marketing parcels with verified permitted use schedules to prospective buyers.

---

## 4. Jobs To Be Done (JTBD)
- **JTBD 1:** When I inspect an erf on the map, I want to see its official zoning classification and the full schedule of primary permitted uses, so that I know what can be built without council permission.
- **JTBD 2:** When I have a specific development intent (e.g. "Guesthouse with 6 rooms"), I want to search or select that use category, so that the system immediately tells me whether it requires a Consent Use application or Rezoning.
- **JTBD 3:** When I assemble a pre-acquisition due diligence memorandum, I want to export an executive summary of permitted rights with statutory by-law citations.

---

## 5. Business Value & Commercial Packaging
- **Conversion Engine:** Drives free guest users to register for tenant workspaces to unlock detailed permitted use matrices.
- **Subscription Tier:** Core feature of the Professional (R850/mo) and Developer/Team (R2,450/mo) tiers.
- **Competitive Differentiator:** Proposed value is readable, source-linked screening; no first-in-market assertion is established.

---

## 6. Detailed Functional Requirements

### 6.1 Cadastral Resolution & Base Zoning Extraction
- **FR-PERM-001.1:** System shall accept an erf identifier (`sg26Code` or `erfNumber` + `allotmentArea`) and resolve its official boundary polygon in EPSG:4326.
- **FR-PERM-001.2:** System shall perform a spatial point-in-polygon / intersection query against the official CoCT Zoning Layer to determine the active base zone code (e.g. `SR1`, `GR2`, `GB1`, `MU2`, `GI1`).
- **FR-PERM-001.3:** System shall display the human-readable zone title (e.g. "Single Residential 1: Conventional Housing", "General Business 1").

### 6.2 Primary Rights vs Consent Uses Matrix
- **FR-PERM-001.4:** For the resolved base zone, system shall return the structured statutory rights matrix defined under DMS 2015:
  - **Primary Permitted Uses:** Uses allowed as-of-right without town planning application (e.g. in `SR1`: Dwelling house, private road, open space, home occupation).
  - **Additional Use Rights:** Uses allowed subject to specific conditions without formal application (e.g. in `SR1`: Second dwelling, bed & breakfast establishment up to 3 bedrooms).
  - **Consent Uses:** Return the source-defined use, conditions and application reference only after current schedule/qualified review; do not infer a universal application section or SR1 example from the seed brief.
  - **Prohibited Uses:** All uses not falling into the above categories.

### 6.3 Land Use Intent Screener Search
- **FR-PERM-001.5:** User shall be able to type a plain-language development intent (e.g. "daycare", "office", "student accommodation") into a filter search bar.
- **FR-PERM-001.6:** The screener shall map the intent to the statutory DMS 2015 land use definition and output:
  - Regulatory Status: `PRIMARY_RIGHT` | `ADDITIONAL_USE` | `CONSENT_REQUIRED` | `REZONING_REQUIRED`
  - Statutory Reference: Exact chapter and section citation (e.g. "DMS 2015 Section 21(a)").
  - Municipal Application Type: Exact formal application required under the Municipal Planning By-Law (MPBL).

---

## 7. User Experience & Interaction Design
- **Entry Point:** Integrated directly into `src/components/layout/RightDetailDrawer.tsx` under a new tab: **"Permit Feasibility"** (`icon: FileCheck`).
- **Layout:**
  - Header: Base Zone Badge (e.g. `GB1 - General Business`) + Statutory By-law version tag (`DMS 2015`).
  - Search Input: "Search planned land use (e.g. medical consulting, guesthouse)..."
  - Permitted Rights Accordion: Grouped by Primary, Additional, and Consent Uses with expandable condition cards.
  - Interactive Visual Badges: Green (`Permitted`), Blue (`Consent Use`), Amber (`Departure Required`), Red (`Prohibited`).
  - Mandatory Advisory Notice: Styled in `surface-800` border with WCAG AA compliant text.

---

## 8. Technical Architecture & Data Contracts

### 8.1 API Contract
```typescript
// GET /api/permitwise/parcels/:sg26/zoning-feasibility
interface ZoningFeasibilityResponse {
  sg26: string;
  erfNumber: number;
  allotmentArea: string;
  baseZone: {
    code: string; // "SR1"
    name: string; // "Single Residential 1"
    category: "RESIDENTIAL" | "COMMERCIAL" | "INDUSTRIAL" | "MIXED_USE" | "OPEN_SPACE";
  };
  primaryUses: Array<{ useName: string; sectionRef: string; conditions?: string }>;
  additionalUses: Array<{ useName: string; sectionRef: string; conditions: string }>;
  consentUses: Array<{ useName: string; sectionRef: string; applicationType: string }>;
  statutoryNotice: string;
  evaluatedAt: string; // ISO 8601
}
```

### 8.2 Database Entities
- Consumes PostgreSQL table `dms_zoning_schedules` (`zone_code`, `use_name`, `entitlement_tier`, `by_law_section`, `max_scale_condition`).

---

## 9. Security, Tenancy & Compliance
- **Authentication:** Public guest exploration permits reading base zone and top 3 primary uses; full consent use schedule and search filtering requires tenant authentication (`RequireAuth`).
- **Data Provenance:** Every response cites the City of Cape Town Open Data Zoning Layer retrieval date and DMS 2015 Gazette number.

---

## 10. Acceptance Criteria (Definition of Done)
1. Resolving any valid Cape Town SG26 parcel code returns its exact base zoning and primary use schedule in under 300ms.
2. Searching "guesthouse" on an `SR1` erf correctly flags the use as `CONSENT_REQUIRED` citing DMS 2015 Section 21(c).
3. Searching "warehouse" on an `SR1` erf correctly flags the use as `REZONING_REQUIRED`.
4. Mandatory non-statutory disclaimer banner is rendered on all views.
5. All UI controls pass WCAG 2.1 AA accessibility scans with zero contrast violations.
