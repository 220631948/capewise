/**
 * ============================================================
 * FILE: src/server/routes/mcpSandboxRoutes.ts
 * PURPOSE:
 *   Public, strictly read-only, rate-limited MCP sandbox preview handler
 *   (POST /api/mcp/sandbox) backing the /developers portal.
 *
 * RESPONSIBILITIES:
 *   - Enforce a strict read-only allowlist of advisory MCP tools on public
 *     reference data only (never reading tenant Firestore records or PII)
 *   - Validate tool inputs strictly and reject unsupported tools with HTTP 400
 *   - Preserve zero-invention provenance envelopes, statutory disclaimers, and
 *     the 32,000-byte MCP response budget
 *
 * ARCHITECTURE ROLE:
 *   Handler factory consumed by server.ts behind a dedicated IP rate limiter
 *   (mcpSandboxLimiter) so external developers can test CapeWise MCP without
 *   signing in first.
 *
 * KEY ELEMENTS:
 *   - SANDBOX_ALLOWED_TOOLS, SandboxToolName
 *   - createMcpSandboxHandler
 *
 * DEPENDENCIES:
 *   - express RequestHandler (type only)
 *   - ../../mcp/capewiseMcpServer.ts (MCP_SERVER_VERSION, MCP_MAX_RESPONSE_BYTES, enforceMcpResponseBudget, makeZeroInventionEnvelope)
 *   - ../../registry/gisEndpoints.ts (getActiveCoctThemeBase)
 *   - ../../source_connectors/cctOpenDataClient.ts (CADASTRE_PARCELS_STORE)
 *   - ../../services/ZoningEnvelopeMassingService.ts (calculateStatutoryBulk, DMS_STATUTORY_DISCLAIMER)
 *   - ../../services/SpatialComputationService.ts (SpatialComputationService)
 *
 * DATA FLOW:
 *   Input: POST { tool: SandboxToolName, arguments?: Record<string, unknown> }
 *   Output: { ok: true, tool, sandbox: true, responseBytes, truncated, result } or 400 JSON error
 * ============================================================
 */

import type { RequestHandler } from 'express';
import {
  MCP_MAX_RESPONSE_BYTES,
  MCP_SERVER_VERSION,
  enforceMcpResponseBudget,
  makeZeroInventionEnvelope,
} from '../../mcp/capewiseMcpServer.ts';
import { getActiveCoctThemeBase } from '../../registry/gisEndpoints.ts';
import { CADASTRE_PARCELS_STORE } from '../../source_connectors/cctOpenDataClient.ts';
import {
  calculateStatutoryBulk,
  DMS_STATUTORY_DISCLAIMER,
} from '../../services/ZoningEnvelopeMassingService.ts';
import { SpatialComputationService } from '../../services/SpatialComputationService.ts';

export const SANDBOX_ALLOWED_TOOLS = [
  'capewise_health',
  'search_parcels',
  'compute_zoning_envelope',
  'calculate_municipal_rates',
] as const;

export type SandboxToolName = (typeof SANDBOX_ALLOWED_TOOLS)[number];

const SANDBOX_ALLOWED_TOOL_SET = new Set<string>(SANDBOX_ALLOWED_TOOLS);

const RATES_ADVISORY_DISCLAIMER =
  'City of Cape Town statutory rates advisory notice: Figures are simulated in accordance with the City of Cape Town Municipal Property Rates Act (MPRA) tariffs for FY2025/2026. Official municipal levies are confirmed on monthly municipal billing statements.';

export interface McpSandboxDeps {
  now?: () => Date;
}

function isSandboxToolName(value: unknown): value is SandboxToolName {
  return typeof value === 'string' && SANDBOX_ALLOWED_TOOL_SET.has(value);
}

function buildSandboxResponse(tool: SandboxToolName, payload: unknown) {
  const serialized = JSON.stringify(payload, null, 2);
  const budgeted = enforceMcpResponseBudget(serialized, MCP_MAX_RESPONSE_BYTES);
  const parsed = JSON.parse(budgeted) as Record<string, unknown>;
  const truncated = Boolean(parsed && typeof parsed === 'object' && parsed._truncated === true);

  return {
    ok: true,
    tool,
    sandbox: true,
    responseBytes: Buffer.byteLength(budgeted, 'utf8'),
    budgetLimitBytes: MCP_MAX_RESPONSE_BYTES,
    truncated,
    result: parsed,
  };
}

/** POST /api/mcp/sandbox — execute an allowlisted read-only advisory MCP tool on public reference data. */
export function createMcpSandboxHandler(deps: McpSandboxDeps = {}): RequestHandler {
  return (req, res) => {
    const body =
      req.body && typeof req.body === 'object' && !Array.isArray(req.body)
        ? (req.body as Record<string, unknown>)
        : {};

    const rawTool = typeof body.tool === 'string' ? body.tool.trim() : '';
    if (!isSandboxToolName(rawTool)) {
      return res.status(400).json({
        error: `Tool '${rawTool || 'unknown'}' is not enabled in the public read-only sandbox.`,
        code: 'TOOL_NOT_ALLOWED_IN_SANDBOX',
        allowedTools: SANDBOX_ALLOWED_TOOLS,
      });
    }

    const args =
      body.arguments && typeof body.arguments === 'object' && !Array.isArray(body.arguments)
        ? (body.arguments as Record<string, unknown>)
        : {};

    const retrievedAt = (deps.now ? deps.now() : new Date()).toISOString();

    if (rawTool === 'capewise_health') {
      return res.json(
        buildSandboxResponse('capewise_health', {
          status: 'ok',
          server: 'capewise-mcp',
          version: MCP_SERVER_VERSION,
          tier: 'core',
          mode: 'public-sandbox-preview',
          spatialInvariants: {
            interchangeCrs: 'EPSG:4326',
            coordinateOrder: '[longitude, latitude]',
            rejectOriginCoordinates: true,
          },
          activeCoctThemeBase: getActiveCoctThemeBase(),
          responseBudgetBytes: MCP_MAX_RESPONSE_BYTES,
          timestamp: retrievedAt,
        }),
      );
    }

    if (rawTool === 'search_parcels') {
      const rawQuery = typeof args.query === 'string' ? args.query.trim() : '';
      if (!rawQuery || rawQuery.length > 80) {
        return res.status(400).json({
          error: 'query must be a non-empty string up to 80 characters.',
          code: 'INVALID_SANDBOX_ARGUMENTS',
        });
      }
      const rawLimit = typeof args.limit === 'number' && Number.isInteger(args.limit) ? args.limit : 5;
      const limit = Math.max(1, Math.min(5, rawLimit));
      const norm = rawQuery.toLowerCase();

      const matches = [];
      for (const p of CADASTRE_PARCELS_STORE) {
        const erfHit = p.erfNumber.toLowerCase() === norm || p.erfNumber.toLowerCase().includes(norm);
        const addrHit = p.address.toLowerCase().includes(norm);
        const subHit = p.suburb.toLowerCase().includes(norm) || norm.includes(p.suburb.toLowerCase());
        const allotHit = p.allotmentArea ? p.allotmentArea.toLowerCase().includes(norm) : false;

        if (erfHit || addrHit || subHit || allotHit) {
          matches.push({
            id: p.id,
            erfNumber: p.erfNumber,
            suburb: p.suburb,
            allotmentArea: p.allotmentArea,
            municipality: p.municipality,
            address: p.address,
            zoningCode: p.zoningCode,
            zoningDescription: p.zoningDescription,
            valuationZar: p.valuationZar,
            coordinates: [p.center.lng, p.center.lat] as [number, number],
            extentM2: p.extentM2 ?? null,
            provenance: 'cct-cadastre-demonstrator',
          });
          if (matches.length >= limit) break;
        }
      }

      return res.json(
        buildSandboxResponse('search_parcels', {
          query: rawQuery,
          count: matches.length,
          results: matches,
          provenanceEnvelope: makeZeroInventionEnvelope(
            matches.length > 0 ? 'public_reference_cadastre' : null,
            'cct-cadastre-demonstrator',
            matches.length > 0 ? null : 'no_matching_public_reference_parcel',
            retrievedAt,
          ),
          spatialInvariants: {
            interchangeCrs: 'EPSG:4326',
            coordinateOrder: '[longitude, latitude]',
          },
        }),
      );
    }

    if (rawTool === 'compute_zoning_envelope') {
      const zoningCode = typeof args.zoningCode === 'string' ? args.zoningCode.trim().toUpperCase() : 'SR1';
      const parcelAreaM2 = Number(args.parcelAreaM2);
      if (!zoningCode || zoningCode.length > 16) {
        return res.status(400).json({
          error: 'zoningCode must be a valid DMS 2015 zoning code (e.g. SR1, GR2, GB1).',
          code: 'INVALID_SANDBOX_ARGUMENTS',
        });
      }
      if (!Number.isFinite(parcelAreaM2) || parcelAreaM2 <= 0 || parcelAreaM2 > 1_000_000) {
        return res.status(400).json({
          error: 'parcelAreaM2 must be a finite number between 1 and 1,000,000.',
          code: 'INVALID_SANDBOX_ARGUMENTS',
        });
      }

      const bulk = calculateStatutoryBulk({ parcelAreaM2, zoningCode });
      return res.json(
        buildSandboxResponse('compute_zoning_envelope', {
          input: { zoningCode, parcelAreaM2 },
          envelope: bulk,
          provenanceEnvelope: makeZeroInventionEnvelope(
            bulk.gfaM2,
            'coct-dms-2015-schedule',
            null,
            retrievedAt,
          ),
          disclaimer: DMS_STATUTORY_DISCLAIMER,
        }),
      );
    }

    // calculate_municipal_rates
    const marketValueZar = Number(args.marketValueZar);
    if (!Number.isFinite(marketValueZar) || marketValueZar < 0 || marketValueZar > 1_000_000_000) {
      return res.status(400).json({
        error: 'marketValueZar must be a finite non-negative number up to R1,000,000,000.',
        code: 'INVALID_SANDBOX_ARGUMENTS',
      });
    }
    const zoningCode = typeof args.zoningCode === 'string' && args.zoningCode.trim()
      ? args.zoningCode.trim().toUpperCase()
      : 'SR1';
    const fiscalYear =
      args.fiscalYear === '2024' || args.fiscalYear === '2025' || args.fiscalYear === '2026'
        ? args.fiscalYear
        : '2025';
    const pensionerRebate = Boolean(args.pensionerRebate);

    const rates = SpatialComputationService.computeValuationMatrix(marketValueZar, zoningCode, fiscalYear);
    let finalMonthlyRates = rates.monthlyPropertyRatesZar;
    let pensionerRebateZar = 0;
    if (pensionerRebate && !rates.isCommercial) {
      pensionerRebateZar = Number((finalMonthlyRates * 0.5).toFixed(2));
      finalMonthlyRates = Math.max(0, finalMonthlyRates - pensionerRebateZar);
    }
    const totalEstimate =
      finalMonthlyRates + rates.monthlyWaterBaseZar + rates.monthlyElectricityBaseZar + rates.monthlyRefuseBaseZar;

    return res.json(
      buildSandboxResponse('calculate_municipal_rates', {
        input: { marketValueZar, zoningCode, fiscalYear, pensionerRebate },
        rates: {
          ...rates,
          monthlyPropertyRatesZar: finalMonthlyRates,
          pensionerRebateZar,
          estimatedMonthlyTotalZar: Number(totalEstimate.toFixed(2)),
        },
        provenanceEnvelope: makeZeroInventionEnvelope(
          finalMonthlyRates,
          `coct-mpra-fy${fiscalYear}`,
          null,
          retrievedAt,
        ),
        disclaimer: RATES_ADVISORY_DISCLAIMER,
      }),
    );
  };
}
