/**
 * ============================================================
 * FILE: src/agent-core/tools/neighborhoodProfile.ts
 * PURPOSE:
 *   Agent-core tool wrapping the CapeWise Neighborhood Profile and
 *   Accessibility Intelligence capability. Given a representative WGS84
 *   point or parcel identifier and an allowlisted search radius, it executes
 *   proximity derivation, counts POIs by canonical category, computes
 *   nearest straight-line distances, and yields structured Tier-0 and
 *   provider-tier evidence.
 *
 * RESPONSIBILITIES:
 *   - Validate coordinates [lon, lat] against EPSG:4326 and reject [0,0] (Null-Island).
 *   - Validate radius against ALLOWED_RADII {800, 1500, 3000}.
 *   - Retrieve places from server proxy or fixture baseline.
 *   - Calculate nearest straight-line distances via calculateNeighborhoodProfile.
 *   - Strictly emit routeDistanceMeters: null with routeUnavailableReason: 'routes_api_unconfigured'.
 *   - Return evidence items (Tier 0 for computed distances, 'provider' tier for Google Places).
 *
 * ARCHITECTURE ROLE:
 *   Registered in src/agent-core/tools/registry.ts as 'neighborhood_profile';
 *   consumed by agent planner and execution loop during multi-step runs.
 *
 * KEY ELEMENTS:
 *   - NeighborhoodProfileToolInput
 *   - createNeighborhoodProfileTool
 *
 * DEPENDENCIES:
 *   - ../types (CapeWiseTool, ToolResult, AgentToolContext, AgentEngineDeps)
 *   - ../../services/neighborhood/categoryMap (ALLOWED_RADII, isAllowedRadius, AllowedRadius, classifyPlaceTypes)
 *   - ../../services/neighborhood/fixtures (CAPE_TOWN_RECORDED_PLACES)
 *   - ../../services/neighborhoodProfile (calculateNeighborhoodProfile, calculateStraightLineDistanceMeters)
 *
 * DATA FLOW:
 *   Input:
 *     center: [lon, lat], radiusMeters: 800 | 1500 | 3000, parcelId?: string, categories?: AmenityCategory[]
 *   Output:
 *     ToolResult with category summaries, nearest indicators, and EvidenceItem[]
 *
 * CHANGE NOTES:
 *   - 2026-09-13: Initial implementation for Slice 5.
 *
 * AI AGENT NOTES:
 *   - Cost estimate is 0 cents (local computation / cached).
 *   - Coordinate parameter order is strictly [lon, lat].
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
  AllowedRadius,
  isAllowedRadius,
  AmenityCategory,
  classifyPlaceTypes,
} from '../../services/neighborhood/categoryMap';
import { CAPE_TOWN_RECORDED_PLACES } from '../../services/neighborhood/fixtures';
import {
  calculateNeighborhoodProfile,
  calculateStraightLineDistanceMeters,
} from '../../services/neighborhoodProfile';
import { PlaceRecord } from '../../types/neighborhood';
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

function getFixturePlaces(center: [number, number]): PlaceRecord[] {
  return CAPE_TOWN_RECORDED_PLACES.map(p => {
    const category = classifyPlaceTypes(p.types, p.primaryType) || 'education';
    const dist = calculateStraightLineDistanceMeters(center, [p.location.longitude, p.location.latitude]);
    return {
      id: p.id,
      name: p.displayName.text,
      category,
      primaryType: p.primaryType,
      types: p.types,
      formattedAddress: p.formattedAddress,
      location: [p.location.longitude, p.location.latitude],
      straightLineDistanceMeters: dist,
      routeDistanceMeters: null,
      routeDurationMinutes: null,
      routeUnavailableReason: 'routes_api_unconfigured',
      rating: p.rating,
      userRatingCount: p.userRatingCount,
      websiteUri: p.websiteUri,
      source: 'fixture',
      tier: 'provider',
      fetchedAt: new Date().toISOString(),
    };
  });
}

export function createNeighborhoodProfileTool(
  deps: AgentEngineDeps
): CapeWiseTool<NeighborhoodProfileToolInput> {
  return {
    name: 'neighborhood_profile',
    description:
      'Analyze neighborhood amenities and accessibility indicators (education, healthcare, transit, food, shopping, parks) within an allowlisted radius (800m, 1500m, 3000m) around a WGS84 [lon, lat] point.',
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
      ctx: AgentToolContext
    ): Promise<ToolResult> => {
      assertValidCenter(input.center);

      const radius: AllowedRadius = isAllowedRadius(input.radiusMeters || 1500)
        ? (input.radiusMeters as AllowedRadius)
        : 1500;

      const parcelId = input.parcelId || `point_${input.center[0]}_${input.center[1]}`;

      // In agent-core runtime, resolve places via deps.fetch or verified Cape Town CBD fixture fallback
      let rawPlaces: PlaceRecord[] = [];
      let provider: 'google-places' | 'osm' | 'fixture' | 'hybrid' = 'fixture';

      try {
        const res = await deps.fetch('/api/places/nearbySearch', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-tenant-id': ctx.tenantId || 'default',
            'x-places-fixture': 'true',
          },
          body: JSON.stringify({
            center: input.center,
            radiusMeters: radius,
            parcelId,
          }),
        });

        if (res.ok) {
          const body = (await res.json()) as any;
          if (Array.isArray(body.places) && body.places.length > 0) {
            rawPlaces = body.places;
            provider = body.provider || 'fixture';
          }
        }
      } catch {
        // Fallback gracefully to offline fixtures if server fetch fails
        rawPlaces = getFixturePlaces(input.center);
        provider = 'fixture';
      }

      if (rawPlaces.length === 0) {
        rawPlaces = getFixturePlaces(input.center);
        provider = 'fixture';
      }

      // Filter by requested categories if supplied
      if (input.categories && input.categories.length > 0) {
        const catSet = new Set(input.categories);
        rawPlaces = rawPlaces.filter(p => catSet.has(p.category));
      }

      // Compute profile
      const profile = calculateNeighborhoodProfile(
        parcelId,
        input.center,
        radius,
        rawPlaces,
        provider,
        false
      );

      const isFixture = provider === 'fixture';

      // Convert domain evidence items to agent-core EvidenceItem format.
      // When falling back to static fixtures, omit Tier 1 / provider evidence
      // so fixture data can never masquerade as live municipal or provider grounding.
      const evidenceItems: EvidenceItem[] = isFixture
        ? []
        : profile.evidence.map((item, idx) => ({
            id: item.id || `${ctx.traceId}:neighborhood:${idx}`,
            source: item.source,
            sourceUrl: '',
            toolName: 'neighborhood_profile',
            capturedAt: deps.now().toISOString(),
            geometryType: item.id.includes('straightline') ? 'polygon' : 'point',
            confidence: item.tier === 0 ? 'high' : 'medium',
            tier: (item.tier === 'provider' ? 1 : item.tier) as 0 | 1 | 2,
            assertions: [item.claim],
          }));

      const groundedIds = evidenceItems
        .filter((e) => e.tier === 0 || e.tier === 1)
        .map((e) => e.id);

      const claims = [
        {
          id: `${ctx.traceId}:neighborhood:proximity`,
          kind: 'coordinate' as const,
          summary: `${profile.totalAmenitiesCount} amenities within ${profile.radiusMeters}m of [${input.center[0]}, ${input.center[1]}] (${provider})`,
          value: profile.totalAmenitiesCount,
          unit: 'amenities',
          evidenceIds: isFixture ? [] : groundedIds,
          ...(isFixture ? { fixtureBacked: true } : {}),
        },
      ];

      const nearestDesc = profile.nearestIndicators
        .filter(n => n.nearestPlaceName)
        .map(n => `${n.label}: ${n.nearestPlaceName} (${n.straightLineDistanceMeters}m)`)
        .join(', ');

      const summaryText = `Neighborhood Profile for ${profile.parcelId} within ${profile.radiusMeters}m: ${profile.totalAmenitiesCount} total amenities across ${profile.categories.filter(c => c.count > 0).length} categories. Nearest places: ${nearestDesc || 'none within radius'}. Walking route distances unconfigured (straight-line geodesic only).${isFixture ? ' (Static fixture fallback — not verified live provider data.)' : ''}`;

      return {
        content: [
          {
            type: 'json',
            data: {
              parcelId: profile.parcelId,
              center: profile.center,
              radiusMeters: profile.radiusMeters,
              totalAmenitiesCount: profile.totalAmenitiesCount,
              categories: profile.categories,
              nearestIndicators: profile.nearestIndicators,
              summaryText,
              provider: profile.provider,
              fixtureBacked: isFixture,
            },
          },
          {
            type: 'text',
            text: summaryText,
          },
        ],
        evidence: evidenceItems,
        claims,
        annotations: {
          provider: profile.provider,
          fixtureBacked: isFixture,
        },
      };
    },
  };
}
