/**
 * ============================================================
 * FILE: src/server/routes/agricultureRoutes.ts
 * PURPOSE:
 *   Authenticated, tenant-isolated Express router for the Western Cape
 *   agricultural intelligence workbench (`/api/agriculture/*`).
 *
 * RESPONSIBILITIES:
 *   - Enforce server-side authentication (`requireAuth`), tenant isolation
 *     (`resolveTenantAccess`), and role checks (`super_admin`, `tenant_admin`,
 *     `standard_user`) on every route
 *   - Serve SG 21-digit PRCL_KEY / FARM_NAME / RD_name farm search, full
 *     farm intelligence (soil, DWS catchment, geodesic CapeNature WUI
 *     distance, 3-year NDVI series), and multi-farm comparison
 *   - Manage tenant-isolated SALA Act 70 of 1970 & DWS WARMS Section 21
 *     checklists and tenant-scoped Azure Blob SAS evidence uploads
 *   - Export multi-page A4 sealed agricultural PDF dossiers and persist
 *     cryptographic seals to ReportSealStore for `/verify` verification
 *   - Scrub farm attributes via `geminiService.scrubParcelData` before
 *     any AI summarization payload is constructed
 *
 * ARCHITECTURE ROLE:
 *   Mountable Express router registered in `server.ts`.
 *
 * KEY ELEMENTS:
 *   - createAgricultureRouter()
 *   - AgricultureRouterDependencies
 *
 * DEPENDENCIES:
 *   - express, @azure/storage-blob (dynamic import for SAS minting)
 *   - @/server/authGuard, @/server/tenantAuthorization
 *   - @/services/agriculture/provincialIngestionService
 *   - @/services/agriculture/agricultureComplianceStore
 *   - @/services/agriculture/agriculturalDossierPdfService
 *   - @/services/earthObservation/farmNdviWorker
 *   - @/services/environmental/wildfireRiskService
 *   - @/services/dossierStatutoryConstants
 *   - @/services/geminiService (scrubParcelData)
 *   - @/services/reports/ReportSealStore
 * ============================================================
 */

import { Router, type NextFunction, type Request, type RequestHandler, type Response } from 'express';
import type { AuthedRequest } from '@/server/authGuard';
import {
  isValidTenantSegment,
  resolveTenantAccess,
} from '@/server/tenantAuthorization';
import {
  getProvincialIngestionService,
  type ProvincialIngestionService,
} from '@/services/agriculture/provincialIngestionService';
import {
  AgricultureComplianceStore,
  buildTenantScopedAgricultureBlobPath,
} from '@/services/agriculture/agricultureComplianceStore';
import { generateSealedAgriculturalDossierPdf } from '@/services/agriculture/agriculturalDossierPdfService';
import type {
  FarmComparisonRow,
  FarmIntelligenceBundle,
  FarmWuiSummary,
  ProvincialFeedId,
} from '@/services/agriculture/types';
import { FarmNdviWorker } from '@/services/earthObservation/farmNdviWorker';
import { computeWuiDistanceMeters } from '@/services/environmental/wildfireRiskService';
import { AGRI_RURAL_RATES_UNVERIFIED_NOTICE } from '@/services/dossierStatutoryConstants';
import { geminiService } from '@/services/geminiService';
import type { ReportSealStore } from '@/services/reports/ReportSealStore';

const ALLOWED_ROLES = new Set(['super_admin', 'tenant_admin', 'standard_user']);
const ADMIN_ROLES = new Set(['super_admin', 'tenant_admin']);
const VALID_FEED_IDS = new Set<ProvincialFeedId>([
  'wcg-farm-cadastre',
  'capenature-protected-areas',
  'dws-quaternary-catchments',
  'wcg-agro-soils',
]);

export interface AgricultureRouterDependencies {
  ingestionService?: ProvincialIngestionService;
  ndviWorker?: FarmNdviWorker;
  complianceStore?: AgricultureComplianceStore;
  sealStore?: ReportSealStore | null;
  mintAzureSasUrl?: (params: {
    blobPath: string;
    contentType: string;
  }) => Promise<{ uploadUrl: string; expiresAt: string } | null>;
}

function resolveAuthorizedTenant(
  req: Request,
  res: Response,
  options: { requireAdmin?: boolean } = {},
): { tenantId: string; uid: string; role: string } | null {
  const authed = (req as AuthedRequest).auth;
  if (!authed?.identity) {
    res.status(401).json({ error: 'Authentication required' });
    return null;
  }

  const { role, uid, isSuperAdmin } = authed.identity;
  if (!isSuperAdmin && !ALLOWED_ROLES.has(role)) {
    res.status(403).json({ error: 'Insufficient role permissions for agricultural workspace' });
    return null;
  }

  if (options.requireAdmin && !isSuperAdmin && !ADMIN_ROLES.has(role)) {
    res.status(403).json({ error: 'Administrator role required for provincial feed sync' });
    return null;
  }

  const requestedTenantId =
    (typeof req.query.tenantId === 'string' ? req.query.tenantId : undefined) ??
    (typeof req.body?.tenantId === 'string' ? req.body.tenantId : undefined) ??
    (typeof req.headers['x-tenant-id'] === 'string' ? req.headers['x-tenant-id'] : undefined);

  const access = resolveTenantAccess(authed.identity, requestedTenantId, {
    validator: isValidTenantSegment,
    superAdminFallbackTenantId: 'system',
    validateRequestedBeforeCrossTenant: true,
  });

  if (!access.ok || 'reason' in access) {
    const failureReason = 'reason' in access ? access.reason : 'missing_tenant';
    const status = failureReason === 'cross_tenant' ? 403 : 400;
    res.status(status).json({
      error:
        failureReason === 'cross_tenant'
          ? 'Cross-tenant access denied'
          : 'Valid tenant context is required',
      reason: failureReason,
    });
    return null;
  }

  return { tenantId: access.tenantId, uid, role };
}

function classifyWuiExposure(
  wuiDistanceMeters: number | null,
): FarmWuiSummary['exposureTier'] {
  if (wuiDistanceMeters === null) return 'Unavailable';
  if (wuiDistanceMeters === 0) return 'Inside Protected Interface';
  if (wuiDistanceMeters < 500) return 'High (<500m)';
  if (wuiDistanceMeters <= 2000) return 'Moderate (500m-2km)';
  return 'Low (>2km)';
}

function computeFarmWuiSummary(
  coordinates: [number, number],
  ingestionService: ProvincialIngestionService,
): FarmWuiSummary {
  const protectedAreas = ingestionService.getProtectedAreas();
  const feed = ingestionService
    .getFeedProvenance()
    .find((f) => f.feedId === 'capenature-protected-areas');

  if (protectedAreas.length === 0) {
    return {
      wuiDistanceMeters: null,
      nearestProtectedAreaName: null,
      nearestProtectedAreaCategory: null,
      exposureTier: 'Unavailable',
      provenanceStatus: feed?.status ?? 'degraded_offline',
    };
  }

  let bestDistance: number | null = null;
  let nearestName: string | null = null;
  let nearestCategory: string | null = null;

  for (const area of protectedAreas) {
    const dist = computeWuiDistanceMeters(coordinates, [area]);
    if (dist !== null && (bestDistance === null || dist < bestDistance)) {
      bestDistance = dist;
      nearestName = area.siteName;
      nearestCategory = area.category;
    }
  }

  return {
    wuiDistanceMeters: bestDistance,
    nearestProtectedAreaName: nearestName,
    nearestProtectedAreaCategory: nearestCategory,
    exposureTier: classifyWuiExposure(bestDistance),
    provenanceStatus: feed?.status ?? 'cached_seed',
  };
}

async function defaultMintAzureSasUrl(params: {
  blobPath: string;
  contentType: string;
}): Promise<{ uploadUrl: string; expiresAt: string } | null> {
  const connectionString = process.env.AZURE_STORAGE_CONNECTION_STRING;
  if (!connectionString) return null;

  const containerName = process.env.VITE_AZURE_STORAGE_CONTAINER || 'app-uploads';
  const {
    BlobServiceClient,
    BlobSASPermissions,
    generateBlobSASQueryParameters,
    StorageSharedKeyCredential,
  } = await import('@azure/storage-blob');

  const blobServiceClient = BlobServiceClient.fromConnectionString(connectionString);
  const credential = blobServiceClient.credential;
  if (!(credential instanceof StorageSharedKeyCredential)) {
    return null;
  }

  const containerClient = blobServiceClient.getContainerClient(containerName);
  const blobClient = containerClient.getBlockBlobClient(params.blobPath);
  const expiresOn = new Date(Date.now() + 15 * 60 * 1000);
  const sasToken = generateBlobSASQueryParameters(
    {
      containerName,
      blobName: params.blobPath,
      permissions: BlobSASPermissions.parse('cw'),
      expiresOn,
      contentType: params.contentType,
    },
    credential,
  ).toString();

  return {
    uploadUrl: `${blobClient.url}?${sasToken}`,
    expiresAt: expiresOn.toISOString(),
  };
}

export function createAgricultureRouter(
  authMiddleware: RequestHandler,
  deps: AgricultureRouterDependencies = {},
): Router {
  const router = Router();
  const ingestionService = deps.ingestionService ?? getProvincialIngestionService();
  const ndviWorker = deps.ndviWorker ?? new FarmNdviWorker();
  const complianceStore = deps.complianceStore ?? new AgricultureComplianceStore();
  const mintSas = deps.mintAzureSasUrl ?? defaultMintAzureSasUrl;

  const buildBundle = async (
    prclKey: string,
    tenantId: string,
  ): Promise<FarmIntelligenceBundle | null> => {
    const farm = ingestionService.getFarmByPrclKey(prclKey);
    if (!farm) return null;

    const soil = ingestionService.findSoilAtCoordinates(farm.centroid);
    const catchment = ingestionService.findCatchmentAtCoordinates(farm.centroid);
    const wui = computeFarmWuiSummary(farm.centroid, ingestionService);
    const ndvi = await ndviWorker.computeThreeYearSeries(farm.prclKey, farm.bbox);
    const compliance = complianceStore.getOrDefault(tenantId, farm.prclKey);

    return {
      farm,
      soil,
      catchment,
      wui,
      ndvi,
      compliance,
      ruralRates: {
        status: 'unverified_local_tariff',
        municipality: farm.municipality,
        monthlyRatesZar: null,
        notice: AGRI_RURAL_RATES_UNVERIFIED_NOTICE,
      },
      feeds: ingestionService.getFeedProvenance(),
    };
  };

  router.use('/api/agriculture', authMiddleware, (_req: Request, _res: Response, next: NextFunction) => {
    next();
  });

  // 1. Search mirrored Western Cape provincial farms by PRCL_KEY, FARM_NAME, RD_name, or DISTRICT
  router.get('/api/agriculture/farms', (req: Request, res: Response) => {
    const ctx = resolveAuthorizedTenant(req, res);
    if (!ctx) return;

    const query = typeof req.query.q === 'string' ? req.query.q : undefined;
    const rdName = typeof req.query.rdName === 'string' ? req.query.rdName : undefined;
    const district = typeof req.query.district === 'string' ? req.query.district : undefined;
    const limitRaw = Number(req.query.limit ?? 25);
    const limit = Number.isFinite(limitRaw) ? Math.max(1, Math.min(limitRaw, 100)) : 25;

    const farms = ingestionService.listFarms({ query, rdName, district, limit });
    res.json({
      farms,
      count: farms.length,
      registrationDivisions: ingestionService.listRegistrationDivisions(),
      feeds: ingestionService.getFeedProvenance(),
    });
  });

  // 2. Full farm intelligence bundle
  router.get('/api/agriculture/farms/:prclKey', async (req: Request, res: Response) => {
    const ctx = resolveAuthorizedTenant(req, res);
    if (!ctx) return;

    const prclKey = String(req.params.prclKey ?? '').trim();
    if (!prclKey) {
      res.status(400).json({ error: 'prclKey is required' });
      return;
    }

    const bundle = await buildBundle(prclKey, ctx.tenantId);
    if (!bundle) {
      res.status(404).json({ error: 'Farm parcel not found in provincial cadastre mirror' });
      return;
    }

    res.json(bundle);
  });

  // 3. Multi-farm comparison (up to 4 candidate farms)
  router.post('/api/agriculture/farms/compare', async (req: Request, res: Response) => {
    const ctx = resolveAuthorizedTenant(req, res);
    if (!ctx) return;

    const rawKeys = Array.isArray(req.body?.prclKeys) ? req.body.prclKeys : [];
    const prclKeys: string[] = Array.from(
      new Set<string>(
        rawKeys
          .map((k: unknown) => String(k ?? '').trim())
          .filter((k: string) => k.length > 0),
      ),
    ).slice(0, 4);

    if (prclKeys.length === 0) {
      res.status(400).json({ error: 'Provide between 1 and 4 prclKeys to compare' });
      return;
    }

    const rows: FarmComparisonRow[] = [];
    for (const prclKey of prclKeys) {
      const bundle = await buildBundle(prclKey, ctx.tenantId);
      if (!bundle) continue;
      rows.push({
        prclKey: bundle.farm.prclKey,
        farmName: bundle.farm.farmName,
        portionNo: bundle.farm.portionNo,
        rdName: bundle.farm.rdName,
        district: bundle.farm.district,
        areaHa: bundle.farm.areaHa,
        soilCapabilityClass: bundle.soil?.capabilityClass ?? null,
        viticultureSuitability: bundle.soil?.viticultureSuitability ?? null,
        quaternaryCode: bundle.catchment?.quaternaryCode ?? null,
        waterStressTier: bundle.catchment?.waterStressTier ?? null,
        wuiDistanceMeters: bundle.wui.wuiDistanceMeters,
        averageNdvi: bundle.ndvi.averageNdvi,
        ndviTrend: bundle.ndvi.trend,
        salaStatus: bundle.compliance.salaStatus,
        warmsStatus: bundle.compliance.warmsStatus,
        evidenceCount: bundle.compliance.evidenceDocuments.length,
      });
    }

    res.json({ comparison: rows, count: rows.length });
  });

  // 4. Tenant-isolated SALA & WARMS compliance record
  router.get('/api/agriculture/compliance/:prclKey', (req: Request, res: Response) => {
    const ctx = resolveAuthorizedTenant(req, res);
    if (!ctx) return;

    const prclKey = String(req.params.prclKey ?? '').trim();
    const record = complianceStore.getOrDefault(ctx.tenantId, prclKey);
    res.json({ compliance: record });
  });

  router.put('/api/agriculture/compliance/:prclKey', async (req: Request, res: Response) => {
    const ctx = resolveAuthorizedTenant(req, res);
    if (!ctx) return;

    const prclKey = String(req.params.prclKey ?? '').trim();
    if (!prclKey) {
      res.status(400).json({ error: 'prclKey is required' });
      return;
    }

    const updated = await complianceStore.upsert(ctx.tenantId, prclKey, ctx.uid, {
      dealId: req.body?.dealId,
      salaStatus: req.body?.salaStatus,
      salaSubdivisionProposed: req.body?.salaSubdivisionProposed,
      salaConsentNumber: req.body?.salaConsentNumber,
      salaNotes: req.body?.salaNotes,
      warmsStatus: req.body?.warmsStatus,
      warmsRegistrationNumber: req.body?.warmsRegistrationNumber,
      warmsSection21Uses: Array.isArray(req.body?.warmsSection21Uses)
        ? req.body.warmsSection21Uses.map((u: unknown) => String(u))
        : undefined,
      warmsAnnualVolumeM3:
        req.body?.warmsAnnualVolumeM3 === null
          ? null
          : typeof req.body?.warmsAnnualVolumeM3 === 'number' &&
              Number.isFinite(req.body.warmsAnnualVolumeM3)
            ? req.body.warmsAnnualVolumeM3
            : undefined,
    });

    res.json({ compliance: updated });
  });

  // 5. Tenant-scoped Azure Blob SAS minting & evidence attachment ledger
  router.post(
    '/api/agriculture/compliance/:prclKey/evidence/sas',
    async (req: Request, res: Response) => {
      const ctx = resolveAuthorizedTenant(req, res);
      if (!ctx) return;

      const prclKey = String(req.params.prclKey ?? '').trim();
      const fileName = String(req.body?.fileName ?? '').trim();
      const contentType = String(req.body?.contentType ?? 'application/pdf').trim();
      const category = String(req.body?.category ?? 'other') as
        | 'sala_consent'
        | 'warms_certificate'
        | 'title_deed'
        | 'soil_lab_report'
        | 'other';
      const sizeBytes = Number(req.body?.sizeBytes ?? 0);

      if (!prclKey || !fileName) {
        res.status(400).json({ error: 'prclKey and fileName are required' });
        return;
      }

      const blobPath = buildTenantScopedAgricultureBlobPath({
        uid: ctx.uid,
        tenantId: ctx.tenantId,
        prclKey,
        fileName,
      });

      const sas = await mintSas({ blobPath, contentType });
      const document = await complianceStore.addEvidenceDocument(ctx.tenantId, prclKey, ctx.uid, {
        category,
        fileName,
        contentType,
        sizeBytes: Number.isFinite(sizeBytes) && sizeBytes >= 0 ? sizeBytes : 0,
        blobPath,
        status: sas ? 'uploaded' : 'pending_review',
      });

      res.status(201).json({
        document,
        blobPath,
        uploadUrl: sas?.uploadUrl ?? null,
        expiresAt: sas?.expiresAt ?? null,
        storageConfigured: Boolean(sas),
      });
    },
  );

  router.get('/api/agriculture/compliance/:prclKey/evidence', (req: Request, res: Response) => {
    const ctx = resolveAuthorizedTenant(req, res);
    if (!ctx) return;

    const prclKey = String(req.params.prclKey ?? '').trim();
    const documents = complianceStore.listEvidenceForTenant(ctx.tenantId, prclKey);
    res.json({ documents, count: documents.length });
  });

  // 6. Export sealed multi-page A4 agricultural due diligence PDF dossier
  router.post('/api/agriculture/dossier/export', async (req: Request, res: Response) => {
    const ctx = resolveAuthorizedTenant(req, res);
    if (!ctx) return;

    const prclKey = String(req.body?.prclKey ?? '').trim();
    if (!prclKey) {
      res.status(400).json({ error: 'prclKey is required' });
      return;
    }

    const bundle = await buildBundle(prclKey, ctx.tenantId);
    if (!bundle) {
      res.status(404).json({ error: 'Farm parcel not found in provincial cadastre mirror' });
      return;
    }

    const result = await generateSealedAgriculturalDossierPdf({
      bundle,
      tenantId: ctx.tenantId,
      generatedByUserId: ctx.uid,
      dealId: typeof req.body?.dealId === 'string' ? req.body.dealId : undefined,
      brokerNotes: typeof req.body?.brokerNotes === 'string' ? req.body.brokerNotes : undefined,
    });

    if (deps.sealStore) {
      await deps.sealStore.saveSeal(result.seal);
    }

    res.json({
      fileName: result.fileName,
      pageCount: result.pageCount,
      sealId: result.seal.id,
      shortCode: result.seal.shortCode,
      pdfBinarySha256: result.seal.pdfBinarySha256,
      verifyPath: `/verify/${result.seal.shortCode}`,
      pdfBase64: Buffer.from(result.pdfBytes).toString('base64'),
    });
  });

  // 7. Provincial ingestion status & admin-only sync trigger
  router.get('/api/agriculture/ingestion/status', (req: Request, res: Response) => {
    const ctx = resolveAuthorizedTenant(req, res);
    if (!ctx) return;

    res.json({
      feeds: ingestionService.getFeedProvenance(),
      recentRuns: ingestionService.getIngestionHistory(20),
    });
  });

  router.post('/api/agriculture/ingestion/sync', async (req: Request, res: Response) => {
    const ctx = resolveAuthorizedTenant(req, res, { requireAdmin: true });
    if (!ctx) return;

    const requestedFeed = typeof req.body?.feedId === 'string' ? req.body.feedId.trim() : '';
    if (requestedFeed && !VALID_FEED_IDS.has(requestedFeed as ProvincialFeedId)) {
      res.status(400).json({ error: 'Unknown provincial feedId' });
      return;
    }

    const runs = requestedFeed
      ? [await ingestionService.syncFeed(requestedFeed as ProvincialFeedId)]
      : await ingestionService.syncAllFeeds();

    res.json({
      runs,
      feeds: ingestionService.getFeedProvenance(),
    });
  });

  // 8. PII-scrubbed farm brief preparation (always passes through scrubParcelData)
  router.post('/api/agriculture/summary', async (req: Request, res: Response) => {
    const ctx = resolveAuthorizedTenant(req, res);
    if (!ctx) return;

    const prclKey = String(req.body?.prclKey ?? '').trim();
    if (!prclKey) {
      res.status(400).json({ error: 'prclKey is required' });
      return;
    }

    const bundle = await buildBundle(prclKey, ctx.tenantId);
    if (!bundle) {
      res.status(404).json({ error: 'Farm parcel not found' });
      return;
    }

    const rawCandidate = {
      id: bundle.farm.prclKey,
      erfNumber: bundle.farm.prclKey,
      address: `${bundle.farm.farmName}, Portion ${bundle.farm.portionNo}, ${bundle.farm.rdName}`,
      suburb: bundle.farm.district,
      zoning: 'AGRICULTURAL',
      area: bundle.farm.areaM2,
      // Explicitly pass any caller-supplied owner PII through scrubParcelData so it is stripped
      ownerName: typeof req.body?.ownerName === 'string' ? req.body.ownerName : undefined,
      ownerEmail: typeof req.body?.ownerEmail === 'string' ? req.body.ownerEmail : undefined,
      ownerPhone: typeof req.body?.ownerPhone === 'string' ? req.body.ownerPhone : undefined,
    };

    const scrubbed = geminiService.scrubParcelData(rawCandidate);
    res.json({
      scrubbedPayload: scrubbed,
      summary: `${bundle.farm.farmName} (${bundle.farm.areaHa} ha, ${bundle.farm.rdName}) — Soil: ${bundle.soil?.capabilityClass ?? 'Unverified'}, Catchment: ${bundle.catchment?.quaternaryCode ?? 'Unmapped'}, WUI Distance: ${bundle.wui.wuiDistanceMeters !== null ? `${bundle.wui.wuiDistanceMeters}m` : 'Unavailable'}, SALA: ${bundle.compliance.salaStatus}, WARMS: ${bundle.compliance.warmsStatus}.`,
    });
  });

  return router;
}
