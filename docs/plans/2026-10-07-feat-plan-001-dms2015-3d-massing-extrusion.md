<!--
FILE: docs/plans/2026-10-07-feat-plan-001-dms2015-3d-massing-extrusion.md
PURPOSE: TDD implementation plan.
LAST-VERIFIED: 2026-11-06
CHANGE NOTES: Added slim documentation header per docs/AGENTS.md header requirement; no content changed.
-->

# FEAT-PLAN-001 DMS 2015 3D Building Envelope & Massing Extrusion Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Integrate the mature 1,272-line `ZoningEnvelopeMassingService.ts` into the MapPage viewport with camera pitch controls, dynamic MapLibre 3D polygon extrusion, and real-time zoning scenario bulk recalculations.

**Architecture:** Create a `Map3DMassingLayer` adapter that converts procedural building envelope polygons from `ZoningEnvelopeMassingService` into GeoJSON feature collections with `fill-extrusion` styling. Couple the camera transition (tilt to 60° pitch) to a floating `MassingMetricsHUD` that displays permissible floor factor, height ceiling, and gross leasable area (GLA).

**Tech Stack:** TypeScript, React, MapLibre GL JS (`fill-extrusion`), Turf.js, Three.js.

## Global Constraints
- Target frame rate must remain >= 55 FPS during 3D camera orbit on desktop browsers.
- All spatial coordinates must remain in WGS84 (`EPSG:4326`) `[longitude, latitude]`.
- Setback offsets must strictly adhere to statutory DMS 2015 tables for SR1, GR, GB, and MU zones.
- WebGL context loss must be handled gracefully without unmounting the underlying 2D map.
- Interactive 3D manipulation must be restricted to Developer/Team plan holders via `requireEntitlement`.

---

### Task 1: MapLibre 3D Extrusion Layer Adapter & Feature Builder

**Files:**
- Create: `src/components/map/3d/Map3DMassingLayer.ts`
- Create: `src/components/map/3d/types.ts`
- Test: `src/components/map/3d/__tests__/Map3DMassingLayer.test.ts`

**Interfaces:**
- Consumes: `ZoningEnvelopeMassingService.ts`
- Produces: `Map3DMassingLayer.buildExtrusionGeoJson(envelope: BuildingEnvelopeResult): GeoJSON.FeatureCollection`
- Produces: `Map3DMassingLayer.applyToMap(map: maplibregl.Map, features: GeoJSON.FeatureCollection): void`

- [ ] **Step 1: Write the failing test**

```typescript
// src/components/map/3d/__tests__/Map3DMassingLayer.test.ts
import { describe, it, expect } from 'vitest';
import { Map3DMassingLayer } from '../Map3DMassingLayer';

describe('Map3DMassingLayer', () => {
  it('converts building envelope floor plates into MapLibre fill-extrusion GeoJSON features', () => {
    const layerAdapter = new Map3DMassingLayer();
    const mockEnvelope = {
      parcelId: 'erf_1234',
      zoningCode: 'General Business 1',
      maxHeightMeters: 25.0,
      floorPlates: [
        {
          floorNumber: 1,
          baseHeightMeters: 0,
          topHeightMeters: 4.0,
          polygon: {
            type: 'Polygon' as const,
            coordinates: [[[18.42, -33.92], [18.43, -33.92], [18.43, -33.93], [18.42, -33.93], [18.42, -33.92]]],
          },
        },
        {
          floorNumber: 2,
          baseHeightMeters: 4.0,
          topHeightMeters: 7.0,
          polygon: {
            type: 'Polygon' as const,
            coordinates: [[[18.421, -33.921], [18.429, -33.921], [18.429, -33.929], [18.421, -33.929], [18.421, -33.921]]],
          },
        },
      ],
    };

    const geoJson = layerAdapter.buildExtrusionGeoJson(mockEnvelope as any);
    expect(geoJson.type).toBe('FeatureCollection');
    expect(geoJson.features).toHaveLength(2);
    expect(geoJson.features[0].properties?.base_height).toBe(0);
    expect(geoJson.features[0].properties?.height).toBe(4.0);
    expect(geoJson.features[1].properties?.base_height).toBe(4.0);
    expect(geoJson.features[1].properties?.height).toBe(7.0);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run src/components/map/3d/__tests__/Map3DMassingLayer.test.ts`  
Expected: FAIL with "Cannot find module '../Map3DMassingLayer'"

- [ ] **Step 3: Write minimal implementation**

```typescript
// src/components/map/3d/types.ts
export interface FloorPlateItem {
  floorNumber: number;
  baseHeightMeters: number;
  topHeightMeters: number;
  polygon: GeoJSON.Polygon;
}

export interface BuildingEnvelopeResult {
  parcelId: string;
  zoningCode: string;
  maxHeightMeters: number;
  floorPlates: FloorPlateItem[];
}

// src/components/map/3d/Map3DMassingLayer.ts
import { BuildingEnvelopeResult } from './types';

export class Map3DMassingLayer {
  static SOURCE_ID = 'capewise-3d-massing-source';
  static LAYER_ID = 'capewise-3d-massing-layer';

  buildExtrusionGeoJson(envelope: BuildingEnvelopeResult): GeoJSON.FeatureCollection {
    const features: GeoJSON.Feature[] = envelope.floorPlates.map((plate) => ({
      type: 'Feature',
      geometry: plate.polygon,
      properties: {
        floor_number: plate.floorNumber,
        base_height: plate.baseHeightMeters,
        height: plate.topHeightMeters,
        color: plate.floorNumber === 1 ? '#0284c7' : '#38bdf8', // Accent base vs upper
      },
    }));

    return {
      type: 'FeatureCollection',
      features,
    };
  }

  applyToMap(map: any, geoJson: GeoJSON.FeatureCollection): void {
    if (!map) return;

    if (map.getSource(Map3DMassingLayer.SOURCE_ID)) {
      map.getSource(Map3DMassingLayer.SOURCE_ID).setData(geoJson);
      return;
    }

    map.addSource(Map3DMassingLayer.SOURCE_ID, {
      type: 'geojson',
      data: geoJson,
    });

    map.addLayer({
      id: Map3DMassingLayer.LAYER_ID,
      type: 'fill-extrusion',
      source: Map3DMassingLayer.SOURCE_ID,
      paint: {
        'fill-extrusion-color': ['get', 'color'],
        'fill-extrusion-height': ['get', 'height'],
        'fill-extrusion-base': ['get', 'base_height'],
        'fill-extrusion-opacity': 0.85,
      },
    });
  }

  removeFromMap(map: any): void {
    if (!map) return;
    if (map.getLayer(Map3DMassingLayer.LAYER_ID)) {
      map.removeLayer(Map3DMassingLayer.LAYER_ID);
    }
    if (map.getSource(Map3DMassingLayer.SOURCE_ID)) {
      map.removeSource(Map3DMassingLayer.SOURCE_ID);
    }
  }
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run src/components/map/3d/__tests__/Map3DMassingLayer.test.ts`  
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/components/map/3d/
git commit -m "feat(3d): implement Map3DMassingLayer adapter for MapLibre fill-extrusion"
```

---

### Task 2: Massing Metrics HUD & Scenario Selector Component

**Files:**
- Create: `src/components/map/3d/MassingMetricsHUD.tsx`
- Test: `src/components/map/3d/__tests__/MassingMetricsHUD.test.tsx`

**Interfaces:**
- Consumes: `ZoningEnvelopeMassingService` metrics
- Produces: React UI component rendering permissible floor area, height, and scenario switcher.

- [ ] **Step 1: Write the failing test**

```typescript
// src/components/map/3d/__tests__/MassingMetricsHUD.test.tsx
import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import React from 'react';
import { MassingMetricsHUD } from '../MassingMetricsHUD';

describe('MassingMetricsHUD', () => {
  it('renders statutory bulk, height limit, and floor count metrics', () => {
    render(
      <MassingMetricsHUD
        zoningCode="Single Residential 1"
        maxBulkM2={450}
        maxHeightMeters={10.0}
        maxStoreys={3}
        coverageRatio={0.5}
        onScenarioChange={() => {}}
      />
    );

    expect(screen.getByText(/Single Residential 1/i)).toBeDefined();
    expect(screen.getByText(/450 m²/i)).toBeDefined();
    expect(screen.getByText(/10.0 m/i)).toBeDefined();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run src/components/map/3d/__tests__/MassingMetricsHUD.test.tsx`  
Expected: FAIL with "Cannot find module '../MassingMetricsHUD'"

- [ ] **Step 3: Write minimal implementation**

```typescript
// src/components/map/3d/MassingMetricsHUD.tsx
import React from 'react';

export interface MassingMetricsHUDProps {
  zoningCode: string;
  maxBulkM2: number;
  maxHeightMeters: number;
  maxStoreys: number;
  coverageRatio: number;
  onScenarioChange: (newZoning: string) => void;
  onClose?: () => void;
}

export const MassingMetricsHUD: React.FC<MassingMetricsHUDProps> = ({
  zoningCode,
  maxBulkM2,
  maxHeightMeters,
  maxStoreys,
  coverageRatio,
  onScenarioChange,
  onClose,
}) => {
  return (
    <div className="absolute top-20 right-4 z-20 w-80 bg-slate-900/90 backdrop-blur-md border border-slate-700/60 rounded-xl p-4 text-white shadow-2xl">
      <div className="flex items-center justify-between pb-3 border-b border-slate-800">
        <div>
          <span className="text-[10px] font-semibold tracking-wider text-sky-400 uppercase">DMS 2015 3D Envelope</span>
          <h3 className="text-sm font-bold text-slate-100">{zoningCode}</h3>
        </div>
        {onClose && (
          <button
            onClick={onClose}
            className="text-slate-400 hover:text-white text-xs px-2 py-1 rounded bg-slate-800"
          >
            ✕
          </button>
        )}
      </div>

      <div className="grid grid-cols-2 gap-3 my-3">
        <div className="bg-slate-800/60 rounded-lg p-2.5">
          <span className="text-[10px] text-slate-400 block">Permissible Bulk</span>
          <span className="text-base font-bold text-emerald-400">{maxBulkM2.toLocaleString()} m²</span>
        </div>
        <div className="bg-slate-800/60 rounded-lg p-2.5">
          <span className="text-[10px] text-slate-400 block">Height Ceiling</span>
          <span className="text-base font-bold text-sky-400">{maxHeightMeters.toFixed(1)} m</span>
        </div>
        <div className="bg-slate-800/60 rounded-lg p-2.5">
          <span className="text-[10px] text-slate-400 block">Max Storeys</span>
          <span className="text-sm font-semibold text-slate-200">{maxStoreys} Floors</span>
        </div>
        <div className="bg-slate-800/60 rounded-lg p-2.5">
          <span className="text-[10px] text-slate-400 block">Site Coverage</span>
          <span className="text-sm font-semibold text-slate-200">{(coverageRatio * 100).toFixed(0)}%</span>
        </div>
      </div>

      <div className="pt-2 border-t border-slate-800">
        <label className="text-[10px] text-slate-400 block mb-1">Simulate Rezoning Scenario</label>
        <select
          value={zoningCode}
          onChange={(e) => onScenarioChange(e.target.value)}
          className="w-full bg-slate-800 border border-slate-700 text-xs rounded-lg px-2.5 py-1.5 text-slate-200 focus:outline-none focus:ring-1 focus:ring-sky-500"
        >
          <option value="Single Residential 1">Single Residential 1 (SR1)</option>
          <option value="General Residential 2">General Residential 2 (GR2)</option>
          <option value="General Residential 4">General Residential 4 (GR4)</option>
          <option value="General Business 1">General Business 1 (GB1)</option>
          <option value="Mixed Use 2">Mixed Use 2 (MU2)</option>
        </select>
      </div>
    </div>
  );
};
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run src/components/map/3d/__tests__/MassingMetricsHUD.test.tsx`  
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/components/map/3d/MassingMetricsHUD.tsx src/components/map/3d/__tests__/
git commit -m "feat(3d): add MassingMetricsHUD component with scenario simulation dropdown"
```

---
*End of Implementation Plan FEAT-PLAN-001*
