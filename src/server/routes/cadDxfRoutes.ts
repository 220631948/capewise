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
 *   - POST /api/cad/dxf/massing (authenticated): full 4-layer 3D massing DXF
 *     returned as application/dxf attachment.
 *   - Validate request body with Zod and reject invalid/Null-Island vertices.
 *
 * ARCHITECTURE ROLE:
 *   Thin Express router over src/services/cad/dxfEnvelopeExporter.ts.
 *
 * KEY ELEMENTS:
 *   - createCadDxfRouter(requireAuthMiddleware, limiter)
 *   - handleCadDxfPreview()
 *   - handleCadDxfMassing()
 *
 * DEPENDENCIES:
 *   - express, zod
 *   - ../../services/cad/dxfEnvelopeExporter
 *   - ../../services/ZoningEnvelopeMassingService
 *   - ../http/sendSafeError
 *
 * DATA FLOW:
 *   Input: JSON { ring: [[lng,lat],...], zoningCode, erfNumber?, sg26Code?, suburb?, coordinateMode? }
 *   Output: JSON preview or application/dxf binary/text attachment
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Initial authoring for Beyond Limits v4 Pillar 2A.
 *   - 2026-12-31: Enforced fail-closed DMS 2015 zoning validation via
 *     resolveExactDmsZoningParams (no SR1 fallback), separated typed 4xx
 *     CadDxfInputError responses from 5xx sendSafeError reporting, raised ring
 *     vertex limit to 5,000, and added lo19AxisOrientation support.
 * ============================================================
 */

import { Router, type Request, type Response, type RequestHandler } from 'express';
import { z } from 'zod';
import {
  CadDxfInputError,
  exportCorridorDxfAlignment,
  exportParcelDxfEnvelope,
  type DxfCoordinateMode,
  type Lo19AxisOrientation,
} from '../../services/cad/dxfEnvelopeExporter.ts';
import { resolveExactDmsZoningParams } from '../../services/ZoningEnvelopeMassingService.ts';
import { sendSafeError } from '../http/sendSafeError.ts';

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
    .array(z.tuple([z.number().finite(), z.number().finite()]))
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
  proposedHeightM: z.number().finite().positive().max(250).nullable().optional(),
});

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

const cadCorridorConflictMarkerSchema = z.object({
  layer: z.string().trim().min(1).max(64),
  label: z.string().trim().min(1).max(160),
  coordinates: z.tuple([z.number().finite(), z.number().finite()]),
  distanceMeters: z.number().finite().nonnegative().nullable().optional(),
});

const cadCorridorDxfRequestSchema = z.object({
  coordinates: z
    .array(z.tuple([z.number().finite(), z.number().finite()]))
    .min(2)
    .max(1000),
  halfWidthMeters: z.number().finite().positive().max(5000).default(15),
  corridorName: z.string().trim().max(120).nullable().optional(),
  coordinateMode: z
    .enum(['local_metric', 'georeferenced_lo19', 'utm_34s'])
    .default('local_metric'),
  homesPassedCount: z.number().finite().nonnegative().nullable().optional(),
  homesPassedPerKm: z.number().finite().nonnegative().nullable().optional(),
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

export function createCadDxfRouter(
  requireAuthMiddleware: RequestHandler,
  limiter?: RequestHandler,
  deps: CadDxfRouteDependencies = {},
): Router {
  const router = Router();
  if (limiter) {
    router.post('/api/cad/dxf/preview', limiter, (req, res) => {
      handleCadDxfPreview(req, res, deps);
    });
    router.post('/api/cad/dxf/massing', limiter, requireAuthMiddleware, (req, res) => {
      handleCadDxfMassing(req, res, deps);
    });
    router.post('/api/cad/dxf/corridor/preview', limiter, (req, res) => {
      handleCadCorridorDxfPreview(req, res);
    });
    router.post('/api/cad/dxf/corridor', limiter, requireAuthMiddleware, (req, res) => {
      handleCadCorridorDxfDownload(req, res);
    });
  } else {
    router.post('/api/cad/dxf/preview', (req, res) => {
      handleCadDxfPreview(req, res, deps);
    });
    router.post('/api/cad/dxf/massing', requireAuthMiddleware, (req, res) => {
      handleCadDxfMassing(req, res, deps);
    });
    router.post('/api/cad/dxf/corridor/preview', (req, res) => {
      handleCadCorridorDxfPreview(req, res);
    });
    router.post('/api/cad/dxf/corridor', requireAuthMiddleware, (req, res) => {
      handleCadCorridorDxfDownload(req, res);
    });
  }
  return router;
}
