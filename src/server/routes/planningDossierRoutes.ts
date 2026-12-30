/**
 * ============================================================
 * FILE: src/server/routes/planningDossierRoutes.ts
 * PURPOSE:
 *   Handler factory for POST /api/planning/dossier/generate, extracted
 *   verbatim from server.ts as modularization slice S3. Tenant resolution,
 *   input defaults, Null-Island rejection, statutory-rate delegation,
 *   suitability scoring, SHA-256 attestation, PDF layout, seal persistence,
 *   ledger write and response shape are unchanged.
 *
 * RESPONSIBILITIES:
 *   - Resolve tenant identity via the injected claims-first helper
 *   - Validate/deduce dossier inputs and reject Null-Island anchors
 *   - Compute suitability and CoCT statutory rates via canonical services
 *   - Render the certified A4 dossier with pdf-lib and hash its canonical JSON
 *   - Persist the seal and export usage, and record the verification ledger
 *
 * ARCHITECTURE ROLE:
 *   Backend route module for the Express host in server.ts. Registration,
 *   planningLimiter, requireAuth and dossierEntitlementMiddleware stay inline
 *   so the 24-hour HMAC token gate and middleware order are untouched.
 *
 * KEY ELEMENTS:
 *   - PlanningDossierDependencies
 *   - PlanningDossierPdfBuildInput
 *   - buildPlanningDossierPdf
 *   - createPlanningDossierHandler
 *
 * DEPENDENCIES:
 *   - express (RequestHandler), node:crypto, pdf-lib (dynamic import)
 *   - ../../services/pdf/pdfDocumentEngine.ts (PdfDocumentEngine, PdfDrawRecord)
 *   - ../../services/planning/HousingSuitabilityService.ts
 *   - ../../services/SpatialComputationService.ts (coctFY2025)
 *   - ../../services/branding/enterpriseEligibility.ts
 *   - ../../services/branding/pdfBrandingAdapter.ts (computeContrastRatio, buildBrandedFilename, embedBrandingLogoInPdf)
 *   - ../../services/reports/{ReportSealStore,ReportSealEngine}.ts
 *   - ../../services/billing/SubscriptionStore.ts
 *   - injected: getDb, sanitizeAgentText, clampInt, planningError,
 *     resolvePlanningTenant, verificationLedger
 *
 * DATA FLOW:
 *   Input: authenticated, entitlement-gated JSON dossier request.
 *   Output: attested PDF base64 plus SHA-256 digest, seal and metadata.
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Consolidated PDF rendering onto PdfDocumentEngine via pure
 *     buildPlanningDossierPdf with WCAG AA banner/card contrast tokens,
 *     wrapped criteria and disclaimers, and dynamic finalizeFooters clearance.
 *   - 2026-12-29: Added validated optional strHospitality appendix parameters to
 *     createPermitwiseDossierCompileHandler for Tier 2 STR compliance & rates appendices.
 *   - 2026-12-25: Added createPermitwiseDossierCompileHandler for
 *     POST /api/permitwise/parcels/:sg26/dossier/compile so feasibility dossier
 *     compilation and SHA-256 sealing run exclusively server-side under Node.js.
 *   - 2026-12-24: Widened PlanningDossierDependencies.verificationLedger to
 *     VerificationLedgerWritable so both DossierVerificationLedger and Map
 *     callers/tests remain compatible without changing runtime behavior.
 *   - The in-memory verification ledger is shared with the verify routes that
 *     remain in server.ts, so it is injected rather than duplicated.
 *   - Never hardcode a statutory rate; coctFY2025() is the sole source.
 *
 * AI AGENT NOTES:
 *   - Tenant identity must come from resolvePlanningTenant, never headers.
 *   - Keep the NULL_ISLAND error string and the exact canonical payload keys;
 *     changing them changes the attested digest.
 * ============================================================
 */

import type { RequestHandler } from 'express';
import crypto from 'crypto';
import { HousingSuitabilityService, DEFAULT_HOUSING_WEIGHTS } from '../../services/planning/HousingSuitabilityService.ts';
import { coctFY2025 } from '../../services/SpatialComputationService.ts';
import { resolveServerTenantBranding } from '../../services/branding/enterpriseEligibility.ts';
import {
  buildBrandedFilename,
  computeContrastRatio,
  embedBrandingLogoInPdf,
} from '../../services/branding/pdfBrandingAdapter.ts';
import type {
  BrandingResolvedColors,
  ResolvedPdfBranding,
} from '../../services/branding/types.ts';
import {
  A4_PAGE_HEIGHT,
  A4_PAGE_WIDTH,
  PdfDocumentEngine,
  type PdfDrawRecord,
} from '../../services/pdf/pdfDocumentEngine.ts';
import type { HousingSuitabilityScore } from '../../types/planning.ts';
import { ReportSealStore } from '../../services/reports/ReportSealStore.ts';
import { SubscriptionStore } from '../../services/billing/SubscriptionStore.ts';
import { deriveShortCode } from '../../services/reports/ReportSealEngine.ts';
import { buildAndSealProvincialFarmDossier } from '../../services/reports/provincialFarmDossierSeal.ts';
import {
  FeasibilityDossierService,
  type DossierProfile,
  type StrDossierAppendixOptions,
} from '../../services/permitwise/FeasibilityDossierService.ts';
import {
  isNullIsland,
  isWithinWgs84Bounds,
  NULL_ISLAND_EPSILON_EXACT,
} from '../../utils/coordinateGuards.ts';
import type { ErfRecord } from '../../types/spatial.ts';
import type { VerificationLedgerWritable } from './dossierVerificationLedger.ts';

export interface PlanningDossierDependencies {
  getDb: () => any;
  sanitizeAgentText: (value: string, max?: number) => string;
  clampInt: (value: unknown, fallback: number, min: number, max: number) => number;
  planningError: (res: any, err: any) => void;
  resolvePlanningTenant: (req: any) => Promise<{ tenantId: string }>;
  verificationLedger: VerificationLedgerWritable;
  /** Optional layout telemetry callback for automated regression testing. */
  onDrawRecords?: (records: readonly PdfDrawRecord[]) => void;
}

export interface PlanningDossierPdfBuildInput {
  erfNumber: string;
  suburb: string;
  zoningCode: string;
  extentM2: number;
  valuationZar: number;
  monthlyRatesZar: number;
  utilityEstimateZar: number;
  coordLng: number;
  coordLat: number;
  tenantId: string;
  timestamp: string;
  sha256Digest: string;
  score: HousingSuitabilityScore;
  resolvedBranding: ResolvedPdfBranding;
}

export const PLANNING_DOSSIER_STATUTORY_DISCLAIMER =
  'STATUTORY ADVISORY: This cryptographic dossier compiles statutory municipal data under the City of Cape Town Municipal Planning By-Law (MPBL 2015/2019) and Surveyor-General cadastre records. All calculations reflect City of Cape Town sliding statutory tariff bands. This document constitutes an analytical planning pre-feasibility report and does not substitute for formal statutory council approval.';

const PLANNING_CARD_BG_RGB: BrandingResolvedColors = { r: 0.96, g: 0.97, b: 0.98 };
const PLANNING_SURFACE_900_RGB: BrandingResolvedColors = { r: 0.06, g: 0.09, b: 0.16 };
const PLANNING_SURFACE_600_RGB: BrandingResolvedColors = { r: 0.28, g: 0.33, b: 0.42 };
const PLANNING_SUCCESS_RGB: BrandingResolvedColors = { r: 0.02, g: 0.44, b: 0.25 };

/**
 * Resolves a WCAG 2.1 AA (>= 4.5:1) accent ink on light card backgrounds (`cardBg`),
 * falling back to dark slate ink (`surface900`) when the tenant primary brand color
 * does not achieve at least 4.5:1 contrast.
 */
export function resolvePlanningCardAccentRgb(
  primaryRgb: BrandingResolvedColors
): BrandingResolvedColors {
  return computeContrastRatio(primaryRgb, PLANNING_CARD_BG_RGB) >= 4.5
    ? primaryRgb
    : PLANNING_SURFACE_900_RGB;
}

/**
 * Pure PdfDocumentEngine builder for the certified A4 portrait planning due diligence dossier.
 */
export async function buildPlanningDossierPdf(
  input: PlanningDossierPdfBuildInput
): Promise<{ pdfBytes: Uint8Array; drawRecords: readonly PdfDrawRecord[] }> {
  const { PDFDocument, rgb, StandardFonts } = await import('pdf-lib');
  const pdfDoc = await PDFDocument.create();
  const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);

  const { resolvedBranding, score } = input;
  const primary = rgb(
    resolvedBranding.primaryRgb.r,
    resolvedBranding.primaryRgb.g,
    resolvedBranding.primaryRgb.b
  );
  const bannerTitleRgb = resolvedBranding.primaryOnColorRgb ?? resolvedBranding.headerTextRgb;
  const bannerSubtitleRgb = resolvedBranding.primaryOnColorMutedRgb ?? resolvedBranding.headerSubtextRgb;
  const primaryOnColor = rgb(bannerTitleRgb.r, bannerTitleRgb.g, bannerTitleRgb.b);
  const primaryOnColorMuted = rgb(
    bannerSubtitleRgb.r,
    bannerSubtitleRgb.g,
    bannerSubtitleRgb.b
  );
  const cardAccentRgb = resolvePlanningCardAccentRgb(resolvedBranding.primaryRgb);
  const cardAccent = rgb(cardAccentRgb.r, cardAccentRgb.g, cardAccentRgb.b);

  const surface900 = rgb(
    PLANNING_SURFACE_900_RGB.r,
    PLANNING_SURFACE_900_RGB.g,
    PLANNING_SURFACE_900_RGB.b
  );
  const surface600 = rgb(
    PLANNING_SURFACE_600_RGB.r,
    PLANNING_SURFACE_600_RGB.g,
    PLANNING_SURFACE_600_RGB.b
  );
  const border = rgb(0.85, 0.88, 0.92);
  const cardBg = rgb(PLANNING_CARD_BG_RGB.r, PLANNING_CARD_BG_RGB.g, PLANNING_CARD_BG_RGB.b);
  const white = rgb(1, 1, 1);
  const successColor = rgb(
    PLANNING_SUCCESS_RGB.r,
    PLANNING_SUCCESS_RGB.g,
    PLANNING_SUCCESS_RGB.b
  );
  const footerTextLight = rgb(0.84, 0.88, 0.92);
  const footerTitleLight = rgb(0.94, 0.96, 0.99);
  const agencyDisplayName = resolvedBranding.displayName;

  const engine = new PdfDocumentEngine({
    pdfDoc,
    fontRegular: font,
    fontBold,
    rgb,
    pageWidth: A4_PAGE_WIDTH,
    pageHeight: A4_PAGE_HEIGHT,
    marginX: 32,
    reservedFooterHeight: 56,
    continuationTopMargin: 36,
  });

  const embeddedLogo = await embedBrandingLogoInPdf(pdfDoc, resolvedBranding, {
    maxWidth: 34,
    maxHeight: 34,
  });

  // Header Banner
  engine.drawHeaderBar({
    backgroundColor: primary,
    titleColor: primaryOnColor,
    subtitleColor: primaryOnColorMuted,
    title: agencyDisplayName.toUpperCase(),
    subtitle: 'CRYPTOGRAPHIC DUE DILIGENCE DOSSIER & STATUTORY PLANNING ASSESSMENT',
    titleSize: 13,
    subtitleSize: 7.5,
    minHeight: 58,
    bottomGap: 14,
    logo: embeddedLogo,
  });

  // Cryptographic Attestation Block
  engine.drawSealBox({
    title: 'IMMUTABLE CRYPTOGRAPHIC VERIFICATION SEAL (SHA-256)',
    leftLines: [
      { text: `DIGEST: ${input.sha256Digest}`, size: 6.8, color: surface900 },
      {
        text: `ATTESTATION: VERIFIED AUTHENTIC  ·  ISSUED AT: ${input.timestamp}  ·  TENANT: ${input.tenantId}`,
        bold: true,
        size: 6.5,
        color: successColor,
      },
    ],
    caption: `Verify integrity: /api/planning/dossier/verify/${input.sha256Digest.slice(0, 16)}...`,
    backgroundColor: cardBg,
    accentColor: primary,
    borderColor: border,
    titleColor: cardAccent,
    defaultTextColor: surface900,
    captionColor: surface600,
    paddingX: 12,
    paddingY: 8,
    bottomGap: 14,
  });

  // Section 1: Cadastral & Statutory Property Profile
  engine.drawSectionHeading({
    text: '1. CADASTRAL & STATUTORY PROFILE',
    color: surface900,
    dividerColor: border,
    size: 9,
    bottomGap: 8,
  });

  engine.drawStatsGrid({
    columns: 2,
    layout: 'stacked',
    labelColor: surface600,
    valueColor: surface900,
    labelSize: 6.2,
    valueSize: 8,
    columnGap: 14,
    rowGap: 6,
    bottomGap: 14,
    rows: [
      { label: 'ERF NUMBER', value: `Erf ${input.erfNumber}` },
      { label: 'SUBURB / METRO', value: input.suburb },
      {
        label: 'PARCEL EXTENT',
        value: `${input.extentM2.toLocaleString()} m² (${(input.extentM2 / 10000).toFixed(2)} ha)`,
      },
      { label: 'ZONING CODE', value: input.zoningCode },
      { label: 'VALUATION (GV2025)', value: `R ${input.valuationZar.toLocaleString()}` },
      { label: 'EST. RATES / MO', value: `R ${input.monthlyRatesZar.toLocaleString()}` },
      { label: 'EST. UTILITIES / MO', value: `R ${input.utilityEstimateZar.toLocaleString()}` },
      {
        label: 'COORDINATES',
        value: `[${input.coordLng.toFixed(4)}, ${input.coordLat.toFixed(4)}] EPSG:4326`,
      },
    ],
  });

  // Section 2: Multi-Criteria Suitability (MCDA) Scorecard
  engine.drawSectionHeading({
    text: '2. MULTI-CRITERIA DECISION ANALYSIS (MCDA) SUITABILITY',
    color: surface900,
    dividerColor: border,
    size: 9,
    bottomGap: 8,
  });

  engine.drawAlertBanner({
    title: `COMPOSITE SCORE: ${score.compositeScore}/100`,
    body: `TIER: ${score.tier.toUpperCase()}  ·  PROJECTED YIELD: ${score.estimatedHousingYieldUnits} UNITS`,
    backgroundColor: cardBg,
    borderColor: border,
    titleColor: cardAccent,
    bodyColor: surface900,
    titleSize: 11,
    bodySize: 8,
    paddingX: 12,
    paddingY: 8,
    bottomGap: 10,
  });

  engine.drawParagraphs({
    text: 'CRITERIA CONTRIBUTIONS & CONSTRAINT EVALUATION:',
    color: surface600,
    size: 7,
    boldFirstLine: true,
    bottomGap: 6,
  });

  engine.drawWrappedTable({
    columns: [
      { header: 'Criterion', width: 130, align: 'left' },
      { header: 'Score & Weight', width: 102, align: 'left' },
      { header: 'Contribution & Constraints', width: engine.contentWidth - 232, align: 'left' },
    ],
    rows: score.breakdown.map((b) => ({
      cells: [
        { text: String(b.criterion).toUpperCase(), bold: true, color: surface900 },
        { text: `Score: ${b.rawScore}/100 (Wt: ${b.weight})`, color: surface600 },
        { text: String(b.contributionNote), color: surface900 },
      ],
    })),
    headerBg: surface900,
    headerTextColor: white,
    borderColor: border,
    rowBg: white,
    altRowBg: cardBg,
    textColor: surface900,
    mutedColor: surface600,
    fontSize: 6.5,
    headerFontSize: 6.2,
    cellPaddingX: 6,
    cellPaddingY: 4,
    lineHeight: 8.8,
    headerHeight: 16,
    bottomGap: 12,
  });

  // Section 3: Statutory Compliance & Legal Disclaimer
  engine.drawSectionHeading({
    text: '3. STATUTORY COMPLIANCE & LEGAL NOTICE',
    color: surface900,
    dividerColor: border,
    size: 9,
    bottomGap: 8,
    keepWithNextHeight: 36,
  });

  engine.drawParagraphs({
    text: PLANNING_DOSSIER_STATUTORY_DISCLAIMER,
    color: surface600,
    size: 6.5,
    lineHeight: 9.5,
    bottomGap: 10,
  });

  // Footer with Non-Negotiable Cryptographic Seal Attestation Badge & Dynamic Disclaimer Clearance
  engine.finalizeFooters({
    barColor: surface900,
    dividerColor: border,
    noticeText: `${agencyDisplayName.toUpperCase()}  ·  VERIFIED BY CAPEWISE TRUST LEDGER`,
    noticeColor: footerTextLight,
    verificationText: `SHA-256: ${input.sha256Digest.slice(0, 16)}...`,
    verificationColor: footerTitleLight,
    pageNumberColor: footerTextLight,
    noticeSize: 6.2,
    verificationSize: 6.2,
    customDisclaimer: resolvedBranding.customDisclaimer ?? undefined,
    disclaimerColor: surface600,
    disclaimerSize: 6.2,
    disclaimerMaxLines: 6,
  });

  const pdfBytes = await pdfDoc.save();
  return { pdfBytes, drawRecords: engine.getDrawRecords() };
}

export function createPlanningDossierHandler(deps: PlanningDossierDependencies): RequestHandler {
  const {
    getDb,
    sanitizeAgentText,
    clampInt,
    planningError,
    resolvePlanningTenant,
    verificationLedger,
    onDrawRecords,
  } = deps;
  return async (req, res) => {
    try {
      const { tenantId } = await resolvePlanningTenant(req);
      const raw = req.body || {};
      const erfNumber = String(raw.erfNumber || raw.parcelId || '1042').replace(/^erf\s*/i, '').trim();
      const suburb = sanitizeAgentText(raw.suburb || 'Cape Town Metro', 80);
      const zoningCode = String(raw.zoningCode || 'GB1').toUpperCase();
      const extentM2 = clampInt(raw.extentM2, 750, 10, 5000000);
      const valuationZar = clampInt(raw.valuationZar, 3500000, 10000, 1000000000);
      
      let coordLng = 18.4241;
      let coordLat = -33.9249;
      if (Array.isArray(raw.coordinates) && raw.coordinates.length === 2) {
        coordLng = Number(raw.coordinates[0]);
        coordLat = Number(raw.coordinates[1]);
      } else if (raw.coordinates && typeof raw.coordinates === 'object') {
        coordLng = Number(raw.coordinates.lng ?? raw.coordinates.lon ?? 18.4241);
        coordLat = Number(raw.coordinates.lat ?? -33.9249);
      }

      if (coordLng === 0 && coordLat === 0) {
        return res.status(400).json({ success: false, error: 'Spatial operations cannot be anchored on Null Island [0,0]', code: 'NULL_ISLAND' });
      }

      const isProvincialFarmRequest =
        raw.jurisdictionMode === 'provincial_farm' ||
        raw.isProvincialFarm === true ||
        Boolean(raw.PRCL_KEY || raw.prclKey || raw.FARM_NAME || raw.farmName);

      if (isProvincialFarmRequest) {
        const timestamp = new Date().toISOString();
        const farmProperties: Record<string, unknown> = {
          ...(raw.properties && typeof raw.properties === 'object' ? raw.properties : {}),
          PRCL_KEY: raw.PRCL_KEY ?? raw.prclKey ?? raw.parcelId,
          FARM_NAME: raw.FARM_NAME ?? raw.farmName,
          PORTION_NO: raw.PORTION_NO ?? raw.portionNo ?? erfNumber,
          RD_name: raw.RD_name ?? raw.rdName,
          DISTRICT: raw.DISTRICT ?? raw.district,
          MUNICNAME: raw.MUNICNAME ?? raw.municipality ?? raw.suburb,
          CSG_link: raw.CSG_link ?? raw.csgLink,
          AREA_M2: raw.AREA_M2 ?? raw.areaM2 ?? extentM2,
          ZONING: raw.zoningCode ?? raw.zoning ?? 'Agricultural',
          isProvincialFarm: true,
          jurisdictionMode: 'provincial_farm',
        };

        const sealed = await buildAndSealProvincialFarmDossier(
          {
            properties: farmProperties,
            coordinates: [coordLng, coordLat],
            ndvi: raw.ndvi ?? null,
            wildfire: raw.wildfire ?? null,
            generatedAt: timestamp,
          },
          {
            tenantId,
            generatedByUserId: (req as any).auth?.identity?.uid,
          },
        );

        const db = getDb();
        if (db) {
          try {
            const sealStore = new ReportSealStore({ db });
            await sealStore.saveSeal(sealed.sealRecord);
            if ((req as any).auth?.identity?.role !== 'super_admin' && !(req as any).isTokenEntitled) {
              const subStore = new SubscriptionStore({ db });
              await subStore.recordExportUsage(tenantId);
            }
          } catch (sealErr) {
            console.warn('[SEAL] Failed to persist provincial farm report seal to Firestore:', sealErr);
          }
        }

        const dossierId = `CW-FARM-${sealed.sealRecord.shortCode}`;
        const safeFarmSlug = (sealed.model.farmMetadata?.prclKey || erfNumber || 'farm')
          .replace(/[^a-zA-Z0-9_-]/g, '_');
        const filename = `CapeWise_Provincial_Farm_Dossier_${safeFarmSlug}.pdf`;
        const pdfBase64 = Buffer.from(sealed.pdfBytes).toString('base64');

        verificationLedger.set(sealed.sealRecord.id.toLowerCase(), {
          dossierId,
          sha256Digest: sealed.sealRecord.id.toUpperCase(),
          canonicalPayload: sealed.sealRecord.canonicalJson,
          metadata: {
            jurisdictionMode: 'provincial_farm',
            prclKey: sealed.model.farmMetadata?.prclKey ?? null,
            farmName: sealed.model.farmMetadata?.farmName ?? null,
            pdfBinarySha256: sealed.sealRecord.pdfBinarySha256 ?? null,
          },
          createdAt: timestamp,
          tenantId,
        });

        return res.json({
          success: true,
          jurisdictionMode: 'provincial_farm',
          dossierId,
          sha256Digest: sealed.sealRecord.id.toUpperCase(),
          pdfBinarySha256: sealed.sealRecord.pdfBinarySha256 ?? null,
          shortCode: sealed.sealRecord.shortCode,
          filename,
          certificate: {
            sha256Digest: sealed.sealRecord.id.toUpperCase(),
            pdfBinarySha256: sealed.sealRecord.pdfBinarySha256 ?? null,
            dossierId,
            shortCode: sealed.sealRecord.shortCode,
            status: 'valid',
            verifiedAt: timestamp,
            payloadFingerprint: sealed.sealRecord.id.slice(0, 16).toUpperCase(),
            attestationText: 'Cryptographically registered and verified in CapeWise Ledger',
          },
          pdfBase64,
        });
      }

      const mergedWeights = {
        ...DEFAULT_HOUSING_WEIGHTS,
        ...(raw.weights || {})
      };

      const parcelRecord: any = {
        id: raw.parcelId || `erf-${erfNumber}`,
        erfNumber,
        suburb,
        allotmentArea: suburb,
        address: `${erfNumber} ${suburb}`,
        areaSqm: extentM2,
        zoning: zoningCode,
        zoningCategory: zoningCode,
        valuation: valuationZar,
        center: { lng: coordLng, lat: coordLat },
        coordinates: []
      };

      const score = HousingSuitabilityService.evaluateParcelSuitability(parcelRecord, mergedWeights);

      const valuationMatrix = coctFY2025(valuationZar, zoningCode);
      const monthlyRatesZar = valuationMatrix.monthlyPropertyRatesZar;
      const utilityEstimateZar = valuationMatrix.totalMonthlyUtilityEstimateZar;

      const dossierId = `dossier-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
      const timestamp = new Date().toISOString().split('.')[0] + 'Z';

      const canonicalObject = {
        dossierId,
        erfNumber,
        suburb,
        extentM2,
        zoningCode,
        valuationZar,
        monthlyRatesZar,
        suitabilityScore: score.compositeScore,
        suitabilityTier: score.tier,
        coordinates: [coordLng, coordLat],
        tenantId,
        timestamp
      };

      const canonicalJson = JSON.stringify(canonicalObject, Object.keys(canonicalObject).sort());
      const sha256Digest = crypto.createHash('sha256').update(canonicalJson).digest('hex');

      // Fetch Tenant White-Label Branding with Enterprise tier enforcement
      const resolvedBranding = await resolveServerTenantBranding(getDb(), tenantId);

      // Generate Certified PDF Document via PdfDocumentEngine
      const { pdfBytes, drawRecords } = await buildPlanningDossierPdf({
        erfNumber,
        suburb,
        zoningCode,
        extentM2,
        valuationZar,
        monthlyRatesZar,
        utilityEstimateZar,
        coordLng,
        coordLat,
        tenantId,
        timestamp,
        sha256Digest,
        score,
        resolvedBranding,
      });
      onDrawRecords?.(drawRecords);
      const pdfBase64 = Buffer.from(pdfBytes).toString('base64');
      const filename = buildBrandedFilename(
        resolvedBranding,
        `dossier_erf_${erfNumber}_${Date.now()}.pdf`,
        {
          defaultFilename: `capewise_dossier_erf_${erfNumber}_${Date.now()}.pdf`,
          lowercase: true,
        }
      );

      // Record in persistent Firestore /report_seals and deduct entitlement quota
      const db = getDb();
      const isSuperAdmin =
        (req as any).auth?.identity?.role === "super_admin" ||
        Boolean((req as any).auth?.identity?.isSuperAdmin);

      // Atomically deduct subscription quota before persisting seal or returning PDF
      if (db && !isSuperAdmin && !(req as any).isTokenEntitled && typeof db.runTransaction === 'function') {
        const subStore = new SubscriptionStore({ db });
        const usage = await subStore.recordExportUsage(tenantId);
        if (!usage.allowed) {
          return res.status(402).json({
            error: `Monthly dossier export quota (${usage.exportQuota ?? 0}) has been exhausted. Upgrade your workspace plan in Billing & Plans or purchase a single-parcel unlock.`,
            code: 'QUOTA_EXHAUSTED',
            planId: usage.planId,
            exportsUsed: usage.exportsUsed,
            exportQuota: usage.exportQuota,
            currentPeriodEnd: usage.currentPeriodEnd,
            upgradeUrl: '/app/settings?tab=billing',
          });
        }
      }

      if (db) {
        try {
          const sealStore = new ReportSealStore({ db });
          const shortCode = deriveShortCode(sha256Digest);
          await sealStore.saveSeal({
            id: sha256Digest.toLowerCase(),
            shortCode,
            parcelId: String(raw.parcelId || erfNumber),
            erfNumber,
            allotmentArea: suburb,
            valuationZar,
            monthlyRatesZar,
            zoningCode,
            coordinates: [coordLng, coordLat],
            tenantId,
            generatedByUserId: (req as any).auth?.identity?.uid,
            generatedAt: timestamp,
            expiresAt: null,
            reportType: "due_diligence_dossier",
            canonicalJson,
          });
        } catch (sealErr) {
          console.warn("[SEAL] Failed to persist report seal to Firestore:", sealErr);
        }
      }

      // Record in memory ledger for backward compatibility
      const record = {
        dossierId,
        sha256Digest,
        canonicalPayload: canonicalJson,
        metadata: canonicalObject,
        createdAt: timestamp,
        tenantId
      };
      verificationLedger.set(sha256Digest.toLowerCase(), record);

      res.json({
        success: true,
        dossierId,
        sha256Digest,
        filename,
        certificate: {
          sha256Digest,
          dossierId,
          status: 'valid',
          verifiedAt: new Date().toISOString(),
          payloadFingerprint: sha256Digest.slice(0, 16),
          attestationText: 'Cryptographically registered and verified in CapeWise Ledger'
        },
        metadata: canonicalObject,
        suitabilityScore: score,
        pdfBase64
      });
    } catch (err: any) {
      planningError(res, err);
    }
  };
}

export interface PermitwiseDossierCompileDependencies {
  planningError: (res: any, err: any) => void;
}

const VALID_DOSSIER_PROFILES = new Set<DossierProfile>(['TIER_1_FACTUAL', 'TIER_2_FEASIBILITY']);
const VALID_SG26_PATTERN = /^[A-Za-z0-9_.:-]{1,64}$/;

function sanitizeOptionalString(value: unknown, maxLen: number): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'string' && typeof value !== 'number') return undefined;
  const trimmed = String(value).trim();
  if (!trimmed) return undefined;
  return trimmed.slice(0, maxLen);
}

export function createPermitwiseDossierCompileHandler(
  deps: PermitwiseDossierCompileDependencies
): RequestHandler {
  const { planningError } = deps;

  return async (req, res) => {
    try {
      const sg26 = String(req.params.sg26 || '').trim();
      if (!sg26 || !VALID_SG26_PATTERN.test(sg26)) {
        return res.status(400).json({
          error: 'A valid parcel identifier is required in the route path.',
          code: 'INVALID_SG26',
        });
      }

      const raw = req.body;
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
        return res.status(400).json({
          error: 'A JSON request body with parcel feature data is required.',
          code: 'INVALID_REQUEST_BODY',
        });
      }

      const rawFeature = raw.feature;
      if (!rawFeature || typeof rawFeature !== 'object' || Array.isArray(rawFeature)) {
        return res.status(400).json({
          error: 'A parcel feature object is required under feature.',
          code: 'INVALID_FEATURE',
        });
      }

      const rawProfile = raw.profile ?? 'TIER_2_FEASIBILITY';
      if (typeof rawProfile !== 'string' || !VALID_DOSSIER_PROFILES.has(rawProfile as DossierProfile)) {
        return res.status(400).json({
          error: 'Dossier profile must be TIER_1_FACTUAL or TIER_2_FEASIBILITY.',
          code: 'INVALID_PROFILE',
        });
      }
      const profile = rawProfile as DossierProfile;

      const declaredSg26 = sanitizeOptionalString(rawFeature.sg26Code, 64);
      if (declaredSg26 && declaredSg26.toUpperCase() !== sg26.toUpperCase()) {
        return res.status(400).json({
          error: 'Feature SG26 code does not match the parcel route.',
          code: 'SG26_MISMATCH',
        });
      }

      // Validate optional coordinates (EPSG:4326 bounds + Null Island rejection)
      let validatedCenter: { lng: number; lat: number } | undefined;
      if (rawFeature.center !== undefined && rawFeature.center !== null) {
        if (typeof rawFeature.center !== 'object' || Array.isArray(rawFeature.center)) {
          return res.status(400).json({
            error: 'Feature center must be an object with finite lng and lat coordinates.',
            code: 'INVALID_COORDINATES',
          });
        }
        const lng = Number(rawFeature.center.lng);
        const lat = Number(rawFeature.center.lat);
        if (!Number.isFinite(lng) || !Number.isFinite(lat)) {
          return res.status(400).json({
            error: 'Feature center must contain finite lng and lat coordinates.',
            code: 'INVALID_COORDINATES',
          });
        }
        if (isNullIsland(lng, lat, NULL_ISLAND_EPSILON_EXACT)) {
          return res.status(400).json({
            error: 'Spatial operations cannot be anchored on Null Island [0,0].',
            code: 'NULL_ISLAND',
          });
        }
        if (!isWithinWgs84Bounds(lng, lat)) {
          return res.status(400).json({
            error: 'Feature center coordinates must lie within WGS84 bounds.',
            code: 'INVALID_COORDINATES',
          });
        }
        validatedCenter = { lng, lat };
      }

      // Validate optional numeric parcel fields
      let areaSqm: number | undefined;
      if (rawFeature.areaSqm !== undefined && rawFeature.areaSqm !== null && rawFeature.areaSqm !== '') {
        const parsedArea = Number(rawFeature.areaSqm);
        if (!Number.isFinite(parsedArea) || parsedArea < 0 || parsedArea > 50_000_000) {
          return res.status(400).json({
            error: 'Feature areaSqm must be a finite number between 0 and 50,000,000.',
            code: 'INVALID_AREA',
          });
        }
        areaSqm = parsedArea;
      }

      let lastValuation: number | undefined;
      if (rawFeature.lastValuation !== undefined && rawFeature.lastValuation !== null && rawFeature.lastValuation !== '') {
        const parsedValuation = Number(rawFeature.lastValuation);
        if (!Number.isFinite(parsedValuation) || parsedValuation < 0 || parsedValuation > 50_000_000_000) {
          return res.status(400).json({
            error: 'Feature lastValuation must be a finite non-negative number.',
            code: 'INVALID_VALUATION',
          });
        }
        lastValuation = parsedValuation;
      }

      let opportunityScore: number | undefined;
      if (raw.opportunityScore !== undefined && raw.opportunityScore !== null) {
        const parsedScore = Number(raw.opportunityScore);
        if (!Number.isFinite(parsedScore) || parsedScore < 0 || parsedScore > 100) {
          return res.status(400).json({
            error: 'opportunityScore must be a finite number between 0 and 100.',
            code: 'INVALID_OPPORTUNITY_SCORE',
          });
        }
        opportunityScore = parsedScore;
      }

      let departuresCount: number | undefined;
      if (raw.departuresCount !== undefined && raw.departuresCount !== null) {
        const parsedDepartures = Number(raw.departuresCount);
        if (!Number.isInteger(parsedDepartures) || parsedDepartures < 0 || parsedDepartures > 1000) {
          return res.status(400).json({
            error: 'departuresCount must be an integer between 0 and 1000.',
            code: 'INVALID_DEPARTURES_COUNT',
          });
        }
        departuresCount = parsedDepartures;
      }

      let hardBlockers: string[] | undefined;
      if (raw.hardBlockers !== undefined && raw.hardBlockers !== null) {
        if (!Array.isArray(raw.hardBlockers) || raw.hardBlockers.length > 50) {
          return res.status(400).json({
            error: 'hardBlockers must be an array of up to 50 strings.',
            code: 'INVALID_HARD_BLOCKERS',
          });
        }
        hardBlockers = [];
        for (const item of raw.hardBlockers) {
          if (typeof item !== 'string') {
            return res.status(400).json({
              error: 'hardBlockers entries must be strings.',
              code: 'INVALID_HARD_BLOCKERS',
            });
          }
          const cleaned = item.trim().slice(0, 200);
          if (cleaned) hardBlockers.push(cleaned);
        }
      }

      // Extract only safe numeric fallback fields from rawFeature.properties
      let safeProperties: Record<string, unknown> | undefined;
      if (rawFeature.properties && typeof rawFeature.properties === 'object' && !Array.isArray(rawFeature.properties)) {
        const extracted: Record<string, unknown> = {};
        const shapeArea = Number((rawFeature.properties as Record<string, unknown>)['SHAPE.STArea()']);
        if (Number.isFinite(shapeArea) && shapeArea > 0 && shapeArea <= 50_000_000) {
          extracted['SHAPE.STArea()'] = shapeArea;
        }
        const currentValuationZar = Number((rawFeature.properties as Record<string, unknown>).currentValuationZar);
        if (Number.isFinite(currentValuationZar) && currentValuationZar >= 0 && currentValuationZar <= 50_000_000_000) {
          extracted.currentValuationZar = currentValuationZar;
        }
        if (Object.keys(extracted).length > 0) {
          safeProperties = extracted;
        }
      }

      const sanitizedFeature: ErfRecord & { sg26Code?: string } = {
        id: sanitizeOptionalString(rawFeature.id, 128) || sg26,
        propertyId: sanitizeOptionalString(rawFeature.propertyId, 128),
        sg26Code: declaredSg26 || sanitizeOptionalString(rawFeature.propertyId, 64) || sg26,
        erfNumber: sanitizeOptionalString(rawFeature.erfNumber, 64),
        suburb: sanitizeOptionalString(rawFeature.suburb, 120),
        allotmentArea: sanitizeOptionalString(rawFeature.allotmentArea, 120),
        address: sanitizeOptionalString(rawFeature.address, 240),
        zoning: sanitizeOptionalString(rawFeature.zoning, 64),
        areaSqm,
        lastValuation,
        center: validatedCenter,
        properties: safeProperties as ErfRecord['properties'],
      };

      let strHospitality: StrDossierAppendixOptions | undefined;
      if (raw.strHospitality && typeof raw.strHospitality === 'object' && !Array.isArray(raw.strHospitality)) {
        const rawStr = raw.strHospitality as Record<string, unknown>;
        if (rawStr.enabled === true) {
          const validParkingAreas = ['Standard', 'PT1', 'PT2'] as const;
          const parkingAreaCandidate =
            typeof rawStr.parkingArea === 'string' &&
            (validParkingAreas as readonly string[]).includes(rawStr.parkingArea)
              ? (rawStr.parkingArea as 'Standard' | 'PT1' | 'PT2')
              : 'Standard';
          const clampStrInt = (val: unknown, fallback: number, min: number, max: number): number => {
            const parsed = Number(val);
            if (!Number.isFinite(parsed)) return fallback;
            return Math.max(min, Math.min(max, Math.floor(parsed)));
          };
          strHospitality = {
            enabled: true,
            guestBedrooms: clampStrInt(rawStr.guestBedrooms, 3, 1, 60),
            payingGuests: clampStrInt(rawStr.payingGuests, 6, 1, 120),
            ownerResidentOnPremises:
              typeof rawStr.ownerResidentOnPremises === 'boolean'
                ? rawStr.ownerResidentOnPremises
                : true,
            parkingArea: parkingAreaCandidate,
          };
        }
      }

      const payload = await FeasibilityDossierService.generateDossier(sanitizedFeature, {
        profile,
        opportunityScore,
        departuresCount,
        hardBlockers,
        ...(strHospitality ? { strHospitality } : {}),
      });

      return res.json(payload);
    } catch (err: any) {
      planningError(res, err);
    }
  };
}
