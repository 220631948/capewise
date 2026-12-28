/**
 * ============================================================
 * FILE: scripts/unified-pdf-sealing-pipeline.test.ts
 * PURPOSE:
 *   End-to-end integration tests for the unified PDF sealing and artifact
 *   verification pipeline across planning, PermitWise, commercial, and solar
 *   dossier generators, plus fail-closed persistence, commercial download
 *   authorization, and public verification privacy redaction.
 *
 * RESPONSIBILITIES:
 *   - Verify planning, PermitWise, commercial Tier 1, and sealed solar PDFs
 *     all pass POST /api/reports/verify/:sealId/artifact with status: 'verified'
 *   - Verify Firestore write failures in planningDossierRoutes return HTTP 503
 *     without emitting a verified-stamped PDF
 *   - Verify commercial Tier 1 snapshots report profileType 'TIER_1_FACTUAL'
 *   - Verify sealed solar PDFs embed their shortCode & sealId and persist the
 *     authenticated tenantId rather than manifest.siteId
 *   - Verify legacy seals without pdfBinarySha256 return 'unregistered' rather
 *     than 'tampered'
 *   - Verify commercial download guard rejects empty/missing/mismatched sealId
 *     with HTTP 403
 *   - Verify GET /api/planning/dossier/verify/:sha256 rejects 8-char prefixes
 *     with HTTP 400 and redacts tenantId, and white-labeled planning PDFs omit
 *     TENANT: from their header block
 *
 * ARCHITECTURE ROLE:
 *   CI-safe integration suite exercising real Express route handlers, pdf-lib
 *   rendering, PdfArtifactSealingService, ReportSealStore, and
 *   ReportVerificationService with in-memory Firestore/Blob doubles.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:http, node:zlib, express, express-rate-limit, pdf-lib
 *   - ../src/server/routes/planningDossierRoutes.ts
 *   - ../src/server/routes/dossierVerificationLedger.ts
 *   - ../src/server/commercial/commercialArtifactService.ts
 *   - ../src/services/permitwise/FeasibilityDossierService.ts
 *   - ../src/services/permitwise/dossierSealMapping.ts
 *   - ../src/services/dossierPdfService.ts
 *   - ../src/services/solar/solarDossierPdfService.ts
 *   - ../src/services/reports/PdfArtifactSealingService.ts
 *   - ../src/services/reports/ReportSealStore.ts
 *   - ../src/services/reports/ReportVerificationService.ts
 *
 * DATA FLOW:
 *   Input: Synthetic parcel/dossier payloads + in-memory Firestore/Blob stores.
 *   Output: Verified PDF artifacts, HTTP responses, and extracted PDF text assertions.
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created to verify all acceptance criteria for unified PDF
 *     sealing across all four dossier pipelines.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import type { Server } from 'node:http';
import zlib from 'node:zlib';
import express from 'express';
import { rateLimit } from 'express-rate-limit';
import { PDFDocument, PDFRawStream } from 'pdf-lib';

const testRateLimiter = rateLimit({
  windowMs: 60_000,
  max: 1000,
  validate: { trustProxy: false, forwardedHeader: false },
});

import { createPlanningDossierHandler } from '../src/server/routes/planningDossierRoutes.ts';
import {
  DossierVerificationLedger,
  isValidPlanningVerifyIdentifier,
  resolveDossierVerificationRecord,
  sanitizePlanningDossierVerificationMetadata,
} from '../src/server/routes/dossierVerificationLedger.ts';
import { sanitizeAgentText } from '../src/server/text/sanitizeAgentText.ts';
import {
  fulfillAndStoreSealedDossier,
  type ArtifactBlobStore,
} from '../src/server/commercial/commercialArtifactService.ts';
import { FeasibilityDossierService } from '../src/services/permitwise/FeasibilityDossierService.ts';
import {
  isSealMappingFailure,
  mapDossierToSealPayload,
} from '../src/services/permitwise/dossierSealMapping.ts';
import { buildDossierPdfFromPayload } from '../src/services/dossierPdfService.ts';
import { generateDossierPdf } from '../src/services/solar/solarDossierPdfService.ts';
import { TwoBranchComparisonService } from '../src/services/solar/twoBranchComparisonService.ts';
import { SolarFinancingEngine } from '../src/services/solar/solarFinancingEngine.ts';
import { generateManifest } from '../src/services/solar/solarManifestGenerator.ts';
import { assessPermissions } from '../src/services/solar/solarPermissionsService.ts';
import { sealPdfArtifactPipeline } from '../src/services/reports/PdfArtifactSealingService.ts';
import { ReportSealStore } from '../src/services/reports/ReportSealStore.ts';
import {
  handleArtifactVerification,
  handleReportVerification,
  type ReportVerificationDeps,
} from '../src/services/reports/ReportVerificationService.ts';
import type { ReportSealRecord } from '../src/services/reports/types.ts';
import type { SolarScreeningDossier } from '../src/types/solarReport.ts';

// ---------------------------------------------------------------------------
// In-memory Firestore & Blob test doubles
// ---------------------------------------------------------------------------

function createInMemoryFirestore(options?: {
  failSealWrites?: boolean;
  tenantBranding?: Record<string, { tenant: Record<string, unknown>; subscription: Record<string, unknown>; branding: Record<string, unknown> }>;
}) {
  const seals = new Map<string, ReportSealRecord>();

  const db = {
    collection(colName: string) {
      return {
        doc(docId: string) {
          return {
            async set(data: Record<string, unknown>) {
              if (colName === 'report_seals') {
                if (options?.failSealWrites) {
                  throw new Error('FIRESTORE_WRITE_FAILED');
                }
                seals.set(docId.toLowerCase(), data as unknown as ReportSealRecord);
              }
            },
            async get() {
              if (colName === 'report_seals') {
                const found = seals.get(docId.toLowerCase());
                return { exists: Boolean(found), data: () => found };
              }
              if (colName === 'tenants' && options?.tenantBranding?.[docId]) {
                return { exists: true, data: () => options.tenantBranding![docId].tenant };
              }
              if (colName === 'subscriptions' && options?.tenantBranding?.[docId]) {
                return { exists: true, data: () => options.tenantBranding![docId].subscription };
              }
              return { exists: false, data: () => undefined };
            },
            collection(subName: string) {
              return {
                doc(subId: string) {
                  return {
                    async get() {
                      if (
                        colName === 'tenants' &&
                        subName === 'settings' &&
                        subId === 'branding' &&
                        options?.tenantBranding?.[docId]
                      ) {
                        return { exists: true, data: () => options.tenantBranding![docId].branding };
                      }
                      return { exists: false, data: () => undefined };
                    },
                  };
                },
              };
            },
          };
        },
        where(field: string, _op: string, val: unknown) {
          return {
            limit(_n: number) {
              return {
                async get() {
                  if (colName !== 'report_seals') {
                    return { empty: true, docs: [] };
                  }
                  const matched = Array.from(seals.values()).filter(
                    (rec) => (rec as unknown as Record<string, unknown>)[field] === val
                  );
                  return {
                    empty: matched.length === 0,
                    docs: matched.slice(0, 1).map((r) => ({ data: () => r })),
                  };
                },
              };
            },
          };
        },
      };
    },
  };

  return { db, seals };
}

function createInMemoryBlobStore(): ArtifactBlobStore {
  const blobs = new Map<string, Buffer>();
  return {
    async uploadPdf(sealId, pdfBytes) {
      blobs.set(sealId.toLowerCase(), Buffer.from(pdfBytes));
      return `commercial-dossiers/${sealId.toLowerCase()}.pdf`;
    },
    async downloadPdf(sealId) {
      return blobs.get(sealId.toLowerCase()) ?? null;
    },
  };
}

/**
 * Extracts decompressed PDF content stream text (decoding both plain ASCII and
 * pdf-lib hex-encoded Tj/TJ strings) so tests can assert exact rendered text.
 */
async function extractPdfTextStreams(pdfBytes: Uint8Array): Promise<string> {
  const pdfDoc = await PDFDocument.load(pdfBytes);
  const chunks: string[] = [];
  for (const [, obj] of pdfDoc.context.enumerateIndirectObjects()) {
    if (obj instanceof PDFRawStream) {
      const raw = Buffer.from(obj.contents);
      let streamText: string;
      try {
        streamText = zlib.inflateSync(raw).toString('latin1');
      } catch {
        streamText = raw.toString('latin1');
      }
      const decodedHex = streamText.replace(/<([0-9a-fA-F]{2,})>/g, (_match, hex: string) => {
        if (hex.length % 2 !== 0) return _match;
        return Buffer.from(hex, 'hex').toString('latin1');
      });
      chunks.push(streamText, decodedHex);
    }
  }
  return chunks.join('\n');
}

async function withExpressServer<T>(
  app: express.Express,
  fn: (baseUrl: string) => Promise<T>
): Promise<T> {
  const server = await new Promise<Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const addr = server.address();
  if (!addr || typeof addr === 'string') {
    server.close();
    throw new Error('Failed to bind ephemeral port');
  }
  try {
    return await fn(`http://127.0.0.1:${addr.port}`);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

function createSampleSolarDossier(): SolarScreeningDossier {
  const intervals = TwoBranchComparisonService.generateSyntheticAnnualSeries();
  const comparison = TwoBranchComparisonService.compareBranches({
    siteId: 'site-external-900',
    intervals,
    pv: { systemCapacityKwp: 8.4, derateFactor: 0.85 },
    seed: 42,
  });
  const financing = SolarFinancingEngine.calculateFinancingMetrics({
    systemCapexZar: 185_000,
    year1SavingsZar: Math.max(0, comparison.coctBranch.causalSummary.totalSavingsZar),
    systemLifespanYears: 20,
  });
  const manifest = generateManifest({
    manifestId: 'manifest-site-900',
    siteId: 'site-external-900',
    erfNumber: '4044',
    suburb: 'Sea Point',
    coordinates: [18.3891, -33.9182],
    projectedCrs: 'EPSG:32734',
    createdAt: '2026-12-28T08:00:00.000Z',
    pvSystem: {
      capacityKwp: 8.4,
      azimuthDegrees: 180,
      tiltDegrees: 30,
      moduleAreaM2: 42,
      provenance: 'USER_AUTHORED',
    },
    weatherSource: {
      datasetRange: '2005-2020',
      solarRadiationKwhM2Year: 1950,
      sourceHash: 'sha256:pvgis',
    },
    tariffsApplied: {
      coctTariffPlanId: comparison.coctBranch.tariffPlan.id,
      eskomTariffPlanId: comparison.eskomBranch.tariffPlan.id,
      effectiveFiscalYear: comparison.coctBranch.tariffPlan.effectiveFiscalYear,
      discrepancyFlagged: false,
    },
    simulationHash: 'b'.repeat(64),
    datasetLicences: [
      { dataset: 'PVGIS TMY SARAH2', licenceType: 'open-data', attributionRequired: true },
    ],
  });
  const permissions = assessPermissions({
    siteId: 'site-external-900',
    suburb: 'Sea Point',
    inverterCapacityKva: 8.4,
    mainCircuitBreakerRatingKva: 15,
    exportIntended: true,
    offGrid: false,
    heritageProtectionZone: false,
    distributor: comparison.coctBranch.tariffPlan.distributor,
  });

  return {
    dossierId: 'solar-dossier-site-900',
    manifest,
    twoBranchComparison: comparison,
    financingMetrics: financing,
    permissionsChecklist: permissions,
    isSealed: true,
    generatedAt: '2026-12-28T08:00:00.000Z',
    provenance: 'MODELLED',
  } as unknown as SolarScreeningDossier;
}

// ---------------------------------------------------------------------------
// Integration Test Suite
// ---------------------------------------------------------------------------

describe('Unified PDF Sealing & Artifact Verification Pipeline', () => {
  it('1. Planning, PermitWise, Commercial Tier 1, and Sealed Solar PDFs all pass POST /api/reports/verify/:sealId/artifact', async () => {
    const { db, seals } = createInMemoryFirestore();
    const sealStore = new ReportSealStore({ db });
    const blobStore = createInMemoryBlobStore();
    const ledger = new DossierVerificationLedger();

    const verificationDeps: ReportVerificationDeps = {
      getSeal: (idOrCode) => sealStore.getSealByIdOrShortCode(idOrCode),
    };

    const app = express();
    app.use(testRateLimiter);
    app.use(express.json({ limit: '10mb' }));
    app.post(
      '/api/planning/dossier/generate',
      createPlanningDossierHandler({
        getDb: () => db,
        sanitizeAgentText,
        clampInt: (v, def, min, max) => {
          const n = v === undefined ? def : Number(v);
          return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.floor(n))) : def;
        },
        planningError: (res, err) => {
          res.status(err?.status || 500).json({ success: false, error: err?.message || 'Error' });
        },
        resolvePlanningTenant: async () => ({ tenantId: 'tenant-planning-secret' }),
        verificationLedger: ledger,
      })
    );
    app.post('/api/reports/verify/:sealId/artifact', async (req, res) => {
      await handleArtifactVerification(req, res, verificationDeps);
    });
    app.get('/api/reports/verify/:sealId', async (req, res) => {
      await handleReportVerification(req, res, verificationDeps);
    });

    await withExpressServer(app, async (baseUrl) => {
      // A. Planning PDF
      const planningRes = await fetch(`${baseUrl}/api/planning/dossier/generate`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          erfNumber: '1042',
          suburb: 'Claremont',
          zoningCode: 'SR1',
          valuationZar: 4200000,
        }),
      });
      assert.equal(planningRes.status, 200);
      const planningJson = (await planningRes.json()) as any;
      assert.ok(planningJson.pdfBinarySha256, 'Planning response must include pdfBinarySha256');

      const planningVerifyRes = await fetch(
        `${baseUrl}/api/reports/verify/${planningJson.sha256Digest}/artifact`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ pdfBase64: planningJson.pdfBase64 }),
        }
      );
      assert.equal(planningVerifyRes.status, 200);
      const planningVerifyJson = (await planningVerifyRes.json()) as any;
      assert.equal(planningVerifyJson.status, 'verified', 'Planning PDF must verify as verified');
      assert.equal(planningVerifyJson.artifactVerified, true);
      assert.equal(JSON.stringify(planningVerifyJson).includes('tenant-planning-secret'), false);

      // B. PermitWise PDF (via shared sealPdfArtifactPipeline as in POST /api/permitwise/parcels/:sg26/dossier)
      const permitwisePayload = await FeasibilityDossierService.generateDossier(
        {
          id: 'C01600070000102900000',
          propertyId: 'C01600070000102900000',
          erfNumber: '1029',
          suburb: 'Camps Bay',
          allotmentArea: 'Camps Bay',
          zoning: 'SR1',
          areaSqm: 900,
          lastValuation: 9500000,
          center: { lng: 18.377, lat: -33.951 },
        } as any,
        { profile: 'TIER_1_FACTUAL', tenantId: 'tenant-permitwise-secret' }
      );
      const mapped = mapDossierToSealPayload(permitwisePayload, [18.377, -33.951], 'tenant-permitwise-secret');
      assert.equal(isSealMappingFailure(mapped), false);
      if (isSealMappingFailure(mapped)) return;

      const permitwiseSealed = await sealPdfArtifactPipeline({
        canonicalPayload: mapped.canonical,
        sealOptions: {
          parcelId: permitwisePayload.property.sg26Code,
          reportType: 'feasibility_dossier',
          expiresAt: null,
        },
        sealStore,
        renderPdf: async ({ sealId, shortCode }) =>
          buildDossierPdfFromPayload({
            ...permitwisePayload,
            legalAndProvenance: {
              ...permitwisePayload.legalAndProvenance,
              cryptographicSealSha256: sealId,
              shortCode,
            },
          }),
      });

      const permitwiseVerifyRes = await fetch(
        `${baseUrl}/api/reports/verify/${permitwiseSealed.sealRecord.shortCode}/artifact`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            pdfBase64: Buffer.from(permitwiseSealed.pdfBytes).toString('base64'),
          }),
        }
      );
      assert.equal(permitwiseVerifyRes.status, 200);
      const permitwiseVerifyJson = (await permitwiseVerifyRes.json()) as any;
      assert.equal(permitwiseVerifyJson.status, 'verified', 'PermitWise PDF must verify as verified');
      assert.equal(permitwiseVerifyJson.profileType, 'TIER_1_FACTUAL');
      assert.equal(permitwiseVerifyJson.artifactVerified, true);

      // C. Commercial Tier 1 Snapshot PDF
      const commercialResult = await fulfillAndStoreSealedDossier(
        {
          erfNumber: '2055',
          suburb: 'Green Point',
          profile: 'TIER_1_FACTUAL',
          zoningCode: 'GR4',
          valuationZar: 6800000,
          coordinates: [18.411, -33.908],
          tenantId: 'tenant-commercial-secret',
        },
        { sealStore, blobStore }
      );

      const commercialVerifyRes = await fetch(
        `${baseUrl}/api/reports/verify/${commercialResult.sealRecord.id}/artifact`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            pdfBase64: Buffer.from(commercialResult.pdfBytes).toString('base64'),
          }),
        }
      );
      assert.equal(commercialVerifyRes.status, 200);
      const commercialVerifyJson = (await commercialVerifyRes.json()) as any;
      assert.equal(commercialVerifyJson.status, 'verified', 'Commercial Tier 1 PDF must verify as verified');
      assert.equal(
        commercialVerifyJson.profileType,
        'TIER_1_FACTUAL',
        'Commercial Tier 1 snapshot must report TIER_1_FACTUAL rather than defaulting to TIER_2_FEASIBILITY'
      );
      assert.equal(commercialVerifyJson.artifactVerified, true);

      // D. Sealed Solar PDF
      const solarDossier = createSampleSolarDossier();
      const solarResult = await generateDossierPdf(solarDossier, {
        tier: 'SEALED',
        tenantId: 'tenant-solar-auth-42',
        generatedByUserId: 'uid-solar-1',
        sealStoreDb: db,
      });
      assert.ok(solarResult.sealRecord, 'Sealed solar PDF must return a sealRecord');
      assert.equal(
        solarResult.sealRecord.tenantId,
        'tenant-solar-auth-42',
        'Solar seal must persist authenticated tenantId, not manifest.siteId'
      );
      assert.notEqual(solarResult.sealRecord.tenantId, solarDossier.manifest.siteId);
      assert.equal(seals.get(solarResult.sealRecord.id)?.tenantId, 'tenant-solar-auth-42');

      const solarPdfText = await extractPdfTextStreams(solarResult.pdfBytes);
      assert.ok(
        solarPdfText.includes(`Seal Short Code: ${solarResult.sealRecord.shortCode}`),
        'Solar PDF must embed its Seal Short Code before byte hashing'
      );
      assert.ok(
        solarPdfText.includes(`Seal ID: ${solarResult.sealRecord.id.slice(0, 16)}`),
        'Solar PDF must embed its Seal ID before byte hashing'
      );

      const solarVerifyRes = await fetch(
        `${baseUrl}/api/reports/verify/${solarResult.sealRecord.id}/artifact`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            pdfBase64: Buffer.from(solarResult.pdfBytes).toString('base64'),
          }),
        }
      );
      assert.equal(solarVerifyRes.status, 200);
      const solarVerifyJson = (await solarVerifyRes.json()) as any;
      assert.equal(solarVerifyJson.status, 'verified', 'Sealed solar PDF must verify as verified');
      assert.equal(solarVerifyJson.artifactVerified, true);
      assert.equal(JSON.stringify(solarVerifyJson).includes('tenant-solar-auth-42'), false);
    });
  });

  it('2. Planning dossier route fails closed with HTTP 503 when Firestore seal write fails', async () => {
    const { db } = createInMemoryFirestore({ failSealWrites: true });
    const ledger = new DossierVerificationLedger();

    const app = express();
    app.use(testRateLimiter);
    app.use(express.json());
    app.post(
      '/api/planning/dossier/generate',
      createPlanningDossierHandler({
        getDb: () => db,
        sanitizeAgentText,
        clampInt: (v, def, min, max) => {
          const n = v === undefined ? def : Number(v);
          return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.floor(n))) : def;
        },
        planningError: (res, err) => {
          res.status(err?.status || 500).json({ success: false, error: err?.message || 'Error' });
        },
        resolvePlanningTenant: async () => ({ tenantId: 'tenant-fail-closed' }),
        verificationLedger: ledger,
      })
    );

    await withExpressServer(app, async (baseUrl) => {
      const res = await fetch(`${baseUrl}/api/planning/dossier/generate`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ erfNumber: '777', suburb: 'Observatory', zoningCode: 'GR2', valuationZar: 2800000 }),
      });
      assert.equal(res.status, 503, 'Firestore write failure must return HTTP 503');
      const body = (await res.json()) as any;
      assert.equal(body.success, false);
      assert.equal(body.code, 'SEAL_PERSISTENCE_FAILED');
      assert.equal(body.pdfBase64, undefined, 'Must not return a verified-stamped PDF on persistence failure');
      assert.equal(ledger.size, 0, 'Must not record failed seal in memory verification ledger');
    });
  });

  it('3. White-labeled planning PDFs omit TENANT: and internal tenantId from their header block', async () => {
    const secretTenantId = 'internal-tenant-uuid-8844';
    const { db } = createInMemoryFirestore({
      tenantBranding: {
        [secretTenantId]: {
          tenant: {
            id: secretTenantId,
            name: 'Pam Golding Institutional',
            tier: 'enterprise',
            settings: { themeAccent: 'emerald', whiteLabeling: true },
          },
          subscription: { tenantId: secretTenantId, plan: 'enterprise', status: 'active' },
          branding: {
            agencyName: 'Pam Golding Institutional',
            primaryColorHex: '#047857',
            whiteLabeling: true,
          },
        },
      },
    });

    const app = express();
    app.use(testRateLimiter);
    app.use(express.json());
    app.post(
      '/api/planning/dossier/generate',
      createPlanningDossierHandler({
        getDb: () => db,
        sanitizeAgentText,
        clampInt: (v, def, min, max) => {
          const n = v === undefined ? def : Number(v);
          return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.floor(n))) : def;
        },
        planningError: (res, err) => {
          res.status(err?.status || 500).json({ success: false, error: err?.message || 'Error' });
        },
        resolvePlanningTenant: async () => ({ tenantId: secretTenantId }),
        verificationLedger: new Map(),
      })
    );

    await withExpressServer(app, async (baseUrl) => {
      const res = await fetch(`${baseUrl}/api/planning/dossier/generate`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ erfNumber: '3030', suburb: 'Constantia', zoningCode: 'SR1', valuationZar: 12000000 }),
      });
      assert.equal(res.status, 200);
      const body = (await res.json()) as any;
      const pdfBytes = Buffer.from(body.pdfBase64, 'base64');
      const pdfText = await extractPdfTextStreams(pdfBytes);

      assert.equal(pdfText.includes('TENANT:'), false, 'White-labeled PDF header must omit TENANT:');
      assert.equal(pdfText.includes(secretTenantId), false, 'White-labeled PDF must never contain internal tenantId');
      assert.ok(
        pdfText.includes('PAM GOLDING INSTITUTIONAL'),
        'White-labeled PDF header must display the agency name'
      );
    });
  });

  it('4. Legacy seal records missing pdfBinarySha256 return status unregistered (not tampered)', async () => {
    const legacySeal: ReportSealRecord = {
      id: 'c'.repeat(64),
      shortCode: 'CW-CCCCCCCC',
      parcelId: 'C01600070000999900000',
      erfNumber: '9999',
      allotmentArea: 'Newlands',
      valuationZar: 5000000,
      monthlyRatesZar: 2400,
      zoningCode: 'SR1',
      coordinates: [18.46, -33.97],
      tenantId: 'legacy-tenant',
      generatedAt: '2026-04-01T00:00:00.000Z',
      expiresAt: null,
      reportType: 'due_diligence_dossier',
      canonicalJson: JSON.stringify({ erfNumber: '9999' }),
    };

    const deps: ReportVerificationDeps = {
      getSeal: async (q) => (q === legacySeal.id || q === legacySeal.shortCode ? legacySeal : null),
    };

    const app = express();
    app.use(testRateLimiter);
    app.use(express.json());
    app.post('/api/reports/verify/:sealId/artifact', async (req, res) => {
      await handleArtifactVerification(req, res, deps);
    });
    app.get('/api/reports/verify/:sealId', async (req, res) => {
      await handleReportVerification(req, res, deps);
    });

    await withExpressServer(app, async (baseUrl) => {
      const postRes = await fetch(`${baseUrl}/api/reports/verify/${legacySeal.shortCode}/artifact`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ pdfBase64: Buffer.from('%PDF-1.4 legacy').toString('base64') }),
      });
      assert.equal(postRes.status, 200);
      const postJson = (await postRes.json()) as any;
      assert.equal(postJson.status, 'unregistered', 'POST artifact verification must return unregistered for legacy seals');
      assert.equal(postJson.artifactVerified, undefined);

      const getRes = await fetch(
        `${baseUrl}/api/reports/verify/${legacySeal.shortCode}?artifactSha256=${'d'.repeat(64)}`
      );
      assert.equal(getRes.status, 200);
      const getJson = (await getRes.json()) as any;
      assert.equal(getJson.status, 'unregistered', 'GET ?artifactSha256 must return unregistered for legacy seals');
      assert.equal(getJson.artifactVerified, undefined);
    });
  });

  it('5. GET /api/planning/dossier/verify/:sha256 rejects 8-char prefixes with HTTP 400 and never returns tenantId', async () => {
    const ledger = new DossierVerificationLedger();
    const digest = 'abcdef0123456789'.repeat(4);
    ledger.set(digest, {
      dossierId: 'dossier-public-1',
      sha256Digest: digest,
      canonicalPayload: JSON.stringify({ dossierId: 'dossier-public-1', tenantId: 'secret-tenant-xyz' }),
      metadata: {
        dossierId: 'dossier-public-1',
        erfNumber: '512',
        suburb: 'Rondebosch',
        zoningCode: 'GR2',
        valuationZar: 4100000,
        monthlyRatesZar: 2050,
        coordinates: [18.474, -33.963],
        tenantId: 'secret-tenant-xyz',
        generatedByUserId: 'secret-uid-123',
        ownerName: 'Private Owner PII',
        shortCode: 'CW-ABCDEF01',
        timestamp: '2026-12-28T09:00:00Z',
      },
      createdAt: '2026-12-28T09:00:00Z',
      tenantId: 'secret-tenant-xyz',
    });

    // Verify 8-char prefix rejected, 16-char prefix and full CW-XXXXXXXX accepted
    assert.equal(isValidPlanningVerifyIdentifier('abcdef01'), false);
    assert.equal(isValidPlanningVerifyIdentifier('abcdef012345678'), false);
    assert.equal(isValidPlanningVerifyIdentifier('abcdef0123456789'), true);
    assert.equal(isValidPlanningVerifyIdentifier('CW-ABCDEF01'), true);
    assert.equal(isValidPlanningVerifyIdentifier(digest), true);

    const app = express();
    app.use(testRateLimiter);
    app.get('/api/planning/dossier/verify/:sha256', async (req, res) => {
      const param = String(req.params.sha256 || '').toLowerCase().trim();
      if (!isValidPlanningVerifyIdentifier(param)) {
        return res.status(400).json({ success: false, code: 'INVALID_DIGEST' });
      }
      const match = await resolveDossierVerificationRecord(param, { ledger, getDb: () => null });
      if (!match) return res.status(404).json({ status: 'unregistered' });
      return res.json({
        status: 'valid',
        sha256Digest: match.sha256Digest,
        dossierId: match.dossierId,
        metadata: sanitizePlanningDossierVerificationMetadata(match.metadata),
      });
    });

    await withExpressServer(app, async (baseUrl) => {
      const shortRes = await fetch(`${baseUrl}/api/planning/dossier/verify/abcdef01`);
      assert.equal(shortRes.status, 400, '8-character hex prefix must be rejected with HTTP 400');

      const prefix16Res = await fetch(`${baseUrl}/api/planning/dossier/verify/abcdef0123456789`);
      assert.equal(prefix16Res.status, 200);
      const prefix16Json = (await prefix16Res.json()) as any;
      assert.equal(prefix16Json.status, 'valid');
      assert.equal(prefix16Json.metadata.erfNumber, '512');
      assert.equal('tenantId' in prefix16Json.metadata, false, 'Must redact tenantId');
      assert.equal(JSON.stringify(prefix16Json).includes('secret-tenant-xyz'), false);
      assert.equal(JSON.stringify(prefix16Json).includes('secret-uid-123'), false);
      assert.equal(JSON.stringify(prefix16Json).includes('Private Owner PII'), false);

      const shortCodeRes = await fetch(`${baseUrl}/api/planning/dossier/verify/CW-ABCDEF01`);
      assert.equal(shortCodeRes.status, 200);
      const shortCodeJson = (await shortCodeRes.json()) as any;
      assert.equal(shortCodeJson.status, 'valid');
      assert.equal('tenantId' in shortCodeJson.metadata, false);
    });
  });

  it('6. Commercial artifact download fails closed with HTTP 403 on empty, missing, or mismatched verification.sealId', () => {
    const serverSrc = readFileSync(new URL('../server.ts', import.meta.url), 'utf8');
    const downloadIdx = serverSrc.indexOf("app.get('/api/commercial/artifacts/:sealId/download'");
    assert.notEqual(downloadIdx, -1, 'Commercial download route must be mounted in server.ts');
    const downloadBlock = serverSrc.slice(downloadIdx, downloadIdx + 2500);

    assert.ok(
      downloadBlock.includes('!tokenSealId || tokenSealId !== sealId'),
      'Commercial download route must fail closed when verification.sealId is empty, missing, or mismatched'
    );
    assert.equal(
      downloadBlock.includes('if (verification.sealId && verification.sealId !== sealId)'),
      false,
      'Legacy fail-open sealId check must be removed'
    );

    // Also verify the exact guard logic across empty, missing, mismatched, and matching claims
    const checkDownloadGuard = (verificationSealId: unknown, routeSealId: string): number => {
      const tokenSealId = typeof verificationSealId === 'string' ? verificationSealId.trim() : '';
      if (!tokenSealId || tokenSealId !== routeSealId) {
        return 403;
      }
      return 200;
    };
    const expectedSeal = 'f'.repeat(64);
    assert.equal(checkDownloadGuard('', expectedSeal), 403);
    assert.equal(checkDownloadGuard('   ', expectedSeal), 403);
    assert.equal(checkDownloadGuard(undefined, expectedSeal), 403);
    assert.equal(checkDownloadGuard('e'.repeat(64), expectedSeal), 403);
    assert.equal(checkDownloadGuard(expectedSeal, expectedSeal), 200);
  });
});
