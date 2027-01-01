/**
 * ============================================================
 * FILE: src/services/planning/TrafficImpactService.ts
 * PURPOSE:
 *   Deterministic COTO TMH 17 peak-hour trip generation and COTO TMH 16 /
 *   City of Cape Town Traffic Impact Statement (TIS) and Traffic Impact
 *   Assessment (TIA) threshold screening engine, including DMS Item 140
 *   (carriageway crossing) and DMS Item 141 (loading bay) prerequisite flags.
 *
 * RESPONSIBILITIES:
 *   - Compute AM, PM, and Saturday peak-hour vehicle trips across residential,
 *     office, retail, restaurant, hotel, PBSA, and industrial land uses using
 *     standardized South African TMH 17 rates and directional splits.
 *   - Apply conservative, transparent mixed-use internal capture adjustments
 *     when complementary land uses are combined on the same site.
 *   - Classify proposals into TMH 16 / CoCT screening tiers:
 *       NONE_OR_SITE_ACCESS (< 50 peak-hour trips)
 *       TIS_REQUIRED (50 to 149 peak-hour trips)
 *       TIA_REQUIRED (>= 150 peak-hour trips)
 *   - Flag DMS Item 140 (site access / carriageway crossings) and DMS Item 141
 *     (off-street loading bays) prerequisites with verified statutory citations.
 *
 * ARCHITECTURE ROLE:
 *   Pure-TypeScript domain engine shared by transportImpactRoutes.ts,
 *   TransportImpactWorkbench.tsx, and sealed PDF brief generation.
 *
 * KEY ELEMENTS:
 *   - TMH17_TRIP_RATES
 *   - TrafficImpactService.evaluateTrafficImpact()
 *   - classifyTmh16Tier()
 *
 * DEPENDENCIES:
 *   - ../permitwise/statutoryCitationRegistry
 *   - ../dossierStatutoryConstants
 *
 * DATA FLOW:
 *   Input:  Mixed-use land-use list + optional arterial frontage flag
 *   Output: TrafficImpactResult with AM/PM/Sat trips, TMH 16 tier, and DMS flags
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Initial implementation for TMH 16/17 transport workbench.
 * ============================================================
 */

import {
  getStatutoryCitation,
  type StatutoryCitationEntry,
  type StatutoryCitationKey,
} from '../permitwise/statutoryCitationRegistry';
import { TRANSPORT_IMPACT_STATUTORY_DISCLAIMER } from '../dossierStatutoryConstants';

export type TransportLandUseType =
  | 'residential'
  | 'office'
  | 'retail'
  | 'restaurant'
  | 'hotel'
  | 'pbsa'
  | 'industrial';

export type TransportQuantityUnit = 'units' | 'sqm_gla' | 'rooms' | 'beds';

export interface TransportLandUseInput {
  useType: TransportLandUseType;
  /** Units for residential, m2 GLA for office/retail/restaurant/industrial, rooms for hotel, beds for PBSA. */
  quantity: number;
  label?: string;
}

export interface PeakRateSpec {
  /** Trips per unit (or per 100 m2 GLA when unit === 'sqm_gla'). */
  rate: number;
  /** Inbound directional share (0..1). Outbound share is 1 - inboundSplit. */
  inboundSplit: number;
}

export interface Tmh17LandUseRateProfile {
  useType: TransportLandUseType;
  displayName: string;
  unit: TransportQuantityUnit;
  unitLabel: string;
  /** Divisor applied to quantity before multiplying by trip rate (1 for per-unit, 100 for per-100m2 GLA). */
  rateBasisDivisor: 1 | 100;
  captureGroup: 'RESIDENTIAL_LODGING' | 'COMMERCIAL_DESTINATION' | 'INDUSTRIAL';
  tmh17Code: string;
  am: PeakRateSpec;
  pm: PeakRateSpec;
  saturday: PeakRateSpec;
}

export const TMH17_TRIP_RATES: Readonly<Record<TransportLandUseType, Tmh17LandUseRateProfile>> =
  Object.freeze({
    residential: {
      useType: 'residential',
      displayName: 'Residential (Apartments / Townhouses)',
      unit: 'units',
      unitLabel: 'dwelling units',
      rateBasisDivisor: 1,
      captureGroup: 'RESIDENTIAL_LODGING',
      tmh17Code: 'TMH 17 Code 220/230',
      am: { rate: 0.65, inboundSplit: 0.25 },
      pm: { rate: 0.70, inboundSplit: 0.70 },
      saturday: { rate: 0.55, inboundSplit: 0.50 },
    },
    office: {
      useType: 'office',
      displayName: 'General Office',
      unit: 'sqm_gla',
      unitLabel: 'm² GLA',
      rateBasisDivisor: 100,
      captureGroup: 'COMMERCIAL_DESTINATION',
      tmh17Code: 'TMH 17 Code 710',
      am: { rate: 2.10, inboundSplit: 0.85 },
      pm: { rate: 2.10, inboundSplit: 0.15 },
      saturday: { rate: 0.45, inboundSplit: 0.55 },
    },
    retail: {
      useType: 'retail',
      displayName: 'Retail / Neighbourhood Shopping',
      unit: 'sqm_gla',
      unitLabel: 'm² GLA',
      rateBasisDivisor: 100,
      captureGroup: 'COMMERCIAL_DESTINATION',
      tmh17Code: 'TMH 17 Code 820',
      am: { rate: 2.20, inboundSplit: 0.60 },
      pm: { rate: 5.80, inboundSplit: 0.50 },
      saturday: { rate: 7.20, inboundSplit: 0.52 },
    },
    restaurant: {
      useType: 'restaurant',
      displayName: 'Restaurant / Food & Beverage',
      unit: 'sqm_gla',
      unitLabel: 'm² GLA',
      rateBasisDivisor: 100,
      captureGroup: 'COMMERCIAL_DESTINATION',
      tmh17Code: 'TMH 17 Code 931',
      am: { rate: 0.80, inboundSplit: 0.55 },
      pm: { rate: 6.50, inboundSplit: 0.65 },
      saturday: { rate: 7.50, inboundSplit: 0.60 },
    },
    hotel: {
      useType: 'hotel',
      displayName: 'Hotel / Hospitality',
      unit: 'rooms',
      unitLabel: 'guest rooms',
      rateBasisDivisor: 1,
      captureGroup: 'RESIDENTIAL_LODGING',
      tmh17Code: 'TMH 17 Code 310',
      am: { rate: 0.55, inboundSplit: 0.40 },
      pm: { rate: 0.60, inboundSplit: 0.55 },
      saturday: { rate: 0.65, inboundSplit: 0.52 },
    },
    pbsa: {
      useType: 'pbsa',
      displayName: 'Student Accommodation (PBSA)',
      unit: 'beds',
      unitLabel: 'student beds',
      rateBasisDivisor: 1,
      captureGroup: 'RESIDENTIAL_LODGING',
      tmh17Code: 'TMH 17 Student Housing',
      am: { rate: 0.25, inboundSplit: 0.30 },
      pm: { rate: 0.30, inboundSplit: 0.65 },
      saturday: { rate: 0.22, inboundSplit: 0.50 },
    },
    industrial: {
      useType: 'industrial',
      displayName: 'Light Industrial / Warehousing',
      unit: 'sqm_gla',
      unitLabel: 'm² GLA',
      rateBasisDivisor: 100,
      captureGroup: 'INDUSTRIAL',
      tmh17Code: 'TMH 17 Code 110/150',
      am: { rate: 0.85, inboundSplit: 0.80 },
      pm: { rate: 0.85, inboundSplit: 0.20 },
      saturday: { rate: 0.25, inboundSplit: 0.50 },
    },
  });

export const TMH16_TIS_THRESHOLD_TRIPS = 50;
export const TMH16_TIA_THRESHOLD_TRIPS = 150;
export const MAX_INTERNAL_CAPTURE_PCT = 15;

export type Tmh16ScreeningTier = 'NONE_OR_SITE_ACCESS' | 'TIS_REQUIRED' | 'TIA_REQUIRED';
export type PeakPeriodKey = 'AM' | 'PM' | 'SATURDAY';

export interface PeakPeriodSummary {
  period: PeakPeriodKey;
  unadjustedTotal: number;
  internalCapturePct: number;
  internalCaptureTrips: number;
  netTotal: number;
  inbound: number;
  outbound: number;
}

export interface LandUseTripBreakdown {
  useType: TransportLandUseType;
  displayName: string;
  quantity: number;
  unitLabel: string;
  tmh17Code: string;
  amTrips: number;
  amInbound: number;
  amOutbound: number;
  pmTrips: number;
  pmInbound: number;
  pmOutbound: number;
  saturdayTrips: number;
  saturdayInbound: number;
  saturdayOutbound: number;
}

export interface DmsTransportPrerequisiteFlag {
  id: 'DMS_ITEM_140' | 'DMS_ITEM_141';
  title: string;
  severity: 'HIGH' | 'STANDARD' | 'INFO';
  triggered: boolean;
  summary: string;
  estimatedLoadingBays?: number;
  citationKey: StatutoryCitationKey;
  citation: StatutoryCitationEntry;
}

export interface TrafficImpactOptions {
  /** Whether to apply conservative TMH 17 mixed-use internal capture (defaults to true). */
  enableInternalCapture?: boolean;
  /** Whether bounded road query identified an arterial/higher-order road fronting the parcel. */
  hasArterialFrontage?: boolean;
  /** Nearest arterial street or route name for DMS Item 140 context. */
  nearestArterialRoadName?: string | null;
}

export interface TrafficImpactResult {
  landUseBreakdown: LandUseTripBreakdown[];
  peaks: {
    am: PeakPeriodSummary;
    pm: PeakPeriodSummary;
    saturday: PeakPeriodSummary;
  };
  criticalPeakPeriod: PeakPeriodKey;
  criticalPeakTrips: number;
  screeningTier: Tmh16ScreeningTier;
  screeningTierLabel: string;
  screeningRationale: string;
  prerequisites: DmsTransportPrerequisiteFlag[];
  citations: {
    tmh16: StatutoryCitationEntry;
    tmh17: StatutoryCitationEntry;
    dmsItem140: StatutoryCitationEntry;
    dmsItem141: StatutoryCitationEntry;
  };
  statutoryDisclaimer: string;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/**
 * Classifies peak-hour trip generation into COTO TMH 16 & City of Cape Town
 * screening tiers:
 * - < 50 peak trips: NONE_OR_SITE_ACCESS
 * - 50 to 149 peak trips: TIS_REQUIRED
 * - >= 150 peak trips: TIA_REQUIRED
 */
export function classifyTmh16Tier(peakTrips: number): Tmh16ScreeningTier {
  const safe = Number.isFinite(peakTrips) ? Math.max(0, peakTrips) : 0;
  if (safe >= TMH16_TIA_THRESHOLD_TRIPS) {
    return 'TIA_REQUIRED';
  }
  if (safe >= TMH16_TIS_THRESHOLD_TRIPS) {
    return 'TIS_REQUIRED';
  }
  return 'NONE_OR_SITE_ACCESS';
}

function getTierLabel(tier: Tmh16ScreeningTier): string {
  switch (tier) {
    case 'TIA_REQUIRED':
      return 'Full Traffic Impact Assessment (TIA) Required';
    case 'TIS_REQUIRED':
      return 'Traffic Impact Statement (TIS / Site Traffic Assessment) Required';
    case 'NONE_OR_SITE_ACCESS':
      return 'Below TIS/TIA Threshold (Site Access & Circulation Review Only)';
  }
}

function computeInternalCapturePct(
  periodTripsByGroup: {
    RESIDENTIAL_LODGING: number;
    COMMERCIAL_DESTINATION: number;
    INDUSTRIAL: number;
  },
  distinctActiveUses: number,
  enableInternalCapture: boolean,
): number {
  if (!enableInternalCapture || distinctActiveUses < 2) {
    return 0;
  }
  const resTrips = periodTripsByGroup.RESIDENTIAL_LODGING;
  const comTrips = periodTripsByGroup.COMMERCIAL_DESTINATION;
  const total = resTrips + comTrips + periodTripsByGroup.INDUSTRIAL;
  if (total <= 0 || resTrips <= 0 || comTrips <= 0) {
    return 0;
  }
  // Conservative TMH 17 mixed-use balance factor: peaks at 15% when residential/lodging
  // and commercial/destination trips are evenly balanced (50/50).
  const balanceRatio = Math.min(resTrips, comTrips) / (resTrips + comTrips);
  const rawPct = balanceRatio * 2 * MAX_INTERNAL_CAPTURE_PCT;
  return round2(Math.min(MAX_INTERNAL_CAPTURE_PCT, Math.max(0, rawPct)));
}

function estimateLoadingBays(uses: ReadonlyArray<TransportLandUseInput>): number {
  let commercialIndustrialGla = 0;
  let hotelRooms = 0;

  for (const item of uses) {
    const qty = Number.isFinite(item.quantity) && item.quantity > 0 ? item.quantity : 0;
    if (
      item.useType === 'office' ||
      item.useType === 'retail' ||
      item.useType === 'restaurant' ||
      item.useType === 'industrial'
    ) {
      commercialIndustrialGla += qty;
    } else if (item.useType === 'hotel') {
      hotelRooms += qty;
    }
  }

  let bays = 0;
  if (commercialIndustrialGla >= 500) {
    bays += 1 + Math.floor(Math.max(0, commercialIndustrialGla - 2500) / 2500);
    if (commercialIndustrialGla > 2500 && (commercialIndustrialGla - 2500) % 2500 > 0) {
      bays += 1;
    }
  }
  if (hotelRooms >= 30 && bays === 0) {
    bays += 1;
  }
  return bays;
}

export class TrafficImpactService {
  /**
   * Evaluates deterministic TMH 17 peak-hour trip generation, TMH 16 screening
   * tier classification, and DMS Item 140/141 access & loading prerequisites.
   */
  public static evaluateTrafficImpact(
    landUses: ReadonlyArray<TransportLandUseInput>,
    options: TrafficImpactOptions = {},
  ): TrafficImpactResult {
    const enableInternalCapture = options.enableInternalCapture ?? true;

    // Aggregate duplicate use types deterministically while ignoring invalid/non-positive entries
    const aggregated = new Map<TransportLandUseType, number>();
    for (const item of landUses) {
      if (!(item.useType in TMH17_TRIP_RATES)) continue;
      const safeQty = Number.isFinite(item.quantity) && item.quantity > 0 ? item.quantity : 0;
      if (safeQty <= 0) continue;
      aggregated.set(item.useType, (aggregated.get(item.useType) ?? 0) + safeQty);
    }

    const breakdown: LandUseTripBreakdown[] = [];
    const periodGroups = {
      AM: { RESIDENTIAL_LODGING: 0, COMMERCIAL_DESTINATION: 0, INDUSTRIAL: 0 },
      PM: { RESIDENTIAL_LODGING: 0, COMMERCIAL_DESTINATION: 0, INDUSTRIAL: 0 },
      SATURDAY: { RESIDENTIAL_LODGING: 0, COMMERCIAL_DESTINATION: 0, INDUSTRIAL: 0 },
    };
    const rawTotals = {
      AM: { total: 0, inbound: 0, outbound: 0 },
      PM: { total: 0, inbound: 0, outbound: 0 },
      SATURDAY: { total: 0, inbound: 0, outbound: 0 },
    };

    for (const [useType, quantity] of aggregated.entries()) {
      const profile = TMH17_TRIP_RATES[useType];
      const factor = quantity / profile.rateBasisDivisor;

      const amTrips = round2(factor * profile.am.rate);
      const amInbound = round2(amTrips * profile.am.inboundSplit);
      const amOutbound = round2(amTrips - amInbound);

      const pmTrips = round2(factor * profile.pm.rate);
      const pmInbound = round2(pmTrips * profile.pm.inboundSplit);
      const pmOutbound = round2(pmTrips - pmInbound);

      const saturdayTrips = round2(factor * profile.saturday.rate);
      const saturdayInbound = round2(saturdayTrips * profile.saturday.inboundSplit);
      const saturdayOutbound = round2(saturdayTrips - saturdayInbound);

      breakdown.push({
        useType,
        displayName: profile.displayName,
        quantity: round2(quantity),
        unitLabel: profile.unitLabel,
        tmh17Code: profile.tmh17Code,
        amTrips,
        amInbound,
        amOutbound,
        pmTrips,
        pmInbound,
        pmOutbound,
        saturdayTrips,
        saturdayInbound,
        saturdayOutbound,
      });

      periodGroups.AM[profile.captureGroup] += amTrips;
      periodGroups.PM[profile.captureGroup] += pmTrips;
      periodGroups.SATURDAY[profile.captureGroup] += saturdayTrips;

      rawTotals.AM.total += amTrips;
      rawTotals.AM.inbound += amInbound;
      rawTotals.AM.outbound += amOutbound;

      rawTotals.PM.total += pmTrips;
      rawTotals.PM.inbound += pmInbound;
      rawTotals.PM.outbound += pmOutbound;

      rawTotals.SATURDAY.total += saturdayTrips;
      rawTotals.SATURDAY.inbound += saturdayInbound;
      rawTotals.SATURDAY.outbound += saturdayOutbound;
    }

    const distinctActiveUses = breakdown.length;

    const buildPeriodSummary = (period: PeakPeriodKey): PeakPeriodSummary => {
      const unadjustedTotal = round2(rawTotals[period].total);
      const capturePct = computeInternalCapturePct(
        periodGroups[period],
        distinctActiveUses,
        enableInternalCapture,
      );
      const captureFactor = 1 - capturePct / 100;
      const netTotal = round2(unadjustedTotal * captureFactor);
      const internalCaptureTrips = round2(unadjustedTotal - netTotal);
      const inbound = round2(rawTotals[period].inbound * captureFactor);
      const outbound = round2(netTotal - inbound);

      return {
        period,
        unadjustedTotal,
        internalCapturePct: capturePct,
        internalCaptureTrips,
        netTotal,
        inbound,
        outbound,
      };
    };

    const am = buildPeriodSummary('AM');
    const pm = buildPeriodSummary('PM');
    const saturday = buildPeriodSummary('SATURDAY');

    const periodList: PeakPeriodSummary[] = [am, pm, saturday];
    let critical = periodList[0];
    for (const p of periodList) {
      if (p.netTotal > critical.netTotal) {
        critical = p;
      }
    }

    const screeningTier = classifyTmh16Tier(critical.netTotal);
    const screeningTierLabel = getTierLabel(screeningTier);

    const screeningRationale =
      screeningTier === 'TIA_REQUIRED'
        ? `Critical ${critical.period} peak reaches ${critical.netTotal} net vehicle trips/hour (>= ${TMH16_TIA_THRESHOLD_TRIPS} trips/hr), triggering a full Traffic Impact Assessment (TIA) under COTO TMH 16.`
        : screeningTier === 'TIS_REQUIRED'
          ? `Critical ${critical.period} peak reaches ${critical.netTotal} net vehicle trips/hour (${TMH16_TIS_THRESHOLD_TRIPS}–${TMH16_TIA_THRESHOLD_TRIPS - 1} trips/hr), triggering a Traffic Impact Statement (TIS / Site Traffic Assessment) under COTO TMH 16.`
          : `Critical ${critical.period} peak is ${critical.netTotal} net vehicle trips/hour (< ${TMH16_TIS_THRESHOLD_TRIPS} trips/hr). Standard site access, parking layout, and carriageway crossing review applies.`;

    const tmh16Citation = getStatutoryCitation('TMH_16_TRAFFIC_IMPACT');
    const tmh17Citation = getStatutoryCitation('TMH_17_TRIP_DATA');
    const dmsItem140Citation = getStatutoryCitation('DMS_ITEM_140_SITE_ACCESS');
    const dmsItem141Citation = getStatutoryCitation('DMS_ITEM_141_LOADING_BAYS');

    const item140High = Boolean(options.hasArterialFrontage) || critical.netTotal >= TMH16_TIS_THRESHOLD_TRIPS;
    const item140Summary = options.hasArterialFrontage
      ? `Arterial/higher-order road frontage detected (${options.nearestArterialRoadName ?? 'Class 1–3 road'}). DMS Item 140 requires verifying carriageway crossing spacing, sight distances, and whether direct arterial access is restricted.`
      : `Verify carriageway crossing width (max 8.0m combined or per DMS Item 140 schedule), intersection spacing (>= 10m from street corner), and safe on-site turning circulation.`;

    const loadingBays = estimateLoadingBays(landUses);
    const item141Triggered = loadingBays > 0;
    const item141Summary = item141Triggered
      ? `Non-residential scale triggers an indicative minimum of ${loadingBays} off-street loading bay(s) under DMS Item 141. Confirm bay dimensions and service-vehicle swept paths with City Transport Development Control.`
      : `Proposal non-residential GLA is below standard DMS Item 141 loading-bay thresholds; confirm refuse and delivery access on the Site Development Plan.`;

    const prerequisites: DmsTransportPrerequisiteFlag[] = [
      {
        id: 'DMS_ITEM_140',
        title: 'Site Access & Carriageway Crossings (DMS Item 140)',
        severity: item140High ? 'HIGH' : 'STANDARD',
        triggered: true,
        summary: item140Summary,
        citationKey: 'DMS_ITEM_140_SITE_ACCESS',
        citation: dmsItem140Citation,
      },
      {
        id: 'DMS_ITEM_141',
        title: 'Off-Street Loading Bays (DMS Item 141)',
        severity: item141Triggered ? 'HIGH' : 'INFO',
        triggered: item141Triggered,
        summary: item141Summary,
        estimatedLoadingBays: loadingBays,
        citationKey: 'DMS_ITEM_141_LOADING_BAYS',
        citation: dmsItem141Citation,
      },
    ];

    return {
      landUseBreakdown: breakdown,
      peaks: { am, pm, saturday },
      criticalPeakPeriod: critical.period,
      criticalPeakTrips: critical.netTotal,
      screeningTier,
      screeningTierLabel,
      screeningRationale,
      prerequisites,
      citations: {
        tmh16: tmh16Citation,
        tmh17: tmh17Citation,
        dmsItem140: dmsItem140Citation,
        dmsItem141: dmsItem141Citation,
      },
      statutoryDisclaimer: TRANSPORT_IMPACT_STATUTORY_DISCLAIMER,
    };
  }
}
