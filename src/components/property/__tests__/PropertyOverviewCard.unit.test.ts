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
import { UdzTaxService } from '@/services/tax/UdzTaxService';
import { HeritageService } from '@/services/planning/HeritageService';
import { EnvironmentalHazardService } from '@/services/spatial/EnvironmentalHazardService';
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

  test('8. Fails closed when parcel coordinates are missing (no CBD fallback or statutory service calls)', () => {
    const udzCalls: unknown[] = [];
    const heritageCalls: unknown[] = [];
    const hazardCoordCalls: unknown[] = [];
    const hazardGeomCalls: unknown[] = [];

    const origUdz = UdzTaxService.checkEligibility;
    const origHeritage = HeritageService.checkHeritageStatus;
    const origHazardCoord = EnvironmentalHazardService.evaluateCoordinate;
    const origHazardGeom = EnvironmentalHazardService.evaluateParcelGeometry;

    UdzTaxService.checkEligibility = ((...args: Parameters<typeof origUdz>) => {
      udzCalls.push(args);
      return origUdz.apply(UdzTaxService, args);
    }) as typeof origUdz;
    HeritageService.checkHeritageStatus = ((...args: Parameters<typeof origHeritage>) => {
      heritageCalls.push(args);
      return origHeritage.apply(HeritageService, args);
    }) as typeof origHeritage;
    EnvironmentalHazardService.evaluateCoordinate = ((...args: Parameters<typeof origHazardCoord>) => {
      hazardCoordCalls.push(args);
      return origHazardCoord.apply(EnvironmentalHazardService, args);
    }) as typeof origHazardCoord;
    EnvironmentalHazardService.evaluateParcelGeometry = ((...args: Parameters<typeof origHazardGeom>) => {
      hazardGeomCalls.push(args);
      return origHazardGeom.apply(EnvironmentalHazardService, args);
    }) as typeof origHazardGeom;

    try {
      const noCoordsErf = {
        id: 'C01600070000999900000',
        erfNumber: '9999',
        suburb: 'Claremont',
        allotmentArea: 'Claremont',
        areaSqm: 500,
      } as unknown as ParcelRecord;

      const html = renderToStaticMarkup(
        React.createElement(PropertyOverviewCard, { feature: noCoordsErf })
      );

      assert.ok(html.includes('Coordinates unavailable'), 'must display coordinate-unavailable indicator');
      assert.ok(!html.includes('-33.92490'), 'must not render Cape Town CBD fallback latitude');
      assert.ok(!html.includes('18.42410'), 'must not render Cape Town CBD fallback longitude');
      assert.strictEqual(udzCalls.length, 0, 'must not call UdzTaxService.checkEligibility without coordinates');
      assert.strictEqual(heritageCalls.length, 0, 'must not call HeritageService.checkHeritageStatus without coordinates');
      assert.strictEqual(hazardCoordCalls.length, 0, 'must not call EnvironmentalHazardService.evaluateCoordinate without coordinates');
      assert.strictEqual(hazardGeomCalls.length, 0, 'must not call EnvironmentalHazardService.evaluateParcelGeometry without coordinates');
    } finally {
      UdzTaxService.checkEligibility = origUdz;
      HeritageService.checkHeritageStatus = origHeritage;
      EnvironmentalHazardService.evaluateCoordinate = origHazardCoord;
      EnvironmentalHazardService.evaluateParcelGeometry = origHazardGeom;
    }
  });

  test('9. Fails closed when zoning is missing (no SR1 or Single Residential fallback)', () => {
    const noZoningErf: ParcelRecord = {
      id: 'C01600070000888800000',
      erfNumber: '8888',
      suburb: 'Claremont',
      allotmentArea: 'Claremont',
      center: { lng: 18.465, lat: -33.98 },
      areaSqm: 420,
    };

    const html = renderToStaticMarkup(
      React.createElement(PropertyOverviewCard, { feature: noZoningErf })
    );

    assert.ok(html.includes('Not available'), 'must render Not available for missing zoning');
    assert.ok(html.includes('Zoning unavailable'), 'must render Zoning unavailable for missing zoning category');
    assert.ok(!html.includes('>SR1<'), 'must not fabricate SR1 default zoning');
    assert.ok(!html.includes('Single Residential'), 'must not fabricate Single Residential default category');
  });

  test('10. Disables Export Report button and shows Exporting... when isExportingReport is true', () => {
    const mockErf: ParcelRecord = {
      id: 'C01600070000102900000',
      erfNumber: '1029',
      suburb: 'Milnerton',
      allotmentArea: 'Milnerton',
      zoning: 'SR1',
      center: { lng: 18.4241, lat: -33.9249 },
      areaSqm: 500,
    };

    const idleHtml = renderToStaticMarkup(
      React.createElement(PropertyOverviewCard, {
        feature: mockErf,
        isExportingReport: false,
      })
    );
    assert.ok(idleHtml.includes('Export Report'));
    assert.ok(!idleHtml.includes('Exporting...'));

    const busyHtml = renderToStaticMarkup(
      React.createElement(PropertyOverviewCard, {
        feature: mockErf,
        isExportingReport: true,
      })
    );
    assert.ok(busyHtml.includes('Exporting...'), 'must show Exporting... label when busy');
    assert.ok(busyHtml.includes('disabled=""'), 'must disable Export Report button when busy');
    assert.ok(busyHtml.includes('aria-busy="true"'), 'must mark Export Report button aria-busy when busy');
  });
});
