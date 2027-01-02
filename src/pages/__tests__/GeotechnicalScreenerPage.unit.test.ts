/**
 * ============================================================
 * FILE: src/pages/__tests__/GeotechnicalScreenerPage.unit.test.ts
 * PURPOSE:
 *   Unit and SSR tests for GeotechnicalScreenerPage (/geotechnical),
 *   geotechnicalScreenerUrl helpers, and lazy route registration in src/App.tsx.
 *
 * ARCHITECTURE ROLE:
 *   Auto-discovered unit test suite run by `npm run test:discover` and `npm run gates`.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router';
import { GeotechnicalScreenerPage } from '@/pages/GeotechnicalScreenerPage';
import {
  buildGeotechnicalPath,
  buildGeotechnicalSearchParams,
  parseGeotechnicalBasements,
  parseGeotechnicalCoordinate,
  parseGeotechnicalDepth,
  parseGeotechnicalRetainingHeight,
  parseGeotechnicalSlope,
} from '@/utils/geotechnicalScreenerUrl';

const REPO_ROOT = join(new URL(import.meta.url).pathname, '..', '..', '..', '..');

describe('geotechnicalScreenerUrl helpers', () => {
  it('parses and serializes geotechnical excavation query params cleanly', () => {
    assert.strictEqual(parseGeotechnicalDepth('6.4'), 6.4);
    assert.strictEqual(parseGeotechnicalDepth('-1'), undefined);
    assert.strictEqual(parseGeotechnicalBasements('2'), 2);
    assert.strictEqual(parseGeotechnicalBasements('9'), undefined);
    assert.strictEqual(parseGeotechnicalRetainingHeight('2.2'), 2.2);
    assert.strictEqual(parseGeotechnicalSlope('28'), 28);
    assert.strictEqual(parseGeotechnicalCoordinate('18.389', 'lng'), 18.389);
    assert.strictEqual(parseGeotechnicalCoordinate('-33.917', 'lat'), -33.917);
    assert.strictEqual(parseGeotechnicalCoordinate('200', 'lng'), undefined);

    const path = buildGeotechnicalPath({
      sg26: 'c01600070000102900000',
      erf: '1029',
      suburb: 'Sea Point',
      depth: 6.4,
      basements: 2,
      retaining: 2.0,
      slope: 12,
      lng: 18.389,
      lat: -33.917,
    });
    assert.strictEqual(
      path,
      '/geotechnical?sg26=C01600070000102900000&erf=1029&suburb=Sea+Point&depth=6.4&basements=2&retaining=2&slope=12&lng=18.389&lat=-33.917'
    );
    assert.strictEqual(buildGeotechnicalSearchParams({}).toString(), '');
  });
});

describe('GeotechnicalScreenerPage route & SSR rendering', () => {
  it('mounts /geotechnical lazily under AppRouteShell in src/App.tsx', () => {
    const appSource = readFileSync(join(REPO_ROOT, 'src/App.tsx'), 'utf8');
    assert.ok(
      appSource.includes("import('@/pages/GeotechnicalScreenerPage')"),
      'GeotechnicalScreenerPage must be lazy-loaded via React.lazy'
    );
    assert.ok(
      appSource.includes('path="/geotechnical"'),
      'App.tsx must mount /geotechnical route'
    );
  });

  it('renders mapped Sea Point basement scenario with DMS Item 126 gate and PrEng disclaimer', () => {
    const html = renderToStaticMarkup(
      React.createElement(
        MemoryRouter,
        {
          initialEntries: [
            '/geotechnical?suburb=Sea+Point&depth=6.4&basements=2&retaining=2.0&lng=18.389&lat=-33.917',
          ],
        },
        React.createElement(GeotechnicalScreenerPage)
      )
    );

    assert.ok(html.includes('Cape Town Geotechnical'));
    assert.ok(html.includes('Malmesbury Group Sandstone') === false);
    assert.ok(html.includes('Malmesbury Group Shale'));
    assert.ok(html.includes('DMS Item 126'));
    assert.ok(html.includes('PrEng'));
    assert.ok(!html.toLowerCase().includes('geotech-clear'));
    assert.ok(!html.toLowerCase().includes('no shoring needed'));
    assert.ok(!html.toLowerCase().includes('safe to excavate'));
  });

  it('renders fail-closed UNKNOWN_COVERAGE alert for rural Western Cape coordinates', () => {
    const html = renderToStaticMarkup(
      React.createElement(
        MemoryRouter,
        {
          initialEntries: ['/geotechnical?suburb=Worcester&lng=19.44&lat=-33.65'],
        },
        React.createElement(GeotechnicalScreenerPage)
      )
    );

    assert.ok(html.includes('UNKNOWN_COVERAGE'));
    assert.ok(html.includes('PrSciNat'));
  });
});
