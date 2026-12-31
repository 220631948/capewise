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
 *
 * DATA FLOW:
 *   Input: JSON { ring: [[lng,lat],...], zoningCode, erfNumber?, sg26Code?, suburb?, coordinateMode? }
 *   Output: JSON preview or application/dxf binary/text attachment
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Initial authoring for Beyond Limits v4 Pillar 2A.
 *   - 2026-12-31: Enforced strict DMS 2015 zoning validation (no SR1 fallback),
 *     raised ring limit to 5,000 vertices, and added lo19AxisOrientation support.
 * ============================================================
 */

import { Router, type Request, type Response, type RequestHandler } from 'express';
import { z } from 'zod';
import {
  exportParcelDxfEnvelope,
  type DxfCoordinateMode,
  type Lo19AxisOrientation,
} from '../../services/cad/dxfEnvelopeExporter.ts';
import {
  DMS_ZONING_DATABASE,
  resolveExactDmsZoningParams,
} from '../../services/ZoningEnvelopeMassingService.ts';

const cadDxfRequestSchema = z.object({
  ring: z
    .array(z.tuple([z.number().finite(), z.number().finite()]))
    .min(3)
    .max(5000),
  zoningCode: z
    .string({
      error: 'A valid DMS 2015 zoningCode is required.',
    })
    .trim()
    .min(1, 'A valid DMS 2015 zoningCode is required.')
    .max(120)
    .superRefine((raw, ctx) => {
      const matched = resolveExactDmsZoningParams(raw);
      if (!matched || !DMS_ZONING_DATABASE[matched.code]) {
        ctx.addIssue({
          code: 'custom',
          message: `Unrecognized DMS 2015 zoningCode "${raw}". Provide a codified DMS 2015 zone (e.g. SR1, GR2, GB1, MU1, GI1).`,
        });
      }
    })
    .transform((raw) => resolveExactDmsZoningParams(raw)!.code),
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

export function handleCadDxfPreview(req: Request, res: Response): Response {
  const parsed = cadDxfRequestSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({
      code: 'INVALID_CAD_REQUEST',
      message: 'Provide a valid EPSG:4326 polygon ring (3-5000 [lng, lat] vertices) and a recognized DMS 2015 zoningCode.',
      issues: parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
    });
  }

  try {
    const result = exportParcelDxfEnvelope({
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
    const message = err instanceof Error ? err.message : 'DXF preview could not be generated.';
    return res.status(400).json({
      code: 'CAD_GEOMETRY_ERROR',
      message,
    });
  }
}

export function handleCadDxfMassing(req: Request, res: Response): Response {
  const parsed = cadDxfRequestSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({
      code: 'INVALID_CAD_REQUEST',
      message: 'Provide a valid EPSG:4326 polygon ring (3-5000 [lng, lat] vertices) and a recognized DMS 2015 zoningCode.',
      issues: parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
    });
  }

  try {
    const result = exportParcelDxfEnvelope({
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
    const message = err instanceof Error ? err.message : '3D DXF massing export failed.';
    return res.status(400).json({
      code: 'CAD_GEOMETRY_ERROR',
      message,
    });
  }
}

export function createCadDxfRouter(
  requireAuthMiddleware: RequestHandler,
  previewLimiter?: RequestHandler,
): Router {
  const router = Router();
  if (previewLimiter) {
    router.post('/api/cad/dxf/preview', previewLimiter, (req, res) => {
      handleCadDxfPreview(req, res);
    });
  } else {
    router.post('/api/cad/dxf/preview', (req, res) => {
      handleCadDxfPreview(req, res);
    });
  }
  router.post('/api/cad/dxf/massing', requireAuthMiddleware, (req, res) => {
    handleCadDxfMassing(req, res);
  });
  return router;
}
