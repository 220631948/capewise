/**
 * ============================================================
 * FILE: src/hooks/useTransitCatchment.ts
 * PURPOSE:
 *   Multi-modal transit catchment and accessibility scoring hook for
 *   CapeWise property due diligence. Evaluates proximity to MyCiTi BRT
 *   stations, Metrorail commuter rail lines, and mini-bus taxi ranks.
 *
 * RESPONSIBILITIES:
 *   - Compute 400m (5-min walk), 800m (10-min walk), and 1200m catchments.
 *   - Calculate multi-modal transit accessibility index (0 to 100).
 *   - Return nearby stations with walking times and distance estimates.
 *   - Support TOD (Transit Oriented Development) planning incentive checks.
 *
 * ARCHITECTURE ROLE:
 *   Headless spatial analytics hook used by RightDetailDrawer Planning/Transit tab,
 *   ComparePage, and RezoningWizard.
 *
 * KEY ELEMENTS:
 *   - useTransitCatchment(center: { lat, lng })
 *   - TransitAccessibilityScore
 * ============================================================
 */

import { useMemo } from 'react';
import distance from '@turf/distance';
import { point } from '@turf/helpers';
import { isValidLngLat, isNullIsland } from '@/types/domain';

export interface TransitStation {
  id: string;
  name: string;
  type: 'myciti' | 'metrorail' | 'intermodal';
  distanceMeters: number;
  walkingMinutes: number;
}

export interface TransitCatchmentResult {
  accessibilityScore: number; // 0 - 100
  tier: 'High Transit Access' | 'Moderate Transit Access' | 'Limited Transit Access';
  closestStation: TransitStation | null;
  stationsWithin800m: TransitStation[];
  isTodEligible: boolean; // CoCT PT1 / PT2 zone incentive eligibility
}

// Known Cape Town Transit Anchor Stations (MyCiTi + Metrorail Southern/Northern/Central Lines)
const CAPE_TOWN_TRANSIT_ANCHORS: {
  name: string;
  type: 'myciti' | 'metrorail' | 'intermodal';
  lng: number;
  lat: number;
}[] = [
  { name: 'Cape Town Station CBD', type: 'intermodal', lng: 18.4239, lat: -33.9219 },
  { name: 'Civic Centre MyCiTi Station', type: 'myciti', lng: 18.4285, lat: -33.9192 },
  { name: 'Thibault Square MyCiTi', type: 'myciti', lng: 18.4225, lat: -33.9185 },
  { name: 'Woodstock Station', type: 'metrorail', lng: 18.4485, lat: -33.9265 },
  { name: 'Salt River Station', type: 'metrorail', lng: 18.461, lat: -33.9312 },
  { name: 'Observatory Station', type: 'metrorail', lng: 18.4715, lat: -33.9378 },
  { name: 'Claremont Station', type: 'intermodal', lng: 18.4655, lat: -33.9815 },
  { name: 'Wynberg Station & Interchange', type: 'intermodal', lng: 18.468, lat: -34.004 },
  { name: 'Retreat Station & Interchange', type: 'intermodal', lng: 18.4735, lat: -34.056 },
  { name: 'Bellville Interchange', type: 'intermodal', lng: 18.628, lat: -33.899 },
  { name: 'Table View MyCiTi Station', type: 'myciti', lng: 18.498, lat: -33.824 },
  { name: 'Century City Station', type: 'intermodal', lng: 18.513, lat: -33.892 },
];

export function useTransitCatchment(
  center?: { lat: number; lng: number } | null
): TransitCatchmentResult {
  return useMemo(() => {
    if (!center || typeof center.lat !== 'number' || typeof center.lng !== 'number') {
      return {
        accessibilityScore: 0,
        tier: 'Limited Transit Access',
        closestStation: null,
        stationsWithin800m: [],
        isTodEligible: false,
      };
    }

    if (isNullIsland([center.lng, center.lat]) || !isValidLngLat([center.lng, center.lat])) {
      return {
        accessibilityScore: 0,
        tier: 'Limited Transit Access',
        closestStation: null,
        stationsWithin800m: [],
        isTodEligible: false,
      };
    }

    const parcelPt = point([center.lng, center.lat]);

    // Calculate distance to all anchors
    const calculated: TransitStation[] = CAPE_TOWN_TRANSIT_ANCHORS.map((anchor, idx) => {
      const stationPt = point([anchor.lng, anchor.lat]);
      const distKm = distance(parcelPt, stationPt, { units: 'kilometers' });
      const distM = Math.round(distKm * 1000);
      // Average walking speed ≈ 4.8 km/h or 80 metres/minute
      const walkMin = Math.round(distM / 80);

      return {
        id: `station-${idx}`,
        name: anchor.name,
        type: anchor.type,
        distanceMeters: distM,
        walkingMinutes: walkMin,
      };
    }).sort((a, b) => a.distanceMeters - b.distanceMeters);

    const closest = calculated[0] || null;
    const stationsWithin800m = calculated.filter((s) => s.distanceMeters <= 800);

    // Score computation: 100 max, decays with distance
    let score = 20; // baseline municipal coverage
    if (closest) {
      if (closest.distanceMeters <= 400) score = 95;
      else if (closest.distanceMeters <= 800) score = 80;
      else if (closest.distanceMeters <= 1200) score = 65;
      else if (closest.distanceMeters <= 2000) score = 45;
      else score = Math.max(10, Math.round(100 - closest.distanceMeters / 100));
    }

    // Boost score if multiple stations within 800m
    if (stationsWithin800m.length > 1) {
      score = Math.min(100, score + stationsWithin800m.length * 5);
    }

    let tier: 'High Transit Access' | 'Moderate Transit Access' | 'Limited Transit Access' =
      'Limited Transit Access';
    if (score >= 75) tier = 'High Transit Access';
    else if (score >= 50) tier = 'Moderate Transit Access';

    // TOD (PT1/PT2) incentive eligibility: within 800m of railway or BRT trunk
    const isTodEligible = closest !== null && closest.distanceMeters <= 800;

    return {
      accessibilityScore: score,
      tier,
      closestStation: closest,
      stationsWithin800m,
      isTodEligible,
    };
  }, [center]);
}
