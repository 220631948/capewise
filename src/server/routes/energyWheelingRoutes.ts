/**
 * ============================================================
 * FILE: src/server/routes/energyWheelingRoutes.ts
 * PURPOSE:
 *   Express route adapter for City of Cape Town municipal energy wheeling
 *   screening (ODP_SPLIT_1/FeatureServer/3 + ODP_SPLIT_12/FeatureServer/36,37)
 *   and sealed PDF wheeling qualification dossier export recorded in
 *   DossierVerificationLedger.
 *
 * RESPONSIBILITIES:
 *   - Expose GET /api/infrastructure/wheeling/screen
 *   - Expose POST /api/infrastructure/wheeling/dossier
 *   - Enforce inline auth middleware before querying upstream layers
 *   - Record sealed wheeling qualification dossiers in DossierVerificationLedger
 *   - Return 502/504 with explicit UNAVAILABLE payload on upstream outage
 *
 * ARCHITECTURE ROLE:
 *   Thin HTTP boundary over energyWheelingService.ts, dossierPdfService.ts,
 *   and dossierVerificationLedger.ts.
 *
 * KEY ELEMENTS:
 *   - handleEnergyWheelingScreenRequest()
 *   - handleEnergyWheelingDossierRequest()
 *   - createEnergyWheelingRouter()
 *
 * DEPENDENCIES:
 *   - express, ../authGuard
 *   - ../../services/infrastructure/energyWheelingService
 *   - ../../services/dossierPdfService
 *   - ./dossierVerificationLedger
 *
 * DATA FLOW:
 *   Input: authenticated GET (lng, lat, sg26?, voltageTier?, ami?, tou?) or POST dossier payload
 *   Output: { data: EnergyWheelingScreeningResult } or sealed PDF base64 + digest + shortCode
 *
 * CHANGE NOTES:
 *   - 2026-12-31: Created for Municipal Energy Wheeling & IPP Offtaker Workbench.
 * ============================================================
 */

import { Router, type Request, type Response } from 'express';
import type { AuthedRequest } from '../authGuard.ts';
import {
  EnergyWheelingInputError,
  calculateWheelingSavings,
  screenParcelEnergyWheeling,
  type EnergyWheelingScreeningDependencies,
} from '../../services/infrastructure/energyWheelingService.ts';
import { buildWheelingQualificationDossierPdf } from '../../services/dossierPdfService.ts';
import {
  recordWheelingQualificationDossier,
  type VerificationLedgerWritable,
} from './dossierVerificationLedger.ts';
import type { LargeUserVoltageTier } from '../../types/solarDispatch.ts';

export interface EnergyWheelingRouterDeps extends EnergyWheelingScreeningDependencies {
  verificationLedger?: VerificationLedgerWritable;
}

function parseVoltageTier(raw: unknown): LargeUserVoltageTier {
  const upper = typeof raw === 'string' ? raw.trim().toUpperCase() : '';
  if (upper === 'LV' || upper === 'MV' || upper === 'HV') return upper;
  return 'MV';
}

function parseBooleanFlag(raw: unknown, fallback: boolean): boolean {
  if (typeof raw === 'boolean') return raw;
  if (typeof raw === 'string') {
    if (raw.toLowerCase() === 'true' || raw === '1') return true;
    if (raw.toLowerCase() === 'false' || raw === '0') return false;
  }
  return fallback;
}

export async function handleEnergyWheelingScreenRequest(
  req: Request,
  res: Response,
  deps: EnergyWheelingScreeningDependencies = {},
): Promise<Response> {
  const authed = req as AuthedRequest;
  if (!authed.auth && !(req as Request & { user?: unknown }).user) {
    return res.status(401).json({
      code: 'UNAUTHENTICATED',
      message: 'Authentication required.',
    });
  }

  const parseStrictCoord = (raw: unknown): number => {
    if (typeof raw !== 'string' || raw.trim() === '') return Number.NaN;
    return Number(raw.trim());
  };

  const lng = parseStrictCoord(req.query?.lng);
  const lat = parseStrictCoord(req.query?.lat);
  const sg26 =
    typeof req.query?.sg26 === 'string' && req.query.sg26.trim() !== ''
      ? req.query.sg26.trim()
      : null;
  const voltageTier = parseVoltageTier(req.query?.voltageTier);
  const amiMeterInstalled = parseBooleanFlag(req.query?.amiMeterInstalled, false);
  const onLargeUserTouTariff = parseBooleanFlag(req.query?.onLargeUserTouTariff, true);

  try {
    const result = await screenParcelEnergyWheeling(
      {
        coordinates: [lng, lat],
        parcelSg26: sg26,
        voltageTier,
        amiMeterInstalled,
        onLargeUserTouTariff,
      },
      deps,
    );

    if (result.supplyAuthority.evidenceTier === 'UPSTREAM_UNAVAILABLE') {
      const status = result.supplyAuthority.unavailableReason === 'timeout' ? 504 : 502;
      return res.status(status).json({
        code:
          result.supplyAuthority.unavailableReason === 'timeout'
            ? 'UPSTREAM_TIMEOUT'
            : 'UPSTREAM_UNAVAILABLE',
        message: 'The municipal electricity supply authority register is currently unavailable.',
        data: result,
      });
    }

    return res.status(200).json({ data: result });
  } catch (error) {
    if (error instanceof EnergyWheelingInputError) {
      return res.status(400).json({ code: error.code, message: error.message });
    }
    return res.status(500).json({
      code: 'ENERGY_WHEELING_ERROR',
      message: 'Energy wheeling eligibility could not be resolved.',
    });
  }
}

export async function handleEnergyWheelingDossierRequest(
  req: Request,
  res: Response,
  deps: EnergyWheelingRouterDeps = {},
): Promise<Response> {
  const authed = req as AuthedRequest;
  const authInfo = authed.auth ?? (req as Request & { user?: { tenantId?: string; uid?: string } }).user;
  if (!authInfo) {
    return res.status(401).json({
      code: 'UNAUTHENTICATED',
      message: 'Authentication required.',
    });
  }

  const raw = (req.body ?? {}) as Record<string, unknown>;
  const coordinates = Array.isArray(raw.coordinates) ? raw.coordinates : null;
  const lng = coordinates && coordinates.length === 2 ? Number(coordinates[0]) : Number.NaN;
  const lat = coordinates && coordinates.length === 2 ? Number(coordinates[1]) : Number.NaN;
  const voltageTier = parseVoltageTier(raw.voltageTier);
  const parcelLabel =
    typeof raw.parcelLabel === 'string' && raw.parcelLabel.trim()
      ? raw.parcelLabel.trim().slice(0, 120)
      : 'Cape Town Commercial Parcel';
  const suburb =
    typeof raw.suburb === 'string' && raw.suburb.trim()
      ? raw.suburb.trim().slice(0, 80)
      : 'Cape Town Metro';
  const erfNumber =
    typeof raw.erfNumber === 'string' && raw.erfNumber.trim()
      ? raw.erfNumber.trim().slice(0, 40)
      : null;
  const parcelSg26 =
    typeof raw.parcelSg26 === 'string' && raw.parcelSg26.trim()
      ? raw.parcelSg26.trim().slice(0, 40)
      : null;
  const notes =
    typeof raw.notes === 'string' && raw.notes.trim()
      ? raw.notes.trim().slice(0, 800)
      : null;

  try {
    const screening = await screenParcelEnergyWheeling(
      {
        coordinates: [lng, lat],
        parcelSg26,
        voltageTier,
        amiMeterInstalled: parseBooleanFlag(raw.amiMeterInstalled, false),
        onLargeUserTouTariff: parseBooleanFlag(raw.onLargeUserTouTariff, true),
      },
      deps,
    );

    let savings = null;
    if (
      screening.supplyAuthority.supplyAuthority === 'CCT' &&
      typeof raw.annualConsumptionKwh === 'number' &&
      raw.annualConsumptionKwh > 0
    ) {
      savings = calculateWheelingSavings({
        voltageTier,
        annualConsumptionKwh: raw.annualConsumptionKwh,
        monthlyMaxDemandKva: typeof raw.monthlyMaxDemandKva === 'number' ? raw.monthlyMaxDemandKva : 250,
        wheeledEnergySharePercent:
          typeof raw.wheeledEnergySharePercent === 'number' ? raw.wheeledEnergySharePercent : 60,
        ippPpaRateZarPerKwh:
          typeof raw.ippPpaRateZarPerKwh === 'number' ? raw.ippPpaRateZarPerKwh : 1.45,
      });
    }

    const pdfResult = await buildWheelingQualificationDossierPdf({
      parcelLabel,
      suburb,
      erfNumber,
      parcelSg26,
      screening,
      savings,
      notes,
    });

    const tenantId =
      typeof (authInfo as { tenantId?: unknown }).tenantId === 'string'
        ? (authInfo as { tenantId: string }).tenantId
        : 'default-tenant';
    const dossierId = `wheeling-${pdfResult.shortCode.toLowerCase()}`;

    if (deps.verificationLedger) {
      recordWheelingQualificationDossier(deps.verificationLedger, {
        dossierId,
        sha256Digest: pdfResult.sha256Digest,
        shortCode: pdfResult.shortCode,
        canonicalPayload: pdfResult.canonicalPayload,
        parcelLabel,
        suburb,
        supplyAuthority: screening.supplyAuthority.supplyAuthority,
        eligibilityStatus: screening.eligibilityStatus,
        tariffPlanId: savings?.tariffPlan.id ?? screening.recommendedTariffPlan?.id ?? null,
        tenantId,
        createdAt: pdfResult.generatedAt,
      });
    }

    return res.status(200).json({
      dossierId,
      sha256Digest: pdfResult.sha256Digest,
      shortCode: pdfResult.shortCode,
      generatedAt: pdfResult.generatedAt,
      pdfBase64: Buffer.from(pdfResult.pdfBytes).toString('base64'),
      screening,
      savings,
    });
  } catch (error) {
    if (error instanceof EnergyWheelingInputError) {
      return res.status(400).json({ code: error.code, message: error.message });
    }
    return res.status(500).json({
      code: 'WHEELING_DOSSIER_ERROR',
      message: 'Wheeling qualification dossier could not be generated.',
    });
  }
}

export function createEnergyWheelingRouter(
  requireAuthMiddleware: (req: Request, res: Response, next: () => void) => unknown,
  deps: EnergyWheelingRouterDeps = {},
): Router {
  const router = Router();
  router.get('/api/infrastructure/wheeling/screen', requireAuthMiddleware, (req, res) => {
    void handleEnergyWheelingScreenRequest(req, res, deps);
  });
  router.post('/api/infrastructure/wheeling/dossier', requireAuthMiddleware, (req, res) => {
    void handleEnergyWheelingDossierRequest(req, res, deps);
  });
  return router;
}
