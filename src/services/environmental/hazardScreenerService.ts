/**
 * ============================================================
 * FILE: src/services/environmental/hazardScreenerService.ts
 * PURPOSE:
 *   Pure parcel-scoped headline hazard screening helper for the public
 *   /hazard-screener route. Combines flood, Cape Flats shallow water-table,
 *   coastal exposure, and statutory hard-blocker counts strictly from
 *   riskService.ts and StatutoryHardBlockerService.ts while keeping full
 *   statutory notices and hotspot telemetry gated to Tier 2 dossiers.
 *
 * RESPONSIBILITIES:
 *   - Evaluate flood and Cape Flats water-table headline bands via
 *     evaluateFloodAndWaterTableRisk (preserving provincial screening notices)
 *   - Estimate indicative Cape Town coastline proximity bands for metro parcels
 *     and score parcel risk via calculatePropertyRisk
 *   - Compute active statutory hard-blocker and conditional gate counts via
 *     StatutoryHardBlockerService.evaluate
 *   - Map guest NASA FIRMS preview states into fail-closed UI copy with zero
 *     fabricated fire-safe or clear claims
 *
 * ARCHITECTURE ROLE:
 *   Client-safe domain adapter consumed by src/pages/HazardScreenerPage.tsx.
 *
 * AI AGENT NOTES:
 *   - Never import or call ClimateResilienceService.ts.
 *   - Never fabricate urban catchment data for provincial parcels outside CoCT.
 *   - Never surface raw section symbols in user-facing copy.
 * ============================================================
 */

import {
  calculatePropertyRisk,
  evaluateFloodAndWaterTableRisk,
  type FloodAndWaterTableRiskResult,
} from '../riskService';
import {
  StatutoryHardBlockerService,
  type AssessmentVerdict,
} from '../permitwise/StatutoryHardBlockerService';
import { haversineKilometersLngLat } from '../../utils/haversine';
import type { ConfidenceBand, RiskBand } from '../../types/risk';
import type { EnvironmentalRiskPreviewResult } from '../../types/environmentalRisk';

export interface HazardScreeningInput {
  sg26Code?: string | null;
  erfNumber?: string | null;
  suburb?: string | null;
  address?: string | null;
  coordinates?: [number, number] | null;
  municipality?: string | null;
  district?: string | null;
  isProvincialFarm?: boolean;
  elevationM?: number | null;
  floodHazardArea?: boolean | null;
}

export interface CoastalExposureHeadline {
  band: RiskBand | 'Unverified';
  label: string;
  distanceBandLabel: string;
  distanceToCoastMeters: number | null;
}

export interface FloodWaterTableHeadline {
  floodRiskTier: FloodAndWaterTableRiskResult['floodRiskTier'];
  waterTableDepthEstimate: FloodAndWaterTableRiskResult['waterTableDepthEstimate'];
  catchmentName: string;
  isLowLyingCatchment: boolean;
  isFloodHazardArea: boolean;
  isProvincialScreening: boolean;
  catchmentJurisdiction: FloodAndWaterTableRiskResult['catchmentJurisdiction'];
  hasWaterTableAlert: boolean;
  hasStatutoryWarning: boolean;
  provincialNotice: string | null;
}

export interface StatutoryBlockerHeadline {
  fatalBlockersCount: number;
  conditionalGatesCount: number;
  activeBlockersCount: number;
  verdict: AssessmentVerdict;
}

export interface HazardScreeningResult {
  floodAndWaterTable: FloodWaterTableHeadline;
  coastalExposure: CoastalExposureHeadline;
  propertyRisk: {
    totalScore: number;
    band: RiskBand;
    confidenceBand: ConfidenceBand;
  };
  statutoryBlockers: StatutoryBlockerHeadline;
}

export type WildfirePreviewStatus =
  | 'idle'
  | 'loading'
  | 'ready'
  | 'unavailable'
  | 'rate_limited'
  | 'no_coordinates';

export interface WildfirePreviewPresentation {
  tone: 'error' | 'warning' | 'success' | 'neutral';
  tierLabel: string;
  headline: string;
  detail: string;
  wuiNote: string;
  attribution: string | null;
  isFailClosed: boolean;
}

/**
 * Representative Cape Town coastline reference coordinates ([lng, lat]) spanning
 * Table Bay, Atlantic Seaboard, Cape Peninsula, and False Bay for indicative
 * guest coastal-band screening.
 */
const CAPE_TOWN_COASTLINE_REFERENCE_POINTS: ReadonlyArray<[number, number]> = [
  [18.4631, -33.7972], // Bloubergstrand
  [18.4872, -33.8688], // Milnerton Lagoon
  [18.4241, -33.9059], // Granger Bay / Waterfront
  [18.3826, -33.9168], // Sea Point Promenade
  [18.3775, -33.9401], // Clifton
  [18.3776, -33.9511], // Camps Bay
  [18.3489, -34.0488], // Hout Bay Beach
  [18.3274, -34.1419], // Kommetjie
  [18.4351, -34.1927], // Simon's Town
  [18.4342, -34.1369], // Fish Hoek
  [18.4706, -34.1088], // Muizenberg
  [18.5629, -34.0846], // Strandfontein
  [18.8266, -34.1157], // Strand
  [18.8673, -34.1645], // Gordon's Bay
];

function isValidScreenCoordinates(coords?: [number, number] | null): coords is [number, number] {
  if (!Array.isArray(coords) || coords.length !== 2) return false;
  const [lng, lat] = coords;
  if (typeof lng !== 'number' || typeof lat !== 'number') return false;
  if (!Number.isFinite(lng) || !Number.isFinite(lat)) return false;
  if (lng === 0 && lat === 0) return false;
  return lng >= -180 && lng <= 180 && lat >= -90 && lat <= 90;
}

export function estimateCapeTownCoastalDistanceMeters(
  coordinates?: [number, number] | null,
  isProvincial = false,
): number | null {
  if (isProvincial || !isValidScreenCoordinates(coordinates)) {
    return null;
  }

  let minKm = Number.POSITIVE_INFINITY;
  for (const point of CAPE_TOWN_COASTLINE_REFERENCE_POINTS) {
    const distanceKm = haversineKilometersLngLat(coordinates, point);
    if (distanceKm < minKm) {
      minKm = distanceKm;
    }
  }

  if (!Number.isFinite(minKm)) return null;
  return Math.round(minKm * 1000);
}

export function classifyCoastalExposureBand(
  distanceToCoastMeters: number | null,
  isProvincial: boolean,
): CoastalExposureHeadline {
  if (isProvincial) {
    return {
      band: 'Unverified',
      label: 'Provincial screening required',
      distanceBandLabel: 'Outside City of Cape Town metro coastal model',
      distanceToCoastMeters: null,
    };
  }

  if (distanceToCoastMeters === null) {
    return {
      band: 'Unverified',
      label: 'Unmeasured without coordinates',
      distanceBandLabel: 'Select an address or look up an Erf to estimate coastal proximity',
      distanceToCoastMeters: null,
    };
  }

  if (distanceToCoastMeters < 100) {
    return {
      band: 'Critical',
      label: 'High coastal exposure (< 100 m)',
      distanceBandLabel: 'Within 100 m indicative coastal setback zone',
      distanceToCoastMeters,
    };
  }

  if (distanceToCoastMeters < 500) {
    return {
      band: 'Moderate',
      label: 'Moderate coastal exposure (100 m - 500 m)',
      distanceBandLabel: 'Within 500 m indicative coastal buffer',
      distanceToCoastMeters,
    };
  }

  return {
    band: 'Low',
    label: 'Inland parcel (> 500 m)',
    distanceBandLabel: 'More than 500 m from reference coastline',
    distanceToCoastMeters,
  };
}

export function screenParcelHazards(input: HazardScreeningInput): HazardScreeningResult {
  const locationLabel = [input.suburb, input.address].filter(Boolean).join(', ') || null;
  const floodResult = evaluateFloodAndWaterTableRisk(
    locationLabel,
    input.elevationM ?? null,
    input.floodHazardArea ?? null,
    input.coordinates ?? null,
    {
      isProvincialFarm: Boolean(input.isProvincialFarm),
      municipality: input.municipality ?? null,
      district: input.district ?? null,
    },
  );

  const distanceToCoastMeters = estimateCapeTownCoastalDistanceMeters(
    input.coordinates ?? null,
    floodResult.isProvincialScreening,
  );
  const coastalExposure = classifyCoastalExposureBand(
    distanceToCoastMeters,
    floodResult.isProvincialScreening,
  );

  const propertyRiskResult = calculatePropertyRisk(
    floodResult.isFloodHazardArea,
    distanceToCoastMeters,
    null,
    [],
  );

  const parcelIdentifier =
    (input.sg26Code || '').trim() ||
    (input.erfNumber ? `ERF-${input.erfNumber.trim()}` : 'PUBLIC-PREVIEW-PARCEL');

  const blockerAssessment = StatutoryHardBlockerService.evaluate(parcelIdentifier, {
    isCoastalHazardZone: distanceToCoastMeters !== null && distanceToCoastMeters < 100,
    isCoastalSetbackZone:
      distanceToCoastMeters !== null &&
      distanceToCoastMeters >= 100 &&
      distanceToCoastMeters < 500,
    isFloodLineHazard: floodResult.isFloodHazardArea,
    evidenceProvenance: 'USER_SUPPLIED_UNVERIFIED',
  });

  return {
    floodAndWaterTable: {
      floodRiskTier: floodResult.floodRiskTier,
      waterTableDepthEstimate: floodResult.waterTableDepthEstimate,
      catchmentName: floodResult.catchmentName,
      isLowLyingCatchment: floodResult.isLowLyingCatchment,
      isFloodHazardArea: floodResult.isFloodHazardArea,
      isProvincialScreening: floodResult.isProvincialScreening,
      catchmentJurisdiction: floodResult.catchmentJurisdiction,
      hasWaterTableAlert: floodResult.hasWaterTableAlert,
      hasStatutoryWarning: floodResult.hasStatutoryWarning,
      provincialNotice: floodResult.isProvincialScreening ? floodResult.statutoryWarning : null,
    },
    coastalExposure,
    propertyRisk: {
      totalScore: propertyRiskResult.totalScore,
      band: propertyRiskResult.band,
      confidenceBand: propertyRiskResult.confidenceBand,
    },
    statutoryBlockers: {
      fatalBlockersCount: blockerAssessment.fatalBlockersCount,
      conditionalGatesCount: blockerAssessment.conditionalGatesCount,
      activeBlockersCount:
        blockerAssessment.fatalBlockersCount + blockerAssessment.conditionalGatesCount,
      verdict: blockerAssessment.verdict,
    },
  };
}

export function formatWildfirePreviewPresentation(
  preview: EnvironmentalRiskPreviewResult | null,
  status: WildfirePreviewStatus,
): WildfirePreviewPresentation {
  if (status === 'rate_limited') {
    return {
      tone: 'warning',
      tierLabel: 'RATE LIMITED',
      headline: 'Guest preview rate limit reached',
      detail:
        'Too many live NASA FIRMS preview requests from this connection. Wait a few minutes before retrying, or unlock the full Tier 2 dossier.',
      wuiNote: 'Wildland-Urban Interface boundary distance is gated to the full parcel dossier.',
      attribution: null,
      isFailClosed: true,
    };
  }

  if (status === 'no_coordinates') {
    return {
      tone: 'neutral',
      tierLabel: 'COORDINATES REQUIRED',
      headline: 'Resolve parcel coordinates for live wildfire screening',
      detail:
        'Select a Cape Town street address or run an Erf lookup to query live NASA FIRMS detections. No fire-free status is inferred without coordinates.',
      wuiNote: 'Wildland-Urban Interface boundary distance is not measured in this preview.',
      attribution: null,
      isFailClosed: true,
    };
  }

  if (status === 'loading') {
    return {
      tone: 'neutral',
      tierLabel: 'CHECKING',
      headline: 'Querying live NASA FIRMS satellite feed',
      detail: 'Retrieving bounded headline wildfire band for this parcel.',
      wuiNote: 'Wildland-Urban Interface boundary status pending.',
      attribution: null,
      isFailClosed: false,
    };
  }

  if (
    status === 'unavailable' ||
    !preview ||
    preview.dataAvailability === 'unavailable' ||
    preview.riskTier === 'UNAVAILABLE'
  ) {
    const reasonText =
      preview?.unavailableReason === 'timeout'
        ? 'The live NASA FIRMS satellite feed timed out.'
        : 'Live NASA FIRMS wildfire data is temporarily unavailable.';
    return {
      tone: 'neutral',
      tierLabel: 'UNAVAILABLE',
      headline: 'Data currently unavailable',
      detail: `${reasonText} No fire-free status was inferred; retry shortly or inspect the full Tier 2 dossier.`,
      wuiNote: 'Wildland-Urban Interface boundary distance: unmeasured.',
      attribution: preview?.provenance?.attribution ?? 'NASA FIRMS (Tier 1)',
      isFailClosed: true,
    };
  }

  const wuiNote =
    preview.wuiBoundaryStatus === 'available'
      ? 'Wildland-Urban Interface boundary data available in full Tier 2 dossier.'
      : 'Wildland-Urban Interface boundary distance is not measured in the free preview.';
  const attribution = `${preview.provenance.source} (${preview.provenance.evidenceTier}) — ${preview.provenance.attribution}`;

  switch (preview.riskTier) {
    case 'EXTREME':
    case 'HIGH':
      return {
        tone: 'error',
        tierLabel: preview.riskTier,
        headline: 'Elevated wildfire exposure',
        detail:
          'Recent satellite thermal detections indicate elevated wildfire proximity. Exact distances, hotspot coordinates, and 5-year history are available in the Tier 2 dossier.',
        wuiNote,
        attribution,
        isFailClosed: false,
      };
    case 'MODERATE':
      return {
        tone: 'warning',
        tierLabel: 'MODERATE',
        headline: 'Buffer proximity',
        detail:
          'Satellite screening indicates moderate regional wildfire proximity. Unlock the Tier 2 dossier for exact hotspot telemetry and 5-year fire counts.',
        wuiNote,
        attribution,
        isFailClosed: false,
      };
    case 'LOW':
      return {
        tone: 'success',
        tierLabel: 'LOW',
        headline: 'No active mapped incidents',
        detail:
          'No active satellite detections triggered elevated proximity in the latest window. This is not a fire-safe guarantee; seasonal Cape Peninsula fynbos fire risk still applies.',
        wuiNote,
        attribution,
        isFailClosed: false,
      };
  }
}
