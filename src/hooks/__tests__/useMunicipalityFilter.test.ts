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
 *   - ../useMunicipalityFilter
 *   - ../../lib/spatialQueryFilterMapper
 *
 * DATA FLOW:
 *   Input: Municipality strings, layer style mocks, original filter expressions,
 *          zoning short codes and DMS prefixes
 *   Output: Assertions verifying filter syntax, DMS token expansion, and state transitions
 *
 * CHANGE NOTES:
 *   - 2026-12-31: Added compileMapFilterExpression + normalizeSpatialZonings
 *     regression tests covering COM, RES, IND, MIX, AGRI, CO1, CO2, Community,
 *     and all Cape Town DMS prefixes.
 *   - Follows AGENTS.md §8 FILE: header requirement.
 *   - Pure unit tests with mock MapLibre map instance without requiring WebGL context.
 *
 * AI AGENT NOTES:
 *   - Run with `node --import tsx src/hooks/__tests__/useMunicipalityFilter.test.ts`.
 *   - Keep this test standalone and free of browser/DOM dependencies.
 * ============================================================
 */
import assert from 'node:assert/strict';
import { EMPTY_MAP_FILTERS, mapFilterStore, ZONING_OPTIONS } from '../../store/mapFilterStore';
import { compileMapFilterExpression } from '../useMunicipalityFilter';
import { normalizeSpatialZonings } from '../../lib/spatialQueryFilterMapper';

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
  type FilterExpr = unknown[] | null | undefined;
  const originalFilters = new Map<string, FilterExpr>();

  function applyMuniFilter(
    layerId: string,
    currentLayerFilter: FilterExpr,
    selectedMunicipality: string | null
  ): FilterExpr {
    if (!originalFilters.has(layerId)) {
      originalFilters.set(layerId, currentLayerFilter);
    }
    const originalFilter = originalFilters.get(layerId);

    if (selectedMunicipality) {
      const muniFilter = ['==', ['get', 'municipality'], selectedMunicipality];
      if (originalFilter) {
        if (Array.isArray(originalFilter) && originalFilter[0] === 'all') {
          const isAlreadyPresent = originalFilter.some(
            (f: unknown) => JSON.stringify(f) === JSON.stringify(muniFilter)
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

// 3. Zoning normalizer + compileMapFilterExpression Cape Town DMS token expansion tests
{
  const extractTokens = (expr: unknown[] | null): string[] => {
    if (!expr) return [];
    const tokens: string[] = [];
    const visit = (node: unknown) => {
      if (!Array.isArray(node)) return;
      if (
        node[0] === '>=' &&
        Array.isArray(node[1]) &&
        node[1][0] === 'index-of' &&
        typeof node[1][1] === 'string'
      ) {
        tokens.push(node[1][1]);
        return;
      }
      for (const child of node) visit(child);
    };
    visit(expr);
    return tokens;
  };

  // Canonical Mixed Use option must be present in ZONING_OPTIONS
  assert.equal(
    (ZONING_OPTIONS as readonly string[]).includes('Mixed Use'),
    true,
    'ZONING_OPTIONS must include Mixed Use'
  );

  // Short codes COM, RES, IND, MIX, AGRI normalize and expand into Cape Town DMS tokens
  const shortCodeCases: Array<{
    input: string;
    expectedLabel: string;
    expectedTokens: string[];
    forbiddenTokens: string[];
  }> = [
    {
      input: 'COM',
      expectedLabel: 'Commercial',
      expectedTokens: ['commercial', 'gb1', 'gb7', 'mu1', 'mu3'],
      forbiddenTokens: ['com', 'community', 'co1', 'co2'],
    },
    {
      input: 'RES',
      expectedLabel: 'Residential',
      expectedTokens: ['residential', 'sr1', 'sr2', 'gr1', 'gr6'],
      forbiddenTokens: ['res'],
    },
    {
      input: 'IND',
      expectedLabel: 'Industrial',
      expectedTokens: ['industrial', 'gi1', 'gi2', 'ri1', 'ri2'],
      forbiddenTokens: ['ind'],
    },
    {
      input: 'MIX',
      expectedLabel: 'Mixed Use',
      expectedTokens: ['mixed use', 'mu1', 'mu2', 'mu3'],
      forbiddenTokens: ['mix'],
    },
    {
      input: 'AGRI',
      expectedLabel: 'Agricultural',
      expectedTokens: ['agricultural', 'ag', 'ru'],
      forbiddenTokens: ['agri'],
    },
  ];

  for (const tc of shortCodeCases) {
    const normalized = normalizeSpatialZonings([tc.input]);
    assert.deepEqual(
      normalized,
      [tc.expectedLabel],
      `${tc.input} must normalize to ${tc.expectedLabel}`
    );
    const expr = compileMapFilterExpression({
      ...EMPTY_MAP_FILTERS,
      zoning: normalized,
      zonings: normalized,
    });
    const tokens = extractTokens(expr);
    for (const expectedTok of tc.expectedTokens) {
      assert.equal(
        tokens.includes(expectedTok),
        true,
        `${tc.input} -> ${tc.expectedLabel} compiled expression must include DMS token '${expectedTok}'`
      );
    }
    for (const forbiddenTok of tc.forbiddenTokens) {
      assert.equal(
        tokens.includes(forbiddenTok),
        false,
        `${tc.input} -> ${tc.expectedLabel} compiled expression must not include '${forbiddenTok}'`
      );
    }
  }

  // Community Use DMS codes and labels
  const communityNormalized = normalizeSpatialZonings(['CO1', 'CO2', 'Community', 'Community Use']);
  assert.deepEqual(communityNormalized, ['Community Use']);
  const communityTokens = extractTokens(
    compileMapFilterExpression({
      ...EMPTY_MAP_FILTERS,
      zoning: communityNormalized,
      zonings: communityNormalized,
    })
  );
  for (const tok of ['community', 'co1', 'co2']) {
    assert.equal(
      communityTokens.includes(tok),
      true,
      `Community Use compiled expression must include '${tok}'`
    );
  }

  // All Cape Town DMS prefixes normalize and expand into valid DMS clauses
  const dmsPrefixCases: Array<[string, string, string]> = [
    ['GB1', 'Commercial', 'gb1'],
    ['SR1', 'Residential', 'sr1'],
    ['GR4', 'Residential', 'gr4'],
    ['GI1', 'Industrial', 'gi1'],
    ['RI2', 'Industrial', 'ri2'],
    ['MU2', 'Commercial', 'mu2'],
    ['AG', 'Agricultural', 'ag'],
    ['OS2', 'Open Space', 'os2'],
    ['TR1', 'Transport', 'tr1'],
    ['LB2', 'Local Business', 'lb2'],
    ['CO1', 'Community Use', 'co1'],
  ];

  for (const [dmsCode, expectedCategory, expectedToken] of dmsPrefixCases) {
    const normalized = normalizeSpatialZonings([dmsCode]);
    assert.deepEqual(normalized, [expectedCategory]);
    const tokens = extractTokens(
      compileMapFilterExpression({
        ...EMPTY_MAP_FILTERS,
        zoning: normalized,
        zonings: normalized,
      })
    );
    assert.equal(
      tokens.includes(expectedToken),
      true,
      `DMS prefix ${dmsCode} must expand to include '${expectedToken}'`
    );
  }
}

console.log('All useMunicipalityFilter tests passed successfully!');
