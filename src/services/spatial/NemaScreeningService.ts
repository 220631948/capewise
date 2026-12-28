/**
 * ============================================================
 * FILE: src/services/spatial/NemaScreeningService.ts
 * PURPOSE:
 *   Deterministic NEMA Environmental Assessment Practitioner (EAP)
 *   multi-theme pre-screener, Listing Notice 1/2/3 activity checklist engine,
 *   competent-authority router, and specialist-study scoping synthesizer.
 *
 * RESPONSIBILITIES:
 *   - Evaluate all 5 statutory themes for a Western Cape coordinate or GeoJSON
 *     polygon: Biodiversity (WCBSP CBA/ESA), Freshwater (32m watercourse & 500m
 *     WULA wetland buffers), Coastal (EnvironmentalHazardService), Heritage
 *     (HeritageService + NHRA Section 34/38), and Aquifer vulnerability.
 *   - Enforce EPSG:4326 [lng, lat] bounds and Null Island [0, 0] rejection via
 *     src/utils/coordinateGuards.ts, returning UNKNOWN_COVERAGE without throwing.
 *   - Enforce COCT_COMMERCIAL_CLEARANCE_APPROVED fail-closed gate so restricted
 *     commercial CoCT ODP layers are excluded when clearance is false while
 *     open Western Cape provincial and user-uploaded GIS layers still evaluate.
 *   - Compute deterministic NEMA Listing Notice 1 (GN R.983), Listing Notice 2
 *     (GN R.984), and Listing Notice 3 (GN R.985 Western Cape) triggers, process
 *     route (SCOPING_AND_EIA, BASIC_ASSESSMENT, PRE_APPLICATION_CONSULTATION),
 *     competent authorities (DEA&DP, DFFE, HWC, DWS, CoCT E&HM), and specialist
 *     studies.
 *
 * ARCHITECTURE ROLE:
 *   Pure deterministic domain service (zero LLM calls, modular @turf/* only)
 *   consumed by /app/environmental (EnvironmentalPage) and ParcelPlanningTab
 *   (NemaScreeningSummaryCard).
 * ============================================================
 */

import area from '@turf/area';
import booleanIntersects from '@turf/boolean-intersects';
import booleanPointInPolygon from '@turf/boolean-point-in-polygon';
import buffer from '@turf/buffer';
import centroid from '@turf/centroid';
import { lineString, point, polygon } from '@turf/helpers';
import pointToLineDistance from '@turf/point-to-line-distance';
import pointToPolygonDistance from '@turf/point-to-polygon-distance';
import type { Feature, FeatureCollection, LineString, MultiPolygon, Polygon } from 'geojson';
import { COCT_COMMERCIAL_CLEARANCE_APPROVED } from '@/config/complianceFlags';
import {
  WCG_AQUIFER_VULNERABILITY_ZONES,
  WCG_FRESHWATER_SEED_LAYERS,
  WCG_WCBSP_SEED_LAYERS,
} from '@/data/westernCapeEnvironmentalLayers';
import {
  HeritageService,
  type HeritageStatusResult,
} from '@/services/planning/HeritageService';
import { EnvironmentalHazardService } from '@/services/spatial/EnvironmentalHazardService';
import type {
  CommercialClearanceGateStatus,
  CompetentAuthorityRouting,
  NemaChecklistInputs,
  NemaProcessRoute,
  NemaScreeningParcelContext,
  NemaScreeningResult,
  NemaSensitivityRating,
  NemaThemeEvaluation,
  NemaThemeKey,
  NemaThemeVerdict,
  NemaUserOverlayInput,
  SpecialistStudyRecommendation,
  TriggeredNemaActivity,
} from '@/types/nemaScreening';
import { NEMA_STATUTORY_DISCLAIMERS } from '@/types/nemaScreening';
import {
  NULL_ISLAND_EPSILON_1E4,
  extractValidLngLat,
  isValidLngLat,
} from '@/utils/coordinateGuards';

export interface NemaScreeningOptions {
  parcelId?: string;
  erfNumber?: string;
  suburb?: string;
  extentM2?: number | null;
  parcelProvenance?: 'live-cadastre' | 'DEMO_FIXTURE_CADASTRE' | 'user-uploaded-gis';
  coordinates?: [number, number] | { lat: number; lng: number } | null;
  footprintGeometry?: Feature<Polygon | MultiPolygon> | null;
  checklistOverrides?: Partial<NemaChecklistInputs>;
  userOverlays?: NemaUserOverlayInput[];
  liveProvincialWcbsp?: FeatureCollection | null;
  liveProvincialFreshwater?: FeatureCollection | null;
  liveProvincialAquifer?: FeatureCollection | null;
  heritageAssessmentOverride?: HeritageStatusResult | null;
  /** Defaults to compile-time COCT_COMMERCIAL_CLEARANCE_APPROVED flag. */
  coctCommercialClearanceApproved?: boolean;
  /** Optional explicit request to include restricted commercial CoCT ODP layers. */
  requestCommercialCoctLayers?: boolean;
}

const RESTRICTED_COCT_COMMERCIAL_LAYER_IDS = [
  'coct_biodiversity_network',
  'coct_odp_hydrology_commercial',
];

const WATERCOURSE_BUFFER_M = 32;
const WETLAND_WULA_BUFFER_M = 500;
const BIODIVERSITY_PROXIMITY_M = 100;
const AQUIFER_PROXIMITY_M = 250;

function extractPolygonRings(geom: Polygon | MultiPolygon): [number, number][][] {
  if (geom.type === 'Polygon') {
    return geom.coordinates as [number, number][][];
  }
  return (geom.coordinates as [number, number][][][]).flat();
}

function validatePolygonGeometry(
  feature: Feature<Polygon | MultiPolygon> | null | undefined
): boolean {
  if (!feature || !feature.geometry) return false;
  if (feature.geometry.type !== 'Polygon' && feature.geometry.type !== 'MultiPolygon') {
    return false;
  }
  const rings = extractPolygonRings(feature.geometry);
  if (rings.length === 0) return false;
  let totalVertices = 0;
  for (const ring of rings) {
    if (!Array.isArray(ring) || ring.length < 4) return false;
    for (const coord of ring) {
      if (!Array.isArray(coord) || coord.length < 2) return false;
      if (!isValidLngLat(coord[0], coord[1], NULL_ISLAND_EPSILON_1E4)) {
        return false;
      }
      totalVertices += 1;
    }
  }
  return totalVertices >= 4;
}

function deriveCentroidCoords(
  coordsInput: [number, number] | { lat: number; lng: number } | null | undefined,
  footprint: Feature<Polygon | MultiPolygon> | null | undefined
): [number, number] | null {
  if (footprint && validatePolygonGeometry(footprint)) {
    try {
      const c = centroid(footprint);
      const raw = c.geometry.coordinates;
      if (isValidLngLat(raw[0], raw[1], NULL_ISLAND_EPSILON_1E4)) {
        return [raw[0], raw[1]];
      }
    } catch {
      // fall through
    }
  }
  return extractValidLngLat(coordsInput, NULL_ISLAND_EPSILON_1E4);
}

function computeDistanceToPolygonMeters(
  targetCoords: [number, number],
  footprint: Feature<Polygon | MultiPolygon> | null,
  zonePoly: Feature<Polygon>
): { intersects: boolean; distanceMeters: number } {
  if (footprint) {
    if (booleanIntersects(footprint, zonePoly)) {
      return { intersects: true, distanceMeters: 0 };
    }
    let minDist = Infinity;
    for (const ring of extractPolygonRings(footprint.geometry)) {
      for (const coord of ring) {
        const d = pointToPolygonDistance(point(coord), zonePoly, { units: 'meters' });
        if (d < minDist) minDist = d;
      }
    }
    for (const ring of zonePoly.geometry.coordinates) {
      for (const coord of ring) {
        const d = pointToPolygonDistance(point(coord), footprint, { units: 'meters' });
        if (d < minDist) minDist = d;
      }
    }
    return {
      intersects: minDist <= 0,
      distanceMeters: Number.isFinite(minDist) ? Math.max(0, Math.round(minDist)) : 9999,
    };
  }

  const evalPt = point(targetCoords);
  if (booleanPointInPolygon(evalPt, zonePoly)) {
    return { intersects: true, distanceMeters: 0 };
  }
  const d = pointToPolygonDistance(evalPt, zonePoly, { units: 'meters' });
  return {
    intersects: d <= 0,
    distanceMeters: Number.isFinite(d) ? Math.max(0, Math.round(d)) : 9999,
  };
}

function computeDistanceToLineMeters(
  targetCoords: [number, number],
  footprint: Feature<Polygon | MultiPolygon> | null,
  lineFeat: Feature<LineString>
): { intersects: boolean; distanceMeters: number } {
  if (footprint) {
    if (booleanIntersects(footprint, lineFeat)) {
      return { intersects: true, distanceMeters: 0 };
    }
    let minDist = Infinity;
    for (const ring of extractPolygonRings(footprint.geometry)) {
      for (const coord of ring) {
        const d = pointToLineDistance(point(coord), lineFeat, { units: 'meters' });
        if (d < minDist) minDist = d;
      }
    }
    const buffered32 = buffer(lineFeat, WATERCOURSE_BUFFER_M, { units: 'meters' });
    if (buffered32 && booleanIntersects(footprint, buffered32)) {
      minDist = Math.min(minDist, WATERCOURSE_BUFFER_M);
    }
    return {
      intersects: minDist <= 0,
      distanceMeters: Number.isFinite(minDist) ? Math.max(0, Math.round(minDist)) : 9999,
    };
  }

  const evalPt = point(targetCoords);
  const d = pointToLineDistance(evalPt, lineFeat, { units: 'meters' });
  return {
    intersects: d <= 0,
    distanceMeters: Number.isFinite(d) ? Math.max(0, Math.round(d)) : 9999,
  };
}

function buildUnknownTheme(
  theme: NemaThemeKey,
  label: string,
  evaluatedAt: string,
  commercialGateApplied: boolean
): NemaThemeEvaluation {
  return {
    theme,
    label,
    verdict: 'UNKNOWN_COVERAGE',
    sensitivityRating: 'Unknown',
    nearestDistanceMeters: null,
    matchedFeatures: [],
    summary: 'Screening skipped because valid EPSG:4326 parcel coordinates or footprint geometry were not supplied.',
    statutoryTriggerSummary: 'Provide valid Western Cape EPSG:4326 geometry before scoping statutory triggers.',
    disclaimer: NEMA_STATUTORY_DISCLAIMERS.UNKNOWN_COORDINATES,
    provenance: {
      datasetId: 'unavailable',
      datasetTitle: 'No valid coordinates supplied',
      sourcePortal: 'CapeWise Deterministic Screener',
      sourceKind: 'unavailable',
      retrievedAt: evaluatedAt,
      commercialGateApplied,
    },
  };
}

function isWithinCoctMetroBounds(coords: [number, number]): boolean {
  const [lng, lat] = coords;
  return lng >= 18.25 && lng <= 19.05 && lat >= -34.40 && lat <= -33.45;
}

export function deriveDefaultChecklistInputs(
  themes: Record<NemaThemeKey, NemaThemeEvaluation>,
  parcel: NemaScreeningParcelContext,
  overrides?: Partial<NemaChecklistInputs>
): NemaChecklistInputs {
  const computedAreaM2 =
    parcel.extentM2 !== null && Number.isFinite(parcel.extentM2) && parcel.extentM2 > 0
      ? Math.round(parcel.extentM2)
      : parcel.footprintGeometry
        ? Math.round(area(parcel.footprintGeometry))
        : 0;

  const within100mHwm =
    themes.coastal.verdict === 'INTERSECTS' || themes.coastal.verdict === 'BUFFER_PROXIMITY';
  const within32mWatercourse =
    themes.freshwater.verdict === 'INTERSECTS' ||
    (themes.freshwater.nearestDistanceMeters !== null &&
      themes.freshwater.nearestDistanceMeters <= WATERCOURSE_BUFFER_M);
  const within500mWetland =
    themes.freshwater.verdict === 'INTERSECTS' ||
    themes.freshwater.verdict === 'BUFFER_PROXIMITY';
  const inCba =
    themes.biodiversity.verdict === 'INTERSECTS' ||
    themes.biodiversity.verdict === 'BUFFER_PROXIMITY';

  const isMetro = parcel.coordinates ? isWithinCoctMetroBounds(parcel.coordinates) : false;

  return {
    parcelExtentM2: overrides?.parcelExtentM2 ?? computedAreaM2,
    indigenousVegetationClearanceHa: overrides?.indigenousVegetationClearanceHa ?? 0,
    linearInfrastructureKm: overrides?.linearInfrastructureKm ?? 0,
    within100mHighWaterMark: overrides?.within100mHighWaterMark ?? within100mHwm,
    within32mWatercourse: overrides?.within32mWatercourse ?? within32mWatercourse,
    within500mWetland: overrides?.within500mWetland ?? within500mWetland,
    inCriticalBiodiversityArea: overrides?.inCriticalBiodiversityArea ?? inCba,
    structureAgeYears: overrides?.structureAgeYears ?? null,
    isCrossBoundaryOrNationalPriority: overrides?.isCrossBoundaryOrNationalPriority ?? false,
    involvesCoastalReclamationOrBulkDredging:
      overrides?.involvesCoastalReclamationOrBulkDredging ?? false,
    isWithinCityOfCapeTownMetro: overrides?.isWithinCityOfCapeTownMetro ?? isMetro,
  };
}

export function evaluateNemaChecklist(
  themes: Record<NemaThemeKey, NemaThemeEvaluation>,
  inputs: NemaChecklistInputs
): {
  processRoute: NemaProcessRoute;
  processRouteLabel: string;
  processRouteRationale: string;
  triggeredActivities: TriggeredNemaActivity[];
  specialistStudies: SpecialistStudyRecommendation[];
} {
  const triggered: TriggeredNemaActivity[] = [];
  const defaultCa = inputs.isCrossBoundaryOrNationalPriority ? 'DFFE' : 'WC_DEADP';

  // Listing Notice 2 (GN R.984) — Full Scoping & EIA triggers
  if (inputs.indigenousVegetationClearanceHa >= 20) {
    triggered.push({
      id: 'ln2-act15-clearance-20ha',
      listingNotice: 'LN2',
      governmentNotice: 'GN R.984 (Listing Notice 2)',
      activityNumber: 'Activity 15',
      title: 'Clearance of 20 hectares or more of indigenous vegetation',
      processImplication: 'SCOPING_AND_EIA',
      triggerReason: `Proposed indigenous vegetation clearance (${inputs.indigenousVegetationClearanceHa} ha) meets or exceeds the 20 ha Listing Notice 2 threshold.`,
      authorityCode: defaultCa,
    });
  }

  if (inputs.involvesCoastalReclamationOrBulkDredging) {
    triggered.push({
      id: 'ln2-act14-coastal-reclamation',
      listingNotice: 'LN2',
      governmentNotice: 'GN R.984 (Listing Notice 2)',
      activityNumber: 'Activity 14 / 26',
      title: 'Coastal reclamation, bulk dredging, or major marine infrastructure',
      processImplication: 'SCOPING_AND_EIA',
      triggerReason: 'Proposed development involves coastal reclamation or bulk marine/estuarine dredging.',
      authorityCode: 'DFFE',
    });
  }

  if (inputs.linearInfrastructureKm >= 15) {
    triggered.push({
      id: 'ln2-act27-linear-infrastructure',
      listingNotice: 'LN2',
      governmentNotice: 'GN R.984 (Listing Notice 2)',
      activityNumber: 'Activity 27',
      title: 'Major linear transport or bulk pipeline corridor (>= 15 km)',
      processImplication: 'SCOPING_AND_EIA',
      triggerReason: `Linear infrastructure length (${inputs.linearInfrastructureKm} km) triggers full Scoping & EIA review.`,
      authorityCode: defaultCa,
    });
  }

  // Listing Notice 1 (GN R.983) — Basic Assessment triggers
  if (
    inputs.indigenousVegetationClearanceHa >= 1 &&
    inputs.indigenousVegetationClearanceHa < 20
  ) {
    triggered.push({
      id: 'ln1-act27-clearance-1ha',
      listingNotice: 'LN1',
      governmentNotice: 'GN R.983 (Listing Notice 1)',
      activityNumber: 'Activity 27',
      title: 'Clearance of 1 hectare or more, but less than 20 hectares, of indigenous vegetation',
      processImplication: 'BASIC_ASSESSMENT',
      triggerReason: `Proposed indigenous vegetation clearance (${inputs.indigenousVegetationClearanceHa} ha) falls within the 1 ha to <20 ha Basic Assessment band.`,
      authorityCode: defaultCa,
    });
  }

  if (inputs.within32mWatercourse) {
    triggered.push({
      id: 'ln1-act12-19-watercourse-32m',
      listingNotice: 'LN1',
      governmentNotice: 'GN R.983 (Listing Notice 1)',
      activityNumber: 'Activity 12 & 19',
      title: 'Development or infilling/excavation within 32m of a watercourse',
      processImplication: 'BASIC_ASSESSMENT',
      triggerReason: 'Parcel or proposed footprint intersects or lies within the 32m statutory watercourse buffer.',
      authorityCode: defaultCa,
    });
  }

  if (inputs.within100mHighWaterMark) {
    triggered.push({
      id: 'ln1-act17-18-19a-coastal-100m',
      listingNotice: 'LN1',
      governmentNotice: 'GN R.983 (Listing Notice 1)',
      activityNumber: 'Activity 17, 18 & 19A',
      title: 'Development or earthworks within 100m inland of the High-Water Mark',
      processImplication: 'BASIC_ASSESSMENT',
      triggerReason: 'Parcel intersects a coastal setback line or lies within the 100m NEM:ICMA High-Water Mark buffer.',
      authorityCode: defaultCa,
    });
  }

  if (inputs.linearInfrastructureKm >= 1 && inputs.linearInfrastructureKm < 15) {
    triggered.push({
      id: 'ln1-act9-10-24-linear-1km',
      listingNotice: 'LN1',
      governmentNotice: 'GN R.983 (Listing Notice 1)',
      activityNumber: 'Activity 9 / 10 / 24',
      title: 'Bulk water, stormwater, or road infrastructure (>= 1 km)',
      processImplication: 'BASIC_ASSESSMENT',
      triggerReason: `Proposed linear infrastructure length (${inputs.linearInfrastructureKm} km) triggers Listing Notice 1 Basic Assessment.`,
      authorityCode: defaultCa,
    });
  }

  // Listing Notice 3 (GN R.985 Western Cape) — Geographically specific triggers
  if (
    inputs.inCriticalBiodiversityArea &&
    (inputs.indigenousVegetationClearanceHa >= 0.03 || inputs.parcelExtentM2 >= 300)
  ) {
    triggered.push({
      id: 'ln3-act12-wc-cba-300m2',
      listingNotice: 'LN3',
      governmentNotice: 'GN R.985 (Listing Notice 3 — Western Cape)',
      activityNumber: 'Activity 12',
      title: 'Clearance of >= 300 m2 of indigenous vegetation in Western Cape CBA / critically endangered ecosystem',
      processImplication: 'BASIC_ASSESSMENT',
      triggerReason: 'Site intersects or adjoins a mapped WCBSP Critical Biodiversity Area / ESA in the Western Cape.',
      authorityCode: defaultCa,
    });
  }

  if (inputs.within100mHighWaterMark && inputs.inCriticalBiodiversityArea) {
    triggered.push({
      id: 'ln3-act14-wc-coastal-sensitive',
      listingNotice: 'LN3',
      governmentNotice: 'GN R.985 (Listing Notice 3 — Western Cape)',
      activityNumber: 'Activity 14',
      title: 'Development in a Western Cape coastal sensitive or estuarine functional zone',
      processImplication: 'BASIC_ASSESSMENT',
      triggerReason: 'Combined coastal proximity and Western Cape biodiversity sensitivity triggers Listing Notice 3 review.',
      authorityCode: defaultCa,
    });
  }

  // NWA Section 21(c) & (i) WULA trigger
  if (inputs.within500mWetland || inputs.within32mWatercourse) {
    triggered.push({
      id: 'nwa-sec21ci-wula',
      listingNotice: 'NWA',
      governmentNotice: 'National Water Act (Act 36 of 1998)',
      activityNumber: 'Section 21(c) & 21(i)',
      title: 'Water Use Licence Application (WULA) / General Authorisation within 500m of a wetland or 32m of a watercourse',
      processImplication: 'BASIC_ASSESSMENT',
      triggerReason: 'Freshwater screening flags proximity within 500m of a mapped wetland or 32m of a watercourse.',
      authorityCode: 'DWS',
    });
  }

  // NHRA Section 34 & Section 38 triggers
  if (inputs.parcelExtentM2 > 5000) {
    triggered.push({
      id: 'nhra-sec38-nid-5000m2',
      listingNotice: 'NHRA',
      governmentNotice: 'National Heritage Resources Act (Act 25 of 1999)',
      activityNumber: 'Section 38(1)(c)',
      title: 'Notice of Intent to Develop (NID) for site development exceeding 5,000 m2',
      processImplication: 'BASIC_ASSESSMENT',
      triggerReason: `Parcel extent (${inputs.parcelExtentM2.toLocaleString()} m2) exceeds the 5,000 m2 NHRA Section 38(1)(c) NID threshold.`,
      authorityCode: 'HWC',
    });
  }

  if (inputs.structureAgeYears !== null && inputs.structureAgeYears >= 60) {
    triggered.push({
      id: 'nhra-sec34-60yr',
      listingNotice: 'NHRA',
      governmentNotice: 'National Heritage Resources Act (Act 25 of 1999)',
      activityNumber: 'Section 34',
      title: 'Heritage Western Cape Alteration / Demolition Permit (structure >= 60 years)',
      processImplication: 'BASIC_ASSESSMENT',
      triggerReason: `Reported structure age (${inputs.structureAgeYears} years) triggers mandatory Section 34 heritage protection.`,
      authorityCode: 'HWC',
    });
  }

  // Determine overall NEMA process route
  const hasLn2 = triggered.some((a) => a.listingNotice === 'LN2');
  const hasLn1OrLn3 = triggered.some((a) => a.listingNotice === 'LN1' || a.listingNotice === 'LN3');

  let processRoute: NemaProcessRoute = 'PRE_APPLICATION_CONSULTATION';
  let processRouteLabel = 'Pre-Application Consultation & Site Verification';
  let processRouteRationale =
    'No Listing Notice 1, 2, or 3 numerical threshold is directly exceeded based on current inputs. Confirm site-level sensitivity via a DFFE Screening Tool report and DEA&DP pre-application consultation; never assume the site is environmentally clear.';

  if (hasLn2) {
    processRoute = 'SCOPING_AND_EIA';
    processRouteLabel = 'Full Scoping & Environmental Impact Assessment (S&EIR)';
    processRouteRationale =
      'One or more NEMA Listing Notice 2 (GN R.984) thresholds are triggered, requiring a full two-phase Scoping and Environmental Impact Reporting process under the EIA Regulations, 2014 (as amended).';
  } else if (hasLn1OrLn3) {
    processRoute = 'BASIC_ASSESSMENT';
    processRouteLabel = 'NEMA Basic Assessment (BA) Process';
    processRouteRationale =
      'One or more NEMA Listing Notice 1 (GN R.983) or Listing Notice 3 (GN R.985 Western Cape) thresholds are triggered without exceeding Listing Notice 2 thresholds, routing the application to a Basic Assessment process.';
  }

  // Derive required specialist studies
  const specialistStudies: SpecialistStudyRecommendation[] = [];

  if (
    themes.biodiversity.verdict === 'INTERSECTS' ||
    themes.biodiversity.verdict === 'BUFFER_PROXIMITY' ||
    inputs.indigenousVegetationClearanceHa > 0 ||
    inputs.inCriticalBiodiversityArea
  ) {
    specialistStudies.push({
      id: 'study-terrestrial-biodiversity',
      discipline: 'Terrestrial Biodiversity & Botanical Impact Assessment',
      priority: 'Mandatory',
      linkedThemes: ['biodiversity'],
      linkedActivities: triggered
        .filter((a) => a.id.includes('clearance') || a.id.includes('cba'))
        .map((a) => `${a.listingNotice} ${a.activityNumber}`),
      scopeSummary:
        'Ground-truth WCBSP CBA/ESA status, map remnant indigenous vegetation, and apply DFFE Terrestrial Biodiversity Protocol.',
    });
  }

  if (
    themes.freshwater.verdict === 'INTERSECTS' ||
    themes.freshwater.verdict === 'BUFFER_PROXIMITY' ||
    inputs.within32mWatercourse ||
    inputs.within500mWetland
  ) {
    specialistStudies.push({
      id: 'study-freshwater-wetland',
      discipline: 'Freshwater Ecology & Wetland Delineation Assessment',
      priority: 'Mandatory',
      linkedThemes: ['freshwater'],
      linkedActivities: triggered
        .filter((a) => a.id.includes('watercourse') || a.id.includes('wula'))
        .map((a) => `${a.listingNotice} ${a.activityNumber}`),
      scopeSummary:
        'Delineate 32m watercourse and 500m wetland regulated areas, complete DWS Risk Assessment Matrix, and support Section 21(c)/(i) WULA.',
    });
  }

  if (
    themes.coastal.verdict === 'INTERSECTS' ||
    themes.coastal.verdict === 'BUFFER_PROXIMITY' ||
    inputs.within100mHighWaterMark ||
    inputs.involvesCoastalReclamationOrBulkDredging
  ) {
    specialistStudies.push({
      id: 'study-coastal-engineering',
      discipline: 'Coastal Processes, Floodline & Setback Vulnerability Assessment',
      priority: 'Mandatory',
      linkedThemes: ['coastal'],
      linkedActivities: triggered
        .filter((a) => a.id.includes('coastal'))
        .map((a) => `${a.listingNotice} ${a.activityNumber}`),
      scopeSummary:
        'Verify 1:100 year floodlines, 25/100-year coastal risk lines, and NEM:ICMA 100m High-Water Mark setback compliance.',
    });
  }

  if (
    themes.heritage.verdict === 'INTERSECTS' ||
    themes.heritage.verdict === 'BUFFER_PROXIMITY' ||
    inputs.parcelExtentM2 > 5000 ||
    (inputs.structureAgeYears !== null && inputs.structureAgeYears >= 60)
  ) {
    specialistStudies.push({
      id: 'study-heritage-nid',
      discipline: 'Heritage Impact Assessment (HIA) / Notice of Intent to Develop (NID)',
      priority: 'Mandatory',
      linkedThemes: ['heritage'],
      linkedActivities: triggered
        .filter((a) => a.listingNotice === 'NHRA')
        .map((a) => `${a.listingNotice} ${a.activityNumber}`),
      scopeSummary:
        'Compile NHRA Section 38 NID or Section 34 permit motivation for Heritage Western Cape and HPOZ review.',
    });
  }

  if (
    themes.aquifer.verdict === 'INTERSECTS' ||
    themes.aquifer.verdict === 'BUFFER_PROXIMITY' ||
    themes.aquifer.sensitivityRating === 'Very High' ||
    themes.aquifer.sensitivityRating === 'High'
  ) {
    specialistStudies.push({
      id: 'study-geohydrology',
      discipline: 'Geohydrological & Aquifer Protection Assessment',
      priority: themes.aquifer.sensitivityRating === 'Very High' ? 'Mandatory' : 'Recommended',
      linkedThemes: ['aquifer'],
      linkedActivities: ['NWA Section 21 Groundwater Protection'],
      scopeSummary:
        'Assess Cape Flats / Table Mountain Group aquifer recharge impacts, dewatering risks, and stormwater infiltration quality.',
    });
  }

  if (specialistStudies.length === 0) {
    specialistStudies.push({
      id: 'study-site-sensitivity-verification',
      discipline: 'EAP Site Sensitivity Verification Report (SSVR)',
      priority: 'Recommended',
      linkedThemes: ['biodiversity', 'freshwater', 'coastal', 'heritage', 'aquifer'],
      linkedActivities: ['DFFE Screening Tool Protocol'],
      scopeSummary:
        'Mandatory ground-truthing report confirming or disputing national DFFE Screening Tool theme ratings before lodgement.',
    });
  }

  return {
    processRoute,
    processRouteLabel,
    processRouteRationale,
    triggeredActivities: triggered,
    specialistStudies,
  };
}

export function routeCompetentAuthorities(
  themes: Record<NemaThemeKey, NemaThemeEvaluation>,
  triggeredActivities: TriggeredNemaActivity[],
  inputs: NemaChecklistInputs
): CompetentAuthorityRouting[] {
  const authorities: CompetentAuthorityRouting[] = [];

  // 1. Western Cape DEA&DP — default provincial CA
  authorities.push({
    code: 'WC_DEADP',
    name: 'Western Cape Department of Environmental Affairs & Development Planning (DEA&DP)',
    role: 'Competent Authority',
    statute: 'NEMA (Act 107 of 1998) — Provincial Competent Authority',
    reason: inputs.isCrossBoundaryOrNationalPriority
      ? 'Provincial environmental commenting and co-ordination authority alongside national DFFE.'
      : 'Default provincial Competent Authority for NEMA Basic Assessment and Scoping & EIA applications in the Western Cape.',
    mandatory: true,
  });

  // 2. DFFE — national priority, cross-boundary, or coastal reclamation/dredging
  if (
    inputs.isCrossBoundaryOrNationalPriority ||
    inputs.involvesCoastalReclamationOrBulkDredging ||
    triggeredActivities.some((a) => a.authorityCode === 'DFFE')
  ) {
    authorities.push({
      code: 'DFFE',
      name: 'Department of Forestry, Fisheries and the Environment (DFFE)',
      role: 'Competent Authority',
      statute: 'NEMA Section 24C — National Competent Authority',
      reason:
        'Triggered by national priority/cross-boundary scope or marine/coastal reclamation activities requiring national DFFE adjudication.',
      mandatory: true,
    });
  }

  // 3. Heritage Western Cape (HWC) — NHRA Section 34 / 38 or HPOZ
  if (
    themes.heritage.verdict === 'INTERSECTS' ||
    themes.heritage.verdict === 'BUFFER_PROXIMITY' ||
    inputs.parcelExtentM2 > 5000 ||
    (inputs.structureAgeYears !== null && inputs.structureAgeYears >= 60)
  ) {
    authorities.push({
      code: 'HWC',
      name: 'Heritage Western Cape (HWC)',
      role: 'Heritage Authority',
      statute: 'National Heritage Resources Act (Act 25 of 1999) Section 34 & Section 38',
      reason:
        'Required for NHRA Section 38 Notice of Intent to Develop (>5,000 m2), Section 34 60-year structure permits, or HPOZ heritage precinct comment.',
      mandatory: true,
    });
  }

  // 4. Department of Water and Sanitation (DWS) — NWA Section 21 WULA / Aquifer
  if (
    inputs.within500mWetland ||
    inputs.within32mWatercourse ||
    themes.freshwater.verdict === 'INTERSECTS' ||
    themes.freshwater.verdict === 'BUFFER_PROXIMITY' ||
    themes.aquifer.verdict === 'INTERSECTS'
  ) {
    authorities.push({
      code: 'DWS',
      name: 'Department of Water and Sanitation (DWS) — Breede-Olifants CMA',
      role: 'Water Use Authority',
      statute: 'National Water Act (Act 36 of 1998) Section 21(c) & 21(i)',
      reason:
        'Required for Water Use Licence Application (WULA) or General Authorisation within 500m of a wetland, 32m of a watercourse, or high-vulnerability aquifer.',
      mandatory: true,
    });
  }

  // 5. City of Cape Town E&HM — municipal HPOZ or coastal by-law comment
  if (
    inputs.isWithinCityOfCapeTownMetro &&
    (themes.heritage.verdict === 'INTERSECTS' ||
      themes.heritage.verdict === 'BUFFER_PROXIMITY' ||
      themes.coastal.verdict === 'INTERSECTS' ||
      themes.coastal.verdict === 'BUFFER_PROXIMITY' ||
      inputs.within100mHighWaterMark)
  ) {
    authorities.push({
      code: 'COCT_EHM',
      name: 'City of Cape Town Environmental & Heritage Management (E&HM)',
      role: 'Commenting Authority',
      statute: 'CoCT Municipal Planning By-Law (HPOZ) & Coastal Management By-Law 2020',
      reason:
        'Municipal commenting and consent authority for City of Cape Town HPOZ overlays, coastal risk setback lines, and metropolitan biodiversity corridors.',
      mandatory: true,
    });
  }

  return authorities;
}

export class NemaScreeningService {
  private readonly hazardService: EnvironmentalHazardService;

  constructor(hazardService: EnvironmentalHazardService = new EnvironmentalHazardService()) {
    this.hazardService = hazardService;
  }

  public evaluate(options: NemaScreeningOptions): NemaScreeningResult {
    const evaluatedAt = new Date().toISOString();
    const commercialApproved =
      options.coctCommercialClearanceApproved ?? COCT_COMMERCIAL_CLEARANCE_APPROVED;

    const commercialClearanceGate: CommercialClearanceGateStatus = commercialApproved
      ? {
          approved: true,
          status: 'APPROVED',
          excludedLayerIds: [],
          notice: 'Commercial City of Cape Town ODP clearance flag is approved.',
        }
      : {
          approved: false,
          status: 'FAIL_CLOSED',
          excludedLayerIds: [...RESTRICTED_COCT_COMMERCIAL_LAYER_IDS],
          notice: NEMA_STATUTORY_DISCLAIMERS.COMMERCIAL_GATE_FAIL_CLOSED,
        };

    const validFootprint =
      options.footprintGeometry && validatePolygonGeometry(options.footprintGeometry)
        ? options.footprintGeometry
        : null;
    const validCoords = deriveCentroidCoords(options.coordinates, validFootprint);

    const parcel: NemaScreeningParcelContext = {
      parcelId: options.parcelId?.trim() || 'custom-footprint',
      erfNumber: options.erfNumber?.trim() || 'Custom Footprint',
      suburb: options.suburb?.trim() || 'Western Cape',
      extentM2:
        options.extentM2 !== undefined && options.extentM2 !== null && Number.isFinite(options.extentM2)
          ? options.extentM2
          : validFootprint
            ? Math.round(area(validFootprint))
            : null,
      coordinates: validCoords,
      parcelProvenance:
        options.parcelProvenance ?? (validFootprint ? 'user-uploaded-gis' : 'DEMO_FIXTURE_CADASTRE'),
      footprintGeometry: validFootprint,
    };

    if (!validCoords) {
      const unknownThemes: Record<NemaThemeKey, NemaThemeEvaluation> = {
        biodiversity: buildUnknownTheme('biodiversity', 'Biodiversity (WCBSP)', evaluatedAt, !commercialApproved),
        freshwater: buildUnknownTheme('freshwater', 'Freshwater & Wetlands', evaluatedAt, !commercialApproved),
        coastal: buildUnknownTheme('coastal', 'Coastal & Floodlines', evaluatedAt, !commercialApproved),
        heritage: buildUnknownTheme('heritage', 'Heritage (NHRA)', evaluatedAt, !commercialApproved),
        aquifer: buildUnknownTheme('aquifer', 'Aquifer Vulnerability', evaluatedAt, !commercialApproved),
      };
      const checklistInputs = deriveDefaultChecklistInputs(
        unknownThemes,
        parcel,
        options.checklistOverrides
      );
      const checklistOutcome = evaluateNemaChecklist(unknownThemes, checklistInputs);
      const competentAuthorities = routeCompetentAuthorities(
        unknownThemes,
        checklistOutcome.triggeredActivities,
        checklistInputs
      );
      return {
        evaluatedAt,
        parcel,
        coordinatesValid: false,
        themes: unknownThemes,
        themeList: Object.values(unknownThemes),
        checklistInputs,
        ...checklistOutcome,
        competentAuthorities,
        commercialClearanceGate,
        statutoryDisclaimer: NEMA_STATUTORY_DISCLAIMERS.MASTER_SAFE_HARBOR,
      };
    }

    const userOverlays = options.userOverlays ?? [];

    const biodiversity = this.evaluateBiodiversityTheme(
      validCoords,
      validFootprint,
      evaluatedAt,
      !commercialApproved,
      options.liveProvincialWcbsp ?? null,
      userOverlays.filter((o) => o.theme === 'biodiversity')
    );

    const freshwater = this.evaluateFreshwaterTheme(
      validCoords,
      validFootprint,
      evaluatedAt,
      !commercialApproved,
      options.liveProvincialFreshwater ?? null,
      userOverlays.filter((o) => o.theme === 'freshwater')
    );

    const coastal = this.evaluateCoastalTheme(
      validCoords,
      validFootprint,
      evaluatedAt,
      !commercialApproved
    );

    const heritage = this.evaluateHeritageTheme(
      validCoords,
      parcel.extentM2,
      options.checklistOverrides?.structureAgeYears ?? null,
      evaluatedAt,
      !commercialApproved,
      options.heritageAssessmentOverride ?? null
    );

    const aquifer = this.evaluateAquiferTheme(
      validCoords,
      validFootprint,
      evaluatedAt,
      !commercialApproved,
      options.liveProvincialAquifer ?? null,
      userOverlays.filter((o) => o.theme === 'aquifer')
    );

    const themes: Record<NemaThemeKey, NemaThemeEvaluation> = {
      biodiversity,
      freshwater,
      coastal,
      heritage,
      aquifer,
    };

    const checklistInputs = deriveDefaultChecklistInputs(
      themes,
      parcel,
      options.checklistOverrides
    );
    const checklistOutcome = evaluateNemaChecklist(themes, checklistInputs);
    const competentAuthorities = routeCompetentAuthorities(
      themes,
      checklistOutcome.triggeredActivities,
      checklistInputs
    );

    return {
      evaluatedAt,
      parcel,
      coordinatesValid: true,
      themes,
      themeList: [biodiversity, freshwater, coastal, heritage, aquifer],
      checklistInputs,
      ...checklistOutcome,
      competentAuthorities,
      commercialClearanceGate,
      statutoryDisclaimer: NEMA_STATUTORY_DISCLAIMERS.MASTER_SAFE_HARBOR,
    };
  }

  private evaluateBiodiversityTheme(
    coords: [number, number],
    footprint: Feature<Polygon | MultiPolygon> | null,
    evaluatedAt: string,
    commercialGateApplied: boolean,
    liveProvincial: FeatureCollection | null,
    userOverlays: NemaUserOverlayInput[]
  ): NemaThemeEvaluation {
    const matched: string[] = [];
    let verdict: NemaThemeVerdict = 'NO_MAPPED_INTERSECTION';
    let sensitivityRating: NemaSensitivityRating = 'Low';
    let minDist = Infinity;
    let usedUserOverlay = false;

    const candidateFeatures: Array<{ poly: Feature<Polygon>; label: string; rating: NemaSensitivityRating; isUser: boolean }> = [];

    const sourceFc = liveProvincial && liveProvincial.features.length > 0 ? liveProvincial : WCG_WCBSP_SEED_LAYERS;
    for (const f of sourceFc.features) {
      if (f.geometry?.type === 'Polygon') {
        const props = (f.properties ?? {}) as Record<string, unknown>;
        const label = String(props.name || props.CBA_CAT || f.id || 'WCBSP Biodiversity Zone');
        const rawRating = String(props.sensitivityRating || props.SENSITIVITY || 'High');
        const rating: NemaSensitivityRating =
          rawRating === 'Very High' ? 'Very High' : rawRating === 'Medium' ? 'Medium' : 'High';
        candidateFeatures.push({
          poly: polygon(f.geometry.coordinates),
          label,
          rating,
          isUser: false,
        });
      }
    }

    for (const overlay of userOverlays) {
      for (const f of overlay.featureCollection.features) {
        if (f.geometry?.type === 'Polygon') {
          const props = (f.properties ?? {}) as Record<string, unknown>;
          const label = String(props.name || props.title || overlay.label || 'Uploaded Biodiversity Overlay');
          candidateFeatures.push({
            poly: polygon(f.geometry.coordinates),
            label,
            rating: 'Very High',
            isUser: true,
          });
        }
      }
    }

    for (const item of candidateFeatures) {
      const check = computeDistanceToPolygonMeters(coords, footprint, item.poly);
      if (check.distanceMeters < minDist) {
        minDist = check.distanceMeters;
      }
      if (check.intersects) {
        verdict = 'INTERSECTS';
        matched.push(item.label);
        if (item.isUser) usedUserOverlay = true;
        if (item.rating === 'Very High' || sensitivityRating !== 'Very High') {
          sensitivityRating = item.rating;
        }
      } else if (check.distanceMeters <= BIODIVERSITY_PROXIMITY_M && verdict !== 'INTERSECTS') {
        verdict = 'BUFFER_PROXIMITY';
        matched.push(`${item.label} (${check.distanceMeters}m)`);
        if (item.isUser) usedUserOverlay = true;
        if (sensitivityRating === 'Low') sensitivityRating = 'High';
      }
    }

    return {
      theme: 'biodiversity',
      label: 'Biodiversity (WCBSP CBA / ESA)',
      verdict,
      sensitivityRating,
      nearestDistanceMeters: Number.isFinite(minDist) ? minDist : null,
      matchedFeatures: matched,
      summary:
        verdict === 'INTERSECTS'
          ? `Intersects mapped biodiversity sensitivity zone: ${matched.join(', ')}.`
          : verdict === 'BUFFER_PROXIMITY'
            ? `Within ${BIODIVERSITY_PROXIMITY_M}m proximity of mapped WCBSP CBA/ESA corridor (${matched[0]}).`
            : 'No mapped WCBSP CBA/ESA intersection in queried open provincial dataset.',
      statutoryTriggerSummary:
        verdict === 'INTERSECTS' || verdict === 'BUFFER_PROXIMITY'
          ? 'NEMA Listing Notice 3 (GN R.985 Western Cape) Activity 12 (>=300 m2 clearance) & Terrestrial Biodiversity Protocol.'
          : 'Confirm absence of remnant indigenous vegetation via EAP Site Sensitivity Verification.',
      disclaimer: NEMA_STATUTORY_DISCLAIMERS.NO_MAPPED_INTERSECTION_BIODIVERSITY,
      provenance: {
        datasetId: usedUserOverlay ? 'user-uploaded-biodiversity+wcg-wcbsp-cba-esa' : 'wcg-wcbsp-cba-esa',
        datasetTitle: usedUserOverlay
          ? 'User GIS Overlay + Western Cape Biodiversity Spatial Plan (WCBSP)'
          : 'Western Cape Biodiversity Spatial Plan (WCBSP CBA & ESA)',
        sourcePortal: usedUserOverlay
          ? 'User GIS Upload + Western Cape Government'
          : 'Western Cape Government & CapeNature',
        sourceKind: usedUserOverlay ? 'user_uploaded_overlay' : 'open_provincial_wcg',
        retrievedAt: evaluatedAt,
        commercialGateApplied,
      },
    };
  }

  private evaluateFreshwaterTheme(
    coords: [number, number],
    footprint: Feature<Polygon | MultiPolygon> | null,
    evaluatedAt: string,
    commercialGateApplied: boolean,
    liveProvincial: FeatureCollection | null,
    userOverlays: NemaUserOverlayInput[]
  ): NemaThemeEvaluation {
    const matched: string[] = [];
    let verdict: NemaThemeVerdict = 'NO_MAPPED_INTERSECTION';
    let sensitivityRating: NemaSensitivityRating = 'Low';
    let minDist = Infinity;
    let usedUserOverlay = false;

    const featuresToCheck: Array<{ feat: Feature; label: string; kind: 'watercourse' | 'wetland'; isUser: boolean }> = [];

    const sourceFc = liveProvincial && liveProvincial.features.length > 0 ? liveProvincial : WCG_FRESHWATER_SEED_LAYERS;
    for (const f of sourceFc.features) {
      const props = (f.properties ?? {}) as Record<string, unknown>;
      const kind = props.kind === 'watercourse' || f.geometry?.type === 'LineString' ? 'watercourse' : 'wetland';
      const label = String(props.name || props.WETLAND_TYPE || f.id || 'NFEPA Freshwater Feature');
      featuresToCheck.push({ feat: f, label, kind, isUser: false });
    }

    for (const overlay of userOverlays) {
      for (const f of overlay.featureCollection.features) {
        const props = (f.properties ?? {}) as Record<string, unknown>;
        const kind = f.geometry?.type === 'LineString' ? 'watercourse' : 'wetland';
        const label = String(props.name || props.title || overlay.label || 'Uploaded Freshwater Overlay');
        featuresToCheck.push({ feat: f, label, kind, isUser: true });
      }
    }

    for (const item of featuresToCheck) {
      const geom = item.feat.geometry;
      if (!geom) continue;
      let check: { intersects: boolean; distanceMeters: number } | null = null;
      const thresholdM = item.kind === 'watercourse' ? WATERCOURSE_BUFFER_M : WETLAND_WULA_BUFFER_M;

      if (geom.type === 'Polygon') {
        check = computeDistanceToPolygonMeters(coords, footprint, polygon(geom.coordinates));
      } else if (geom.type === 'LineString') {
        check = computeDistanceToLineMeters(coords, footprint, lineString(geom.coordinates));
      }
      if (!check) continue;

      if (check.distanceMeters < minDist) {
        minDist = check.distanceMeters;
      }

      if (check.intersects) {
        verdict = 'INTERSECTS';
        sensitivityRating = 'Very High';
        matched.push(`${item.label} (direct intersection)`);
        if (item.isUser) usedUserOverlay = true;
      } else if (check.distanceMeters <= thresholdM) {
        if (verdict !== 'INTERSECTS') {
          verdict = 'BUFFER_PROXIMITY';
        }
        sensitivityRating = item.kind === 'wetland' ? 'Very High' : 'High';
        matched.push(`${item.label} (${check.distanceMeters}m <= ${thresholdM}m buffer)`);
        if (item.isUser) usedUserOverlay = true;
      }
    }

    return {
      theme: 'freshwater',
      label: 'Freshwater (32m Watercourse & 500m WULA)',
      verdict,
      sensitivityRating,
      nearestDistanceMeters: Number.isFinite(minDist) ? minDist : null,
      matchedFeatures: matched,
      summary:
        verdict === 'INTERSECTS'
          ? `Directly intersects mapped freshwater feature: ${matched.join(', ')}.`
          : verdict === 'BUFFER_PROXIMITY'
            ? `Within statutory freshwater regulated buffer (32m watercourse / 500m wetland): ${matched.join(', ')}.`
            : 'Outside mapped 32m watercourse and 500m NFEPA wetland buffers in queried open provincial dataset.',
      statutoryTriggerSummary:
        verdict === 'INTERSECTS' || verdict === 'BUFFER_PROXIMITY'
          ? 'NEMA LN1 Activity 12 & 19 (32m watercourse) and NWA Section 21(c) & 21(i) WULA (500m wetland regulated area).'
          : 'On-site freshwater delineation still required to rule out unmapped seasonal seeps or drainage lines.',
      disclaimer: NEMA_STATUTORY_DISCLAIMERS.NO_MAPPED_INTERSECTION_FRESHWATER,
      provenance: {
        datasetId: usedUserOverlay ? 'user-uploaded-freshwater+wcg-nfeps-wetlands' : 'wcg-nfeps-wetlands',
        datasetTitle: usedUserOverlay
          ? 'User GIS Overlay + Western Cape NFEPA Wetlands & Watercourses'
          : 'Western Cape NFEPA Wetlands & Watercourses',
        sourcePortal: usedUserOverlay
          ? 'User GIS Upload + Western Cape Government'
          : 'Western Cape Government (DEA&DP)',
        sourceKind: usedUserOverlay ? 'user_uploaded_overlay' : 'open_provincial_wcg',
        retrievedAt: evaluatedAt,
        commercialGateApplied,
      },
    };
  }

  private evaluateCoastalTheme(
    coords: [number, number],
    footprint: Feature<Polygon | MultiPolygon> | null,
    evaluatedAt: string,
    commercialGateApplied: boolean
  ): NemaThemeEvaluation {
    const hazardResult = footprint
      ? this.hazardService.evaluateParcelGeometry(footprint)
      : this.hazardService.evaluateCoordinate(coords);

    let verdict: NemaThemeVerdict = 'NO_MAPPED_INTERSECTION';
    let sensitivityRating: NemaSensitivityRating = 'Low';

    if (hazardResult.verdict === 'HAZARD_INTERSECTS') {
      verdict = 'INTERSECTS';
      sensitivityRating = 'Very High';
    } else if (hazardResult.verdict === 'BUFFER_PROXIMITY') {
      verdict = 'BUFFER_PROXIMITY';
      sensitivityRating = 'High';
    } else if (hazardResult.verdict === 'UNKNOWN') {
      verdict = 'UNKNOWN_COVERAGE';
      sensitivityRating = 'Unknown';
    }

    const matched = hazardResult.allHazards.map(
      (h) => `${h.watercourseOrReach} (${h.hazardType}${h.distanceMeters > 0 ? `, ${h.distanceMeters}m` : ''})`
    );

    return {
      theme: 'coastal',
      label: 'Coastal Setbacks & Floodlines',
      verdict,
      sensitivityRating,
      nearestDistanceMeters:
        hazardResult.nearestDistanceMeters >= 0 ? hazardResult.nearestDistanceMeters : null,
      matchedFeatures: matched,
      summary:
        verdict === 'INTERSECTS'
          ? `Intersects promulgated coastal/flood hazard zone: ${matched.join(', ')}.`
          : verdict === 'BUFFER_PROXIMITY'
            ? `Within 100m buffer of mapped coastal setback or floodline: ${matched.join(', ')}.`
            : 'No mapped 1:50/1:100 floodline, 25/100-yr coastal risk line, or 100m HWM intersection in baseline dataset.',
      statutoryTriggerSummary:
        verdict === 'INTERSECTS' || verdict === 'BUFFER_PROXIMITY'
          ? 'NEM:ICMA Section 15 (100m HWM), NEMA LN1 Activity 17/18/19A, NWA Section 144 floodlines, and CoCT Coastal By-Law 2020.'
          : 'Site-specific coastal and hydrological engineering sign-off still required.',
      disclaimer: hazardResult.statutoryNotice,
      provenance: {
        datasetId: 'coct-coastal-flood-promulgated+wcg-coastal-management-lines',
        datasetTitle: 'Promulgated Coastal Risk Lines, Floodlines & WCG Coastal Management Lines',
        sourcePortal: 'EnvironmentalHazardService (Promulgated Baseline)',
        sourceKind: 'promulgated_municipal_seed',
        retrievedAt: evaluatedAt,
        commercialGateApplied,
      },
    };
  }

  private evaluateHeritageTheme(
    coords: [number, number],
    extentM2: number | null,
    structureAgeYears: number | null,
    evaluatedAt: string,
    commercialGateApplied: boolean,
    override: HeritageStatusResult | null
  ): NemaThemeEvaluation {
    const assessment =
      override ??
      HeritageService.checkHeritageStatus(
        coords,
        structureAgeYears !== null ? { structureAgeYears, source: 'user-entered' } : undefined
      );

    const section38Triggered = extentM2 !== null && extentM2 > 5000;
    const section34Triggered = assessment.section34.section34Triggered;

    let verdict: NemaThemeVerdict = 'NO_MAPPED_INTERSECTION';
    let sensitivityRating: NemaSensitivityRating = 'Low';
    const matched: string[] = [];

    if (assessment.verdict === 'INSIDE_MAPPED_HPOZ') {
      verdict = 'INTERSECTS';
      sensitivityRating = 'Very High';
      if (assessment.zoneName) matched.push(`${assessment.zoneName} (HPOZ)`);
    } else if (assessment.verdict === 'WITHIN_50M_BUFFER') {
      verdict = 'BUFFER_PROXIMITY';
      sensitivityRating = 'High';
      if (assessment.zoneName) matched.push(`${assessment.zoneName} (within 50m HPOZ buffer)`);
    } else if (assessment.verdict === 'UNKNOWN_COVERAGE') {
      verdict = 'UNKNOWN_COVERAGE';
      sensitivityRating = 'Unknown';
    }

    if (section38Triggered) {
      if (verdict === 'NO_MAPPED_INTERSECTION') verdict = 'INTERSECTS';
      if (sensitivityRating === 'Low') sensitivityRating = 'High';
      matched.push(`NHRA Section 38 NID threshold (>5,000 m2: ${extentM2?.toLocaleString()} m2)`);
    }

    if (section34Triggered) {
      if (verdict === 'NO_MAPPED_INTERSECTION') verdict = 'INTERSECTS';
      sensitivityRating = 'Very High';
      matched.push(`NHRA Section 34 (structure >= 60 years)`);
    }

    return {
      theme: 'heritage',
      label: 'Heritage (HPOZ & NHRA Section 34/38)',
      verdict,
      sensitivityRating,
      nearestDistanceMeters: assessment.distanceMeters >= 0 ? assessment.distanceMeters : null,
      matchedFeatures: matched,
      summary:
        matched.length > 0
          ? `Heritage statutory triggers detected: ${matched.join('; ')}.`
          : 'Outside mapped HPOZ boundaries; NHRA Section 34 (60-year structure rule) still applies province-wide.',
      statutoryTriggerSummary:
        matched.length > 0
          ? 'Heritage Western Cape (HWC) NID / Section 34 permit and CoCT E&HM HPOZ review.'
          : 'Confirm structure age (>=60 years triggers NHRA Section 34) before alteration or demolition.',
      disclaimer: assessment.provenanceNote,
      provenance: {
        datasetId: assessment.datasetId,
        datasetTitle: 'Promulgated HPOZ Boundaries & NHRA Section 34/38 Rules',
        sourcePortal: assessment.dataSource ?? 'cct-hpoz-static-seed',
        sourceKind: 'promulgated_municipal_seed',
        retrievedAt: assessment.retrievedAt || evaluatedAt,
        commercialGateApplied,
      },
    };
  }

  private evaluateAquiferTheme(
    coords: [number, number],
    footprint: Feature<Polygon | MultiPolygon> | null,
    evaluatedAt: string,
    commercialGateApplied: boolean,
    liveProvincial: FeatureCollection | null,
    userOverlays: NemaUserOverlayInput[]
  ): NemaThemeEvaluation {
    const matched: string[] = [];
    let verdict: NemaThemeVerdict = 'NO_MAPPED_INTERSECTION';
    let sensitivityRating: NemaSensitivityRating = 'Low';
    let minDist = Infinity;
    let usedUserOverlay = false;

    const candidates: Array<{ poly: Feature<Polygon>; label: string; rating: NemaSensitivityRating; isUser: boolean }> = [];
    const sourceFc = liveProvincial && liveProvincial.features.length > 0 ? liveProvincial : WCG_AQUIFER_VULNERABILITY_ZONES;

    for (const f of sourceFc.features) {
      if (f.geometry?.type === 'Polygon') {
        const props = (f.properties ?? {}) as Record<string, unknown>;
        const label = String(props.name || props.AQUIFER_SYS || f.id || 'Provincial Aquifer Zone');
        const vuln = String(props.vulnerabilityClass || props.VULN_CLASS || 'High');
        const rating: NemaSensitivityRating =
          vuln === 'Very High'
            ? 'Very High'
            : vuln === 'High'
              ? 'High'
              : vuln === 'Medium'
                ? 'Medium'
                : 'Low';
        candidates.push({
          poly: polygon(f.geometry.coordinates),
          label,
          rating,
          isUser: false,
        });
      }
    }

    for (const overlay of userOverlays) {
      for (const f of overlay.featureCollection.features) {
        if (f.geometry?.type === 'Polygon') {
          const props = (f.properties ?? {}) as Record<string, unknown>;
          const label = String(props.name || props.title || overlay.label || 'Uploaded Aquifer Overlay');
          candidates.push({
            poly: polygon(f.geometry.coordinates),
            label,
            rating: 'High',
            isUser: true,
          });
        }
      }
    }

    const ratingRank: Record<NemaSensitivityRating, number> = {
      'Very High': 4,
      High: 3,
      Medium: 2,
      Low: 1,
      Unknown: 0,
    };

    for (const item of candidates) {
      const check = computeDistanceToPolygonMeters(coords, footprint, item.poly);
      if (check.distanceMeters < minDist) {
        minDist = check.distanceMeters;
      }
      if (check.intersects) {
        verdict = 'INTERSECTS';
        matched.push(`${item.label} (${item.rating} vulnerability)`);
        if (item.isUser) usedUserOverlay = true;
        if (ratingRank[item.rating] > ratingRank[sensitivityRating]) {
          sensitivityRating = item.rating;
        }
      } else if (check.distanceMeters <= AQUIFER_PROXIMITY_M && verdict !== 'INTERSECTS') {
        verdict = 'BUFFER_PROXIMITY';
        matched.push(`${item.label} (${check.distanceMeters}m)`);
        if (item.isUser) usedUserOverlay = true;
        if (ratingRank.Medium > ratingRank[sensitivityRating]) {
          sensitivityRating = 'Medium';
        }
      }
    }

    return {
      theme: 'aquifer',
      label: 'Aquifer Vulnerability (Groundwater)',
      verdict,
      sensitivityRating,
      nearestDistanceMeters: Number.isFinite(minDist) ? minDist : null,
      matchedFeatures: matched,
      summary:
        verdict === 'INTERSECTS'
          ? `Overlies mapped provincial aquifer vulnerability zone: ${matched.join(', ')}.`
          : verdict === 'BUFFER_PROXIMITY'
            ? `Within ${AQUIFER_PROXIMITY_M}m of a mapped provincial aquifer recharge boundary (${matched[0]}).`
            : 'No mapped Cape Flats, Table Mountain Group, or Atlantis high-vulnerability aquifer intersection in open provincial dataset.',
      statutoryTriggerSummary:
        verdict === 'INTERSECTS' || verdict === 'BUFFER_PROXIMITY'
          ? 'Geohydrological protection controls & DWS NWA Section 21 review for dewatering, abstraction, or stormwater recharge.'
          : 'Confirm site groundwater depth before basement excavation or septic/effluent disposal.',
      disclaimer: NEMA_STATUTORY_DISCLAIMERS.NO_MAPPED_INTERSECTION_AQUIFER,
      provenance: {
        datasetId: usedUserOverlay ? 'user-uploaded-aquifer+wcg-aquifer-vulnerability' : 'wcg-aquifer-vulnerability',
        datasetTitle: usedUserOverlay
          ? 'User GIS Overlay + Western Cape Provincial Aquifer Vulnerability Zones'
          : 'Western Cape Provincial Aquifer Vulnerability Zones',
        sourcePortal: usedUserOverlay
          ? 'User GIS Upload + Western Cape Government & DWS'
          : 'Western Cape Government & DWS',
        sourceKind: usedUserOverlay ? 'user_uploaded_overlay' : 'open_provincial_wcg',
        retrievedAt: evaluatedAt,
        commercialGateApplied,
      },
    };
  }
}

export const nemaScreeningService = new NemaScreeningService();
