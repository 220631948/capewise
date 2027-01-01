/**
 * ============================================================
 * FILE: src/components/planning/__tests__/AviationAirspaceCard.unit.test.tsx
 * PURPOSE:
 *   Unit tests for `src/components/planning/AviationAirspaceCard.tsx` verifying
 *   that AMSL elevation, governing OLS ceiling, RPAS zone status, UNKNOWN_COVERAGE
 *   fallback, DMS vs aviation height cap, and mandatory advisory notice render cleanly.
 *
 * ARCHITECTURE ROLE:
 *   Auto-discovered UI unit test suite executed by `npm run test:discover`.
 * ============================================================
 */

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { AviationAirspaceCard } from '../AviationAirspaceCard';
import type { ErfRecord } from '@/types/spatial';

const FACT_CORRIDOR_PARCEL: ErfRecord = {
  id: 'erf-fact-gb7',
  erfNumber: '8801',
  zoning: 'GB7',
  areaSqm: 2000,
  center: { lng: 18.618, lat: -33.9648 },
} as ErfRecord;

describe('AviationAirspaceCard', () => {
  test('renders AMSL elevation, governing OLS ceiling, RPAS status, DMS cap, and advisory notice', () => {
    const html = renderToStaticMarkup(
      React.createElement(AviationAirspaceCard, {
        feature: FACT_CORRIDOR_PARCEL,
        elevationAmslM: 46.0,
        initialProposedHeightM: 55,
      }),
    );

    assert.ok(html.includes('Aviation Airspace'), 'Renders card heading');
    assert.ok(html.includes('46.0 m AMSL'), 'Displays parcel ground elevation AMSL');
    assert.ok(html.includes('91.0 m AMSL'), 'Displays governing FACT OLS ceiling AMSL');
    assert.ok(html.includes('45.0 m AGL'), 'Displays effective AGL cap');
    assert.ok(html.includes('10 km Aerodrome Exclusion'), 'Displays RPAS Part 101 zone status');
    assert.ok(html.includes('Helistop'), 'Flags GB7 Helistop consent use');
    assert.ok(
      html.includes('STATUTORY ADVISORY NOTICE'),
      'Displays mandatory SACAA/ATNS advisory notice',
    );
  });

  test('renders UNKNOWN_COVERAGE clearly when ground elevation AMSL is missing', () => {
    const html = renderToStaticMarkup(
      React.createElement(AviationAirspaceCard, {
        feature: FACT_CORRIDOR_PARCEL,
        elevationAmslM: null,
      }),
    );

    assert.ok(html.includes('UNKNOWN_COVERAGE'), 'Renders UNKNOWN_COVERAGE badge/state');
    assert.ok(
      html.includes('Unavailable (UNKNOWN_COVERAGE)'),
      'Explicitly marks missing ground elevation AMSL',
    );
    assert.ok(
      html.includes('STATUTORY ADVISORY NOTICE'),
      'Preserves statutory advisory notice on UNKNOWN_COVERAGE',
    );
  });
});
