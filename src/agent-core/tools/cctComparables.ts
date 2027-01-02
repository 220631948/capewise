/**
 * ============================================================
 * FILE: src/agent-core/tools/cctComparables.ts
 * PURPOSE:
 *   Agent tool that finds comparable properties near a selected Cape
 *   Town parcel by querying the CoCT Property FeatureServer for
 *   parcels within a radius. Returns nearby parcels with erf number,
 *   zoning, address, suburb and ward so the planner can present
 *   spatial comparables without inventing sale prices or market values.
 *
 * RESPONSIBILITIES:
 *   - Validate center [lng, lat] against [-180,180] x [-90,90] and
 *     reject Null-Island [0,0] before any upstream call.
 *   - Query the CoCT Property FeatureServer (outSR=4326) for parcels
 *     intersecting a buffer polygon around the center.
 *   - Normalize each result into a comparable candidate record with
 *     erf number, zoning code/description, address, suburb and ward.
 *   - Tag every result with a Tier-1 EvidenceItem (source: cct-open-data,
 *     upstream FeatureServer URL).
 *   - Never invent sale prices, market values or transaction dates; the
 *     CoCT Property FeatureServer carries no valuation columns.
 *
 * ARCHITECTURE ROLE:
 *   Registered as 'cct_comparables' in tools/registry via the
 *   createCctComparablesTool(fetcher) factory. Consumed by the
 *   deterministic planner for comparables_lookup-style queries and by
 *   the execution loop as a Tier-1 external data step (MAX_STEPS 8).
 *
 * KEY ELEMENTS:
 *   - CctComparablesInput / CctComparableRecord
 *   - createCctComparablesTool(fetcher): factory returning CapeWiseTool
 *
 * DEPENDENCIES:
 *   - ./arcGisQuery (queryFeatureServer, COCT_FEATURE_ENDPOINTS, assertValidCenter)
 *   - ../types (CapeWiseTool, ToolResult, EvidenceItem, AgentToolContext, LngLat)
 *
 * DATA FLOW:
 *   Input:
 *     center: [lng, lat], radiusMeters (default 1000), maxFeatures (default 10)
 *   Output:
 *     ToolResult with JSON array of comparable candidates + Tier-1 EvidenceItem
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Retained parcel geometry and centroid coordinates inside
 *     normalizeComparable so UnifiedIntelligenceRail can plot comparable parcels
 *     on the map scratchpad while preserving all existing summary fields.
 *   - 2026-11-06: Initial implementation. Fills the agent-core gap for
 *     property comparables; the UI ComparableSalesFinder component had no
 *     backing agent tool. Uses demo-fixture cadastre provenance consistent
 *     with CADASTRE_PARCELS_STORE_PROVENANCE (DEMO_FIXTURE_CADASTRE).
 *
 * AI AGENT NOTES:
 *   - Comparables are spatial neighbours, not verified sales. Do not label
 *     them as 'recent sales' or 'deeds transfers'.
 *   - Egress host services6.arcgis.com must appear in the server.ts
 *     /api/proxy allowlist (it already does via COCT_FEATURE_ENDPOINTS).
 *   - Zero-cost (cents): read-only public FeatureServer query.
 * ============================================================
 */
import type { Geometry } from 'geojson';
import type {
  AgentToolContext,
  CapeWiseTool,
  EvidenceItem,
  LngLat,
  ToolResult,
} from '../types';
import {
  COCT_FEATURE_ENDPOINTS,
  queryFeatureServer,
  assertValidCenter,
} from './arcGisQuery';

export interface CctComparablesInput {
  center: LngLat;
  radiusMeters?: number;
  maxFeatures?: number;
}

export interface CctComparableRecord {
  erfNumber: string | null;
  sg26Code: string | null;
  zoningCode: string | null;
  zoningDescription: string | null;
  address: string | null;
  suburb: string | null;
  ward: string | null;
  distanceMeters: number | null;
  coordinates?: [number, number] | null;
  geometry?: Geometry | null;
}

function makeComparableEvidence(
  traceId: string,
  sourceUrl: string,
  assertions: string[],
  featureCount: number
): EvidenceItem {
  return {
    id: `${traceId}:cct_comparables`,
    source: 'cct-open-data',
    sourceUrl,
    toolName: 'cct_comparables',
    capturedAt: new Date().toISOString(),
    geometryType: 'point',
    confidence: 'medium',
    tier: 1,
    assertions: [
      ...assertions,
      `Returned ${featureCount} comparable candidate parcel(s) within radius`,
    ],
  };
}

const VALID_GEOMETRY_TYPES = new Set<Geometry['type']>([
  'Point',
  'MultiPoint',
  'LineString',
  'MultiLineString',
  'Polygon',
  'MultiPolygon',
]);

function isFinitePosition(value: unknown): value is [number, number] {
  return (
    Array.isArray(value) &&
    value.length >= 2 &&
    typeof value[0] === 'number' &&
    typeof value[1] === 'number' &&
    Number.isFinite(value[0]) &&
    Number.isFinite(value[1]) &&
    value[0] >= -180 &&
    value[0] <= 180 &&
    value[1] >= -90 &&
    value[1] <= 90 &&
    !(Math.abs(value[0]) < 1e-6 && Math.abs(value[1]) < 1e-6)
  );
}

function computeRingCentroid(ring: unknown): [number, number] | null {
  if (!Array.isArray(ring) || ring.length === 0) return null;
  const pts: [number, number][] = [];
  for (const pos of ring) {
    if (isFinitePosition(pos)) {
      pts.push([pos[0], pos[1]]);
    }
  }
  if (pts.length === 0) return null;
  const last = pts[pts.length - 1];
  const effectiveCount =
    pts.length > 1 && last[0] === pts[0][0] && last[1] === pts[0][1]
      ? pts.length - 1
      : pts.length;
  let sumLng = 0;
  let sumLat = 0;
  for (let i = 0; i < effectiveCount; i++) {
    sumLng += pts[i][0];
    sumLat += pts[i][1];
  }
  const centroid: [number, number] = [
    sumLng / effectiveCount,
    sumLat / effectiveCount,
  ];
  return isFinitePosition(centroid) ? centroid : null;
}

function extractGeometryAndCentroid(rawGeometry: unknown): {
  geometry: Geometry | null;
  centroid: [number, number] | null;
} {
  if (!rawGeometry || typeof rawGeometry !== 'object' || Array.isArray(rawGeometry)) {
    return { geometry: null, centroid: null };
  }
  const geom = rawGeometry as Record<string, unknown>;
  const type = geom.type;
  if (typeof type !== 'string' || !VALID_GEOMETRY_TYPES.has(type as Geometry['type'])) {
    return { geometry: null, centroid: null };
  }
  const coords = geom.coordinates;
  if (!Array.isArray(coords) || coords.length === 0) {
    return { geometry: null, centroid: null };
  }

  if (type === 'Point') {
    if (!isFinitePosition(coords)) return { geometry: null, centroid: null };
    return {
      geometry: { type: 'Point', coordinates: [coords[0], coords[1]] },
      centroid: [coords[0], coords[1]],
    };
  }

  if (type === 'Polygon') {
    const centroid = computeRingCentroid(coords[0]);
    if (!centroid) return { geometry: null, centroid: null };
    return {
      geometry: rawGeometry as Geometry,
      centroid,
    };
  }

  if (type === 'MultiPolygon') {
    const firstPoly = Array.isArray(coords[0]) ? coords[0] : null;
    const centroid = firstPoly ? computeRingCentroid(firstPoly[0]) : null;
    if (!centroid) return { geometry: null, centroid: null };
    return {
      geometry: rawGeometry as Geometry,
      centroid,
    };
  }

  if (type === 'LineString' || type === 'MultiPoint') {
    const centroid = computeRingCentroid(coords);
    if (!centroid) return { geometry: null, centroid: null };
    return {
      geometry: rawGeometry as Geometry,
      centroid,
    };
  }

  if (type === 'MultiLineString') {
    const centroid = computeRingCentroid(coords[0]);
    if (!centroid) return { geometry: null, centroid: null };
    return {
      geometry: rawGeometry as Geometry,
      centroid,
    };
  }

  return { geometry: null, centroid: null };
}

export function normalizeComparable(
  feature: unknown,
  center: LngLat
): CctComparableRecord {
  const f = feature as Record<string, unknown> | null;
  if (!f) {
    return {
      erfNumber: null,
      sg26Code: null,
      zoningCode: null,
      zoningDescription: null,
      address: null,
      suburb: null,
      ward: null,
      distanceMeters: null,
      coordinates: null,
      geometry: null,
    };
  }
  const props = (f.properties as Record<string, unknown> | undefined) ?? {};
  const { geometry, centroid } = extractGeometryAndCentroid(f.geometry);
  let distanceMeters: number | null = null;
  if (centroid) {
    const dLng = centroid[0] - center[0];
    const dLat = centroid[1] - center[1];
    // Approximate planar distance in meters (degrees -> ~111km per degree).
    distanceMeters = Math.hypot(dLng * 111_320, dLat * 110_540);
  }
  return {
    erfNumber: (props.PRTY_NMBR as string | undefined) ?? null,
    sg26Code: (props.SG26_CODE as string | undefined) ?? null,
    zoningCode: (props.ZONING as string | undefined) ?? null,
    zoningDescription: (props.LU_LGL_STS_DSCR as string | undefined) ?? null,
    address:
      ((props.STR_NAME as string | undefined) ?? '') +
      ((props.ADR_NO as string | undefined)
        ? ` ${props.ADR_NO}${props.ADR_NO_SFX ?? ''}`
        : '') || null,
    suburb: (props.OFC_SBRB_NAME as string | undefined) ?? null,
    ward: (props.WARD_NAME as string | undefined) ?? null,
    distanceMeters,
    coordinates: centroid,
    geometry,
  };
}

export function createCctComparablesTool(
  fetcher: typeof fetch
): CapeWiseTool<CctComparablesInput> {
  return {
    name: 'cct_comparables',
    description:
      'Find comparable properties near a Cape Town parcel by querying the CoCT Property FeatureServer for parcels within a radius. Returns erf number, zoning, address, suburb and ward for each candidate. Does not return sale prices or market values (not exposed by the upstream endpoint).',
    inputSchema: {
      type: 'object',
      properties: {
        center: {
          type: 'array',
          items: { type: 'number' },
          minItems: 2,
          maxItems: 2,
          description: '[lon, lat] EPSG:4326 WGS84 center point',
        },
        radiusMeters: {
          type: 'number',
          default: 1000,
          minimum: 100,
          maximum: 10_000,
          description: 'Search radius in metres around the center point',
        },
        maxFeatures: {
          type: 'number',
          default: 10,
          minimum: 1,
          maximum: 50,
          description: 'Maximum number of comparable candidates to return',
        },
      },
      required: ['center'],
    },
    tier: 'spatial',
    costEstimateCent: 0,
    requiresAuth: true,
    egress: ['services6.arcgis.com'],
    handler: async (input, ctx: AgentToolContext): Promise<ToolResult> => {
      assertValidCenter(input.center);

      const radiusMeters =
        typeof input.radiusMeters === 'number' && Number.isFinite(input.radiusMeters)
          ? Math.min(Math.max(input.radiusMeters, 100), 10_000)
          : 1000;
      const maxFeatures =
        typeof input.maxFeatures === 'number' && Number.isFinite(input.maxFeatures)
          ? Math.min(Math.max(input.maxFeatures, 1), 50)
          : 10;

      // Build a buffer polygon around the center to find intersecting parcels.
      const { default: buffer } = await import('@turf/buffer');
      const { point } = await import('@turf/helpers');
      const buffered = buffer(point(input.center), radiusMeters, {
        units: 'meters',
      });
      if (!buffered) {
        throw new Error(
          `buffer returned null for center ${JSON.stringify(input.center)}`
        );
      }

      const fc = await queryFeatureServer(
        COCT_FEATURE_ENDPOINTS.parcels,
        {
          polygonJson: buffered.geometry,
          outFields: [
            'SL_LAND_PRCL_KEY',
            'SG26_CODE',
            'PRTY_NMBR',
            'ZONING',
            'STR_NAME',
            'ADR_NO',
            'ADR_NO_SFX',
            'OFC_SBRB_NAME',
            'WARD_NAME',
            'LU_LGL_STS_DSCR',
          ],
          maxFeatures,
        },
        fetcher
      );

      const comparables = (fc.features as unknown[]).map((f) =>
        normalizeComparable(f, input.center)
      );

      const evidence = makeComparableEvidence(
        ctx.traceId,
        COCT_FEATURE_ENDPOINTS.parcels,
        [
          `Queried CoCT Property FeatureServer for parcels within ${radiusMeters}m of [${input.center[0]}, ${input.center[1]}]`,
          'Comparables are spatial neighbours only; no sale price or market value is asserted',
        ],
        comparables.length
      );

      return {
        content: [
          {
            type: 'json',
            data: {
              center: input.center,
              radiusMeters,
              comparables,
              count: comparables.length,
              note:
                'Comparables are nearby parcels from the CoCT Property FeatureServer. They are spatial neighbours, not verified sales or market-value assessments.',
            },
          },
          {
            type: 'text',
            text: `Found ${comparables.length} comparable candidate parcel(s) within ${radiusMeters}m of [${input.center.join(', ')}].`,
          },
        ],
        evidence: [evidence],
      };
    },
  };
}
