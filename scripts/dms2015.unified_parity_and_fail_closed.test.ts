/**
 * ============================================================
 * FILE: scripts/dms2015.unified_parity_and_fail_closed.test.ts
 * PURPOSE:
 *   Cross-surface parity and fail-closed verification suite for the unified
 *   CoCT DMS 2015 zoning engine backed by DmsScheduleRepository.
 *
 *   Verifies:
 *   1. Identical statutory limits across all 27 canonical DMS zones and all 7
 *      SR1 Item 22 area bands across DmsScheduleRepository,
 *      ZoningEnvelopeMassingService, FeasibilityDossierService,
 *      capewiseMcpServer (compute_zoning_envelope), and PlanningScreeningService.
 *   2. Fail-closed behavior on missing and unmapped zoning codes (AG, TR1, RU,
 *      UT, RI) across resolveZoneEnvelope, ConsolidationYieldService,
 *      ZoningEnvelopeMassingService, and MCP compute_zoning_envelope.
 *   3. Zero residential dwelling units for non-residential zones (OS1, GI1, etc.)
 *      in ConsolidationYieldService baseline and consolidated views.
 *   4. PlanningScreeningService.evaluateProposal emits `insufficient_data` (and
 *      propagates it to `overallStatus`) when zoning is absent/unmapped, parcel
 *      area is absent, or coordinates are null (UNKNOWN_COVERAGE).
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';

import {
  dmsScheduleRepository,
  DMS_SCHEDULE_VERSION,
} from '../src/services/permitwise/DmsScheduleRepository.ts';
import { resolveZoneEnvelope } from '../src/services/permitwise/dms2015Registry.ts';
import { ConsolidationYieldService } from '../src/services/permitwise/ConsolidationYieldService.ts';
import { FeasibilityDossierService } from '../src/services/permitwise/FeasibilityDossierService.ts';
import { PlanningScreeningService } from '../src/services/planning/PlanningScreeningService.ts';
import {
  calculateStatutoryBulk,
  getDmsZoningParams,
  UnmappedZoningCodeError,
} from '../src/services/ZoningEnvelopeMassingService.ts';
import { createCapewiseMcpServer } from '../src/mcp/capewiseMcpServer.ts';

const UNMAPPED_CODES = ['', '   ', 'AG', 'TR1', 'RU', 'UT', 'RI', 'UNKNOWN_ZONE'];

const SR1_REPRESENTATIVE_AREAS = [
  { label: '<= 200 m²', areaM2: 180 },
  { label: '201-350 m²', areaM2: 300 },
  { label: '351-650 m²', areaM2: 540 },
  { label: '651-1000 m²', areaM2: 800 },
  { label: '1001-1500 m²', areaM2: 1200 },
  { label: '1501-2000 m²', areaM2: 1800 },
  { label: '> 2000 m²', areaM2: 2400 },
];

describe('CoCT DMS 2015 Unified Cross-Surface Parity', () => {
  it('1. All 27 canonical DMS zones agree identically across Repository, Massing, Dossier, MCP, and Screening', async () => {
    const server = createCapewiseMcpServer();
    const client = new Client({ name: 'parity-test', version: '1.0.0' }, { capabilities: {} });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);

    try {
      const allZones = Object.values(dmsScheduleRepository.getAllZones());
      assert.equal(allZones.length, 27, 'Canonical schedule must have 27 zones');
      const testAreaM2 = 1000;

      for (const zone of allZones) {
        const repoEnv = dmsScheduleRepository.resolveEnvelope(zone.code, testAreaM2);
        assert.ok(repoEnv, `Repository must resolve ${zone.code}`);

        const massingParams = getDmsZoningParams(zone.code);
        assert.ok(massingParams, `getDmsZoningParams must resolve ${zone.code}`);
        assert.equal(massingParams.code, zone.code);
        assert.equal(massingParams.scheduleVersion, DMS_SCHEDULE_VERSION);

        const bulk = calculateStatutoryBulk({ parcelAreaM2: testAreaM2, zoningCode: zone.code });
        assert.equal(bulk.floorFactor, repoEnv.floorFactor, `${zone.code}: massing floorFactor mismatch`);
        assert.equal(bulk.gfaM2, repoEnv.permissibleGfaSqm, `${zone.code}: massing GFA mismatch`);
        assert.equal(bulk.maxCoveragePercent, repoEnv.coveragePct, `${zone.code}: massing coverage mismatch`);
        assert.equal(bulk.maxPermissibleHeightMeters, repoEnv.maxHeightMeters, `${zone.code}: massing height mismatch`);
        assert.equal(bulk.maxPermissibleHeightRoofMeters, repoEnv.maxHeightRoofMeters, `${zone.code}: massing roof height mismatch`);
        assert.equal(bulk.setbacks.streetMeters, repoEnv.streetSetbackM, `${zone.code}: massing street setback mismatch`);
        assert.equal(bulk.setbacks.commonBoundaryMeters, repoEnv.commonSetbackM, `${zone.code}: massing common setback mismatch`);

        const dossier = await FeasibilityDossierService.generateDossier(
          {
            id: `parity-${zone.code}`,
            erfNumber: '1001',
            suburb: 'Claremont',
            municipality: 'City of Cape Town',
            areaSqm: testAreaM2,
            zoning: zone.code,
          } as any,
          { profile: 'TIER_2_FEASIBILITY', fixedTimestamp: '2026-12-30T00:00:00.000Z' }
        );
        assert.ok(dossier.statutoryEnvelope, `${zone.code}: dossier must include statutoryEnvelope`);
        assert.equal(dossier.statutoryEnvelope.floorFactor, repoEnv.floorFactor, `${zone.code}: dossier floorFactor mismatch`);
        assert.equal(dossier.statutoryEnvelope.permissibleGfaM2, repoEnv.permissibleGfaSqm, `${zone.code}: dossier GFA mismatch`);
        assert.equal(dossier.statutoryEnvelope.maxCoveragePercent, repoEnv.coveragePct, `${zone.code}: dossier coverage mismatch`);
        assert.equal(dossier.statutoryEnvelope.permissibleHeightM, repoEnv.maxHeightMeters, `${zone.code}: dossier height mismatch`);
        assert.equal(dossier.statutoryEnvelope.streetSetbackM, repoEnv.streetSetbackM, `${zone.code}: dossier street setback mismatch`);
        assert.equal(dossier.statutoryEnvelope.commonSetbackM, repoEnv.commonSetbackM, `${zone.code}: dossier common setback mismatch`);

        const mcpRes = await client.callTool({
          name: 'compute_zoning_envelope',
          arguments: { zoningCode: zone.code, parcelAreaM2: testAreaM2 },
        });
        assert.equal(mcpRes.isError, undefined, `${zone.code}: MCP compute_zoning_envelope must succeed`);
        const mcpParsed = JSON.parse((mcpRes.content as Array<{ text: string }>)[0].text);
        const mcpEnv = mcpParsed.zoningEnvelope;
        assert.equal(mcpEnv.floorFactor, repoEnv.floorFactor, `${zone.code}: MCP floorFactor mismatch`);
        assert.equal(mcpEnv.gfaM2, repoEnv.permissibleGfaSqm, `${zone.code}: MCP GFA mismatch`);
        assert.equal(mcpEnv.maxCoveragePercent, repoEnv.coveragePct, `${zone.code}: MCP coverage mismatch`);
        assert.equal(mcpEnv.maxPermissibleHeightMeters, repoEnv.maxHeightMeters, `${zone.code}: MCP height mismatch`);
        assert.equal(mcpEnv.setbacks.streetMeters, repoEnv.streetSetbackM, `${zone.code}: MCP street setback mismatch`);
        assert.equal(mcpEnv.setbacks.commonBoundaryMeters, repoEnv.commonSetbackM, `${zone.code}: MCP common setback mismatch`);

        const screening = PlanningScreeningService.evaluateProposal(
          {
            id: `screen-${zone.code}`,
            erfNumber: '1001',
            suburb: 'Durbanville',
            zoning: zone.code,
            areaSqm: testAreaM2,
            center: { lng: 18.65, lat: -33.83 },
          } as any,
          {
            developmentType: 'new_build',
            estimatedFloorAreaM2: repoEnv.permissibleGfaSqm,
            estimatedHeightM: repoEnv.maxHeightMeters,
            estimatedStoreys: 2,
            unitCount: 1,
            proposedParkingBays: 4,
          } as any
        );
        const farRule = screening.ruleEvaluations.find((r) => r.ruleId === 'MPBL-FAR-01');
        const heightRule = screening.ruleEvaluations.find((r) => r.ruleId === 'MPBL-HEIGHT-02');
        assert.equal(farRule?.status, 'clear', `${zone.code}: screening FAR at exact statutory limit must be clear`);
        assert.equal(heightRule?.status, 'clear', `${zone.code}: screening height at exact statutory limit must be clear`);
      }
    } finally {
      await client.close();
      await server.close();
    }
  });

  it('2. All 7 SR1 Item 22 area bands agree identically across Repository, Massing, Dossier, MCP, and Screening', async () => {
    const server = createCapewiseMcpServer();
    const client = new Client({ name: 'sr1-bands-test', version: '1.0.0' }, { capabilities: {} });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);

    try {
      for (const band of SR1_REPRESENTATIVE_AREAS) {
        const repoEnv = dmsScheduleRepository.resolveEnvelope('SR1', band.areaM2);
        assert.ok(repoEnv, `Repository must resolve SR1 @ ${band.areaM2}m²`);

        const bulk = calculateStatutoryBulk({ parcelAreaM2: band.areaM2, zoningCode: 'SR1' });
        assert.equal(bulk.floorFactor, repoEnv.floorFactor, `SR1 ${band.label}: massing floorFactor mismatch`);
        assert.equal(bulk.gfaM2, repoEnv.permissibleGfaSqm, `SR1 ${band.label}: massing GFA mismatch`);
        assert.equal(bulk.maxCoveragePercent, repoEnv.coveragePct, `SR1 ${band.label}: massing coverage mismatch`);
        assert.equal(bulk.maxPermissibleHeightMeters, repoEnv.maxHeightMeters, `SR1 ${band.label}: massing height mismatch`);
        assert.equal(bulk.setbacks.streetMeters, repoEnv.streetSetbackM, `SR1 ${band.label}: massing street setback mismatch`);
        assert.equal(bulk.setbacks.commonBoundaryMeters, repoEnv.commonSetbackM, `SR1 ${band.label}: massing common setback mismatch`);

        const dossier = await FeasibilityDossierService.generateDossier(
          {
            id: `sr1-${band.areaM2}`,
            erfNumber: '1029',
            suburb: 'Retreat',
            municipality: 'City of Cape Town',
            areaSqm: band.areaM2,
            zoning: 'SR1',
          } as any,
          { profile: 'TIER_2_FEASIBILITY', fixedTimestamp: '2026-12-30T00:00:00.000Z' }
        );
        assert.ok(dossier.statutoryEnvelope);
        assert.equal(dossier.statutoryEnvelope.floorFactor, repoEnv.floorFactor, `SR1 ${band.label}: dossier floorFactor mismatch`);
        assert.equal(dossier.statutoryEnvelope.permissibleGfaM2, repoEnv.permissibleGfaSqm, `SR1 ${band.label}: dossier GFA mismatch`);
        assert.equal(dossier.statutoryEnvelope.maxCoveragePercent, repoEnv.coveragePct, `SR1 ${band.label}: dossier coverage mismatch`);
        assert.equal(dossier.statutoryEnvelope.streetSetbackM, repoEnv.streetSetbackM, `SR1 ${band.label}: dossier street setback mismatch`);
        assert.equal(dossier.statutoryEnvelope.commonSetbackM, repoEnv.commonSetbackM, `SR1 ${band.label}: dossier common setback mismatch`);

        const mcpRes = await client.callTool({
          name: 'compute_zoning_envelope',
          arguments: { zoningCode: 'SR1', parcelAreaM2: band.areaM2 },
        });
        const mcpEnv = JSON.parse((mcpRes.content as Array<{ text: string }>)[0].text).zoningEnvelope;
        assert.equal(mcpEnv.floorFactor, repoEnv.floorFactor, `SR1 ${band.label}: MCP floorFactor mismatch`);
        assert.equal(mcpEnv.gfaM2, repoEnv.permissibleGfaSqm, `SR1 ${band.label}: MCP GFA mismatch`);
        assert.equal(mcpEnv.maxCoveragePercent, repoEnv.coveragePct, `SR1 ${band.label}: MCP coverage mismatch`);
        assert.equal(mcpEnv.setbacks.streetMeters, repoEnv.streetSetbackM, `SR1 ${band.label}: MCP street setback mismatch`);
        assert.equal(mcpEnv.setbacks.commonBoundaryMeters, repoEnv.commonSetbackM, `SR1 ${band.label}: MCP common setback mismatch`);

        const screeningPass = PlanningScreeningService.evaluateProposal(
          {
            id: `sr1-pass-${band.areaM2}`,
            erfNumber: '1029',
            suburb: 'Durbanville',
            zoning: 'SR1',
            areaSqm: band.areaM2,
            center: { lng: 18.65, lat: -33.83 },
          } as any,
          {
            developmentType: 'new_build',
            estimatedFloorAreaM2: repoEnv.permissibleGfaSqm,
            estimatedHeightM: repoEnv.maxHeightMeters,
            estimatedStoreys: 2,
            unitCount: 1,
            proposedParkingBays: 2,
          } as any
        );
        assert.equal(
          screeningPass.ruleEvaluations.find((r) => r.ruleId === 'MPBL-FAR-01')?.status,
          'clear',
          `SR1 ${band.label}: screening FAR at exact band limit must be clear`
        );

        const screeningFail = PlanningScreeningService.evaluateProposal(
          {
            id: `sr1-fail-${band.areaM2}`,
            erfNumber: '1029',
            suburb: 'Durbanville',
            zoning: 'SR1',
            areaSqm: band.areaM2,
            center: { lng: 18.65, lat: -33.83 },
          } as any,
          {
            developmentType: 'new_build',
            estimatedFloorAreaM2: repoEnv.permissibleGfaSqm + 10,
            estimatedHeightM: repoEnv.maxHeightMeters,
            estimatedStoreys: 2,
            unitCount: 1,
            proposedParkingBays: 2,
          } as any
        );
        assert.equal(
          screeningFail.ruleEvaluations.find((r) => r.ruleId === 'MPBL-FAR-01')?.status,
          'constraint_identified',
          `SR1 ${band.label}: screening FAR above band limit must flag constraint_identified`
        );
      }
    } finally {
      await client.close();
      await server.close();
    }
  });
});

describe('Fail-Closed Zoning & Pre-Screening Contracts', () => {
  it('3. resolveZoneEnvelope returns null and ConsolidationYieldService returns ok: false for missing and unmapped codes', async () => {
    const server = createCapewiseMcpServer();
    const client = new Client({ name: 'fail-closed-test', version: '1.0.0' }, { capabilities: {} });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);

    try {
      for (const code of UNMAPPED_CODES) {
        assert.equal(
          resolveZoneEnvelope(code, 600),
          null,
          `resolveZoneEnvelope(${JSON.stringify(code)}) must return null`
        );
        assert.equal(
          getDmsZoningParams(code),
          null,
          `getDmsZoningParams(${JSON.stringify(code)}) must return null`
        );
        assert.throws(
          () => calculateStatutoryBulk({ parcelAreaM2: 600, zoningCode: code }),
          UnmappedZoningCodeError,
          `calculateStatutoryBulk(${JSON.stringify(code)}) must throw UnmappedZoningCodeError`
        );

        const yieldRes = ConsolidationYieldService.evaluateYield({
          parcels: [
            { id: 'p1', erfNumber: '101', areaSqm: 600, zoningCode: code },
            { id: 'p2', erfNumber: '102', areaSqm: 600, zoningCode: 'SR1' },
          ],
        });
        assert.equal(yieldRes.ok, false, `ConsolidationYieldService must fail closed for ${JSON.stringify(code)}`);
        assert.ok(
          yieldRes.code === 'MISSING_ZONING_CODE' || yieldRes.code === 'UNMAPPED_ZONING_CODE',
          `Expected MISSING_ZONING_CODE or UNMAPPED_ZONING_CODE for ${JSON.stringify(code)}, got ${yieldRes.code}`
        );

        if (code.trim().length > 0) {
          const mcpRes = await client.callTool({
            name: 'compute_zoning_envelope',
            arguments: { zoningCode: code, parcelAreaM2: 600 },
          });
          assert.equal(mcpRes.isError, true, `MCP compute_zoning_envelope must return isError: true for ${code}`);
        }
      }
    } finally {
      await client.close();
      await server.close();
    }
  });

  it('4. ConsolidationYieldService returns 0 residential dwelling units for OS1 and GI1 in baseline and consolidated views', () => {
    for (const nonResCode of ['OS1', 'OS2', 'OS3', 'GI1', 'GI2', 'CO1', 'CO2']) {
      const res = ConsolidationYieldService.evaluateYield({
        parcels: [
          { id: 'nr1', erfNumber: '501', areaSqm: 2000, zoningCode: nonResCode },
          { id: 'nr2', erfNumber: '502', areaSqm: 2000, zoningCode: nonResCode },
        ],
      });
      assert.equal(res.ok, true, `${nonResCode} is a canonical DMS zone and must succeed`);
      assert.equal(
        res.baseline.totalDwellingUnits,
        0,
        `${nonResCode}: baseline totalDwellingUnits must be 0`
      );
      assert.equal(
        res.consolidated.maxDwellingUnits,
        0,
        `${nonResCode}: consolidated maxDwellingUnits must be 0`
      );
    }
  });

  it('5. PlanningScreeningService emits insufficient_data (and propagates overallStatus) for absent/unmapped zoning, absent area, or null coordinates', () => {
    const baseProposal = {
      developmentType: 'new_build',
      estimatedFloorAreaM2: 200,
      estimatedHeightM: 6,
      estimatedStoreys: 2,
      unitCount: 1,
      proposedParkingBays: 2,
    } as any;

    // 5a. Missing zoning
    const missingZoning = PlanningScreeningService.evaluateProposal(
      {
        id: 'p-missing-z',
        erfNumber: '2001',
        suburb: 'Durbanville',
        zoning: '',
        areaSqm: 600,
        center: { lng: 18.65, lat: -33.83 },
      } as any,
      baseProposal
    );
    assert.equal(missingZoning.ruleEvaluations.find((r) => r.ruleId === 'MPBL-FAR-01')?.status, 'insufficient_data');
    assert.equal(missingZoning.ruleEvaluations.find((r) => r.ruleId === 'MPBL-HEIGHT-02')?.status, 'insufficient_data');
    assert.equal(missingZoning.ruleEvaluations.find((r) => r.ruleId === 'MPBL-PARK-03')?.status, 'insufficient_data');
    assert.equal(missingZoning.overallStatus, 'insufficient_data');

    // 5b. Unmapped zoning (AG)
    const unmappedZoning = PlanningScreeningService.evaluateProposal(
      {
        id: 'p-unmapped-z',
        erfNumber: '2002',
        suburb: 'Philippi',
        zoning: 'AG',
        areaSqm: 5000,
        center: { lng: 18.55, lat: -34.01 },
      } as any,
      baseProposal
    );
    assert.equal(unmappedZoning.ruleEvaluations.find((r) => r.ruleId === 'MPBL-FAR-01')?.status, 'insufficient_data');
    assert.equal(unmappedZoning.ruleEvaluations.find((r) => r.ruleId === 'MPBL-HEIGHT-02')?.status, 'insufficient_data');
    assert.equal(unmappedZoning.ruleEvaluations.find((r) => r.ruleId === 'MPBL-PARK-03')?.status, 'insufficient_data');
    assert.equal(unmappedZoning.overallStatus, 'insufficient_data');

    // 5c. Missing parcel area
    const missingArea = PlanningScreeningService.evaluateProposal(
      {
        id: 'p-missing-area',
        erfNumber: '2003',
        suburb: 'Durbanville',
        zoning: 'SR1',
        areaSqm: undefined,
        center: { lng: 18.65, lat: -33.83 },
      } as any,
      baseProposal
    );
    assert.equal(missingArea.ruleEvaluations.find((r) => r.ruleId === 'MPBL-FAR-01')?.status, 'insufficient_data');
    assert.equal(missingArea.overallStatus, 'insufficient_data');

    // 5d. Null coordinates -> UNKNOWN_COVERAGE heritage -> insufficient_data
    const nullCoords = PlanningScreeningService.evaluateProposal(
      {
        id: 'p-null-coords',
        erfNumber: '2004',
        suburb: 'Durbanville',
        zoning: 'SR1',
        areaSqm: 600,
        center: undefined,
      } as any,
      baseProposal
    );
    assert.equal(nullCoords.ruleEvaluations.find((r) => r.ruleId === 'NHRA-HERITAGE-04')?.status, 'insufficient_data');
    assert.equal(nullCoords.overallStatus, 'insufficient_data');
  });
});
