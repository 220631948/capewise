<!--
FILE: docs/features/permitwise/FEAT-PERM-002-departure-risk-engine.md
PURPOSE: Level A Implementation-Ready Feature Specification for Planning Departure Risk Scoring Engine & Statutory Blocker Gates.
LAST-VERIFIED: 2026-10-14
AUTHORITY: High (Product Feature Specification)
-->

# FEAT-PERM-002 — Planning Departure Risk Scoring Engine & Statutory Blocker Gates

## Document Control
- **Status:** `PROPOSED` (Gate 1 Approved, Specification Authored)
- **Priority:** `P1` (Core Risk Management Anchor)
- **Spec Level:** LEVEL A (Implementation-Ready)
- **Owner:** Risk Modeling Specialist / Lead Town Planning Engineer
- **Product Domain:** Permitting & Land Use Feasibility (`PERM` / Domain 13)
- **Source Documents:** `SRC-031`, `SRC-034` (Risk Engine), DMS 2015 Section 42
- **Related ADRs:** `docs/decisions/ADR-0022-regulatory-change-and-report-validity.md`, `docs/decisions/ADR-0025-explainable-scoring-and-ai-boundaries.md`

---

## 1. Executive Summary
The Planning Departure Risk Scoring Engine evaluates the likelihood, complexity, and statutory risk of obtaining municipal planning departures under Section 42(b) of the City of Cape Town Municipal Planning By-Law (MPBL). When a developer proposes building heights, floor factors (FAR), coverage percentages, or boundary setbacks exceeding statutory DMS 2015 limits, the engine computes an empirical Departure Risk Score (0–100) and assesses the risk tier (`LOW`, `MODERATE`, `HIGH`, `SEVERE_BLOCKER`). Crucially, the engine enforces a strict pre-flight **Hard Regulatory Blocker Gate** (ADR-0025) that automatically detects fatal statutory impediments (e.g. heritage demolition prohibitions, coastal setbacks, high-hazard floodlines) and prevents misleadingly favorable aggregate scores from masking fatal project flaws.

---

## 2. Customer Problem
Over 80% of urban real estate development in Cape Town requires municipal planning departures (e.g. building to 15m instead of 10m, relaxing common boundary setbacks from 3m to 0m, or reducing minimum on-site parking bays). 
However, determining whether a departure application will be approved or vehemently contested is a high-stakes gamble:
1. Municipal planning applications cost R50,000 to R250,000 in professional fees and take 6 to 18 months to progress through the Municipal Planning Tribunal (MPT).
2. If an erf has an unflagged statutory fatal flaw (such as an unrelaxable road widening servitude or heritage demolition ban), developers waste hundreds of thousands of rands on architectural drawings for a development that is statutorily dead-on-arrival.
3. Current pre-purchase screening lacks an automated tool that flags both mathematical departure deltas and hard statutory prohibitions simultaneously.

---

## 3. Target Users & Personas
- **Acquisition Directors & Developers:** Quantifying approval timeline risk and departure likelihood before making unconditioned binding land offers.
- **Consulting Town Planners:** Establishing initial departure schedules and public participation risk matrices for client proposals.
- **Commercial Lenders & Underwriters:** Assessing development approval risk before issuing mezzanine or construction financing.

---

## 4. Jobs To Be Done (JTBD)
- **JTBD 1:** When I test an aggressive development proposal (e.g. 5 storeys in a 3-storey zone), I want to see the exact percentage departure requested across height, bulk, and setbacks, so that I can quantify the variance.
- **JTBD 2:** When a candidate parcel has a fatal statutory impediment (e.g. inside a provincial floodline corridor or heritage conservation zone), I want an immediate unambiguous warning that caps the feasibility score, so that my team does not spend capital on unbuildable sites.
- **JTBD 3:** When I present an acquisition proposal, I want an explainable departure risk scorecard citing specific DMS 2015 sections and required application pathways.

---

## 5. Detailed Functional Requirements

### 5.1 Hard Regulatory Blocker Pre-Flight Gate (ADR-0025)
- **FR-PERM-002.1:** Prior to calculating any departure score, the engine shall execute a deterministic binary evaluation of statutory fatal blockers:
  - `HERITAGE_GRADE_1_OR_2`: Intersects Heritage Western Cape Provincial Heritage Site or Grade 1/2 register prohibiting demolition.
  - `COASTAL_HAZARD_BUFFER`: Lies seaward of the CoCT High Risk Coastal Setback Line.
  - `STORMWATER_100YR_FLOODLINE`: Building footprint intersects official 1:100 year storm hazard corridor.
  - `STATUTORY_ROAD_RESERVATION`: Boundary intersects gazetted transport road widening reserve.
- **FR-PERM-002.2:** If any blocker is detected, the engine shall:
  - Set `status: "FATAL_BLOCKER_DETECTED"`.
  - Cap overall departure feasibility score to a maximum of `25/100`.
  - Display a prominent red advisory alert naming the specific statute and prohibiting statutory assumption.

### 5.2 Mathematical Departure Variance Engine
- **FR-PERM-002.3:** For compliant properties, user enters proposed development parameters:
  - `proposedHeightMeters` (e.g. 15.0m vs base legal limit 10.0m)
  - `proposedFloorFactor` (e.g. 1.8 vs base legal limit 1.0)
  - `proposedCoveragePercent` (e.g. 75% vs base legal limit 50%)
  - `proposedStreetSetbackMeters` (e.g. 0.0m vs base legal limit 3.5m)
  - `proposedCommonSetbackMeters` (e.g. 1.0m vs base legal limit 3.0m)
- **FR-PERM-002.4:** The engine shall calculate the exact percentage variance for each dimension:
  $$\Delta\% = \frac{\text{Proposed} - \text{Permissible}}{\text{Permissible}} \times 100$$
- **FR-PERM-002.5:** Calculates composite Departure Risk Score (0–100) using weighted multi-criteria decision analysis:
  - Height Departure Delta (30% weight)
  - Bulk / Floor Factor Delta (30% weight)
  - Boundary Setback Relaxations (25% weight)
  - Parking Departure Delta (PT1/PT2 context relief) (15% weight)

### 5.3 Risk Tiers & Public Participation Advisory
- **FR-PERM-002.6:** Engine assigns risk category:
  - `0 - 25: LOW RISK` (Minor deviation, high precedent for administrative approval).
  - `26 - 55: MODERATE RISK` (Standard Section 42(b) departure, requires neighbor notification).
  - `56 - 80: HIGH RISK` (Substantial deviation, full public participation, high appeal risk).
  - `81 - 100: CRITICAL RISK / SEVERE` (Extreme departure, likely tribunal contestation or refusal).
- **FR-PERM-002.7:** Automatically flags required public participation channels (e.g. registered mail to immediate neighbors, advert in provincial gazette and local press).

---

## 6. Technical Architecture & Data Contracts

### 6.1 API Contract
```typescript
// POST /api/permitwise/parcels/:sg26/departure-risk
interface DepartureRiskRequest {
  sg26: string;
  proposedHeightMeters?: number;
  proposedFloorFactor?: number;
  proposedCoveragePercent?: number;
  proposedStreetSetbackMeters?: number;
  proposedCommonSetbackMeters?: number;
  proposedParkingBays?: number;
}

interface DepartureRiskResponse {
  sg26: string;
  hasFatalBlocker: boolean;
  fatalBlockers: Array<{
    code: string;
    statutoryAct: string;
    description: string;
  }>;
  departureRiskScore: number; // 0 - 100
  riskCategory: "LOW" | "MODERATE" | "HIGH" | "CRITICAL_RISK" | "FATAL_BLOCKER";
  dimensionDeltas: Array<{
    dimension: "HEIGHT" | "FLOOR_FACTOR" | "COVERAGE" | "STREET_SETBACK" | "COMMON_SETBACK";
    permissible: number;
    proposed: number;
    deltaPercent: number;
    requiresSection42Departure: boolean;
    byLawSection: string;
  }>;
  estimatedApprovalWindowMonths: { min: number; max: number };
  statutoryAdvisory: string;
  evaluatedAt: string;
}
```

---

## 7. Acceptance Criteria (Definition of Done)
1. Testing an erf intersecting a coastal setback line immediately triggers `FATAL_BLOCKER_DETECTED` with score capped at <= 25.
2. Evaluating a height increase from 10m to 15m on `SR1` erf correctly calculates a 50% departure delta and cites DMS 2015 Section 22.
3. Common boundary setback reduction from 3.0m to 0.0m correctly flags mandatory neighbor consent requirement under MPBL Section 42.
4. All mathematical scoring formulas run deterministically without LLM prompt variance.
5. All risk metrics output plain-language statutory disclaimers.
