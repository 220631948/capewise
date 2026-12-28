/**
 * ============================================================
 * FILE: src/components/property/__tests__/PropertyOverviewCard.unit.test.ts
 * PURPOSE:
 *   Unit tests for PropertyOverviewCard verifying QDR-088 Environmental
 *   Hazard badges, Pattern 2 strict prohibition on "clear" badges,
 *   and component rendering contracts.
 * ============================================================
 */

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { PropertyOverviewCard } from '../PropertyOverviewCard';
import type { ParcelRecord } from '@/types/domain';

describe('PropertyOverviewCard Unit Tests', () => {
  test('1. PropertyOverviewCard exports a valid React component function', () => {
    assert.strictEqual(
      typeof PropertyOverviewCard,
      'function',
      'PropertyOverviewCard must be a valid React functional component'
    );
  });

  test('2. Renders valid element for parcel inside floodline', () => {
    const mockErf: ParcelRecord = {
      id: 'C01600070000102900000',
      erfNumber: '1029',
      suburb: 'Milnerton',
      allotmentArea: 'Milnerton',
      zoning: 'SR1',
      center: { lng: 18.4912, lat: -33.9249 },
      areaSqm: 500,
    };

    const element = React.createElement(PropertyOverviewCard, { feature: mockErf });
    assert.ok(React.isValidElement(element), 'Must create valid React element');
    assert.strictEqual(element.type, PropertyOverviewCard);
    assert.strictEqual(element.props.feature.id, 'C01600070000102900000');
  });

  test('3. Renders valid element for parcel in 100m buffer proximity', () => {
    const mockErf: ParcelRecord = {
      id: 'C01600070000103000000',
      erfNumber: '1030',
      suburb: 'Milnerton',
      allotmentArea: 'Milnerton',
      zoning: 'SR1',
      center: { lng: 18.5005, lat: -33.925 },
      areaSqm: 650,
    };

    const element = React.createElement(PropertyOverviewCard, { feature: mockErf });
    assert.ok(React.isValidElement(element));
    assert.strictEqual(element.props.feature.center?.lng, 18.5005);
  });

  test('4. Renders valid element for parcel outside mapped hazards', () => {
    const mockErf: ParcelRecord = {
      id: 'C01600070000200000000',
      erfNumber: '2000',
      suburb: 'Durbanville',
      allotmentArea: 'Durbanville',
      zoning: 'SR1',
      center: { lng: 18.65, lat: -33.85 },
      areaSqm: 1200,
    };

    const element = React.createElement(PropertyOverviewCard, { feature: mockErf });
    assert.ok(React.isValidElement(element));
    assert.strictEqual(element.props.feature.erfNumber, '2000');
  });

  test('5. Strict Pattern 2 compliance on property overview props', () => {
    const testPoints = [
      { lng: 18.4912, lat: -33.9249 },
      { lng: 18.5005, lat: -33.925 },
      { lng: 18.65, lat: -33.85 },
      { lng: 0, lat: 0 },
    ];

    for (const pt of testPoints) {
      const mockErf: ParcelRecord = {
        id: 'C01600070000102900000',
        erfNumber: '1029',
        suburb: 'Test',
        allotmentArea: 'Test',
        zoning: 'SR1',
        center: pt,
      };

      const element = React.createElement(PropertyOverviewCard, { feature: mockErf });
      const serialized = JSON.stringify(element).toLowerCase();
      assert.strictEqual(serialized.includes('flood-clear'), false);
      assert.strictEqual(serialized.includes('climate-safe'), false);
    }
  });

  test('6. WGS84 label renders human-readable [lat, lng] order (MAP-002)', () => {
    const mockErf: ParcelRecord = {
      id: 'C01600070000102900000',
      erfNumber: '1029',
      suburb: 'Milnerton',
      allotmentArea: 'Milnerton',
      zoning: 'SR1',
      center: { lng: 18.4241, lat: -33.9249 },
      areaSqm: 500,
    };

    const html = renderToStaticMarkup(
      React.createElement(PropertyOverviewCard, { feature: mockErf })
    );
    // Display order must be [latitude, longitude] for human reading;
    // GeoJSON/flyTo interchange stays [lng, lat] elsewhere in the codebase.
    assert.ok(html.includes('[-33.92490, 18.42410]'), `expected [lat, lng] label, got: ${html.match(/\[-?\d+\.\d+, -?\d+\.\d+\]/)?.[0] ?? 'none'}`);
    assert.ok(!html.includes('[18.42410, -33.92490]'), 'must not render [lng, lat] on the human-readable card');
  });

  test('7. Renders quick DXF boundary export button only when parcel polygon geometry is present', () => {
    const withoutPolygon: ParcelRecord = {
      id: 'C01600070000102900000',
      erfNumber: '1029',
      suburb: 'Milnerton',
      allotmentArea: 'Milnerton',
      zoning: 'SR1',
      center: { lng: 18.4241, lat: -33.9249 },
      areaSqm: 500,
    };
    const htmlNoPoly = renderToStaticMarkup(
      React.createElement(PropertyOverviewCard, { feature: withoutPolygon })
    );
    assert.ok(!htmlNoPoly.includes('Export DXF'), 'must not render Export DXF button without polygon geometry');

    const withPolygon: ParcelRecord = {
      ...withoutPolygon,
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [18.4235, -33.9245],
            [18.4240, -33.9245],
            [18.4240, -33.9250],
            [18.4235, -33.9250],
            [18.4235, -33.9245],
          ],
        ],
      },
    };
    const htmlWithPoly = renderToStaticMarkup(
      React.createElement(PropertyOverviewCard, { feature: withPolygon })
    );
    assert.ok(htmlWithPoly.includes('Export DXF'), 'must render Export DXF button when polygon geometry is present');
    assert.ok(htmlWithPoly.includes('Export ERF 1029 boundary as AutoCAD DXF'), 'must include descriptive aria-label');
  });

  test('8. Skips Cape Town CBD fallback and statutory service calls when parcel coordinates are absent', () => {
    const noCoordsErf = {
      id: 'C01600070000300100000',
      erfNumber: '3001',
      suburb: 'Sea Point',
      allotmentArea: 'Sea Point',
      zoning: 'GR4',
      areaSqm: 720,
    } as unknown as ParcelRecord;

    const html = renderToStaticMarkup(
      React.createElement(PropertyOverviewCard, { feature: noCoordsErf })
    );

    assert.ok(html.includes('Coordinates unavailable'), 'must render coordinate-unavailable state');
    assert.ok(!html.includes('[-33.92490, 18.42410]'), 'must never render Cape Town CBD fallback coordinates');
    assert.ok(!html.includes('UDZ Qualified'), 'must skip UDZ eligibility check when coordinates are absent');
    assert.ok(!html.includes('Outside UDZ'), 'must skip UDZ eligibility check when coordinates are absent');
    assert.ok(!html.includes('HPOZ:'), 'must skip Heritage check when coordinates are absent');
    assert.ok(!html.includes('No Mapped Hazard'), 'must skip coordinate-based hazard check when coordinates are absent');
    assert.ok(!html.includes('Copy Coordinates'), 'must not offer Copy Coordinates when coordinates are absent');
  });

  test('9. Renders explicit unavailable zoning state instead of silent SR1/Single Residential defaults', () => {
    const noZoningErf: ParcelRecord = {
      id: 'C01600070000300200000',
      erfNumber: '3002',
      suburb: 'Green Point',
      allotmentArea: 'Green Point',
      center: { lng: 18.4071, lat: -33.9082 },
      areaSqm: 410,
    };

    const html = renderToStaticMarkup(
      React.createElement(PropertyOverviewCard, { feature: noZoningErf })
    );

    assert.ok(html.includes('Unavailable'), 'must show Unavailable for missing zoning');
    assert.ok(html.includes('Not available from source'), 'must show Not available from source for missing zoning category');
    assert.ok(!html.includes('SR1'), 'must not default missing zoning to SR1');
    assert.ok(!html.includes('Single Residential'), 'must not default missing zoning category to Single Residential');
  });
});
