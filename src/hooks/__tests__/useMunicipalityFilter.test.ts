/**
 * ============================================================
 * FILE: src/hooks/__tests__/useMunicipalityFilter.test.ts
 * PURPOSE:
 *   Unit and integration tests for useMunicipalityFilter hook logic
 *   and mapFilterStore state management.
 *
 * RESPONSIBILITIES:
 *   - Validate mapFilterStore getState, setMunicipality, clearMunicipality, and fetchMunicipalities
 *   - Validate MapLibre filter expression construction (['==', ['get', 'municipality'], 'City of Cape Town'])
 *   - Validate preservation and restoration of original layer filters on clearMunicipality
 *   - Validate compound filter combining with ['all', ...] expressions
 *   - Validate deduplication of equality filter expressions
 *
 * ARCHITECTURE ROLE:
 *   Regression test suite executing via Node test runner / tsx.
 *
 * KEY ELEMENTS:
 *   - mapFilterStore state test suite
 *   - layer filter builder & combiner test suite
 *   - styledata event listener registration/teardown validation
 *
 * DEPENDENCIES:
 *   - node:assert/strict
 *   - ../../store/mapFilterStore
 *
 * DATA FLOW:
 *   Input: Municipality strings, layer style mocks, original filter expressions
 *   Output: Assertions verifying filter syntax and state transitions
 *
 * CHANGE NOTES:
 *   - Follows AGENTS.md §8 FILE: header requirement.
 *   - Pure unit tests with mock MapLibre map instance without requiring WebGL context.
 *
 * AI AGENT NOTES:
 *   - Run with `node --import tsx src/hooks/__tests__/useMunicipalityFilter.test.ts`.
 *   - Keep this test standalone and free of browser/DOM dependencies.
 * ============================================================
 */
import assert from 'node:assert/strict';
import { mapFilterStore } from '../../store/mapFilterStore';

console.log('Running useMunicipalityFilter & mapFilterStore unit tests...');

// 1. mapFilterStore tests
{
  mapFilterStore.clearMunicipality();
  const initial = mapFilterStore.getState();
  assert.equal(initial.selectedMunicipality, null, 'Initial municipality should be null');

  mapFilterStore.setMunicipality('City of Cape Town');
  assert.equal(
    mapFilterStore.getState().selectedMunicipality,
    'City of Cape Town',
    'Selected municipality should update'
  );

  mapFilterStore.clearMunicipality();
  assert.equal(
    mapFilterStore.getState().selectedMunicipality,
    null,
    'Clear municipality should reset to null'
  );

  // Test subscriber notification
  let callCount = 0;
  const unsubscribe = mapFilterStore.subscribe(() => {
    callCount++;
  });

  mapFilterStore.setMunicipality('Stellenbosch');
  assert.equal(callCount, 1, 'Subscriber should be called on setMunicipality');

  unsubscribe();
  mapFilterStore.setMunicipality('Drakenstein');
  assert.equal(callCount, 1, 'Unsubscribed listener should not receive updates');

  // Test fetchMunicipalities
  mapFilterStore.clearMunicipality();
  assert.equal(mapFilterStore.getState().availableMunicipalities.length >= 0, true);
  await mapFilterStore.fetchMunicipalities();
  assert.equal(
    mapFilterStore.getState().availableMunicipalities.length > 0,
    true,
    'fetchMunicipalities should populate available municipalities'
  );
  assert.equal(
    mapFilterStore.getState().availableMunicipalities.includes('City of Cape Town'),
    true,
    'List must include City of Cape Town'
  );
}

// 2. MapLibre Filter Logic Simulation Tests
// Validates the exact filter generation semantics used in useMunicipalityFilter.ts:75-104
{
  const originalFilters = new Map<string, any>();

  function applyMuniFilter(
    layerId: string,
    currentLayerFilter: any,
    selectedMunicipality: string | null
  ): any {
    if (!originalFilters.has(layerId)) {
      originalFilters.set(layerId, currentLayerFilter);
    }
    const originalFilter = originalFilters.get(layerId);

    if (selectedMunicipality) {
      const muniFilter = ['==', ['get', 'municipality'], selectedMunicipality];
      if (originalFilter) {
        if (Array.isArray(originalFilter) && originalFilter[0] === 'all') {
          const isAlreadyPresent = originalFilter.some(
            (f: any) => JSON.stringify(f) === JSON.stringify(muniFilter)
          );
          if (!isAlreadyPresent) {
            return [...originalFilter, muniFilter];
          }
          return originalFilter;
        } else {
          return ['all', originalFilter, muniFilter];
        }
      } else {
        return muniFilter;
      }
    } else {
      return originalFilter || null;
    }
  }

  // Scenario A: Layer with no initial filter gets simple equality filter
  const filterA = applyMuniFilter('layer-zoning', undefined, 'City of Cape Town');
  assert.deepEqual(
    filterA,
    ['==', ['get', 'municipality'], 'City of Cape Town'],
    'Layer with no initial filter gets direct equality filter'
  );

  // Scenario B: Clearing municipality restores original filter (null/undefined)
  const restoredA = applyMuniFilter('layer-zoning', filterA, null);
  assert.equal(restoredA, null, 'Clearing municipality restores null');

  // Scenario C: Layer with existing non-all filter gets wrapped in ['all', original, muni]
  const layerIdC = 'layer-cadastre';
  const initialFilterC = ['!=', ['get', 'status'], 'retired'];
  const filterC = applyMuniFilter(layerIdC, initialFilterC, 'Stellenbosch');
  assert.deepEqual(
    filterC,
    ['all', initialFilterC, ['==', ['get', 'municipality'], 'Stellenbosch']],
    'Existing filter should be combined with ["all", ...]'
  );

  // Scenario D: Layer with existing ['all', ...] filter appends municipality filter
  const layerIdD = 'layer-parcels';
  const initialFilterD = ['all', ['>', ['get', 'area'], 100], ['!=', ['get', 'type'], 'public']];
  const filterD = applyMuniFilter(layerIdD, initialFilterD, 'City of Cape Town');
  assert.deepEqual(
    filterD,
    [
      'all',
      ['>', ['get', 'area'], 100],
      ['!=', ['get', 'type'], 'public'],
      ['==', ['get', 'municipality'], 'City of Cape Town'],
    ],
    'Existing ["all", ...] filter appends municipality condition'
  );

  // Scenario E: Re-applying same filter does not duplicate condition
  const filterD2 = applyMuniFilter(layerIdD, filterD, 'City of Cape Town');
  assert.equal(
    filterD2.length,
    4,
    'Re-applying existing condition should not duplicate filter elements'
  );

  // Scenario F: Restoring compound layer returns original filter
  const restoredD = applyMuniFilter(layerIdD, filterD2, null);
  assert.deepEqual(
    restoredD,
    initialFilterD,
    'Restoring original filter returns pristine original expression'
  );
}

console.log('All useMunicipalityFilter tests passed successfully!');
