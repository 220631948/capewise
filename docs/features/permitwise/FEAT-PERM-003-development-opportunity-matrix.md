<!--
FILE: docs/features/permitwise/FEAT-PERM-003-development-opportunity-matrix.md
PURPOSE: Level A Implementation-Ready Feature Specification for Development Potential & Multi-Parcel Assembly Feasibility Engine.
LAST-VERIFIED: 2026-10-14
AUTHORITY: High (Product Feature Specification)
-->

# FEAT-PERM-003 — Development Opportunity Matrix & Assembly Feasibility Engine

## Document Control
- **Status:** `PROPOSED` (Gate 1 Approved, Specification Authored)
- **Priority:** `P1` (Core Feasibility & Value Optimization Anchor)
- **Spec Level:** LEVEL A (Implementation-Ready)
- **Owner:** Financial GIS Architect / Lead Data Scientist
- **Product Domain:** Permitting & Land Use Feasibility (`PERM` / Domain 13)
- **Source Documents:** `SRC-031`, `SRC-035` (Opportunity Engine), DMS 2015
- **Related ADRs:** `docs/decisions/ADR-0019-property-identity-and-cadastral-lineage.md`, `docs/decisions/ADR-0025-explainable-scoring-and-ai-boundaries.md`

---

## 1. Executive Summary
The Development Opportunity Matrix & Assembly Feasibility Engine quantifies the maximum economic development potential of single parcels or multi-parcel site assemblies across Cape Town. Combining base statutory zoning bulk parameters (DMS 2015 Floor Factor, Maximum Permissible Height, Maximum Coverage) with multi-criteria location intelligence (MyCiTi / Metrorail public transport accessibility zones PT1/PT2, municipal infrastructure servicing capacity, proximity to economic hubs, and slope buildability), it computes a composite Development Opportunity Score (0–100) and projects potential gross leasable area (GLA) in square meters. For multi-parcel development sites, it calculates consolidated bulk yields upon erf consolidation.

---

## 2. Customer Problem
Property developers, land syndicators, and investment funds face severe opacity when assessing development potential:
1. Two adjacent erven with the identical zoning code (e.g. `GB1`) often have radically different development yields due to overlay zones: one may sit within a Standard Parking Zone requiring 2 bays per 100m² of floor space, while the other sits inside a designated PT1/PT2 public transport zone with zero minimum parking requirements, unlocking an extra floor of residential yield.
2. Evaluating development assemblies (buying 3 adjacent single residential houses to build a 20-unit apartment block) requires manual geometric calculations to project the combined building footprint, common boundary eliminations, and consolidated floor factor.
3. Investors waste weeks running spreadsheet pro-formas without spatial validation of actual permissible bulk ceilings.

---

## 3. Target Users & Personas
- **Real Estate Developers & Land Buyers:** Identifying underutilized parcels with high redevelopment potential (e.g. single-storey cottage in a 15m GB zone).
- **Property Assemblers & Land Syndicators:** Modeling bulk consolidation yields across multiple adjacent erven.
- **Investment Analysts & REIT Underwriters:** Benchmarking property acquisition yield against location intelligence metrics.

---

## 4. Jobs To Be Done (JTBD)
- **JTBD 1:** When I inspect a parcel, I want to see its maximum legal building envelope (maximum footprint sqm, maximum gross floor area sqm, maximum permissible storeys), so that I can estimate its total development capacity.
- **JTBD 2:** When I select two or more adjacent erven on the map, I want to simulate an Erf Consolidation, so that I can see the total unified bulk yield with internal common boundary setbacks eliminated.
- **JTBD 3:** When I explore an urban node, I want to filter for parcels with high "Zoning Headroom" (where existing built floor space is substantially lower than permissible statutory bulk).

---

## 5. Detailed Functional Requirements

### 5.1 Statutory Bulk Envelope Calculation
- **FR-PERM-003.1:** Engine computes statutory bulk capacity for any erf:
  - $\text{Site Area } (A) = \text{Erf Area in } \text{m}^2$
  - $\text{Max Permissible Coverage Area} = A \times \text{Coverage \%}$
  - $\text{Max Permissible Gross Floor Area (GFA)} = A \times \text{Floor Factor (FAR)}$
  - $\text{Max Permissible Height Ceiling} = \text{Height in Meters} \text{ and Estimated Storeys}$
- **FR-PERM-003.2:** Integrates Parking Overlay Zone (PT1 / PT2) status:
  - If erf intersects PT1 zone: minimum parking requirements reduced by 50%.
  - If erf intersects PT2 zone: zero minimum off-street parking required for commercial/residential uses under DMS 2015 Chapter 15.

### 5.2 Multi-Parcel Assembly Simulation (`PBI-033`)
- **FR-PERM-003.3:** User can select multiple adjacent parcels using a multi-select tool on the map.
- **FR-PERM-003.4:** The engine executes a spatial union (`ST_Union`) of parcel geometries, validates adjacency (`ST_Touches`), and eliminates shared interior boundary lines.
- **FR-PERM-003.5:** Calculates consolidated development parameters:
  - Total Consolidated Site Area: $\sum A_i$
  - Combined Gross Permissible Bulk: $\sum (A_i \times \text{FAR}_i)$
  - Internal boundary setbacks are removed, expanding the buildable core envelope.

### 5.3 Composite Development Opportunity Score (0–100)
- **FR-PERM-003.6:** Computes an explainable multi-criteria development index (ADR-0025):
  - **Zoning Bulk & Density Headroom (35%):** Permissible FAR vs estimated current built area.
  - **Public Transit Accessibility (25%):** Distance to MyCiTi BRT station or Metrorail node; PT1/PT2 overlay relief.
  - **Infrastructure Servicing Capacity (20%):** Water, electrical, and stormwater grid capacity status.
  - **Topography & Slope Buildability (10%):** DEM slope analysis (steep slopes >15% penalized for excavation cost).
  - **Surrounding Land Use Synergies (10%):** Proximity to retail, schools, and medical facilities.

---

## 6. Technical Architecture & Data Contracts

### 6.1 API Contract
```typescript
// POST /api/permitwise/opportunity/evaluate
interface OpportunityEvaluationRequest {
  sg26Codes: string[]; // 1 to N parcels for assembly
  consolidationSimulation: boolean;
}

interface OpportunityEvaluationResponse {
  assemblyId?: string;
  totalSiteAreaSqm: number;
  totalPermissibleBulkSqm: number;
  maxPermissibleStoreys: number;
  parkingZone: "STANDARD" | "PT1" | "PT2";
  opportunityScore: number; // 0 - 100
  subScores: {
    zoningHeadroom: number;
    transitAccessibility: number;
    infrastructureCapacity: number;
    slopeBuildability: number;
    neighborhoodSynergy: number;
  };
  unlockedAssemblyBonusSqm: number; // Extra buildable footprint from eliminated setbacks
  statutoryCitations: string[];
  evaluatedAt: string;
}
```

---

## 7. Acceptance Criteria (Definition of Done)
1. Single parcel evaluation on an `SR1` erf correctly calculates max coverage (50%), max floor factor (1.0), and max height (10.0m).
2. Selecting an erf in the Cape Town CBD correctly flags PT2 overlay status and zero parking bay minimums under DMS 2015 Chapter 15.
3. Multi-parcel assembly simulation across 2 adjacent erven eliminates internal common setbacks and returns consolidated bulk square meters.
4. Composite score (0–100) mathematically equals the sum of its five weighted sub-scores.
5. All calculations run in under 400ms for up to 5 assembled parcels.
