<!--
FILE: docs/plans/2026-11-03-pbi-048-solar-dispatch-engine.md
PURPOSE: Authoritative TDD Implementation Plan for PBI-048 (Solar Dispatch Engine, Tariff Plan Store, and Two-Branch Comparison); defines interval battery simulation, TOU peak-arbitrage, energy conservation invariants, and City of Cape Town / Eskom Direct comparison with applicableDistributor null neutrality.
LAST-VERIFIED: 2026-11-03 (Implemented and verified locally; 10/10 tests PASS; 326/326 test:quality PASS)
AUTHORITY: High (Implementation Plan)
CHANGE NOTES:
  - 2026-11-03: Implementation complete and verified locally across 10 TDD assertions in scripts/pbi048.solarDispatch.test.ts (10/10 PASS). Implemented domain contracts in src/types/solarDispatch.ts and src/types/solar.ts, canonical TariffPlanStore in src/services/solar/tariffPlanStore.ts, SolarDispatchEngine with causal & perfect-foresight modes in src/services/solar/solarDispatchEngine.ts, TwoBranchComparisonService in src/services/solar/twoBranchComparisonService.ts, and Express endpoints in server.ts. All quality gates passing (tsc 0, eslint 0, test:quality 326/326, security:gate PASS, governance:gate PASS, docs:links PASS, docs:mermaid PASS).
-->

# PBI-048 — Solar Dispatch Engine, Tariff Plan Store & Two-Branch Comparison: TDD Plan

> **Status:** `IMPLEMENTED / CURRENT` — Implementation complete and verified locally across 10 TDD cases.  
> **Backlog:** `PBI-048`, `FEATURE`, `P1` (Solar & Storage Intelligence), `WAVE-3` (S3); [owner record](../planning/05-PRODUCT-BACKLOG.md).  
> **Parent Feature:** [`FEAT-SOL-001`](../features/solar/FEAT-SOL-001-solar-storage-intelligence.md) (Solar & Storage Intelligence).  
> **Prerequisites:** `PBI-046` (`/app/solar` site shell), `PBI-047` (PVGIS TMY adapter), measured compute benchmark.  
> **Governing Decisions:** [`ADR-0027`](../decisions/ADR-0027-solar-storage-architecture.md) (Solar & Storage Architecture Boundaries), `D-22`..`D-25`, `D-35`.  
> **Queue Location:** [`15-NEXT-WORK-QUEUE.md`](../planning/15-NEXT-WORK-QUEUE.md) §1.B / §4.  

---

## 1. Executive Summary & Problem Statement

Battery storage arbitrage and solar financial feasibility in Cape Town depend fundamentally on **tariff structures, seasonal time-of-use pricing, and interval-level dispatch mechanics**:

1. **TMY vs Consecutive Dispatch:** A Typical Meteorological Year (TMY) stitches synthetic months without day-to-day continuity. Real battery storage modeling requires interval dispatch with exact battery energy balance across hours, days, and seasons.
2. **Dual-Branch Distributor Ambiguity (D-24):** In the Western Cape, properties may be served by either the City of Cape Town (CoCT) or Eskom Direct. When the distributor is unconfirmed, neither branch may be silently assumed or defaulted. The system must compute both branches simultaneously and set `applicableDistributor: null`.
3. **Causal vs. Perfect-Foresight (D-22, D-23):** Reporting only perfect-foresight optimization overstates realistic customer savings, while reporting only greedy self-consumption hides peak-arbitrage value. The engine must compute a realistic causal baseline paired with the theoretical ceiling.
4. **Energy Conservation & Export Revenue Enforcement:** At every time interval, strict mathematical conservation must hold ($PV_{yield} = PV_{to\_load} + PV_{to\_batt} + PV_{export} + PV_{curtail}$; $Load = PV_{to\_load} + Batt_{to\_load} + Grid_{to\_load}$). Where feed-in is unapproved (e.g. Eskom Direct residential), export revenue must be strictly zero.
5. **Compute Performance (D-35):** 8760 hourly simulation intervals across 4 simulation passes (CoCT causal/foresight and Eskom causal/foresight) must execute in sub-250ms without blocking the host process.

---

## 2. Architecture & Decision Records

```mermaid
flowchart TD
    A["Client / TwoBranchComparisonCard"] -->|"1. POST /api/solar/dispatch/compare"| B["Express Gateway (server.ts)"]
    B -->|"2. requireAuth() + planningLimiter"| C["TwoBranchComparisonService.compareBranches()"]
    
    subgraph "Dual-Branch Simulation Matrix"
        C --> D1["1. CoCT Branch (Home User / SSEG)"]
        D1 --> D1A["CoCT Causal Self-Consumption"]
        D1 --> D1B["CoCT Perfect-Foresight Peak Arbitrage"]
        
        C --> D2["2. Eskom Direct Branch (Homepower / Miniflex)"]
        D2 --> D2A["Eskom Causal Self-Consumption"]
        D2 --> D2B["Eskom Perfect-Foresight Arbitrage"]
    end
    
    D1A --> S["Summary Aggregator & Energy Conservation Validation"]
    D1B --> S
    D2A --> S
    D2B --> S
    
    S -->|"3. 200 OK (TwoBranchComparisonResult, applicableDistributor: null)"| A
```

### Codified Decisions
- **`D-22` / `D-23` (Dual-Mode Causal & Ceiling):** Both causal self-consumption and perfect-foresight arbitrage are computed.
- **`D-24` (Neutral Two-Branch Comparison):** `applicableDistributor` is explicitly `null` when distributor is unconfirmed; neither CoCT nor Eskom is presented as default.
- **`D-25` (VAT Reconciliation):** Flag published tariff discrepancies without silently repairing official rates.
- **`D-35` (Compute Performance Benchmark):** High-throughput execution benchmark (> 50,000 intervals/sec).

---

## 3. Data Contracts & Mathematical Invariants

```typescript
export interface TwoBranchComparisonResult {
  siteId: string;
  assessmentTimestamp: string;
  simulationIntervalCount: number;
  coctBranch: {
    tariffPlan: TariffPlan;
    causalSummary: DispatchSummary;
    perfectForesightSummary: DispatchSummary;
  };
  eskomBranch: {
    tariffPlan: TariffPlan;
    causalSummary: DispatchSummary;
    perfectForesightSummary: DispatchSummary;
  };
  applicableDistributor: null;
  provenance: 'MODELLED';
  seed: number;
  computeDurationMs: number;
}
```

### Mathematical Invariants
1. **PV Generation Balance:** $\forall t, \quad PV_{yield}(t) = PV_{to\_load}(t) + PV_{to\_batt}(t) + PV_{export}(t) + PV_{curtail}(t)$
2. **Load Demand Balance:** $\forall t, \quad Load(t) = PV_{to\_load}(t) + Batt_{to\_load}(t) + Grid_{to\_load}(t)$
3. **Battery State of Charge:** $\forall t, \quad E_{min} \le E(t) \le E_{max}$
4. **Export Revenue Guard:** If $exportApproved = \text{false}$, $PV_{export}(t) = 0$ and $Revenue(t) = 0$.

---

## 4. Verification Evidence

- Test suite: `scripts/pbi048.solarDispatch.test.ts` (10/10 PASS)
- Quality regression suite: `npm run test:quality` (326/326 PASS)
- Full test suite: `npm run test:all` (PASS)
- Type check: `npx tsc --noEmit` (0 errors)
- Lint check: `npx eslint "src/" --quiet` (0 errors)
- Security gate: `npm run security:gate` (PASS)
- Governance gate: `npm run governance:gate -- --dir .` (PASS)
- Docs link gate: `npm run docs:links` (PASS)
- Mermaid syntax gate: `npm run docs:mermaid` (97/97 PASS)
- Compliance preconditions: `npm run compliance:check` (PASS)
