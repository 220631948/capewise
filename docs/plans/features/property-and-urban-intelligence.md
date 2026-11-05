<!--
FILE: docs/plans/features/property-and-urban-intelligence.md
PURPOSE: Feature specification and planning blueprint for 15-Minute City
         and Transit Accessibility Isochrone Engine (FEAT-URB-001 / PBI-053).
LAST-VERIFIED: 2026-11-05
CHANGE NOTES:
  - 2026-11-03: Created feature specification for urban accessibility and network routing.
  - 2026-11-05: Added bounded network-provider scorecard service and authenticated API
    adapter; pgRouting/PostGIS runtime provisioning remains outstanding.
-->

# FEAT-URB-001 — 15-Minute City & Transit Accessibility Engine

**Status:** Code implemented; pgRouting runtime verification pending  
**Parent Epic:** Spatial Analytics & Urban Due Diligence  
**Target PBI:** `PBI-053`

---

## 1. Problem & User Value

Property investors and urban analysts evaluating residential development feasibility need to understand multi-modal transit connectivity (walking, cycling, public transit) and access to essential amenities (schools, healthcare, grocery stores, MyCiTi bus routes, Metrorail stations).

---

## 2. In-Database Network Routing Architecture (pgRouting)

```mermaid
flowchart LR
    OSM["OpenStreetMap Street Network & CoCT Transit Stops"]
    --> Osm2Pgrouting["Network Topology Graph Builder"]

    Osm2Pgrouting --> PostGISTopology[("PostGIS transport_network Table")]
    
    UserQuery["User Selects Parcel & Travel Mode (Walk / Transit / Drive)"]
    --> IsochroneFn["pgRouting: pgr_drivingDistance() / pgr_alphashape()"]

    PostGISTopology --> IsochroneFn
    IsochroneFn --> Polygons["5, 10, 15-Minute Travel Polygons (GeoJSON)"]
    Polygons --> AmenityCounter["Spatial Intersection Count with Amenities"]
    AmenityCounter --> ClientMap["MapLibre Isochrone Visualizer & Scorecard"]
```

---

## 3. Data Contract & Output

```typescript
export interface AccessibilityScorecard {
  parcelSg26: string;
  walkScore15Min: number;             // 0-100 Accessibility Score
  transitScore15Min: number;          // 0-100 Transit Proximity Score
  amenitiesWithin15MinWalk: {
    schools: number;
    healthcare: number;
    groceryRetail: number;
    publicParks: number;
    mycitiBusStops: number;
    railStations: number;
  };
  isochroneContours: {
    minutes5: GeoJSON.Polygon;
    minutes10: GeoJSON.Polygon;
    minutes15: GeoJSON.Polygon;
  };
  provenance: {
    networkVersion: 'OSM_COCT_2026_Q4';
    evidenceTier: 'Tier 0';
  };
}
```

---

## 4. Acceptance Criteria & Quality Gates
- **AC-1:** Generates 5, 10, and 15-minute walking isochrone polygons from any parcel centroid in `< 250ms` using pgRouting.
- **AC-2:** Performs spatial intersection to count public transit stops and civic amenities within each contour.
- **AC-3:** Emits accessible GeoJSON contours strictly compliant with EPSG:4326.

## 5. Implementation Status

The scorecard service and authenticated route are implemented under
`src/services/urban/` and `src/server/routes/accessibilityRoutes.ts`. The default
adapter returns an explicit unavailable status when no network provider is configured,
so it never presents radial geometry as a routed result. A pgRouting/PostGIS provider,
live amenity ingestion, and measured `<250ms` production evidence remain required before
the acceptance criteria can be marked verified.
