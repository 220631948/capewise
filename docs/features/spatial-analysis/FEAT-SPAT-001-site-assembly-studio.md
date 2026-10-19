<!--
FILE: docs/features/spatial-analysis/FEAT-SPAT-001-site-assembly-studio.md
PURPOSE: Feature requirements and evidence limits for Multi-Parcel Site Assembly & Consolidation Studio.
LAST-VERIFIED: 2026-10-15 (portfolio reconciliation; source inspection only unless separately stated)
AUTHORITY: High (Product Feature Specification)
CHANGE NOTES: 2026-10-15 (PORTFOLIO-2026-10): Reconciled portfolio maturity, sequencing and feature-specific adverse acceptance; no implementation authorization.
-->

# FEAT-SPAT-001 — Multi-Parcel Site Assembly & Consolidation Studio

## Document Control
- **Status:** `PARTIAL` — source surfaces exist; full data/end-to-end acceptance unverified; see portfolio disposition.
- **Priority:** `P1` (High-Ticket Institutional Developer Tool — Target Wave 2)
- **Spec Level:** LEVEL A (readiness conditional; see portfolio disposition)
- **Owner:** Principal Geospatial Architect / Land Acquisition Product Lead
- **Product Domain:** Spatial Analysis & GIS (`SPAT`)
- **Source Documents:** `SRC-001`, `SRC-007`, `SRC-016`, `SRC-023`, `SRC-025`, `SRC-027` (REV-04)
- **Last Reviewed:** 2026-10-07

---

## Portfolio disposition — 2026-10-15

- **Evidence classification:** `partially-implemented-verified`. Source inspection and historical test records do not constitute a new runtime acceptance run.
- **Sequence / buyer outcome:** Later developer workflow; not pilot minimum.
- **Required boundary:** Spatial union is a scenario, not approved cadastral consolidation or automatic removal of legal setbacks. Validate topology, contiguity, intervening roads, mixed zones and source accuracy separately.
- **Acceptance / adverse case:** Overlapping inputs do not double-count area; point-touch/disjoint parcels and road reserves are explicit; missing title/servitude evidence prevents a legal consolidation verdict.
- **Traceability:** [portfolio](../../planning/03-FEATURE-PORTFOLIO.md), [backlog](../../planning/05-PRODUCT-BACKLOG.md), [release gates](../../planning/12-QUALITY-GATES.md), [queue](../../planning/15-NEXT-WORK-QUEUE.md). Documentation approval is not implementation or charging authority. Remaining architecture and performance figures below are proposed targets unless accompanied by dated proof.


## 1. Executive Summary
Spatial union is a scenario, not approved cadastral consolidation or automatic removal of legal setbacks. Validate topology, contiguity, intervening roads, mixed zones and source accuracy separately.

Later developer workflow; not pilot minimum. Detailed functional requirements below describe the target; they are not proof of production capability or professional acceptance.

---

## 2. Customer Problem
Urban infill developers and land assembly specialists rarely develop a single stand in isolation. Maximizing land value typically requires acquiring 2 to 8 adjacent single residential or commercial plots, demolishing existing structures, and consolidating the land into a single large development parcel. Currently, evaluating such an assembly requires manually querying each parcel in municipal GIS portals, transcribing erf extents and rates into spreadsheets, manually summing floor area factors, and hiring a land surveyor to verify that the parcels share contiguous boundaries. This process takes 1 to 2 weeks per site and introduces severe spreadsheet errors.

---

## 3. Target Users
- **Urban Infill Property Developers:** Aggregating adjacent residential stands for high-density sectional title townhouses or apartment blocks.
- **Commercial Land Acquisition Directors:** Evaluating city block consolidation for retail shopping centres or logistics parks.
- **Commercial Property Brokers:** Pitching multi-owner land assembly packages to institutional property syndicates.

---

## 4. Jobs To Be Done
- **JTBD 1:** When I am scouting an urban infill corridor, I want to click multiple adjacent parcels on the map and see an immediate geometric union and total site area, so that I can evaluate whether the combined footprint meets our minimum project threshold.
- **JTBD 2:** When I aggregate parcels with different zoning classifications, I want the system to compute the combined permissible floor area and total rates liability, so that I can underwrite the consolidation feasibility.
- **JTBD 3:** When I present an assembly opportunity to investment committee partners, I want to export a unified Land Assembly Memo with consolidated boundary graphics and financial returns.

---

## 5. Business Value
- **Enterprise & Team Tier Catalyst:** Direct catalyst for selling multi-seat Team (R2,450/mo) and Enterprise subscriptions (R6,500+/mo) to commercial real estate development firms.
- **Deep Switching Barrier:** Development teams managing active multi-million Rand land assembly pipelines inside CapeWise face near-impossible friction to switch to another platform.
- **PropTech Category Dominance:** No other real estate platform in South Africa provides interactive, automated multi-parcel zoning consolidation in the browser.

---

## 6. Commercial Model
- **Packaging (HYPOTHESIS):**
  - **Developer / Team Subscription:** `HYPOTHESIS`: **R2,450 / month**, includes unlimited site assembly modeling, multi-erf feasibility exports, and team sharing.
  - **Single Site Assembly Investment Memo:** R750 one-off export for non-subscribers.
  - **Free Tier:** Restricted to selecting max 2 parcels with watermarked results.

---

## 7. Current CapeWise State
- **Implemented Codebase Assets:**
  - `src/services/siteAssemblyService.ts` (374 lines): Mature spatial service providing `createAssembly()`, `addParcel()`, `removeParcel()`, Turf.js `union` geometry computation, and aggregate metric summation.
  - `src/components/map/SiteAssemblyStudio.tsx`: Interactive drawer component allowing users to manage active parcel lists and view consolidated land area.
  - `src/types/siteAssembly.ts`: TypeScript contracts for `SiteAssembly`, `AssemblyParcel`, and `ConsolidationFeasibility`.
- **Current Limitations:**
  - Does not yet check for intervening municipal road reserves or title deed servitudes between selected parcels.
  - Lacks checkout paywall and export integration into the main PDF reporting pipeline.

---

## 8. Gap Analysis
1. Multi-parcel statutory rates consolidation using `SpatialComputationService.coctFY2025()`.
2. Integration with `dossierPdfService.ts` to generate formal Land Assembly Investment Memos.
3. Server-side entitlement check restricting active assemblies to Developer tier users (`ENAB-005`).

---

## 9. In Scope
- Multi-parcel selection via map click or bounding box lasso tool.
- Topological contiguity verification (confirms parcels share adjacent polygon edges).
- Geometric boundary dissolve / spatial union into a single consolidated GeoJSON polygon.
- Consolidated property metrics: Total Extent (m²), Total Frontage (m), Combined Municipal Valuation (ZAR), Combined `coctFY2025()` Monthly Rates.
- Aggregated development capacity: Total Permissible Bulk (m²), Weighted Average Floor Factor.
- Acquisition financial modeling: Total Target Acquisition Cost, Price per m² of Land, Residual Land Value.

---

## 10. Out of Scope
- Formal submission of legal consolidation diagrams to the Surveyor-General's office.
- Guarantee that municipal planning tribunal will grant rezoning/consolidation approval.
- Automatic negotiation or contact details of individual parcel title owners.

---

## 11. User Stories
- **`US-FEAT-SPAT-01`**: As a developer, I want to click three adjacent erven and toggle "Assemble Site", so that the map highlights the merged boundary and displays the consolidated square meterage.
- **`US-FEAT-SPAT-02`**: As an analyst, I want to enter estimated acquisition prices for each erf and view the blended price per m² of permissible bulk.
- **`US-FEAT-SPAT-03`**: As a team member, I want to save the assembly project so that my development partners can inspect the site layout.

---

## 12. Functional Requirements
- **`FR-FEAT-SPAT-001`**: The system shall allow users to select up to 15 distinct parcels into a single active site assembly.
- **`FR-FEAT-SPAT-002`**: The system shall calculate the geometric union of all contiguous polygons using Turf.js `union()`.
- **`FR-FEAT-SPAT-003`**: If selected parcels do not share a common boundary, the system shall display a spatial advisory warning: *"Non-contiguous parcels selected; consolidation requires intermediate parcel acquisition."*
- **`FR-FEAT-SPAT-004`**: The system shall compute combined monthly municipal rates strictly by evaluating `coctFY2025()` for each constituent parcel and summing the result.
- **`FR-FEAT-SPAT-005`**: The system shall export a consolidated Land Assembly Deal Memorandum via `dossierPdfService.ts`.

---

## 13. Non-Functional Requirements
- **Performance:** Geometric union and metric aggregation for 10 parcels must execute in < 450ms.
- **Reliability:** Must handle complex multi-vertex concave parcels without polygon self-intersection artifacts.
- **Data Integrity:** Summed land area must match the exact sum of constituent surveyor-general extents.

---

## 14. User Flow

```mermaid
flowchart TD
    A[User Activates Assembly Tool in DrawToolbar] --> B[Clicks First Parcel on Map]
    B --> C[Clicks Adjacent Parcels 2, 3, 4]
    C --> D[siteAssemblyService Validates Boundary Contiguity]
    D --> E[Turf.js Dissolves Boundaries into Merged Polygon]
    E --> F[SiteAssemblyStudio Drawer Opens]
    F --> G[Displays Aggregated Extent, Valuation, coctFY2025 Rates]
    G --> H[User Inputs Target Acquisition Costs per Erf]
    H --> I[System Computes Blended Cost per Bulk m²]
    I --> J[User Clicks 'Export Land Assembly Memo']
    J --> K{Developer Entitlement Active?}
    K -- Yes --> L[Downloads PDF Investment Memo]
    K -- No --> M[Displays Paywall Modal: Developer Tier Required]
```

---

## 15. UX / Screen Requirements
- **Interactive Map Canvas:**
  - Constituent parcels highlighted in translucent emerald tint (`rgba(16, 185, 129, 0.2)`).
  - Consolidated outer perimeter rendered as thick solid indigo stroke (`#4f46e5`).
- **Assembly Studio Drawer (`SiteAssemblyStudio.tsx`):**
  - Constituent Parcels List: Reorderable cards showing Erf #, Extent, Zoning, Valuation.
  - "Add Parcel" and "Remove Parcel" quick actions.
  - Financial Underwriting Panel: Input fields for Offer Price per erf, Transfer Duty estimator, Demolition cost allowance.
  - Aggregated Metrics HUD: Total Area, Consolidated Bulk, Combined Rates.

---

## 16. Data Requirements
- Parcel boundaries from CoCT Cadastre (`DATA-001`).
- Valuation records from GV2025 roll (`DATA-002`).
- Zoning parameters from DMS 2015 tables (`DATA-003`).

---

## 17. Domain Model

```typescript
export interface SiteAssemblyModel {
  id: string;
  tenantId: string;
  name: string;
  createdAt: string;
  parcels: Array<{
    parcelId: string;
    erfNumber: string;
    allotmentArea: string;
    extentM2: number;
    zoningCode: string;
    valuationZar: number;
    monthlyRatesZar: number;
    targetOfferPriceZar?: number;
  }>;
  aggregatedMetrics: {
    totalExtentM2: number;
    totalValuationZar: number;
    totalMonthlyRatesZar: number;
    maxPermissibleBulkM2: number;
    isContiguous: boolean;
    blendedFloorFactor: number;
  };
  mergedGeometry: GeoJSON.Polygon | GeoJSON.MultiPolygon;
}
```

---

## 18. API Requirements
- `POST /api/assemblies`
  - Body: `{ name: string, parcelIds: string[] }`
  - Response: `{ assembly: SiteAssemblyModel }`
- `POST /api/assemblies/:id/export-memo`
  - Triggers PDF generation of consolidated deal memo.

---

## 19. Authorization Matrix
- **`Guest`:** Can select up to 2 parcels; cannot save assembly or export memo.
- **`standard_user` (Pro):** Can save 3 active assemblies.
- **`tenant_admin` / `standard_user` (Team/Developer):** Unlimited assemblies, financial underwriting, PDF memo export.

---

## 20. Entitlement & Commercial Access
- Gated via `requireEntitlement('site_assembly_studio')`.

---

## 21. Integration Requirements
- Persists saved assemblies to Firestore `/assemblies/{assemblyId}`.
- Generates PDF memo via `pdf-lib` pipeline.

---

## 22. GIS Requirements
- Spatial union executed via `@turf/union` with GeoJSON polygon validation.
- Outer perimeter length computed via `@turf/length` converted to street frontage estimate.

---

## 23. AI Requirements
- AI Agent can evaluate assembly feasibility by prompting: *"Analyze development yield for this 3-parcel assembly in Claremont zoned General Business 1."*

---

## 24. Loading, Empty, Error & Offline States
- **Empty State:** Drawer displays: *"Click on adjacent parcels on the map to begin assembling a development site."*
- **Error State:** If spatial union fails due to invalid polygon geometry, displays: *"Geometry self-intersection detected; constituent parcels retained as individual stands."*

---

## 25. Accessibility Requirements
- All constituent parcel cards can be removed via keyboard `Delete` or `Backspace`.

---

## 26. Security & Privacy
- Assemblies saved under `tenantId` are isolated via Firestore Security Rules.

---

## 27. Observability & Logging
- Logged: `{ event: 'assembly_created', parcelCount, totalExtentM2, tenantId }`.

---

## 28. Analytics & Funnel Metrics
- Funnel: `assembly_started` → `third_parcel_added` → `financial_underwriting_opened` → `memo_exported`.

---

## 29. Acceptance Criteria

**Portfolio acceptance (required in addition to retained target cases):** Overlapping inputs do not double-count area; point-touch/disjoint parcels and road reserves are explicit; missing title/servitude evidence prevents a legal consolidation verdict.

- `GIVEN` 3 adjacent residential stands in Rondebosch
- `WHEN` a user selects all 3 in the Site Assembly Studio
- `THEN` the system computes the dissolved boundary polygon with zero gaps
- `AND` the total site extent equals the exact sum of the 3 stands
- `AND` the combined rates match the sum of individual `coctFY2025()` evaluations.

---

## 30. Dependencies
- Upstream: `PBI-005` (Entitlements), `CAP-007` (Assembly Service).

---

## 31. Research Questions
- Validate geometry, boundary accuracy and business interpretation on representative Cape Town parcels; source presence does not prove production readiness.

---

## 32. Risks
- Legal risk of users assuming spatial union equals municipal approval; mitigated by clear town planning advisory disclaimers.

---

## 33. Rollout Considerations
- Target commercial property developers in Wave 2.

---

## 34. Success Metrics
- > 20 active commercial development assemblies modeled per month within 90 days.

---

## 35. Definition of Ready (DoR)
- [x] All 37 sections specified.
- [x] `siteAssemblyService.ts` verified in repository.
- [ ] Entitlement middleware wired (`ENAB-005`).

---

## 36. Definition of Done (DoD)
- [ ] Multi-parcel selection UI tested across 10 contiguous sites.
- [ ] Financial underwriting panel connected to live state.
- [ ] PDF export verified.

---

## 37. Traceability Matrix
- **PRD:** `PRD-FR-022`
- **TRD:** `TRD-ARCH-003`
- **FLOW:** `FLOW-006`
- **UX:** `UX-022`
- **DB:** `DB-ENT-015`
- **CAP:** `CAP-007`
- **BACKLOG:** `PBI-009`
- **RESEARCH:** None

---
*End of Feature Specification FEAT-SPAT-001*
