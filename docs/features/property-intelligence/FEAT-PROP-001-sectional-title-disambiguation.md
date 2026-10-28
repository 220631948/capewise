<!--
FILE: docs/features/property-intelligence/FEAT-PROP-001-sectional-title-disambiguation.md
PURPOSE: Feature requirements and evidence limits for Sectional Title Unit Disambiguation & Scheme Register.
LAST-VERIFIED: 2026-10-15 (portfolio reconciliation; source inspection only unless separately stated)
AUTHORITY: High (Product Feature Specification)
CHANGE NOTES: 2026-10-15 (PORTFOLIO-2026-10): Reconciled portfolio maturity, sequencing and feature-specific adverse acceptance; no implementation authorization.
  - 2026-10-28: Fixed mermaid flowchart parse error in §14 User Flow block (line 131) — quoted text with parentheses `'Unit 402' (Section 28)` inside node text broke mermaid's parser; replaced with plain text `Unit 402 Section 28`. Flowchart now validates.
-->

# FEAT-PROP-001 — Sectional Title Unit Disambiguation & Scheme Register

## Document Control
- **Status:** `PROPOSED` — documented intent/research; implementation readiness and evidence gates remain open.
- **Priority:** `P2` (Critical Market Parity Milestone for Residential Real Estate Adoption)
- **Spec Level:** LEVEL A (readiness conditional; see portfolio disposition)
- **Owner:** Data Acquisition Lead / Senior Geospatial Architect
- **Product Domain:** Property Intelligence & Identity (`PROP`)
- **Source Documents:** `SRC-004`, `SRC-005`, `SRC-007`, `SRC-010`, `SRC-018`, `SRC-025`, `SRC-027` (REV-03)
- **Last Reviewed:** 2026-10-07

---

## Portfolio disposition — 2026-10-15

- **Evidence classification:** `documented-unverified`. Source inspection and historical test records do not constitute a new runtime acceptance run.
- **Sequence / buyer outcome:** RESEARCH FIRST; DATA-004/RES-004.
- **Required boundary:** Parent erf, scheme, registered section and marketing unit/door are distinct identities. Show candidate ambiguity and retain the matching evidence; never attach parent-extent/valuation to a unit as if unit-specific.
- **Acceptance / adverse case:** Same door number in two schemes prompts selection; missing licensed unit data declines unit-specific output; no owner PII is needed for an agent planning/source brief.
- **Traceability:** [portfolio](../../planning/03-FEATURE-PORTFOLIO.md), [backlog](../../planning/05-PRODUCT-BACKLOG.md), [release gates](../../planning/12-QUALITY-GATES.md), [queue](../../planning/15-NEXT-WORK-QUEUE.md). Documentation approval is not implementation or charging authority. Remaining architecture and performance figures below are proposed targets unless accompanied by dated proof.


## 1. Executive Summary
Parent erf, scheme, registered section and marketing unit/door are distinct identities. Show candidate ambiguity and retain the matching evidence; never attach parent-extent/valuation to a unit as if unit-specific.

RESEARCH FIRST; DATA-004/RES-004. Detailed functional requirements below describe the target; they are not proof of production capability or professional acceptance.

---

## 2. Customer Problem

An apartment marketing address may resolve only to its parent erf. Agents need to distinguish scheme, registered section and door number before describing unit-specific extent, value or transfer history. Public parent geometry cannot establish unit data; vendor availability, current prices and demand are unverified research gates.

---

## 3. Target Users
- **Residential Estate Agents:** Managing apartment and townhouse listings across high-density Cape Town suburbs.
- **Sectional Title Buyers & Investors:** Evaluating unit participation quotas, body corporate levy exposures, and unit sales histories.
- **Conveyancing Attorneys:** Preparing transfer documents requiring legal section numbers and exclusive use area schedules.

---

## 4. Jobs To Be Done
- **JTBD 1:** When I search for an apartment building by name or address, I want to see a dropdown list of all registered units and door numbers, so that I can inspect the specific section I am marketing or purchasing.
- **JTBD 2:** When I inspect a sectional unit, I want to see its official registered Section Number, Participation Quota (PQ percentage), and unit floor area in m², so that I can accurately calculate its share of municipal rates and body corporate levies.
- **JTBD 3:** When no unit number is found in public data, I want an intuitive fallback to input the door number and participation quota manually, so that my due diligence dossier remains complete.

---

## 5. Business Value
- **Triples Addressable Market:** Unlocks the thousands of residential real estate agents who specialize in apartments and sectional developments in metropolitan Cape Town.
- **Eliminates Churn Vector:** Removes the single most frequent reason prospective subscribers give for retaining legacy Lightstone subscriptions.
- **Increases Search Query Volume:** Apartments transact with 3x the frequency of freestanding homes in urban nodes.

---

## 6. Commercial Model
- **Packaging:**
  - Included in Professional Subscription (R850/mo) and Team Subscription (R2,450/mo).
  - Single Sectional Title Due Diligence Dossiers available for R350 transactional checkout.
  - Free tier users can view Scheme Name and parent erf boundary, with individual unit rosters locked.

---

## 7. Current CapeWise State
- **Codebase Reality (`CAP-003`, `CAP-025`):**
  - CapeWise accurately identifies parent cadastral erven via Surveyor-General 21-digit keys (`PRCL_KEY`).
  - Zero sectional scheme collections or unit door mapping exist in Firestore or PostgreSQL.
  - Searches for apartment unit numbers currently fail or match street numbers arbitrarily.

---

## 8. Gap Analysis
1. Commercial bulk data licensing agreement for Deeds Office Sectional Title registers (`DATA-004`, `RES-004`).
2. Relational schema connecting parent erf to sectional schemes and individual section units (`DB-ENT-008`).
3. Unit disambiguation autocomplete UI in `AlgoliaParcelSearch.tsx` and parcel drawer tab.

---

## 9. In Scope
- Indexing of Sectional Scheme Names (e.g. "SS THE VERGE 124/2018") to parent cadastral erf numbers.
- Ingestion of Unit Roster: Section Number, Unit Door Number (where available), Floor Area (m²), Participation Quota (PQ).
- Disambiguation UI: When a parent erf contains multiple sectional units, display interactive unit selection drawer.
- Unit-level municipal valuation and rates derivation (Erf Valuation $\times$ PQ).
- Manual Unit Entry Fallback for unindexed sectional schemes.

---

## 10. Out of Scope
- Detailed 3D interior floor plans or architectural section drawings of individual apartments.
- Internal Body Corporate financial audit statements or AGM minutes (private body corporate records).

---

## 11. User Stories
- **`US-FEAT-PROP-07`**: As an agent, I want to search "The Verge Unit 204" and navigate directly to the unit's statutory detail card.
- **`US-FEAT-PROP-08`**: As a buyer, I want to see the unit's Participation Quota (PQ: 0.0452) and verify its share of total building rates.
- **`US-FEAT-PROP-09`**: As a conveyancer, I want the exported PDF Due Diligence Dossier to state both the parent erf number and legal section number.

---

## 12. Functional Requirements
- **`FR-FEAT-PROP-006`**: The search engine shall index sectional scheme names and match queries containing "Unit X" or "Flat Y".
- **`FR-FEAT-PROP-007`**: If a selected parcel is flagged as a Sectional Title parent erf, the drawer shall render a "Scheme Units" tab.
- **`FR-FEAT-PROP-008`**: The system shall calculate unit-specific municipal rates by applying the unit's PQ to the parent erf valuation or displaying unit-specific roll records where gazetted separately by CoCT.
- **`FR-FEAT-PROP-009`**: The system shall provide a manual unit creation wizard if a specific sectional unit has not yet been ingested from deeds feeds.

---

## 13. Non-Functional Requirements
- **Data Freshness:** Scheme unit rosters updated within 30 days of deeds registration.
- **Search Latency:** Scheme and unit disambiguation queries must return in < 350ms.

---

## 14. User Flow

```mermaid
flowchart TD
    A[User Searches 'The Verge Sea Point'] --> B[Algolia Matches Parent Erf 1234]
    B --> C[System Detects Sectional Scheme SS 124/2018]
    C --> D[Drawer Renders 'Sectional Units' Roster: 42 Units]
    D --> E[User Selects Unit 402 Section 28]
    E --> F[Drawer Displays Unit Detail: 85m², PQ: 2.38%, Roll Value: R3.2M]
    F --> G[Calculates coctFY2025 Rates for Unit 402]
    G --> H[User Exports Evidence-Sealed Sectional Dossier]
```

---

## 15. UX / Screen Requirements
- **Search Dropdown:** Sub-results grouped under scheme header:
  - `The Verge (SS 124/2018) — 42 Units`
  - `↳ Unit 101 · 65m²`
  - `↳ Unit 102 · 85m²`
- **Sectional Unit Drawer Tab (`SectionalUnitsTab.tsx`):**
  - Scheme Header: Scheme Name, Registration Year, Total Sections, Total PQ (100.00%).
  - Searchable Units Table: Section #, Door #, Floor Area, PQ (%), Est. Value.
  - "Add Missing Unit" manual fallback button.

---

## 16. Data Requirements
- Sectional Title Deeds Feed (`DATA-004`).
- Surveyor-General Sectional Title Plans (`DATA-005`).

---

## 17. Domain Model

```typescript
export interface SectionalSchemeRecord {
  id: string;               // Scheme Key, e.g. "SS_124_2018"
  parentErfId: string;
  schemeName: string;
  schemeNumber: string;     // e.g. "124/2018"
  allotmentArea: string;
  totalUnitsCount: number;
  units: Array<{
    sectionNumber: number;
    doorNumber?: string;
    floorAreaM2: number;
    participationQuota: number; // e.g. 0.0245 (2.45%)
    exclusiveUseAreas?: string[]; // e.g. ["Parking Bay P12", "Storeroom S4"]
    lastTransferDate?: string;
    lastTransferPriceZar?: number;
  }>;
}
```

---

## 18. API Requirements
- `GET /api/schemes/:schemeId/units`: Returns unit roster for scheme.
- `GET /api/parcels/:parcelId/sectional-scheme`: Resolves scheme key for parent erf.

---

## 19. Authorization Matrix
- **`Guest`:** Can see scheme overview; individual unit details blurred.
- **`standard_user` (Pro Tier):** Full access to all sectional unit details and transfer history.

---

## 20. Entitlement & Commercial Access
- Gated via `requireEntitlement('sectional_title_intelligence')`.

---

## 21. Integration Requirements
- Integrates with Algolia index (`DATA-010`) to support scheme name autocomplete.

---

## 22. GIS Requirements
- Highlight footprint maps the entire parent erf polygon; unit detail card clearly states that spatial geometry reflects the scheme parent land parcel.

---

## 23. AI Requirements
- Gemini assistant can interpret Sectional Title PQ formulas when calculating levy projections.

---

## 24. Loading, Empty, Error & Offline States
- **Manual Fallback:** If units are unindexed, user can input: Door Number, Extent (m²), and estimated PQ.

---

## 25. Accessibility Requirements
- Units table navigable using arrow keys and fully labeled for screen readers.

---

## 26. Security & Privacy
- Zero personal owner names displayed; only unit number, extent, and PQ.

---

## 27. Observability & Logging
- Logged: `{ event: 'sectional_scheme_viewed', schemeNumber, unitSelected }`.

---

## 28. Analytics & Funnel Metrics
- Percentage of searches resolving to sectional title units.

---

## 29. Acceptance Criteria

**Portfolio acceptance (required in addition to retained target cases):** Same door number in two schemes prompts selection; missing licensed unit data declines unit-specific output; no owner PII is needed for an agent planning/source brief.

- `GIVEN` an apartment search for "The Verge Unit 402"
- `WHEN` selected by a Pro subscriber
- `THEN` the system displays the unit extent, participation quota, and canonical `coctFY2025()` rates
- `AND` the resulting PDF export carries the correct Section Number and Scheme Name.

---

## 30. Dependencies
- Upstream: `DATA-004` (Deeds Feed Licensing), `RES-004` (Vendor Pricing Spike).

---

## 31. Research Questions
- `RES-004` (Deeds Sectional Feed Pricing). **Hard Blocker.**

---

## 32. Risks
- `RISK-007` (Vendor quotes prohibitive API fee for sectional data).

---

## 33. Rollout Considerations
- Execute research spike in Wave 2; release feature in Wave 3 upon data licensing closure.

---

## 34. Success Metrics
- > 30% increase in residential estate agent subscription retention following release.

---

## 35. Definition of Ready (DoR)
- [x] All 37 sections specified.
- [ ] Research spike `RES-004` completed.
- [ ] Vendor data contract signed.

---

## 36. Definition of Done (DoD)
- [ ] 50 top Cape Town sectional schemes ingested and tested.
- [ ] Unit search autocomplete functioning.
- [ ] Manual unit fallback wizard verified.

---

## 37. Traceability Matrix
- **PRD:** `PRD-FR-008`
- **TRD:** `TRD-INT-001`
- **FLOW:** `FLOW-005`
- **UX:** `UX-012`
- **DB:** `DB-ENT-008`
- **CAP:** `CAP-025`
- **BACKLOG:** `PBI-015`
- **RESEARCH:** `RES-004`

---
*End of Feature Specification FEAT-PROP-001*
