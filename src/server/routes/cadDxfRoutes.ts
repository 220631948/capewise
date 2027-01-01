/**
 * ============================================================
 * FILE: src/server/routes/cadDxfRoutes.ts
 * PURPOSE:
 *   Express HTTP routes for CapeWise Architect 4-layer projected DXF export.
 *   Exposes public rate-limited 2D setback preview DXF and authenticated 3D
 *   massing DXF download.
 *
 * RESPONSIBILITIES:
 *   - POST /api/cad/dxf/preview (public, rate-limited): strictly 2D DXF
 *     (01_ERF_BOUNDARY, 02_DMS_SETBACKS, 04_CONSTRAINTS_DISCLAIMER) + summary
 *     JSON + normalized inline SVG schematic paths.
 *   - POST /api/cad/dxf/massing (dual-gated): full 4-layer 3D massing DXF
 *     returned as application/dxf attachment when authorized by either:
 *       Path A: Active paid workspace subscription (pro/team/enterprise) with
 *               remaining monthly exportQuota via createRequireEntitlement,
 *               incrementing workspace export usage on success.
 *       Path B: Valid parcel-bound 24-hour HMAC Site Pack entitlement token
 *               (X-Entitlement-Token header or body.entitlementToken) verified
 *               via PaymentGatewayService.verifyEntitlementToken and
 *               doesEntitlementTokenMatchRequest.
 *   - Validate request body with Zod and reject invalid/Null-Island vertices.
 *
 * ARCHITECTURE ROLE:
 *   Thin Express router over src/services/cad/dxfEnvelopeExporter.ts.
 *
 * KEY ELEMENTS:
 *   - createCadDxfRouter(requireAuthMiddleware, limiter, entitlementDeps)
 *   - handleCadDxfPreview()
 *   - handleCadDxfMassing()
 *
 * DEPENDENCIES:
 *   - express, zod
 *   - ../../services/cad/dxfEnvelopeExporter
 *   - ../requireEntitlement
 *   - ../../services/commercial/PaymentGatewayService
 *   - ../../services/billing/planCatalog
 *   - ../../services/ZoningEnvelopeMassingService
 *   - ../http/sendSafeError
 *
 * DATA FLOW:
 *   Input: JSON { ring: [[lng,lat],...], zoningCode, erfNumber?, sg26Code?, suburb?, coordinateMode?, entitlementToken?, buyerEmail? }
 *   Output: JSON preview or application/dxf binary/text attachment
 *
 * CHANGE NOTES:
 *   - 2026-12-31: Run optional auth and entitlement token verification unconditionally before
 *     branching on sitePackToken, and mount a default express-rate-limit middleware on
 *     POST /api/cad/dxf/massing to resolve CodeQL alerts.
 *   - 2026-12-30: Enforced dual-path paid subscription + Site Pack HMAC entitlement gating on POST /api/cad/dxf/massing.
 *   - 2026-12-30: Initial authoring for Beyond Limits v4 Pillar 2A.
 *   - 2026-12-31: Enforced fail-closed DMS 2015 zoning validation via
 *     resolveExactDmsZoningParams (no SR1 fallback), separated typed 4xx
 *     CadDxfInputError responses from 5xx sendSafeError reporting, raised ring
 *     vertex limit to 5,000, and added lo19AxisOrientation support.
 * ============================================================
 */

import { Router, type Request, type Response, type NextFunction, type RequestHandler } from 'express';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import {
  CadDxfInputError,
  exportCorridorDxfAlignment,
  exportLogisticsDxfOverlay,
  exportParcelDxfEnvelope,
  type DxfCoordinateMode,
  type Lo19AxisOrientation,
} from '../../services/cad/dxfEnvelopeExporter.ts';
import { resolveExactDmsZoningParams } from '../../services/ZoningEnvelopeMassingService.ts';
import { sendSafeError } from '../http/sendSafeError.ts';
import { createRequireEntitlement } from '../requireEntitlement.ts';
import {
  doesEntitlementTokenMatchRequest,
  type TokenVerificationResult,
} from '../../services/commercial/PaymentGatewayService.ts';
import { planIncludes3dDxfMassing } from '../../services/billing/planCatalog.ts';
import type { SubscriptionRecord } from '../../services/billing/types.ts';
import type { RecordExportUsageResult } from '../../services/billing/SubscriptionStore.ts';

const zoningCodeSchema = z
  .string()
  .trim()
  .min(1, 'zoningCode is required.')
  .max(120)
  .transform((raw, ctx) => {
    const resolved = resolveExactDmsZoningParams(raw);
    if (!resolved) {
      ctx.addIssue({
        code: 'custom',
        message: `Unsupported or unmapped DMS 2015 zoning code "${raw}". Provide a codified Cape Town DMS zoning code (e.g. SR1, GR2, GB1).`,
      });
      return z.NEVER;
    }
    return resolved.code;
  });

export interface CadDxfRouteDependencies {
  exportParcelDxfEnvelope?: typeof exportParcelDxfEnvelope;
}

const cadDxfRequestSchema = z.object({
  ring: z
    .array(z.tuple([z.number(), z.number()]))
    .min(3)
    .max(5000),
  zoningCode: zoningCodeSchema,
  erfNumber: z.string().trim().max(64).nullable().optional(),
  sg26Code: z.string().trim().max(32).nullable().optional(),
  suburb: z.string().trim().max(80).nullable().optional(),
  coordinateMode: z
    .enum(['local_metric', 'georeferenced_lo19', 'utm_34s'])
    .default('local_metric'),
  lo19AxisOrientation: z
    .enum(['south_oriented', 'cad_right_handed'])
    .default('south_oriented'),
  proposedHeightM: z.number().positive().max(250).nullable().optional(),
  entitlementToken: z.string().trim().max(2048).nullable().optional(),
  buyerEmail: z.string().trim().email().max(254).nullable().optional(),
});

export interface CadDxfEntitlementDeps extends CadDxfRouteDependencies {
  getSubscription?: (tenantId: string) => Promise<SubscriptionRecord | null>;
  recordExportUsage?: (tenantId: string) => Promise<RecordExportUsageResult>;
  verifyEntitlementToken?: (token: string) => TokenVerificationResult | null;
  resolveOptionalAuth?: (req: Request) => Promise<void>;
  massingLimiter?: RequestHandler;
}

interface CadMassingAuthContext {
  source: 'subscription' | 'site_pack_token';
  tenantId?: string;
  isSuperAdmin?: boolean;
}

type CadMassingRequest = Request & {
  auth?: {
    identity?: {
      uid?: string | null;
      email?: string | null;
      tenantId?: string | null;
      role?: string | null;
      isSuperAdmin?: boolean;
    };
    decodedToken?: {
      uid?: string;
      email?: string;
    };
    token?: {
      plan?: string;
    };
  };
  cadMassingAuth?: CadMassingAuthContext;
};

function sanitizeFileSlug(raw?: string | null): string {
  const normalized = (raw ?? 'parcel').replace(/[^a-zA-Z0-9_-]+/g, '-');
  let start = 0;
  let end = normalized.length;
  while (start < end && normalized[start] === '-') start += 1;
  while (end > start && normalized[end - 1] === '-') end -= 1;
  const cleaned = normalized.slice(start, end);
  return (cleaned || 'parcel').slice(0, 40);
}

type CadDxfExporterFn = typeof exportParcelDxfEnvelope;

function resolveExporter(
  depsOrExporter?: CadDxfRouteDependencies | CadDxfExporterFn,
): CadDxfExporterFn {
  if (typeof depsOrExporter === 'function') {
    return depsOrExporter;
  }
  return depsOrExporter?.exportParcelDxfEnvelope ?? exportParcelDxfEnvelope;
}

function extractHeaderString(req: Request, name: string): string {
  const raw = req.headers?.[name];
  if (typeof raw === 'string') return raw.trim();
  if (Array.isArray(raw) && typeof raw[0] === 'string') return raw[0].trim();
  return '';
}

function extractEntitlementToken(req: Request): string {
  const headerToken =
    extractHeaderString(req, 'x-entitlement-token') ||
    extractHeaderString(req, 'x-capewise-entitlement-token');
  if (headerToken) return headerToken;
  const bodyToken = (req.body as { entitlementToken?: unknown } | undefined)?.entitlementToken;
  return typeof bodyToken === 'string' ? bodyToken.trim() : '';
}

function extractBuyerEmail(req: CadMassingRequest): string | undefined {
  const bodyEmail = (req.body as { buyerEmail?: unknown } | undefined)?.buyerEmail;
  if (typeof bodyEmail === 'string' && bodyEmail.trim()) return bodyEmail.trim();
  const headerEmail = extractHeaderString(req, 'x-buyer-email');
  if (headerEmail) return headerEmail;
  const authEmail = req.auth?.identity?.email || req.auth?.decodedToken?.email;
  return typeof authEmail === 'string' && authEmail.trim() ? authEmail.trim() : undefined;
}

function extractRequestedSg26(req: Request): string | undefined {
  const body = req.body as { sg26Code?: unknown; sg26?: unknown } | undefined;
  const candidate =
    typeof body?.sg26Code === 'string' && body.sg26Code.trim()
      ? body.sg26Code.trim()
      : typeof body?.sg26 === 'string' && body.sg26.trim()
        ? body.sg26.trim()
        : '';
  return candidate || undefined;
}

export function handleCadDxfPreview(
  req: Request,
  res: Response,
  depsOrExporter: CadDxfRouteDependencies | CadDxfExporterFn = {},
): Response {
  const parsed = cadDxfRequestSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({
      code: 'INVALID_CAD_REQUEST',
      message: 'Provide a valid EPSG:4326 polygon ring (3-5000 [lng, lat] vertices) and a recognized DMS 2015 zoningCode.',
      issues: parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
    });
  }

  try {
    const exporter = resolveExporter(depsOrExporter);
    const result = exporter({
      ring: parsed.data.ring.map((p): [number, number] => [Number(p[0]), Number(p[1])]),
      zoningCode: parsed.data.zoningCode,
      erfNumber: parsed.data.erfNumber ?? null,
      sg26Code: parsed.data.sg26Code ?? null,
      suburb: parsed.data.suburb ?? null,
      coordinateMode: parsed.data.coordinateMode as DxfCoordinateMode,
      lo19AxisOrientation: parsed.data.lo19AxisOrientation as Lo19AxisOrientation,
      includeMassing: false,
      proposedHeightM: parsed.data.proposedHeightM ?? null,
    });
    return res.status(200).json({ data: result });
  } catch (err) {
    if (err instanceof CadDxfInputError) {
      return res.status(400).json({
        code: err.code,
        message: err.message,
      });
    }
    sendSafeError(res, err, {
      code: 'CAD_DXF_PREVIEW_ERROR',
      message: 'DXF preview could not be generated.',
    });
    return res;
  }
}

export function handleCadDxfMassing(
  req: Request,
  res: Response,
  depsOrExporter: CadDxfRouteDependencies | CadDxfExporterFn = {},
): Response {
  const parsed = cadDxfRequestSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({
      code: 'INVALID_CAD_REQUEST',
      message: 'Provide a valid EPSG:4326 polygon ring (3-5000 [lng, lat] vertices) and a recognized DMS 2015 zoningCode.',
      issues: parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
    });
  }

  try {
    const exporter = resolveExporter(depsOrExporter);
    const result = exporter({
      ring: parsed.data.ring.map((p): [number, number] => [Number(p[0]), Number(p[1])]),
      zoningCode: parsed.data.zoningCode,
      erfNumber: parsed.data.erfNumber ?? null,
      sg26Code: parsed.data.sg26Code ?? null,
      suburb: parsed.data.suburb ?? null,
      coordinateMode: parsed.data.coordinateMode as DxfCoordinateMode,
      lo19AxisOrientation: parsed.data.lo19AxisOrientation as Lo19AxisOrientation,
      includeMassing: true,
      proposedHeightM: parsed.data.proposedHeightM ?? null,
    });
    const slug = sanitizeFileSlug(parsed.data.erfNumber ?? parsed.data.sg26Code);
    res.setHeader('Content-Type', 'application/dxf; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="capewise-erf-${slug}-massing.dxf"`,
    );
    res.setHeader('X-Content-Type-Options', 'nosniff');
    return res.status(200).send(result.dxf);
  } catch (err) {
    if (err instanceof CadDxfInputError) {
      return res.status(400).json({
        code: err.code,
        message: err.message,
      });
    }
    sendSafeError(res, err, {
      code: 'CAD_DXF_MASSING_ERROR',
      message: '3D DXF massing export failed.',
    });
    return res;
  }
}

export function createCadDxfMassingEntitlementMiddleware(
  requireAuthMiddleware: RequestHandler,
  entitlementDeps?: CadDxfEntitlementDeps,
): RequestHandler {
  const subscriptionEntitlementMiddleware = entitlementDeps?.getSubscription
    ? createRequireEntitlement(
        { getSubscription: entitlementDeps.getSubscription },
        'cad-3d-massing',
        { requiredTier: 'pro', enforceQuota: true },
      )
    : null;

  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const cadReq = req as CadMassingRequest;
    const sitePackToken = extractEntitlementToken(req);

    // Resolve optional bearer auth and evaluate any supplied Site Pack HMAC token
    // unconditionally before branching so neither check is guarded by user-controlled input.
    if (entitlementDeps?.resolveOptionalAuth) {
      try {
        await entitlementDeps.resolveOptionalAuth(req);
      } catch {
        // Guest or expired Bearer header must not crash token verification; uid stays unset.
      }
    }

    const verifyRes = entitlementDeps?.verifyEntitlementToken
      ? entitlementDeps.verifyEntitlementToken(sitePackToken)
      : null;

    // Path B: One-off Site Pack 24-hour HMAC entitlement token
    if (sitePackToken) {
      if (!entitlementDeps?.verifyEntitlementToken || !verifyRes) {
        res.status(503).json({
          code: 'ENTITLEMENT_SERVICE_UNAVAILABLE',
          error: 'Entitlement token verification is not configured on this server.',
        });
        return;
      }

      if (!verifyRes.valid) {
        const isExpired = verifyRes.reason === 'TOKEN_EXPIRED';
        res.status(401).json({
          code: isExpired ? 'TOKEN_EXPIRED' : 'INVALID_ENTITLEMENT_TOKEN',
          error: isExpired
            ? 'Your 24-hour Site Pack entitlement token has expired. Purchase a new Site Pack or upgrade to Pro.'
            : 'Invalid or malformed Site Pack entitlement token.',
        });
        return;
      }

      const reqUid =
        (typeof cadReq.auth?.identity?.uid === 'string' && cadReq.auth.identity.uid.trim()) ||
        (typeof cadReq.auth?.decodedToken?.uid === 'string' && cadReq.auth.decodedToken.uid.trim()) ||
        undefined;
      const reqEmail = extractBuyerEmail(cadReq);
      const reqSg26 = extractRequestedSg26(req);

      const matches = doesEntitlementTokenMatchRequest(verifyRes, {
        uid: reqUid,
        buyerEmail: reqEmail,
        sg26: reqSg26,
        profile: 'TIER_1_FACTUAL',
      });

      if (!matches) {
        res.status(403).json({
          code: 'ENTITLEMENT_TOKEN_MISMATCH',
          error: 'This Site Pack entitlement token is bound to a different parcel or requester.',
        });
        return;
      }

      cadReq.cadMassingAuth = { source: 'site_pack_token' };
      next();
      return;
    }

    // Path A: Paid workspace subscription (authenticate, verify tier & quota)
    let authPassed = false;
    await new Promise<void>((resolve, reject) => {
      let settled = false;
      const done = (err?: unknown) => {
        if (settled) return;
        settled = true;
        if (err) reject(err);
        else resolve();
      };
      try {
        const maybePromise = requireAuthMiddleware(req, res, (err?: unknown) => {
          if (!err) authPassed = true;
          done(err);
        });
        Promise.resolve(maybePromise)
          .then(() => {
            if (!authPassed) done();
          })
          .catch(done);
      } catch (err) {
        done(err);
      }
    }).catch((err) => {
      next(err);
    });

    if (!authPassed || res.headersSent || res.writableEnded) {
      return;
    }

    const identity = cadReq.auth?.identity;
    const isSuperAdmin = Boolean(identity?.isSuperAdmin || identity?.role === 'super_admin');
    if (isSuperAdmin) {
      cadReq.cadMassingAuth = {
        source: 'subscription',
        tenantId: identity?.tenantId ?? undefined,
        isSuperAdmin: true,
      };
      next();
      return;
    }

    if (!subscriptionEntitlementMiddleware || !entitlementDeps?.getSubscription) {
      res.status(503).json({
        code: 'ENTITLEMENT_SERVICE_UNAVAILABLE',
        error: 'Subscription entitlement verification is temporarily unavailable.',
      });
      return;
    }

    let entitlementPassed = false;
    await new Promise<void>((resolve, reject) => {
      Promise.resolve(
        subscriptionEntitlementMiddleware(req, res, (err?: unknown) => {
          if (err) {
            reject(err);
            return;
          }
          entitlementPassed = true;
          resolve();
        }),
      )
        .then(() => {
          if (!entitlementPassed) resolve();
        })
        .catch(reject);
    }).catch((err) => {
      next(err);
    });

    if (!entitlementPassed || res.headersSent || res.writableEnded) {
      return;
    }

    // Defense-in-depth: confirm plan catalog explicitly grants 3D DXF massing
    const tenantId = typeof identity?.tenantId === 'string' ? identity.tenantId.trim() : '';
    if (tenantId) {
      const sub = await entitlementDeps.getSubscription(tenantId);
      if (!sub || !planIncludes3dDxfMassing(sub.planId)) {
        res.status(402).json({
          code: 'TIER_UPGRADE_REQUIRED',
          error: '4-layer 3D Massing DXF exports require a Pro, Team, or Enterprise plan, or a one-off Site Pack.',
          currentTier: sub?.planId ?? 'free',
          requiredTier: 'pro',
        });
        return;
      }
    }

    cadReq.cadMassingAuth = {
      source: 'subscription',
      tenantId: tenantId || undefined,
      isSuperAdmin: false,
    };
    next();
  };
}

const cadCorridorConflictMarkerSchema = z.object({
  layer: z.string().trim().min(1).max(64),
  label: z.string().trim().min(1).max(160),
  coordinates: z.tuple([z.number(), z.number()]),
  distanceMeters: z.number().nonnegative().nullable().optional(),
});

const cadCorridorDxfRequestSchema = z.object({
  coordinates: z
    .array(z.tuple([z.number(), z.number()]))
    .min(2)
    .max(1000),
  halfWidthMeters: z.number().positive().max(5000).default(15),
  corridorName: z.string().trim().max(120).nullable().optional(),
  coordinateMode: z
    .enum(['local_metric', 'georeferenced_lo19', 'utm_34s'])
    .default('local_metric'),
  homesPassedCount: z.number().nonnegative().nullable().optional(),
  homesPassedPerKm: z.number().nonnegative().nullable().optional(),
  conflicts: z.array(cadCorridorConflictMarkerSchema).max(200).optional(),
});

export function handleCadCorridorDxfPreview(req: Request, res: Response): Response {
  const parsed = cadCorridorDxfRequestSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({
      code: 'INVALID_CORRIDOR_CAD_REQUEST',
      message: 'Provide a valid EPSG:4326 LineString (2-1000 [lng, lat] vertices) and positive halfWidthMeters.',
      issues: parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
    });
  }

  try {
    const result = exportCorridorDxfAlignment({
      coordinates: parsed.data.coordinates.map((p): [number, number] => [Number(p[0]), Number(p[1])]),
      halfWidthMeters: parsed.data.halfWidthMeters,
      corridorName: parsed.data.corridorName ?? null,
      coordinateMode: parsed.data.coordinateMode as DxfCoordinateMode,
      homesPassedCount: parsed.data.homesPassedCount ?? null,
      homesPassedPerKm: parsed.data.homesPassedPerKm ?? null,
      conflicts: (parsed.data.conflicts ?? []).map((c) => ({
        layer: c.layer,
        label: c.label,
        coordinates: [Number(c.coordinates[0]), Number(c.coordinates[1])] as [number, number],
        distanceMeters: c.distanceMeters ?? null,
      })),
    });
    return res.status(200).json({ data: result });
  } catch (err) {
    if (err instanceof CadDxfInputError) {
      return res.status(400).json({
        code: err.code,
        message: err.message,
      });
    }
    sendSafeError(res, err, {
      code: 'CAD_CORRIDOR_DXF_PREVIEW_ERROR',
      message: 'Corridor DXF preview could not be generated.',
    });
    return res;
  }
}

export function handleCadCorridorDxfDownload(req: Request, res: Response): Response {
  const parsed = cadCorridorDxfRequestSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({
      code: 'INVALID_CORRIDOR_CAD_REQUEST',
      message: 'Provide a valid EPSG:4326 LineString (2-1000 [lng, lat] vertices) and positive halfWidthMeters.',
      issues: parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
    });
  }

  try {
    const result = exportCorridorDxfAlignment({
      coordinates: parsed.data.coordinates.map((p): [number, number] => [Number(p[0]), Number(p[1])]),
      halfWidthMeters: parsed.data.halfWidthMeters,
      corridorName: parsed.data.corridorName ?? null,
      coordinateMode: parsed.data.coordinateMode as DxfCoordinateMode,
      homesPassedCount: parsed.data.homesPassedCount ?? null,
      homesPassedPerKm: parsed.data.homesPassedPerKm ?? null,
      conflicts: (parsed.data.conflicts ?? []).map((c) => ({
        layer: c.layer,
        label: c.label,
        coordinates: [Number(c.coordinates[0]), Number(c.coordinates[1])] as [number, number],
        distanceMeters: c.distanceMeters ?? null,
      })),
    });
    const slug = sanitizeFileSlug(parsed.data.corridorName ?? 'corridor');
    res.setHeader('Content-Type', 'application/dxf; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="capewise-corridor-${slug}.dxf"`,
    );
    res.setHeader('X-Content-Type-Options', 'nosniff');
    return res.status(200).send(result.dxf);
  } catch (err) {
    if (err instanceof CadDxfInputError) {
      return res.status(400).json({
        code: err.code,
        message: err.message,
      });
    }
    sendSafeError(res, err, {
      code: 'CAD_CORRIDOR_DXF_EXPORT_ERROR',
      message: 'Corridor DXF export failed.',
    });
    return res;
  }
}

const cadLogisticsDxfRequestSchema = z.object({
  craneMast: z.tuple([z.number(), z.number()]),
  jibRadiusMeters: z.number().positive().max(200).default(40),
  hoardingOffsetMeters: z.number().nonnegative().max(50).default(2.5),
  parcelRing: z.array(z.tuple([z.number(), z.number()])).min(3).max(5000).nullable().optional(),
  siteName: z.string().trim().max(120).nullable().optional(),
  coordinateMode: z
    .enum(['local_metric', 'georeferenced_lo19', 'utm_34s'])
    .default('local_metric'),
  lo19AxisOrientation: z
    .enum(['south_oriented', 'cad_right_handed'])
    .default('south_oriented'),
  oversailingNeighborCount: z.number().nonnegative().nullable().optional(),
  conflicts: z.array(cadCorridorConflictMarkerSchema).max(200).optional(),
});

export function handleCadLogisticsDxfPreview(req: Request, res: Response): Response {
  const parsed = cadLogisticsDxfRequestSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({
      code: 'INVALID_LOGISTICS_CAD_REQUEST',
      message:
        'Provide a valid EPSG:4326 craneMast [lng, lat], jibRadiusMeters (1-200), and hoardingOffsetMeters (0-50).',
      issues: parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
    });
  }

  try {
    const result = exportLogisticsDxfOverlay({
      craneMast: [Number(parsed.data.craneMast[0]), Number(parsed.data.craneMast[1])],
      jibRadiusMeters: parsed.data.jibRadiusMeters,
      hoardingOffsetMeters: parsed.data.hoardingOffsetMeters,
      parcelRing: parsed.data.parcelRing
        ? parsed.data.parcelRing.map((p): [number, number] => [Number(p[0]), Number(p[1])])
        : null,
      siteName: parsed.data.siteName ?? null,
      coordinateMode: parsed.data.coordinateMode as DxfCoordinateMode,
      lo19AxisOrientation: parsed.data.lo19AxisOrientation as Lo19AxisOrientation,
      oversailingNeighborCount: parsed.data.oversailingNeighborCount ?? null,
      conflicts: (parsed.data.conflicts ?? []).map((c) => ({
        layer: c.layer,
        label: c.label,
        coordinates: [Number(c.coordinates[0]), Number(c.coordinates[1])] as [number, number],
        distanceMeters: c.distanceMeters ?? null,
      })),
    });
    return res.status(200).json({ data: result });
  } catch (err) {
    if (err instanceof CadDxfInputError) {
      return res.status(400).json({
        code: err.code,
        message: err.message,
      });
    }
    sendSafeError(res, err, {
      code: 'CAD_LOGISTICS_DXF_PREVIEW_ERROR',
      message: 'Site logistics DXF preview could not be generated.',
    });
    return res;
  }
}

export function handleCadLogisticsDxfDownload(req: Request, res: Response): Response {
  const parsed = cadLogisticsDxfRequestSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({
      code: 'INVALID_LOGISTICS_CAD_REQUEST',
      message:
        'Provide a valid EPSG:4326 craneMast [lng, lat], jibRadiusMeters (1-200), and hoardingOffsetMeters (0-50).',
      issues: parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
    });
  }

  try {
    const result = exportLogisticsDxfOverlay({
      craneMast: [Number(parsed.data.craneMast[0]), Number(parsed.data.craneMast[1])],
      jibRadiusMeters: parsed.data.jibRadiusMeters,
      hoardingOffsetMeters: parsed.data.hoardingOffsetMeters,
      parcelRing: parsed.data.parcelRing
        ? parsed.data.parcelRing.map((p): [number, number] => [Number(p[0]), Number(p[1])])
        : null,
      siteName: parsed.data.siteName ?? null,
      coordinateMode: parsed.data.coordinateMode as DxfCoordinateMode,
      lo19AxisOrientation: parsed.data.lo19AxisOrientation as Lo19AxisOrientation,
      oversailingNeighborCount: parsed.data.oversailingNeighborCount ?? null,
      conflicts: (parsed.data.conflicts ?? []).map((c) => ({
        layer: c.layer,
        label: c.label,
        coordinates: [Number(c.coordinates[0]), Number(c.coordinates[1])] as [number, number],
        distanceMeters: c.distanceMeters ?? null,
      })),
    });
    const slug = sanitizeFileSlug(parsed.data.siteName ?? 'site-logistics');
    res.setHeader('Content-Type', 'application/dxf; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="capewise-logistics-${slug}.dxf"`,
    );
    res.setHeader('X-Content-Type-Options', 'nosniff');
    return res.status(200).send(result.dxf);
  } catch (err) {
    if (err instanceof CadDxfInputError) {
      return res.status(400).json({
        code: err.code,
        message: err.message,
      });
    }
    sendSafeError(res, err, {
      code: 'CAD_LOGISTICS_DXF_EXPORT_ERROR',
      message: 'Site logistics DXF export failed.',
    });
    return res;
  }
}

export function createCadDxfRouter(
  requireAuthMiddleware: RequestHandler,
  previewLimiter?: RequestHandler,
  entitlementDeps?: CadDxfEntitlementDeps,
): Router {
  const router = Router();
  const exporterDeps: CadDxfRouteDependencies = {
    exportParcelDxfEnvelope: entitlementDeps?.exportParcelDxfEnvelope,
  };

  if (previewLimiter) {
    router.post('/api/cad/dxf/preview', previewLimiter, (req, res) => {
      handleCadDxfPreview(req, res, exporterDeps);
    });
    router.post('/api/cad/dxf/corridor/preview', previewLimiter, (req, res) => {
      handleCadCorridorDxfPreview(req, res);
    });
    router.post('/api/cad/dxf/corridor', previewLimiter, requireAuthMiddleware, (req, res) => {
      handleCadCorridorDxfDownload(req, res);
    });
    router.post('/api/cad/dxf/logistics/preview', previewLimiter, (req, res) => {
      handleCadLogisticsDxfPreview(req, res);
    });
    router.post('/api/cad/dxf/logistics', previewLimiter, requireAuthMiddleware, (req, res) => {
      handleCadLogisticsDxfDownload(req, res);
    });
  } else {
    router.post('/api/cad/dxf/preview', (req, res) => {
      handleCadDxfPreview(req, res, exporterDeps);
    });
    router.post('/api/cad/dxf/corridor/preview', (req, res) => {
      handleCadCorridorDxfPreview(req, res);
    });
    router.post('/api/cad/dxf/corridor', requireAuthMiddleware, (req, res) => {
      handleCadCorridorDxfDownload(req, res);
    });
    router.post('/api/cad/dxf/logistics/preview', (req, res) => {
      handleCadLogisticsDxfPreview(req, res);
    });
    router.post('/api/cad/dxf/logistics', requireAuthMiddleware, (req, res) => {
      handleCadLogisticsDxfDownload(req, res);
    });
  }

  const massingEntitlement = createCadDxfMassingEntitlementMiddleware(
    requireAuthMiddleware,
    entitlementDeps,
  );

  const massingHandler: RequestHandler = async (req, res) => {
    const parsed = cadDxfRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        code: 'INVALID_CAD_REQUEST',
        message: 'Provide a valid EPSG:4326 polygon ring (3-5000 [lng, lat] vertices) and codified DMS 2015 zoningCode.',
        issues: parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
      });
      return;
    }

    let result;
    try {
      const exporter = resolveExporter(exporterDeps);
      result = exporter({
        ring: parsed.data.ring.map((p): [number, number] => [Number(p[0]), Number(p[1])]),
        zoningCode: parsed.data.zoningCode,
        erfNumber: parsed.data.erfNumber ?? null,
        sg26Code: parsed.data.sg26Code ?? null,
        suburb: parsed.data.suburb ?? null,
        coordinateMode: parsed.data.coordinateMode as DxfCoordinateMode,
        lo19AxisOrientation: parsed.data.lo19AxisOrientation as Lo19AxisOrientation,
        includeMassing: true,
        proposedHeightM: parsed.data.proposedHeightM ?? null,
      });
    } catch (err) {
      if (err instanceof CadDxfInputError) {
        res.status(400).json({
          code: err.code,
          message: err.message,
        });
        return;
      }
      sendSafeError(res, err, {
        code: 'CAD_DXF_MASSING_ERROR',
        message: '3D DXF massing export failed.',
      });
      return;
    }

    const cadAuth = (req as CadMassingRequest).cadMassingAuth;
    if (
      cadAuth?.source === 'subscription' &&
      !cadAuth.isSuperAdmin &&
      cadAuth.tenantId &&
      entitlementDeps?.recordExportUsage
    ) {
      try {
        const usage = await entitlementDeps.recordExportUsage(cadAuth.tenantId);
        if (!usage.allowed) {
          res.status(402).json({
            code: 'QUOTA_EXHAUSTED',
            error: `Monthly export quota (${usage.exportQuota ?? 0}) has been exhausted. Upgrade your plan or purchase a one-off Site Pack.`,
            exportsUsed: usage.exportsUsed,
            exportQuota: usage.exportQuota,
            currentPeriodEnd: usage.currentPeriodEnd,
          });
          return;
        }
      } catch {
        res.status(500).json({
          code: 'USAGE_RECORDING_FAILED',
          error: 'Could not record workspace export usage. Please try again.',
        });
        return;
      }
    }

    const slug = sanitizeFileSlug(parsed.data.erfNumber ?? parsed.data.sg26Code);
    res.setHeader('Content-Type', 'application/dxf; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="capewise-erf-${slug}-massing.dxf"`,
    );
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.status(200).send(result.dxf);
  };

  const defaultMassingLimiter = rateLimit({
    windowMs: 1 * 60 * 1000,
    max: 100,
    standardHeaders: true,
    legacyHeaders: false,
    validate: { trustProxy: false, forwardedHeader: false },
    message: { error: 'Too many 3D DXF massing export requests, please try again later.' },
  });
  const effectiveMassingLimiter = entitlementDeps?.massingLimiter ?? previewLimiter;
  if (effectiveMassingLimiter) {
    router.post(
      '/api/cad/dxf/massing',
      defaultMassingLimiter,
      effectiveMassingLimiter,
      massingEntitlement,
      massingHandler,
    );
  } else {
    router.post('/api/cad/dxf/massing', defaultMassingLimiter, massingEntitlement, massingHandler);
  }

  return router;
}
