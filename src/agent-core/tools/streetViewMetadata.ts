/**
 * ============================================================
 * FILE: src/agent-core/tools/streetViewMetadata.ts
 * PURPOSE:
 *   Agent-core tool for checking Google Street View imagery availability and
 *   panorama metadata around an EPSG:4326 [lng, lat] point via CapeWise's
 *   server-side Street View metadata routes (`/api/property/streetview-availability`
 *   and `/api/streetview/metadata`).
 *
 * RESPONSIBILITIES:
 *   - Expose registered tool `streetview_metadata` (Tier 1 evidence).
 *   - Enforce EPSG:4326 bounds and Null-Island [0,0] guards before any request.
 *   - Call the server Street View route through injected `deps.fetch` wrapped
 *     by `fetchWithOsintPolicy` with manifest host `maps.googleapis.com`.
 *   - Emit Tier-1 EvidenceItem with manifest-defined Google Maps attribution.
 *
 * ARCHITECTURE ROLE:
 *   Registered in `src/agent-core/tools/registry.ts` as `streetview_metadata`.
 *   Pure framework-free TypeScript; `maps.googleapis.com` remains a
 *   `direct_server` host and is never exposed on `/api/proxy`.
 *
 * KEY ELEMENTS:
 *   - StreetViewMetadataInput, StreetViewMetadataMode
 *   - createStreetViewMetadataTool(deps, options?)
 *
 * DEPENDENCIES:
 *   - ../types (AgentEngineDeps, AgentToolContext, CapeWiseTool, EvidenceItem, LngLat, ToolResult)
 *   - ../../utils/coordinateGuards (assertValidLngLat, NULL_ISLAND_EPSILON_EXACT)
 *   - ../../server/http/osintFetch (fetchWithOsintPolicy)
 *   - ../../server/http/osintEgressManifest (withManifestAttribution)
 *
 * DATA FLOW:
 *   Input:  { center: [lng, lat], mode?: 'availability' | 'metadata' }
 *   Output: ToolResult with availability/panorama metadata JSON + Tier-1 EvidenceItem
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created to expose server-side Street View metadata routes
 *     as a manifest-backed agent-core tool.
 *
 * AI AGENT NOTES:
 *   - Egress host `maps.googleapis.com` is `direct_server` in
 *     `OSINT_EGRESS_MANIFEST`; never add it to `/api/proxy` `allowedDomains`.
 *   - Coordinate input order is strictly [lng, lat]; query params sent to
 *     Express routes are `lat` and `lng`.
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
import {
  NULL_ISLAND_EPSILON_EXACT,
  assertValidLngLat as assertValidLngLatGuard,
} from '../../utils/coordinateGuards';
import { fetchWithOsintPolicy } from '../../server/http/osintFetch';
import { withManifestAttribution } from '../../server/http/osintEgressManifest';

export const STREET_VIEW_EGRESS_HOST = 'maps.googleapis.com';

export type StreetViewMetadataMode = 'availability' | 'metadata';

export interface StreetViewMetadataInput {
  center: LngLat;
  mode?: StreetViewMetadataMode;
}

export interface StreetViewMetadataToolOptions {
  timeoutMs?: number;
}

interface StreetViewApiPayload {
  available?: boolean;
  status?: string;
  pano_id?: string;
  date?: string;
  copyright?: string;
  location?: { lat?: number; lng?: number };
  metadata?: {
    status?: string;
    pano_id?: string;
    date?: string;
    copyright?: string;
    location?: { lat?: number; lng?: number };
  };
  reason?: string;
  fallback?: boolean;
}

function assertValidCenter(lngLat: LngLat): void {
  assertValidLngLatGuard(lngLat, {
    tolerance: NULL_ISLAND_EPSILON_EXACT,
    order: 'null-first',
    messages: {
      nullIsland: () =>
        'Null-Island guardrail: refusing to query Street View metadata for [0,0]',
      nonFinite: () => 'streetview_metadata center must contain finite numbers',
      outOfBounds: (lng, lat) =>
        `streetview_metadata center out of EPSG:4326 range: lng ${lng} ([-180,180]), lat ${lat} ([-90,90])`,
    },
  });
}

export function createStreetViewMetadataTool(
  deps: Pick<AgentEngineDeps, 'fetch'>,
  options?: StreetViewMetadataToolOptions
): CapeWiseTool<StreetViewMetadataInput> {
  return {
    name: 'streetview_metadata',
    description:
      'Check Google Street View imagery availability and panorama metadata (pano_id, capture date, outdoor coverage) at an EPSG:4326 [lng, lat] coordinate via the CapeWise server proxy.',
    inputSchema: {
      type: 'object',
      properties: {
        center: {
          type: 'array',
          items: { type: 'number' },
          minItems: 2,
          maxItems: 2,
          description: '[lng, lat] point in EPSG:4326',
        },
        mode: {
          type: 'string',
          enum: ['availability', 'metadata'],
          default: 'availability',
          description:
            'Server route surface: "availability" (/api/property/streetview-availability) or "metadata" (/api/streetview/metadata).',
        },
      },
      required: ['center'],
    },
    tier: 'spatial',
    costEstimateCent: 0,
    requiresAuth: true,
    egress: [STREET_VIEW_EGRESS_HOST],
    handler: async (
      input: StreetViewMetadataInput,
      ctx: AgentToolContext
    ): Promise<ToolResult> => {
      assertValidCenter(input.center);
      const [lng, lat] = input.center;
      const mode: StreetViewMetadataMode =
        input.mode === 'metadata' ? 'metadata' : 'availability';

      const params = new URLSearchParams({
        lat: String(lat),
        lng: String(lng),
      });
      const routePath =
        mode === 'metadata'
          ? `/api/streetview/metadata?${params.toString()}`
          : `/api/property/streetview-availability?${params.toString()}`;

      const { response, host } = await fetchWithOsintPolicy(
        {
          url: routePath,
          host: STREET_VIEW_EGRESS_HOST,
          init: {
            method: 'GET',
            headers: {
              Accept: 'application/json',
              'x-trace-id': ctx.traceId,
            },
          },
          timeoutMs: options?.timeoutMs,
        },
        {
          fetcher: deps.fetch,
          signal: ctx.signal,
          timeoutMs: options?.timeoutMs,
        }
      );

      if (!response.ok) {
        throw new Error(
          `Street View metadata route failed (${response.status}): ${response.statusText}`
        );
      }

      const payload = (await response.json()) as StreetViewApiPayload;
      const nested = payload.metadata;
      const status = nested?.status ?? payload.status ?? 'UNKNOWN';
      const available =
        typeof payload.available === 'boolean' ? payload.available : status === 'OK';
      const panoId = nested?.pano_id ?? payload.pano_id ?? null;
      const captureDate = nested?.date ?? payload.date ?? null;

      const summary = available
        ? `Street View imagery available at [${lng}, ${lat}]${panoId ? ` (pano_id: ${panoId}` : ''}${captureDate ? `, date: ${captureDate}` : ''}${panoId ? ')' : ''}.`
        : `Street View imagery unavailable at [${lng}, ${lat}] (status: ${status}).`;

      const evidence: EvidenceItem = {
        id: `${ctx.traceId}:streetview_metadata`,
        source: 'google-streetview',
        sourceUrl: routePath,
        toolName: 'streetview_metadata',
        capturedAt: new Date().toISOString(),
        geometryType: 'point',
        confidence: available ? 'high' : 'medium',
        tier: 1,
        assertions: withManifestAttribution(
          [
            summary,
            `Street View metadata status: ${status}${panoId ? ` (pano_id ${panoId})` : ''}`,
          ],
          host || STREET_VIEW_EGRESS_HOST
        ),
      };

      return {
        content: [
          {
            type: 'json',
            data: {
              center: [lng, lat],
              mode,
              available,
              status,
              panoId,
              captureDate,
              metadata: nested ?? payload,
            },
          },
          {
            type: 'text',
            text: summary,
          },
        ],
        evidence: [evidence],
      };
    },
  };
}
