/**
 * ============================================================
 * FILE: src/server/routes/energyWheelingRoutes.ts
 * PURPOSE:
 *   Authenticated Express route adapter for City of Cape Town Municipal
 *   Energy Wheeling screening and sealed PDF qualification dossier export.
 *
 * RESPONSIBILITIES:
 *   - Expose GET /api/infrastructure/energy-wheeling for coordinate screening
 *   - Expose POST /api/infrastructure/energy-wheeling/dossier for sealed PDF export
 *   - Enforce verified tenant attribution via resolveAuthorizedTenantCore (fail-closed)
 *   - Enforce entitlement preflight and post-seal export quota deduction via SubscriptionStore
 *   - Fail closed on upstream supply-authority outages and seal persistence errors
 *   - Persist cryptographic PDF artifact seals in Firestore ReportSealStore and mirror to ledger
 *
 * ARCHITECTURE ROLE:
 *   Thin HTTP boundary over energyWheelingService.ts, dossierPdfService.ts,
 *   ReportSealEngine.ts, ReportSealStore.ts, SubscriptionStore.ts, and dossierVerificationLedger.ts.
 *
 * KEY ELEMENTS:
 *   - handleEnergyWheelingRequest()
 *   - handleWheelingDossierExportRequest()
 *   - createEnergyWheelingRouter()
 *
 * DEPENDENCIES:
 *   - express, ../authGuard, ../middleware/requireAuthorizedTenant
 *   - ../../services/infrastructure/energyWheelingService
 *   - ../../services/dossierPdfService
 *   - ../../services/reports/{ReportSealEngine,ReportSealStore,DossierSealService,types}
 *   - ../../services/billing/SubscriptionStore
 *   - ./dossierVerificationLedger
 *
 * DATA FLOW:
 *   Input: authenticated GET/POST requests with EPSG:4326 coordinates & TOU assumptions
 *   Output: { data: EnergyWheelingScreeningResult } or sealed PDF base64 + digest/shortCode
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Enforced verified req.auth.identity tenant resolution (removing 'default'
 *     fallback), fail-closed 503 on UPSTREAM_UNAVAILABLE during dossier export, persistent
 *     Firestore ReportSealStore sealing with pdfBinarySha256, and SubscriptionStore
 *     entitlement preflight plus post-seal export quota deduction.
 *   - 2026-12-31: Created for Municipal Energy Wheeling & IPP Offtaker Workbench.
 * ============================================================
 */

import { Router, type Request, type RequestHandler, type Response } from 'express';
import type { AuthedRequest, RequesterIdentity } from '../authGuard.ts';
import {
  isValidTenantSegment,
  resolveAuthorizedTenantCore,
} from '../middleware/requireAuthorizedTenant.ts';
import {
  EnergyWheelingInputError,
  calculateWheelingTariffSavings,
  screenEnergyWheeling,
  type EnergyWheelingDependencies,
} from '../../services/infrastructure/energyWheelingService.ts';
import { buildWheelingQualificationDossierPdf } from '../../services/dossierPdfService.ts';
import {
  computeCanonicalPayloadDigest,
  createReportSealRecordWithArtifact,
  deriveShortCode,
} from '../../services/reports/ReportSealEngine.ts';
import { ReportSealStore } from '../../services/reports/ReportSealStore.ts';
import { hasWritableSealStoreDb } from '../../services/reports/DossierSealService.ts';
import type { CanonicalSealPayload } from '../../services/reports/types.ts';
import {
  SubscriptionStore,
  type RecordExportUsageResult,
  type SubscriptionStoreDeps,
} from '../../services/billing/SubscriptionStore.ts';
import type {
  VerificationLedgerRecord,
  VerificationLedgerWritable,
} from './dossierVerificationLedger.ts';
import type { LargeUserVoltageLevel } from '../../types/solarDispatch.ts';
import type { WheelingTariffCalculationResult } from '../../types/energyWheeling.ts';

export interface EnergyWheelingRouteDeps extends EnergyWheelingDependencies {
  verificationLedger?: VerificationLedgerWritable;
  getDb?: () => unknown;
  sealStore?: Pick<ReportSealStore, 'saveSeal'> | null;
  subscriptionStore?: Pick<
    SubscriptionStore,
    'checkExportEntitlement' | 'recordExportUsage'
  > | null;
  dossierEntitlementMiddleware?: RequestHandler;
}

type ResolvedWheelingAuth =
  | {
      ok: true;
      tenantId: string;
      identity: RequesterIdentity;
      isSuperAdmin: boolean;
    }
  | {
      ok: false;
      status: number;
      code: string;
      message: string;
    };

function hasTransactionalSubscriptionDb(db: unknown): db is SubscriptionStoreDeps['db'] {
  return (
    Boolean(db) &&
    typeof db === 'object' &&
    typeof (db as { collection?: unknown }).collection === 'function' &&
    typeof (db as { runTransaction?: unknown }).runTransaction === 'function'
  );
}

function resolveEnergyWheelingAuth(req: Request): ResolvedWheelingAuth {
  const identity = (req as Partial<AuthedRequest>).auth?.identity;
  const bodyTenant =
    req.body && typeof req.body === 'object'
      ? (req.body as Record<string, unknown>).tenantId
      : undefined;
  const queryTenant = req.query?.tenantId;
  // Non-super-admins are always bound to their verified identity claim; super-admins
  // without a claim tenant may explicitly target a workspace tenantId, otherwise fail closed.
  const requestedTenantRaw = identity?.isSuperAdmin
    ? (bodyTenant ?? queryTenant)
    : undefined;

  const resolved = resolveAuthorizedTenantCore(identity, requestedTenantRaw, {
    validator: isValidTenantSegment,
    trimClaimTenant: true,
    trimRequestedTenant: true,
  });

  if ('failure' in resolved) {
    if (resolved.failure.reason === 'unauthenticated') {
      return {
        ok: false,
        status: 401,
        code: 'UNAUTHENTICATED',
        message: 'Authentication required.',
      };
    }
    if (resolved.failure.reason === 'cross_tenant') {
      return {
        ok: false,
        status: 403,
        code: 'TENANT_FORBIDDEN',
        message: 'Cross-tenant access is not permitted.',
      };
    }
    return {
      ok: false,
      status: 403,
      code: 'TENANT_REQUIRED',
      message: 'A valid workspace tenant is required.',
    };
  }

  return {
    ok: true,
    tenantId: resolved.tenantId,
    identity: resolved.identity,
    isSuperAdmin: Boolean(
      resolved.identity.isSuperAdmin || resolved.identity.role === 'super_admin',
    ),
  };
}

function parseStrictCoord(raw: unknown): number {
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw;
  if (typeof raw !== 'string' || raw.trim() === '') return Number.NaN;
  return Number(raw.trim());
}

export async function handleEnergyWheelingRequest(
  req: Request,
  res: Response,
  deps: EnergyWheelingRouteDeps = {},
): Promise<Response> {
  const auth = resolveEnergyWheelingAuth(req);
  if ('status' in auth) {
    return res.status(auth.status).json({
      code: auth.code,
      message: auth.message,
    });
  }

  const lng = parseStrictCoord(req.query?.lng);
  const lat = parseStrictCoord(req.query?.lat);
  const sg26 =
    typeof req.query?.sg26 === 'string' && req.query.sg26.trim() !== ''
      ? req.query.sg26.trim()
      : null;
  const demandRaw =
    typeof req.query?.notifiedMaxDemandKva === 'string' &&
    req.query.notifiedMaxDemandKva.trim() !== ''
      ? Number(req.query.notifiedMaxDemandKva.trim())
      : null;
  const hasAmiMeter =
    req.query?.hasAmiMeter === 'true'
      ? true
      : req.query?.hasAmiMeter === 'false'
        ? false
        : null;

  try {
    const result = await screenEnergyWheeling(
      {
        coordinates: [lng, lat],
        parcelSg26: sg26,
        notifiedMaxDemandKva: Number.isFinite(demandRaw) ? demandRaw : null,
        hasAmiMeter,
      },
      deps,
    );

    if (result.supplyAuthority.evidenceTier === 'UPSTREAM_UNAVAILABLE') {
      const status =
        result.supplyAuthority.unavailableReason === 'timeout' ? 504 : 502;
      return res.status(status).json({
        code:
          result.supplyAuthority.unavailableReason === 'timeout'
            ? 'UPSTREAM_TIMEOUT'
            : 'UPSTREAM_UNAVAILABLE',
        message: 'The municipal electricity supply-authority register is currently unavailable.',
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

export async function handleWheelingDossierExportRequest(
  req: Request,
  res: Response,
  deps: EnergyWheelingRouteDeps = {},
): Promise<Response> {
  const auth = resolveEnergyWheelingAuth(req);
  if ('status' in auth) {
    return res.status(auth.status).json({
      code: auth.code,
      message: auth.message,
    });
  }

  const { tenantId, identity, isSuperAdmin } = auth;
  const isTokenEntitled = Boolean((req as Request & { isTokenEntitled?: boolean }).isTokenEntitled);
  const requiresSubscriptionQuota = !isSuperAdmin && !isTokenEntitled;

  const db = deps.getDb ? deps.getDb() : null;
  const sealStore =
    deps.sealStore ??
    (hasWritableSealStoreDb(db) ? new ReportSealStore({ db }) : null);
  if (!sealStore) {
    return res.status(503).json({
      code: 'SEAL_PERSISTENCE_UNAVAILABLE',
      message: 'Cryptographic seal ledger is temporarily unavailable. Export could not be certified.',
    });
  }

  const subscriptionStore =
    deps.subscriptionStore ??
    (hasTransactionalSubscriptionDb(db) ? new SubscriptionStore({ db }) : null);
  if (requiresSubscriptionQuota && !subscriptionStore) {
    return res.status(503).json({
      code: 'ENTITLEMENT_SERVICE_UNAVAILABLE',
      message: 'Entitlement service is temporarily unavailable. Please retry shortly.',
    });
  }

  if (requiresSubscriptionQuota && subscriptionStore) {
    let preflight: RecordExportUsageResult;
    try {
      preflight = await subscriptionStore.checkExportEntitlement(tenantId);
    } catch {
      return res.status(503).json({
        code: 'ENTITLEMENT_SERVICE_UNAVAILABLE',
        message: 'Entitlement service is temporarily unavailable. Please retry shortly.',
      });
    }
    if (!preflight.allowed) {
      return res.status(402).json({
        code: 'QUOTA_EXHAUSTED',
        error: `Monthly dossier export quota (${preflight.exportQuota ?? 0}) has been exhausted or subscription is inactive. Upgrade your workspace plan in Billing & Plans.`,
        message: `Monthly dossier export quota (${preflight.exportQuota ?? 0}) has been exhausted or subscription is inactive.`,
        planId: preflight.planId,
        exportsUsed: preflight.exportsUsed,
        exportQuota: preflight.exportQuota,
        currentPeriodEnd: preflight.currentPeriodEnd,
        upgradeUrl: '/app/settings?tab=billing',
      });
    }
  }

  const body = (req.body ?? {}) as Record<string, unknown>;
  const rawCoords = body.coordinates;
  let coords: [number, number] = [Number.NaN, Number.NaN];
  if (Array.isArray(rawCoords) && rawCoords.length === 2) {
    coords = [parseStrictCoord(rawCoords[0]), parseStrictCoord(rawCoords[1])];
  } else if (rawCoords && typeof rawCoords === 'object') {
    const obj = rawCoords as Record<string, unknown>;
    coords = [parseStrictCoord(obj.lng ?? obj.lon), parseStrictCoord(obj.lat)];
  }

  const erfNumber =
    typeof body.erfNumber === 'string' && body.erfNumber.trim().length > 0
      ? body.erfNumber.trim().slice(0, 48)
      : 'Unspecified';
  const suburb =
    typeof body.suburb === 'string' && body.suburb.trim().length > 0
      ? body.suburb.trim().slice(0, 80)
      : 'Cape Town Metro';
  const parcelSg26 =
    typeof body.parcelSg26 === 'string' && body.parcelSg26.trim().length > 0
      ? body.parcelSg26.trim().slice(0, 40)
      : null;
  const notes =
    typeof body.notes === 'string' && body.notes.trim().length > 0
      ? body.notes.trim().slice(0, 800)
      : undefined;

  try {
    const screening = await screenEnergyWheeling(
      {
        coordinates: coords,
        parcelSg26,
        notifiedMaxDemandKva:
          typeof body.notifiedMaxDemandKva === 'number'
            ? body.notifiedMaxDemandKva
            : null,
        hasAmiMeter:
          typeof body.hasAmiMeter === 'boolean' ? body.hasAmiMeter : null,
      },
      deps,
    );

    if (screening.supplyAuthority.evidenceTier === 'UPSTREAM_UNAVAILABLE') {
      const code =
        screening.supplyAuthority.unavailableReason === 'timeout'
          ? 'UPSTREAM_TIMEOUT'
          : 'UPSTREAM_UNAVAILABLE';
      return res.status(503).json({
        code,
        message:
          'The municipal electricity supply-authority register is currently unavailable. Please retry later; no dossier was sealed and no export quota was consumed.',
        data: screening,
      });
    }

    let economics: WheelingTariffCalculationResult | null = null;
    if (
      typeof body.annualConsumptionKwh === 'number' &&
      body.annualConsumptionKwh > 0 &&
      typeof body.ppaRateZarPerKwhExVat === 'number' &&
      typeof body.wheeledSharePercent === 'number'
    ) {
      const voltageRaw = String(body.voltageLevel ?? screening.recommendedVoltageLevel ?? 'MV').toUpperCase();
      const voltageLevel: LargeUserVoltageLevel =
        voltageRaw === 'LV' || voltageRaw === 'HV' ? voltageRaw : 'MV';
      economics = calculateWheelingTariffSavings({
        voltageLevel,
        annualConsumptionKwh: body.annualConsumptionKwh,
        notifiedMaxDemandKva:
          typeof body.notifiedMaxDemandKva === 'number'
            ? body.notifiedMaxDemandKva
            : 500,
        ppaRateZarPerKwhExVat: body.ppaRateZarPerKwhExVat,
        wheeledSharePercent: body.wheeledSharePercent,
      });
    }

    const createdAt = (deps.now ?? (() => new Date()))().toISOString();
    const provenanceSources = [
      screening.supplyAuthority.provenance.sourceLayer,
      ...screening.gridCapacity.provenance.sourcesQueried,
    ];

    const canonicalPayload: CanonicalSealPayload = {
      erfNumber,
      allotmentArea: suburb,
      valuationZar: 0,
      monthlyRatesZar: 0,
      zoningCode: screening.supplyAuthority.supplyAuthority,
      coordinates: [screening.coordinates[0], screening.coordinates[1]],
      generatedAt: createdAt,
      tenantId,
      wheelingEligibilityStatus: screening.eligibilityStatus,
      wheelingSupplyAuthority: screening.supplyAuthority.supplyAuthority,
      wheelingApplicableDistributor: screening.supplyAuthority.applicableDistributor,
      wheelingNearestSubstationName: screening.substationHeadroom.nearestSubstationName,
      wheelingRecommendedTariffPlanId: screening.recommendedTariffPlan?.id ?? null,
      wheelingNetAnnualSavingsExVat: economics?.netAnnualSavingsExVat ?? null,
      wheelingNetAnnualSavingsInclVat: economics?.netAnnualSavingsInclVat ?? null,
    };

    const sealId = computeCanonicalPayloadDigest(canonicalPayload);
    const shortCode = deriveShortCode(sealId);

    const pdfBytes = await buildWheelingQualificationDossierPdf({
      erfNumber,
      suburb,
      parcelSg26,
      coordinates: screening.coordinates,
      screening,
      economics,
      notes,
      sealShortCode: shortCode,
      sealDigestHex: sealId,
      generatedAt: createdAt,
    });

    const parcelId = parcelSg26 || erfNumber;
    const sealRecord = createReportSealRecordWithArtifact(
      canonicalPayload,
      {
        parcelId,
        reportType: 'energy_wheeling_dossier',
        ...(identity.uid ? { generatedByUserId: identity.uid } : {}),
        expiresAt: null,
      },
      pdfBytes,
    );

    try {
      await sealStore.saveSeal(sealRecord);
    } catch {
      return res.status(503).json({
        code: 'SEAL_PERSISTENCE_UNAVAILABLE',
        message: 'Cryptographic seal ledger is temporarily unavailable. Export could not be certified.',
      });
    }

    if (requiresSubscriptionQuota && subscriptionStore) {
      let usage: RecordExportUsageResult;
      try {
        usage = await subscriptionStore.recordExportUsage(tenantId);
      } catch {
        return res.status(503).json({
          code: 'QUOTA_STORE_UNAVAILABLE',
          message: 'Export quota verification is temporarily unavailable. Please retry shortly.',
        });
      }
      if (!usage.allowed) {
        return res.status(402).json({
          code: 'QUOTA_EXHAUSTED',
          error: `Monthly dossier export quota (${usage.exportQuota ?? 0}) has been exhausted or subscription is inactive. Upgrade your workspace plan in Billing & Plans.`,
          message: `Monthly dossier export quota (${usage.exportQuota ?? 0}) has been exhausted or subscription is inactive.`,
          planId: usage.planId,
          exportsUsed: usage.exportsUsed,
          exportQuota: usage.exportQuota,
          currentPeriodEnd: usage.currentPeriodEnd,
          upgradeUrl: '/app/settings?tab=billing',
        });
      }
    }

    const dossierId = `wheeling-${sealRecord.shortCode.toLowerCase()}`;
    if (deps.verificationLedger) {
      const ledgerRecord: VerificationLedgerRecord = {
        dossierId,
        sha256Digest: sealRecord.id,
        canonicalPayload: sealRecord.canonicalJson,
        metadata: {
          ...canonicalPayload,
          dossierType: 'ENERGY_WHEELING_QUALIFICATION',
          dossierId,
          shortCode: sealRecord.shortCode,
          suburb,
          parcelSg26,
          pdfBinarySha256: sealRecord.pdfBinarySha256,
          statutoryNotice: screening.statutoryNotice,
          provenanceSources,
          createdAt,
        },
        createdAt,
        tenantId,
      };
      deps.verificationLedger.set(sealRecord.id, ledgerRecord);
    }

    const safeErf = erfNumber.replace(/[^a-zA-Z0-9_-]/g, '-');
    const filename = `CapeWise-Wheeling-Qualification-Erf-${safeErf}.pdf`;

    return res.status(200).json({
      dossierId,
      sha256Digest: sealRecord.id,
      shortCode: sealRecord.shortCode,
      createdAt,
      filename,
      pdfBase64: Buffer.from(pdfBytes).toString('base64'),
      screening,
      economics,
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
  requireAuthMiddleware: RequestHandler,
  deps: EnergyWheelingRouteDeps = {},
): Router {
  const router = Router();
  const requireWheelingTenantMiddleware: RequestHandler = (req, res, next) => {
    const auth = resolveEnergyWheelingAuth(req);
    if ('status' in auth) {
      res.status(auth.status).json({
        code: auth.code,
        message: auth.message,
      });
      return;
    }
    next();
  };

  router.get(
    '/api/infrastructure/energy-wheeling',
    requireAuthMiddleware,
    requireWheelingTenantMiddleware,
    (req, res) => {
      void handleEnergyWheelingRequest(req, res, deps);
    },
  );

  const dossierMiddlewares: RequestHandler[] = [
    requireAuthMiddleware,
    requireWheelingTenantMiddleware,
  ];
  if (deps.dossierEntitlementMiddleware) {
    dossierMiddlewares.push(deps.dossierEntitlementMiddleware);
  }

  router.post(
    '/api/infrastructure/energy-wheeling/dossier',
    ...dossierMiddlewares,
    (req, res) => {
      void handleWheelingDossierExportRequest(req, res, deps);
    },
  );
  return router;
}
