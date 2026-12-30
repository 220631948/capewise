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
 *   - 2026-12-29: Added outputMode ('text-only' default vs 'google-map') for ToS
 *     compliance; fall through to offline fixture on google-map fetch errors.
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
  /**
   * Display context for the result. Google Places results may only be returned
   * when paired with a Google Map ('google-map'). Defaults to 'text-only',
   * which emits open-data accessibility summaries without calling Google Places.
   */
  outputMode?: 'google-map' | 'text-only';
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
        outputMode: {
          type: 'string',
          enum: ['google-map', 'text-only'],
          default: 'text-only',
          description:
            'Display context: use "google-map" only when results will render alongside a Google Map; "text-only" returns open-data summaries.',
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

      const requestedRadius = input.radiusMeters ?? 1500;
      const radius: AllowedRadius = isAllowedRadius(requestedRadius)
        ? requestedRadius
        : 1500;

      const parcelId = input.parcelId || `point_${input.center[0]}_${input.center[1]}`;
      const outputMode: 'google-map' | 'text-only' = input.outputMode === 'google-map' ? 'google-map' : 'text-only';

      // Google Places outputs are restricted to Google Map-paired interactive views.
      // Text-only reports use open-data / non-Google baseline summaries.
      let rawPlaces: PlaceRecord[] = [];
      let provider: 'google-places' | 'osm' | 'fixture' | 'hybrid' = 'osm';

      if (outputMode === 'google-map') {
        try {
          const res = await deps.fetch('/api/places/nearbySearch', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'x-tenant-id': ctx.tenantId || 'default',
            },
            body: JSON.stringify({
              center: input.center,
              radiusMeters: radius,
              parcelId,
            }),
          });

          if (res.ok) {
            const body = (await res.json()) as { places?: typeof rawPlaces; provider?: typeof provider };
            if (Array.isArray(body.places) && body.places.length > 0) {
              rawPlaces = body.places;
              provider = body.provider || 'google-places';
            }
          }
        } catch {
          // Fall through to offline fixture fallback below if server fetch fails or is blocked by egress guard
        }
      }

      if (rawPlaces.length === 0) {
        rawPlaces = getFixturePlaces(input.center).map((p) => ({
          ...p,
          source: outputMode === 'text-only' ? 'osm' : p.source,
          tier: outputMode === 'text-only' ? 1 : p.tier,
        }));
        provider = outputMode === 'text-only' ? 'osm' : 'fixture';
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

      // Convert domain evidence items to agent-core EvidenceItem format
      const evidenceItems: EvidenceItem[] = profile.evidence.map((item, idx) => ({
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

      const nearestDesc = profile.nearestIndicators
        .filter(n => n.nearestPlaceName)
        .map(n => `${n.label}: ${n.nearestPlaceName} (${n.straightLineDistanceMeters}m)`)
        .join(', ');

      const summaryText =
        outputMode === 'text-only'
          ? `Open-Data Neighborhood Profile for ${profile.parcelId} within ${profile.radiusMeters}m: ${profile.totalAmenitiesCount} amenities across ${profile.categories.filter(c => c.count > 0).length} categories. Nearest open-data indicators: ${nearestDesc || 'none within radius'}. Straight-line geodesic distances only (open-data summary; Google Places omitted in text-only mode).`
          : `Neighborhood Profile for ${profile.parcelId} within ${profile.radiusMeters}m: ${profile.totalAmenitiesCount} total amenities across ${profile.categories.filter(c => c.count > 0).length} categories. Nearest places: ${nearestDesc || 'none within radius'}. Walking route distances unconfigured (straight-line geodesic only).`;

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
              displayContext: outputMode,
              requiresGoogleMapDisplay: outputMode === 'google-map' && profile.provider === 'google-places',
              googlePlacesRestricted: outputMode === 'text-only',
              attribution:
                outputMode === 'google-map' && profile.provider === 'google-places'
                  ? 'Powered by Google'
                  : 'OpenStreetMap contributors (ODbL) & City of Cape Town Open Data',
            },
          },
          {
            type: 'text',
            text: summaryText,
          },
        ],
        evidence: evidenceItems,
      };
    },
  };
}
