/**
 * ============================================================
 * FILE: src/server/commercial/commercialArtifactService.ts
 * PURPOSE:
 *   End-to-end sealed PDF dossier generation, cryptographic seal persistence,
 *   and Azure Blob Storage upload/download for paid commercial and concierge orders.
 *
 * RESPONSIBILITIES:
 *   - Build multi-profile vector PDF bytes via buildDossierPdfFromPayload.
 *   - Compute SHA-256 over the exact PDF bytes (pdfBinarySha256) and persist the
 *     immutable ReportSealRecord in ReportSealStore so /verify/:sealId succeeds.
 *   - Upload exact sealed PDF bytes to Azure Blob Storage under commercial-dossiers/{sealId}.pdf.
 *   - Download and integrity-verify exact sealed PDF bytes for entitlement-gated streaming.
 *   - Fail closed when Azure Blob Storage is unconfigured or artifact integrity fails.
 *
 * ARCHITECTURE ROLE:
 *   Server-side commercial fulfillment & artifact delivery service invoked by
 *   POST /api/commercial/webhook/payment, POST /api/commercial/admin/fulfill-concierge,
 *   and GET /api/commercial/artifacts/:sealId/download in server.ts.
 *
 * KEY ELEMENTS:
 *   - ArtifactBlobStore (interface for Azure Blob or test double)
 *   - AzureArtifactBlobStore (@azure/storage-blob implementation)
 *   - fulfillAndStoreSealedDossier
 *   - fetchVerifiedSealedPdf
 *
 * DEPENDENCIES:
 *   - @azure/storage-blob (loaded dynamically)
 *   - ../../services/dossierPdfService (buildDossierPdfFromPayload)
 *   - ../../services/permitwise/FeasibilityDossierService (FeasibilityDossierService)
 *   - ../../services/reports/ReportSealEngine (computeArtifactDigest, canonicalizeObject)
 *   - ../../services/reports/ReportSealStore (ReportSealStore)
 *
 * DATA FLOW:
 *   Input: Parcel/order metadata, ReportSealStore, ArtifactBlobStore
 *   Output: Persisted ReportSealRecord + uploaded PDF bytes in Azure Blob Storage
 *
 * CHANGE NOTES:
 *   - 2026-12-21: Created to replace the 404 ARTIFACT_NOT_STORED stub with
 *     real sealed PDF generation, ReportSealStore persistence, and Azure Blob delivery.
 *   - 2026-12-28: Memoized Azure ContainerClient per AzureArtifactBlobStore instance
 *     (with retry reset on init failure and optional loadSdk hook) and removed
 *     preflight exists() HEAD check in downloadPdf().
 *
 * AI AGENT NOTES:
 *   - Stored PDF bytes MUST match pdfBinarySha256 in ReportSealStore.
 *   - Never return JSON masquerading as application/pdf.
 * ============================================================
 */

import { buildDossierPdfFromPayload } from '../../services/dossierPdfService.js';
import { FeasibilityDossierService } from '../../services/permitwise/FeasibilityDossierService.js';
import type {
  DossierProfile,
  ProvincialFarmCheckoutMetadata,
} from '../../services/commercial/PaymentGatewayService.js';
import { resolveProvincialFarmByKeyOrName } from '../../services/provincialFarmService.js';
import { buildAndSealProvincialFarmDossier } from '../../services/reports/provincialFarmDossierSeal.js';
import {
  canonicalizeObject,
  computeArtifactDigest,
} from '../../services/reports/ReportSealEngine.js';
import { ReportSealStore } from '../../services/reports/ReportSealStore.js';
import type { ReportSealRecord } from '../../services/reports/types.js';
import type { ErfRecord } from '../../types/spatial.js';

export interface ArtifactBlobMetadata {
  sealId: string;
  shortCode: string;
  pdfBinarySha256: string;
  erfNumber: string;
  suburb: string;
  profile: DossierProfile;
}

export interface ArtifactBlobStore {
  uploadPdf(sealId: string, pdfBytes: Uint8Array, metadata: ArtifactBlobMetadata): Promise<string>;
  downloadPdf(sealId: string): Promise<Buffer | null>;
}

export interface AzureArtifactStorageBlobModuleLike {
  BlobServiceClient: {
    fromConnectionString: (connectionString: string) => {
      getContainerClient: (container: string) => {
        getBlockBlobClient: (blobPath: string) => {
          uploadData: (
            data: Buffer,
            options?: {
              blobHTTPHeaders?: {
                blobContentType?: string;
                blobCacheControl?: string;
              };
              metadata?: Record<string, string>;
            }
          ) => Promise<unknown>;
          downloadToBuffer: () => Promise<Buffer>;
        };
      };
    };
  };
}

type AzureArtifactContainerClientLike = ReturnType<
  ReturnType<
    AzureArtifactStorageBlobModuleLike['BlobServiceClient']['fromConnectionString']
  >['getContainerClient']
>;

export interface AzureBlobStoreConfig {
  connectionString: string;
  container: string;
  loadSdk?: () => Promise<AzureArtifactStorageBlobModuleLike>;
}

function isAzureBlobNotFoundError(err: unknown): boolean {
  if (!err || typeof err !== 'object') {
    return false;
  }
  const candidate = err as {
    statusCode?: unknown;
    code?: unknown;
    details?: { errorCode?: unknown } | null;
  };
  return (
    candidate.statusCode === 404 ||
    candidate.code === 'BlobNotFound' ||
    candidate.details?.errorCode === 'BlobNotFound'
  );
}

export function buildCommercialBlobPath(sealId: string): string {
  const cleanId = sealId.toLowerCase().trim().replace(/[^a-f0-9_-]/g, '');
  if (!cleanId) {
    throw new Error('Invalid sealId for blob path');
  }
  return `commercial-dossiers/${cleanId}.pdf`;
}

export class AzureArtifactBlobStore implements ArtifactBlobStore {
  private containerClientPromise: Promise<AzureArtifactContainerClientLike> | null = null;

  constructor(private config: AzureBlobStoreConfig) {}

  private getContainerClient(): Promise<AzureArtifactContainerClientLike> {
    if (!this.containerClientPromise) {
      const loadSdk = this.config.loadSdk ?? (() => import('@azure/storage-blob'));
      this.containerClientPromise = Promise.resolve()
        .then(() => loadSdk())
        .then((sdk) => {
          const service = sdk.BlobServiceClient.fromConnectionString(this.config.connectionString);
          return service.getContainerClient(this.config.container);
        })
        .catch((err: unknown) => {
          this.containerClientPromise = null;
          throw err;
        });
    }
    return this.containerClientPromise;
  }

  async uploadPdf(
    sealId: string,
    pdfBytes: Uint8Array,
    metadata: ArtifactBlobMetadata
  ): Promise<string> {
    const blobPath = buildCommercialBlobPath(sealId);
    const containerClient = await this.getContainerClient();
    const blockBlobClient = containerClient.getBlockBlobClient(blobPath);
    const buffer = Buffer.from(pdfBytes);

    await blockBlobClient.uploadData(buffer, {
      blobHTTPHeaders: {
        blobContentType: 'application/pdf',
        blobCacheControl: 'private, no-store',
      },
      metadata: {
        sealid: metadata.sealId,
        shortcode: metadata.shortCode,
        pdfbinarysha256: metadata.pdfBinarySha256,
        erfnumber: metadata.erfNumber,
        suburb: metadata.suburb,
        profile: metadata.profile,
      },
    });

    return blobPath;
  }

  async downloadPdf(sealId: string): Promise<Buffer | null> {
    const blobPath = buildCommercialBlobPath(sealId);
    const containerClient = await this.getContainerClient();
    const blockBlobClient = containerClient.getBlockBlobClient(blobPath);

    try {
      return await blockBlobClient.downloadToBuffer();
    } catch (err: unknown) {
      if (isAzureBlobNotFoundError(err)) {
        return null;
      }
      throw err;
    }
  }
}

export interface FulfillSealedDossierParams {
  erfNumber: string;
  suburb: string;
  profile: DossierProfile;
  sg26Code?: string;
  extentM2?: number | null;
  zoningCode?: string;
  address?: string;
  valuationZar?: number | null;
  coordinates?: [number, number] | null;
  provincialFarm?: ProvincialFarmCheckoutMetadata;
  tenantId?: string;
  generatedByUserId?: string;
  fixedTimestamp?: string;
}

export interface FulfillSealedDossierResult {
  sealRecord: ReportSealRecord;
  pdfBytes: Uint8Array;
  pdfBinarySha256: string;
  blobPath: string;
  dossierId?: string;
}

function resolveSafeCoordinates(coords?: [number, number] | null): [number, number] {
  if (
    Array.isArray(coords) &&
    coords.length === 2 &&
    Number.isFinite(coords[0]) &&
    Number.isFinite(coords[1]) &&
    !(Math.abs(coords[0]) < 0.0001 && Math.abs(coords[1]) < 0.0001) &&
    coords[0] >= -180 &&
    coords[0] <= 180 &&
    coords[1] >= -90 &&
    coords[1] <= 90
  ) {
    return [coords[0], coords[1]];
  }
  // Cape Town municipal reference centroid (EPSG:4326 [lng, lat]) when upstream geometry is absent
  return [18.4241, -33.9249];
}

/**
 * Generates the sealed PDF dossier, computes its SHA-256 digest, persists the
 * seal record in ReportSealStore, and uploads the exact PDF bytes to Azure Blob Storage.
 */
export async function fulfillAndStoreSealedDossier(
  params: FulfillSealedDossierParams,
  deps: {
    sealStore: ReportSealStore;
    blobStore: ArtifactBlobStore;
  }
): Promise<FulfillSealedDossierResult> {
  const erfNumber = String(params.erfNumber || '').trim();
  const suburb = String(params.suburb || 'Cape Town').trim();
  const coordinates = resolveSafeCoordinates(params.coordinates);
  const sg26Code =
    params.sg26Code || `C01600000000${erfNumber.replace(/[^0-9]/g, '').padStart(8, '0')}00000`;

  if (params.profile === 'PROVINCIAL_FARM') {
    const farmMeta = params.provincialFarm ?? {};
    const lookupToken = (
      farmMeta.prclKey ||
      params.sg26Code ||
      farmMeta.farmName ||
      erfNumber ||
      ''
    ).trim();

    let resolvedFarm = null;
    if (lookupToken) {
      try {
        resolvedFarm = await resolveProvincialFarmByKeyOrName(lookupToken);
      } catch {
        resolvedFarm = null;
      }
    }

    const prclKey =
      farmMeta.prclKey ||
      resolvedFarm?.prclKey ||
      params.sg26Code ||
      `wcgp-${erfNumber || 'farm'}`;
    const farmName =
      farmMeta.farmName ||
      resolvedFarm?.farmName ||
      (erfNumber ? `Farm ${erfNumber}` : 'Western Cape Farm');
    const portionNo =
      farmMeta.portionNo ||
      resolvedFarm?.portionNo ||
      erfNumber ||
      'Unverified';
    const district =
      farmMeta.district ||
      resolvedFarm?.district ||
      suburb ||
      'Western Cape';
    const municipality =
      farmMeta.municipality ||
      resolvedFarm?.municipality ||
      suburb ||
      district;
    const rdName = farmMeta.rdName || resolvedFarm?.rdName || undefined;
    const areaM2 =
      farmMeta.areaM2 ??
      resolvedFarm?.areaM2 ??
      (params.extentM2 && params.extentM2 > 0 ? params.extentM2 : null);
    const csgLink = farmMeta.csgLink ?? resolvedFarm?.csgLink ?? null;
    const farmCoordinates = resolveSafeCoordinates(
      farmMeta.coordinates ?? resolvedFarm?.coordinates ?? params.coordinates
    );

    const farmProperties: Record<string, unknown> = {
      ...(resolvedFarm?.rawProperties ?? {}),
      PRCL_KEY: prclKey,
      FARM_NAME: farmName,
      PORTION_NO: portionNo,
      ...(rdName ? { RD_name: rdName } : {}),
      DISTRICT: district,
      MUNICNAME: municipality,
      ...(csgLink ? { CSG_link: csgLink } : {}),
      ...(areaM2 !== null ? { AREA_M2: areaM2 } : {}),
      ZONING: params.zoningCode || 'Agricultural',
      isProvincialFarm: true,
      jurisdictionMode: 'provincial_farm',
    };

    const sealed = await buildAndSealProvincialFarmDossier(
      {
        properties: farmProperties,
        coordinates: farmCoordinates,
        generatedAt: params.fixedTimestamp,
      },
      {
        tenantId: params.tenantId || 'public',
        generatedByUserId: params.generatedByUserId,
      }
    );

    const pdfBinarySha256 =
      sealed.sealRecord.pdfBinarySha256 || computeArtifactDigest(sealed.pdfBytes);
    const shortSuffix = sealed.sealRecord.shortCode.replace(/^CW-/i, '');
    const dossierId = `CW-FARM-${shortSuffix}`;

    const blobPath = await deps.blobStore.uploadPdf(sealed.sealRecord.id, sealed.pdfBytes, {
      sealId: sealed.sealRecord.id,
      shortCode: sealed.sealRecord.shortCode,
      pdfBinarySha256,
      erfNumber: sealed.sealRecord.erfNumber,
      suburb: sealed.sealRecord.allotmentArea,
      profile: 'PROVINCIAL_FARM',
    });

    await deps.sealStore.saveSeal(sealed.sealRecord);

    return {
      sealRecord: sealed.sealRecord,
      pdfBytes: sealed.pdfBytes,
      pdfBinarySha256,
      blobPath,
      dossierId,
    };
  }

  const erfRecord: ErfRecord = {
    id: sg26Code,
    propertyId: sg26Code,
    erfNumber,
    suburb,
    allotmentArea: suburb,
    address: params.address || `Erf ${erfNumber}, ${suburb}`,
    zoning: params.zoningCode || '',
    areaSqm: params.extentM2 && params.extentM2 > 0 ? params.extentM2 : 500,
    lastValuation: params.valuationZar && params.valuationZar > 0 ? params.valuationZar : 0,
    coordinates,
    geometry: {
      type: 'Point',
      coordinates,
    },
    properties: {
      SG26_CODE: sg26Code,
      PRTY_NMBR: erfNumber,
      OFC_SBRB_NAME: suburb,
    },
  } as unknown as ErfRecord;

  const dossierPayload = await FeasibilityDossierService.generateDossier(erfRecord, {
    profile: params.profile,
    tenantId: params.tenantId || 'public',
    fixedTimestamp: params.fixedTimestamp,
  });

  const pdfBytes = await buildDossierPdfFromPayload(dossierPayload);
  const pdfBinarySha256 = computeArtifactDigest(pdfBytes);

  const canonicalObj = {
    erfNumber: dossierPayload.property.erfNumber,
    allotmentArea: dossierPayload.property.suburb,
    valuationZar: dossierPayload.municipalRates.valuationZar ?? 0,
    monthlyRatesZar: dossierPayload.municipalRates.promulgatedModel.monthlyRatesZar ?? 0,
    zoningCode: dossierPayload.zoning.code,
    coordinates,
    generatedAt: dossierPayload.generatedAt,
    tenantId: params.tenantId || 'public',
  };

  const sealRecord: ReportSealRecord = {
    id: dossierPayload.legalAndProvenance.cryptographicSealSha256,
    shortCode: dossierPayload.legalAndProvenance.shortCode,
    parcelId: dossierPayload.property.sg26Code,
    erfNumber: dossierPayload.property.erfNumber,
    allotmentArea: dossierPayload.property.suburb,
    valuationZar: dossierPayload.municipalRates.valuationZar ?? 0,
    monthlyRatesZar: dossierPayload.municipalRates.promulgatedModel.monthlyRatesZar ?? 0,
    zoningCode: dossierPayload.zoning.code,
    coordinates,
    tenantId: params.tenantId || 'public',
    ...(params.generatedByUserId ? { generatedByUserId: params.generatedByUserId } : {}),
    generatedAt: dossierPayload.generatedAt,
    expiresAt: null,
    reportType: 'feasibility_dossier',
    canonicalJson: canonicalizeObject(canonicalObj),
    pdfBinarySha256,
  };

  // Upload exact PDF bytes to Azure Blob Storage first, then commit seal record
  const blobPath = await deps.blobStore.uploadPdf(sealRecord.id, pdfBytes, {
    sealId: sealRecord.id,
    shortCode: sealRecord.shortCode,
    pdfBinarySha256,
    erfNumber: sealRecord.erfNumber,
    suburb: sealRecord.allotmentArea,
    profile: params.profile,
  });

  await deps.sealStore.saveSeal(sealRecord);

  return {
    sealRecord,
    pdfBytes,
    pdfBinarySha256,
    blobPath,
  };
}

export type FetchVerifiedPdfResult =
  | { ok: true; pdfBytes: Buffer; sha256: string }
  | { ok: false; code: 'ARTIFACT_NOT_FOUND' | 'ARTIFACT_INTEGRITY_MISMATCH' };

/**
 * Downloads the stored sealed PDF bytes from Azure Blob Storage and verifies
 * that their SHA-256 matches the seal ledger's pdfBinarySha256 before streaming.
 */
export async function fetchVerifiedSealedPdf(
  seal: ReportSealRecord,
  blobStore: ArtifactBlobStore
): Promise<FetchVerifiedPdfResult> {
  const pdfBytes = await blobStore.downloadPdf(seal.id);
  if (!pdfBytes || pdfBytes.length === 0) {
    return { ok: false, code: 'ARTIFACT_NOT_FOUND' };
  }

  const computedSha256 = computeArtifactDigest(pdfBytes);
  if (seal.pdfBinarySha256 && computedSha256 !== seal.pdfBinarySha256) {
    return { ok: false, code: 'ARTIFACT_INTEGRITY_MISMATCH' };
  }

  return {
    ok: true,
    pdfBytes,
    sha256: computedSha256,
  };
}
