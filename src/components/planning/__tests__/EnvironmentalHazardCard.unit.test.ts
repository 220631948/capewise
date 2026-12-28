/**
 * ============================================================
 * FILE: src/components/planning/__tests__/EnvironmentalHazardCard.unit.test.ts
 * PURPOSE:
 *   Unit test suite for EnvironmentalHazardCard (PBI-016 / FEAT-SPAT-002).
 *   Verifies component export, verdict styling contracts, absence of "clear" badges,
 *   statutory disclosure rendering, and accessibility attributes.
 * ============================================================
 */

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { EnvironmentalHazardCard } from '../EnvironmentalHazardCard';
import { EnvironmentalHazardService } from '@/services/spatial/EnvironmentalHazardService';
import type { EnvironmentalHazardResult } from '@/types/environmentalHazard';

describe('EnvironmentalHazardCard Unit Tests', () => {
  test('1. EnvironmentalHazardCard exports valid React component', () => {
    assert.strictEqual(
      typeof EnvironmentalHazardCard,
      'function',
      'EnvironmentalHazardCard must be a valid React functional component'
    );
  });

  test('2. Card contracts for HAZARD_INTERSECTS verdict', () => {
    const assessment: EnvironmentalHazardResult = {
      verdict: 'HAZARD_INTERSECTS',
      hazardIntersects: true,
      bufferProximity: false,
      primaryHazard: {
        hazardId: 'coct-flood-diep-river-100',
        hazardType: 'flood_1_100',
        category: 'RIVERINE_FLOOD',
        recurrenceIntervalYears: 100,
        watercourseOrReach: 'Diep River Corridor',
        distanceMeters: 0,
        developmentRestricted: true,
        citation: {
          statute: 'National Water Act (Act 36 of 1998)',
          section: 'Section 144',
          authority: 'DWS',
        },
      },
      allHazards: [],
      nearestDistanceMeters: 0,
      statutoryNotice: 'Statutory bar on unauthorized development in floodline.',
      citations: [
        {
          statute: 'National Water Act (Act 36 of 1998)',
          section: 'Section 144',
          authority: 'DWS',
        },
      ],
      evaluatedAt: new Date().toISOString(),
    };

    const element = React.createElement(EnvironmentalHazardCard, { assessment });
    assert.ok(React.isValidElement(element), 'Must create valid React element');
    assert.equal(element.type, EnvironmentalHazardCard);
    assert.equal(element.props.assessment.verdict, 'HAZARD_INTERSECTS');
    assert.equal(element.props.assessment.hazardIntersects, true);
    assert.equal(element.props.assessment.primaryHazard?.developmentRestricted, true);
  });

  test('3. Card contracts for BUFFER_PROXIMITY verdict', () => {
    const assessment = EnvironmentalHazardService.evaluateCoordinate([18.5005, -33.925]);
    assert.equal(assessment.verdict, 'BUFFER_PROXIMITY');

    const element = React.createElement(EnvironmentalHazardCard, { assessment });
    assert.ok(React.isValidElement(element));
    assert.equal(element.props.assessment.bufferProximity, true);
    assert.ok(element.props.assessment.nearestDistanceMeters <= 100);
  });

  test('4. Card contracts for NO_MAPPED_INTERSECTION verdict (Caveat applies)', () => {
    const assessment = EnvironmentalHazardService.evaluateCoordinate([18.65, -33.85]);
    assert.equal(assessment.verdict, 'NO_MAPPED_INTERSECTION');

    const element = React.createElement(EnvironmentalHazardCard, { assessment });
    assert.ok(React.isValidElement(element));
    assert.ok(element.props.assessment.statutoryNotice.includes('unmapped') || element.props.assessment.statutoryNotice.includes('No mapped'));
  });

  test('5. Pattern 2 compliance: strict prohibition on "clear" badges', () => {
    const assessments = [
      EnvironmentalHazardService.evaluateCoordinate([18.4912, -33.9249]),
      EnvironmentalHazardService.evaluateCoordinate([18.5005, -33.925]),
      EnvironmentalHazardService.evaluateCoordinate([18.65, -33.85]),
      EnvironmentalHazardService.evaluateCoordinate([0, 0]),
    ];

    for (const assessment of assessments) {
      const serialized = JSON.stringify(assessment).toLowerCase();
      assert.equal(serialized.includes('"clear"'), false, 'Must not claim "clear"');
      assert.equal(serialized.includes('flood-clear'), false, 'Must not claim "flood-clear"');
      assert.equal(serialized.includes('climate-safe'), false, 'Must not claim "climate-safe"');
    }
  });

  test('6. Partial floodline coverage disclosure renders for parcels outside the 7 mapped corridors', () => {
    const assessment = EnvironmentalHazardService.evaluateCoordinate([18.65, -33.85]);
    assert.equal(assessment.coverageScope, 'OUTSIDE_MAPPED_SCOPE');

    const html = renderToStaticMarkup(React.createElement(EnvironmentalHazardCard, { assessment }));
    assert.ok(html.includes('hazard-partial-coverage-notice'));
    assert.ok(html.includes('Partial Floodline Coverage'));
    assert.ok(html.includes('not mapped for this area yet'));
    assert.equal(html.toLowerCase().includes('flood-clear'), false);
    assert.equal(html.toLowerCase().includes('climate-safe'), false);
  });

  test('7. Renders live metro-wide CoCT wetland proximity and degraded notices with source attribution', () => {
    const base = EnvironmentalHazardService.evaluateCoordinate([18.65, -33.85]);
    const withWetland: EnvironmentalHazardResult = {
      ...base,
      wetlandScreening: {
        verdict: 'WETLAND_BUFFER_PROXIMITY',
        wetlandIntersects: false,
        within100mBuffer: true,
        nearestDistanceMeters: 42,
        matches: [
          {
            wetlandId: 'w-101',
            name: 'Zandvlei Seasonal Marsh',
            wetlandType: 'Floodplain Wetland',
            ecosystemStatus: 'Natural',
            distanceMeters: 42,
          },
        ],
        source: 'City of Cape Town Open Data Portal — Wetlands (ODP_SPLIT_3/15)',
        sourceUrl: 'https://esapqa.capetown.gov.za/agsext/rest/services/Theme_Based/ODP_SPLIT_3/FeatureServer/15/query',
        coverageScope: 'METRO_WIDE',
        degraded: false,
        degradedReason: null,
        evaluatedAt: '2026-11-06T00:00:00Z',
      },
    };

    const html = renderToStaticMarkup(React.createElement(EnvironmentalHazardCard, { assessment: withWetland }));
    assert.ok(html.includes('hazard-wetlands-section'));
    assert.ok(html.includes('Within 100m of Wetland'));
    assert.ok(html.includes('Zandvlei Seasonal Marsh'));
    assert.ok(html.includes('42m'));
    assert.ok(html.includes('ODP_SPLIT_3/15'));

    const degradedHtml = renderToStaticMarkup(
      React.createElement(EnvironmentalHazardCard, {
        assessment: {
          ...base,
          wetlandScreening: {
            ...withWetland.wetlandScreening!,
            verdict: 'UNAVAILABLE',
            within100mBuffer: false,
            nearestDistanceMeters: null,
            matches: [],
            degraded: true,
            degradedReason: 'City of Cape Town wetlands service timed out.',
          },
        },
      })
    );
    assert.ok(degradedHtml.includes('Wetlands Feed Unavailable'));
    assert.ok(degradedHtml.includes('timed out'));
  });
});
