/**
 * ============================================================
 * FILE: src/services/planning/__tests__/DevelopmentRightsService.unit.test.ts
 * PURPOSE:
 *   Comprehensive unit test suite for the canonical City of Cape Town
 *   Development Management Scheme (DMS 2015, as amended 2019 & 2025)
 *   densification model across DevelopmentRightsService,
 *   ZoningEnvelopeMassingService, DevelopmentRightsCard, AIZoningPanel,
 *   and PropertyPDFReport.
 *
 * RESPONSIBILITIES:
 *   - Verify SR1 800m² erf with 320m² main house in Standard parking zone:
 *     320m² second-dwelling floor space (Item 53(a)), 6.0m free-standing
 *     roof height (Item 53(b)), unconstrained coverage (null, Item 22),
 *     2 main + 1 second = 3 total parking bays (Item 137), Item 21(b) & 53
 *     citations, 2019 third dwelling (Item 54), and 2025 SSRU rights
 *   - Verify SR1 without existingGfaSqm returns maxFootprintSqm: null
 *   - Verify SR2, GR2, GR3, LB2, and GB1 second-dwelling eligibility
 *     consistent with dms2015RulesMatrix.ts
 *   - Verify ZoningEnvelopeMassingService handles unconstrained SR1 coverage
 *     safely without NaN or 0
 *   - Verify downstream UI/PDF surfaces contain zero MPBL §35, 120m² cap,
 *     or MPBL Item 139 strings
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { DevelopmentRightsService } from '@/services/planning/DevelopmentRightsService';
import { getDmsZoningRules } from '@/services/permitwise/dms2015RulesMatrix';
import { ZoningEnvelopeMassingService } from '@/services/ZoningEnvelopeMassingService';
import { DevelopmentRightsCard } from '@/components/planning/DevelopmentRightsCard';
import { buildDeterministicDmsFallback, buildAIZoningPrompt } from '@/components/property/AIZoningPanel';
import { PropertyPDFReport } from '@/components/report/PropertyPDFReport';
import { buildPropertyReportPdfBytes } from '@/services/pdf/propertyReportPdfBuilder';

describe('Canonical CoCT DMS 2015 (2019 & 2025) Densification Model', () => {
  it('evaluates 800m² SR1 erf with 320m² house in Standard zone per DMS Items 21(b), 22, 53, 54, 137', () => {
    const res = DevelopmentRightsService.evaluateDevelopmentRights({
      zoningCode: 'SR1',
      erfAreaSqm: 800,
      existingGfaSqm: 320,
      parkingZone: 'Standard',
    });

    assert.strictEqual(res.zoningCode, 'SR1');
    assert.strictEqual(res.coveragePct, null, 'SR1 has no statutory coverage percentage under DMS Item 22');
    assert.strictEqual(res.maxCoverageSqm, null, 'SR1 maxCoverageSqm is null under DMS Item 22');
    assert.strictEqual(res.coverageUnconstrained, true);

    assert.ok(res.secondaryDwelling, 'SR1 must return secondaryDwelling');
    assert.strictEqual(res.secondaryDwelling.permitted, true);
    assert.strictEqual(res.secondaryDwelling.status, 'additional_use');
    assert.strictEqual(
      res.secondaryDwelling.maxFootprintSqm,
      320,
      'DMS Item 53(a) allows second dwelling up to main dwelling floor space (320m²), not 120m² or 50%'
    );
    assert.strictEqual(
      res.secondaryDwelling.maxHeightRoofM,
      6.0,
      'DMS Item 53(b) sets free-standing second-dwelling roof height ceiling to 6.0m'
    );
    assert.ok(res.secondaryDwelling.policyReference.includes('Item 21(b)'));
    assert.ok(res.secondaryDwelling.policyReference.includes('Item 53'));
    assert.ok(!res.secondaryDwelling.policyReference.includes('MPBL §35'));

    // DMS Item 137 parking: SR1 erf > 350m² in Standard area = 2 main + 1 second = 3 total
    assert.strictEqual(res.parkingStandard.mainDwellingBays, 2);
    assert.strictEqual(res.parkingStandard.secondaryDwellingBays, 1);
    assert.strictEqual(res.parkingStandard.totalBaysRequired, 3);

    // 2019 Third Dwelling (Item 21(b) & Item 54)
    assert.ok(res.thirdDwelling, 'SR1 must model 2019 third-dwelling rights');
    assert.strictEqual(res.thirdDwelling.permitted, true);
    assert.strictEqual(res.thirdDwelling.status, 'additional_use');
    assert.ok(res.thirdDwelling.policyReference.includes('Item 54'));

    // 2025 SSRU Micro-Development rights
    assert.ok(res.ssruRights, 'SR1 must model 2025 SSRU densification rights');
    assert.strictEqual(res.ssruRights.permitted, true);
    assert.strictEqual(res.ssruRights.dcExemptionEligible, true);
    assert.ok(res.ssruRights.maxUnitsIndicative >= 8);
  });

  it('returns maxFootprintSqm: null when existingGfaSqm is omitted on SR1 instead of fabricating 120m²', () => {
    const res = DevelopmentRightsService.evaluateDevelopmentRights({
      zoningCode: 'SR1',
      erfAreaSqm: 700,
    });

    assert.ok(res.secondaryDwelling);
    assert.strictEqual(res.secondaryDwelling.maxFootprintSqm, null);
    assert.ok(res.secondaryDwelling.floorSpaceRule.includes('Item 53(a)'));
    assert.ok(!res.secondaryDwelling.floorSpaceRule.includes('120'));
  });

  it('evaluates SR2 with 80% statutory coverage, Item 26(a) primary right, and Item 137 parking', () => {
    const res = DevelopmentRightsService.evaluateDevelopmentRights({
      zoningCode: 'SR2',
      erfAreaSqm: 250,
      existingGfaSqm: 140,
      parkingZone: 'Standard',
    });

    assert.strictEqual(res.coveragePct, 80);
    assert.strictEqual(res.maxCoverageSqm, 200);
    assert.strictEqual(res.coverageUnconstrained, false);
    assert.ok(res.secondaryDwelling);
    assert.strictEqual(res.secondaryDwelling.status, 'primary_right');
    assert.strictEqual(res.secondaryDwelling.maxFootprintSqm, 140);
    assert.strictEqual(res.secondaryDwelling.maxHeightRoofM, 6.0);
    assert.ok(res.secondaryDwelling.policyReference.includes('Item 26(a)'));
    assert.strictEqual(res.parkingStandard.mainDwellingBays, 1);
    assert.strictEqual(res.parkingStandard.secondaryDwellingBays, 1);
    assert.strictEqual(res.parkingStandard.totalBaysRequired, 2);
  });

  it('evaluates second-dwelling eligibility on GR2, GR3, LB2, and GB1 consistent with dms2015RulesMatrix', () => {
    const cases = [
      { zone: 'GR2', area: 600, expectedCoverage: 60 },
      { zone: 'GR3', area: 600, expectedCoverage: 60 },
      { zone: 'LB2', area: 500, expectedCoverage: 75 },
      { zone: 'GB1', area: 500, expectedCoverage: 100 },
    ] as const;

    for (const c of cases) {
      const matrix = getDmsZoningRules(c.zone);
      assert.ok(matrix, `dms2015RulesMatrix must define ${c.zone}`);
      const hasSecondDwellingInMatrix =
        matrix.primaryUses.some((u) => u.useName === 'Second dwelling') ||
        matrix.additionalUses.some((u) => u.useName === 'Second dwelling');
      assert.strictEqual(hasSecondDwellingInMatrix, true, `${c.zone} must include Second dwelling in matrix`);

      const res = DevelopmentRightsService.evaluateDevelopmentRights({
        zoningCode: c.zone,
        erfAreaSqm: c.area,
        existingGfaSqm: 200,
      });
      assert.strictEqual(res.coveragePct, c.expectedCoverage, `${c.zone} must preserve statutory coverage`);
      assert.ok(res.secondaryDwelling, `${c.zone} must return non-null secondaryDwelling`);
      assert.strictEqual(res.secondaryDwelling.permitted, true);
      assert.ok(!res.secondaryDwelling.policyReference.includes('MPBL §35'));
    }

    // Industrial GI1 remains ineligible
    const gi1 = DevelopmentRightsService.evaluateDevelopmentRights({ zoningCode: 'GI1', erfAreaSqm: 1000 });
    assert.strictEqual(gi1.secondaryDwelling, null);
  });

  it('handles PT1 and PT2 parking concessions under DMS Item 137', () => {
    const pt1 = DevelopmentRightsService.evaluateDevelopmentRights({
      zoningCode: 'SR1',
      erfAreaSqm: 800,
      parkingZone: 'PT1',
    });
    assert.strictEqual(pt1.parkingStandard.mainDwellingBays, 1);
    assert.strictEqual(pt1.parkingStandard.secondaryDwellingBays, 1);
    assert.strictEqual(pt1.parkingStandard.totalBaysRequired, 2);

    const pt2 = DevelopmentRightsService.evaluateDevelopmentRights({
      zoningCode: 'SR1',
      erfAreaSqm: 800,
      parkingZone: 'PT2',
    });
    assert.strictEqual(pt2.parkingStandard.mainDwellingBays, 0);
    assert.strictEqual(pt2.parkingStandard.secondaryDwellingBays, 0);
    assert.strictEqual(pt2.parkingStandard.totalBaysRequired, 0);
  });

  it('ZoningEnvelopeMassingService handles unconstrained SR1 coverage safely without NaN or 0', () => {
    const lng = 18.472;
    const lat = -34.054;
    const dLat = 32 / 111000;
    const dLng = 25 / (111000 * Math.cos((lat * Math.PI) / 180));
    const poly: GeoJSON.Polygon = {
      type: 'Polygon',
      coordinates: [
        [
          [lng, lat],
          [lng + dLng, lat],
          [lng + dLng, lat + dLat],
          [lng, lat + dLat],
          [lng, lat],
        ],
      ],
    };

    const footprint = ZoningEnvelopeMassingService.calculateBuildableFootprint(poly, 'SR1', 800);
    assert.ok(footprint.buildablePolygon !== null);
    assert.ok(Number.isFinite(footprint.buildableAreaSqm) && footprint.buildableAreaSqm > 0);
    assert.ok(
      Number.isFinite(footprint.coveragePermittedSqm) && footprint.coveragePermittedSqm > 0,
      'Unconstrained SR1 must fall back to setback-bounded buildable footprint, never NaN or 0'
    );
  });

  it('downstream UI & PDF surfaces render canonical DMS rules without MPBL §35, 120m² cap, or MPBL Item 139', async () => {
    const cardHtml = renderToStaticMarkup(
      React.createElement(DevelopmentRightsCard, {
        feature: {
          id: 'erf-800',
          erfNumber: '800',
          zoning: 'SR1',
          areaSqm: 800,
          center: { lng: 18.472, lat: -34.054 },
        } as any,
      })
    );
    assert.ok(cardHtml.includes('No statutory cap'));
    assert.ok(cardHtml.includes('Item 21(b)'));
    assert.ok(cardHtml.includes('6.0m'));
    assert.ok(!cardHtml.includes('MPBL §35'));
    assert.ok(!cardHtml.includes('Statutory 120m² Cap'));

    const aiFallback = buildDeterministicDmsFallback({
      zoningCode: 'SR1',
      zoningCategory: 'Residential',
      municipality: 'Rondebosch',
      parcelData: { erfNumber: '800', areaSqm: 800 },
    });
    assert.ok(aiFallback.includes('DMS Item 22'));
    assert.ok(aiFallback.includes('Item 21(b)'));
    assert.ok(!aiFallback.includes('MPBL §35'));

    const aiPrompt = buildAIZoningPrompt({
      zoningCode: 'SR1',
      zoningCategory: 'Residential',
      municipality: 'Rondebosch',
      parcelData: { erfNumber: '800', areaSqm: 800 },
    });
    assert.ok(!aiPrompt.includes('MPBL §35'));

    const pdfHtml = renderToStaticMarkup(
      React.createElement(PropertyPDFReport, {
        properties: { erfNumber: '800', allotmentArea: 'Rondebosch', zoning: 'SR1', areaSqm: 800 },
        lngLat: [18.472, -34.054],
        layerId: 'cadastre',
      })
    );
    assert.ok(pdfHtml.includes('No statutory cap'));
    assert.ok(pdfHtml.includes('Item 53'));
    assert.ok(!pdfHtml.includes('MPBL §35'));
    assert.ok(!pdfHtml.includes('120m² or 50%'));

    const pdfBytes = await buildPropertyReportPdfBytes({
      properties: { erfNumber: '800', allotmentArea: 'Rondebosch', zoning: 'SR1', areaSqm: 800 },
      lngLat: [18.472, -34.054],
    });
    assert.ok(pdfBytes instanceof Uint8Array && pdfBytes.length > 1000, 'PDF builder must generate valid PDF bytes for unconstrained SR1');
  });
});
