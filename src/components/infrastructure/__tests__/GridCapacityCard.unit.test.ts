/**
 * ============================================================
 * FILE: src/components/infrastructure/__tests__/GridCapacityCard.unit.test.ts
 * PURPOSE:
 *   SSR unit tests for GridCapacityCard (DATA-032 CoCT Electrical Grid Capacity).
 *   Verifies 132kV/66kV transmission and main substation distribution rendering,
 *   Eskom supply-area caveat on NO_MAPPED_CAPACITY_ZONE, upstream outage state,
 *   and zero clearance-badge discipline.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { GridCapacityCard } from '../GridCapacityCard';
import type { GridCapacityResult } from '@/types/gridCapacity';

const BASE_PROVENANCE = {
  dataset: 'Electricity Transmission & Distribution Capacity',
  datasetId: 'DATA-032' as const,
  attribution: 'City of Cape Town Open Data Portal (Energy & Climate Change Directorate)',
  licence: 'City of Cape Town Open Data Terms of Use',
  retrievedAt: '2026-12-26T04:00:00.000Z',
  sourcesQueried: ['ODP_SPLIT_12/FeatureServer/36', 'ODP_SPLIT_12/FeatureServer/37'],
};

const OFFICIAL_GRID: GridCapacityResult = {
  evidenceTier: 'TIER_1_OFFICIAL_GRID_CAPACITY',
  coordinates: [18.48, -33.92],
  parcelSg26: 'C0160007000204880000000000',
  transmissionZones: [
    {
      objectId: 1,
      substation: 'Maitland',
      statusCode: 'CO',
      voltageKv: 132,
      installedMva: 0,
      spareBreakers: 2,
      assessmentYear: 2024,
    },
  ],
  distributionZones: [
    {
      objectId: 14,
      mainSubstation: 'Maitland Main',
      voltageKv: 132,
      voltageLabel: '132/11 kV',
      installedMva: 80,
      firmMva: 40,
      firmNumeric: 40,
      spareCapacityFlag: 1,
      transformerCount: 2,
      spareBreakers: 3,
      txDxClass: 'DX',
      existingFault3phKa: 18.5,
      futureFault3phKa: 21.2,
      assessmentYear: 2024,
    },
  ],
  supplyAreaNote:
    'Published polygons cover City of Cape Town switching stations and main substations. Formal connection availability requires an engineering application.',
  statutoryNotice:
    'Indicative snapshot only; does not constitute formal electricity supply reservation or connection approval.',
  provenance: BASE_PROVENANCE,
};

function assertNoClearanceBadge(html: string) {
  assert.doesNotMatch(html, />\s*(?:clear|cleared|guaranteed|approved\s+connection)\s*</i);
}

describe('GridCapacityCard', () => {
  it('renders transmission and distribution substation capacity metrics', () => {
    const html = renderToStaticMarkup(
      React.createElement(GridCapacityCard, { result: OFFICIAL_GRID }),
    );

    assert.ok(html.includes('Electrical Grid Capacity'));
    assert.ok(html.includes('Maitland'));
    assert.ok(html.includes('132 kV'));
    assert.ok(html.includes('Maitland Main'));
    assert.ok(html.includes('80 MVA'));
    assert.ok(html.includes('40 MVA'));
    assert.ok(html.includes('2024'));
    assert.ok(html.includes('City of Cape Town Open Data Portal'));
    assertNoClearanceBadge(html);
  });

  it('renders NO_MAPPED_CAPACITY_ZONE with Eskom direct-supply caveat', () => {
    const unmapped: GridCapacityResult = {
      ...OFFICIAL_GRID,
      evidenceTier: 'NO_MAPPED_CAPACITY_ZONE',
      transmissionZones: [],
      distributionZones: [],
      supplyAreaNote:
        'No City of Cape Town capacity zone intersects this coordinate. Areas within Cape Town may fall inside an Eskom direct-supply area or outside published footprints.',
    };
    const html = renderToStaticMarkup(
      React.createElement(GridCapacityCard, { result: unmapped }),
    );

    assert.ok(html.includes('No mapped capacity zone'));
    assert.ok(html.includes('Eskom'));
    assertNoClearanceBadge(html);
  });

  it('renders UPSTREAM_UNAVAILABLE distinctly from unmapped supply zones', () => {
    const unavailable: GridCapacityResult = {
      ...OFFICIAL_GRID,
      evidenceTier: 'UPSTREAM_UNAVAILABLE',
      transmissionZones: [],
      distributionZones: [],
      unavailableReason: 'timeout',
    };
    const html = renderToStaticMarkup(
      React.createElement(GridCapacityCard, { result: unavailable }),
    );

    assert.ok(html.includes('Grid capacity register unavailable'));
    assert.ok(!html.includes('No mapped capacity zone'));
    assertNoClearanceBadge(html);
  });
});
