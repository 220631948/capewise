/**
 * ============================================================
 * FILE: src/agent-core/tools/neighborhoodProfile.ts
 * PURPOSE:
 *   Agent-core tool representing the CapeWise Neighborhood Profile and
 *   Accessibility Intelligence capability. Validates EPSG:4326 [lon, lat]
 *   coordinates, rejects Null Island [0, 0], normalizes the allowlisted
 *   search radius, and returns an explicit not-executed status pointing to
 *   POST /api/places/nearbySearch with empty evidence because no live
 *   places lookup is executed inside agent-core.
 *
 * RESPONSIBILITIES:
 *   - Validate coordinates [lon, lat] against EPSG:4326 and reject [0, 0] (Null-Island).
 *   - Validate radius against ALLOWED_RADII {800, 1500, 3000}.
 *   - Name the runtime endpoint (POST /api/places/nearbySearch) the caller must use.
 *   - Emit an empty evidence list rather than static CBD fixtures or unbacked claims.
 *
 * ARCHITECTURE ROLE:
 *   Registered in src/agent-core/tools/registry.ts as 'neighborhood_profile';
 *   kept in REGISTERED_TOOL_NAMES to preserve registry/allowlist contracts.
 *
 * KEY ELEMENTS:
 *   - NeighborhoodProfileToolInput
 *   - createNeighborhoodProfileTool
 *
 * DEPENDENCIES:
 *   - ../types (CapeWiseTool, ToolResult, AgentToolContext, AgentEngineDeps, LngLat)
 *   - ../../services/neighborhood/categoryMap (AllowedRadius, isAllowedRadius, AmenityCategory)
 *   - ../../utils/coordinateGuards (NULL_ISLAND_EPSILON_EXACT, assertValidLngLat)
 *
 * DATA FLOW:
 *   Input:
 *     center: [lon, lat], radiusMeters: 800 | 1500 | 3000, parcelId?: string, categories?: AmenityCategory[]
 *   Output:
 *     ToolResult with explicit status 'not-executed', endpoint hint, and evidence: []
 *
 * CHANGE NOTES:
 *   - 2026-09-13: Initial implementation for Slice 5.
 *   - 2026-12-28: Removed relative /api/places/nearbySearch fetch, x-places-fixture
 *     header, and silent static CBD fixture Tier-1 evidence emission; converted to
 *     explicit fail-closed not-executed stub matching env_solar.
 *
 * AI AGENT NOTES:
 *   - Cost estimate is 0 cents (no network call in agent-core).
 *   - Coordinate parameter order is strictly [lon, lat].
 *   - Emit evidence only from a live provider response actually received.
 * ============================================================
 */

import type {
  AgentEngineDeps,
  AgentToolContext,
  CapeWiseTool,
  LngLat,
  ToolResult,
} from '../types';
import {
  AllowedRadius,
  isAllowedRadius,
  AmenityCategory,
} from '../../services/neighborhood/categoryMap';
import {
  NULL_ISLAND_EPSILON_EXACT,
  assertValidLngLat as assertValidLngLatGuard,
} from '../../utils/coordinateGuards';

export interface NeighborhoodProfileToolInput {
  center: LngLat;
  radiusMeters?: number;
  parcelId?: string;
  categories?: AmenityCategory[];
}

function assertValidCenter(lngLat: LngLat): void {
  assertValidLngLatGuard(lngLat, {
    tolerance: NULL_ISLAND_EPSILON_EXACT,
    order: 'null-first',
    messages: {
      nullIsland: () => 'SpatialThresholdFailure: Null-Island [0,0] rejected.',
      nonFinite: () => 'center coordinates must be finite numbers.',
      outOfBounds: (lng, lat) =>
        `SpatialBoundaryFailure: center out of range: lng ${lng} ([-180,180]), lat ${lat} ([-90,90])`,
    },
  });
}

export function createNeighborhoodProfileTool(
  _deps: AgentEngineDeps
): CapeWiseTool<NeighborhoodProfileToolInput> {
  return {
    name: 'neighborhood_profile',
    description:
      'Neighborhood amenities and accessibility profile around a WGS84 [lon, lat] point (resolved via POST /api/places/nearbySearch; not executed live in agent-core).',
    inputSchema: {
      type: 'object',
      properties: {
        center: {
          type: 'array',
          items: { type: 'number' },
          minItems: 2,
          maxItems: 2,
          description: '[longitude, latitude] in EPSG:4326',
        },
        radiusMeters: {
          type: 'number',
          enum: [800, 1500, 3000],
          default: 1500,
          description: 'Search radius in meters. Must be 800, 1500, or 3000.',
        },
        parcelId: {
          type: 'string',
          description: 'Optional parcel identifier or ERF number for audit and tenant cache keying.',
        },
        categories: {
          type: 'array',
          items: { type: 'string' },
          description: 'Optional subset of amenity categories to evaluate.',
        },
      },
      required: ['center'],
    },
    tier: 'spatial',
    costEstimateCent: 0,
    requiresAuth: true,
    egress: ['places.googleapis.com'],
    handler: async (
      input: NeighborhoodProfileToolInput,
      _ctx: AgentToolContext
    ): Promise<ToolResult> => {
      assertValidCenter(input.center);

      const [lon, lat] = input.center;
      const radius: AllowedRadius = isAllowedRadius(input.radiusMeters || 1500)
        ? (input.radiusMeters as AllowedRadius)
        : 1500;

      const parcelId = input.parcelId || `point_${lon}_${lat}`;

      return {
        content: [
          {
            type: 'json',
            data: {
              parcelId,
              center: [lon, lat],
              radiusMeters: radius,
              ...(input.categories !== undefined ? { categories: input.categories } : {}),
              status: 'not-executed',
              endpoint: '/api/places/nearbySearch',
              note: 'No neighborhood places lookup is performed in agent-core; resolve via POST /api/places/nearbySearch. No evidence is emitted until a live provider response is obtained.',
            },
          },
        ],
        evidence: [],
      };
    },
  };
}
