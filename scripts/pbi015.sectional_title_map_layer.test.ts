/** * ============================================================
 * FILE: scripts/pbi015.sectional_title_map_layer.test.ts
 * PURPOSE:
 *   Unit + contract tests for the Sectional Units map layer (PBI-015 map
 *   slice). Covers layer registration with fail-closed rights, Null-Island
 *   + Western Cape bounds rejection, unit-to-feature construction, cluster
 *   configuration, and the marker click handler contract.
 *
 * RESPONSIBILITIES:
 *   1. 'sectional_units' registered in mapLayerRegistry with rights 'approved'
 *   2. layerDataRights('sectional_units') === 'approved' (fail-closed default)
 *   3. Marker click handler opens unit detail (onUnitSelect + capewise:unit-selected event name)
 *   4. Null-Island [0,0] rejection
 *   5. Out-of-Western-Cape bounds rejection
 *   6. Valid Western Cape coordinate acceptance
 *   7. unitToFeature skips units without usable coordinates
 *   8. Cluster source config: cluster=true, clusterRadius, clusterMaxZoom, promoteId
 *   9. Individual markers render at zoom >= 15 (aligned with CLUSTER_MAX_ZOOM), clusters below
 *  10. markerLayer has no invalid ['zoom'] expression in filter and sets minzoom: CLUSTER_MAX_ZOOM
 *  11. Pending unit selection buffer consumes once per parentErfId and clears stale cross-parcel entries
 * ============================================================ */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { getLayer, layerDataRights, MAP_LAYER_REGISTRY } from '../src/registry/mapLayerRegistry';
import {
  SectionalUnitsLayer,
  SECTIONAL_UNITS_LAYER_IDS,
  CAPEWISE_UNIT_SELECTED,
  CLUSTER_MAX_ZOOM,
  UNIT_MARKER_MIN_ZOOM,
  CLUSTER_RADIUS,
  isValidSectionalUnitCoordinate,
  unitToFeature,
  type SectionalUnitsLayerProps,
} from '../src/components/map/SectionalUnitsLayer';
import {
  clearPendingSectionalUnitSelection,
  consumePendingSectionalUnitSelection,
  setPendingSectionalUnitSelection,
} from '../src/components/map/sectionalUnitSelection';
import type { SectionalUnitRecord } from '../src/types/sectionalTitle';

const WC_COORD: [number, number] = [18.4241, -33.9249]; // Cape Town, EPSG:4326 [lng, lat]

function makeUnit(overrides: Partial<SectionalUnitRecord> = {}): SectionalUnitRecord {
  return {
    id: 'unit-1',
    schemeId: 'scheme-1',
    sectionNumber: 1,
    doorNumber: 'Unit 101',
    floorAreaM2: 75,
    participationQuota: 0.0238,
    floorLevel: null,
    useType: 'residential',
    exclusiveUseAreas: [],
    metadata: { center: WC_COORD },
    ...overrides,
  };
}

describe('PBI-015: Sectional Units map layer registration', () => {
  it('1. sectional_units is registered in the canonical layer registry', () => {
    const layer = getLayer('sectional_units');
    assert.ok(layer, "'sectional_units' must be registered in mapLayerRegistry");
    assert.equal(layer.id, 'sectional_units');
    assert.equal(layer.category, 'cadastre');
    assert.equal(layer.geometryType, 'Point');
    assert.equal(layer.sourceType, 'geojson');
  });

  it('2. layerDataRights fails closed at approved for sectional_units', () => {
    assert.equal(layerDataRights('sectional_units'), 'approved');
    // An unregistered id defaults to unverified (fail-closed), not approved.
    assert.notEqual(layerDataRights('does-not-exist'), 'approved');
  });

  it('3. sectional_units is present in MAP_LAYER_REGISTRY', () => {
    const ids = MAP_LAYER_REGISTRY.map((l) => l.id);
    assert.ok(ids.includes('sectional_units'), 'sectional_units must appear in MAP_LAYER_REGISTRY');
  });
});

describe('PBI-015: Sectional Units marker click handler contract', () => {
  it('4. SectionalUnitsLayer exports a valid React component', () => {
    assert.strictEqual(typeof SectionalUnitsLayer, 'function');
  });

  it('5. onUnitSelect prop is part of the component props contract', () => {
    const props: SectionalUnitsLayerProps = {
      visible: true,
      units: [],
      onUnitSelect: (_unit, _lngLat) => {
        // no-op
      },
    };
    assert.equal(typeof props.onUnitSelect, 'function');
  });

  it('6. capewise:unit-selected event name is exported for MapPage wiring', () => {
    assert.equal(CAPEWISE_UNIT_SELECTED, 'capewise:unit-selected');
    assert.equal(typeof CAPEWISE_UNIT_SELECTED, 'string');
    assert.ok(CAPEWISE_UNIT_SELECTED.length > 0);
  });

  it('7. layer ids are stable and exported', () => {
    assert.equal(SECTIONAL_UNITS_LAYER_IDS.source, 'sectional-units-source');
    assert.equal(SECTIONAL_UNITS_LAYER_IDS.clusters, 'sectional-units-clusters');
    assert.equal(SECTIONAL_UNITS_LAYER_IDS.clusterBadge, 'sectional-units-cluster-badge');
    assert.equal(SECTIONAL_UNITS_LAYER_IDS.markers, 'sectional-units-markers');
    assert.notEqual(SECTIONAL_UNITS_LAYER_IDS.clusters, SECTIONAL_UNITS_LAYER_IDS.markers);
  });
});

describe('PBI-015: Null-Island + Western Cape bounds rejection', () => {
  it('8. rejects Null-Island [0,0]', () => {
    assert.equal(isValidSectionalUnitCoordinate([0, 0]), false);
  });

  it('9. rejects non-finite coordinates', () => {
    assert.equal(isValidSectionalUnitCoordinate([NaN, -33.9]), false);
    assert.equal(isValidSectionalUnitCoordinate([18.4, Infinity]), false);
  });

  it('10. rejects coordinates outside Western Cape bounds', () => {
    assert.equal(isValidSectionalUnitCoordinate([10.0, -33.9]), false); // too far west
    assert.equal(isValidSectionalUnitCoordinate([25.0, -33.9]), false); // too far east
    assert.equal(isValidSectionalUnitCoordinate([18.4, -20.0]), false); // too far north
    assert.equal(isValidSectionalUnitCoordinate([18.4, -40.0]), false); // too far south
  });

  it('11. rejects malformed / missing coordinates', () => {
    assert.equal(isValidSectionalUnitCoordinate(null), false);
    assert.equal(isValidSectionalUnitCoordinate(undefined), false);
    assert.equal(isValidSectionalUnitCoordinate('18.4,-33.9'), false);
    assert.equal(isValidSectionalUnitCoordinate([18.4]), false);
    assert.equal(isValidSectionalUnitCoordinate([]), false);
  });

  it('12. accepts valid Western Cape coordinates', () => {
    assert.equal(isValidSectionalUnitCoordinate(WC_COORD), true);
    assert.equal(isValidSectionalUnitCoordinate([17.5, -35.0]), true); // boundary inclusive
    assert.equal(isValidSectionalUnitCoordinate([20.0, -30.0]), true); // boundary inclusive
  });
});

describe('PBI-015: unitToFeature construction', () => {
  it('13. builds a Point feature with promoteId from a valid unit', () => {
    const unit = makeUnit();
    const feature = unitToFeature(unit, 0);
    assert.ok(feature, 'unitToFeature must return a feature for a valid unit');
    assert.equal(feature.type, 'Feature');
    assert.equal(feature.geometry.type, 'Point');
    assert.deepEqual(feature.geometry.coordinates, WC_COORD);
    assert.equal(feature.id, 'unit-1');
    assert.equal(feature.properties.sectionNumber, 1);
    assert.equal(feature.properties.index, 0);
  });

  it('14. returns null for a unit without usable coordinates', () => {
    const unit = makeUnit({ metadata: { center: [0, 0] } });
    assert.equal(unitToFeature(unit, 0), null);
    const unitNoCoords = makeUnit({ metadata: {} });
    assert.equal(unitToFeature(unitNoCoords, 0), null);
  });
});

describe('PBI-015: clustering behavior', () => {
  it('15. cluster source constants are exported for the mounted source', () => {
    assert.equal(CLUSTER_RADIUS, 50);
    assert.equal(CLUSTER_MAX_ZOOM, 15);
    assert.equal(UNIT_MARKER_MIN_ZOOM, 15);
    assert.ok(SECTIONAL_UNITS_LAYER_IDS.source);
    assert.ok(SECTIONAL_UNITS_LAYER_IDS.clusters);
    assert.ok(SECTIONAL_UNITS_LAYER_IDS.clusterBadge);
    assert.ok(SECTIONAL_UNITS_LAYER_IDS.markers);
  });

  it('16. min/max zoom gating: clusters below 15, markers at >= 15 with no [15, 16) dead zone', () => {
    assert.equal(CLUSTER_MAX_ZOOM, 15);
    assert.equal(UNIT_MARKER_MIN_ZOOM, CLUSTER_MAX_ZOOM);
  });

  it('17. markerLayer omits forbidden ["zoom"] filter expression and uses minzoom: CLUSTER_MAX_ZOOM', () => {
    const src = readFileSync(
      new URL('../src/components/map/SectionalUnitsLayer.tsx', import.meta.url),
      'utf8',
    );
    const markerBlockMatch = src.match(/const markerLayer:\s*LayerProps\s*=\s*\{[\s\S]*?\n  \};/);
    assert.ok(markerBlockMatch, 'markerLayer definition must exist in SectionalUnitsLayer.tsx');
    const markerBlock = markerBlockMatch[0];
    assert.ok(
      !markerBlock.includes("['zoom']") && !markerBlock.includes('["zoom"]'),
      'markerLayer.filter must not contain a MapLibre ["zoom"] expression',
    );
    assert.match(
      markerBlock,
      /minzoom:\s*CLUSTER_MAX_ZOOM/,
      'markerLayer must set minzoom: CLUSTER_MAX_ZOOM (15)',
    );
  });

  it('18. bounds/Null-Island error state is not overwritten unconditionally', () => {
    const src = readFileSync(
      new URL('../src/components/map/SectionalUnitsLayer.tsx', import.meta.url),
      'utf8',
    );
    assert.match(
      src,
      /if \(built\.length === 0 && units\.length > 0\) \{\s*setError\('[^']+'\);\s*setFeatures\(\[\]\);\s*\} else \{\s*setFeatures\(built\);\s*setError\(null\);\s*\}/,
      'setError(null) must only run in the else branch when valid features exist or units is empty',
    );
  });

  it('19. CAPEWISE_UNIT_SELECTED events dispatch with bubbles: true', () => {
    const src = readFileSync(
      new URL('../src/components/map/SectionalUnitsLayer.tsx', import.meta.url),
      'utf8',
    );
    assert.match(
      src,
      /new CustomEvent\(CAPEWISE_UNIT_SELECTED,\s*\{\s*bubbles:\s*true,/,
      'CAPEWISE_UNIT_SELECTED must be dispatched with bubbles: true',
    );
  });
});

describe('PBI-015: pending sectional unit selection buffer', () => {
  it('20. consumes matching parentErfId once and clears afterwards', () => {
    clearPendingSectionalUnitSelection();
    setPendingSectionalUnitSelection({ parentErfId: 'erf-1029', unitId: 'sec-1' });
    assert.equal(consumePendingSectionalUnitSelection('erf-1029'), 'sec-1');
    assert.equal(consumePendingSectionalUnitSelection('erf-1029'), null);
  });

  it('21. discards stale pending selection when a different parentErfId consumes', () => {
    clearPendingSectionalUnitSelection();
    setPendingSectionalUnitSelection({ parentErfId: 'erf-1029', unitId: 'sec-1' });
    assert.equal(consumePendingSectionalUnitSelection('erf-2048'), null);
    // Stale entry must be cleared so returning to erf-1029 does not resurrect it
    assert.equal(consumePendingSectionalUnitSelection('erf-1029'), null);
  });
});
