/**
 * ============================================================
 * FILE: src/components/property/__tests__/PbsaStudentWorkbenchTab.unit.test.ts
 * PURPOSE:
 *   SSR unit tests for PbsaStudentWorkbenchTab.
 *   Verifies fail-closed ZONING_UNAVAILABLE, DMS 2015 Boarding house / Item 137
 *   parking rendering, fail-closed INPUTS_REQUIRED yield state, explicit
 *   unavailable/timeout campus catchment states, and mandatory statutory &
 *   NSFAS disclaimers.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { PbsaStudentWorkbenchTab } from '../PbsaStudentWorkbenchTab';
import { PBSA_GIS_SOURCE_ENDPOINTS } from '../../../services/urban/PbsaCampusCatchmentService';

describe('PbsaStudentWorkbenchTab — SSR contract & fail-closed states', () => {
  it('renders fail-closed ZONING_UNAVAILABLE, INPUTS_REQUIRED, and mandatory disclaimers when inputs are absent', () => {
    const html = renderToStaticMarkup(
      React.createElement(PbsaStudentWorkbenchTab, {
        parcelId: 'C01600000000045600000',
        zoningCode: null,
        officialRollValue: null,
        erfNumber: '456',
        suburb: 'Rondebosch',
        origin: null,
        initialCatchment: {
          parcelSg26: 'C01600000000045600000',
          status: 'unavailable',
          campuses: [],
          campusesWithin15Min: [],
          nearestWalkableCampus: null,
          transitWithin15Min: null,
          gisSources: PBSA_GIS_SOURCE_ENDPOINTS,
          provenance: { networkVersion: 'unavailable', evidenceTier: 'unavailable' },
          unavailableReason: 'Valhalla routing container is offline.',
        },
      })
    );

    assert.ok(html.includes('Zoning Unavailable (Fail-Closed)'));
    assert.ok(html.includes('Campus Catchment Unavailable'));
    assert.ok(html.includes('Valhalla routing container is offline.'));
    assert.ok(html.includes('Enter bed count, monthly rent per bed, academic months, and operating expense ratio'));
    assert.ok(html.includes('Section 41 of the Planning Profession Act 36 of 2002'));
    assert.ok(html.includes('official gazetted NSFAS accommodation cap'));
  });

  it('renders GR5 Primary Right, Item 137 parking bays, and available campus catchment', () => {
    const html = renderToStaticMarkup(
      React.createElement(PbsaStudentWorkbenchTab, {
        parcelId: 'C01600000000045600000',
        zoningCode: 'GR5',
        officialRollValue: 12_000_000,
        erfNumber: '456',
        suburb: 'Rondebosch',
        origin: [18.4612, -33.9577],
        initialCatchment: {
          parcelSg26: 'C01600000000045600000',
          status: 'available',
          campuses: [
            {
              id: 'campus_uct_upper',
              institution: 'UCT',
              campusName: 'UCT Upper Campus (Rondebosch)',
              municipality: 'City of Cape Town',
              coordinates: [18.4612, -33.9577],
              walkBandMinutes: 5,
            },
          ],
          campusesWithin15Min: [
            {
              id: 'campus_uct_upper',
              institution: 'UCT',
              campusName: 'UCT Upper Campus (Rondebosch)',
              municipality: 'City of Cape Town',
              coordinates: [18.4612, -33.9577],
              walkBandMinutes: 5,
            },
          ],
          nearestWalkableCampus: {
            id: 'campus_uct_upper',
            institution: 'UCT',
            campusName: 'UCT Upper Campus (Rondebosch)',
            municipality: 'City of Cape Town',
            coordinates: [18.4612, -33.9577],
            walkBandMinutes: 5,
          },
          transitWithin15Min: {
            mycitiBusStops15Min: 3,
            railStations15Min: 1,
            transitScore15Min: 90,
            walkScore15Min: 80,
          },
          gisSources: PBSA_GIS_SOURCE_ENDPOINTS,
          provenance: { networkVersion: 'OSM_WESTERN_CAPE_2026_Q4', evidenceTier: 'Tier 0' },
        },
      })
    );

    assert.ok(html.includes('Primary Right'));
    assert.ok(html.includes('Boarding house'));
    assert.ok(html.includes('25')); // 20 rooms * 1.25 bays = 25
    assert.ok(html.includes('Habitable Rooms (Boarding House)'));
    assert.ok(html.includes('Total Beds (Institution)'));
    assert.ok(html.includes('DHET GN 897 of 2015 Student Housing Norms Check'));
    assert.ok(html.includes('Inputs Required'));
    assert.ok(html.includes('UCT Upper Campus (Rondebosch)'));
    assert.ok(html.includes('5-min pedestrian contour'));
    assert.ok(html.includes('Routed Catchment Available'));
  });

  it('renders Primary Right with None (Primary Right) for GR2, GB3, and MU1 parcels', () => {
    for (const zone of ['GR2', 'GB3', 'MU1']) {
      const html = renderToStaticMarkup(
        React.createElement(PbsaStudentWorkbenchTab, {
          parcelId: `C01600000000045600000-${zone}`,
          zoningCode: zone,
          officialRollValue: 10_000_000,
          erfNumber: '456',
          suburb: 'Observatory',
          origin: [18.472, -33.938],
          initialCatchment: {
            parcelSg26: `C01600000000045600000-${zone}`,
            status: 'unavailable',
            campuses: [],
            campusesWithin15Min: [],
            nearestWalkableCampus: null,
            transitWithin15Min: null,
            gisSources: PBSA_GIS_SOURCE_ENDPOINTS,
            provenance: { networkVersion: 'unavailable', evidenceTier: 'unavailable' },
            unavailableReason: 'Offline in SSR test.',
          },
        })
      );
      assert.ok(html.includes('Primary Right'), `Expected ${zone} to render Primary Right`);
      assert.ok(
        html.includes('None (Primary Right)'),
        `Expected ${zone} to render None (Primary Right)`
      );
      assert.ok(
        html.includes('DHET GN 897 of 2015'),
        `Expected ${zone} to render DHET GN 897 of 2015 norms check`
      );
    }
  });
});
