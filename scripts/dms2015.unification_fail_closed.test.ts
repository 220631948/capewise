/**
 * ============================================================
 * FILE: scripts/dms2015.unification_fail_closed.test.ts
 * PURPOSE:
 *   Cross-surface statutory parity and fail-closed contract tests
 *   verifying that DmsScheduleRepository, ZoningEnvelopeMassingService,
 *   FeasibilityDossierService, capewiseMcpServer (compute_zoning_envelope),
 *   ConsolidationYieldService, dms2015Registry, and PlanningScreeningService
 *   share a single canonical CoCT DMS 2015 schedule and fail closed on
 *   missing/unmapped zoning codes, missing parcel area, and unknown heritage.
 *
 * RUN VIA:
 *   npx tsx --test scripts/dms2015.unification_fail_closed.test.ts
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import {
  dmsScheduleRepository,
  DMS_SCHEDULE_VERSION,
  type DmsZoneCode,
} from '../src/services/permitwise/DmsScheduleRepository.ts';
import { resolveZoneEnvelope } from '../src/services/permitwise/dms2015Registry.ts';
import {
  getDmsZoningParams,
  calculateStatutoryBulk,
  UnmappedZoningCodeError,
} from '../src/services/ZoningEnvelopeMassingService.ts';
import { FeasibilityDossierService } from '../src/services/permitwise/FeasibilityDossierService.ts';
import { ConsolidationYieldService } from '../src/services/permitwise/ConsolidationYieldService.ts';
import { PlanningScreeningService } from '../src/services/planning/PlanningScreeningService.ts';
import { createCapewiseMcpServer } from '../src/mcp/capewiseMcpServer.ts';
import type { ErfRecord } from '../src/types/spatial.ts';

const ALL_27_ZONES: DmsZoneCode[] = Object.keys(dmsScheduleRepository.getAllZones()) as DmsZoneCode[];
const UNMAPPED_MUNICIPAL_CODES = ['AG', 'TR1', 'RU', 'UT', 'RI', '', '   ', 'UNKNOWN'];
const NON_RESIDENTIAL_ZONES: DmsZoneCode[] = ['OS1', 'OS2', 'OS3', 'GI1', 'GI2', 'CO1', 'CO2'];

const SR1_SEVEN_BAND_SAMPLE_AREAS = [
  { label: '<=200m2', areaSqm: 180 },
  { label: '>200-350m2', areaSqm: 300 },
  { label: '>350-500m2', areaSqm: 450 },
  { label: '>500-650m2', areaSqm: 540 },
  { label: '>650-1000m2', areaSqm: 800 },
  { label: '>1000-2000m2', areaSqm: 1500 },
  { label: '>2000m2', areaSqm: 2500 },
] as const;

function makeSquareFeature(minLng: number, minLat: number, sizeDeg = 0.0004) {
  return {
    type: 'Feature' as const,
    properties: {},
    geometry: {
      type: 'Polygon' as const,
      coordinates: [
        [
          [minLng, minLat],
          [minLng + sizeDeg, minLat],
          [minLng + sizeDeg, minLat + sizeDeg],
          [minLng, minLat + sizeDeg],
          [minLng, minLat],
        ],
      ],
    },
  };
}

describe('DMS 2015 Cross-Surface Parity (All 27 Zones & All 7 SR1 Area Bands)', () => {
  it('matches floor factor, coverage, height, and setbacks across all 5 surfaces for all 27 zones', async () => {
    assert.strictEqual(ALL_27_ZONES.length, 27, 'Canonical DMS schedule must expose exactly 27 zones');

    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    const server = createCapewiseMcpServer();
    const client = new Client({ name: 'dms-parity-test', version: '1.0.0' }, { capabilities: {} });
    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);

    try {
      const testAreaSqm = 1000;

      for (const code of ALL_27_ZONES) {
        const repoEnv = dmsScheduleRepository.resolveEnvelope(code, testAreaSqm);
        assert.ok(repoEnv, `DmsScheduleRepository must resolve ${code}`);

        const massingParams = getDmsZoningParams(code);
        assert.ok(massingParams, `getDmsZoningParams must resolve ${code}`);
        assert.strictEqual(massingParams.code, code);
        assert.strictEqual(massingParams.dmsScheduleVersion, DMS_SCHEDULE_VERSION);

        const bulk = calculateStatutoryBulk({ parcelAreaM2: testAreaSqm, zoningCode: code });
        assert.strictEqual(bulk.floorFactor, repoEnv.floorFactor, `${code} bulk floorFactor parity`);
        assert.strictEqual(bulk.maxCoveragePercent, repoEnv.coveragePct, `${code} bulk coveragePct parity`);
        assert.strictEqual(bulk.maxPermissibleHeightMeters, repoEnv.maxHeightMeters, `${code} bulk height parity`);
        assert.strictEqual(bulk.maxPermissibleHeightRoofMeters, repoEnv.maxHeightRoofMeters, `${code} bulk roof height parity`);
        assert.strictEqual(bulk.setbacks.streetMeters, repoEnv.streetSetbackM, `${code} bulk street setback parity`);
        assert.strictEqual(bulk.setbacks.commonBoundaryMeters, repoEnv.commonSetbackM, `${code} bulk common setback parity`);
        assert.strictEqual(bulk.setbacks.rearMeters, repoEnv.rearSetbackM, `${code} bulk rear setback parity`);
        assert.strictEqual(bulk.gfaM2, repoEnv.permissibleGfaSqm, `${code} bulk GFA parity`);

        // FeasibilityDossierService parity
        const erf: ErfRecord = {
          id: `parity-${code}`,
          erfNumber: '100',
          suburb: 'Claremont',
          areaSqm: testAreaSqm,
          zoning: code,
        };
        const dossier = await FeasibilityDossierService.generateDossier(erf);
        assert.strictEqual(dossier.statutoryEnvelope.floorFactor, repoEnv.floorFactor, `${code} dossier floorFactor parity`);
        assert.strictEqual(dossier.statutoryEnvelope.maxCoveragePercent, repoEnv.coveragePct, `${code} dossier coverage parity`);
        assert.strictEqual(dossier.statutoryEnvelope.permissibleHeightM, repoEnv.maxHeightMeters, `${code} dossier height parity`);
        assert.strictEqual(dossier.statutoryEnvelope.permissibleGfaM2, repoEnv.permissibleGfaSqm, `${code} dossier GFA parity`);
        assert.strictEqual(dossier.statutoryEnvelope.streetSetbackM, repoEnv.streetSetbackM, `${code} dossier street setback parity`);
        assert.strictEqual(dossier.statutoryEnvelope.commonSetbackM, repoEnv.commonSetbackM, `${code} dossier common setback parity`);

        // MCP compute_zoning_envelope parity
        const mcpRes = await client.callTool({
          name: 'compute_zoning_envelope',
          arguments: { zoningCode: code, parcelAreaM2: testAreaSqm },
        });
        assert.ok(!mcpRes.isError, `MCP compute_zoning_envelope must succeed for ${code}`);
        const mcpPayload = JSON.parse((mcpRes.content[0] as { type: string; text: string }).text);
        const mcpEnv = mcpPayload.zoningEnvelope;
        assert.strictEqual(mcpEnv.floorFactor, repoEnv.floorFactor, `${code} MCP floorFactor parity`);
        assert.strictEqual(mcpEnv.maxCoveragePercent, repoEnv.coveragePct, `${code} MCP coverage parity`);
        assert.strictEqual(mcpEnv.maxPermissibleHeightMeters, repoEnv.maxHeightMeters, `${code} MCP height parity`);
        assert.strictEqual(mcpEnv.setbacks.streetMeters, repoEnv.streetSetbackM, `${code} MCP street setback parity`);
        assert.strictEqual(mcpEnv.setbacks.commonBoundaryMeters, repoEnv.commonSetbackM, `${code} MCP common setback parity`);
        assert.strictEqual(mcpEnv.setbacks.rearMeters, repoEnv.rearSetbackM, `${code} MCP rear setback parity`);
        assert.strictEqual(mcpEnv.gfaM2, repoEnv.permissibleGfaSqm, `${code} MCP GFA parity`);

        // PlanningScreeningService parity
        const screening = PlanningScreeningService.evaluateProposal(
          {
            id: `screen-${code}`,
            erfNumber: '100',
            suburb: 'Claremont',
            zoning: code,
            areaSqm: testAreaSqm,
            center: { lng: 18.468, lat: -33.985 },
          },
          {
            proposalType: 'new_build',
            proposedUse: 'residential',
            estimatedFloorAreaM2: repoEnv.permissibleGfaSqm + 10,
            proposedHeightM: repoEnv.maxHeightMeters + 1,
            proposedUnits: 1,
            parkingBaysProvided: 2,
          },
        );
        const farCriterion = screening.ruleEvaluations.find((c) => c.ruleId === 'MPBL-FAR-01');
        const heightCriterion = screening.ruleEvaluations.find((c) => c.ruleId === 'MPBL-HEIGHT-02');
        assert.ok(farCriterion, `${code} screening must include MPBL-FAR-01`);
        assert.ok(heightCriterion, `${code} screening must include MPBL-HEIGHT-02`);
        assert.strictEqual(
          farCriterion.status,
          'constraint_identified',
          `${code} screening FAR must flag exceedance above ${repoEnv.permissibleGfaSqm}m²`,
        );
        assert.strictEqual(
          heightCriterion.status,
          'constraint_identified',
          `${code} screening height must flag exceedance above ${repoEnv.maxHeightMeters}m`,
        );
      }
    } finally {
      await Promise.all([client.close(), server.close()]);
    }
  });

  it('matches all 7 SR1 Item 22 area bands identically across all 5 surfaces', async () => {
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    const server = createCapewiseMcpServer();
    const client = new Client({ name: 'sr1-bands-parity-test', version: '1.0.0' }, { capabilities: {} });
    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);

    try {
      for (const band of SR1_SEVEN_BAND_SAMPLE_AREAS) {
        const repoEnv = dmsScheduleRepository.resolveEnvelope('SR1', band.areaSqm);
        assert.ok(repoEnv, `SR1 repo envelope must resolve for ${band.label}`);

        const bulk = calculateStatutoryBulk({ parcelAreaM2: band.areaSqm, zoningCode: 'SR1' });
        assert.strictEqual(bulk.gfaM2, repoEnv.permissibleGfaSqm, `SR1 ${band.label} bulk GFA parity`);
        assert.strictEqual(bulk.floorFactor, repoEnv.floorFactor, `SR1 ${band.label} bulk FF parity`);
        assert.strictEqual(bulk.maxCoveragePercent, repoEnv.coveragePct, `SR1 ${band.label} bulk coverage parity`);
        assert.strictEqual(bulk.maxPermissibleHeightMeters, repoEnv.maxHeightMeters, `SR1 ${band.label} bulk height parity`);
        assert.strictEqual(bulk.setbacks.streetMeters, repoEnv.streetSetbackM, `SR1 ${band.label} bulk street setback parity`);
        assert.strictEqual(bulk.setbacks.commonBoundaryMeters, repoEnv.commonSetbackM, `SR1 ${band.label} bulk common setback parity`);
        assert.strictEqual(bulk.setbacks.rearMeters, repoEnv.rearSetbackM, `SR1 ${band.label} bulk rear setback parity`);

        const dossier = await FeasibilityDossierService.generateDossier({
          id: `sr1-${band.areaSqm}`,
          erfNumber: '1029',
          suburb: 'Claremont',
          areaSqm: band.areaSqm,
          zoning: 'SR1',
        });
        assert.strictEqual(dossier.statutoryEnvelope.permissibleGfaM2, repoEnv.permissibleGfaSqm, `SR1 ${band.label} dossier GFA parity`);
        assert.strictEqual(dossier.statutoryEnvelope.maxCoveragePercent, repoEnv.coveragePct, `SR1 ${band.label} dossier coverage parity`);
        assert.strictEqual(dossier.statutoryEnvelope.permissibleHeightM, repoEnv.maxHeightMeters, `SR1 ${band.label} dossier height parity`);
        assert.strictEqual(dossier.statutoryEnvelope.streetSetbackM, repoEnv.streetSetbackM, `SR1 ${band.label} dossier street setback parity`);
        assert.strictEqual(dossier.statutoryEnvelope.commonSetbackM, repoEnv.commonSetbackM, `SR1 ${band.label} dossier common setback parity`);

        const mcpRes = await client.callTool({
          name: 'compute_zoning_envelope',
          arguments: { zoningCode: 'SR1', parcelAreaM2: band.areaSqm },
        });
        assert.ok(!mcpRes.isError, `MCP must succeed for SR1 ${band.label}`);
        const mcpEnv = JSON.parse((mcpRes.content[0] as { type: string; text: string }).text).zoningEnvelope;
        assert.strictEqual(mcpEnv.gfaM2, repoEnv.permissibleGfaSqm, `SR1 ${band.label} MCP GFA parity`);
        assert.strictEqual(mcpEnv.floorFactor, repoEnv.floorFactor, `SR1 ${band.label} MCP FF parity`);
        assert.strictEqual(mcpEnv.maxCoveragePercent, repoEnv.coveragePct, `SR1 ${band.label} MCP coverage parity`);
        assert.strictEqual(mcpEnv.setbacks.streetMeters, repoEnv.streetSetbackM, `SR1 ${band.label} MCP street setback parity`);
        assert.strictEqual(mcpEnv.setbacks.commonBoundaryMeters, repoEnv.commonSetbackM, `SR1 ${band.label} MCP common setback parity`);

        const screening = PlanningScreeningService.evaluateProposal(
          {
            id: `screen-sr1-${band.areaSqm}`,
            erfNumber: '1029',
            suburb: 'Claremont',
            zoning: 'SR1',
            areaSqm: band.areaSqm,
            center: { lng: 18.468, lat: -33.985 },
          },
          {
            proposalType: 'new_build',
            proposedUse: 'residential',
            estimatedFloorAreaM2: repoEnv.permissibleGfaSqm,
            proposedHeightM: repoEnv.maxHeightMeters,
            proposedUnits: 1,
            parkingBaysProvided: 2,
          },
        );
        const farCriterion = screening.ruleEvaluations.find((c) => c.ruleId === 'MPBL-FAR-01');
        assert.strictEqual(farCriterion?.status, 'clear', `SR1 ${band.label} exact GFA cap must be clear`);
      }
    } finally {
      await Promise.all([client.close(), server.close()]);
    }
  });
});

describe('Fail-Closed Unmapped Zoning Contracts (AG, TR1, RU, UT, RI, missing)', () => {
  it('resolveZoneEnvelope and getDmsZoningParams return null and calculateStatutoryBulk throws UnmappedZoningCodeError', () => {
    for (const code of UNMAPPED_MUNICIPAL_CODES) {
      assert.strictEqual(
        resolveZoneEnvelope(code, 500),
        null,
        `resolveZoneEnvelope must return null for "${code}"`,
      );
      assert.strictEqual(
        getDmsZoningParams(code),
        null,
        `getDmsZoningParams must return null for "${code}"`,
      );
      assert.throws(
        () => calculateStatutoryBulk({ parcelAreaM2: 500, zoningCode: code }),
        (err: unknown) => err instanceof UnmappedZoningCodeError && err.code === 'unmapped-zoning-code',
        `calculateStatutoryBulk must throw UnmappedZoningCodeError for "${code}"`,
      );
    }
  });

  it('MCP compute_zoning_envelope fails closed for unmapped zoning codes', async () => {
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    const server = createCapewiseMcpServer();
    const client = new Client({ name: 'mcp-fail-closed-test', version: '1.0.0' }, { capabilities: {} });
    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);

    try {
      for (const code of ['AG', 'TR1', 'RU', 'UT', 'RI']) {
        let failedClosed = false;
        try {
          const res = await client.callTool({
            name: 'compute_zoning_envelope',
            arguments: { zoningCode: code, parcelAreaM2: 500 },
          });
          if (res.isError) {
            failedClosed = true;
          }
        } catch {
          failedClosed = true;
        }
        assert.ok(failedClosed, `MCP compute_zoning_envelope must fail closed for unmapped zone ${code}`);
      }
    } finally {
      await Promise.all([client.close(), server.close()]);
    }
  });

  it('ConsolidationYieldService.evaluateYield fails closed with UNMAPPED_ZONING_CODE and no synthetic FF=1.0 envelope', () => {
    for (const code of ['AG', 'TR1', 'RU', 'UT', 'RI', '']) {
      const result = ConsolidationYieldService.evaluateYield({
        parcels: [
          {
            sg26: `C01600000000010100000`,
            erfNumber: '101',
            areaSqm: 500,
            zoningCode: code,
            geometry: makeSquareFeature(18.46, -33.98),
          },
          {
            sg26: `C01600000000010200000`,
            erfNumber: '102',
            areaSqm: 500,
            zoningCode: 'SR1',
            geometry: makeSquareFeature(18.4604, -33.98),
          },
        ],
      });

      assert.strictEqual(result.ok, false, `ConsolidationYieldService must return ok: false for "${code}"`);
      assert.strictEqual(result.code, 'UNMAPPED_ZONING_CODE', `Error code must be UNMAPPED_ZONING_CODE for "${code}"`);
      assert.strictEqual(result.baseline.totalPermissibleGfaSqm, 0, 'Must not fabricate baseline floor space');
      assert.strictEqual(result.consolidated.permissibleGfaSqm, 0, 'Must not fabricate consolidated floor space');
    }
  });
});

describe('ConsolidationYieldService Residential Dwelling Eligibility Guard', () => {
  it('returns 0 residential dwelling units for OS1, GI1, and all other non-residential zones in baseline and consolidated views', () => {
    for (const code of NON_RESIDENTIAL_ZONES) {
      const result = ConsolidationYieldService.evaluateYield({
        parcels: [
          {
            sg26: `C01600000000020100000`,
            erfNumber: '201',
            areaSqm: 2000,
            zoningCode: code,
            geometry: makeSquareFeature(18.46, -33.98),
          },
          {
            sg26: `C01600000000020200000`,
            erfNumber: '202',
            areaSqm: 2000,
            zoningCode: code,
            geometry: makeSquareFeature(18.4604, -33.98),
          },
        ],
      });

      assert.strictEqual(result.ok, true, `ConsolidationYieldService must succeed for canonical zone ${code}`);
      assert.strictEqual(
        result.baseline.totalDwellingUnits,
        0,
        `${code} baseline dwelling units must be 0`,
      );
      assert.strictEqual(
        result.consolidated.maxDwellingUnits,
        0,
        `${code} consolidated dwelling units must be 0`,
      );
      assert.strictEqual(
        result.lift.dwellingUnitLift,
        0,
        `${code} dwelling unit lift must be 0`,
      );
    }
  });
});

describe('PlanningScreeningService Fail-Closed insufficient_data Contracts', () => {
  it('emits insufficient_data and propagates to overallStatus when parcel zoning is absent or unmapped', () => {
    for (const zoning of ['', 'AG', 'TR1']) {
      const result = PlanningScreeningService.evaluateProposal(
        {
          id: `screen-unmapped-${zoning || 'empty'}`,
          erfNumber: '501',
          suburb: 'Philippi',
          zoning,
          areaSqm: 1000,
          center: { lng: 18.55, lat: -34.01 },
        },
        {
          proposalType: 'new_build',
          proposedUse: 'residential',
          estimatedFloorAreaM2: 300,
          proposedHeightM: 8,
          proposedUnits: 1,
          parkingBaysProvided: 2,
        },
      );

      const far = result.ruleEvaluations.find((c) => c.ruleId === 'MPBL-FAR-01');
      const height = result.ruleEvaluations.find((c) => c.ruleId === 'MPBL-HEIGHT-02');
      const park = result.ruleEvaluations.find((c) => c.ruleId === 'MPBL-PARK-03');
      assert.strictEqual(far?.status, 'insufficient_data', `FAR must be insufficient_data for zoning="${zoning}"`);
      assert.strictEqual(height?.status, 'insufficient_data', `HEIGHT must be insufficient_data for zoning="${zoning}"`);
      assert.strictEqual(park?.status, 'insufficient_data', `PARK must be insufficient_data for zoning="${zoning}"`);
      assert.strictEqual(
        result.overallStatus,
        'insufficient_data',
        `overallStatus must propagate insufficient_data when zoning="${zoning}"`,
      );
    }
  });

  it('emits insufficient_data for MPBL-FAR-01 and propagates to overallStatus when parcel area is absent', () => {
    const result = PlanningScreeningService.evaluateProposal(
      {
        id: 'screen-no-area',
        erfNumber: '502',
        suburb: 'Claremont',
        zoning: 'SR1',
        areaSqm: undefined,
        center: { lng: 18.468, lat: -33.985 },
      },
      {
        proposalType: 'new_build',
        proposedUse: 'residential',
        estimatedFloorAreaM2: 200,
        proposedHeightM: 6,
        proposedUnits: 1,
        parkingBaysProvided: 2,
      },
    );

    const far = result.ruleEvaluations.find((c) => c.ruleId === 'MPBL-FAR-01');
    assert.strictEqual(far?.status, 'insufficient_data', 'FAR must be insufficient_data when parcel area is missing');
    assert.strictEqual(result.overallStatus, 'insufficient_data', 'overallStatus must propagate insufficient_data when area is missing');
  });

  it('maps UNKNOWN_COVERAGE heritage verdict (null coordinates) to insufficient_data and propagates to overallStatus', () => {
    const result = PlanningScreeningService.evaluateProposal(
      {
        id: 'screen-no-coords',
        erfNumber: '503',
        suburb: 'Claremont',
        zoning: 'SR1',
        areaSqm: 600,
        center: undefined,
      },
      {
        proposalType: 'new_build',
        proposedUse: 'residential',
        estimatedFloorAreaM2: 200,
        proposedHeightM: 6,
        proposedUnits: 1,
        parkingBaysProvided: 2,
      },
    );

    const heritage = result.ruleEvaluations.find((c) => c.ruleId === 'NHRA-HERITAGE-04');
    assert.strictEqual(
      heritage?.status,
      'insufficient_data',
      'NHRA-HERITAGE-04 must emit insufficient_data when coordinates are absent (UNKNOWN_COVERAGE)',
    );
    assert.strictEqual(
      result.overallStatus,
      'insufficient_data',
      'overallStatus must propagate insufficient_data when all other checks are clear',
    );
  });
});
