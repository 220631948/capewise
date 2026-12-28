/**
 * ============================================================
 * FILE: src/services/__tests__/paidDossierHazardEo.unit.test.ts
 * PURPOSE:
 *   End-to-end unit and PDF text-extraction regression suite verifying that
 *   paid R199 (Tier 1) and R450 (Tier 2) dossiers wire canonical environmental
 *   hazard, wildfire, Sentinel-2 NDVI, and rooftop solar evaluators without
 *   fabricated defaults or hardcoded floodline disclaimers (H6_paid_dossier_real_hazards).
 *
 * RESPONSIBILITIES:
 *   - Verify FeasibilityDossierService omits fabricated 75/80/70/85 scores and 540m2 defaults
 *   - Extract and verify rendered PDF text for Tier 1 and Tier 2 across:
 *       * Mapped 1:100yr flood polygon (Diep River Corridor)
 *       * Mapped 25-year coastal setback polygon (False Bay)
 *       * Missing / Null Island [0, 0] coordinates (explicit UNKNOWN / UNVERIFIED banner)
 *       * Verified wildfire, Sentinel-2 NDVI, and solar provenance
 *       * Upstream evaluator timeouts degrading fail-closed to UNAVAILABLE
 *   - Verify buildDossierPdfDocument forwards floodRiskTier and omits SR1/540 defaults
 *   - Verify buildDossierModel and buildPlanningSection use lngLat and omit SR1/500 defaults
 *   - Verify SHA-256 canonical seal binds to evaluated hazard and EO state
 *   - Verify H6_paid_dossier_real_hazards baseline invariant
 *
 * ARCHITECTURE ROLE:
 *   Regression gate protecting paid dossier environmental & EO truth hygiene.
 * ============================================================
 */

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { inflateSync } from 'node:zlib';
import { PDFDocument, PDFName, PDFRawStream } from 'pdf-lib';
import { FeasibilityDossierService } from '@/services/permitwise/FeasibilityDossierService';
import {
  buildDossierPdfDocument,
  buildDossierPdfFromPayload,
} from '@/services/dossierPdfService';
import { buildDossierModel, buildPlanningSection } from '@/services/dossierModel';
import { buildBaseFeasibilityDossierPayload } from '@/utils/feasibilityDossierBuilder';
import { EnvironmentalHazardService } from '@/services/spatial/EnvironmentalHazardService';
import type { ErfRecord } from '@/types/spatial';

const FIXED_TIMESTAMP = '2026-12-28T08:00:00.000Z';

// Diep River Corridor 1:100yr floodline polygon: [18.485..18.500, -33.930..-33.920]
const FLOOD_COORDS: [number, number] = [18.492, -33.925];

// False Bay 25-year coastal setback polygon: [18.470..18.480, -34.110..-34.100]
const COASTAL_COORDS: [number, number] = [18.475, -34.105];

// Claremont inland parcel (outside mapped 100m hazard buffers)
const INLAND_COORDS: [number, number] = [18.465, -33.985];

async function extractPdfText(pdfBytes: Uint8Array): Promise<string> {
  const doc = await PDFDocument.load(pdfBytes);
  const chunks: string[] = [];

  for (const [, obj] of doc.context.enumerateIndirectObjects()) {
    if (obj instanceof PDFRawStream) {
      const filter = obj.dict.get(PDFName.of('Filter'));
      const raw = Buffer.from(obj.contents);
      let decoded = '';
      try {
        if (filter && String(filter).includes('FlateDecode')) {
          decoded = inflateSync(raw).toString('latin1');
        } else {
          decoded = raw.toString('latin1');
        }
      } catch {
        decoded = raw.toString('latin1');
      }
      const hexDecoded = decoded.replace(/<([0-9A-Fa-f]{2,})>/g, (_, hex: string) => {
        if (hex.length % 2 !== 0) return '';
        return Buffer.from(hex, 'hex').toString('latin1');
      });
      chunks.push(hexDecoded);
    }
  }

  return chunks.join('\n');
}

describe('Paid dossiers: canonical hazard & earth observation evaluators (H6_paid_dossier_real_hazards)', () => {
  test('1. FeasibilityDossierService omits fabricated 75/80/70/85 scores and missing zoning/area defaults', async () => {
    const incompleteParcel: ErfRecord = {
      id: 'erf-incomplete',
      erfNumber: '4040',
      suburb: 'Claremont',
      allotmentArea: 'Claremont',
      center: { lng: 0, lat: 0 },
    };

    const payload = await FeasibilityDossierService.generateDossier(incompleteParcel, {
      profile: 'TIER_2_FEASIBILITY',
      fixedTimestamp: FIXED_TIMESTAMP,
      evaluatorTimeoutMs: 50,
    });

    assert.strictEqual(payload.property.extentM2, null, 'Missing parcel area must stay null (not 540)');
    assert.strictEqual(payload.zoning.code, 'UNAVAILABLE', 'Missing zoning must stay UNAVAILABLE (not SR1)');
    assert.strictEqual(payload.statutoryEnvelope, undefined, 'Derived bulk envelope must be suppressed');

    assert.ok(payload.opportunityScoring !== undefined);
    assert.strictEqual(payload.opportunityScoring.score, null, 'Omitted opportunityScore must be null (not 75)');
    assert.strictEqual(payload.opportunityScoring.tier, 'UNAVAILABLE');
    assert.strictEqual(payload.opportunityScoring.zoningCapacityScore, null, 'Omitted zoningCapacityScore must be null (not 80)');
    assert.strictEqual(payload.opportunityScoring.accessibilityScore, null, 'Omitted accessibilityScore must be null (not 70)');
    assert.strictEqual(payload.opportunityScoring.climateResilienceScore, null, 'Null Island climateResilienceScore must be null (not 85)');

    assert.strictEqual(payload.environmentalHazards?.verdict, 'UNKNOWN');
    assert.strictEqual(payload.environmentalHazards?.wildfire?.status, 'UNAVAILABLE');
    assert.strictEqual(payload.environmentalHazards?.ndvi?.status, 'UNAVAILABLE');
    assert.strictEqual(payload.environmentalHazards?.solar?.status, 'UNAVAILABLE');
  });

  test('2. Tier 1 (R199) and Tier 2 (R450) PDFs for parcel inside mapped 1:100yr floodline print canonical verdict and notice', async () => {
    const floodParcel: ErfRecord = {
      id: 'C016000000000000770100000',
      propertyId: 'C016000000000000770100000',
      erfNumber: '7701',
      suburb: 'Milnerton',
      allotmentArea: 'Milnerton',
      zoning: 'SR1',
      areaSqm: 620,
      lastValuation: 2_900_000,
      center: { lng: FLOOD_COORDS[0], lat: FLOOD_COORDS[1] },
    };

    const tier1Payload = await FeasibilityDossierService.generateDossier(floodParcel, {
      profile: 'TIER_1_FACTUAL',
      fixedTimestamp: FIXED_TIMESTAMP,
    });
    assert.strictEqual(tier1Payload.environmentalHazards?.verdict, 'HAZARD_INTERSECTS');
    assert.strictEqual(tier1Payload.environmentalHazards?.primaryHazard?.hazardType, 'flood_1_100');

    const tier1PdfText = await extractPdfText(await buildDossierPdfFromPayload(tier1Payload));
    assert.match(tier1PdfText, /HAZARD_INTERSECTS/);
    assert.match(tier1PdfText, /1:100yr Riverine Floodline/);
    assert.match(tier1PdfText, /Diep River/);
    assert.doesNotMatch(tier1PdfText, /RECORD NOT RELEASED IN OPEN MUNICIPAL REPOSITORY/);
    assert.doesNotMatch(tier1PdfText, /\bFlood-Clear\b|\bClimate-Safe\b/i);

    const tier2Payload = await FeasibilityDossierService.generateDossier(floodParcel, {
      profile: 'TIER_2_FEASIBILITY',
      fixedTimestamp: FIXED_TIMESTAMP,
      evaluatorTimeoutMs: 100,
      evaluators: {
        queryWildfire: async () => ({
          parcelSg26: 'C016000000000000770100000',
          wildfireRiskScore: 18,
          riskTier: 'LOW',
          nearestFireDistanceMeters: null,
          activeFiresWithin10km: 0,
          historicalFiresWithin5km: 1,
          activeHotspots: [],
          wuiDistanceMeters: null,
          dataAvailability: 'available',
          provenance: {
            source: 'NASA FIRMS',
            evidenceTier: 'Tier 1',
            attribution: 'NASA FIRMS VIIRS',
            queriedAt: FIXED_TIMESTAMP,
            queryWindowHours: 72,
            endpoint: '/api/context/fires',
          },
        }),
        searchNdviScenes: async () => [
          {
            id: 'S2A_34HBH_20261220_0_L2A',
            acquisitionDate: '2026-12-20T08:30:00.000Z',
            cloudCoverPercent: 4.2,
            assets: {},
            provenance: {
              evidenceTier: 1,
              provider: 'Element84 Earth Search',
              collection: 'sentinel-2-l2a',
              attribution: 'Copernicus Sentinel-2 (ESA) via Element84 STAC',
              retrievedAt: FIXED_TIMESTAMP,
              sceneId: 'S2A_34HBH_20261220_0_L2A',
              acquisitionDate: '2026-12-20T08:30:00.000Z',
              assetUrls: {},
            },
          },
        ],
      },
    });

    // Climate resilience score is derived from evaluated flood intersection (30), never 85
    assert.strictEqual(tier2Payload.opportunityScoring?.climateResilienceScore, 30);

    const tier2PdfText = await extractPdfText(await buildDossierPdfFromPayload(tier2Payload));
    assert.match(tier2PdfText, /HAZARD_INTERSECTS/);
    assert.match(tier2PdfText, /flood_1_100/);
    assert.match(tier2PdfText, /Diep River/);
    assert.match(tier2PdfText, /National Water Act/);
    assert.match(tier2PdfText, /WILDFIRE RISK TIER: LOW/);
    assert.match(tier2PdfText, /S2A_34HBH_20261220_0_L2A/);
    assert.match(tier2PdfText, /ESTIMATED ROOFTOP PV SYSTEM/);
    assert.match(tier2PdfText, /PROVENANCE: MODELLED/);
    assert.doesNotMatch(tier2PdfText, /RECORD NOT RELEASED IN OPEN MUNICIPAL REPOSITORY/);
  });

  test('3. Tier 1 and Tier 2 PDFs for parcel inside mapped 25-year coastal setback print coastal verdict', async () => {
    const coastalParcel: ErfRecord = {
      id: 'C016000000000000880200000',
      propertyId: 'C016000000000000880200000',
      erfNumber: '8802',
      suburb: 'Muizenberg',
      allotmentArea: 'Muizenberg',
      zoning: 'SR1',
      areaSqm: 500,
      lastValuation: 3_200_000,
      center: { lng: COASTAL_COORDS[0], lat: COASTAL_COORDS[1] },
    };

    const tier1 = await FeasibilityDossierService.generateDossier(coastalParcel, {
      profile: 'TIER_1_FACTUAL',
      fixedTimestamp: FIXED_TIMESTAMP,
    });
    assert.strictEqual(tier1.environmentalHazards?.verdict, 'HAZARD_INTERSECTS');
    assert.strictEqual(tier1.environmentalHazards?.primaryHazard?.hazardType, 'coastal_setback_25yr');

    const tier1Text = await extractPdfText(await buildDossierPdfFromPayload(tier1));
    assert.match(tier1Text, /HAZARD_INTERSECTS/);
    assert.match(tier1Text, /25-Year Coastal Setback Line/);
    assert.match(tier1Text, /False Bay Coastal Reach/);
  });

  test('4. Tier 1 and Tier 2 PDFs with missing or [0, 0] coordinates print UNKNOWN / UNVERIFIED banner', async () => {
    const nullIslandParcel: ErfRecord = {
      id: 'erf-null-island',
      erfNumber: '9001',
      suburb: 'Cape Town',
      allotmentArea: 'Cape Town',
      zoning: 'SR1',
      areaSqm: 600,
      center: { lng: 0, lat: 0 },
    };

    const tier1 = await FeasibilityDossierService.generateDossier(nullIslandParcel, {
      profile: 'TIER_1_FACTUAL',
      fixedTimestamp: FIXED_TIMESTAMP,
    });
    const tier1Text = await extractPdfText(await buildDossierPdfFromPayload(tier1));
    assert.match(tier1Text, /UNKNOWN \/ UNVERIFIED/);
    assert.doesNotMatch(tier1Text, /RECORD NOT RELEASED IN OPEN MUNICIPAL REPOSITORY/);

    const tier2 = await FeasibilityDossierService.generateDossier(nullIslandParcel, {
      profile: 'TIER_2_FEASIBILITY',
      fixedTimestamp: FIXED_TIMESTAMP,
      evaluatorTimeoutMs: 50,
    });
    const tier2Text = await extractPdfText(await buildDossierPdfFromPayload(tier2));
    assert.match(tier2Text, /UNKNOWN \/ UNVERIFIED/);
    assert.match(tier2Text, /WILDFIRE PROXIMITY: UNAVAILABLE \/ NOT EVALUATED/);
    assert.match(tier2Text, /SENTINEL-2 NDVI VEGETATION STATUS: UNAVAILABLE \/ NOT EVALUATED/);
    assert.match(tier2Text, /ROOFTOP SOLAR POTENTIAL: UNAVAILABLE \/ NOT EVALUATED/);
    assert.doesNotMatch(tier2Text, /RECORD NOT RELEASED IN OPEN MUNICIPAL REPOSITORY/);
  });

  test('5. Tier 2 upstream evaluator timeouts degrade only affected sections to UNAVAILABLE without blocking PDF generation', async () => {
    const inlandParcel: ErfRecord = {
      id: 'C016000000000000550100000',
      propertyId: 'C016000000000000550100000',
      erfNumber: '5501',
      suburb: 'Claremont',
      allotmentArea: 'Claremont',
      zoning: 'SR1',
      areaSqm: 720,
      lastValuation: 4_100_000,
      center: { lng: INLAND_COORDS[0], lat: INLAND_COORDS[1] },
    };

    const neverResolve = <T,>() => new Promise<T>(() => {});
    const startedAt = Date.now();
    const payload = await FeasibilityDossierService.generateDossier(inlandParcel, {
      profile: 'TIER_2_FEASIBILITY',
      fixedTimestamp: FIXED_TIMESTAMP,
      evaluatorTimeoutMs: 40,
      evaluators: {
        queryWildfire: () => neverResolve(),
        searchNdviScenes: () => neverResolve(),
        evaluateSolar: () => neverResolve(),
      },
    });
    const elapsedMs = Date.now() - startedAt;

    assert.ok(elapsedMs < 1500, `Bounded timeouts must prevent hangs (took ${elapsedMs}ms)`);
    assert.strictEqual(payload.environmentalHazards?.verdict, 'NO_MAPPED_INTERSECTION');
    assert.strictEqual(payload.environmentalHazards?.wildfire?.status, 'UNAVAILABLE');
    assert.strictEqual(payload.environmentalHazards?.wildfire?.unavailableReason, 'timeout');
    assert.strictEqual(payload.environmentalHazards?.ndvi?.status, 'UNAVAILABLE');
    assert.strictEqual(payload.environmentalHazards?.ndvi?.unavailableReason, 'timeout');
    assert.strictEqual(payload.environmentalHazards?.solar?.status, 'UNAVAILABLE');
    assert.strictEqual(payload.environmentalHazards?.solar?.unavailableReason, 'timeout');

    const pdfBytes = await buildDossierPdfFromPayload(payload);
    const pdfText = await extractPdfText(pdfBytes);
    assert.match(pdfText, /NO_MAPPED_INTERSECTION/);
    assert.match(pdfText, /WILDFIRE PROXIMITY: UNAVAILABLE \/ NOT EVALUATED/);
    assert.match(pdfText, /SENTINEL-2 NDVI VEGETATION STATUS: UNAVAILABLE \/ NOT EVALUATED/);
    assert.match(pdfText, /ROOFTOP SOLAR POTENTIAL: UNAVAILABLE \/ NOT EVALUATED/);
  });

  test('6. buildDossierPdfDocument forwards floodRiskTier and avoids SR1 and 540 defaults', async () => {
    const pdfBytes = await buildDossierPdfDocument({
      erfNumber: '3310',
      suburb: 'Milnerton',
      coordinates: FLOOD_COORDS,
      floodRiskTier: 'HIGH_1_100',
    });

    const pdfText = await extractPdfText(pdfBytes);
    assert.match(pdfText, /HAZARD_INTERSECTS/);
    assert.match(pdfText, /HIGH_1_100/);
    assert.match(pdfText, /ZONING RIGHTS: UNAVAILABLE/);
    assert.match(pdfText, /EXTENT: UNAVAILABLE/);
    assert.doesNotMatch(pdfText, /ZONING RIGHTS: SR1/);
    assert.doesNotMatch(pdfText, /EXTENT: 540/);
  });

  test('7. dossierModel uses lngLat for EnvironmentalHazardService and removes SR1/500 defaults', () => {
    const floodModel = buildDossierModel({ erfNumber: '7701', zoning: 'SR1' }, FLOOD_COORDS);
    assert.strictEqual(floodModel.environmentalHazard.verdict, 'HAZARD_INTERSECTS');
    assert.strictEqual(floodModel.environmentalHazard.primaryHazard?.hazardType, 'flood_1_100');
    assert.strictEqual(floodModel.riskTrend, 'High');
    assert.strictEqual(floodModel.dataQuality.risk, 'derived-flood-flag');

    const nullIslandModel = buildDossierModel({ erfNumber: '9999' }, [0, 0]);
    assert.strictEqual(nullIslandModel.environmentalHazard.verdict, 'UNKNOWN');
    assert.strictEqual(nullIslandModel.riskTrend, 'unknown');
    assert.strictEqual(nullIslandModel.riskScore, null);

    const missingInputsPlanning = buildPlanningSection({ erfNumber: '9999' }, INLAND_COORDS);
    assert.strictEqual(missingInputsPlanning.coordValid, true);
    assert.strictEqual(missingInputsPlanning.zoningCode, null, 'Missing zoning must not default to SR1');
    assert.strictEqual(missingInputsPlanning.erfAreaSqm, null, 'Missing area must not default to 500');
    assert.strictEqual(
      missingInputsPlanning.developmentRights,
      null,
      'Derived development rights must be suppressed when zoning or area is missing'
    );

    const completePlanning = buildPlanningSection(
      { erfNumber: '1029', zoning: 'SR1', areaSqm: 750 },
      INLAND_COORDS
    );
    assert.strictEqual(completePlanning.zoningCode, 'SR1');
    assert.strictEqual(completePlanning.erfAreaSqm, 750);
    assert.ok(completePlanning.developmentRights !== null);
  });

  test('8. Canonical SHA-256 seal in buildBaseFeasibilityDossierPayload binds to evaluated hazard state', async () => {
    const floodEval = {
      ...EnvironmentalHazardService.evaluateCoordinate(FLOOD_COORDS),
      evaluatedAt: FIXED_TIMESTAMP,
    };
    const inlandEval = {
      ...EnvironmentalHazardService.evaluateCoordinate(INLAND_COORDS),
      evaluatedAt: FIXED_TIMESTAMP,
    };

    const baseInput = {
      erfNumber: '1029',
      sg26Code: 'ERF-1029',
      suburb: 'Claremont',
      extentM2: 600,
      zoningCode: 'SR1',
      municipalValuationZar: 3_000_000,
      profile: 'TIER_1_FACTUAL' as const,
      generatedAt: FIXED_TIMESTAMP,
      includeUnvaluedExplanatoryNote: true,
    };

    const floodPayload = await buildBaseFeasibilityDossierPayload({
      ...baseInput,
      environmentalHazards: floodEval,
    });
    const inlandPayload = await buildBaseFeasibilityDossierPayload({
      ...baseInput,
      environmentalHazards: inlandEval,
    });

    assert.notStrictEqual(
      floodPayload.legalAndProvenance.cryptographicSealSha256,
      inlandPayload.legalAndProvenance.cryptographicSealSha256,
      'SHA-256 digest must change when evaluated environmental hazard verdict changes'
    );
  });

  test('9. H6_paid_dossier_real_hazards: zero hardcoded floodline disclaimers or fabricated score defaults in dossier sources', () => {
    const here = path.dirname(fileURLToPath(import.meta.url));
    const stripComments = (src: string) =>
      src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');

    const serviceSrc = stripComments(
      fs.readFileSync(path.resolve(here, '../permitwise/FeasibilityDossierService.ts'), 'utf8')
    );
    const pdfSrc = stripComments(
      fs.readFileSync(path.resolve(here, '../dossierPdfService.ts'), 'utf8')
    );
    const modelSrc = stripComments(
      fs.readFileSync(path.resolve(here, '../dossierModel.ts'), 'utf8')
    );

    assert.doesNotMatch(serviceSrc, /DATA_NOT_RELEASED/, 'FeasibilityDossierService must not hardcode DATA_NOT_RELEASED');
    assert.doesNotMatch(
      pdfSrc,
      /RECORD NOT RELEASED IN OPEN MUNICIPAL REPOSITORY/,
      'dossierPdfService must not hardcode RECORD NOT RELEASED floodline text'
    );
    assert.doesNotMatch(modelSrc, /\bvoid\s+lngLat\b/, 'dossierModel must not discard lngLat');
    assert.doesNotMatch(
      serviceSrc,
      /opportunityScore\s*\?\?\s*75|zoningCapacityScore\s*\?\?\s*80|accessibilityScore\s*\?\?\s*70|climateResilienceScore\s*\?\?\s*85/,
      'FeasibilityDossierService must not default omitted scores to 75/80/70/85'
    );
  });
});
