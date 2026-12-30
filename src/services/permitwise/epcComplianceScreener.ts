/**
 * ============================================================
 * FILE: src/services/permitwise/epcComplianceScreener.ts
 * PURPOSE:
 *   Pure, deterministic parcel-level Energy Performance Certificate (EPC),
 *   SANS 10400-XA renewable solar offset, and EDGE 20% energy reduction
 *   advisory screener for Cape Town buildings (Climatic Zone 4).
 *
 * RESPONSIBILITIES:
 *   - Evaluate DMRE mandatory EPC applicability (GN 700 of 2020, as amended):
 *     public / organ-of-state buildings > 1,000 m² and private A1, A2, A3,
 *     and G1 occupancy buildings > 2,000 m² using permissible gfaM2 from
 *     calculateStatutoryBulk() or a user-supplied net floor area override
 *   - Compute annual energy intensity (kWh/m²/yr) from user-entered kWh or
 *     a City of Cape Town suburb electricity billing baseline (respecting
 *     COCT_COMMERCIAL_CLEARANCE_APPROVED = false)
 *   - Classify energy intensity into an indicative SANS 1544 A-G band for
 *     Cape Town Climatic Zone 4 (Temperate Coastal)
 *   - Estimate indicative SANS 10400-XA rooftop PV solar offset and EDGE 20%
 *     energy reduction readiness by pairing calculateRoofAreaM2() (UTM 34S)
 *     with PVGIS annual global horizontal irradiance (annualGhKwhM2)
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
 *   - EPC_OCCUPANCY_CLASSES, EPC_THRESHOLDS_M2, SANS_1544_ZONE4_REFERENCE_KWH_M2_YR
 *   - screenParcelEpcCompliance()
 *   - classifySans1544Band()
 *   - deriveSuburbElectricityBenchmarkKwh()
 *   - calculateSolarRenewableOffset()
 *   - buildScrubbedEpcAiSummaryPayload()
 *
 * DEPENDENCIES:
 *   - @/services/ZoningEnvelopeMassingService (calculateStatutoryBulk)
 *   - @/services/solar/SolarSiteService (calculateRoofAreaM2)
 *   - @/services/solar/pvgisAdapter (TmyDataset)
 *   - @/source_connectors/cctOpenDataClient (CctSuburbBillingSeries)
 *   - @/services/geminiService (geminiService)
 *   - @/config/complianceFlags (COCT_COMMERCIAL_CLEARANCE_APPROVED)
 *   - ./statutoryCitationRegistry (getStatutoryCitation)
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Created for parcel EPC & SANS 10400-XA compliance screener.
 *
 * AI AGENT NOTES:
 *   - Every EPC band, SANS 10400-XA score, and EDGE estimate is an indicative
 *     advisory screening and NEVER a legal EPC issued by a SANAS-accredited
 *     inspection body.
 *   - Always run geminiService.scrubParcelData() before serializing parcel
 *     context for LLM prompts.
 *   - Keep COCT_COMMERCIAL_CLEARANCE_APPROVED = false respected so CoCT ODP
 *     suburb telemetry is never redistributed as a commercial data product.
 * ============================================================
 */

import { calculateStatutoryBulk } from '@/services/ZoningEnvelopeMassingService';
import { calculateRoofAreaM2 } from '@/services/solar/SolarSiteService';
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

export interface EpcOccupancyMetadata {
  readonly code: EpcOccupancyClass;
  readonly label: string;
  readonly description: string;
  /** SANS 10400-XA / SANS 1544 Climatic Zone 4 (Cape Town) reference energy performance in kWh/m2/yr (Band D upper bound). */
  readonly zone4ReferenceKwhM2Yr: number;
  /** Typical indicative baseline intensity in kWh/m2/yr when neither user kWh nor suburb proxy is supplied. */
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

export interface SuburbElectricityBenchmark {
  suburb: string;
  annualizedSuburbTotalKwh: number;
  monthsSampled: number;
  /** Indicative per-building annual kWh proxy scaled from suburb baseline & building floor area. */
  estimatedBuildingAnnualKwh: number;
  commercialRedistributionAllowed: boolean;
  notice: string;
}

export interface SolarRenewableOffsetInput {
  /** Roof polygon coordinates in EPSG:4326 [lng, lat] rings (projected to UTM 34S via calculateRoofAreaM2). */
  roofPolygonCoordinates?: Position2D[][];
  /** Direct roof area override in m2 when polygon geometry is not supplied. */
  roofAreaM2Override?: number | null;
  /** Fallback parcel footprint/coverage area in m2 when no roof geometry is supplied. */
  fallbackFootprintAreaM2?: number | null;
  /** Optional PVGIS TMY dataset (uses annualGhKwhM2). */
  tmyDataset?: Pick<TmyDataset, 'annualGhKwhM2'> | null;
  /** Optional direct annual GHI override in kWh/m2/yr. */
  annualGhKwhM2Override?: number | null;
  /** Annual building electricity demand in kWh/yr. */
  annualElectricityKwh: number;
  /** Net building floor area in m2. */
  netFloorAreaM2: number;
  /** SANS 10400-XA Zone 4 reference intensity in kWh/m2/yr. */
  zone4ReferenceKwhM2Yr: number;
}

export interface SolarRenewableOffsetResult {
  roofAreaM2: number;
  roofAreaSource: 'utm34s_polygon' | 'user_override' | 'statutory_footprint_proxy';
  usableRoofAreaM2: number;
  annualGhKwhM2: number;
  irradianceSource: 'pvgis_tmy' | 'user_override' | 'cape_town_zone4_baseline';
  estimatedAnnualPvKwh: number;
  solarOffsetPercent: number;
  netAnnualElectricityKwh: number;
  netEnergyIntensityKwhM2Yr: number;
  /** Indicative 0-100 SANS 10400-XA renewable offset score. */
  sans10400XaSolarOffsetScore: number;
  sans10400XaIndicativeAligned: boolean;
  /** Indicative percentage reduction below SANS 10400-XA Zone 4 baseline after rooftop PV offset. */
  edgeEnergyReductionPercent: number;
  edge20PercentReady: boolean;
  advisoryLabel: string;
}

export interface EpcComplianceInput {
  occupancyClass: EpcOccupancyClass;
  ownershipType: EpcOwnershipType;
  /** Optional explicit net floor area override in m2. Takes precedence over calculateStatutoryBulk().gfaM2. */
  netFloorAreaM2Override?: number | null;
  /** Parcel land extent in m2 (used with zoningCode via calculateStatutoryBulk when netFloorAreaM2Override is omitted). */
  parcelAreaM2?: number | null;
  /** CoCT DMS zoning code (e.g. 'GB1', 'MU2', 'CO1'). */
  zoningCode?: string | null;
  /** User-entered annual electricity consumption in kWh/yr. */
  annualElectricityKwh?: number | null;
  /** Optional CoCT suburb electricity billing series for proxy estimation. */
  suburbBillingSeries?: CctSuburbBillingSeries | null;
  /** Optional roof polygon rings in EPSG:4326 [lng, lat] for UTM Zone 34S roof area math. */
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
  netFloorAreaM2: number;
  floorAreaSource: 'user_override' | 'statutory_bulk_gfa';
  statutoryBulkGfaM2: number | null;
  statutoryCoverageFootprintM2: number | null;
  applicableThresholdM2: number;
  mandatoryEpcTriggered: boolean;
  mandatoryStatusLabel: string;
  mandatoryStatusReason: string;
  annualElectricityKwh: number;
  electricitySource: 'user_entered' | 'coct_suburb_proxy' | 'zone4_occupancy_benchmark';
  energyIntensityKwhM2Yr: number;
  zone4ReferenceKwhM2Yr: number;
  referenceRatio: number;
  indicativeBand: EpcEnergyBand;
  indicativeBandLabel: string;
  solarOffset: SolarRenewableOffsetResult;
  suburbBenchmark: SuburbElectricityBenchmark | null;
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
 * Derives an annualized advisory electricity proxy from City of Cape Town suburb
 * electricity billing series. Respects COCT_COMMERCIAL_CLEARANCE_APPROVED = false.
 */
export function deriveSuburbElectricityBenchmarkKwh(
  series: CctSuburbBillingSeries | null | undefined,
  netFloorAreaM2: number,
  occupancyClass: EpcOccupancyClass
): SuburbElectricityBenchmark | null {
  if (!series || !series.available || !Array.isArray(series.points) || series.points.length === 0) {
    return null;
  }
  if (!Number.isFinite(netFloorAreaM2) || netFloorAreaM2 <= 0) {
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

  // Derive a conservative building-level advisory proxy anchored to the occupancy Zone 4
  // benchmark and softly modulated (±15%) by relative suburb electricity intensity.
  const meta = EPC_OCCUPANCY_CLASSES[occupancyClass];
  const suburbIntensityFactor = Math.min(
    1.15,
    Math.max(0.85, Math.log10(Math.max(10_000, annualizedSuburbTotalKwh)) / 7)
  );
  const estimatedBuildingAnnualKwh = Math.round(
    netFloorAreaM2 * meta.indicativeBenchmarkKwhM2Yr * suburbIntensityFactor
  );

  return {
    suburb: series.suburb,
    annualizedSuburbTotalKwh,
    monthsSampled,
    estimatedBuildingAnnualKwh,
    commercialRedistributionAllowed: COCT_COMMERCIAL_CLEARANCE_APPROVED,
    notice: COCT_ODP_SUBURB_TELEMETRY_NOTICE,
  };
}

/**
 * Calculates an indicative SANS 10400-XA rooftop solar offset score and EDGE 20%
 * energy reduction readiness estimate using UTM Zone 34S roof area and PVGIS GHI.
 */
export function calculateSolarRenewableOffset(
  input: SolarRenewableOffsetInput
): SolarRenewableOffsetResult {
  if (!Number.isFinite(input.netFloorAreaM2) || input.netFloorAreaM2 <= 0) {
    throw new Error(`Invalid netFloorAreaM2 for solar offset: ${input.netFloorAreaM2}`);
  }
  if (!Number.isFinite(input.annualElectricityKwh) || input.annualElectricityKwh < 0) {
    throw new Error(`Invalid annualElectricityKwh for solar offset: ${input.annualElectricityKwh}`);
  }

  let roofAreaM2 = 0;
  let roofAreaSource: SolarRenewableOffsetResult['roofAreaSource'] = 'statutory_footprint_proxy';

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

  if (roofAreaM2 <= 0) {
    const fallback =
      typeof input.fallbackFootprintAreaM2 === 'number' &&
      Number.isFinite(input.fallbackFootprintAreaM2) &&
      input.fallbackFootprintAreaM2 > 0
        ? input.fallbackFootprintAreaM2
        : input.netFloorAreaM2 * 0.5;
    roofAreaM2 = round2(fallback);
    roofAreaSource = 'statutory_footprint_proxy';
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

  // SANS 10400-XA indicative renewable offset score (0-100):
  // 25% total electrical load offset via rooftop PV scores 100/100; >= 15% offset
  // or net intensity <= Zone 4 reference indicates indicative alignment.
  const sans10400XaSolarOffsetScore = Math.min(100, Math.round((solarOffsetPercent / 25) * 100));
  const sans10400XaIndicativeAligned =
    solarOffsetPercent >= 15 || netEnergyIntensityKwhM2Yr <= input.zone4ReferenceKwhM2Yr;

  // EDGE 20% energy reduction estimate vs SANS 10400-XA Zone 4 reference baseline
  const baselineAnnualKwh = input.zone4ReferenceKwhM2Yr * input.netFloorAreaM2;
  const edgeEnergyReductionPercent =
    baselineAnnualKwh > 0
      ? round2(((baselineAnnualKwh - netAnnualElectricityKwh) / baselineAnnualKwh) * 100)
      : 0;
  const edge20PercentReady = edgeEnergyReductionPercent >= 20;

  return {
    roofAreaM2,
    roofAreaSource,
    usableRoofAreaM2,
    annualGhKwhM2,
    irradianceSource,
    estimatedAnnualPvKwh,
    solarOffsetPercent,
    netAnnualElectricityKwh,
    netEnergyIntensityKwhM2Yr,
    sans10400XaSolarOffsetScore,
    sans10400XaIndicativeAligned,
    edgeEnergyReductionPercent,
    edge20PercentReady,
    advisoryLabel:
      'Indicative advisory screening only — requires formal SANS 10400-XA rational design and EDGE audit verification.',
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

  let statutoryBulkGfaM2: number | null = null;
  let statutoryCoverageFootprintM2: number | null = null;

  if (
    typeof input.parcelAreaM2 === 'number' &&
    Number.isFinite(input.parcelAreaM2) &&
    input.parcelAreaM2 > 0
  ) {
    const bulk = calculateStatutoryBulk({
      parcelAreaM2: input.parcelAreaM2,
      zoningCode: input.zoningCode || 'GB1',
    });
    statutoryBulkGfaM2 = bulk.gfaM2;
    statutoryCoverageFootprintM2 = bulk.maxCoverageFootprintM2;
  }

  let netFloorAreaM2: number;
  let floorAreaSource: EpcComplianceResult['floorAreaSource'];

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
  } else if (statutoryBulkGfaM2 !== null && statutoryBulkGfaM2 > 0) {
    netFloorAreaM2 = round2(statutoryBulkGfaM2);
    floorAreaSource = 'statutory_bulk_gfa';
  } else {
    throw new Error(
      'Invalid or missing floor area: provide a positive netFloorAreaM2Override or valid parcelAreaM2.'
    );
  }

  const applicableThresholdM2 =
    input.ownershipType === 'public' ? EPC_THRESHOLDS_M2.public : EPC_THRESHOLDS_M2.private;
  const mandatoryEpcTriggered = netFloorAreaM2 > applicableThresholdM2;

  const mandatoryStatusLabel = mandatoryEpcTriggered
    ? 'Mandatory DMRE EPC Triggered (Indicative)'
    : 'Below Mandatory DMRE EPC Floor-Area Threshold (Indicative)';

  const mandatoryStatusReason = mandatoryEpcTriggered
    ? input.ownershipType === 'public'
      ? `Public / organ-of-state building net floor area (${netFloorAreaM2.toLocaleString('en-ZA')} m²) exceeds the 1,000 m² mandatory DMRE EPC display threshold under GN 700 of 2020 (SANS 1544).`
      : `Private ${input.occupancyClass} building net floor area (${netFloorAreaM2.toLocaleString('en-ZA')} m²) exceeds the 2,000 m² mandatory DMRE EPC display threshold under GN 700 of 2020 (SANS 1544).`
    : `Net floor area (${netFloorAreaM2.toLocaleString('en-ZA')} m²) does not exceed the ${applicableThresholdM2.toLocaleString('en-ZA')} m² ${input.ownershipType} building threshold under DMRE EPC Regulations (GN 700 of 2020).`;

  const suburbBenchmark = deriveSuburbElectricityBenchmarkKwh(
    input.suburbBillingSeries,
    netFloorAreaM2,
    input.occupancyClass
  );

  let annualElectricityKwh: number;
  let electricitySource: EpcComplianceResult['electricitySource'];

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
    annualElectricityKwh = Math.round(input.annualElectricityKwh);
    electricitySource = 'user_entered';
  } else if (suburbBenchmark) {
    annualElectricityKwh = suburbBenchmark.estimatedBuildingAnnualKwh;
    electricitySource = 'coct_suburb_proxy';
  } else {
    annualElectricityKwh = Math.round(netFloorAreaM2 * occupancyMeta.indicativeBenchmarkKwhM2Yr);
    electricitySource = 'zone4_occupancy_benchmark';
  }

  const energyIntensityKwhM2Yr = round2(annualElectricityKwh / netFloorAreaM2);
  const bandResult = classifySans1544Band(energyIntensityKwhM2Yr, input.occupancyClass);

  const solarOffset = calculateSolarRenewableOffset({
    roofPolygonCoordinates: input.roofPolygonCoordinates,
    roofAreaM2Override: input.roofAreaM2Override,
    fallbackFootprintAreaM2: statutoryCoverageFootprintM2,
    tmyDataset: input.tmyDataset,
    annualGhKwhM2Override: input.annualGhKwhM2Override,
    annualElectricityKwh,
    netFloorAreaM2,
    zone4ReferenceKwhM2Yr: occupancyMeta.zone4ReferenceKwhM2Yr,
  });

  const sans1544Citation = getStatutoryCitation('DMRE_EPC_SANS_1544');
  const sans10400XaCitation = getStatutoryCitation('SANS_10400_XA_ENERGY_USAGE');

  const disclaimers = [
    EPC_ADVISORY_DISCLAIMER,
    COCT_ODP_SUBURB_TELEMETRY_NOTICE,
  ];
  if (floorAreaSource === 'statutory_bulk_gfa') {
    disclaimers.push(
      'Net floor area is proxied from permissible CoCT DMS gross floor area (gfaM2). Supply measured net floor area for pre-audit precision.'
    );
  }

  return {
    occupancyClass: input.occupancyClass,
    occupancyLabel: occupancyMeta.label,
    ownershipType: input.ownershipType,
    climaticZone: 'Zone 4 — Cape Town (Temperate Coastal)',
    netFloorAreaM2,
    floorAreaSource,
    statutoryBulkGfaM2,
    statutoryCoverageFootprintM2,
    applicableThresholdM2,
    mandatoryEpcTriggered,
    mandatoryStatusLabel,
    mandatoryStatusReason,
    annualElectricityKwh,
    electricitySource,
    energyIntensityKwhM2Yr,
    zone4ReferenceKwhM2Yr: bandResult.referenceKwhM2Yr,
    referenceRatio: bandResult.ratio,
    indicativeBand: bandResult.band,
    indicativeBandLabel: bandResult.label,
    solarOffset,
    suburbBenchmark,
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
    netFloorAreaM2: number;
    mandatoryEpcTriggered: boolean;
    energyIntensityKwhM2Yr: number;
    indicativeBand: EpcEnergyBand;
    solarOffsetPercent: number;
    edgeEnergyReductionPercent: number;
    edge20PercentReady: boolean;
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
    mandatoryEpcTriggered: screening.mandatoryEpcTriggered,
    energyIntensityKwhM2Yr: screening.energyIntensityKwhM2Yr,
    indicativeBand: screening.indicativeBand,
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
