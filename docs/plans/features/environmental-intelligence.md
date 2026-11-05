<!--
FILE: docs/plans/features/environmental-intelligence.md
PURPOSE: Feature specification and planning blueprint for Wildfire Exposure
         and Environmental Risk Intelligence (FEAT-ENV-001 / PBI-052).
LAST-VERIFIED: 2026-11-05
CHANGE NOTES:
  - 2026-11-03: Created feature specification for environmental wildfire & thermal intelligence.
  - 2026-11-05: Added bounded FIRMS wildfire-risk service and authenticated API adapter;
    live boundary and historical-burn evidence remain provider-dependent.
-->

# FEAT-ENV-001 — Wildfire Exposure & Environmental Risk Intelligence

**Status:** Code implemented; provider/runtime verification pending  
**Parent Epic:** Spatial Due Diligence & ESG Screening  
**Target PBI:** `PBI-052`

---

## 1. Context & Business Need

Properties located in the Cape Peninsula, Table Mountain slopes (Camps Bay, Hout Bay, Constantia), and Helderberg/Somerset West face severe annual wildfire exposure along the Urban-Wildland Interface (WUI). Property insurers, buyers, and developers require verified historical burn scar records, active thermal anomaly proximity, and vegetation dry-season fuel load ratings.

---

## 2. Multi-Sensor Environmental Risk Architecture

```mermaid
flowchart TD
    FIRMS["NASA FIRMS API (VIIRS 375m NRT Thermal Detections)"] --> FireBuffer["Fire Buffer & Proximity Calculator"]
    SentinelNBR["Sentinel-2 NBR / NDVI (Burn Scars & Fuel Load)"] --> FuelModel["Fynbos Fuel Density Engine"]
    LandsatLST["Landsat 8/9 TIRS (Land Surface Temperature)"] --> ThermalModel["Urban Heat Exposure Index"]

    FireBuffer --> RiskAggregator["Spatial Risk Fusion Engine"]
    FuelModel --> RiskAggregator
    ThermalModel --> RiskAggregator

    RiskAggregator --> Output["Parcel Environmental Risk Profile (0-100 Score)"]
    Output --> Dossier["Due Diligence Dossier ESG Section"]
    Output --> MapOverlay["MapLibre Fire Risk Heatmap Layer"]
```

---

## 3. Risk Calculation Engine & Score Weights

```typescript
export interface EnvironmentalRiskResult {
  parcelSg26: string;
  wildfireRiskScore: number;          // 0-100 (0 = Negligible, 100 = Extreme)
  wuiDistanceMeters: number;          // Distance to nearest Fynbos/Mountain boundary
  historicalFiresWithin5km: number;   // Count of NASA FIRMS detections over 5 years
  burnScarExposureIndex: number;      // Derived from Sentinel-2 NBR delta
  urbanHeatIslandAnomalyC: number;    // Land Surface Temp deviation from metro mean (°C)
  vegetationFuelDensity: 'LOW' | 'MEDIUM' | 'HIGH' | 'EXTREME';
  provenance: {
    firmsLastUpdated: string;
    satelliteSceneDate: string;
    evidenceTier: 'Tier 1';
  };
}
```

---

## 4. Acceptance Criteria & Quality Gates
- **AC-1:** Calculates exact geodesic distance from parcel boundary to nearest SANBI Fynbos / CapeNature boundary.
- **AC-2:** Returns active NASA FIRMS thermal anomaly points within 10km radius if reported within the preceding 72 hours.
- **AC-3:** Generates a standardized Environmental Risk Score (0–100) integrated into the Due Diligence Dossier.

## 5. Implementation Status

The bounded wildfire-risk service and authenticated route are implemented under
`src/services/environmental/` and `src/server/routes/environmentalRiskRoutes.ts`.
The implementation validates EPSG:4326 input, bounds FIRMS requests, preserves Tier-1
provenance, and reports upstream unavailability explicitly. SANBI/CapeNature boundary
integration, historical burn-scar enrichment, and dossier wiring remain follow-up work.
