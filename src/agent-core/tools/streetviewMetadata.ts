/**
 * ============================================================
 * FILE: src/agent-core/tools/streetviewMetadata.ts
 * PURPOSE:
 *   Read-only Street View metadata tool for the CapeWise agent-core.
 *   Queries the server-side /api/property/streetview-availability route
 *   through injected deps.fetch and returns structured panorama
 *   availability, capture date, panorama ID, and Tier-1 provenance.
 *
 * RESPONSIBILITIES:
 *   - Expose a single registered tool `streetview_metadata` (tier 1 evidence).
 *   - Enforce Null-Island [0,0] and EPSG:4326 coordinate guardrails.
 *   - Call /api/property/streetview-availability via deps.fetch with a
 *     per-request AbortController timeout and finally cleanup.
 *   - Declare direct server-side egress ['maps.googleapis.com'] without
 *     widening the browser /api/proxy allowlist.
 *
 * ARCHITECTURE ROLE:
 *   Registered in src/agent-core/tools/registry.ts as 'streetview_metadata';
 *   pure TypeScript with injected deps.fetch so agent-core stays standalone.
 *
 * KEY ELEMENTS:
 *   - DEFAULT_STREETVIEW_TIMEOUT_MS
 *   - StreetviewMetadataInput
 *   - createStreetviewMetadataTool(deps)
 *
 * DEPENDENCIES:
 *   - ./arcGisQuery (assertValidCenter)
 *   - ../types (AgentEngineDeps, AgentToolContext, CapeWiseTool, EvidenceItem, LngLat, ToolResult)
 *
 * DATA FLOW:
 *   Input:
 *     { lngLat: [lng, lat], timeoutMs? }
 *   Output:
 *     ToolResult with Street View availability/metadata JSON and Tier-1 EvidenceItem
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial implementation exposing Street View metadata to agent workflows.
 *
 * AI AGENT NOTES:
 *   - maps.googleapis.com is a direct server-side egress host and MUST NOT
 *     be added to server.ts /api/proxy allowedDomains.
 *   - Always validate lngLat via assertValidCenter before fetching.
 * ============================================================
 */
import type {
  AgentEngineDeps,
  AgentToolContext,
  CapeWiseTool,
  EvidenceItem,
  LngLat,
  ToolResult,
} from '../types';
import { assertValidCenter } from './arcGisQuery';

export const DEFAULT_STREETVIEW_TIMEOUT_MS = 10_000;

export interface StreetviewMetadataInput {
  lngLat: LngLat;
  timeoutMs?: number;
}

interface StreetviewAvailabilityResponse {
  available?: boolean;
  status?: string;
  reason?: string;
  metadata?: {
    pano_id?: string;
    date?: string;
    copyright?: string;
    location?: { lat: number; lng: number };
    status?: string;
  };
}

export function createStreetviewMetadataTool(
  deps: AgentEngineDeps
): CapeWiseTool<StreetviewMetadataInput> {
  return {
    name: 'streetview_metadata',
    description:
      'Check Google Street View panorama availability and capture metadata (pano ID, capture date, copyright) at a WGS84 [lng, lat] point via the server Street View availability endpoint.',
    inputSchema: {
      type: 'object',
      properties: {
        lngLat: {
          type: 'array',
          items: { type: 'number' },
          minItems: 2,
          maxItems: 2,
          description: '[longitude, latitude] in EPSG:4326',
        },
      },
      required: ['lngLat'],
    },
    tier: 'spatial',
    costEstimateCent: 0,
    requiresAuth: true,
    egress: ['maps.googleapis.com'],
    handler: async (
      input: StreetviewMetadataInput,
      ctx: AgentToolContext
    ): Promise<ToolResult> => {
      assertValidCenter(input.lngLat);
      const [lng, lat] = input.lngLat;

      const rawTimeout = input.timeoutMs ?? DEFAULT_STREETVIEW_TIMEOUT_MS;
      const timeoutMs = Number.isFinite(rawTimeout) && rawTimeout > 0
        ? rawTimeout
        : DEFAULT_STREETVIEW_TIMEOUT_MS;

      const query = new URLSearchParams({
        lat: String(lat),
        lng: String(lng),
      });
      const routeUrl = `/api/property/streetview-availability?${query.toString()}`;

      const controller = new AbortController();
      const timeoutId = setTimeout(() => {
        controller.abort(new Error(`Street View metadata lookup timed out after ${timeoutMs}ms`));
      }, timeoutMs);

      let payload: StreetviewAvailabilityResponse;
      try {
        const res = await deps.fetch(routeUrl, {
          method: 'GET',
          headers: {
            Accept: 'application/json',
            'x-trace-id': ctx.traceId,
          },
          signal: controller.signal,
        });

        if (!res.ok) {
          throw new Error(`Street View metadata route failed (${res.status}): ${res.statusText}`);
        }
        payload = (await res.json()) as StreetviewAvailabilityResponse;
      } finally {
        clearTimeout(timeoutId);
      }

      const available = Boolean(payload.available);
      const status = payload.status ?? payload.metadata?.status ?? (available ? 'OK' : 'UNKNOWN');
      const panoId = payload.metadata?.pano_id ?? null;
      const captureDate = payload.metadata?.date ?? null;
      const copyright = payload.metadata?.copyright ?? 'Google Street View Metadata API';

      const assertions: string[] = [
        available
          ? `Street View imagery available at [${lng}, ${lat}] (status: ${status}${panoId ? `, pano_id: ${panoId}` : ''}${captureDate ? `, date: ${captureDate}` : ''})`
          : `Street View imagery unavailable at [${lng}, ${lat}] (status: ${status}${payload.reason ? `, reason: ${payload.reason}` : ''})`,
        `Attribution: ${copyright}`,
      ];

      const evidence: EvidenceItem = {
        id: `${ctx.traceId}:streetview_metadata`,
        source: 'google-streetview',
        sourceUrl: '/api/property/streetview-availability',
        toolName: 'streetview_metadata',
        capturedAt: new Date().toISOString(),
        geometryType: 'point',
        confidence: available ? 'high' : 'medium',
        tier: 1,
        assertions,
      };

      const structuredData = {
        available,
        status,
        reason: payload.reason ?? null,
        panoId,
        captureDate,
        copyright,
        location: payload.metadata?.location ?? null,
        requestedLngLat: [lng, lat] as LngLat,
      };

      return {
        content: [
          { type: 'json', data: structuredData },
          {
            type: 'text',
            text: available
              ? `Street View panorama available at [${lng}, ${lat}]${captureDate ? ` (captured ${captureDate})` : ''}.`
              : `Street View panorama unavailable at [${lng}, ${lat}] (status: ${status}).`,
          },
        ],
        evidence: [evidence],
      };
    },
  };
}
