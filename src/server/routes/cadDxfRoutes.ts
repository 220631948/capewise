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
 * ============================================================
 */

import { Router, type Request, type Response, type RequestHandler } from 'express';
import { z } from 'zod';
import {
  exportParcelDxfEnvelope,
  type DxfCoordinateMode,
} from '../../services/cad/dxfEnvelopeExporter.ts';
import { findExactDmsZoningParams } from '../../services/ZoningEnvelopeMassingService.ts';

function resolveValidatedZoningCode(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const exact = findExactDmsZoningParams(trimmed);
  return exact ? exact.code : null;
}

const cadDxfRequestSchema = z.object({
  ring: z
    .array(z.tuple([z.number().finite(), z.number().finite()]))
    .min(3)
    .max(500),
  zoningCode: z.string().trim().min(1, 'zoningCode is required.').max(120),
  erfNumber: z.string().trim().max(64).nullable().optional(),
  sg26Code: z.string().trim().max(32).nullable().optional(),
  suburb: z.string().trim().max(80).nullable().optional(),
  coordinateMode: z
    .enum(['local_metric', 'georeferenced_lo19', 'utm_34s'])
    .default('local_metric'),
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

function parseAndValidateCadRequest(body: unknown):
  | { ok: true; data: z.infer<typeof cadDxfRequestSchema> & { zoningCode: string } }
  | { ok: false; code: 'INVALID_CAD_REQUEST' | 'INVALID_ZONING_CODE'; message: string; issues?: Array<{ path: string; message: string }> } {
  const parsed = cadDxfRequestSchema.safeParse(body);
  if (!parsed.success) {
    const onlyZoningIssues = parsed.error.issues.every((i) => i.path[0] === 'zoningCode');
    return {
      ok: false,
      code: onlyZoningIssues ? 'INVALID_ZONING_CODE' : 'INVALID_CAD_REQUEST',
      message: onlyZoningIssues
        ? 'A recognized City of Cape Town DMS 2015 zoningCode is required.'
        : 'Provide a valid EPSG:4326 polygon ring (3-500 [lng, lat] vertices) and a recognized DMS 2015 zoningCode.',
      issues: parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
    };
  }

  const resolvedCode = resolveValidatedZoningCode(parsed.data.zoningCode);
  if (!resolvedCode) {
    return {
      ok: false,
      code: 'INVALID_ZONING_CODE',
      message: `Unrecognized DMS 2015 zoningCode "${parsed.data.zoningCode}". Provide a valid City of Cape Town DMS zoning code (e.g. SR1, GR2, GB1, MU1).`,
      issues: [{ path: 'zoningCode', message: `Unrecognized DMS 2015 zoningCode "${parsed.data.zoningCode}".` }],
    };
  }

  return {
    ok: true,
    data: {
      ...parsed.data,
      zoningCode: resolvedCode,
    },
  };
}

export function handleCadDxfPreview(req: Request, res: Response): Response {
  const validated = parseAndValidateCadRequest(req.body);
  if ('code' in validated) {
    return res.status(400).json({
      code: validated.code,
      message: validated.message,
      issues: validated.issues,
    });
  }

  try {
    const result = exportParcelDxfEnvelope({
      ring: validated.data.ring.map((p): [number, number] => [Number(p[0]), Number(p[1])]),
      zoningCode: validated.data.zoningCode,
      erfNumber: validated.data.erfNumber ?? null,
      sg26Code: validated.data.sg26Code ?? null,
      suburb: validated.data.suburb ?? null,
      coordinateMode: validated.data.coordinateMode as DxfCoordinateMode,
      includeMassing: false,
      proposedHeightM: validated.data.proposedHeightM ?? null,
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
  const validated = parseAndValidateCadRequest(req.body);
  if ('code' in validated) {
    return res.status(400).json({
      code: validated.code,
      message: validated.message,
      issues: validated.issues,
    });
  }

  try {
    const result = exportParcelDxfEnvelope({
      ring: validated.data.ring.map((p): [number, number] => [Number(p[0]), Number(p[1])]),
      zoningCode: validated.data.zoningCode,
      erfNumber: validated.data.erfNumber ?? null,
      sg26Code: validated.data.sg26Code ?? null,
      suburb: validated.data.suburb ?? null,
      coordinateMode: validated.data.coordinateMode as DxfCoordinateMode,
      includeMassing: true,
      proposedHeightM: validated.data.proposedHeightM ?? null,
    });
    const slug = sanitizeFileSlug(validated.data.erfNumber ?? validated.data.sg26Code);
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
