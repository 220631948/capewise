/**
 * ============================================================
 * FILE: scripts/seal-schema-unification.test.ts
 * PURPOSE:
 *   End-to-end verification suite for canonical seal schema unification,
 *   client/server digest parity across Tier 1 and Tier 2 dossiers, and
 *   self-consistency (SHA-256(canonicalJson) === sealRecord.id + pdfBinarySha256)
 *   across all five ReportSealStore.saveSeal writers.
 * ============================================================
 */

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import express from 'express';
import type { Server } from 'node:http';
import { readFileSync } from 'node:fs';

import { buildBaseFeasibilityDossierPayload } from '../src/utils/feasibilityDossierBuilder.ts';
import { FeasibilityDossierService } from '../src/services/permitwise/FeasibilityDossierService.ts';
import {
  isSealMappingFailure,
  mapDossierToSealPayload,
} from '../src/services/permitwise/dossierSealMapping.ts';
import {
  computeArtifactDigest,
  computeCanonicalPayloadDigest,
  createReportSealRecord,
  deriveShortCode,
} from '../src/services/reports/ReportSealEngine.ts';
import { ReportSealStore } from '../src/services/reports/ReportSealStore.ts';
import { sanitizePublicVerification } from '../src/services/reports/ReportVerificationService.ts';
import {
  fulfillAndStoreSealedDossier,
  type ArtifactBlobStore,
} from '../src/server/commercial/commercialArtifactService.ts';
import { createPlanningDossierHandler } from '../src/server/routes/planningDossierRoutes.ts';
import { createValuationAppealPacketHandler } from '../src/server/routes/valuationAppealPacket.ts';
import { sanitizeAgentText } from '../src/server/text/sanitizeAgentText.ts';
import { generateDossierPdf } from '../src/services/solar/solarDossierPdfService.ts';
import { TwoBranchComparisonService } from '../src/services/solar/twoBranchComparisonService.ts';
import { SolarFinancingEngine } from '../src/services/solar/solarFinancingEngine.ts';
import { assessPermissions } from '../src/services/solar/solarPermissionsService.ts';
import {
  COCT_RESIDENTIAL_HOME_USER,
  ESKOM_DIRECT_COMMERCIAL_MINIFLEX,
} from '../src/services/solar/tariffPlanStore.ts';
import type { SolarScreeningDossier } from '../src/types/solarReport.ts';
import type { ReportSealRecord } from '../src/services/reports/types.ts';
import type { ErfRecord } from '../src/types/spatial.ts';

function sha256Hex(input: string | Uint8Array | Buffer): string {
  return crypto.createHash('sha256').update(input).digest('hex').toLowerCase();
}

function createInMemoryDb() {
  const collections = new Map<string, Map<string, Record<string, unknown>>>();

  const getCol = (name: string) => {
    if (!collections.has(name)) {
      collections.set(name, new Map());
    }
    return collections.get(name)!;
  };

  const db = {
    collection: (collName: string) => {
      const col = getCol(collName);
      return {
        doc: (docId: string) => ({
          __col: collName,
          __id: docId,
          get: async () => ({
            exists: col.has(docId),
            data: () => col.get(docId),
          }),
          create: async (data: Record<string, unknown>) => {
            if (col.has(docId)) {
              const err = new Error('ALREADY_EXISTS') as Error & { code: number };
              err.code = 6;
              throw err;
            }
            col.set(docId, { ...data });
          },
          set: async (data: Record<string, unknown>) => {
            col.set(docId, { ...data });
          },
        }),
        where: (field: string, _op: string, val: unknown) => ({
          limit: (n: number) => ({
            get: async () => {
              const docs: Array<{ id: string; data: () => Record<string, unknown> }> = [];
              for (const [id, data] of col.entries()) {
                if (data[field] === val) {
                  docs.push({ id, data: () => data });
                  if (docs.length >= n) break;
                }
              }
              return { empty: docs.length === 0, docs };
            },
          }),
        }),
      };
    },
    runTransaction: async <T>(fn: (tx: any) => Promise<T>): Promise<T> => {
      const tx = {
        get: async (docRef: { __col: string; __id: string }) => {
          const col = getCol(docRef.__col);
          return {
            exists: col.has(docRef.__id),
            data: () => col.get(docRef.__id),
          };
        },
        update: (docRef: { __col: string; __id: string }, patch: Record<string, unknown>) => {
          const col = getCol(docRef.__col);
          col.set(docRef.__id, { ...(col.get(docRef.__id) || {}), ...patch });
        },
      };
      return fn(tx);
    },
    getAllSeals: (): ReportSealRecord[] =>
      Array.from(getCol('report_seals').values()) as unknown as ReportSealRecord[],
  };

  return db;
}

describe('Canonical Seal Schema Unification & 5-Writer Self-Consistency', () => {
  test('1. Client builder and server mapping produce identical SHA-256 digests and CW- shortcodes across Tier 1 and Tier 2', async () => {
    const fixedTimestamp = '2026-12-28T08:00:00.000Z';
    const coords: [number, number] = [18.465, -33.985];
    const tenantId = 'tenant-conveyancer-01';

    for (const profile of ['TIER_1_FACTUAL', 'TIER_2_FEASIBILITY'] as const) {
      const clientDossier = await buildBaseFeasibilityDossierPayload({
        erfNumber: '1029',
        sg26Code: 'C01600070000102900000',
        suburb: 'Claremont',
        extentM2: 540,
        zoningCode: 'SR1',
        municipalValuationZar: 3_500_000,
        coordinates: coords,
        profile,
        tenantId,
        generatedAt: fixedTimestamp,
        includeUnvaluedExplanatoryNote: true,
      });

      const mapped = mapDossierToSealPayload(clientDossier, coords, tenantId);
      assert.equal(isSealMappingFailure(mapped), false);
      if (isSealMappingFailure(mapped)) return;

      const serverRecord = createReportSealRecord(mapped.canonical, {
        parcelId: clientDossier.property.sg26Code,
        reportType: 'feasibility_dossier',
        dossierProfile: clientDossier.dossierProfile,
      });

      assert.equal(
        serverRecord.id,
        clientDossier.legalAndProvenance.cryptographicSealSha256,
        `${profile}: server sealId must match client SHA-256 digest`
      );
      assert.equal(
        serverRecord.shortCode,
        clientDossier.legalAndProvenance.shortCode,
        `${profile}: server shortCode must match client CW- shortCode`
      );
      assert.equal(
        sha256Hex(serverRecord.canonicalJson),
        serverRecord.id,
        `${profile}: SHA-256(canonicalJson) must equal sealRecord.id`
      );
      assert.equal(serverRecord.dossierProfile, profile);

      // Verify sanitizePublicVerification reports exact profileType
      const sanitized = sanitizePublicVerification(serverRecord, {
        status: 'verified',
        sealId: serverRecord.id,
        shortCode: serverRecord.shortCode,
        verifiedAt: fixedTimestamp,
        attestationText: 'Verified',
      });
      assert.equal(sanitized.profileType, profile);
    }
  });

  test('2. Writer 1 (commercialArtifactService): SHA-256(canonicalJson) === id, matches dossier seal, stores pdfBinarySha256 & dossierProfile', async () => {
    const db = createInMemoryDb();
    const sealStore = new ReportSealStore({ db: db as any });
    const blobs = new Map<string, Uint8Array>();
    const blobStore: ArtifactBlobStore = {
      uploadPdf: async (sealId, pdfBytes) => {
        blobs.set(sealId, pdfBytes);
        return `commercial-dossiers/${sealId}.pdf`;
      },
      downloadPdf: async (sealId) => {
        const b = blobs.get(sealId);
        return b ? Buffer.from(b) : null;
      },
    };

    const result = await fulfillAndStoreSealedDossier(
      {
        erfNumber: '4040',
        suburb: 'Newlands',
        profile: 'TIER_1_FACTUAL',
        sg26Code: 'C01600070000404000000',
        extentM2: 720,
        zoningCode: 'SR1',
        valuationZar: 5_200_000,
        coordinates: [18.458, -33.972],
        tenantId: 'tenant-comm-1',
        fixedTimestamp: '2026-12-28T09:00:00.000Z',
      },
      { sealStore, blobStore }
    );

    const saved = await sealStore.getSealById(result.sealRecord.id);
    assert.ok(saved);
    assert.equal(sha256Hex(saved.canonicalJson), saved.id);
    assert.equal(saved.pdfBinarySha256, computeArtifactDigest(result.pdfBytes));
    assert.equal(saved.dossierProfile, 'TIER_1_FACTUAL');
    assert.equal(saved.shortCode, deriveShortCode(saved.id));
  });

  test('3. Writer 2 (planningDossierRoutes): SHA-256(canonicalJson) === id and persists pdfBinarySha256', async () => {
    const db = createInMemoryDb();
    const ledger = new Map<string, any>();
    const app = express();
    app.use(express.json());
    app.post(
      '/api/planning/dossier/generate',
      createPlanningDossierHandler({
        getDb: () => db,
        sanitizeAgentText,
        clampInt: (v, def, min, max) => {
          const n = v === undefined ? def : Number(v);
          if (!Number.isFinite(n)) return def;
          return Math.min(max, Math.max(min, Math.floor(n)));
        },
        planningError: (res, err) => res.status(err?.status || 500).json({ error: err?.message }),
        resolvePlanningTenant: async () => ({ tenantId: 'tenant-planning-1' }),
        verificationLedger: ledger,
      })
    );

    const srv = await new Promise<Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    try {
      const addr = srv.address() as { port: number };
      const resp = await fetch(`http://127.0.0.1:${addr.port}/api/planning/dossier/generate`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          erfNumber: '777',
          suburb: 'Rondebosch',
          zoningCode: 'GR2',
          valuationZar: 4_100_000,
          coordinates: [18.472, -33.963],
        }),
      });
      assert.equal(resp.status, 200);
      const body: any = await resp.json();
      const pdfBytes = Buffer.from(body.pdfBase64, 'base64');

      const seals = db.getAllSeals();
      assert.equal(seals.length, 1);
      const saved = seals[0];
      assert.equal(sha256Hex(saved.canonicalJson), saved.id);
      assert.equal(saved.pdfBinarySha256, computeArtifactDigest(pdfBytes));
    } finally {
      srv.close();
    }
  });

  test('4. Writer 3 (valuationAppealPacket): SHA-256(canonicalJson) === id and persists pdfBinarySha256', async () => {
    const db = createInMemoryDb();
    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      (req as any).auth = {
        identity: { uid: 'u-val', tenantId: 'tenant-val-1', role: 'standard_user', isSuperAdmin: false },
      };
      next();
    });
    app.post(
      '/api/valuation/appeal/generate-packet',
      createValuationAppealPacketHandler({
        getDb: () => db,
        sanitizeAgentText,
        clampInt: (v, def, min, max) => {
          const n = v === undefined ? def : Number(v);
          if (!Number.isFinite(n)) return def;
          return Math.min(max, Math.max(min, Math.floor(n)));
        },
        planningError: (res, err) => res.status(err?.status || 500).json({ error: err?.message }),
      })
    );

    const srv = await new Promise<Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    try {
      const addr = srv.address() as { port: number };
      const resp = await fetch(`http://127.0.0.1:${addr.port}/api/valuation/appeal/generate-packet`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          erfNumber: '888',
          suburb: 'Sea Point',
          rollValuationZar: 6_500_000,
          proposedValuationZar: 5_100_000,
          coordinates: [18.388, -33.917],
        }),
      });
      assert.equal(resp.status, 200);
      const body: any = await resp.json();
      const pdfBytes = Buffer.from(body.pdfBase64, 'base64');

      const seals = db.getAllSeals();
      assert.equal(seals.length, 1);
      const saved = seals[0];
      assert.equal(sha256Hex(saved.canonicalJson), saved.id);
      assert.equal(saved.pdfBinarySha256, computeArtifactDigest(pdfBytes));
    } finally {
      srv.close();
    }
  });

  test('5. Writer 4 (solarDossierPdfService): SHA-256(canonicalJson) === id and persists pdfBinarySha256', async () => {
    const db = createInMemoryDb();
    const intervals = Array.from({ length: 24 }, (_, hour) => ({
      timestampIso: `2026-06-15T${String(hour).padStart(2, '0')}:00:00Z`,
      pvYieldKwh: hour >= 7 && hour <= 17 ? 2.5 : 0,
      loadDemandKwh: 1.8,
      touBand: hour >= 18 && hour <= 20 ? ('PEAK' as const) : ('STANDARD' as const),
    }));
    const comparison = TwoBranchComparisonService.compareBranches({
      siteId: 'solar-site-101',
      intervals,
      pv: { systemCapacityKwp: 5.0, derateFactor: 0.85 },
      battery: {
        capacityKwh: 10.0,
        maxContinuousPowerKw: 5.0,
        roundTripEfficiency: 0.9,
        minSocPercent: 10,
        maxSocPercent: 95,
        initialSocPercent: 50,
      },
      tariffClass: 'RESIDENTIAL',
      seed: 42,
    });
    const financing = SolarFinancingEngine.calculateFinancingMetrics({
      capexZar: 135000,
      annualSavingsYear1Zar: 28000,
      projectLifetimeYears: 20,
      discountRatePercent: 8.5,
      annualTariffEscalationPercent: 10.0,
      annualPvDegradationPercent: 0.5,
      annualOpexZar: 950,
    });
    const permissions = assessPermissions({
      siteId: 'solar-site-101',
      suburb: 'Claremont',
      inverterCapacityKva: 5.0,
      mainCircuitBreakerRatingKva: 6.0,
      exportIntended: true,
      offGrid: false,
      heritageProtectionZone: false,
      distributor: 'CITY_OF_CAPE_TOWN',
    });

    const solarDossier: SolarScreeningDossier = {
      dossierId: 'dossier-solar-101',
      manifest: {
        manifestId: 'manifest-solar-101',
        manifestVersion: '1.0.0',
        siteId: 'solar-site-101',
        erfNumber: '101',
        suburb: 'Claremont',
        coordinates: [18.465, -33.985],
        projectedCrs: 'EPSG:32734',
        createdAt: '2026-12-28T10:00:00.000Z',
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
      },
      twoBranchComparison: comparison,
      financingMetrics: financing,
      permissionsChecklist: permissions,
      isSealed: false,
      generatedAt: '2026-12-28T10:00:00.000Z',
      provenance: 'MODELLED',
    };

    const solarResult = await generateDossierPdf(solarDossier, {
      tier: 'SEALED',
      sealStoreDb: db as any,
      generatedByUserId: 'solar-user-1',
    });

    const seals = db.getAllSeals();
    assert.equal(seals.length, 1);
    const saved = seals[0];
    assert.equal(sha256Hex(saved.canonicalJson), saved.id);
    assert.equal(saved.pdfBinarySha256, computeArtifactDigest(solarResult.pdfBytes));
  });

  test('6. Writer 5 (server.ts POST /api/permitwise/parcels/:sg26/dossier): unified digest verification and artifact hash contract', async () => {
    const serverSrc = readFileSync(new URL('../server.ts', import.meta.url), 'utf8');
    const routeIdx = serverSrc.indexOf("app.post('/api/permitwise/parcels/:sg26/dossier'");
    assert.notEqual(routeIdx, -1);
    const routeBlock = serverSrc.slice(routeIdx, routeIdx + 6500);

    assert.ok(routeBlock.includes('INVALID_ARTIFACT_DIGEST'), 'route must validate 64-char hex pdfBinarySha256');
    assert.ok(routeBlock.includes('SEAL_DIGEST_MISMATCH'), 'route must verify client-computed digest against unified schema');
    assert.ok(routeBlock.includes('dossierProfile: mapped.canonical.dossierProfile'), 'route must persist dossierProfile on ReportSealRecord');
    assert.ok(routeBlock.includes('sealRecord.pdfBinarySha256 = validatedPdfBinarySha256'), 'route must persist validated pdfBinarySha256');

    // Also verify end-to-end digest parity between FeasibilityDossierService and server mapping
    const erf: ErfRecord = {
      id: 'C01600070000102900000',
      propertyId: 'C01600070000102900000',
      erfNumber: '1029',
      suburb: 'Claremont',
      allotmentArea: 'Claremont',
      areaSqm: 540,
      zoning: 'SR1',
      lastValuation: 2_850_000,
      center: { lng: 18.465, lat: -33.985 },
    };
    const dossier = await FeasibilityDossierService.generateDossier(erf, {
      profile: 'TIER_1_FACTUAL',
      tenantId: 'tenant-xyz',
      fixedTimestamp: '2026-12-28T11:00:00.000Z',
    });
    const mapped = mapDossierToSealPayload(dossier, [18.465, -33.985], 'tenant-xyz');
    assert.equal(isSealMappingFailure(mapped), false);
    if (isSealMappingFailure(mapped)) return;

    assert.equal(
      computeCanonicalPayloadDigest(mapped.canonical),
      dossier.legalAndProvenance.cryptographicSealSha256
    );
    const record = createReportSealRecord(mapped.canonical, {
      parcelId: dossier.property.sg26Code,
      reportType: 'feasibility_dossier',
      dossierProfile: mapped.canonical.dossierProfile,
    });
    assert.equal(sha256Hex(record.canonicalJson), record.id);
    assert.equal(record.shortCode, dossier.legalAndProvenance.shortCode);
  });
});
