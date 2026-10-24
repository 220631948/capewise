<!--
FILE: docs/plans/2026-10-16-feat-spat-001-site-assembly-studio.md
PURPOSE: Implementation and regression test plan for FEAT-SPAT-001 (Multi-Parcel Site Assembly Studio, PBI-009).
LAST-VERIFIED: 2026-10-16 (initial plan creation; verified against siteAssemblyService.ts and site-assembly-feasibility.test.ts)
AUTHORITY: High (TDD Implementation Plan)
CHANGE NOTES:
  - 2026-10-16: Created formal TDD plan for FEAT-SPAT-001 (PBI-009) pinning Turf.js geometry union, topological contiguity checks, blended FAR weighting, and scenario feasibility modeling.
-->

# Implementation Plan — `FEAT-SPAT-001`: Multi-Parcel Site Assembly Studio

> **Backlog Work Item:** `PBI-009` (Wave 2)  
> **Plan Status:** `IMPLEMENTATION_READY` (Verified Implementation in Tree; Contract Tests Active)  
> **Test Harness:** `npx tsx scripts/site-assembly-feasibility.test.ts` (`node:test` + `node:assert/strict`)  

---

## A. Identity & Authority

- **Feature Title:** Multi-Parcel Site Assembly Studio & Land Consolidation Feasibility
- **Parent Specification:** [`docs/features/spatial-analysis/FEAT-SPAT-001-site-assembly-studio.md`](../features/spatial-analysis/FEAT-SPAT-001-site-assembly-studio.md)
- **Governing Architecture:** `src/services/siteAssemblyService.ts` (374 lines), `src/components/map/SiteAssemblyStudio.tsx`, `src/types/siteAssembly.ts`
- **Related ADRs:** [`ADR-002`](../decisions/ADR-002-spatial-coordinate-contract.md) (Spatial Coordinates & Topology), [`ADR-0019`](../decisions/ADR-0019-property-identity-and-cadastral-lineage.md) (Cadastral Lineage)

---

## B. Current Implementation State

1. **Spatial Aggregation Engine (`siteAssemblyService.ts`):**
   - Implements Turf.js polygon union (`turf.union`) across multiple selected cadastral parcels.
   - Detects topological contiguity: verifies whether parcels share a common boundary (touching edges) or are non-contiguous disjoint polygons.
   - Calculates area-weighted blended FAR across disparate zonings (e.g. 500 $m^2$ SR1 @ FAR 1.0 + 500 $m^2$ GB1 @ FAR 1.5 = blended FAR 1.25 across 1,000 $m^2$ total assembly).
2. **Interactive UI (`SiteAssemblyStudio.tsx`):**
   - Renders parcel selection drawer, consolidated footprint metrics, acquisition cost roll-up, and scenario comparisons.
   - Allows users to model rezoning scenarios on the consolidated site.
3. **Current Implementation Gaps & Technical Debt (Audit 2026-10-16):**
   - **Statutory Rates Invariant Divergence:** `src/services/siteAssemblyService.ts:237-239` currently hardcodes `0.0126` (commercial) and `0.0063` (residential) rate factors instead of delegating to `SpatialComputationService.coctFY2025(valuationZar, zoning)`. Refactoring to canonical delegation is required.
   - **Pre-Flight Spatial Validation:** `siteAssemblyService.ts` accepts raw parcel arrays without pre-flight Null-Island `[0,0]` rejection or `assertValidGeometry()` checks before invoking `@turf/union`.
   - Automated title deed servitude collision checks (`PBI-020` / `DATA-004`).
   - Lineage persistence to Firestore `/site_assemblies` under tenant scoping.

---

## C. Falsifiable Acceptance Criteria (TDD Test Matrix)

| ID | Specification | Passing Test Assertion |
|---|---|---|
| `AC-009-01` | Multi-Polygon Union & Geometric Area | Merging $N$ selected parcels produces a valid unified GeoJSON Polygon or MultiPolygon with total area matching the sum of parcel extents. |
| `AC-009-02` | Topological Contiguity Detection | Accurately distinguishes between contiguous touching parcels (`isContiguous: true`) and spatially isolated / disjoint parcels (`isContiguous: false`). |
| `AC-009-03` | Area-Weighted Blended FAR Calculation | Computes blended FAR as $\frac{\sum (\text{area}_i \times \text{FAR}_i)}{\sum \text{area}_i}$. Blended GFA exactly equals sum of individual statutory capacities. |
| `AC-009-04` | Valuation & Acquisition Cost Roll-Up | Aggregates municipal roll valuations and acquisition offer prices, calculating consolidated land cost per $m^2$ of developable bulk. |
| `AC-009-05` | Spatial Invariants & Coordinate Bounds | Rejects Null-Island `[0, 0]`, invalid geometries, and single-point anomalies with explicit validation errors. |
| `AC-009-06` | Consolidation Setback Recalculation | Eradicates internal common boundary setbacks between consolidated parcels while maintaining statutory setbacks along exterior perimeter boundaries. |

---

## D. Test Execution DAG & Verification Commands

```mermaid
flowchart TD
    T0["Task 0: Contract Verification<br/>src/types/siteAssembly.ts"] --> T1["Task 1: Geometric Union Tests<br/>Turf.js Polygon Merging"]
    T1 --> T2["Task 2: Contiguity Topology Tests<br/>Shared Boundary Detection"]
    T2 --> T3["Task 3: Blended Bulk & FAR Tests<br/>Area-Weighted Math"]
    T3 --> T4["Task 4: Financial Roll-Up Tests<br/>Valuation & Cost per m² Bulk"]
    T4 --> T5["Task 5: Test Suite Execution<br/>npx tsx scripts/site-assembly-feasibility.test.ts"]
```

### Execution Command:
```bash
npx tsx scripts/site-assembly-feasibility.test.ts
```

---

## E. Adverse & Edge Case Handling

1. **Non-Contiguous Assemblage:** When an investor selects parcels separated by a road or third-party erf, the engine warns `NON_CONTIGUOUS_SITE_ASSEMBLY` and evaluates them as a multi-node portfolio rather than a single unified development envelope.
2. **Sliver Gaps & Numerical Epsilon:** Incorporates spatial snapping tolerance (0.0001°) to prevent micro-slivers along shared municipal boundary lines from failing polygon union.
3. **Internal Servitude Overlap:** If an erf within the assembly contains a registered municipal drainage or electrical servitude, the buildable envelope excludes the servitude buffer from the consolidated footprint.

---

## F. Quality Gate Verification

Before marking this plan verified:
1. `node scripts/qa/verify-doc-links.mjs` must report 0 gating failures.
2. `npx tsc --noEmit` must pass with 0 errors.
3. `npm run test:quality` must pass all test suites.
