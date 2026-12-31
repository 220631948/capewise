/**
 * ============================================================
 * FILE: src/hooks/__tests__/mapFilterEngine.unit.test.ts
 * PURPOSE:
 *   Comprehensive unit tests for the unified client-side MapLibre filter
 *   engine, URL search-param synchronization helpers, unavailable tile
 *   attribute detection, dynamic Zoom to Fit bounds calculation, saved view
 *   activeFilters round-trip, and local NLP spatial query parsing.
 *
 * RESPONSIBILITIES:
 *   - Verify mapFilterStore synchronization between unified filters and
 *     selectedMunicipality (MunicipalitySelector compatibility)
 *   - Verify parseFiltersFromSearchParams, applyFiltersToSearchParams, and
 *     clearFilterSearchParams preserve non-filter params (erf, tab, view)
 *   - Verify compileMapFilterExpression across municipalities, zoning,
 *     parcel types, site area bounds, and optional valuation bounds
 *   - Verify combineWithOriginalFilter preserves original filters and restores
 *     pristine expressions on Clear All
 *   - Verify detectUnavailableFilterCriteria flags valuation bounds on zero-PII
 *     PMTiles cadastre attributes
 *   - Verify computeFilterFitBounds computes feature extents, rejects Null
 *     Island [0, 0], and falls back to selected municipality extents
 *   - Verify buildSaveViewActiveFilters / extractSaveViewFilters round-trip,
 *     legacy saved-view compatibility, and zero-PII enforcement
 *   - Verify geminiService.parseLocalSpatialQuery maps natural-language prompts
 *     into structured municipality, zoning, and area filters
 *
 * ARCHITECTURE ROLE:
 *   Regression test suite executing via Node test runner / tsx.
 *
 * KEY ELEMENTS:
 *   - node:test + node:assert/strict test cases
 *
 * DEPENDENCIES:
 *   - @/store/mapFilterStore
 *   - @/hooks/useMapFilters
 *   - @/hooks/useMunicipalityFilter
 *   - @/components/map/workspace/saveViewPayload
 *   - @/services/geminiService
 *
 * DATA FLOW:
 *   Input: Filter states, mock rendered features, URLSearchParams, SavedMap payloads
 *   Output: Strict assertions verifying filter compilation, bounds, and persistence
 *
 * CHANGE NOTES:
 *   - 2026-12-24: Created for unified MapLibre filter engine & saved view state.
 *
 * AI AGENT NOTES:
 *   - Keep standalone and free of WebGL/DOM dependencies.
 * ============================================================
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  countActiveMapFilters,
  EMPTY_MAP_FILTERS,
  mapFilterStore,
  WESTERN_CAPE_MUNICIPALITY_BOUNDS,
} from '@/store/mapFilterStore';
import {
  applyFiltersToSearchParams,
  clearFilterSearchParams,
  parseFiltersFromSearchParams,
} from '@/hooks/useMapFilters';
import {
  combineWithOriginalFilter,
  compileMapFilterExpression,
  computeFilterFitBounds,
  detectUnavailableFilterCriteria,
  isFilterableMapLayer,
} from '@/hooks/useMunicipalityFilter';
import {
  buildSaveViewActiveFilters,
  extractSaveViewExtras,
  extractSaveViewFilters,
  isLegacyCameraOnlySave,
} from '@/components/map/workspace/saveViewPayload';
import { geminiService } from '@/services/geminiService';

describe('Unified mapFilterStore & MunicipalitySelector sync', () => {
  it('keeps selectedMunicipality synchronized with filters.locations', () => {
    mapFilterStore.clearFilters();
    assert.equal(mapFilterStore.getState().selectedMunicipality, null);
    assert.deepEqual(mapFilterStore.getState().filters.locations, []);

    mapFilterStore.setFilters({
      locations: ['Stellenbosch', 'City of Cape Town'],
      zoning: ['Commercial', 'Industrial'],
      areaMax: 10000,
    });
    assert.equal(mapFilterStore.getState().selectedMunicipality, 'Stellenbosch');
    assert.equal(countActiveMapFilters(mapFilterStore.getState().filters), 5);

    // MunicipalitySelector changing municipality updates filters.locations
    mapFilterStore.setMunicipality('Drakenstein');
    assert.equal(mapFilterStore.getState().selectedMunicipality, 'Drakenstein');
    assert.deepEqual(mapFilterStore.getState().filters.locations, ['Drakenstein']);
    // Other filters remain intact
    assert.deepEqual(mapFilterStore.getState().filters.zoning, ['Commercial', 'Industrial']);
    assert.equal(mapFilterStore.getState().filters.areaMax, 10000);

    // Clearing municipality clears locations without dropping zoning
    mapFilterStore.clearMunicipality();
    assert.equal(mapFilterStore.getState().selectedMunicipality, null);
    assert.deepEqual(mapFilterStore.getState().filters.locations, []);
    assert.deepEqual(mapFilterStore.getState().filters.zoning, ['Commercial', 'Industrial']);

    // Clear All resets everything
    mapFilterStore.clearFilters();
    assert.deepEqual(mapFilterStore.getState().filters, EMPTY_MAP_FILTERS);
    assert.equal(mapFilterStore.getState().selectedMunicipality, null);
  });
});

describe('URL search parameter filter serialization', () => {
  it('round-trips municipalities, zoning, parcel types, area, and valuation while preserving non-filter params', () => {
    const initial = new URLSearchParams('erf=12345&tab=planning&view=map');
    const updated = applyFiltersToSearchParams(initial, {
      ...EMPTY_MAP_FILTERS,
      locations: ['Stellenbosch'],
      zoning: ['Commercial', 'Industrial'],
      propertyTypes: ['Erf'],
      areaMin: 500,
      areaMax: 10000,
      priceMax: 5000000,
    });

    assert.equal(updated.get('erf'), '12345');
    assert.equal(updated.get('tab'), 'planning');
    assert.equal(updated.get('view'), 'map');

    const parsed = parseFiltersFromSearchParams(updated);
    assert.deepEqual(parsed.locations, ['Stellenbosch']);
    assert.deepEqual(parsed.zoning, ['Commercial', 'Industrial']);
    assert.deepEqual(parsed.propertyTypes, ['Erf']);
    assert.equal(parsed.areaMin, 500);
    assert.equal(parsed.areaMax, 10000);
    assert.equal(parsed.priceMax, 5000000);

    const cleared = clearFilterSearchParams(updated);
    assert.equal(cleared.get('erf'), '12345');
    assert.equal(cleared.get('tab'), 'planning');
    assert.equal(cleared.get('view'), 'map');
    assert.equal(cleared.get('location'), null);
    assert.equal(cleared.get('zoning'), null);
    assert.equal(cleared.get('areaMax'), null);
  });

  it('ignores malformed street or unrecognized location query params while preserving known Western Cape municipalities and suburbs', () => {
    const parsedMalformed = parseFiltersFromSearchParams(
      new URLSearchParams('location=12+Kloof+Street%2C+Gardens&location=Unknown+Place+123'),
    );
    assert.deepEqual(parsedMalformed.locations, []);

    const parsedMixed = parseFiltersFromSearchParams(
      new URLSearchParams('location=12+Kloof+Street%2C+Gardens&location=Claremont&location=Stellenbosch'),
    );
    assert.deepEqual(parsedMixed.locations, ['Claremont', 'Stellenbosch']);
  });

  it('parses legacy suburb query params as allotmentAreas fallback and deduplicates with allotmentArea precedence', () => {
    const parsedAlias = parseFiltersFromSearchParams(
      new URLSearchParams('suburb=Sea+Point&erf=12345&tab=planning'),
    );
    assert.deepEqual(parsedAlias.allotmentAreas, ['Sea Point']);

    const parsedEmptySuburb = parseFiltersFromSearchParams(
      new URLSearchParams('suburb=+++&suburb='),
    );
    assert.deepEqual(parsedEmptySuburb.allotmentAreas, []);

    const parsedBoth = parseFiltersFromSearchParams(
      new URLSearchParams('allotmentArea=Claremont&suburb=Claremont&suburb=Sea+Point'),
    );
    assert.deepEqual(parsedBoth.allotmentAreas, ['Claremont', 'Sea Point']);
  });

  it('strips legacy suburb query params on filter updates and clears while preserving non-filter params', () => {
    const legacy = new URLSearchParams('erf=4567&tab=planning&view=map&suburb=Sea+Point');

    const updated = applyFiltersToSearchParams(legacy, {
      ...EMPTY_MAP_FILTERS,
      allotmentAreas: ['Sea Point'],
    });
    assert.deepEqual(updated.getAll('allotmentArea'), ['Sea Point']);
    assert.equal(updated.get('suburb'), null);
    assert.equal(updated.get('erf'), '4567');
    assert.equal(updated.get('tab'), 'planning');
    assert.equal(updated.get('view'), 'map');

    const cleared = clearFilterSearchParams(
      new URLSearchParams('erf=4567&tab=planning&view=map&allotmentArea=Claremont&suburb=Sea+Point'),
    );
    assert.equal(cleared.get('allotmentArea'), null);
    assert.equal(cleared.get('suburb'), null);
    assert.equal(cleared.get('erf'), '4567');
    assert.equal(cleared.get('tab'), 'planning');
    assert.equal(cleared.get('view'), 'map');
  });
});

describe('MapLibre filter compiler & original filter preservation', () => {
  it('returns null instead of wiping out parcels when filters.locations only contains unrecognized street text', () => {
    const expr = compileMapFilterExpression({
      ...EMPTY_MAP_FILTERS,
      locations: ['12 Kloof Street, Gardens', 'not a real municipality'],
    });
    assert.equal(expr, null);

    const validSuburbExpr = compileMapFilterExpression({
      ...EMPTY_MAP_FILTERS,
      locations: ['Claremont'],
    });
    assert.ok(Array.isArray(validSuburbExpr));
    assert.ok(JSON.stringify(validSuburbExpr).includes('claremont'));
  });
  it('matches vector and PMTiles layer IDs while excluding cluster aggregates', () => {
    const ids = ['erf_boundaries', 'zoning_dms'];
    assert.equal(isFilterableMapLayer('layer-erf_boundaries-fill', ids), true);
    assert.equal(isFilterableMapLayer('layer-erf_boundaries-line', ids), true);
    assert.equal(isFilterableMapLayer('layer-erf_boundaries-tenant-overlay-fill', ids), true);
    assert.equal(isFilterableMapLayer('layer-zoning_dms-fill', ids), true);
    assert.equal(isFilterableMapLayer('wcgp-cadastre', ids), true);
    assert.equal(isFilterableMapLayer('layer-schools-clusters', ids), false);
    assert.equal(isFilterableMapLayer('layer-schools-cluster-count', ids), false);
  });

  it('compiles multi-criterion filters and skips unavailable criteria when requested', () => {
    const filters = {
      ...EMPTY_MAP_FILTERS,
      locations: ['City of Cape Town'],
      zoning: ['Commercial'],
      propertyTypes: ['Erf'],
      areaMin: 250,
      areaMax: 10000,
      priceMax: 8000000,
    };

    const fullExpr = compileMapFilterExpression(filters);
    assert.ok(Array.isArray(fullExpr));
    assert.equal(fullExpr[0], 'all');
    const serializedFull = JSON.stringify(fullExpr);
    assert.ok(serializedFull.includes('city of cape town'));
    assert.ok(serializedFull.includes('gb1'));
    assert.ok(serializedFull.includes('areaM2'));
    assert.ok(serializedFull.includes('valuation'));

    // When valuation is unavailable on PMTiles, skipping valuation keeps other criteria active
    const skippedExpr = compileMapFilterExpression(filters, {
      skipCriteria: new Set(['valuation']),
    });
    assert.ok(Array.isArray(skippedExpr));
    const serializedSkipped = JSON.stringify(skippedExpr);
    assert.ok(serializedSkipped.includes('city of cape town'));
    assert.ok(serializedSkipped.includes('areaM2'));
    assert.equal(serializedSkipped.includes('valuation'), false);
  });

  it('preserves and restores original layer filter expressions across Clear All', () => {
    const originalGeomFilter = ['==', ['geometry-type'], 'Polygon'];
    const userFilter = compileMapFilterExpression({
      ...EMPTY_MAP_FILTERS,
      zoning: ['Industrial'],
    });
    assert.ok(userFilter);

    const combined = combineWithOriginalFilter(originalGeomFilter, userFilter);
    assert.deepEqual(combined, ['all', originalGeomFilter, userFilter]);

    const restored = combineWithOriginalFilter(originalGeomFilter, null);
    assert.deepEqual(restored, originalGeomFilter);

    const emptyRestored = combineWithOriginalFilter(undefined, null);
    assert.equal(emptyRestored, null);
  });

  it('detects unavailable valuation criterion on zero-PII PMTiles cadastre features', () => {
    const pmtilesFeatures = [
      {
        properties: {
          sg26: 'C016000000000930000111',
          erfNumber: '930',
          zoning: 'GB1',
          suburb: 'Claremont',
          areaM2: 2953,
        },
      },
    ];
    const filters = {
      ...EMPTY_MAP_FILTERS,
      zoning: ['Commercial'],
      areaMax: 10000,
      priceMax: 12000000,
    };
    const unavailable = detectUnavailableFilterCriteria(filters, pmtilesFeatures, true);
    assert.equal(unavailable.length, 1);
    assert.equal(unavailable[0].criterion, 'valuation');
    assert.match(unavailable[0].reason, /Valuation attributes are not available/i);
  });
});

describe('Dynamic Zoom to Fit Results bounds calculation', () => {
  it('computes tight EPSG:4326 bounds from matching rendered features and rejects Null Island', () => {
    const features = [
      {
        geometry: {
          type: 'Polygon',
          coordinates: [
            [
              [18.85, -33.94],
              [18.87, -33.94],
              [18.87, -33.92],
              [18.85, -33.92],
              [18.85, -33.94],
            ],
          ],
        },
      },
      {
        geometry: {
          type: 'Point',
          coordinates: [0, 0], // Null Island must be ignored
        },
      },
    ];
    const result = computeFilterFitBounds(features, ['City of Cape Town']);
    assert.equal(result.source, 'features');
    assert.deepEqual(result.bounds, [
      [18.85, -33.94],
      [18.87, -33.92],
    ]);
  });

  it('falls back to selected municipality extent when zoomed out past cadastral tile visibility', () => {
    const result = computeFilterFitBounds([], ['Stellenbosch']);
    assert.equal(result.source, 'municipality');
    assert.deepEqual(result.bounds, WESTERN_CAPE_MUNICIPALITY_BOUNDS.Stellenbosch);
  });

  it('combines extents when multiple municipalities are selected', () => {
    const result = computeFilterFitBounds([], ['Stellenbosch', 'George']);
    assert.equal(result.source, 'municipality');
    assert.equal(result.bounds[0][0], WESTERN_CAPE_MUNICIPALITY_BOUNDS.Stellenbosch[0][0]);
    assert.equal(result.bounds[1][0], WESTERN_CAPE_MUNICIPALITY_BOUNDS.George[1][0]);
  });
});

describe('Saved Map View activeFilters persistence & backward compatibility', () => {
  it('serializes and restores parcel filters alongside style extras without PII', () => {
    const activeFilters = buildSaveViewActiveFilters({
      baseMap: 'satellite',
      mapTheme: 'dark',
      layerOpacities: { erf_boundaries: 0.8 },
      parcelFilters: {
        locations: ['Stellenbosch'],
        zoning: ['Commercial', 'Industrial'],
        propertyTypes: ['Erf'],
        areaMin: 500,
        areaMax: 10000,
        priceMin: null,
        priceMax: 15000000,
      },
    });

    const restoredFilters = extractSaveViewFilters({ activeFilters });
    assert.ok(restoredFilters);
    assert.deepEqual(restoredFilters.locations, ['Stellenbosch']);
    assert.deepEqual(restoredFilters.zoning, ['Commercial', 'Industrial']);
    assert.deepEqual(restoredFilters.propertyTypes, ['Erf']);
    assert.equal(restoredFilters.areaMin, 500);
    assert.equal(restoredFilters.areaMax, 10000);
    assert.equal(restoredFilters.priceMax, 15000000);

    const extras = extractSaveViewExtras({ activeFilters });
    assert.equal(extras.baseMap, 'satellite');
    assert.equal(extras.mapTheme, 'dark');
    assert.deepEqual(extras.layerOpacities, { erf_boundaries: 0.8 });
    assert.deepEqual(extras.parcelFilters, restoredFilters);
  });

  it('stays backward-compatible with legacy saved views that have empty or style-only activeFilters', () => {
    assert.equal(extractSaveViewFilters({ activeFilters: {} }), null);
    assert.equal(extractSaveViewFilters({ activeFilters: null }), null);
    assert.equal(
      extractSaveViewFilters({ activeFilters: { baseMap: 'streets', mapTheme: 'light' } }),
      null,
    );
    assert.equal(
      isLegacyCameraOnlySave({ visibleLayers: [], viewport: {}, activeFilters: {} }),
      true,
    );
  });
});

describe('Local AI natural-language spatial query parser', () => {
  it('parses municipality, zoning category, and site area bounds from plain English', () => {
    const parsed1 = geminiService.parseLocalSpatialQuery('commercial properties in Cape Town');
    assert.equal(parsed1.municipality, 'City of Cape Town');
    assert.ok(parsed1.zoning?.includes('Commercial'));

    const parsed2 = geminiService.parseLocalSpatialQuery(
      'industrial parcels under 10,000 m2 in Stellenbosch',
    );
    assert.equal(parsed2.municipality, 'Stellenbosch');
    assert.ok(parsed2.zoning?.includes('Industrial'));
    assert.equal(parsed2.propertyExtentsMax, 10000);
  });
});
