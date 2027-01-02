/**
 * ============================================================
 * FILE: src/services/permitwise/epcComplianceScreener.ts
 * PURPOSE:
 *   Pure, deterministic parcel-level Energy Performance Certificate (EPC),
 *   rooftop PV offset, SANS 10400-XA Regulation XA2 advisory checklist, and
 *   EDGE 20% energy reduction advisory screener for Cape Town buildings
 *   (Climatic Zone 4).
 *
 * RESPONSIBILITIES:
 *   - Evaluate DMRE mandatory EPC applicability (GN R700 of 8 December 2020,
 *     as amended): inclusive floor-area thresholds (>= 1,000 m² for organs of
 *     state; >= 2,000 m² for private A1, A2, A3, and G1 occupancy buildings)
 *     plus the two-year operational period and no-major-renovation-within-2-years
 *     eligibility criteria, returning an explicit status:
 *     'mandatory_triggered' | 'exempt_operational_period' | 'below_threshold' | 'indeterminate'
 *   - Fail closed on missing or unverified zoningCode (never silently defaulting
 *     to 'GB1') and never copying permissible statutory bulk GFA into measured
 *     net floor area
 *   - Compute annual energy intensity (kWh/m²/yr) from user-entered 12-month kWh
 *     or the unmodulated Cape Town Climatic Zone 4 occupancy benchmark; surface
 *     CoCT suburb electricity billing strictly as standalone contextual telemetry
 *     (respecting COCT_COMMERCIAL_CLEARANCE_APPROVED = false)
 *   - Classify energy intensity into an indicative SANS 1544 A-G band for
 *     Cape Town Climatic Zone 4 (Temperate Coastal)
 *   - Fail closed on rooftop PV potential when neither a verified roof polygon
 *     nor a user-entered roof area override is supplied; separate PV estimates
 *     from SANS 10400-XA Regulation XA2 hot-water and thermal envelope checks
 *   - Determine sealed PDF export eligibility (requiring measured net floor area,
 *     confirmed operational eligibility, and verified non-fabricated zoning)
 *   - Scrub parcel payloads via geminiService.scrubParcelData() before any
 *     LLM prompt or narrative compliance summary call
 *   - Attach verified plain-English statutory citations and fail-closed
 *     advisory disclaimers on every output
 *
 * ARCHITECTURE ROLE:
 *   Pure domain service consumed by EnergyComplianceWorkbenchTab,
 *   epcReportPdfService, epcReportHandlers, and unit tests. Zero DOM or
 *   network calls inside the core screener functions.
 *
 * KEY ELEMENTS:
 *   - EPC_OCCUPANCY_CLASSES, EPC_THRESHOLDS_M2, SANS_1544_BAND_SCALE
 *   - SANS_10400_XA_ADVISORY_CHECKLIST
 *   - screenParcelEpcCompliance()
 *   - classifySans1544Band()
 *   - deriveSuburbElectricityBenchmarkKwh()
 *   - calculateSolarRenewableOffset()
 *   - buildScrubbedEpcAiSummaryPayload()
 *
 * DEPENDENCIES:
 *   - @/services/ZoningEnvelopeMassingService (calculateStatutoryBulk, findExactDmsZoningParams)
 *   - @/services/solar/roofAreaGeometry (calculateRoofAreaM2)
 *   - @/services/solar/pvgisAdapter (TmyDataset)
 *   - @/source_connectors/cctOpenDataClient (CctSuburbBillingSeries)
 *   - @/services/geminiService (geminiService)
 *   - @/config/complianceFlags (COCT_COMMERCIAL_CLEARANCE_APPROVED)
 *   - ./statutoryCitationRegistry (getStatutoryCitation)
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Rebuilt for GN R700 inclusive thresholds (>= 1,000 / >= 2,000 m²),
 *     2-year operational & major-renovation eligibility, fail-closed zoning/NFA/PV
 *     inputs, unmodulated Zone 4 benchmark, SANS 10400-XA Regulation XA2 checklist,
 *     and sealed export prerequisite gating.
 *   - 2026-12-30: Created for parcel EPC & SANS 10400-XA compliance screener.
 *
 * AI AGENT NOTES:
 *   - Every EPC band, SANS 10400-XA checklist item, and EDGE estimate is an
 *     indicative advisory screening and NEVER a legal EPC issued by a
 *     SANAS-accredited inspection body.
 *   - Always run geminiService.scrubParcelData() before serializing parcel
 *     context for LLM prompts.
 *   - Keep COCT_COMMERCIAL_CLEARANCE_APPROVED = false respected so CoCT ODP
 *     suburb telemetry is never redistributed as a commercial data product.
 * ============================================================
 */

import {
  calculateStatutoryBulk,
  findExactDmsZoningParams,
} from '@/services/ZoningEnvelopeMassingService';
import { calculateRoofAreaM2 } from '@/services/solar/roofAreaGeometry';
import type { Position2D } from '@/types/solar';
import type { TmyDataset } from '@/services/solar/pvgisAdapter';
import type { CctSuburbBillingSeries } from '@/source_connectors/cctOpenDataClient';
import { geminiService } from '@/services/geminiService';
import { COCT_COMMERCIAL_CLEARANCE_APPROVED } from '@/config/complianceFlags';
import {
  getStatutoryCitation,
  type StatutoryCitationEntry,
} from './statutoryCitationRegistry';

export type EpcOccupancyClass = 'A1' | 'A2' | 'A3' | 'G1';
export type EpcOwnershipType = 'public' | 'private';
export type EpcEnergyBand = 'A' | 'B' | 'C' | 'D' | 'E' | 'F' | 'G';
export type EpcMandatoryStatus =
  | 'mandatory_triggered'
  | 'exempt_operational_period'
  | 'below_threshold'
  | 'indeterminate';

export interface EpcOccupancyMetadata {
  readonly code: EpcOccupancyClass;
  readonly label: string;
  readonly description: string;
  /** SANS 10400-XA / SANS 1544 Climatic Zone 4 (Cape Town) reference energy performance in kWh/m2/yr (Band D upper bound). */
  readonly zone4ReferenceKwhM2Yr: number;
  /** Unmodulated indicative baseline intensity in kWh/m2/yr when user 12-month kWh is not supplied. */
  readonly indicativeBenchmarkKwhM2Yr: number;
}

export const EPC_OCCUPANCY_CLASSES: Readonly<Record<EpcOccupancyClass, EpcOccupancyMetadata>> =
  Object.freeze({
    A1: {
      code: 'A1',
      label: 'A1 — Entertainment & Public Assembly',
      description: 'Restaurants, halls, conference venues, and public assembly buildings',
      zone4ReferenceKwhM2Yr: 360,
      indicativeBenchmarkKwhM2Yr: 310,
    },
    A2: {
      code: 'A2',
      label: 'A2 — Theatrical & Indoor Sport',
      description: 'Theatres, cinemas, exhibition halls, and indoor sports facilities',
      zone4ReferenceKwhM2Yr: 360,
      indicativeBenchmarkKwhM2Yr: 300,
    },
    A3: {
      code: 'A3',
      label: 'A3 — Places of Instruction',
      description: 'Schools, universities, colleges, and training campuses',
      zone4ReferenceKwhM2Yr: 350,
      indicativeBenchmarkKwhM2Yr: 245,
    },
    G1: {
      code: 'G1',
      label: 'G1 — Offices',
      description: 'Commercial office blocks, administrative buildings, and banks',
      zone4ReferenceKwhM2Yr: 190,
      indicativeBenchmarkKwhM2Yr: 175,
    },
  });

export const EPC_THRESHOLDS_M2 = Object.freeze({
  public: 1000,
  private: 2000,
});

/** Cape Town Climatic Zone 4 (Temperate Coastal) PVGIS SARAH2 annual GHI baseline (kWh/m2/yr). */
export const CAPE_TOWN_ZONE4_BASELINE_GHI_KWH_M2 = 1950;
/** Conservative usable rooftop PV fraction accounting for setbacks, HVAC, and shading. */
export const DEFAULT_USABLE_ROOF_FRACTION = 0.6;
/** Standard commercial monocrystalline PV module conversion efficiency (20%). */
export const DEFAULT_PV_MODULE_EFFICIENCY = 0.2;
/** Standard rooftop PV system performance ratio (80%, accounting for inverter/wiring/temperature losses). */
export const DEFAULT_PV_PERFORMANCE_RATIO = 0.8;

export const EPC_ADVISORY_DISCLAIMER =
  'Indicative advisory screening only. This output is NOT a legal Energy Performance Certificate (EPC) issued by a SANAS-accredited inspection body under SANS 1544 and does not constitute formal SANS 10400-XA or EDGE certification.';

export const COCT_ODP_SUBURB_TELEMETRY_NOTICE =
  'City of Cape Town Open Data Portal suburb electricity telemetry is displayed for internal advisory context only and is not licensed for commercial redistribution.';

export interface Sans10400XaAdvisoryChecklistItem {
  readonly id:
    | 'hot_water_50_percent_non_resistance'
    | 'thermal_envelope_fenestration'
    | 'rational_design_verification';
  readonly regulationRef: string;
  readonly title: string;
  readonly requirementSummary: string;
  readonly verificationStatus: 'manual_verification_required';
}

export const SANS_10400_XA_ADVISORY_CHECKLIST: readonly Sans10400XaAdvisoryChecklistItem[] =
  Object.freeze([
    {
      id: 'hot_water_50_percent_non_resistance',
      regulationRef: 'SANS 10400-XA Regulation XA2',
      title: 'Minimum 50% Non-Electrical-Resistance Hot-Water Heating',
      requirementSummary:
        'At least 50% (by volume) of annual average hot-water heating demand must be provided by means other than electrical resistance heating (such as solar water heating, heat pumps, heat recovery, or renewable fuel). Rooftop PV estimates do not replace Regulation XA2 hot-water compliance.',
      verificationStatus: 'manual_verification_required',
    },
    {
      id: 'thermal_envelope_fenestration',
      regulationRef: 'SANS 10400-XA Climatic Zone 4 Envelope',
      title: 'Thermal Envelope, Insulation & Fenestration Verification',
      requirementSummary:
        'Verify roof/ceiling, wall, and floor R-values, glazing conductance and solar heat gain coefficients, shading, and air-leakage controls against Climatic Zone 4 (Cape Town) deemed-to-satisfy limits.',
      verificationStatus: 'manual_verification_required',
    },
    {
      id: 'rational_design_verification',
      regulationRef: 'NBR Part XA / Competent Person',
      title: 'Deemed-to-Satisfy Schedule or Rational Design Sign-Off',
      requirementSummary:
        'Formal SANS 10400-XA compliance requires building-plan submission of a deemed-to-satisfy schedule or a competent person rational design / energy model.',
      verificationStatus: 'manual_verification_required',
    },
  ]);

export interface SuburbElectricityBenchmark {
  suburb: string;
  annualizedSuburbTotalKwh: number;
  monthsSampled: number;
  commercialRedistributionAllowed: boolean;
  notice: string;
}

export interface SolarRenewableOffsetInput {
  /** Roof polygon coordinates in EPSG:4326 [lng, lat] rings (projected to UTM 34S via calculateRoofAreaM2). */
  roofPolygonCoordinates?: Position2D[][];
  /** Direct roof area override in m2 when polygon geometry is not supplied. */
  roofAreaM2Override?: number | null;
  /** Optional PVGIS TMY dataset (uses annualGhKwhM2). */
  tmyDataset?: Pick<TmyDataset, 'annualGhKwhM2'> | null;
  /** Optional direct annual GHI override in kWh/m2/yr. */
  annualGhKwhM2Override?: number | null;
  /** Annual building electricity demand in kWh/yr. */
  annualElectricityKwh: number | null;
  /** Measured net building floor area in m2. */
  netFloorAreaM2: number | null;
  /** SANS 10400-XA Zone 4 reference intensity in kWh/m2/yr. */
  zone4ReferenceKwhM2Yr: number;
}

export interface SolarRenewableOffsetResult {
  available: boolean;
  unavailableReason: string | null;
  roofAreaM2: number | null;
  roofAreaSource: 'utm34s_polygon' | 'user_override' | 'unavailable';
  usableRoofAreaM2: number | null;
  annualGhKwhM2: number | null;
  irradianceSource: 'pvgis_tmy' | 'user_override' | 'cape_town_zone4_baseline' | 'unavailable';
  estimatedAnnualPvKwh: number | null;
  solarOffsetPercent: number | null;
  netAnnualElectricityKwh: number | null;
  netEnergyIntensityKwhM2Yr: number | null;
  /** Indicative percentage reduction below SANS 10400-XA Zone 4 baseline after rooftop PV offset. */
  edgeEnergyReductionPercent: number | null;
  edge20PercentReady: boolean | null;
  advisoryLabel: string;
}

export interface EpcComplianceInput {
  occupancyClass: EpcOccupancyClass;
  ownershipType: EpcOwnershipType;
  /** Explicit measured net floor area in m2. Required for mandatory EPC determination and sealed export. */
  netFloorAreaM2Override?: number | null;
  /** GN R700 operational eligibility: has the building been in operation for at least 2 years? */
  inOperationAtLeast2Years?: boolean | null;
  /** GN R700 operational eligibility: has the building undergone a major renovation within the past 2 years? */
  majorRenovationWithin2Years?: boolean | null;
  /** Parcel land extent in m2 (used ONLY with verified zoningCode to show permissible bulk as a reference hint). */
  parcelAreaM2?: number | null;
  /** CoCT DMS zoning code (e.g. 'GB1', 'MU2', 'CO1'). Never silently defaulted when omitted. */
  zoningCode?: string | null;
  /** User-entered 12-month electricity consumption in kWh/yr. */
  annualElectricityKwh?: number | null;
  /** Optional CoCT suburb electricity billing series displayed strictly as standalone context. */
  suburbBillingSeries?: CctSuburbBillingSeries | null;
  /** Optional verified roof polygon rings in EPSG:4326 [lng, lat] for UTM Zone 34S roof area math. */
  roofPolygonCoordinates?: Position2D[][];
  /** Optional direct roof area override in m2. */
  roofAreaM2Override?: number | null;
  /** Optional PVGIS TMY dataset for annual GHI irradiance. */
  tmyDataset?: Pick<TmyDataset, 'annualGhKwhM2'> | null;
  /** Optional direct annual GHI override in kWh/m2/yr. */
  annualGhKwhM2Override?: number | null;
}

export interface EpcComplianceResult {
  occupancyClass: EpcOccupancyClass;
  occupancyLabel: string;
  ownershipType: EpcOwnershipType;
  climaticZone: 'Zone 4 — Cape Town (Temperate Coastal)';
  verifiedZoningCode: string | null;
  netFloorAreaM2: number | null;
  floorAreaSource: 'user_override' | 'unverified_missing';
  /** Permissible zoning bulk GFA shown strictly as a non-binding reference hint when verified zoning exists. */
  statutoryBulkGfaM2: number | null;
  statutoryCoverageFootprintM2: number | null;
  applicableThresholdM2: number;
  inOperationAtLeast2Years: boolean | null;
  majorRenovationWithin2Years: boolean | null;
  mandatoryStatus: EpcMandatoryStatus;
  mandatoryEpcTriggered: boolean;
  mandatoryStatusLabel: string;
  mandatoryStatusReason: string;
  annualElectricityKwh: number | null;
  electricitySource: 'user_entered' | 'zone4_occupancy_benchmark' | null;
  energyIntensityKwhM2Yr: number | null;
  zone4ReferenceKwhM2Yr: number;
  referenceRatio: number | null;
  indicativeBand: EpcEnergyBand | null;
  indicativeBandLabel: string | null;
  solarOffset: SolarRenewableOffsetResult;
  sans10400XaChecklist: readonly Sans10400XaAdvisoryChecklistItem[];
  suburbBenchmark: SuburbElectricityBenchmark | null;
  sealedExportEligible: boolean;
  sealedExportBlockers: string[];
  citations: {
    sans1544: StatutoryCitationEntry;
    sans10400Xa: StatutoryCitationEntry;
  };
  commercialClearanceApproved: boolean;
  advisoryLabel: string;
  disclaimers: string[];
}

export interface EpcBandDescriptor {
  band: EpcEnergyBand;
  label: string;
  maxRatioExclusive: number | null;
}

export const SANS_1544_BAND_SCALE: readonly EpcBandDescriptor[] = Object.freeze([
  { band: 'A', label: 'Band A — Indicative Best Performance (<25% of reference)', maxRatioExclusive: 0.25 },
  { band: 'B', label: 'Band B — Indicative High Efficiency (25%–50% of reference)', maxRatioExclusive: 0.5 },
  { band: 'C', label: 'Band C — Indicative Above Reference (50%–75% of reference)', maxRatioExclusive: 0.75 },
  { band: 'D', label: 'Band D — Indicative SANS 10400-XA Reference Band (75%–100%)', maxRatioExclusive: 1.000001 },
  { band: 'E', label: 'Band E — Indicative Below Reference (100%–125% of reference)', maxRatioExclusive: 1.250001 },
  { band: 'F', label: 'Band F — Indicative Poor Efficiency (125%–150% of reference)', maxRatioExclusive: 1.500001 },
  { band: 'G', label: 'Band G — Indicative Worst Performance (>150% of reference)', maxRatioExclusive: null },
]);

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

/**
 * Classifies an annual energy intensity (kWh/m2/yr) against the SANS 10400-XA / SANS 1544
 * Climatic Zone 4 reference benchmark into an indicative A-G band.
 */
export function classifySans1544Band(
  energyIntensityKwhM2Yr: number,
  occupancyClass: EpcOccupancyClass
): { band: EpcEnergyBand; label: string; referenceKwhM2Yr: number; ratio: number } {
  if (!Number.isFinite(energyIntensityKwhM2Yr) || energyIntensityKwhM2Yr < 0) {
    throw new Error(`Invalid energy intensity: ${energyIntensityKwhM2Yr}. Must be a finite non-negative number.`);
  }

  const meta = EPC_OCCUPANCY_CLASSES[occupancyClass];
  if (!meta) {
    throw new Error(`Unsupported EPC occupancy class: ${String(occupancyClass)}`);
  }

  const referenceKwhM2Yr = meta.zone4ReferenceKwhM2Yr;
  const ratio = round2(energyIntensityKwhM2Yr / referenceKwhM2Yr);

  if (ratio < 0.25) {
    return { band: 'A', label: SANS_1544_BAND_SCALE[0].label, referenceKwhM2Yr, ratio };
  }
  if (ratio < 0.5) {
    return { band: 'B', label: SANS_1544_BAND_SCALE[1].label, referenceKwhM2Yr, ratio };
  }
  if (ratio < 0.75) {
    return { band: 'C', label: SANS_1544_BAND_SCALE[2].label, referenceKwhM2Yr, ratio };
  }
  if (ratio <= 1.0) {
    return { band: 'D', label: SANS_1544_BAND_SCALE[3].label, referenceKwhM2Yr, ratio };
  }
  if (ratio <= 1.25) {
    return { band: 'E', label: SANS_1544_BAND_SCALE[4].label, referenceKwhM2Yr, ratio };
  }
  if (ratio <= 1.5) {
    return { band: 'F', label: SANS_1544_BAND_SCALE[5].label, referenceKwhM2Yr, ratio };
  }
  return { band: 'G', label: SANS_1544_BAND_SCALE[6].label, referenceKwhM2Yr, ratio };
}

/**
 * Summarizes City of Cape Town suburb electricity billing series strictly as
 * standalone contextual telemetry without distorting building-level intensity.
 * Respects COCT_COMMERCIAL_CLEARANCE_APPROVED = false.
 */
export function deriveSuburbElectricityBenchmarkKwh(
  series: CctSuburbBillingSeries | null | undefined
): SuburbElectricityBenchmark | null {
  if (!series || !series.available || !Array.isArray(series.points) || series.points.length === 0) {
    return null;
  }

  const validPoints = series.points.filter(
    (pt) => typeof pt.consumptionKwh === 'number' && Number.isFinite(pt.consumptionKwh) && pt.consumptionKwh > 0
  );
  if (validPoints.length === 0) {
    return null;
  }

  const recentPoints = validPoints.slice(-12);
  const sumKwh = recentPoints.reduce((acc, pt) => acc + (pt.consumptionKwh ?? 0), 0);
  const monthsSampled = recentPoints.length;
  const annualizedSuburbTotalKwh = Math.round((sumKwh / monthsSampled) * 12);

  return {
    suburb: series.suburb,
    annualizedSuburbTotalKwh,
    monthsSampled,
    commercialRedistributionAllowed: COCT_COMMERCIAL_CLEARANCE_APPROVED,
    notice: COCT_ODP_SUBURB_TELEMETRY_NOTICE,
  };
}

/**
 * Calculates an indicative rooftop PV solar offset and EDGE 20% energy reduction
 * estimate using UTM Zone 34S roof area and PVGIS GHI. Fails closed when neither
 * a verified roof polygon nor a user roof-area override is provided, and does
 * not claim SANS 10400-XA Regulation XA2 compliance from PV offset alone.
 */
export function calculateSolarRenewableOffset(
  input: SolarRenewableOffsetInput
): SolarRenewableOffsetResult {
  const advisoryLabel =
    'Indicative rooftop PV estimate only — separate from SANS 10400-XA Regulation XA2 hot-water and thermal envelope compliance; requires formal rational design and EDGE audit verification.';

  if (
    input.netFloorAreaM2 === null ||
    !Number.isFinite(input.netFloorAreaM2) ||
    input.netFloorAreaM2 <= 0
  ) {
    return {
      available: false,
      unavailableReason:
        'Measured net floor area is required before estimating rooftop PV offset or EDGE energy reduction.',
      roofAreaM2: null,
      roofAreaSource: 'unavailable',
      usableRoofAreaM2: null,
      annualGhKwhM2: null,
      irradianceSource: 'unavailable',
      estimatedAnnualPvKwh: null,
      solarOffsetPercent: null,
      netAnnualElectricityKwh: null,
      netEnergyIntensityKwhM2Yr: null,
      edgeEnergyReductionPercent: null,
      edge20PercentReady: null,
      advisoryLabel,
    };
  }

  if (
    input.annualElectricityKwh === null ||
    !Number.isFinite(input.annualElectricityKwh) ||
    input.annualElectricityKwh < 0
  ) {
    throw new Error(`Invalid annualElectricityKwh for solar offset: ${String(input.annualElectricityKwh)}`);
  }

  let roofAreaM2: number | null = null;
  let roofAreaSource: SolarRenewableOffsetResult['roofAreaSource'] = 'unavailable';

  if (
    typeof input.roofAreaM2Override === 'number' &&
    Number.isFinite(input.roofAreaM2Override) &&
    input.roofAreaM2Override > 0
  ) {
    roofAreaM2 = round2(input.roofAreaM2Override);
    roofAreaSource = 'user_override';
  } else if (input.roofPolygonCoordinates && input.roofPolygonCoordinates.length > 0) {
    const computed = calculateRoofAreaM2(input.roofPolygonCoordinates);
    if (computed > 0) {
      roofAreaM2 = round2(computed);
      roofAreaSource = 'utm34s_polygon';
    }
  }

  // Fail closed: never fabricate rooftop PV potential from parcel footprint or net floor area.
  if (roofAreaM2 === null || roofAreaM2 <= 0) {
    return {
      available: false,
      unavailableReason:
        'Rooftop PV estimate unavailable — provide a verified roof polygon or enter measured rooftop area (m²).',
      roofAreaM2: null,
      roofAreaSource: 'unavailable',
      usableRoofAreaM2: null,
      annualGhKwhM2: null,
      irradianceSource: 'unavailable',
      estimatedAnnualPvKwh: null,
      solarOffsetPercent: null,
      netAnnualElectricityKwh: null,
      netEnergyIntensityKwhM2Yr: null,
      edgeEnergyReductionPercent: null,
      edge20PercentReady: null,
      advisoryLabel,
    };
  }

  let annualGhKwhM2 = CAPE_TOWN_ZONE4_BASELINE_GHI_KWH_M2;
  let irradianceSource: SolarRenewableOffsetResult['irradianceSource'] = 'cape_town_zone4_baseline';

  if (
    typeof input.annualGhKwhM2Override === 'number' &&
    Number.isFinite(input.annualGhKwhM2Override) &&
    input.annualGhKwhM2Override > 0
  ) {
    annualGhKwhM2 = round2(input.annualGhKwhM2Override);
    irradianceSource = 'user_override';
  } else if (
    input.tmyDataset &&
    typeof input.tmyDataset.annualGhKwhM2 === 'number' &&
    Number.isFinite(input.tmyDataset.annualGhKwhM2) &&
    input.tmyDataset.annualGhKwhM2 > 0
  ) {
    annualGhKwhM2 = round2(input.tmyDataset.annualGhKwhM2);
    irradianceSource = 'pvgis_tmy';
  }

  const usableRoofAreaM2 = round2(roofAreaM2 * DEFAULT_USABLE_ROOF_FRACTION);
  const estimatedAnnualPvKwh = Math.round(
    usableRoofAreaM2 * annualGhKwhM2 * DEFAULT_PV_MODULE_EFFICIENCY * DEFAULT_PV_PERFORMANCE_RATIO
  );

  const solarOffsetPercent =
    input.annualElectricityKwh > 0
      ? round2(Math.min(100, (estimatedAnnualPvKwh / input.annualElectricityKwh) * 100))
      : 0;

  const netAnnualElectricityKwh = Math.max(0, Math.round(input.annualElectricityKwh - estimatedAnnualPvKwh));
  const netEnergyIntensityKwhM2Yr = round2(netAnnualElectricityKwh / input.netFloorAreaM2);

  // EDGE 20% energy reduction estimate vs SANS 10400-XA Zone 4 reference baseline
  const baselineAnnualKwh = input.zone4ReferenceKwhM2Yr * input.netFloorAreaM2;
  const edgeEnergyReductionPercent =
    baselineAnnualKwh > 0
      ? round2(((baselineAnnualKwh - netAnnualElectricityKwh) / baselineAnnualKwh) * 100)
      : 0;
  const edge20PercentReady = edgeEnergyReductionPercent >= 20;

  return {
    available: true,
    unavailableReason: null,
    roofAreaM2,
    roofAreaSource,
    usableRoofAreaM2,
    annualGhKwhM2,
    irradianceSource,
    estimatedAnnualPvKwh,
    solarOffsetPercent,
    netAnnualElectricityKwh,
    netEnergyIntensityKwhM2Yr,
    edgeEnergyReductionPercent,
    edge20PercentReady,
    advisoryLabel,
  };
}

/**
 * Pure, deterministic parcel EPC and SANS 10400-XA compliance screener.
 */
export function screenParcelEpcCompliance(input: EpcComplianceInput): EpcComplianceResult {
  const occupancyMeta = EPC_OCCUPANCY_CLASSES[input.occupancyClass];
  if (!occupancyMeta) {
    throw new Error(
      `Unsupported occupancy class "${String(input.occupancyClass)}". Expected A1, A2, A3, or G1.`
    );
  }
  if (input.ownershipType !== 'public' && input.ownershipType !== 'private') {
    throw new Error(
      `Unsupported ownership type "${String(input.ownershipType)}". Expected "public" or "private".`
    );
  }

  if (input.parcelAreaM2 !== undefined && input.parcelAreaM2 !== null) {
    if (typeof input.parcelAreaM2 !== 'number' || !Number.isFinite(input.parcelAreaM2) || input.parcelAreaM2 <= 0) {
      throw new Error(
        `Invalid parcel area: ${input.parcelAreaM2}. Parcel area must be a positive finite number.`
      );
    }
  }

  // Verify zoning strictly without silently falling back to 'GB1'.
  const trimmedZoning =
    typeof input.zoningCode === 'string' && input.zoningCode.trim().length > 0
      ? input.zoningCode.trim()
      : null;
  const verifiedZoningParams = trimmedZoning ? findExactDmsZoningParams(trimmedZoning) : null;
  const verifiedZoningCode = verifiedZoningParams ? verifiedZoningParams.code : null;

  let statutoryBulkGfaM2: number | null = null;
  let statutoryCoverageFootprintM2: number | null = null;

  if (
    typeof input.parcelAreaM2 === 'number' &&
    Number.isFinite(input.parcelAreaM2) &&
    input.parcelAreaM2 > 0 &&
    verifiedZoningCode !== null
  ) {
    const bulk = calculateStatutoryBulk({
      parcelAreaM2: input.parcelAreaM2,
      zoningCode: verifiedZoningCode,
    });
    statutoryBulkGfaM2 = bulk.gfaM2;
    statutoryCoverageFootprintM2 = bulk.maxCoverageFootprintM2;
  }

  // Measured net floor area MUST be explicitly provided; never substitute statutoryBulkGfaM2.
  let netFloorAreaM2: number | null = null;
  let floorAreaSource: EpcComplianceResult['floorAreaSource'] = 'unverified_missing';

  if (input.netFloorAreaM2Override !== undefined && input.netFloorAreaM2Override !== null) {
    if (
      typeof input.netFloorAreaM2Override !== 'number' ||
      !Number.isFinite(input.netFloorAreaM2Override) ||
      input.netFloorAreaM2Override <= 0
    ) {
      throw new Error(
        `Invalid net floor area override: ${input.netFloorAreaM2Override}. Floor area must be a positive finite number.`
      );
    }
    netFloorAreaM2 = round2(input.netFloorAreaM2Override);
    floorAreaSource = 'user_override';
  }

  if (input.annualElectricityKwh !== undefined && input.annualElectricityKwh !== null) {
    if (
      typeof input.annualElectricityKwh !== 'number' ||
      !Number.isFinite(input.annualElectricityKwh) ||
      input.annualElectricityKwh <= 0
    ) {
      throw new Error(
        `Invalid annual electricity consumption: ${input.annualElectricityKwh}. Consumption must be a positive finite number in kWh.`
      );
    }
  }

  const inOperationAtLeast2Years =
    typeof input.inOperationAtLeast2Years === 'boolean' ? input.inOperationAtLeast2Years : null;
  const majorRenovationWithin2Years =
    typeof input.majorRenovationWithin2Years === 'boolean' ? input.majorRenovationWithin2Years : null;

  const applicableThresholdM2 =
    input.ownershipType === 'public' ? EPC_THRESHOLDS_M2.public : EPC_THRESHOLDS_M2.private;

  let mandatoryStatus: EpcMandatoryStatus;
  let mandatoryStatusLabel: string;
  let mandatoryStatusReason: string;

  if (netFloorAreaM2 === null) {
    mandatoryStatus = 'indeterminate';
    mandatoryStatusLabel = 'Indeterminate — Measured Net Floor Area Required';
    mandatoryStatusReason =
      'Measured building net floor area has not been supplied. Permissible zoning bulk cannot be substituted for existing net floor area under GN R700 of 2020 (SANS 1544).';
  } else if (netFloorAreaM2 < applicableThresholdM2) {
    mandatoryStatus = 'below_threshold';
    mandatoryStatusLabel = 'Below Mandatory DMRE EPC Floor-Area Threshold (Indicative)';
    mandatoryStatusReason = `Measured net floor area (${netFloorAreaM2.toLocaleString('en-ZA')} m²) is below the inclusive ${applicableThresholdM2.toLocaleString('en-ZA')} m² ${input.ownershipType} building threshold (at least ${applicableThresholdM2.toLocaleString('en-ZA')} m²) under DMRE EPC Regulations (GN R700 of 2020).`;
  } else if (inOperationAtLeast2Years === false || majorRenovationWithin2Years === true) {
    mandatoryStatus = 'exempt_operational_period';
    mandatoryStatusLabel = 'Exempt — Operational Period / Major Renovation (Indicative)';
    mandatoryStatusReason =
      majorRenovationWithin2Years === true
        ? `Building meets the inclusive ${applicableThresholdM2.toLocaleString('en-ZA')} m² threshold (${netFloorAreaM2.toLocaleString('en-ZA')} m²), but is exempt from mandatory DMRE EPC display during the two-year post-renovation period following a major renovation under GN R700 of 2020.`
        : `Building meets the inclusive ${applicableThresholdM2.toLocaleString('en-ZA')} m² threshold (${netFloorAreaM2.toLocaleString('en-ZA')} m²), but is exempt from mandatory DMRE EPC display until it has been in operation for at least two years under GN R700 of 2020.`;
  } else if (inOperationAtLeast2Years === true && majorRenovationWithin2Years === false) {
    mandatoryStatus = 'mandatory_triggered';
    mandatoryStatusLabel = 'Mandatory DMRE EPC Triggered (Indicative)';
    mandatoryStatusReason =
      input.ownershipType === 'public'
        ? `Public / organ-of-state building measured net floor area (${netFloorAreaM2.toLocaleString('en-ZA')} m²) meets the inclusive threshold of at least 1,000 m² and has operated for at least two years without a major renovation within the past two years under GN R700 of 2020 (SANS 1544).`
        : `Private ${input.occupancyClass} building measured net floor area (${netFloorAreaM2.toLocaleString('en-ZA')} m²) meets the inclusive threshold of at least 2,000 m² and has operated for at least two years without a major renovation within the past two years under GN R700 of 2020 (SANS 1544).`;
  } else {
    mandatoryStatus = 'indeterminate';
    mandatoryStatusLabel = 'Indeterminate — Confirm Two-Year Operational Eligibility';
    mandatoryStatusReason = `Measured net floor area (${netFloorAreaM2.toLocaleString('en-ZA')} m²) meets the inclusive threshold of at least ${applicableThresholdM2.toLocaleString('en-ZA')} m², but operational eligibility under GN R700 of 2020 cannot be determined until both building age (in operation at least 2 years) and major renovation status (within the past 2 years) are confirmed.`;
  }

  const mandatoryEpcTriggered = mandatoryStatus === 'mandatory_triggered';

  // Standalone contextual suburb telemetry (never modulates building benchmark intensity).
  const suburbBenchmark = deriveSuburbElectricityBenchmarkKwh(input.suburbBillingSeries);

  let annualElectricityKwh: number | null = null;
  let electricitySource: EpcComplianceResult['electricitySource'] = null;

  if (input.annualElectricityKwh !== undefined && input.annualElectricityKwh !== null) {
    annualElectricityKwh = Math.round(input.annualElectricityKwh);
    electricitySource = 'user_entered';
  } else if (netFloorAreaM2 !== null) {
    annualElectricityKwh = Math.round(netFloorAreaM2 * occupancyMeta.indicativeBenchmarkKwhM2Yr);
    electricitySource = 'zone4_occupancy_benchmark';
  }

  let energyIntensityKwhM2Yr: number | null = null;
  let referenceRatio: number | null = null;
  let indicativeBand: EpcEnergyBand | null = null;
  let indicativeBandLabel: string | null = null;

  if (netFloorAreaM2 !== null && annualElectricityKwh !== null) {
    energyIntensityKwhM2Yr = round2(annualElectricityKwh / netFloorAreaM2);
    const bandResult = classifySans1544Band(energyIntensityKwhM2Yr, input.occupancyClass);
    referenceRatio = bandResult.ratio;
    indicativeBand = bandResult.band;
    indicativeBandLabel = bandResult.label;
  }

  const solarOffset = calculateSolarRenewableOffset({
    roofPolygonCoordinates: input.roofPolygonCoordinates,
    roofAreaM2Override: input.roofAreaM2Override,
    tmyDataset: input.tmyDataset,
    annualGhKwhM2Override: input.annualGhKwhM2Override,
    annualElectricityKwh,
    netFloorAreaM2,
    zone4ReferenceKwhM2Yr: occupancyMeta.zone4ReferenceKwhM2Yr,
  });

  const sealedExportBlockers: string[] = [];
  if (netFloorAreaM2 === null || floorAreaSource !== 'user_override') {
    sealedExportBlockers.push('Measured building net floor area (m²) must be entered.');
  }
  if (inOperationAtLeast2Years === null || majorRenovationWithin2Years === null) {
    sealedExportBlockers.push(
      'GN R700 operational eligibility (in operation at least 2 years and major renovation within 2 years) must be confirmed.'
    );
  }
  if (verifiedZoningCode === null) {
    sealedExportBlockers.push(
      'Verified City of Cape Town DMS zoning metadata is required before sealing an advisory pack.'
    );
  }
  const sealedExportEligible = sealedExportBlockers.length === 0;

  const sans1544Citation = getStatutoryCitation('DMRE_EPC_SANS_1544');
  const sans10400XaCitation = getStatutoryCitation('SANS_10400_XA_ENERGY_USAGE');

  const disclaimers = [
    EPC_ADVISORY_DISCLAIMER,
    COCT_ODP_SUBURB_TELEMETRY_NOTICE,
  ];
  if (netFloorAreaM2 === null) {
    disclaimers.push(
      'Measured net floor area has not been supplied; mandatory EPC determination and energy intensity remain indeterminate.'
    );
  }
  if (verifiedZoningCode === null) {
    disclaimers.push(
      'Parcel zoning code is unverified or missing; no zoning fallback or permissible bulk calculation has been fabricated.'
    );
  }

  return {
    occupancyClass: input.occupancyClass,
    occupancyLabel: occupancyMeta.label,
    ownershipType: input.ownershipType,
    climaticZone: 'Zone 4 — Cape Town (Temperate Coastal)',
    verifiedZoningCode,
    netFloorAreaM2,
    floorAreaSource,
    statutoryBulkGfaM2,
    statutoryCoverageFootprintM2,
    applicableThresholdM2,
    inOperationAtLeast2Years,
    majorRenovationWithin2Years,
    mandatoryStatus,
    mandatoryEpcTriggered,
    mandatoryStatusLabel,
    mandatoryStatusReason,
    annualElectricityKwh,
    electricitySource,
    energyIntensityKwhM2Yr,
    zone4ReferenceKwhM2Yr: occupancyMeta.zone4ReferenceKwhM2Yr,
    referenceRatio,
    indicativeBand,
    indicativeBandLabel,
    solarOffset,
    sans10400XaChecklist: SANS_10400_XA_ADVISORY_CHECKLIST,
    suburbBenchmark,
    sealedExportEligible,
    sealedExportBlockers,
    citations: {
      sans1544: sans1544Citation,
      sans10400Xa: sans10400XaCitation,
    },
    commercialClearanceApproved: COCT_COMMERCIAL_CLEARANCE_APPROVED,
    advisoryLabel: 'Indicative Advisory Screening — Not a Legal SANAS EPC',
    disclaimers,
  };
}

/**
 * Scrubs any parcel payload via geminiService.scrubParcelData() before building
 * an optional LLM prompt or narrative compliance summary payload.
 * Respects COCT_COMMERCIAL_CLEARANCE_APPROVED = false by omitting raw CoCT ODP
 * suburb billing series from outbound AI payloads.
 */
export function buildScrubbedEpcAiSummaryPayload<T extends Record<string, unknown>>(
  parcelPayload: T,
  screening: EpcComplianceResult
): {
  scrubbedParcel: T;
  screeningSummary: {
    occupancyClass: EpcOccupancyClass;
    ownershipType: EpcOwnershipType;
    netFloorAreaM2: number | null;
    mandatoryStatus: EpcMandatoryStatus;
    mandatoryEpcTriggered: boolean;
    energyIntensityKwhM2Yr: number | null;
    indicativeBand: EpcEnergyBand | null;
    solarOffsetAvailable: boolean;
    solarOffsetPercent: number | null;
    edgeEnergyReductionPercent: number | null;
    edge20PercentReady: boolean | null;
    advisoryDisclaimer: string;
    commercialClearanceApproved: boolean;
  };
  promptText: string;
} {
  const scrubbedParcel = geminiService.scrubParcelData(parcelPayload);

  const screeningSummary = {
    occupancyClass: screening.occupancyClass,
    ownershipType: screening.ownershipType,
    netFloorAreaM2: screening.netFloorAreaM2,
    mandatoryStatus: screening.mandatoryStatus,
    mandatoryEpcTriggered: screening.mandatoryEpcTriggered,
    energyIntensityKwhM2Yr: screening.energyIntensityKwhM2Yr,
    indicativeBand: screening.indicativeBand,
    solarOffsetAvailable: screening.solarOffset.available,
    solarOffsetPercent: screening.solarOffset.solarOffsetPercent,
    edgeEnergyReductionPercent: screening.solarOffset.edgeEnergyReductionPercent,
    edge20PercentReady: screening.solarOffset.edge20PercentReady,
    advisoryDisclaimer: EPC_ADVISORY_DISCLAIMER,
    commercialClearanceApproved: COCT_COMMERCIAL_CLEARANCE_APPROVED,
  };

  const promptText = [
    'Draft a concise advisory energy compliance note for Cape Town Climatic Zone 4.',
    'Do not claim legal EPC certification; state clearly that this is an indicative advisory screening and not a SANAS-accredited EPC.',
    `Scrubbed parcel context: ${JSON.stringify(scrubbedParcel)}`,
    `Screening metrics: ${JSON.stringify(screeningSummary)}`,
  ].join('\n');

  return {
    scrubbedParcel,
    screeningSummary,
    promptText,
  };
}
