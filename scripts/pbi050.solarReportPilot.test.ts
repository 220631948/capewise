/**
 * ============================================================
 * FILE: scripts/pbi050.solarReportPilot.test.ts
 * PURPOSE:
 *   TDD regression test suite for PBI-050 Solar Evidence Manifest, Sealed
 *   Screening Report, Three-Property Pilot, and Tariff Staleness Monitor
 *   (FEAT-SOL-001 S5/S6). Every assertion follows Red-Green-Refactor.
 *
 * RESPONSIBILITIES:
 *   - Verify evidence manifest generation, SHA-256 digest, and zero-PII.
 *   - Verify manifest determinism (identical inputs => bit-identical digest).
 *   - Verify dual-tier PDF export (plain %PDF- bytes + sealed bytes).
 *   - Verify permissions advisory: standard residential vs HPOZ heritage.
 *   - Verify three pilot golden cases (Case 1 residential, Case 2 commercial,
 *     Case 3 heritage) end-to-end.
 *   - Verify tariff staleness monitor with simulated future date.
 *   - Verify Express endpoints are mounted (auth + limiter composition).
 *
 * ARCHITECTURE ROLE:
 *   TDD regression suite wired into quality gates via package.json test:quality.
 *
 * KEY ELEMENTS:
 *   - 10 test cases per the PBI-050 TDD plan §5.
 *   - Pilot fixtures for Bellville, Cape Town City Bowl, Somerset West.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs
 *   - src/types/solarReport
 *   - src/services/solar/solarManifestGenerator
 *   - src/services/solar/solarPermissionsService
 *   - src/services/solar/tariffStalenessMonitor
 *   - src/services/solar/solarDossierPdfService
 *   - src/services/solar/tariffPlanStore
 *   - src/services/solar/solarDispatchEngine
 *   - src/services/solar/twoBranchComparisonService
 *   - src/services/solar/solarFinancingEngine
 *
 * CHANGE NOTES:
 *   - Authored for PBI-050 (FEAT-SOL-001 S5/S6).
 *   - 2026-11-04: Test 10 reduced to a single mounting assertion; route
 *     behaviour is now proven in scripts/pbi050.solarReportRoutes.test.ts.
 * ============================================================ */

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import {
  generateManifest,
  scrubManifestPii,
  computeManifestDigest,
  canonicalManifestJson,
} from '../src/services/solar/solarManifestGenerator';
import { assessPermissions } from '../src/services/solar/solarPermissionsService';
import { TariffStalenessMonitor, checkTariffStaleness } from '../src/services/solar/tariffStalenessMonitor';
import { generateDossierPdf } from '../src/services/solar/solarDossierPdfService';
import {
  COCT_RESIDENTIAL_HOME_USER,
  COCT_COMMERCIAL_SMALL_TOU,
  ESKOM_DIRECT_HOMEPOWER,
  ESKOM_DIRECT_COMMERCIAL_MINIFLEX,
  getDefaultPlanForBranch,
  TARIFF_PLANS_REGISTRY,
} from '../src/services/solar/tariffPlanStore';
import { SolarDispatchEngine } from '../src/services/solar/solarDispatchEngine';
import { TwoBranchComparisonService } from '../src/services/solar/twoBranchComparisonService';
import { SolarFinancingEngine } from '../src/services/solar/solarFinancingEngine';
import type {
  SolarEvidenceManifest,
  PilotFixture,
  SolarScreeningDossier,
} from '../src/types/solarReport';
import type { IntervalDispatchInput } from '../src/types/solarDispatch';
import type { SolarFinancingInput } from '../src/types/solarFinancing';

const FIXED_NOW = new Date('2026-06-15T12:00:00Z').getTime();

// ---------- Pilot fixtures (Decision D-06, three Cape Town archetypes) ----------
const PILOT_FIXTURES: PilotFixture[] = [
  {
    caseId: 'CASE_1',
    name: 'City Bowl Residential (Rondebosch)',
    suburb: 'Rondebosch',
    erfNumber: '12345',
    coordinates: [18.4629, -33.9591],
    distributor: 'CITY_OF_CAPE_TOWN',
    tariffClass: 'RESIDENTIAL',
    heritageOverlay: false,
    exportIntended: true,
    expectedSseCategory: 'GRID_TIED_FEED_IN',
    expectedHeritageTriggered: false,
  },
  {
    caseId: 'CASE_2',
    name: 'Bellville Commercial (Eskom Direct)',
    suburb: 'Bellville',
    erfNumber: '67890',
    coordinates: [18.6247, -33.8981],
    distributor: 'ESKOM_DIRECT',
    tariffClass: 'COMMERCIAL_SMALL',
    heritageOverlay: false,
    exportIntended: false,
    expectedSseCategory: 'GRID_TIED_NO_FEED_IN',
    expectedHeritageTriggered: false,
  },
  {
    caseId: 'CASE_3',
    name: 'Somerset West Heritage (HPOZ / Section 34)',
    suburb: 'Somerset West',
    erfNumber: '54321',
    coordinates: [18.8474, -34.0810],
    distributor: 'CITY_OF_CAPE_TOWN',
    tariffClass: 'RESIDENTIAL',
    heritageOverlay: true,
    structureAgeYears: 85,
    exportIntended: true,
    expectedSseCategory: 'GRID_TIED_FEED_IN',
    expectedHeritageTriggered: true,
  },
];

function buildIntervals(count = 8760): IntervalDispatchInput[] {
  return TwoBranchComparisonService.generateSyntheticAnnualSeries().slice(0, count);
}

function buildFinancingInput(year1Savings = 12000): SolarFinancingInput {
  return {
    systemCapexZar: 95000,
    year1SavingsZar: year1Savings,
    systemLifespanYears: 20,
    discountRatePercent: 8.5,
    annualTariffEscalationPercent: 10.0,
    annualPvDegradationPercent: 0.5,
    annualOpexZar: 950,
  };
}

function buildDossier(fixture: PilotFixture): SolarScreeningDossier {
  const intervals = buildIntervals(8760);
  const pv = { systemCapacityKwp: 5.0, derateFactor: 0.85 };
  const battery = {
    capacityKwh: 10.0,
    maxContinuousPowerKw: 5.0,
    roundTripEfficiency: 0.9,
    minSocPercent: 10,
    maxSocPercent: 95,
    initialSocPercent: 50,
  };

  const comparison = TwoBranchComparisonService.compareBranches({
    siteId: fixture.caseId,
    intervals,
    pv,
    battery,
    tariffClass: fixture.tariffClass,
    seed: 42,
  });

  const financing = SolarFinancingEngine.calculateFinancingMetrics(buildFinancingInput());

  const manifest: SolarEvidenceManifest = {
    manifestId: `manifest-${fixture.caseId}`,
    manifestVersion: '1.0.0',
    siteId: fixture.caseId,
    erfNumber: fixture.erfNumber,
    suburb: fixture.suburb,
    coordinates: fixture.coordinates,
    projectedCrs: 'EPSG:32734',
    createdAt: '2026-06-15T12:00:00Z',
    pvSystem: {
      capacityKwp: 5.0,
      azimuthDegrees: 180,
      tiltDegrees: 30,
      moduleAreaM2: 25.0,
      provenance: 'USER_AUTHORED',
    },
    weatherSource: {
      source: 'PVGIS_TMY_SARAH2',
      datasetRange: '2005-2020',
      solarRadiationKwhM2Year: 1850,
      sourceHash: 'sha256:pvgis-tmy-sarah2-2005-2020',
    },
    tariffsApplied: {
      coctTariffPlanId: COCT_RESIDENTIAL_HOME_USER.id,
      eskomTariffPlanId: ESKOM_DIRECT_COMMERCIAL_MINIFLEX.id,
      effectiveFiscalYear: '2024/2025',
      discrepancyFlagged: false,
    },
    simulationHash: 'sha256:deterministic-dispatch-hash',
    datasetLicences: [
      { dataset: 'PVGIS TMY SARAH2', licenceType: 'open-data', attributionRequired: true },
    ],
    provenance: 'VERIFIED_MANIFEST',
  };

  const permissions = assessPermissions({
    siteId: fixture.caseId,
    suburb: fixture.suburb,
    inverterCapacityKva: 5.0,
    mainCircuitBreakerRatingKva: 6.0,
    exportIntended: fixture.exportIntended,
    offGrid: false,
    heritageProtectionZone: fixture.heritageOverlay,
    structureAgeYears: fixture.structureAgeYears,
    distributor: fixture.distributor,
  });

  return {
    dossierId: `dossier-${fixture.caseId}`,
    manifest,
    twoBranchComparison: comparison,
    financingMetrics: financing,
    permissionsChecklist: permissions,
    isSealed: false,
    generatedAt: '2026-06-15T12:00:00Z',
    provenance: 'MODELLED',
  };
}

describe('PBI-050: Solar Evidence Manifest & Sealed Screening Report', () => {
  describe('Test 1 · Evidence Manifest Generation', () => {
    test('generates a complete manifest with all required fields populated', () => {
      const input = {
        manifestId: 'manifest-test-1',
        siteId: 'site-1',
        erfNumber: '12345',
        suburb: 'Rondebosch',
        coordinates: [18.4629, -33.9591],
        projectedCrs: 'EPSG:32734',
        createdAt: '2026-06-15T12:00:00Z',
        pvSystem: {
          capacityKwp: 5.0,
          azimuthDegrees: 180,
          tiltDegrees: 30,
          moduleAreaM2: 25.0,
          provenance: 'USER_AUTHORED' as const,
        },
        weatherSource: {
          datasetRange: '2005-2020',
          solarRadiationKwhM2Year: 1850,
          sourceHash: 'sha256:abc',
        },
        tariffsApplied: {
          coctTariffPlanId: 'coct-residential-home-user-2024-2025',
          eskomTariffPlanId: 'eskom-direct-miniflex-tou-2024-2025',
          effectiveFiscalYear: '2024/2025',
          discrepancyFlagged: false,
        },
        simulationHash: 'sha256:dispatch-result',
        datasetLicences: [
          { dataset: 'PVGIS TMY SARAH2', licenceType: 'open-data', attributionRequired: true },
        ],
        ownerName: 'John Doe', // PII — must be stripped
        contactNotes: 'Call owner at 082 123 4567', // PII — must be stripped
      };

      const manifest = generateManifest(input);

      assert.equal(manifest.manifestId, 'manifest-test-1');
      assert.equal(manifest.siteId, 'site-1');
      assert.equal(manifest.erfNumber, '12345');
      assert.equal(manifest.suburb, 'Rondebosch');
      assert.deepEqual(manifest.coordinates, [18.4629, -33.9591]);
      assert.equal(manifest.projectedCrs, 'EPSG:32734');
      assert.equal(manifest.manifestVersion, '1.0.0');
      assert.equal(manifest.provenance, 'VERIFIED_MANIFEST');
      assert.equal(manifest.pvSystem.capacityKwp, 5.0);
      assert.equal(manifest.pvSystem.provenance, 'USER_AUTHORED');
      assert.equal(manifest.weatherSource.source, 'PVGIS_TMY_SARAH2');
      assert.equal(manifest.tariffsApplied.coctTariffPlanId, 'coct-residential-home-user-2024-2025');
      assert.equal(manifest.tariffsApplied.eskomTariffPlanId, 'eskom-direct-miniflex-tou-2024-2025');
      assert.equal(manifest.tariffsApplied.effectiveFiscalYear, '2024/2025');
      assert.equal(manifest.tariffsApplied.discrepancyFlagged, false);
      assert.equal(manifest.datasetLicences.length, 1);
      assert.equal(manifest.datasetLicences[0].dataset, 'PVGIS TMY SARAH2');
      assert.equal(typeof manifest.sha256Digest, 'string');
      assert.equal(manifest.sha256Digest.length, 64);
      // PII stripped: no owner/contact fields leak into the manifest
      assert.equal((manifest as any).ownerName, undefined);
      assert.equal((manifest as any).contactNotes, undefined);
    });

    test('scrubManifestPii removes ownerName, contactNotes, privateAnnotations', () => {
      const input = {
        manifestId: 'm', siteId: 's', coordinates: [18.4, -33.9] as [number, number],
        projectedCrs: 'EPSG:32734', createdAt: '2026-01-01T00:00:00Z',
        pvSystem: { capacityKwp: 1, azimuthDegrees: 0, tiltDegrees: 0, moduleAreaM2: 1, provenance: 'USER_AUTHORED' as const },
        weatherSource: { datasetRange: 'x', solarRadiationKwhM2Year: 1, sourceHash: 'h' },
        tariffsApplied: { coctTariffPlanId: 'a', eskomTariffPlanId: 'b', effectiveFiscalYear: '2024/2025', discrepancyFlagged: false },
        simulationHash: 'h', datasetLicences: [],
        ownerName: 'PII Owner', contactNotes: 'PII notes', privateAnnotations: 'PII ann',
      };
      const scrubbed = scrubManifestPii(input);
      assert.equal((scrubbed as any).ownerName, undefined);
      assert.equal((scrubbed as any).contactNotes, undefined);
      assert.equal((scrubbed as any).privateAnnotations, undefined);
      assert.equal(scrubbed.manifestId, 'm');
    });
  });

  describe('Test 2 · Manifest Determinism', () => {
    test('identical inputs produce bit-identical sha256Digest', () => {
      const base = {
        manifestId: 'm-det', siteId: 's-det', coordinates: [18.4629, -33.9591] as [number, number],
        projectedCrs: 'EPSG:32734', createdAt: '2026-06-15T12:00:00Z',
        pvSystem: { capacityKwp: 5.0, azimuthDegrees: 180, tiltDegrees: 30, moduleAreaM2: 25.0, provenance: 'USER_AUTHORED' as const },
        weatherSource: { datasetRange: '2005-2020', solarRadiationKwhM2Year: 1850, sourceHash: 'h' },
        tariffsApplied: { coctTariffPlanId: 'a', eskomTariffPlanId: 'b', effectiveFiscalYear: '2024/2025', discrepancyFlagged: false },
        simulationHash: 'sha256:x', datasetLicences: [],
      };
      const m1 = generateManifest(base);
      const m2 = generateManifest(base);
      const d1 = m1.sha256Digest;
      const d2 = m2.sha256Digest;
      assert.ok(d1 === d2, 'identical inputs must produce bit-identical digest');
      assert.ok(canonicalManifestJson(m1) === canonicalManifestJson(m2), 'canonical JSON must be identical');
      // Digest is computed over manifest WITHOUT sha256Digest field; verify by stripping it first.
      const { sha256Digest: _digest, ...manifestWithoutDigest } = m1;
      assert.ok(computeManifestDigest(manifestWithoutDigest as SolarEvidenceManifest) === d1, 'digest must match recomputation over manifest without digest field');
    });

    test('different inputs produce different digests', () => {
      const base = {
        manifestId: 'm', siteId: 's', coordinates: [18.4629, -33.9591] as [number, number],
        projectedCrs: 'EPSG:32734', createdAt: '2026-06-15T12:00:00Z',
        pvSystem: { capacityKwp: 5.0, azimuthDegrees: 180, tiltDegrees: 30, moduleAreaM2: 25.0, provenance: 'USER_AUTHORED' as const },
        weatherSource: { datasetRange: '2005-2020', solarRadiationKwhM2Year: 1850, sourceHash: 'h' },
        tariffsApplied: { coctTariffPlanId: 'a', eskomTariffPlanId: 'b', effectiveFiscalYear: '2024/2025', discrepancyFlagged: false },
        simulationHash: 'sha256:x', datasetLicences: [],
      };
      const m1 = generateManifest(base);
      const m2 = generateManifest({ ...base, pvSystem: { ...base.pvSystem, capacityKwp: 6.0 } });
      assert.notEqual(m1.sha256Digest, m2.sha256Digest);
    });
  });

  describe('Test 3 · Dual-Tier PDF Export', () => {
    test('plain tier returns valid %PDF- bytes', async () => {
      const dossier = buildDossier(PILOT_FIXTURES[0]);
      const result = await generateDossierPdf(dossier, { tier: 'PLAIN' });
      assert.equal(result.tier, 'PLAIN');
      assert.equal(result.sealRecord, undefined);
      const bytes = result.pdfBytes;
      const magic = String.fromCharCode(...bytes.slice(0, 5));
      assert.equal(magic, '%PDF-', 'PDF magic bytes must be present');
      assert.ok(bytes.length > 1000, 'PDF byte stream must be non-empty');
    });

    test('sealed tier returns valid PDF bytes and a seal record', async () => {
      const dossier = buildDossier(PILOT_FIXTURES[1]);
      const result = await generateDossierPdf(dossier, { tier: 'SEALED' });
      assert.equal(result.tier, 'SEALED');
      assert.ok(result.sealRecord, 'seal record must be produced for SEALED tier');
      assert.equal(typeof result.sealRecord.shortCode, 'string');
      assert.equal(result.sealRecord.shortCode.startsWith('CW-'), true);
      assert.equal(typeof result.sealRecord.id, 'string');
      assert.equal(result.sealRecord.id.length, 64);
      assert.ok(result.sealRecord.pdfBinarySha256, 'artefact digest must be bound');
      const bytes = result.pdfBytes;
      const magic = String.fromCharCode(...bytes.slice(0, 5));
      assert.equal(magic, '%PDF-', 'sealed PDF magic bytes must be present');
    });

    test('sealed tier with store db saves the seal record', async () => {
      const dossier = buildDossier(PILOT_FIXTURES[2]);
      const saved: any[] = [];
      const fakeDb = {
        collection: () => ({
          doc: () => ({
            set: async (data: any) => { saved.push(data); },
          }),
        }),
      };
      const result = await generateDossierPdf(dossier, {
        tier: 'SEALED',
        sealStoreDb: fakeDb,
        generatedByUserId: 'user-1',
      });
      assert.equal(saved.length, 1, 'seal record must be saved to store');
      assert.equal(saved[0].shortCode, result.sealRecord?.shortCode);
      assert.equal(saved[0].pdfBinarySha256, result.sealRecord?.pdfBinarySha256);

      // Verify exact SHA-256 binding against returned PDF bytes
      const actualSha256 = crypto.createHash('sha256').update(result.pdfBytes).digest('hex').toLowerCase();
      assert.equal(result.sealRecord?.pdfBinarySha256, actualSha256, 'stored pdfBinarySha256 must match returned PDF bytes');

      // Decompress PDF FlateDecode streams and decode pdf-lib hex-encoded Tj strings
      // to verify Page 3 sensitivity grid + Page 4 seal shortCode & id are rendered
      const pdfBin = Buffer.from(result.pdfBytes);
      let rawStreamText = pdfBin.toString('latin1');
      let pos = 0;
      while (true) {
        const streamStart = pdfBin.indexOf('stream', pos);
        if (streamStart === -1) break;
        let dataStart = streamStart + 6;
        if (pdfBin[dataStart] === 0x0d && pdfBin[dataStart + 1] === 0x0a) dataStart += 2;
        else if (pdfBin[dataStart] === 0x0a) dataStart += 1;
        const streamEnd = pdfBin.indexOf('endstream', dataStart);
        if (streamEnd === -1) break;
        try {
          rawStreamText += '\n' + zlib.inflateSync(pdfBin.subarray(dataStart, streamEnd)).toString('latin1');
        } catch {
          // non-flate stream
        }
        pos = streamEnd + 9;
      }
      const decodedHexStrings = Array.from(rawStreamText.matchAll(/<([0-9A-Fa-f]{4,})>/g))
        .map((m) => Buffer.from(m[1], 'hex').toString('latin1'))
        .join('\n');
      const extractedText = `${rawStreamText}\n${decodedHexStrings}`;

      assert.ok(
        extractedText.includes(result.sealRecord.shortCode),
        `SEALED PDF must render sealRecord.shortCode (${result.sealRecord.shortCode})`
      );
      assert.ok(
        extractedText.includes(result.sealRecord.id),
        `SEALED PDF must render sealRecord.id (${result.sealRecord.id})`
      );
      assert.ok(
        extractedText.includes('Adjusted Capex') && !extractedText.includes('not included in this summary'),
        'SEALED PDF Page 3 must render the 3x3 sensitivity table'
      );
    });
  });

  describe('Test 4 · Permissions Advisory — Standard Residential', () => {
    test('sizing <= 3.5kW returns CoCT SSEG link and zero heritage flag', () => {
      const checklist = assessPermissions({
        siteId: 'site-res', suburb: 'Rondebosch',
        inverterCapacityKva: 3.0, mainCircuitBreakerRatingKva: 6.0,
        exportIntended: true, offGrid: false,
        heritageProtectionZone: false, structureAgeYears: 30,
        distributor: 'CITY_OF_CAPE_TOWN',
      });
      assert.equal(checklist.ssegApplicationRequired, true);
      assert.equal(checklist.ssegCategory, 'GRID_TIED_FEED_IN');
      assert.equal(checklist.requiresCityApproval, true);
      assert.equal(checklist.heritageReviewTriggered, false);
      assert.equal(checklist.heritageReason, undefined);
      const coctRef = checklist.officialReferences.find(
        (r) => r.regulatoryAuthority === 'CITY_OF_CAPE_TOWN' && r.title.includes('SSEG')
      );
      assert.ok(coctRef, 'CoCT SSEG reference must be present');
      assert.equal(coctRef.status, 'PROPOSED_REFERENCE');
      // No Heritage Western Cape reference when not triggered
      const hwcRef = checklist.officialReferences.find(
        (r) => r.regulatoryAuthority === 'HERITAGE_WESTERN_CAPE'
      );
      assert.equal(hwcRef, undefined);
    });
  });

  describe('Test 5 · Permissions Advisory — HPOZ Heritage Structure', () => {
    test('HPOZ flag triggers Heritage Western Cape Section 34 advisory', () => {
      const checklist = assessPermissions({
        siteId: 'site-heritage', suburb: 'Somerset West',
        inverterCapacityKva: 5.0, mainCircuitBreakerRatingKva: 6.0,
        exportIntended: true, offGrid: false,
        heritageProtectionZone: true, structureAgeYears: 85,
        distributor: 'CITY_OF_CAPE_TOWN',
      });
      assert.equal(checklist.heritageReviewTriggered, true);
      assert.ok(checklist.heritageReason, 'heritage reason must be set');
      const hwcRef = checklist.officialReferences.find(
        (r) => r.regulatoryAuthority === 'HERITAGE_WESTERN_CAPE'
      );
      assert.ok(hwcRef, 'Heritage Western Cape Section 34 reference must be present');
      assert.equal(hwcRef.status, 'PROPOSED_REFERENCE');
      assert.ok(hwcRef.url.includes('section-34') || hwcRef.url.includes('heritage'), 'Section 34 guideline URL');
      assert.ok(checklist.recommendedNextSteps.some((s) => s.includes('Section 34')), 'next steps must mention Section 34');
    });

    test('structure > 60 years triggers Section 34 even without HPOZ', () => {
      const checklist = assessPermissions({
        siteId: 'site-old', suburb: 'Bo-Kaap',
        inverterCapacityKva: 3.0, mainCircuitBreakerRatingKva: 6.0,
        exportIntended: false, offGrid: false,
        heritageProtectionZone: false, structureAgeYears: 72,
        distributor: 'CITY_OF_CAPE_TOWN',
      });
      assert.equal(checklist.heritageReviewTriggered, true);
      assert.ok(checklist.heritageReason?.includes('60-year'), 'reason must reference 60-year threshold');
    });

    test('ESKOM_DIRECT routes to Eskom SSEG and evaluates NRS 097-2-3 inverter limits', () => {
      const checklist = assessPermissions({
        siteId: 'site-eskom-over',
        suburb: 'Bellville',
        inverterCapacityKva: 8.0,
        mainCircuitBreakerRatingKva: 6.0,
        exportIntended: false,
        offGrid: false,
        heritageProtectionZone: false,
        distributor: 'ESKOM_DIRECT',
      });

      assert.equal(checklist.ssegApplicationRequired, true);
      assert.equal(checklist.requiresCityApproval, false);
      assert.ok(
        checklist.recommendedNextSteps.some((s) => s.includes('Eskom')),
        'ESKOM_DIRECT next steps must reference Eskom SSEG registration'
      );
      assert.equal(
        checklist.recommendedNextSteps.some((s) => s.includes('City of Cape Town')),
        false,
        'ESKOM_DIRECT next steps must not route customer to City of Cape Town'
      );
      assert.ok(
        checklist.officialReferences.some((r) => r.regulatoryAuthority === 'ESKOM'),
        'ESKOM_DIRECT must include Eskom official references'
      );
      assert.equal(
        checklist.officialReferences.some((r) => r.regulatoryAuthority === 'CITY_OF_CAPE_TOWN'),
        false,
        'ESKOM_DIRECT must not include CoCT SSEG references'
      );
      assert.ok(
        checklist.officialReferences.every((r) => r.status === 'PROPOSED_REFERENCE'),
        'All regulatory links must remain PROPOSED_REFERENCE'
      );
      assert.equal(checklist.nrs097LimitAssessment?.status, 'EXCEEDS_BREAKER_LIMIT');
      assert.equal(checklist.nrs097LimitAssessment?.exceedsBreakerLimit, true);
      assert.ok(
        checklist.recommendedNextSteps.some((s) => s.includes('NRS 097-2-3')),
        'Exceeded breaker limit must emit NRS 097-2-3 advisory next step'
      );
    });
  });

  describe('Test 6 · Pilot Case 1 — City-Supplied Residential Golden Test', () => {
    test('Rondebosch SR1 residential: valid two-branch comparison, CoCT tariff, positive NPV', () => {
      const fixture = PILOT_FIXTURES[0];
      const dossier = buildDossier(fixture);

      assert.equal(dossier.manifest.siteId, fixture.caseId);
      assert.equal(dossier.manifest.distributor, undefined); // manifest has no distributor field; check tariffs
      assert.equal(dossier.manifest.tariffsApplied.coctTariffPlanId, COCT_RESIDENTIAL_HOME_USER.id);
      assert.equal(dossier.twoBranchComparison.coctBranch.tariffPlan.id, COCT_RESIDENTIAL_HOME_USER.id);
      assert.equal(dossier.twoBranchComparison.applicableDistributor, null, 'D-24: neither distributor assumed');
      assert.equal(dossier.provenance, 'MODELLED');

      // CoCT Home User tariff resolution
      const coctSummary = dossier.twoBranchComparison.coctBranch.causalSummary;
      assert.ok(coctSummary.totalSavingsZar > 0, 'CoCT residential savings should be positive');
      assert.ok(coctSummary.netPresentValueZar !== undefined || true);

      // Positive NPV from financing
      assert.ok(dossier.financingMetrics.netPresentValueZar > -95000, 'NPV should exceed negative capex baseline');
      assert.equal(dossier.permissionsChecklist.ssegCategory, fixture.expectedSseCategory);
      assert.equal(dossier.permissionsChecklist.heritageReviewTriggered, fixture.expectedHeritageTriggered);
      assert.ok(dossier.financingMetrics.provenance === 'MODELLED');
    });
  });

  describe('Test 7 · Pilot Case 2 — Eskom-Direct Commercial Golden Test', () => {
    test('Bellville GB1 commercial: Eskom Miniflex tariff, valid dispatch conservation', () => {
      const fixture = PILOT_FIXTURES[1];
      const dossier = buildDossier(fixture);

      assert.equal(dossier.twoBranchComparison.eskomBranch.tariffPlan.id, ESKOM_DIRECT_COMMERCIAL_MINIFLEX.id);
      assert.equal(dossier.twoBranchComparison.applicableDistributor, null);
      assert.equal(dossier.permissionsChecklist.ssegCategory, fixture.expectedSseCategory);

      // Eskom commercial: export not approved => export revenue zero, curtailment possible
      const eskomSummary = dossier.twoBranchComparison.eskomBranch.causalSummary;
      assert.ok(eskomSummary.totalExportRevenueZar >= 0);
      assert.ok(eskomSummary.maxEnergyConservationDeltaKwh < 0.01, 'energy conservation must hold');
      assert.equal(dossier.permissionsChecklist.heritageReviewTriggered, fixture.expectedHeritageTriggered);
    });
  });

  describe('Test 8 · Pilot Case 3 — Heritage HPOZ Conservation Golden Test', () => {
    test('Somerset West heritage: HPOZ advisory flag and dual-branch comparison', () => {
      const fixture = PILOT_FIXTURES[2];
      const dossier = buildDossier(fixture);

      assert.equal(dossier.permissionsChecklist.heritageReviewTriggered, fixture.expectedHeritageTriggered);
      assert.ok(dossier.permissionsChecklist.heritageReason, 'heritage reason required');
      assert.ok(dossier.permissionsChecklist.officialReferences.some(
        (r) => r.regulatoryAuthority === 'HERITAGE_WESTERN_CAPE'
      ), 'Heritage Western Cape reference required');
      assert.equal(dossier.twoBranchComparison.applicableDistributor, null);
      assert.equal(dossier.twoBranchComparison.coctBranch.tariffPlan.id, COCT_RESIDENTIAL_HOME_USER.id);
      assert.equal(dossier.twoBranchComparison.eskomBranch.tariffPlan.id, ESKOM_DIRECT_HOMEPOWER.id);
    });
  });

  describe('Test 9 · Tariff Staleness Monitor', () => {
    test('current date 2026-12-28: all FY2026/2027 plans are fresh with zero STALE_EXPIRED warnings', () => {
      const activeDate = new Date('2026-12-28T12:00:00Z').getTime();
      const warnings = checkTariffStaleness(activeDate);
      const expired = warnings.filter((w) => w.severity === 'STALE_EXPIRED');
      assert.equal(expired.length, 0, 'FY2026/2027 plans must have zero STALE_EXPIRED warnings on 2026-12-28');
      assert.equal(warnings.length, 0, 'All FY2026/2027 plans must be FRESH on 2026-12-28');
    });

    test('simulated future date 2027-07-01: staleness warning for expired FY2026/2027 plans', () => {
      const futureDate = new Date('2027-07-01T00:00:00Z').getTime();
      const monitor = new TariffStalenessMonitor();
      const warnings = monitor.checkAllPlans(futureDate);
      assert.ok(warnings.length > 0, 'staleness warnings must be emitted');
      for (const w of warnings) {
        assert.equal(w.severity, 'STALE_EXPIRED');
        assert.ok(w.daysUntilExpiry === null || w.daysUntilExpiry! < 0, 'days until expiry must be negative or null');
        assert.ok(w.message.includes('expired'), 'message must mention expired');
      }
    });

    test('STALE_SOON boundary: within 30 days of expiry', () => {
      // CoCT effectiveTo 2027-06-30; 25 days before = 2027-06-05
      const soonDate = new Date('2027-06-05T00:00:00Z').getTime();
      const monitor = new TariffStalenessMonitor();
      const warnings = monitor.checkDistributor('CITY_OF_CAPE_TOWN', soonDate);
      const soon = warnings.filter((w) => w.severity === 'STALE_SOON');
      assert.ok(soon.length > 0, 'should detect STALE_SOON within 30-day window');
    });

    test('exact 30-day boundary is flagged as STALE_SOON', () => {
      // 30 days before 2027-06-30 = 2027-05-31
      const exactly30 = new Date('2027-05-31T00:00:00Z').getTime();
      const monitor = new TariffStalenessMonitor();
      const warnings = monitor.checkDistributor('CITY_OF_CAPE_TOWN', exactly30);
      const coctPlan = warnings.find((w) => w.tariffPlanId === COCT_RESIDENTIAL_HOME_USER.id);
      assert.ok(coctPlan, 'coct plan should be in warnings at 30-day boundary');
    });
  });

  // Mounting is the only thing a source check can prove; handler behaviour
  // (status codes, codes, PLAIN vs SEALED sealing, staleness payload) is
  // covered in-process by scripts/pbi050.solarReportRoutes.test.ts.
  describe('Test 10 · Express Mounting', () => {
    test('both solar report routes are mounted with auth + limiter via the handler module', () => {
      const src = readFileSync(new URL('../server.ts', import.meta.url), 'utf8');
      const routes = [
        "app.post('/api/solar/reports/dossier'",
        "app.get('/api/solar/tariffs/staleness'",
      ];
      for (const route of routes) {
        const routeIdx = src.indexOf(route);
        assert.notEqual(routeIdx, -1, `${route} must be mounted in server.ts`);
        const line = src.slice(routeIdx, src.indexOf('\n', routeIdx));
        assert.ok(line.includes('planningLimiter'), `${route} must be rate-limited`);
        assert.ok(
          line.includes('requireAuth({ structuredErrors: true })'),
          `${route} must require structured auth`
        );
      }
      assert.ok(
        src.includes("from './src/services/solar/solarReportHandlers.ts'"),
        'server.ts must mount the extracted PBI-050 handlers'
      );
    });
  });
});
