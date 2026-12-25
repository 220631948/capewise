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
 *   - createPlanningDossierHandler
 *
 * DEPENDENCIES:
 *   - express (RequestHandler), node:crypto, pdf-lib (dynamic import)
 *   - ../../services/planning/HousingSuitabilityService.ts
 *   - ../../services/SpatialComputationService.ts (coctFY2025)
 *   - ../../services/branding/TenantBrandingStore.ts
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
 *   - 2026-12-24: Widened PlanningDossierDependencies.verificationLedger to
 *     VerificationLedgerWritable so both DossierVerificationLedger and Map
 *     callers/tests remain compatible without changing runtime behavior.
 *   - Body is byte-identical to the original; only the wrapper is new.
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
import {
  HousingSuitabilityService,
  DEFAULT_HOUSING_WEIGHTS,
} from '../../services/planning/HousingSuitabilityService.ts';
import { coctFY2025 } from '../../services/SpatialComputationService.ts';
import { TenantBrandingStore } from '../../services/branding/TenantBrandingStore.ts';
import { ReportSealStore } from '../../services/reports/ReportSealStore.ts';
import { SubscriptionStore } from '../../services/billing/SubscriptionStore.ts';
import { deriveShortCode } from '../../services/reports/ReportSealEngine.ts';
import type { VerificationLedgerWritable } from './dossierVerificationLedger.ts';

export interface PlanningDossierDependencies {
  getDb: () => any;
  sanitizeAgentText: (value: string, max?: number) => string;
  clampInt: (value: unknown, fallback: number, min: number, max: number) => number;
  planningError: (res: any, err: any) => void;
  resolvePlanningTenant: (req: any) => Promise<{ tenantId: string }>;
  verificationLedger: VerificationLedgerWritable;
}

export function createPlanningDossierHandler(deps: PlanningDossierDependencies): RequestHandler {
  const {
    getDb,
    sanitizeAgentText,
    clampInt,
    planningError,
    resolvePlanningTenant,
    verificationLedger,
  } = deps;
  return async (req, res) => {
    try {
      const { tenantId } = await resolvePlanningTenant(req);
      const raw = req.body || {};
      const erfNumber = String(raw.erfNumber || raw.parcelId || '1042')
        .replace(/^erf\s*/i, '')
        .trim();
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
        return res.status(400).json({
          success: false,
          error: 'Spatial operations cannot be anchored on Null Island [0,0]',
          code: 'NULL_ISLAND',
        });
      }

      const mergedWeights = {
        ...DEFAULT_HOUSING_WEIGHTS,
        ...(raw.weights || {}),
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
        coordinates: [],
      };

      const score = HousingSuitabilityService.evaluateParcelSuitability(
        parcelRecord,
        mergedWeights
      );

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
        timestamp,
      };

      const canonicalJson = JSON.stringify(canonicalObject, Object.keys(canonicalObject).sort());
      const sha256Digest = crypto.createHash('sha256').update(canonicalJson).digest('hex');

      // Generate Certified PDF Document via pdf-lib
      const { PDFDocument, rgb, StandardFonts } = await import('pdf-lib');
      const pdfDoc = await PDFDocument.create();
      const page = pdfDoc.addPage([595, 842]); // A4 portrait
      const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
      const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
      const fontMono = await pdfDoc.embedFont(StandardFonts.Courier);

      // Fetch Tenant White-Label Branding (PBI-017)
      const brandingStore = new TenantBrandingStore({ db: getDb() as any });
      const brandingResult = await brandingStore.getBranding(tenantId);
      const tenantBranding = brandingResult.config;
      const brandColors = TenantBrandingStore.hexToRgbRatio(tenantBranding.primaryColorHex);
      const primary = rgb(brandColors.r, brandColors.g, brandColors.b);
      const agencyDisplayName = tenantBranding.agencyName || 'CAPEWISE URBAN PROPERTY INTELLIGENCE';

      const surface900 = rgb(0.06, 0.09, 0.16);
      const surface500 = rgb(0.39, 0.45, 0.55);
      const border = rgb(0.85, 0.88, 0.92);
      const cardBg = rgb(0.96, 0.97, 0.98);
      const successColor = rgb(0.08, 0.62, 0.35);

      const margin = 28;
      const drawText = (
        txt: string,
        x: number,
        y: number,
        size = 8,
        color = surface900,
        f = font
      ) => {
        page.drawText(txt, { x, y, size, font: f, color });
      };

      // Header Banner
      page.drawRectangle({ x: 0, y: 842 - 56, width: 595, height: 56, color: primary });
      drawText(agencyDisplayName.toUpperCase(), margin, 842 - 24, 13, rgb(1, 1, 1), fontBold);
      drawText(
        'CRYPTOGRAPHIC DUE DILIGENCE DOSSIER & STATUTORY PLANNING ASSESSMENT',
        margin,
        842 - 40,
        7.5,
        rgb(0.9, 0.96, 1),
        fontBold
      );

      let cursorY = 842 - 76;

      // Cryptographic Attestation Block
      page.drawRectangle({
        x: margin,
        y: cursorY - 58,
        width: 595 - margin * 2,
        height: 58,
        color: cardBg,
        borderColor: border,
        borderWidth: 1,
      });
      drawText(
        'IMMUTABLE CRYPTOGRAPHIC VERIFICATION SEAL (SHA-256)',
        margin + 12,
        cursorY - 14,
        7.5,
        primary,
        fontBold
      );
      drawText(`DIGEST: ${sha256Digest}`, margin + 12, cursorY - 27, 6.5, surface900, fontMono);
      drawText(
        `ATTESTATION: VERIFIED AUTHENTIC · ISSUED AT: ${timestamp} · TENANT: ${tenantId}`,
        margin + 12,
        cursorY - 40,
        6,
        successColor,
        fontBold
      );
      drawText(
        `Verify integrity: /api/planning/dossier/verify/${sha256Digest.slice(0, 16)}...`,
        margin + 12,
        cursorY - 50,
        5.5,
        surface500,
        fontMono
      );
      cursorY -= 72;

      // Section 1: Cadastral & Statutory Property Profile
      drawText('1. CADASTRAL & STATUTORY PROFILE', margin, cursorY, 9, surface900, fontBold);
      cursorY -= 8;
      page.drawLine({
        start: { x: margin, y: cursorY },
        end: { x: 595 - margin, y: cursorY },
        color: border,
        thickness: 1,
      });
      cursorY -= 14;

      const cadastreGrid = [
        { label: 'ERF NUMBER', val: `Erf ${erfNumber}` },
        { label: 'SUBURB / METRO', val: suburb },
        {
          label: 'PARCEL EXTENT',
          val: `${extentM2.toLocaleString()} m² (${(extentM2 / 10000).toFixed(2)} ha)`,
        },
        { label: 'ZONING CODE', val: zoningCode },
        { label: 'VALUATION (GV2025)', val: `R ${valuationZar.toLocaleString()}` },
        { label: 'EST. RATES / MO', val: `R ${monthlyRatesZar.toLocaleString()}` },
        { label: 'EST. UTILITIES / MO', val: `R ${utilityEstimateZar.toLocaleString()}` },
        { label: 'COORDINATES', val: `[${coordLng.toFixed(4)}, ${coordLat.toFixed(4)}] EPSG:4326` },
      ];

      const colW = (595 - margin * 2) / 2;
      cadastreGrid.forEach((item, idx) => {
        const cX = margin + (idx % 2) * colW;
        const cY = cursorY - Math.floor(idx / 2) * 22;
        drawText(item.label, cX, cY, 6, surface500, fontBold);
        drawText(item.val, cX, cY - 10, 8, surface900, font);
      });
      cursorY -= Math.ceil(cadastreGrid.length / 2) * 22 + 14;

      // Section 2: Multi-Criteria Suitability (MCDA) Scorecard
      drawText(
        '2. MULTI-CRITERIA DECISION ANALYSIS (MCDA) SUITABILITY',
        margin,
        cursorY,
        9,
        surface900,
        fontBold
      );
      cursorY -= 8;
      page.drawLine({
        start: { x: margin, y: cursorY },
        end: { x: 595 - margin, y: cursorY },
        color: border,
        thickness: 1,
      });
      cursorY -= 18;

      // Score highlight box
      page.drawRectangle({
        x: margin,
        y: cursorY - 42,
        width: 595 - margin * 2,
        height: 42,
        color: cardBg,
        borderColor: border,
        borderWidth: 1,
      });
      drawText(
        `COMPOSITE SCORE: ${score.compositeScore}/100`,
        margin + 12,
        cursorY - 16,
        12,
        primary,
        fontBold
      );
      drawText(
        `TIER: ${score.tier.toUpperCase()}  ·  PROJECTED YIELD: ${score.estimatedHousingYieldUnits} UNITS`,
        margin + 12,
        cursorY - 32,
        8,
        surface900,
        fontBold
      );
      cursorY -= 54;

      // Criteria Breakdown
      drawText(
        'CRITERIA CONTRIBUTIONS & CONSTRAINT EVALUATION:',
        margin,
        cursorY,
        7,
        surface500,
        fontBold
      );
      cursorY -= 12;

      score.breakdown.forEach((b) => {
        page.drawRectangle({
          x: margin,
          y: cursorY - 18,
          width: 595 - margin * 2,
          height: 18,
          color: cardBg,
          borderColor: border,
          borderWidth: 0.5,
        });
        drawText(
          String(b.criterion).toUpperCase(),
          margin + 8,
          cursorY - 12,
          6.5,
          surface900,
          fontBold
        );
        drawText(
          `Score: ${b.rawScore}/100 (Wt: ${b.weight})`,
          margin + 180,
          cursorY - 12,
          6.5,
          surface500
        );
        drawText(b.contributionNote.slice(0, 52), margin + 280, cursorY - 12, 6, surface900);
        cursorY -= 21;
      });

      cursorY -= 12;

      // Section 3: Statutory Compliance & Legal Disclaimer
      drawText('3. STATUTORY COMPLIANCE & LEGAL NOTICE', margin, cursorY, 9, surface900, fontBold);
      cursorY -= 8;
      page.drawLine({
        start: { x: margin, y: cursorY },
        end: { x: 595 - margin, y: cursorY },
        color: border,
        thickness: 1,
      });
      cursorY -= 14;

      const disclaimer =
        tenantBranding.customDisclaimer ||
        'STATUTORY ADVISORY: This cryptographic dossier compiles statutory municipal data under the City of Cape Town Municipal Planning By-Law (MPBL 2015/2019) and Surveyor-General cadastre records. All calculations reflect City of Cape Town sliding statutory tariff bands. This document constitutes an analytical planning pre-feasibility report and does not substitute for formal statutory council approval.';
      drawText(disclaimer.slice(0, 110), margin, cursorY, 5.5, surface500);
      drawText(disclaimer.slice(110, 220), margin, cursorY - 8, 5.5, surface500);
      drawText(disclaimer.slice(220), margin, cursorY - 16, 5.5, surface500);

      // Footer with Non-Negotiable Cryptographic Seal Attestation Badge
      page.drawRectangle({ x: 0, y: 0, width: 595, height: 26, color: surface900 });
      drawText(
        `${agencyDisplayName.toUpperCase()}  ·  VERIFIED BY CAPEWISE TRUST LEDGER (SHA-256: ${sha256Digest.slice(0, 16)}...)  ·  PAGE 1 OF 1`,
        margin,
        10,
        6,
        rgb(0.8, 0.84, 0.88),
        fontMono
      );

      const pdfBytes = await pdfDoc.save();
      const pdfBase64 = Buffer.from(pdfBytes).toString('base64');
      const filename = `capewise_dossier_erf_${erfNumber}_${Date.now()}.pdf`;

      // Record in persistent Firestore /report_seals and deduct entitlement quota
      const db = getDb();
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
            reportType: 'due_diligence_dossier',
            canonicalJson,
          });

          // Deduct subscription quota once unless super_admin or unlocked via per-parcel token
          if (
            (req as any).auth?.identity?.role !== 'super_admin' &&
            !(req as any).isTokenEntitled
          ) {
            const subStore = new SubscriptionStore({ db });
            await subStore.recordExportUsage(tenantId);
          }
        } catch (sealErr) {
          console.warn('[SEAL] Failed to persist report seal to Firestore:', sealErr);
        }
      }

      // Record in memory ledger for backward compatibility
      const record = {
        dossierId,
        sha256Digest,
        canonicalPayload: canonicalJson,
        metadata: canonicalObject,
        createdAt: timestamp,
        tenantId,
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
          attestationText: 'Cryptographically registered and verified in CapeWise Ledger',
        },
        metadata: canonicalObject,
        suitabilityScore: score,
        pdfBase64,
      });
    } catch (err: any) {
      planningError(res, err);
    }
  };
}
