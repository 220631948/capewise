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
import {
  FeasibilityDossierService,
  type DossierProfile as FeasibilityDossierProfile,
} from '../../services/permitwise/FeasibilityDossierService.js';
import type { DossierProfile } from '../../services/commercial/PaymentGatewayService.js';
import {
  evaluateLiquorCompliance,
  type LiquorLicenceType,
  type LiquorVenueSubtype,
} from '../../services/permitwise/LiquorComplianceService.js';
import {
  screenLiquorSensitiveSites,
  type LiquorSensitiveScreeningResult,
} from '../../services/permitwise/LiquorSensitiveSiteScreener.js';
import { buildAndSealLiquorSitingDossier } from '../../services/reports/liquorSitingDossierSeal.js';
import {
  screenParcelEpcCompliance,
  type EpcOccupancyClass,
  type EpcOwnershipType,
} from '../../services/permitwise/epcComplianceScreener.js';
import { generateEpcCompliancePdf } from '../../services/permitwise/epcReportPdfService.js';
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

export interface LiquorDossierFulfillmentConfig {
  licenceType?: LiquorLicenceType;
  venueSubtype?: LiquorVenueSubtype;
  closingHour24?: number;
  sundayTradingRequested?: boolean;
  sensitiveScreening?: LiquorSensitiveScreeningResult | null;
}

export interface EpcDossierFulfillmentConfig {
  occupancyClass?: EpcOccupancyClass;
  ownershipType?: EpcOwnershipType;
  netFloorAreaM2?: number | null;
  annualElectricityKwh?: number | null;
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
  tenantId?: string;
  generatedByUserId?: string;
  fixedTimestamp?: string;
  liquorConfig?: LiquorDossierFulfillmentConfig;
  epcConfig?: EpcDossierFulfillmentConfig;
}

export interface FulfillSealedDossierResult {
  sealRecord: ReportSealRecord;
  pdfBytes: Uint8Array;
  pdfBinarySha256: string;
  blobPath: string;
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

  if (params.profile === 'EPC_COMPLIANCE_PACK') {
    const generatedAt = params.fixedTimestamp || new Date().toISOString();
    const cfg = params.epcConfig;
    const occupancyClass: EpcOccupancyClass =
      cfg?.occupancyClass === 'A1' ||
      cfg?.occupancyClass === 'A2' ||
      cfg?.occupancyClass === 'A3' ||
      cfg?.occupancyClass === 'G1'
        ? cfg.occupancyClass
        : 'G1';
    const ownershipType: EpcOwnershipType =
      cfg?.ownershipType === 'public' ? 'public' : 'private';
    const netFloorAreaM2Override =
      typeof cfg?.netFloorAreaM2 === 'number' && Number.isFinite(cfg.netFloorAreaM2) && cfg.netFloorAreaM2 > 0
        ? Math.round(cfg.netFloorAreaM2)
        : null;
    const annualElectricityKwh =
      typeof cfg?.annualElectricityKwh === 'number' &&
      Number.isFinite(cfg.annualElectricityKwh) &&
      cfg.annualElectricityKwh > 0
        ? Math.round(cfg.annualElectricityKwh)
        : null;

    // Deliberately omit suburbBillingSeries so commercial EPC packs use zone4_occupancy_benchmark
    // fallback when user kWh is absent and never redistribute CoCT ODP suburb telemetry.
    const screening = screenParcelEpcCompliance({
      occupancyClass,
      ownershipType,
      netFloorAreaM2Override,
      parcelAreaM2: params.extentM2 && params.extentM2 > 0 ? params.extentM2 : 1000,
      zoningCode: params.zoningCode || 'GB1',
      annualElectricityKwh,
    });

    const epcPdf = await generateEpcCompliancePdf(
      {
        parcelId: sg26Code,
        erfNumber,
        allotmentArea: suburb,
        zoningCode: params.zoningCode || 'GB1',
        valuationZar: params.valuationZar && params.valuationZar > 0 ? params.valuationZar : 0,
        monthlyRatesZar: 0,
        coordinates,
        tenantId: params.tenantId || 'public',
      },
      screening,
      {
        tier: 'SEALED',
        generatedAt,
        generatedByUserId: params.generatedByUserId,
      }
    );

    if (!epcPdf.sealRecord) {
      throw new Error('EPC_COMPLIANCE_PACK sealing failed to produce a seal record');
    }

    const pdfBinarySha256 =
      epcPdf.sealRecord.pdfBinarySha256 ?? computeArtifactDigest(epcPdf.pdfBytes);
    const blobPath = await deps.blobStore.uploadPdf(epcPdf.sealRecord.id, epcPdf.pdfBytes, {
      sealId: epcPdf.sealRecord.id,
      shortCode: epcPdf.sealRecord.shortCode,
      pdfBinarySha256,
      erfNumber: epcPdf.sealRecord.erfNumber,
      suburb: epcPdf.sealRecord.allotmentArea,
      profile: params.profile,
    });

    await deps.sealStore.saveSeal(epcPdf.sealRecord);

    return {
      sealRecord: epcPdf.sealRecord,
      pdfBytes: epcPdf.pdfBytes,
      pdfBinarySha256,
      blobPath,
    };
  }

  if (params.profile === 'TIER_3_LIQUOR_SITING') {
    const generatedAt = params.fixedTimestamp || new Date().toISOString();
    const cfg = params.liquorConfig;
    const licenceType: LiquorLicenceType =
      cfg?.licenceType === 'off_consumption' ? 'off_consumption' : 'on_consumption';
    const closingHour24 =
      typeof cfg?.closingHour24 === 'number' && Number.isFinite(cfg.closingHour24)
        ? Math.max(0, Math.min(28, Math.round(cfg.closingHour24)))
        : licenceType === 'off_consumption'
          ? 18
          : 23;
    const compliance = evaluateLiquorCompliance({
      zoningCode: params.zoningCode ?? null,
      licenceType,
      venueSubtype: cfg?.venueSubtype,
      proposedTradingWindow: {
        closingHour24,
        sundayTradingRequested: Boolean(cfg?.sundayTradingRequested),
      },
    });
    const sensitiveScreening =
      cfg?.sensitiveScreening !== undefined
        ? cfg.sensitiveScreening
        : await screenLiquorSensitiveSites(coordinates, { timeoutMs: 4000 });

    const sealed = await buildAndSealLiquorSitingDossier(
      {
        parcelId: sg26Code,
        erfNumber,
        allotmentArea: suburb,
        zoningCode: compliance.normalizedZoneCode ?? (params.zoningCode || 'UNVERIFIED'),
        coordinates,
        compliance,
        sensitiveScreening,
        generatedAt,
      },
      {
        tenantId: params.tenantId || 'public',
        valuationZar: params.valuationZar && params.valuationZar > 0 ? params.valuationZar : 0,
        monthlyRatesZar: 0,
        generatedByUserId: params.generatedByUserId,
      }
    );

    const pdfBinarySha256 = sealed.sealRecord.pdfBinarySha256 ?? computeArtifactDigest(sealed.pdfBytes);
    const blobPath = await deps.blobStore.uploadPdf(sealed.sealRecord.id, sealed.pdfBytes, {
      sealId: sealed.sealRecord.id,
      shortCode: sealed.sealRecord.shortCode,
      pdfBinarySha256,
      erfNumber: sealed.sealRecord.erfNumber,
      suburb: sealed.sealRecord.allotmentArea,
      profile: params.profile,
    });

    await deps.sealStore.saveSeal(sealed.sealRecord);

    return {
      sealRecord: sealed.sealRecord,
      pdfBytes: sealed.pdfBytes,
      pdfBinarySha256,
      blobPath,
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
    profile: params.profile as FeasibilityDossierProfile,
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
