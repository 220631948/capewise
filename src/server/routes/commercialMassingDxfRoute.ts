/**
 * ============================================================
 * FILE: src/server/routes/commercialMassingDxfRoute.ts
 * PURPOSE:
 *   Express route handler for token-authenticated 4-layer 3D Massing DXF
 *   downloads for paid one-off Site Pack and Feasibility Pack orders.
 *
 * RESPONSIBILITIES:
 *   - Validate :sealId and 24-hour HMAC entitlement token via
 *     PaymentGatewayService.verifyEntitlementToken (invoked unconditionally
 *     before user-controlled early returns).
 *   - Enforce strict sealId binding and tier coverage (doesProfileCover
 *     TIER_1_FACTUAL so both Site Pack and Feasibility Pack tokens unlock).
 *   - Route expired tokens to /support/report-recovery (302 for HTML Accept,
 *     403 JSON with recoveryPath for API clients).
 *   - Parse and validate optional coordinateMode / mode and zone query params.
 *   - Resolve the seal record via ReportSealStore and live cadastral polygon
 *     + DMS zoning via lookupLiveCoctErf, then generate and stream the
 *     4-layer 3D Massing DXF via exportParcelDxfEnvelope.
 *
 * ARCHITECTURE ROLE:
 *   Mounted in server.ts on GET /api/commercial/artifacts/:sealId/massing.dxf
 *   and GET /api/commercial/artifacts/:sealId/dxf behind planningLimiter.
 *
 * KEY ELEMENTS:
 *   - createCommercialMassingDxfHandler
 *   - normalizeCommercialDxfCoordinateMode
 *   - CommercialMassingDxfRouteDeps
 *
 * DEPENDENCIES:
 *   - express (type-only)
 *   - ../../services/commercial/PaymentGatewayService.ts
 *   - ../../services/reports/ReportSealStore.ts
 *   - ../../services/cad/dxfEnvelopeExporter.ts
 *   - ../../services/ZoningEnvelopeMassingService.ts
 *   - ../commercial/coctErfLookupService.ts
 *
 * DATA FLOW:
 *   HTTP GET request -> HMAC token + sealId + profile verification ->
 *   ReportSealStore -> lookupLiveCoctErf -> exportParcelDxfEnvelope ->
 *   application/dxf attachment
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Created to deliver 4-layer 3D Massing DXF directly on
 *     /commercial/success alongside the sealed PDF dossier.
 * ============================================================
 */

import type { NextFunction, Request, RequestHandler, Response } from 'express';
import {
  doesProfileCover,
  type TokenVerificationResult,
} from '../../services/commercial/PaymentGatewayService.ts';
import {
  ReportSealStore,
  type ReportSealStoreDeps,
} from '../../services/reports/ReportSealStore.ts';
import {
  CadDxfInputError,
  exportParcelDxfEnvelope,
  type DxfCoordinateMode,
} from '../../services/cad/dxfEnvelopeExporter.ts';
import { resolveExactDmsZoningParams } from '../../services/ZoningEnvelopeMassingService.ts';
import {
  CoctCadastreUnavailableError,
  lookupLiveCoctErf,
  type CoctErfLookupResult,
} from '../commercial/coctErfLookupService.ts';
import type { ReportSealRecord } from '../../services/reports/types.ts';

export interface CommercialMassingDxfRouteDeps {
  getDb: () => ReportSealStoreDeps['db'] | null | undefined;
  getPaymentGateway: () => {
    verifyEntitlementToken: (token: string) => TokenVerificationResult;
  } | null;
  planningError: (res: Response, err: unknown) => unknown;
  lookupParcel?: (erfNumber: string, suburb?: string) => Promise<CoctErfLookupResult>;
  exportDxf?: typeof exportParcelDxfEnvelope;
  getSeal?: (sealId: string) => Promise<ReportSealRecord | null>;
}

const COORDINATE_MODE_ALIASES: Record<string, DxfCoordinateMode> = {
  local_metric: 'local_metric',
  georeferenced_lo19: 'georeferenced_lo19',
  lo19: 'georeferenced_lo19',
  utm_34s: 'utm_34s',
  utm34s: 'utm_34s',
};

export function normalizeCommercialDxfCoordinateMode(
  raw: unknown
): { ok: true; mode: DxfCoordinateMode } | { ok: false; raw: string } {
  if (raw == null || String(raw).trim() === '') {
    return { ok: true, mode: 'local_metric' };
  }
  const normalized = String(raw).trim().toLowerCase();
  const mapped = COORDINATE_MODE_ALIASES[normalized];
  if (!mapped) {
    return { ok: false, raw: String(raw).trim() };
  }
  return { ok: true, mode: mapped };
}

function extractHeaderToken(req: Request): string {
  const raw =
    req.headers?.['x-entitlement-token'] ?? req.headers?.['x-capewise-entitlement-token'];
  if (typeof raw === 'string') return raw.trim();
  if (Array.isArray(raw) && typeof raw[0] === 'string') return raw[0].trim();
  return '';
}

function sanitizeFileSlug(raw?: string | null): string {
  const normalized = (raw ?? 'parcel').replace(/[^a-zA-Z0-9_-]+/g, '-');
  let start = 0;
  let end = normalized.length;
  while (start < end && normalized[start] === '-') start += 1;
  while (end > start && normalized[end - 1] === '-') end -= 1;
  const cleaned = normalized.slice(start, end);
  return (cleaned || 'parcel').slice(0, 40);
}

/**
 * Factory for GET /api/commercial/artifacts/:sealId/massing.dxf
 * and GET /api/commercial/artifacts/:sealId/dxf.
 */
export function createCommercialMassingDxfHandler(
  deps: CommercialMassingDxfRouteDeps
): RequestHandler {
  const lookupParcel = deps.lookupParcel ?? ((erf: string, suburb?: string) => lookupLiveCoctErf(erf, suburb));
  const exportDxf = deps.exportDxf ?? exportParcelDxfEnvelope;

  return async (req: Request, res: Response, _next: NextFunction) => {
    try {
      const sealId = String(req.params.sealId || '').trim();
      const queryToken = typeof req.query.token === 'string' ? req.query.token.trim() : '';
      const token = queryToken || extractHeaderToken(req);

      const gateway = deps.getPaymentGateway();
      // Invoke verifyEntitlementToken unconditionally before user-controlled early returns.
      const verification: TokenVerificationResult | null = gateway
        ? gateway.verifyEntitlementToken(token)
        : null;

      if (!sealId) {
        return res.status(400).json({ error: 'sealId is required', code: 'MISSING_SEAL_ID' });
      }
      if (!token) {
        return res.status(401).json({ error: 'Entitlement token required', code: 'TOKEN_REQUIRED' });
      }
      if (!gateway || !verification) {
        return res
          .status(503)
          .json({ error: 'Payment gateway not configured', code: 'PSP_NOT_CONFIGURED' });
      }

      if (!verification.valid) {
        if (verification.reason === 'TOKEN_EXPIRED') {
          const recoveryPath = `/support/report-recovery?reason=TOKEN_EXPIRED&sealId=${encodeURIComponent(sealId)}`;
          const acceptHeader = String(req.headers.accept || '');
          if (acceptHeader.includes('text/html') && !acceptHeader.includes('application/json')) {
            return res.redirect(302, recoveryPath);
          }
          return res.status(403).json({
            error: 'Download link has expired after the 24-hour entitlement window.',
            code: 'TOKEN_EXPIRED',
            reason: 'TOKEN_EXPIRED',
            recoveryPath,
          });
        }
        return res.status(401).json({
          error: 'Token invalid or expired',
          code: 'TOKEN_INVALID_OR_EXPIRED',
          reason: verification.reason,
        });
      }

      if (!verification.sealId || verification.sealId !== sealId) {
        return res.status(403).json({
          error: 'Token seal mismatch',
          code: 'TOKEN_SEAL_MISMATCH',
        });
      }

      if (!doesProfileCover(verification.profile, 'TIER_1_FACTUAL')) {
        return res.status(403).json({
          error: 'Entitlement profile does not cover 3D Massing DXF export.',
          code: 'INSUFFICIENT_ENTITLEMENT_PROFILE',
        });
      }

      const rawMode =
        req.query.coordinateMode != null && String(req.query.coordinateMode).trim() !== ''
          ? req.query.coordinateMode
          : req.query.mode;
      const modeResult = normalizeCommercialDxfCoordinateMode(rawMode);
      if (modeResult.ok === false) {
        return res.status(400).json({
          error:
            'Unsupported coordinateMode. Use local_metric, georeferenced_lo19 (or lo19), or utm_34s (or utm34s).',
          code: 'INVALID_COORDINATE_MODE',
        });
      }

      const rawZoneParam =
        typeof req.query.zone === 'string' && req.query.zone.trim()
          ? req.query.zone.trim()
          : typeof req.query.zoningCode === 'string' && req.query.zoningCode.trim()
            ? req.query.zoningCode.trim()
            : '';

      if (rawZoneParam && !resolveExactDmsZoningParams(rawZoneParam)) {
        return res.status(400).json({
          error: `Unsupported or unmapped DMS 2015 zoning code "${rawZoneParam}".`,
          code: 'INVALID_ZONING_CODE',
        });
      }

      let seal: ReportSealRecord | null = null;
      if (deps.getSeal) {
        seal = await deps.getSeal(sealId);
      } else {
        const db = deps.getDb();
        if (!db) {
          return res.status(503).json({
            error: 'Seal ledger is unreachable',
            code: 'SEAL_STORE_UNAVAILABLE',
          });
        }
        const sealStore = new ReportSealStore({ db });
        seal = await sealStore.getSealByIdOrShortCode(sealId);
      }

      if (!seal) {
        return res.status(404).json({ error: 'SEAL_NOT_FOUND', code: 'SEAL_NOT_FOUND' });
      }

      let lookupResult: CoctErfLookupResult;
      try {
        lookupResult = await lookupParcel(seal.erfNumber, seal.allotmentArea);
      } catch (err) {
        if (err instanceof CoctCadastreUnavailableError) {
          return res.status(503).json({
            error:
              'City of Cape Town cadastre lookup is temporarily unavailable. Your sealed PDF remains available; please retry the 3D DXF download shortly.',
            code: 'COCT_CADASTRE_UNAVAILABLE',
          });
        }
        return res.status(503).json({
          error:
            'Unable to fetch live cadastral geometry right now. Please retry the 3D DXF download shortly.',
          code: 'COCT_CADASTRE_UNAVAILABLE',
        });
      }

      if (
        lookupResult.status !== 'found' ||
        !Array.isArray(lookupResult.parcel.ring) ||
        lookupResult.parcel.ring.length < 3
      ) {
        return res.status(422).json({
          error:
            'Cadastral boundary polygon could not be resolved for this parcel. Please retry or open CAD Preview.',
          code: 'PARCEL_GEOMETRY_UNAVAILABLE',
        });
      }

      const candidateZone =
        rawZoneParam || lookupResult.parcel.zoning || seal.zoningCode || '';
      const resolvedZoning = resolveExactDmsZoningParams(candidateZone);
      if (!resolvedZoning) {
        return res.status(422).json({
          error:
            'A recognized Cape Town DMS 2015 zoning code is required to build the 3D massing envelope. Open CAD Preview to select a zoning code.',
          code: 'UNSUPPORTED_ZONING_CODE',
        });
      }

      const result = exportDxf({
        ring: lookupResult.parcel.ring,
        zoningCode: resolvedZoning.code,
        erfNumber: lookupResult.parcel.erfNumber || seal.erfNumber,
        sg26Code: lookupResult.parcel.sg26Code || seal.parcelId || verification.sg26 || null,
        suburb: lookupResult.parcel.suburb || seal.allotmentArea || null,
        coordinateMode: modeResult.mode,
        includeMassing: true,
      });

      const slug = sanitizeFileSlug(
        lookupResult.parcel.erfNumber || seal.erfNumber || seal.shortCode
      );
      res.setHeader('Content-Type', 'application/dxf; charset=utf-8');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="capewise-erf-${slug}-massing.dxf"`
      );
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'private, no-store');
      res.setHeader('X-CapeWise-Seal-Id', seal.id);
      res.setHeader('X-CapeWise-Short-Code', seal.shortCode);
      return res.status(200).send(result.dxf);
    } catch (err) {
      if (err instanceof CadDxfInputError) {
        return res.status(400).json({
          error: err.message,
          code: err.code,
        });
      }
      deps.planningError(res, err);
    }
  };
}
