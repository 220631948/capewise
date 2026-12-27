/**
 * ============================================================
 * FILE: src/server/routes/mapPrintRoutes.ts
 * PURPOSE:
 *   Express handler factory for POST /api/map/print-sheet.
 *   Renders uniform, high-DPI, server-attested A4 and A3 cartographic
 *   PDF sheets with strict tenant isolation, EPSG:4326 and Null-Island
 *   coordinate guards, concurrency and timeout bounds, Enterprise
 *   white-label branding, and optional SHA-256 verification seals.
 *
 * RESPONSIBILITIES:
 *   - Resolve tenant identity strictly from verified auth claims
 *   - Reject cross-tenant spoofing attempts (body tenantId / x-tenant-id)
 *   - Validate bounds, zoom, bearing, paperSize, orientation, dpi, and layers
 *   - Enforce bounded concurrent print jobs and render timeouts
 *   - Compose map frame and build A4/A3 PDF via pdf-lib
 *   - Persist optional statutory attestation seals to ReportSealStore + ledger
 *   - Return binary application/pdf or JSON base64 payload with metadata headers
 *
 * ARCHITECTURE ROLE:
 *   Backend route module mounted inline in server.ts behind mapPrintLimiter
 *   and requireAuth().
 *
 * KEY ELEMENTS:
 *   - MapPrintSheetDependencies
 *   - createMapPrintSheetHandler
 *
 * DEPENDENCIES:
 *   - express (RequestHandler), node:crypto
 *   - ../../utils/coordinateGuards.ts
 *   - ../../services/branding/enterpriseEligibility.ts
 *   - ../../services/branding/pdfBrandingAdapter.ts
 *   - ../../services/reports/ReportSealStore.ts
 *   - ../../services/reports/ReportSealEngine.ts
 *   - ../../services/coordinateTransformService.ts
 *   - ../print/cartographicMapCompositor.ts
 *   - ../print/cartographicSheetBuilder.ts
 *   - ./dossierVerificationLedger.ts
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Initial creation for server-side cartographic print pipeline.
 * ============================================================
 */

import type { Request, RequestHandler } from 'express';
import crypto from 'node:crypto';
import {
  isNullIsland,
  isWithinWgs84Bounds,
  NULL_ISLAND_EPSILON_1E4,
} from '../../utils/coordinateGuards.ts';
import { resolveServerTenantBranding } from '../../services/branding/enterpriseEligibility.ts';
import { buildBrandedFilename } from '../../services/branding/pdfBrandingAdapter.ts';
import { ReportSealStore } from '../../services/reports/ReportSealStore.ts';
import { deriveShortCode } from '../../services/reports/ReportSealEngine.ts';
import {
  formatLoDisplay,
  wgs84ToLo19,
} from '../../services/coordinateTransformService.ts';
import type { LegendDescriptor } from '../../services/legendService.ts';
import {
  composeCartographicMapFrame,
  type MapBounds,
  type PrintDpi,
  type PrintOrientation,
  type PrintPaperSize,
  type TileFetchFn,
  type TileLayerRequest,
} from '../print/cartographicMapCompositor.ts';
import {
  buildCartographicPdfSheet,
  computeMapFrameLayout,
  type DossierSummaryPayload,
  type PrintSheetSealInfo,
} from '../print/cartographicSheetBuilder.ts';
import type { VerificationLedgerWritable } from './dossierVerificationLedger.ts';

export interface MapPrintSheetDependencies {
  getDb: () => unknown;
  sanitizeAgentText: (value: string, max?: number) => string;
  resolvePlanningTenant: (req: Request) => Promise<{ tenantId: string; userRole?: string; userId?: string }>;
  verificationLedger: VerificationLedgerWritable;
  maxConcurrentJobs?: number;
  renderTimeoutMs?: number;
  tileFetcher?: TileFetchFn;
  resolveTileLayers?: (activeLayerIds: string[]) => TileLayerRequest[];
}

const VALID_PAPER_SIZES = new Set<PrintPaperSize>(['A4', 'A3']);
const VALID_ORIENTATIONS = new Set<PrintOrientation>(['portrait', 'landscape']);
const MAX_ACTIVE_LAYERS = 25;
const DEFAULT_MAX_CONCURRENT_JOBS = 4;
const DEFAULT_RENDER_TIMEOUT_MS = 20_000;

interface ParsedBoundsResult {
  ok: true;
  bounds: MapBounds;
  center: [number, number];
}
interface ParsedBoundsError {
  ok: false;
  code: 'MISSING_BOUNDS' | 'INVALID_COORDINATES' | 'NULL_ISLAND';
  error: string;
}

function parseAndValidateBounds(rawBounds: unknown): ParsedBoundsResult | ParsedBoundsError {
  let minLng: number;
  let minLat: number;
  let maxLng: number;
  let maxLat: number;

  if (Array.isArray(rawBounds) && rawBounds.length === 4) {
    [minLng, minLat, maxLng, maxLat] = rawBounds.map((v) => Number(v));
  } else if (rawBounds && typeof rawBounds === 'object') {
    const obj = rawBounds as Record<string, unknown>;
    minLng = Number(obj.minLng ?? obj.west);
    minLat = Number(obj.minLat ?? obj.south);
    maxLng = Number(obj.maxLng ?? obj.east);
    maxLat = Number(obj.maxLat ?? obj.north);
  } else {
    return {
      ok: false,
      code: 'MISSING_BOUNDS',
      error: 'Map bounds are required as [minLng, minLat, maxLng, maxLat] in EPSG:4326.',
    };
  }

  if (
    !isWithinWgs84Bounds(minLng, minLat) ||
    !isWithinWgs84Bounds(maxLng, maxLat) ||
    Math.abs(minLat) > 85.0511 ||
    Math.abs(maxLat) > 85.0511
  ) {
    return {
      ok: false,
      code: 'INVALID_COORDINATES',
      error: 'Map bounds contain out-of-range EPSG:4326 coordinates.',
    };
  }

  if (minLng >= maxLng || minLat >= maxLat) {
    return {
      ok: false,
      code: 'INVALID_COORDINATES',
      error: 'Map bounds must have minLng < maxLng and minLat < maxLat.',
    };
  }

  const centerLng = (minLng + maxLng) / 2;
  const centerLat = (minLat + maxLat) / 2;

  if (
    isNullIsland(centerLng, centerLat, NULL_ISLAND_EPSILON_1E4) ||
    isNullIsland(minLng, minLat, NULL_ISLAND_EPSILON_1E4) ||
    isNullIsland(maxLng, maxLat, NULL_ISLAND_EPSILON_1E4)
  ) {
    return {
      ok: false,
      code: 'NULL_ISLAND',
      error: 'Coordinates anchored on Null Island [0, 0] are not permitted.',
    };
  }

  return {
    ok: true,
    bounds: { minLng, minLat, maxLng, maxLat },
    center: [centerLng, centerLat],
  };
}

function parseDossierSummary(
  raw: unknown,
  sanitize: (v: string, max?: number) => string,
): DossierSummaryPayload | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const title = sanitize(String(obj.title || ''), 140);
  const executiveSummary = sanitize(String(obj.executiveSummary || ''), 1200);
  if (!title || !executiveSummary) return null;

  const geography = sanitize(String(obj.geography || 'Cape Town Metro'), 100);
  const createdAt = typeof obj.createdAt === 'string' ? sanitize(obj.createdAt, 40) : undefined;
  const spatialFindings = Array.isArray(obj.spatialFindings)
    ? obj.spatialFindings.slice(0, 12).map((f) => sanitize(String(f || ''), 280)).filter(Boolean)
    : [];
  const evidenceCitations = Array.isArray(obj.evidenceCitations)
    ? obj.evidenceCitations.slice(0, 10).map((c) => {
        const rec = (c && typeof c === 'object' ? c : {}) as Record<string, unknown>;
        return {
          sourceName: sanitize(String(rec.sourceName || 'Municipal Source'), 80),
          custodian: sanitize(String(rec.custodian || 'City of Cape Town'), 80),
          date: sanitize(String(rec.date || ''), 32),
          license: sanitize(String(rec.license || 'Open Data'), 48),
        };
      })
    : [];

  return {
    title,
    geography,
    createdAt,
    executiveSummary,
    spatialFindings,
    evidenceCitations,
  };
}

export function createMapPrintSheetHandler(deps: MapPrintSheetDependencies): RequestHandler {
  const {
    getDb,
    sanitizeAgentText,
    resolvePlanningTenant,
    verificationLedger,
    maxConcurrentJobs = DEFAULT_MAX_CONCURRENT_JOBS,
    renderTimeoutMs = DEFAULT_RENDER_TIMEOUT_MS,
    tileFetcher,
    resolveTileLayers,
  } = deps;

  let activeJobs = 0;

  return async (req, res) => {
    // 1. Resolve verified tenant identity strictly from auth claims
    let tenantId: string;
    let userRole: string | undefined;
    let userId: string | undefined;
    try {
      const resolved = await resolvePlanningTenant(req);
      tenantId = resolved.tenantId;
      userRole = resolved.userRole;
      const reqWithAuth = req as Request & { auth?: { identity?: { uid?: string } } };
      userId = resolved.userId ?? reqWithAuth.auth?.identity?.uid;
    } catch (err: unknown) {
      const authErr = err as { status?: number; code?: string };
      return res.status(authErr?.status || 401).json({
        success: false,
        code: authErr?.code || 'UNAUTHENTICATED',
        error: 'Sign in required to generate print sheets.',
      });
    }

    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;

    // 2. Explicit cross-tenant spoofing guard
    const claimedBodyTenant = typeof body.tenantId === 'string' ? body.tenantId.trim() : '';
    const claimedHeaderTenant = typeof req.headers['x-tenant-id'] === 'string'
      ? req.headers['x-tenant-id'].trim()
      : '';
    const isSuperAdmin = userRole === 'super_admin';
    if (
      !isSuperAdmin &&
      ((claimedBodyTenant && claimedBodyTenant !== tenantId) ||
        (claimedHeaderTenant && claimedHeaderTenant !== tenantId))
    ) {
      return res.status(403).json({
        success: false,
        code: 'TENANT_MISMATCH',
        error: 'Access denied for requested workspace.',
      });
    }

    // 3. Validate coordinates and reject Null Island [0, 0]
    const boundsResult = parseAndValidateBounds(body.bounds);
    if ('code' in boundsResult) {
      return res.status(400).json({
        success: false,
        code: boundsResult.code,
        error: boundsResult.error,
      });
    }

    // Also reject explicit center on Null Island or out-of-bounds if supplied
    if (body.center !== undefined) {
      let cLng = NaN;
      let cLat = NaN;
      if (Array.isArray(body.center) && body.center.length >= 2) {
        cLng = Number(body.center[0]);
        cLat = Number(body.center[1]);
      } else if (body.center && typeof body.center === 'object') {
        const c = body.center as Record<string, unknown>;
        cLng = Number(c.lng ?? c.lon);
        cLat = Number(c.lat);
      }
      if (!isWithinWgs84Bounds(cLng, cLat)) {
        return res.status(400).json({
          success: false,
          code: 'INVALID_COORDINATES',
          error: 'Map center coordinates are outside valid EPSG:4326 bounds.',
        });
      }
      if (isNullIsland(cLng, cLat, NULL_ISLAND_EPSILON_1E4)) {
        return res.status(400).json({
          success: false,
          code: 'NULL_ISLAND',
          error: 'Coordinates anchored on Null Island [0, 0] are not permitted.',
        });
      }
    }

    // 4. Validate print parameters
    const rawPaper = typeof body.paperSize === 'string' ? body.paperSize.toUpperCase() : 'A4';
    if (!VALID_PAPER_SIZES.has(rawPaper as PrintPaperSize)) {
      return res.status(400).json({
        success: false,
        code: 'INVALID_PAPER_SIZE',
        error: 'Paper size must be A4 or A3.',
      });
    }
    const paperSize = rawPaper as PrintPaperSize;

    const rawOrientation = typeof body.orientation === 'string' ? body.orientation.toLowerCase() : 'landscape';
    if (!VALID_ORIENTATIONS.has(rawOrientation as PrintOrientation)) {
      return res.status(400).json({
        success: false,
        code: 'INVALID_ORIENTATION',
        error: 'Orientation must be portrait or landscape.',
      });
    }
    const orientation = rawOrientation as PrintOrientation;

    const rawDpi = body.dpi === undefined ? 150 : Number(body.dpi);
    const dpi: PrintDpi = rawDpi >= 300 ? 300 : 150;

    const rawZoom = body.zoom === undefined ? 14 : Number(body.zoom);
    if (!Number.isFinite(rawZoom) || rawZoom < 0 || rawZoom > 22) {
      return res.status(400).json({
        success: false,
        code: 'INVALID_ZOOM',
        error: 'Zoom level must be a finite number between 0 and 22.',
      });
    }

    const rawBearing = body.bearing === undefined ? 0 : Number(body.bearing);
    if (!Number.isFinite(rawBearing) || rawBearing < -360 || rawBearing > 360) {
      return res.status(400).json({
        success: false,
        code: 'INVALID_BEARING',
        error: 'Bearing must be a finite angle between -360 and 360 degrees.',
      });
    }

    const activeLayerIds = Array.isArray(body.activeLayerIds)
      ? body.activeLayerIds
          .slice(0, MAX_ACTIVE_LAYERS)
          .map((id) => sanitizeAgentText(String(id || ''), 80))
          .filter(Boolean)
      : [];

    const title = sanitizeAgentText(
      typeof body.title === 'string' && body.title.trim() ? body.title : 'Cape Town Spatial Map Sheet',
      120,
    );
    const subtitle = typeof body.subtitle === 'string'
      ? sanitizeAgentText(body.subtitle, 120)
      : undefined;
    const attestationRequested = Boolean(body.attestation ?? body.statutorySeal ?? false);
    const allowPartialRender = Boolean(body.allowPartialRender ?? false);
    const customLegends = Array.isArray(body.customLegends)
      ? (body.customLegends.slice(0, 12) as LegendDescriptor[])
      : undefined;
    const dossierSummary = parseDossierSummary(body.dossierSummary, sanitizeAgentText);

    const requestedFormat =
      typeof body.responseFormat === 'string'
        ? body.responseFormat.toLowerCase()
        : String(req.headers.accept || '').includes('application/pdf')
          ? 'binary'
          : 'base64';

    // 5. Bounded concurrency guard
    if (activeJobs >= maxConcurrentJobs) {
      res.setHeader('Retry-After', '5');
      return res.status(503).json({
        success: false,
        code: 'PRINT_CAPACITY_EXCEEDED',
        error: 'The print service is busy. Please retry in a few seconds.',
        retryable: true,
      });
    }

    activeJobs += 1;
    const controller = new AbortController();
    const timeoutHandle = setTimeout(() => controller.abort(), renderTimeoutMs);

    try {
      const layout = computeMapFrameLayout(paperSize, orientation);
      const tileLayers = resolveTileLayers ? resolveTileLayers(activeLayerIds) : [];

      const compositedFrame = await composeCartographicMapFrame({
        bounds: boundsResult.bounds,
        zoom: rawZoom,
        bearing: rawBearing,
        dpi,
        frameWidthPt: layout.mapWidth,
        frameHeightPt: layout.mapHeight,
        tileLayers,
        tileFetcher,
        signal: controller.signal,
      });

      if (controller.signal.aborted) {
        return res.status(504).json({
          success: false,
          code: 'PRINT_TIMEOUT',
          error: 'Map sheet rendering timed out before completing.',
          retryable: true,
        });
      }

      if (compositedFrame.unavailableLayers.length > 0 && !allowPartialRender) {
        const names = compositedFrame.unavailableLayers.map((l) => l.layerName).join(', ');
        return res.status(502).json({
          success: false,
          code: 'PARTIAL_LAYER_FAILURE',
          error: `One or more map layers did not respond in time: ${names}.`,
          unavailableLayers: compositedFrame.unavailableLayers,
          retryable: true,
        });
      }

      // 6. Server-only Enterprise white-label branding resolution
      const db = getDb();
      const resolvedBranding = await resolveServerTenantBranding(db, tenantId);
      const issuedAt = new Date().toISOString().split('.')[0] + 'Z';
      const [centerLng, centerLat] = boundsResult.center;
      const lo19 = wgs84ToLo19(centerLng, centerLat);
      const lo19Display = formatLoDisplay(lo19);

      // 7. Optional canonical SHA-256 attestation & short code
      let sealInfo: PrintSheetSealInfo | null = null;
      let canonicalJson = '';
      let canonicalPayload: Record<string, unknown> | null = null;

      if (attestationRequested) {
        canonicalPayload = {
          activeLayerIds: [...activeLayerIds].sort(),
          bearing: Number(rawBearing.toFixed(2)),
          bounds: [
            Number(boundsResult.bounds.minLng.toFixed(6)),
            Number(boundsResult.bounds.minLat.toFixed(6)),
            Number(boundsResult.bounds.maxLng.toFixed(6)),
            Number(boundsResult.bounds.maxLat.toFixed(6)),
          ],
          dpi,
          issuedAt,
          orientation,
          paperSize,
          scaleLabel: compositedFrame.scaleBar.scaleLabel,
          tenantId,
          title,
          zoom: Number(rawZoom.toFixed(2)),
        };
        canonicalJson = JSON.stringify(canonicalPayload, Object.keys(canonicalPayload).sort());
        const sha256Digest = crypto.createHash('sha256').update(canonicalJson).digest('hex');
        const shortCode = deriveShortCode(sha256Digest);
        sealInfo = {
          sha256Digest,
          shortCode,
          issuedAt,
        };
      }

      // 8. Compose PDF document on server via pdf-lib
      const pdfBytes = await buildCartographicPdfSheet({
        title,
        subtitle,
        paperSize,
        orientation,
        dpi,
        bounds: boundsResult.bounds,
        zoom: rawZoom,
        bearing: rawBearing,
        activeLayerIds,
        customLegends,
        branding: resolvedBranding,
        compositedFrame,
        issuedAt,
        seal: sealInfo,
        dossierSummary,
      });

      const pdfBuffer = Buffer.from(pdfBytes);
      const pdfBinarySha256 = crypto.createHash('sha256').update(pdfBuffer).digest('hex');

      // 9. Persist verification seal when attestation was requested
      if (sealInfo) {
        const erfReference = sanitizeAgentText(String(body.erfNumber || 'MAP-SHEET'), 48);
        const suburbReference = sanitizeAgentText(
          String(body.suburb || dossierSummary?.geography || 'Cape Town Metro'),
          80,
        );

        if (db) {
          try {
            const sealStore = new ReportSealStore({ db: db as ConstructorParameters<typeof ReportSealStore>[0]['db'] });
            await sealStore.saveSeal({
              id: sealInfo.sha256Digest.toLowerCase(),
              shortCode: sealInfo.shortCode,
              parcelId: sanitizeAgentText(String(body.parcelId || erfReference), 64),
              erfNumber: erfReference,
              allotmentArea: suburbReference,
              valuationZar: 0,
              monthlyRatesZar: 0,
              zoningCode: 'MAP',
              coordinates: [centerLng, centerLat],
              tenantId,
              generatedByUserId: userId,
              generatedAt: issuedAt,
              expiresAt: null,
              reportType: 'cartographic_print_sheet',
              canonicalJson,
              pdfBinarySha256,
            });
          } catch (sealErr) {
            console.warn('[MAP-PRINT] Failed to persist print sheet seal:', sealErr);
          }
        }

        verificationLedger.set(sealInfo.sha256Digest.toLowerCase(), {
          dossierId: `print-${sealInfo.shortCode.toLowerCase()}`,
          sha256Digest: sealInfo.sha256Digest,
          canonicalPayload: canonicalJson,
          metadata: {
            ...(canonicalPayload ?? {}),
            shortCode: sealInfo.shortCode,
            erfNumber: erfReference,
            suburb: suburbReference,
            pdfBinarySha256,
          },
          createdAt: issuedAt,
          tenantId,
        });
      }

      const dateSlug = issuedAt.slice(0, 10);
      const filename = buildBrandedFilename(
        resolvedBranding,
        `map_sheet_${paperSize.toLowerCase()}_${orientation}_${dateSlug}.pdf`,
        {
          defaultFilename: `capewise_map_sheet_${paperSize.toLowerCase()}_${orientation}_${dateSlug}.pdf`,
          lowercase: true,
        },
      );

      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('X-Capewise-Filename', filename);
      if (sealInfo) {
        res.setHeader('X-Capewise-Seal-Code', sealInfo.shortCode);
        res.setHeader('X-Capewise-Sha256', sealInfo.sha256Digest);
      }
      if (compositedFrame.unavailableLayers.length > 0) {
        res.setHeader(
          'X-Capewise-Unavailable-Layers',
          compositedFrame.unavailableLayers.map((u) => u.layerName).join(', '),
        );
      }

      if (requestedFormat === 'binary') {
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
        return res.status(200).send(pdfBuffer);
      }

      return res.status(200).json({
        success: true,
        filename,
        paperSize,
        orientation,
        dpi,
        scaleLabel: compositedFrame.scaleBar.scaleLabel,
        issuedAt,
        branding: {
          displayName: resolvedBranding.displayName,
          isWhiteLabeled: resolvedBranding.isWhiteLabeled,
        },
        coordinates: {
          wgs84: [centerLng, centerLat],
          lo19: lo19Display,
          bounds: boundsResult.bounds,
        },
        seal: sealInfo
          ? {
              shortCode: sealInfo.shortCode,
              sha256Digest: sealInfo.sha256Digest,
              pdfBinarySha256,
              issuedAt: sealInfo.issuedAt,
            }
          : null,
        unavailableLayers: compositedFrame.unavailableLayers,
        pdfBase64: pdfBuffer.toString('base64'),
      });
    } catch {
      if (controller.signal.aborted) {
        return res.status(504).json({
          success: false,
          code: 'PRINT_TIMEOUT',
          error: 'Map sheet rendering timed out before completing.',
          retryable: true,
        });
      }
      return res.status(500).json({
        success: false,
        code: 'PRINT_RENDER_ERROR',
        error: 'Unable to generate the cartographic print sheet right now.',
        retryable: true,
      });
    } finally {
      clearTimeout(timeoutHandle);
      activeJobs = Math.max(0, activeJobs - 1);
    }
  };
}
