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
 *   - 2026-12-28: Added server-side parcel valuation hydration via
 *     parcelValuationHydrationService and real Tier 2 PermitWise evaluation
 *     (OpportunityScoringService, StatutoryHardBlockerService, DepartureDeltaService).
 *   - 2026-12-21: Created to replace the 404 ARTIFACT_NOT_STORED stub with
 *     real sealed PDF generation, ReportSealStore persistence, and Azure Blob delivery.
 *
 * AI AGENT NOTES:
 *   - Stored PDF bytes MUST match pdfBinarySha256 in ReportSealStore.
 *   - Never return JSON masquerading as application/pdf.
 * ============================================================
 */

import { buildDossierPdfFromPayload } from '../../services/dossierPdfService.js';
import {
  FeasibilityDossierService,
  type DossierDepartureStatus,
  type DossierProfile,
  type DossierScoringStatus,
  type FeasibilityDossierOptions,
} from '../../services/permitwise/FeasibilityDossierService.js';
import {
  OpportunityScoringService,
} from '../../services/permitwise/OpportunityScoringService.js';
import {
  StatutoryHardBlockerService,
  type SpatialBlockerContext,
} from '../../services/permitwise/StatutoryHardBlockerService.js';
import {
  DepartureDeltaService,
  type ProposedBuildingEnvelope,
} from '../../services/permitwise/DepartureDeltaService.js';
import { getDmsZoningRules } from '../../services/permitwise/dms2015RulesMatrix.js';
import {
  canonicalizeObject,
  computeArtifactDigest,
} from '../../services/reports/ReportSealEngine.js';
import { ReportSealStore } from '../../services/reports/ReportSealStore.js';
import type { ReportSealRecord } from '../../services/reports/types.js';
import type { ErfRecord } from '../../types/spatial.js';
import {
  hydrateAuthorizedParcelValuation,
  type FirestoreLike,
  type HydratedParcelSpatialContext,
  type HydratedParcelValuation,
  type ParcelValuationHydrationDeps,
  type ValuationHydrationSource,
} from './parcelValuationHydrationService.js';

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

export interface AzureBlobStoreConfig {
  connectionString: string;
  container: string;
}

export function buildCommercialBlobPath(sealId: string): string {
  const cleanId = sealId.toLowerCase().trim().replace(/[^a-f0-9_-]/g, '');
  if (!cleanId) {
    throw new Error('Invalid sealId for blob path');
  }
  return `commercial-dossiers/${cleanId}.pdf`;
}

export class AzureArtifactBlobStore implements ArtifactBlobStore {
  constructor(private config: AzureBlobStoreConfig) {}

  private async getContainerClient() {
    const sdk = await import('@azure/storage-blob');
    const service = sdk.BlobServiceClient.fromConnectionString(this.config.connectionString);
    return service.getContainerClient(this.config.container);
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

    const exists = await blockBlobClient.exists();
    if (!exists) {
      return null;
    }

    return blockBlobClient.downloadToBuffer();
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
  valuationSource?: ValuationHydrationSource;
  valuationProvenance?: string;
  spatialContext?: HydratedParcelSpatialContext;
  proposal?: ProposedBuildingEnvelope;
  coordinates?: [number, number] | null;
  tenantId?: string;
  generatedByUserId?: string;
  fixedTimestamp?: string;
}

export interface FulfillSealedDossierResult {
  sealRecord: ReportSealRecord;
  pdfBytes: Uint8Array;
  pdfBinarySha256: string;
  blobPath: string;
}

export interface FulfillSealedDossierDeps {
  sealStore: ReportSealStore;
  blobStore: ArtifactBlobStore;
  /** Optional Firestore handle for server-side valuation & spatial hydration when not pre-hydrated. */
  db?: FirestoreLike | null;
  /** Optional custom hydration function (useful for tests or cleared GV sources). */
  hydrateValuationFn?: (
    input: { sg26Code?: string; erfNumber?: string; suburb?: string },
    deps: ParcelValuationHydrationDeps
  ) => Promise<HydratedParcelValuation>;
  hydrationTimeoutMs?: number;
  fetchClearedGvValuation?: ParcelValuationHydrationDeps['fetchClearedGvValuation'];
  isCommercialClearanceApproved?: boolean;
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

function buildTier2EvaluationOptions(args: {
  sg26Code: string;
  zoningCode: string;
  extentM2: number | null;
  spatialContext?: HydratedParcelSpatialContext;
  proposal?: ProposedBuildingEnvelope;
}): Partial<FeasibilityDossierOptions> {
  const { sg26Code, zoningCode, extentM2, spatialContext, proposal } = args;
  const normalizedZone = zoningCode.trim().toUpperCase();
  const hasServerSpatial = Boolean(spatialContext?.hasServerVerifiedSpatial);

  const blockerContext: SpatialBlockerContext = {
    isHeritageProtected: spatialContext?.isHeritageProtected,
    isHeritageGrade1Or2: spatialContext?.isHeritageGrade1Or2,
    heritageGrade: spatialContext?.heritageGrade,
    isStructureAge60Plus: spatialContext?.isStructureAge60Plus,
    structureAgeYears: spatialContext?.structureAgeYears,
    isCoastalHazardZone: spatialContext?.isCoastalHazardZone,
    isCoastalSetbackZone: spatialContext?.isCoastalSetbackZone,
    isFloodLineHazard: spatialContext?.isFloodLineHazard,
    hasRoadReservation: spatialContext?.hasRoadReservation,
    hasCriticalInfrastructureMoratorium: spatialContext?.hasCriticalInfrastructureMoratorium,
    infrastructureTier: spatialContext?.infrastructureTier,
    slopePercentage: spatialContext?.slopePct,
    isProtectedNatureReserve: spatialContext?.isProtectedNatureReserve,
    evidenceProvenance: hasServerSpatial ? 'SERVER_VERIFIED_SPATIAL' : 'USER_SUPPLIED_UNVERIFIED',
  };

  // Always run StatutoryHardBlockerService even if zoning is unresolved
  const blockerAssessment = StatutoryHardBlockerService.evaluate(sg26Code, blockerContext, {
    additionalUnits: proposal?.expectedUnits ?? 1,
  });

  const activeFatalNames = blockerAssessment.findings
    .filter((f) => f.active && f.severity === 'FATAL_BLOCKER')
    .map((f) => `${f.name} (${f.statute})`);

  const dmsRules = normalizedZone ? getDmsZoningRules(normalizedZone) : null;
  const zoningRecognized = Boolean(dmsRules && dmsRules.category !== 'OTHER');
  const hasValidExtent = typeof extentM2 === 'number' && Number.isFinite(extentM2) && extentM2 > 0;

  if (!zoningRecognized || !hasValidExtent || !dmsRules) {
    return {
      opportunityScore: null,
      zoningCapacityScore: null,
      accessibilityScore: null,
      climateResilienceScore: null,
      scoringStatus: 'UNAVAILABLE',
      scoringProvenance: !zoningRecognized
        ? 'Unavailable — Resolved DMS 2015 zoning is required for opportunity scoring'
        : 'Unavailable — Verified parcel extent is required for opportunity scoring',
      departuresCount: null,
      hardBlockers: activeFatalNames,
      departuresStatus: 'UNAVAILABLE',
      blockerVerdict: blockerAssessment.verdict,
      departuresProvenance: !zoningRecognized
        ? 'Unavailable — Resolved DMS 2015 zoning is required for Section 42 departure screening'
        : 'Unavailable — Verified parcel extent is required for Section 42 departure screening',
    };
  }

  // 1. Real OpportunityScoringService evaluation
  const opportunityResult = OpportunityScoringService.evaluateOpportunity({
    sg26: sg26Code,
    siteAreaSqm: extentM2,
    baseZoningCode: normalizedZone,
    existingBuiltGfaSqm: spatialContext?.existingBuiltGfaSqm,
    parkingZone: spatialContext?.parkingZone,
    transitDistanceM: spatialContext?.transitDistanceM,
    infrastructureTier: spatialContext?.infrastructureTier,
    slopePct: spatialContext?.slopePct,
    synergyTier: spatialContext?.synergyTier,
    evidenceProvenance: hasServerSpatial ? 'AUTHORITATIVE_CADASTRE' : 'USER_SUPPLIED_UNVERIFIED',
    provenanceSetByServer: hasServerSpatial,
    spatialContext: spatialContext
      ? {
          isHeritageProtected:
            spatialContext.isHeritageProtected ?? spatialContext.isHeritageGrade1Or2,
          heritageGrade:
            spatialContext.heritageGrade ?? (spatialContext.isHeritageGrade1Or2 ? 'Grade 1' : undefined),
          isCoastalSetbackZone:
            spatialContext.isCoastalHazardZone ?? spatialContext.isCoastalSetbackZone,
          isFloodLineHazard: spatialContext.isFloodLineHazard,
          hasRoadReserveRestriction: spatialContext.hasRoadReservation,
          hasCriticalInfrastructureMoratorium: spatialContext.hasCriticalInfrastructureMoratorium,
          additionalUnits: proposal?.expectedUnits ?? 1,
        }
      : undefined,
  });

  // 2. Real DepartureDeltaService evaluation against either supplied proposal or DMS 2015 baseline envelope
  const effectiveProposal: ProposedBuildingEnvelope = proposal ?? {
    proposedHeightM: dmsRules.maxHeightM,
    proposedFloorFactor: dmsRules.maxFloorFactor,
    proposedCoveragePct: dmsRules.maxCoveragePct,
    proposedStreetSetbackM: dmsRules.streetSetbackM ?? 3.5,
    proposedCommonSetbackM: dmsRules.commonSetbackM ?? 3.0,
    expectedUnits: 1,
  };

  const departureResult = DepartureDeltaService.evaluateDepartures(
    sg26Code,
    normalizedZone,
    effectiveProposal,
    {
      areaSqm: extentM2,
      isHeritage: spatialContext?.isHeritageProtected ?? spatialContext?.isHeritageGrade1Or2,
      isHeritageGrade1Or2: spatialContext?.isHeritageGrade1Or2,
      heritageGrade:
        spatialContext?.heritageGrade ?? (spatialContext?.isHeritageGrade1Or2 ? 'Grade 1' : undefined),
      isCoastalSetback: spatialContext?.isCoastalHazardZone,
      isCoastalSetbackZone: spatialContext?.isCoastalSetbackZone,
      isFloodline100Yr: spatialContext?.isFloodLineHazard,
      hasRoadReservation: spatialContext?.hasRoadReservation,
    }
  );

  // Merge active fatal blockers from both services (deduplicated)
  const departureBlockerNames = departureResult.hardBlockers
    .filter((b) => b.active)
    .map((b) => `${b.name} (${b.statute})`);
  const combinedHardBlockers = Array.from(new Set([...activeFatalNames, ...departureBlockerNames]));

  // Apply statutory blocker cap if blocker assessment flagged a fatal blocker (e.g. nature reserve / sewer moratorium)
  const effectiveOpportunityScore =
    blockerAssessment.scoreCap !== null
      ? Math.min(opportunityResult.opportunityScore, blockerAssessment.scoreCap)
      : opportunityResult.opportunityScore;

  const hasAuthoritativeScoringDims = Object.values(opportunityResult.dimensionProvenance).some(
    (src) => src === 'AUTHORITATIVE'
  );
  const scoringStatus: DossierScoringStatus = hasAuthoritativeScoringDims ? 'COMPUTED' : 'PROVISIONAL';
  const scoringProvenance = hasAuthoritativeScoringDims
    ? 'Computed from resolved DMS 2015 zoning, parcel extent, and authorized spatial context (unmapped dimensions marked provisional)'
    : 'Provisional Screening — Computed from resolved DMS 2015 zoning & parcel extent with default baseline assumptions where spatial layers are unmapped';

  const departuresStatus: DossierDepartureStatus =
    proposal && hasServerSpatial ? 'VERIFIED' : 'PROVISIONAL_SCREENING';
  const departuresProvenance = proposal
    ? `Evaluated submitted building envelope against DMS 2015 ${normalizedZone} limits (${blockerAssessment.verdict})`
    : `Provisional baseline envelope check against DMS 2015 ${normalizedZone} limits (no custom building plan submitted; ${
        blockerAssessment.verdict === 'INSUFFICIENT_EVIDENCE'
          ? 'core statutory blocker layers unverified'
          : blockerAssessment.verdict
      })`;

  return {
    opportunityScore: effectiveOpportunityScore,
    zoningCapacityScore: opportunityResult.subScores.zoningHeadroom,
    accessibilityScore: opportunityResult.subScores.transitAccessibility,
    climateResilienceScore: opportunityResult.subScores.slopeBuildability,
    scoringStatus,
    scoringProvenance,
    departuresCount: departureResult.departuresRequiredCount,
    hardBlockers: combinedHardBlockers,
    departuresStatus,
    blockerVerdict: blockerAssessment.verdict,
    departuresProvenance,
  };
}

/**
 * Generates the sealed PDF dossier, computes its SHA-256 digest, persists the
 * seal record in ReportSealStore, and uploads the exact PDF bytes to Azure Blob Storage.
 */
export async function fulfillAndStoreSealedDossier(
  params: FulfillSealedDossierParams,
  deps: FulfillSealedDossierDeps
): Promise<FulfillSealedDossierResult> {
  const erfNumber = String(params.erfNumber || '').trim();
  const suburb = String(params.suburb || 'Cape Town').trim();
  const coordinates = resolveSafeCoordinates(params.coordinates);
  const sg26Code =
    params.sg26Code || `C01600000000${erfNumber.replace(/[^0-9]/g, '').padStart(8, '0')}00000`;

  // Hydrate municipal valuation & optional spatial context when not pre-supplied
  const hasExplicitValuation =
    typeof params.valuationZar === 'number' && Number.isFinite(params.valuationZar) && params.valuationZar > 0;
  let hydrated: HydratedParcelValuation | null = null;
  if (!hasExplicitValuation && (deps.db || deps.hydrateValuationFn || deps.fetchClearedGvValuation)) {
    const hydrateFn = deps.hydrateValuationFn ?? hydrateAuthorizedParcelValuation;
    hydrated = await hydrateFn(
      { sg26Code, erfNumber, suburb },
      {
        db: deps.db,
        timeoutMs: deps.hydrationTimeoutMs,
        fetchClearedGvValuation: deps.fetchClearedGvValuation,
        isCommercialClearanceApproved: deps.isCommercialClearanceApproved,
      }
    );
  }

  const resolvedValuationZar = hasExplicitValuation
    ? Math.round(params.valuationZar!)
    : hydrated?.valuationZar ?? 0;

  const resolvedValuationProvenance =
    params.valuationProvenance ??
    (hasExplicitValuation
      ? params.valuationSource === 'cleared-coct-gv'
        ? 'Authoritative Municipal Roll (Cleared CoCT GV Source)'
        : 'Authoritative Municipal Roll (Authorized Parcel Store)'
      : hydrated?.valuationProvenanceLabel ?? 'Unavailable — Not Assessed on General Valuation Roll');

  const resolvedZoningCode = String(params.zoningCode || hydrated?.zoningCode || '').trim();
  const resolvedExtentM2 =
    typeof params.extentM2 === 'number' && Number.isFinite(params.extentM2) && params.extentM2 > 0
      ? params.extentM2
      : typeof hydrated?.extentM2 === 'number' && hydrated.extentM2 > 0
      ? hydrated.extentM2
      : null;
  const resolvedSpatialContext = params.spatialContext ?? hydrated?.spatialContext;

  const erfRecord: ErfRecord = {
    id: sg26Code,
    propertyId: sg26Code,
    erfNumber,
    suburb,
    allotmentArea: suburb,
    address: params.address || `Erf ${erfNumber}, ${suburb}`,
    zoning: resolvedZoningCode,
    areaSqm: resolvedExtentM2 ?? 500,
    lastValuation: resolvedValuationZar > 0 ? resolvedValuationZar : 0,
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

  const tier2EvalOptions =
    params.profile === 'TIER_2_FEASIBILITY'
      ? buildTier2EvaluationOptions({
          sg26Code,
          zoningCode: resolvedZoningCode,
          extentM2: resolvedExtentM2,
          spatialContext: resolvedSpatialContext,
          proposal: params.proposal,
        })
      : {};

  const dossierPayload = await FeasibilityDossierService.generateDossier(erfRecord, {
    profile: params.profile,
    tenantId: params.tenantId || 'public',
    fixedTimestamp: params.fixedTimestamp,
    valuationProvenance: resolvedValuationProvenance,
    ...tier2EvalOptions,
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
