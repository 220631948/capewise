/**
 * ============================================================
 * FILE: src/services/permitwise/GeotechnicalScreeningService.ts
 * PURPOSE:
 *   Pure, deterministic geotechnical and basement excavation screening
 *   service for Cape Town parcels. Evaluates EPSG:4326 [lng, lat] coordinates
 *   against regional Cape Peninsula and Cape Flats geological units,
 *   computes indicative NHBRC / SANS 10400-H site classes, models basement
 *   excavation and retaining wall risks against groundwater depth and
 *   terrain slope, and emits structured shoring and dewatering advisories.
 *
 * RESPONSIBILITIES:
 *   - Enforce EPSG:4326 [lng, lat] coordinate validation and reject [0, 0]
 *     or out-of-bounds coordinates via extractValidLngLat
 *   - Classify mapped Cape Town parcels into Malmesbury Group shale,
 *     Table Mountain Group sandstone, Cape Granite Suite, or Quaternary
 *     Cape Flats sand using deterministic polygon lookup
 *   - Fail closed with UNKNOWN_COVERAGE whenever coordinates are missing,
 *     invalid, or outside mapped Cape Town geological polygons
 *   - Compute indicative NHBRC and SANS 10400-H foundation site classes
 *     (R, C/C1/C2, H/H1/H2, S/S1/S2, P)
 *   - Integrate baseline groundwater depth from evaluateFloodAndWaterTableRisk
 *     (src/services/riskService.ts) and Copernicus DEM GLO-30 slope inputs
 *   - Emit shoring advisories (battered cut, soil nailing, soldier piles,
 *     secant piles) and wellpoint dewatering alerts
 *   - Enforce strict safe-harbor language (never emitting clearance badges)
 *
 * ARCHITECTURE ROLE:
 *   Pure domain service in src/services/permitwise/ (zero network I/O),
 *   consumed by PermitWiseScreeningOrchestrator, UsgsSeismicProvider,
 *   FeasibilityDossierService, GeotechnicalScreeningCard, and /geotechnical.
 *
 * KEY ELEMENTS:
 *   - GeotechnicalScreeningService (screenParcel)
 *   - GeologicalUnitCode, NhbrcSiteClass, ShoringMethod, DewateringSeverity
 *   - GeotechnicalScreeningInput, GeotechnicalScreeningResult
 *
 * DEPENDENCIES:
 *   - @/utils/coordinateGuards (extractValidLngLat, NULL_ISLAND_EPSILON_1E4)
 *   - @/services/riskService (evaluateFloodAndWaterTableRisk)
 *   - ./statutoryCitationRegistry (getStatutoryCitation, formatStatutoryNotice)
 *
 * DATA FLOW:
 *   Input:  EPSG:4326 [lng, lat] coordinates, optional suburb, elevation,
 *           terrain slope, excavation depth, basement levels, retaining height
 *   Output: Deterministic GeotechnicalScreeningResult with site class,
 *           shoring advisory, dewatering alert, statutory triggers, and
 *           safe-harbor notice
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Created deterministic Cape Town geotechnical and basement
 *     excavation screening engine with fail-closed UNKNOWN_COVERAGE fallback.
 *
 * AI AGENT NOTES:
 *   - Keep this module 100% pure and free of network I/O or @turf/* imports
 *     so it runs deterministically on server and client bundles.
 *   - Never emit "geotech-clear", "no shoring needed", or "safe to excavate"
 *     strings anywhere in screening outputs.
 * ============================================================
 */

import {
  extractValidLngLat,
  NULL_ISLAND_EPSILON_1E4,
} from '@/utils/coordinateGuards';
import { evaluateFloodAndWaterTableRisk } from '@/services/riskService';
import {
  formatStatutoryNotice,
  getStatutoryCitation,
} from './statutoryCitationRegistry';

export type GeotechnicalCoverageStatus = 'MAPPED' | 'UNKNOWN_COVERAGE';

export type GeologicalUnitCode =
  | 'MALMESBURY_SHALE'
  | 'TABLE_MOUNTAIN_SANDSTONE'
  | 'CAPE_GRANITE'
  | 'QUATERNARY_CAPE_FLATS_SAND';

export type NhbrcSiteClass =
  | 'R'
  | 'C'
  | 'C1'
  | 'C2'
  | 'H'
  | 'H1'
  | 'H2'
  | 'S'
  | 'S1'
  | 'S2'
  | 'P'
  | 'UNKNOWN';

export type ShoringMethod =
  | 'BATTERED_CUT'
  | 'SOIL_NAILING'
  | 'SOLDIER_PILES'
  | 'SECANT_PILES'
  | 'SITE_INVESTIGATION_REQUIRED';

export type DewateringSeverity =
  | 'NONE'
  | 'WATCH'
  | 'REQUIRED'
  | 'CRITICAL'
  | 'UNKNOWN';

export type DewateringMethod =
  | 'WELLPOINT_DEWATERING'
  | 'DEEP_WELL_DEWATERING'
  | 'SUMP_PUMPING_MONITORING'
  | 'NONE_INDICATED'
  | 'UNVERIFIED';

export type SeismicAmplificationTier =
  | 'LOW_ROCK'
  | 'MODERATE_RESIDUAL'
  | 'HIGH_UNCONSOLIDATED_SAND'
  | 'UNVERIFIED';

export interface GeologicalUnitProfile {
  readonly code: GeologicalUnitCode;
  readonly name: string;
  readonly formationGroup: string;
  readonly lithologySummary: string;
  readonly typicalBedrockDepthM: string;
  readonly excavationCharacteristics: string;
  readonly seismicAmplification: SeismicAmplificationTier;
  readonly liquefactionSusceptibility: 'LOW' | 'MODERATE' | 'HIGH';
}

export interface GeotechnicalScreeningInput {
  /** Parcel coordinates in strict EPSG:4326 [longitude, latitude] order. */
  coordinates?: readonly [number, number] | [number, number] | null;
  suburb?: string | null;
  elevationM?: number | null;
  /** Terrain slope percentage (e.g. from Copernicus DEM GLO-30 / EarthEngineProvider). */
  slopePercentage?: number | null;
  floodHazardArea?: boolean | null;
  /** Planned excavation depth below natural ground level in metres. */
  excavationDepthM?: number | null;
  /** Planned number of basement levels (0..6). */
  basementLevels?: number | null;
  /** Planned retaining structure / earth bank height above natural ground level in metres. */
  retainingHeightM?: number | null;
}

export interface ShoringAdvisory {
  method: ShoringMethod;
  label: string;
  rationale: string;
  lateralSupportRequired: boolean;
  monitoringNotes: string[];
}

export interface DewateringAlert {
  triggered: boolean;
  severity: DewateringSeverity;
  method: DewateringMethod;
  estimatedWaterTableDepthM: number | null;
  waterTableDepthBand: string;
  clearanceToWaterTableM: number | null;
  summary: string;
  recommendations: string[];
}

export interface GeotechnicalStatutoryTrigger {
  code:
    | 'DMS_ITEM_126_RETAINING'
    | 'STEEP_SLOPE_GEOTECHNICAL'
    | 'SANS_10400_H_HIGH_RISK_FOUNDATION'
    | 'SANS_10400_H_DEWATERING_EXCAVATION';
  title: string;
  statute: string;
  notice: string;
}

export interface GeotechnicalScreeningResult {
  status: GeotechnicalCoverageStatus;
  coordinates: [number, number] | null;
  geologicalUnit: GeologicalUnitProfile | null;
  siteClass: NhbrcSiteClass;
  siteClassLabel: string;
  siteClassRationale: string;
  foundationGuidance: string;
  isHighRiskFoundation: boolean;
  excavationSummary: {
    plannedExcavationDepthM: number;
    effectiveExcavationDepthM: number;
    basementLevels: number;
    retainingHeightM: number;
    slopePercentage: number | null;
    elevationSourceNote: string;
  };
  shoringAdvisory: ShoringAdvisory;
  dewateringAlert: DewateringAlert;
  seismicAmplification: {
    tier: SeismicAmplificationTier;
    liquefactionSusceptibility: 'LOW' | 'MODERATE' | 'HIGH' | 'UNVERIFIED';
    advisory: string;
  };
  statutoryTriggers: GeotechnicalStatutoryTrigger[];
  dataSource: string;
  safeHarborNotice: string;
  evaluatedAt: string;
}

export const GEOTECHNICAL_SAFE_HARBOR_NOTICE =
  'Indicative desktop geotechnical screening only based on regional Cape Town geological domains and baseline water-table estimates. Desktop screening cannot replace a site-specific intrusive geotechnical investigation, trial pits, or rotary core boreholes certified by a registered Professional Engineer (PrEng, ECSA) or Professional Natural Scientist (PrSciNat, SACNASP) in terms of SANS 10400-H and the NHBRC Home Building Manual.';

export const GEOTECHNICAL_DATA_SOURCE =
  'CapeWise Regional Cape Peninsula & Cape Flats Lithology Domain Model (1:50 000 regional reference) + CoCT Catchment Water-Table Baseline + Copernicus DEM GLO-30 Slope Context';

export const GEOLOGICAL_UNIT_PROFILES: Readonly<Record<GeologicalUnitCode, GeologicalUnitProfile>> =
  Object.freeze({
    TABLE_MOUNTAIN_SANDSTONE: {
      code: 'TABLE_MOUNTAIN_SANDSTONE',
      name: 'Table Mountain Group Sandstone',
      formationGroup: 'Cape Supergroup (Peninsula & Graafwater Formations)',
      lithologySummary:
        'Hard, fractured quartzitic sandstone and quartz arenite bedrock with localized steep talus and colluvial boulder aprons along mountain flanks.',
      typicalBedrockDepthM: '0.3 m – 2.5 m (shallow outcrop; deeper in talus aprons)',
      excavationCharacteristics:
        'High rock-breaking or controlled blasting capex for basements; localized wedge instability along bedding joints on steep slopes.',
      seismicAmplification: 'LOW_ROCK',
      liquefactionSusceptibility: 'LOW',
    },
    CAPE_GRANITE: {
      code: 'CAPE_GRANITE',
      name: 'Cape Granite Suite',
      formationGroup: 'Cape Granite Suite (Peninsula & Kuilsrivier-Helderberg Plutons)',
      lithologySummary:
        'Coarse-grained porphyritic granite weathering deeply into collapsible sandy-clay saprolite containing unweathered corestone boulders.',
      typicalBedrockDepthM: '2.0 m – 12.0 m (highly variable corestone horizon)',
      excavationCharacteristics:
        'Corestone boulders obstruct augering and sheet-piling; weathered saprolite loses shear strength rapidly when saturated.',
      seismicAmplification: 'MODERATE_RESIDUAL',
      liquefactionSusceptibility: 'LOW',
    },
    MALMESBURY_SHALE: {
      code: 'MALMESBURY_SHALE',
      name: 'Malmesbury Group Shale',
      formationGroup: 'Malmesbury Group (Tygerberg Formation)',
      lithologySummary:
        'Steeply dipping hornfels, greywacke, and phyllitic shale overlain by residual silty clays exhibiting moderate-to-high seasonal heave potential.',
      typicalBedrockDepthM: '1.5 m – 6.0 m (highly weathered residual clay transition)',
      excavationCharacteristics:
        'Rippable weathered shale transitioning to hard hornfels; unfavourable bedding dip requires anchored lateral support along urban boundaries.',
      seismicAmplification: 'MODERATE_RESIDUAL',
      liquefactionSusceptibility: 'LOW',
    },
    QUATERNARY_CAPE_FLATS_SAND: {
      code: 'QUATERNARY_CAPE_FLATS_SAND',
      name: 'Quaternary Cape Flats Sand',
      formationGroup: 'Sandveld Group (Springfontyn & Witzand Formations)',
      lithologySummary:
        'Unconsolidated aeolian and marine quartzose sands with localized calcrete/ferricrete lenses overlying the shallow Cape Flats Aquifer.',
      typicalBedrockDepthM: '15.0 m – 40.0 m+ (deep unconsolidated sand cover)',
      excavationCharacteristics:
        'Running sand below the seasonal water table; zero unsupported vertical stand-up height; high dewatering and settlement sensitivity.',
      seismicAmplification: 'HIGH_UNCONSOLIDATED_SAND',
      liquefactionSusceptibility: 'HIGH',
    },
  });

interface GeologicalDomainPolygon {
  readonly id: string;
  readonly unit: GeologicalUnitCode;
  /** Priority order (lower checked first for nested Peninsula mountain/granite domains). */
  readonly priority: number;
  /** Closed ring of [lng, lat] coordinates in EPSG:4326. */
  readonly ring: ReadonlyArray<readonly [number, number]>;
}

/**
 * Regional Cape Peninsula and Cape Flats geological domain polygons in EPSG:4326 [lng, lat].
 * Evaluated in ascending priority so nested mountain sandstone and granite flanks override
 * broader basin domains. Coordinates outside all polygons fail closed to UNKNOWN_COVERAGE.
 */
const GEOLOGICAL_DOMAIN_POLYGONS: readonly GeologicalDomainPolygon[] = [
  // 1. Table Mountain massif, Devil's Peak, Twelve Apostles & Constantia Nek spine
  {
    id: 'tmg-table-mountain-massif',
    unit: 'TABLE_MOUNTAIN_SANDSTONE',
    priority: 10,
    ring: [
      [18.370, -33.998],
      [18.382, -33.952],
      [18.415, -33.948],
      [18.444, -33.956],
      [18.442, -33.988],
      [18.420, -34.012],
      [18.385, -34.015],
      [18.370, -33.998],
    ],
  },
  // 2. Southern Peninsula mountain spine (Chapman's Peak, Noordhoek Peak, Kalk Bay, Simon's Town, Cape Point)
  {
    id: 'tmg-southern-peninsula',
    unit: 'TABLE_MOUNTAIN_SANDSTONE',
    priority: 15,
    ring: [
      [18.340, -34.075],
      [18.455, -34.075],
      [18.490, -34.160],
      [18.500, -34.360],
      [18.350, -34.360],
      [18.315, -34.190],
      [18.340, -34.075],
    ],
  },
  // 3. Cape Granite Suite — Atlantic Seaboard granite flanks (Clifton, Camps Bay, Bantry Bay, Llandudno, Hout Bay)
  {
    id: 'granite-atlantic-seaboard',
    unit: 'CAPE_GRANITE',
    priority: 20,
    ring: [
      [18.320, -34.065],
      [18.358, -33.928],
      [18.386, -33.928],
      [18.382, -33.955],
      [18.372, -33.998],
      [18.390, -34.055],
      [18.350, -34.075],
      [18.320, -34.065],
    ],
  },
  // 4. Cape Granite Suite — Constantia / Tokai / Bishopscourt foothills
  {
    id: 'granite-constantia-foothills',
    unit: 'CAPE_GRANITE',
    priority: 22,
    ring: [
      [18.390, -34.055],
      [18.415, -33.995],
      [18.452, -33.998],
      [18.456, -34.068],
      [18.390, -34.068],
      [18.390, -34.055],
    ],
  },
  // 5. Cape Granite Suite — Helderberg / Somerset West / Gordon's Bay foothills
  {
    id: 'granite-helderberg',
    unit: 'CAPE_GRANITE',
    priority: 25,
    ring: [
      [18.780, -34.165],
      [18.810, -34.030],
      [18.920, -34.030],
      [18.920, -34.175],
      [18.780, -34.165],
    ],
  },
  // 6. Malmesbury Group Shale — Sea Point, Green Point, City Bowl, Southern Suburbs (Woodstock to Wynberg/Claremont)
  {
    id: 'malmesbury-city-bowl-southern-suburbs',
    unit: 'MALMESBURY_SHALE',
    priority: 30,
    ring: [
      [18.372, -33.928],
      [18.390, -33.898],
      [18.468, -33.908],
      [18.492, -33.940],
      [18.492, -34.018],
      [18.450, -34.020],
      [18.442, -33.956],
      [18.415, -33.948],
      [18.382, -33.952],
      [18.372, -33.928],
    ],
  },
  // 7. Malmesbury Group Shale — Tygerberg / Durbanville / Bellville / Parow hills
  {
    id: 'malmesbury-tygerberg-hills',
    unit: 'MALMESBURY_SHALE',
    priority: 35,
    ring: [
      [18.550, -33.910],
      [18.550, -33.760],
      [18.740, -33.760],
      [18.740, -33.925],
      [18.550, -33.910],
    ],
  },
  // 8. Quaternary Cape Flats Sand — Cape Flats, False Bay coast, Philippi, Mitchells Plain, Kuils River, Milnerton/Blouberg flats
  {
    id: 'quaternary-cape-flats-basin',
    unit: 'QUATERNARY_CAPE_FLATS_SAND',
    priority: 50,
    ring: [
      [18.440, -34.120],
      [18.450, -33.800],
      [18.560, -33.720],
      [18.780, -33.860],
      [18.810, -34.125],
      [18.620, -34.115],
      [18.440, -34.120],
    ],
  },
];

/**
 * Pure ray-casting point-in-polygon check in EPSG:4326 [lng, lat].
 */
function pointInRing(
  lng: number,
  lat: number,
  ring: ReadonlyArray<readonly [number, number]>
): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0];
    const yi = ring[i][1];
    const xj = ring[j][0];
    const yj = ring[j][1];

    const intersects =
      yi > lat !== yj > lat &&
      lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi;
    if (intersects) inside = !inside;
  }
  return inside;
}

function resolveGeologicalUnit(coords: [number, number]): GeologicalUnitProfile | null {
  const [lng, lat] = coords;
  const sorted = [...GEOLOGICAL_DOMAIN_POLYGONS].sort((a, b) => a.priority - b.priority);
  for (const poly of sorted) {
    if (pointInRing(lng, lat, poly.ring)) {
      return GEOLOGICAL_UNIT_PROFILES[poly.unit];
    }
  }
  return null;
}

function clampNonNegative(value: number | null | undefined, max: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return 0;
  return Math.min(max, Math.round(value * 100) / 100);
}

function classifyNhbrcSiteClass(params: {
  unit: GeologicalUnitCode;
  slopePercentage: number | null;
  waterTableDepthM: number | null;
  isLowLying: boolean;
  isFloodHazard: boolean;
}): {
  siteClass: NhbrcSiteClass;
  siteClassLabel: string;
  siteClassRationale: string;
  foundationGuidance: string;
  isHighRiskFoundation: boolean;
} {
  const slope = params.slopePercentage ?? 0;
  const wt = params.waterTableDepthM ?? 4.5;

  // Severe steep slope talus/colluvium or flood-inundated problem ground -> Class P
  if (slope > 25 && (params.unit === 'TABLE_MOUNTAIN_SANDSTONE' || params.unit === 'CAPE_GRANITE')) {
    return {
      siteClass: 'P',
      siteClassLabel: 'Class P — Problem Soil / Steep Slope Talus & Colluvium',
      siteClassRationale:
        'Steep terrain (>25% grade) on mountain-flank sandstone or granite carries heightened risk of colluvial boulder slip, perched seepage, and differential settlement.',
      foundationGuidance:
        'Commission a PrEng geotechnical slope-stability analysis and socketed pile or anchored retaining foundation design under SANS 10400-H.',
      isHighRiskFoundation: true,
    };
  }

  if (params.unit === 'TABLE_MOUNTAIN_SANDSTONE') {
    if (slope > 15) {
      return {
        siteClass: 'R',
        siteClassLabel: 'Class R — Stable Rock (Steep Fractured Sandstone Slope)',
        siteClassRationale:
          'Shallow Table Mountain Group quartzitic sandstone bedrock provides high bearing capacity, but steep slope geometry requires rock-joint stability verification.',
        foundationGuidance:
          'Verify rock-head depth across the full footprint; step strip footings into sound rock and design rock-bolted or engineered retaining cuts where required.',
        isHighRiskFoundation: false,
      };
    }
    return {
      siteClass: 'R',
      siteClassLabel: 'Class R — Stable Rock (Table Mountain Group Sandstone)',
      siteClassRationale:
        'Hard quartzitic sandstone bedrock typically lies at shallow depth with negligible heave or collapse potential.',
      foundationGuidance:
        'Confirm overburden thickness via trial pits; strip footings founded on sound rock are typical, with pneumatic/hydraulic rock-breaking allowances for basements.',
      isHighRiskFoundation: false,
    };
  }

  if (params.unit === 'MALMESBURY_SHALE') {
    if (wt <= 2.0 || params.isFloodHazard || slope > 20) {
      return {
        siteClass: 'H2',
        siteClassLabel: 'Class H2 — High Expansive / Heaving Residual Clay',
        siteClassRationale:
          'Weathered Malmesbury Group shale forms silty-clay residual horizons that exhibit elevated seasonal swell-shrink movement when coupled with shallow moisture or steep dip slopes.',
      foundationGuidance:
          'Design stiffened/cellular rafts or piled foundations socketed below the active clay zone into unweathered shale bedrock per SANS 10400-H and NHBRC guidelines.',
        isHighRiskFoundation: true,
      };
    }
    return {
      siteClass: 'H1',
      siteClassLabel: 'Class H1 — Moderate Expansive / Heaving Residual Clay',
      siteClassRationale:
        'Residual clay derived from weathered Malmesbury Group shale typically produces moderate differential heave (7.5–15 mm) unless articulated or founded on bedrock.',
      foundationGuidance:
        'Specify modified normal or stiffened strip/raft foundations with articulation joints, site drainage control, and PrEng verification of bedrock depth.',
      isHighRiskFoundation: false,
    };
  }

  if (params.unit === 'CAPE_GRANITE') {
    if (wt <= 2.0 || slope > 18) {
      return {
        siteClass: 'C2',
        siteClassLabel: 'Class C2 — High Collapsible / Compressible Decomposed Granite',
        siteClassRationale:
          'Deeply weathered Cape Granite saprolite with perched groundwater or steep flank drainage is susceptible to hydro-collapse and differential settlement around unweathered corestones.',
      foundationGuidance:
          'Verify saprolite depth and corestone distribution via rotary core boreholes; consider engineered soil rafts, dynamic compaction, or cased piling.',
        isHighRiskFoundation: true,
      };
    }
    return {
      siteClass: 'C1',
      siteClassLabel: 'Class C1 — Moderate Collapsible Decomposed Granite Saprolite',
      siteClassRationale:
        'Residual granitic sand and saprolite exhibit collapsible fabric upon wetting, with localized hard corestone boulders creating differential bearing conditions.',
      foundationGuidance:
        'Conduct in-situ DCP/SPT testing and collapse-potential oedometer tests; specify reinforced strip footings or engineered soil-raft mattresses.',
      isHighRiskFoundation: false,
    };
  }

  // QUATERNARY_CAPE_FLATS_SAND
  if (params.isFloodHazard || params.isLowLying || wt <= 1.5) {
    return {
      siteClass: 'S2',
      siteClassLabel: 'NHBRC Class S-2 — High Compressible / Saturated Cape Flats Sand',
      siteClassRationale:
        'Loose, saturated Quaternary Cape Flats sands within the shallow Cape Flats Aquifer catchment exhibit high settlement, running-sand instability, and seismic liquefaction risk.',
      foundationGuidance:
        'Specify stiffened/engineered rafts, ground improvement (vibro-compaction/stone columns), or driven/CFA piles with strict dewatering and hydrostatic uplift control.',
      isHighRiskFoundation: true,
    };
  }

  return {
    siteClass: 'C2',
    siteClassLabel: 'Class C2 — Loose Collapsible Aeolian Cape Flats Sand',
    siteClassRationale:
      'Unconsolidated Quaternary aeolian sands on the Cape Flats are prone to hydro-collapse and differential settlement under structural loads unless densified or piled.',
    foundationGuidance:
      'Verify density via CPT/SPT profiling; apply moisture-controlled compaction mattresses, stiffened rafts, or piled foundations per SANS 10400-H.',
    isHighRiskFoundation: true,
  };
}

function buildDewateringAlert(params: {
  effectiveExcavationDepthM: number;
  waterTableDepthM: number | null;
  waterTableDepthBand: string;
  unit: GeologicalUnitCode;
}): DewateringAlert {
  const { effectiveExcavationDepthM, waterTableDepthM, waterTableDepthBand, unit } = params;

  if (waterTableDepthM === null) {
    return {
      triggered: false,
      severity: 'UNKNOWN',
      method: 'UNVERIFIED',
      estimatedWaterTableDepthM: null,
      waterTableDepthBand,
      clearanceToWaterTableM: null,
      summary:
        'Groundwater depth could not be estimated for this parcel. Site-specific piezometer monitoring is required prior to basement design.',
      recommendations: [
        'Install standpipe piezometers during winter rainfall months to verify seasonal high water table.',
      ],
    };
  }

  const clearance = Math.round((waterTableDepthM - effectiveExcavationDepthM) * 100) / 100;

  if (effectiveExcavationDepthM <= 0) {
    return {
      triggered: false,
      severity: 'NONE',
      method: 'NONE_INDICATED',
      estimatedWaterTableDepthM: waterTableDepthM,
      waterTableDepthBand,
      clearanceToWaterTableM: clearance,
      summary: `No basement excavation depth entered. Baseline groundwater depth is estimated at ~${waterTableDepthM.toFixed(1)} m (${waterTableDepthBand}); verify seasonal water table before foundation trenching.`,
      recommendations: [
        'Confirm shallow winter groundwater and subsoil drainage requirements during trial-pit inspection.',
      ],
    };
  }

  if (clearance <= 0) {
    const drawdownM = Math.abs(clearance);
    const isCritical = drawdownM >= 2.0 || unit === 'QUATERNARY_CAPE_FLATS_SAND';
    const method: DewateringMethod =
      drawdownM > 4.5 ? 'DEEP_WELL_DEWATERING' : 'WELLPOINT_DEWATERING';
    return {
      triggered: true,
      severity: isCritical ? 'CRITICAL' : 'REQUIRED',
      method,
      estimatedWaterTableDepthM: waterTableDepthM,
      waterTableDepthBand,
      clearanceToWaterTableM: clearance,
      summary: `Planned excavation (${effectiveExcavationDepthM.toFixed(1)} m) intersects the estimated water table (~${waterTableDepthM.toFixed(1)} m, drawdown ~${drawdownM.toFixed(1)} m). Active ${method === 'DEEP_WELL_DEWATERING' ? 'deep-well' : 'wellpoint'} dewatering and watertight basement tanking are indicated.`,
      recommendations: [
        `Design ${method === 'DEEP_WELL_DEWATERING' ? 'deep-well' : 'multi-stage wellpoint'} dewatering with settlement monitoring on adjacent structures.`,
        'Verify hydrostatic uplift (buoyancy) resistance and crystalline/membrane basement waterproofing.',
        'Confirm City of Cape Town stormwater discharge permit and National Water Act Section 21(j) dewatering authorisation if groundwater abstraction is required.',
      ],
    };
  }

  if (clearance <= 1.0) {
    return {
      triggered: true,
      severity: 'WATCH',
      method:
        unit === 'QUATERNARY_CAPE_FLATS_SAND'
          ? 'WELLPOINT_DEWATERING'
          : 'SUMP_PUMPING_MONITORING',
      estimatedWaterTableDepthM: waterTableDepthM,
      waterTableDepthBand,
      clearanceToWaterTableM: clearance,
      summary: `Planned excavation (${effectiveExcavationDepthM.toFixed(1)} m) approaches within ${clearance.toFixed(1)} m of the estimated water table (~${waterTableDepthM.toFixed(1)} m). Winter rainfall rise may intersect the excavation floor.`,
      recommendations: [
        'Allow for seasonal winter water-table rise (0.5–1.2 m in Cape Town) via piezometer monitoring.',
        'Include contingency wellpoint or perimeter sump-pumping and sub-floor drainage blanket in basement capex.',
      ],
    };
  }

  return {
    triggered: false,
    severity: 'NONE',
    method: 'NONE_INDICATED',
    estimatedWaterTableDepthM: waterTableDepthM,
    waterTableDepthBand,
    clearanceToWaterTableM: clearance,
    summary: `Planned excavation (${effectiveExcavationDepthM.toFixed(1)} m) sits ~${clearance.toFixed(1)} m above the baseline water table (~${waterTableDepthM.toFixed(1)} m). Perched winter seepage remains possible and must be verified on site.`,
    recommendations: [
      'Verify absence of perched water tables along weathered rock/clay interfaces via trial pits or boreholes.',
    ],
  };
}

function buildShoringAdvisory(params: {
  unit: GeologicalUnitCode;
  effectiveExcavationDepthM: number;
  basementLevels: number;
  retainingHeightM: number;
  slopePercentage: number | null;
  dewatering: DewateringAlert;
}): ShoringAdvisory {
  const {
    unit,
    effectiveExcavationDepthM,
    basementLevels,
    retainingHeightM,
    slopePercentage,
    dewatering,
  } = params;
  const slope = slopePercentage ?? 0;

  if (effectiveExcavationDepthM <= 0 && retainingHeightM <= 0) {
    return {
      method: 'SITE_INVESTIGATION_REQUIRED',
      label: 'Site-Specific Foundation & Trench Verification Required',
      rationale:
        'No basement excavation or retaining wall height was specified. All foundation trenches and cut slopes still require PrEng or PrSciNat inspection under SANS 10400-H.',
      lateralSupportRequired: false,
      monitoringNotes: [
        'Confirm safe trench batter angles and neighbouring boundary setbacks before earthworks.',
      ],
    };
  }

  // Watertight secant piles when excavating below/near water table in sand or deep wet basements
  if (
    effectiveExcavationDepthM >= 2.0 &&
    dewatering.triggered &&
    (unit === 'QUATERNARY_CAPE_FLATS_SAND' || dewatering.severity === 'CRITICAL')
  ) {
    return {
      method: 'SECANT_PILES',
      label: 'Secant Pile Wall (Watertight Lateral Support)',
      rationale:
        'Excavation approaches or intersects groundwater in permeable/loose soils. Interlocking secant piles (or diaphragm wall) cut off groundwater inflow, prevent piping/running sand, and limit settlement on neighbouring properties.',
      lateralSupportRequired: true,
      monitoringNotes: [
        'Install inclinometers and optical survey targets on adjacent structures prior to excavation.',
        'Coordinate secant pile toe-in depth with PrEng dewatering drawdown modelling.',
      ],
    };
  }

  // Deep urban basement (>= 3.5 m or >= 2 basement levels) in shale, granite, or sandstone
  if (effectiveExcavationDepthM >= 3.5 || basementLevels >= 2) {
    return {
      method: 'SOLDIER_PILES',
      label: 'Soldier Piles with Shotcrete Lagging & Ground Anchors',
      rationale: `Multi-level or deep basement excavation (${effectiveExcavationDepthM.toFixed(1)} m) in ${GEOLOGICAL_UNIT_PROFILES[unit].name} typically requires soldier piles (or contiguous CFA/rotary piles) with temporary ground anchors and shotcrete arches.`,
      lateralSupportRequired: true,
      monitoringNotes: [
        'Obtain neighbour wayleave consent if temporary ground anchors encroach beyond cadastral boundaries.',
        'Verify rock-head / corestone obstruction allowances in piling tender documentation.',
      ],
    };
  }

  // Steep slope or retaining cut > 1.5 m
  if (slope > 18 || retainingHeightM > 1.5) {
    return {
      method: 'SOIL_NAILING',
      label: 'Soil Nailing with Shotcrete Facing & Sub-Horizontal Drains',
      rationale: `Sloped cut face (${slope > 0 ? `${slope.toFixed(0)}% slope` : 'cut bank'}) or retaining structure (${retainingHeightM.toFixed(1)} m) in ${GEOLOGICAL_UNIT_PROFILES[unit].name} is suited to top-down soil nailing and reinforced shotcrete facing, subject to PrEng stability design.`,
      lateralSupportRequired: true,
      monitoringNotes: [
        'Provide sub-horizontal weep drains to relieve pore-water pressure behind the facing.',
        'Verify CoCT MPBL Schedule 3 (DMS) Item 126 compliance for retaining structures exceeding 1.5 m.',
      ],
    };
  }

  // Shallow excavation (> 0 and < 3.5 m) above water table with low slope
  return {
    method: 'BATTERED_CUT',
    label: 'Temporary Battered Open Cut (Where Boundary Space Permits)',
    rationale: `Shallow excavation (${effectiveExcavationDepthM.toFixed(1)} m) above the baseline water table may allow a temporary battered open cut if cadastral setbacks permit; otherwise install engineered lateral support.`,
    lateralSupportRequired: effectiveExcavationDepthM >= 1.5,
    monitoringNotes: [
      'Do not leave vertical faces unsupported near boundaries or surcharged driveways; verify batter angle with a PrEng.',
      'Protect cut faces from Cape Town winter rainfall erosion and perched seepage.',
    ],
  };
}

function buildStatutoryTriggers(params: {
  slopePercentage: number | null;
  retainingHeightM: number;
  isHighRiskFoundation: boolean;
  siteClass: NhbrcSiteClass;
  dewatering: DewateringAlert;
}): GeotechnicalStatutoryTrigger[] {
  const triggers: GeotechnicalStatutoryTrigger[] = [];

  if (params.retainingHeightM > 1.5) {
    triggers.push({
      code: 'DMS_ITEM_126_RETAINING',
      title: 'Retaining Structure / Earth Bank Exceeds 1.5 m (DMS Item 126)',
      statute: getStatutoryCitation('DMS_ITEM_126_RETAINING_STRUCTURES').fullCitation,
      notice: formatStatutoryNotice(
        'DMS_ITEM_126_RETAINING_STRUCTURES',
        `Planned retaining height (${params.retainingHeightM.toFixed(1)} m) exceeds 1.5 m above natural ground level; municipal approval and PrEng structural certification are required.`
      ),
    });
  }

  if (params.slopePercentage !== null && params.slopePercentage > 25) {
    triggers.push({
      code: 'STEEP_SLOPE_GEOTECHNICAL',
      title: 'Steep Topographic Slope (>25% Grade)',
      statute: getStatutoryCitation('STEEP_SLOPE_GEOTECHNICAL').fullCitation,
      notice: formatStatutoryNotice(
        'STEEP_SLOPE_GEOTECHNICAL',
        `Site slope (${params.slopePercentage.toFixed(1)}%) exceeds 25%; certified geotechnical slope-stability and foundation engineering investigation is required.`
      ),
    });
  }

  if (params.isHighRiskFoundation) {
    triggers.push({
      code: 'SANS_10400_H_HIGH_RISK_FOUNDATION',
      title: `High-Risk Foundation Site Class (${params.siteClass})`,
      statute: getStatutoryCitation('NHBRC_SITE_CLASSIFICATION').fullCitation,
      notice: formatStatutoryNotice(
        'NHBRC_SITE_CLASSIFICATION',
        `Indicative site class ${params.siteClass} requires a competent person (PrEng / PrSciNat) geotechnical investigation and rational foundation design under SANS 10400-H.`
      ),
    });
  }

  if (params.dewatering.triggered) {
    triggers.push({
      code: 'SANS_10400_H_DEWATERING_EXCAVATION',
      title: 'Basement Excavation Dewatering & Lateral Support Trigger',
      statute: getStatutoryCitation('NBR_PART_H_FOUNDATIONS').fullCitation,
      notice: formatStatutoryNotice(
        'NBR_PART_H_FOUNDATIONS',
        'Planned excavation approaches or intersects the estimated water table; engineered lateral support, dewatering design, and neighbouring settlement monitoring are required.'
      ),
    });
  }

  return triggers;
}

export class GeotechnicalScreeningService {
  /**
   * Deterministically screen a Cape Town parcel for regional geological unit,
   * indicative NHBRC / SANS 10400-H site class, basement excavation shoring,
   * wellpoint dewatering risk, seismic soil amplification, and statutory gates.
   *
   * Fails closed with status: 'UNKNOWN_COVERAGE' when coordinates are missing,
   * invalid, Null-Island [0, 0], or outside mapped Cape Town geological polygons.
   */
  public static screenParcel(
    input: GeotechnicalScreeningInput
  ): GeotechnicalScreeningResult {
    const evaluatedAt = new Date().toISOString();
    const plannedExcavationDepthM = clampNonNegative(input.excavationDepthM, 30);
    const basementLevels = Math.min(6, Math.max(0, Math.floor(input.basementLevels ?? 0)));
    const effectiveExcavationDepthM =
      plannedExcavationDepthM > 0
        ? plannedExcavationDepthM
        : basementLevels > 0
          ? Math.round(basementLevels * 3.2 * 100) / 100
          : 0;
    const retainingHeightM = clampNonNegative(input.retainingHeightM, 20);
    const slopePercentage =
      typeof input.slopePercentage === 'number' && Number.isFinite(input.slopePercentage)
        ? Math.max(0, Math.min(100, Math.round(input.slopePercentage * 10) / 10))
        : null;

    const elevationSourceNote =
      slopePercentage !== null
        ? 'Terrain slope supplied from Copernicus DEM GLO-30 / site topographic context'
        : 'Terrain slope not supplied; verify site gradient against Copernicus DEM GLO-30 and land surveyor contours';

    // Strict EPSG:4326 [lng, lat] validation + Null-Island [0, 0] rejection
    const validCoords = extractValidLngLat(
      input.coordinates ? [input.coordinates[0], input.coordinates[1]] : null,
      NULL_ISLAND_EPSILON_1E4
    );

    const geologicalUnit = validCoords ? resolveGeologicalUnit(validCoords) : null;

    if (!validCoords || !geologicalUnit) {
      const reasonDetail = !validCoords
        ? 'Valid EPSG:4326 [longitude, latitude] parcel coordinates were not supplied or were rejected.'
        : 'Parcel coordinates fall outside the mapped Cape Peninsula and Cape Flats regional geological coverage.';

      const unknownTriggers: GeotechnicalStatutoryTrigger[] = [];
      if (retainingHeightM > 1.5) {
        unknownTriggers.push({
          code: 'DMS_ITEM_126_RETAINING',
          title: 'Retaining Structure / Earth Bank Exceeds 1.5 m (DMS Item 126)',
          statute: getStatutoryCitation('DMS_ITEM_126_RETAINING_STRUCTURES').fullCitation,
          notice: formatStatutoryNotice(
            'DMS_ITEM_126_RETAINING_STRUCTURES',
            `Planned retaining height (${retainingHeightM.toFixed(1)} m) exceeds 1.5 m above natural ground level; municipal approval and PrEng structural certification are required.`
          ),
        });
      }
      if (slopePercentage !== null && slopePercentage > 25) {
        unknownTriggers.push({
          code: 'STEEP_SLOPE_GEOTECHNICAL',
          title: 'Steep Topographic Slope (>25% Grade)',
          statute: getStatutoryCitation('STEEP_SLOPE_GEOTECHNICAL').fullCitation,
          notice: formatStatutoryNotice(
            'STEEP_SLOPE_GEOTECHNICAL',
            `Site slope (${slopePercentage.toFixed(1)}%) exceeds 25%; certified geotechnical slope-stability and foundation engineering investigation is required.`
          ),
        });
      }

      return {
        status: 'UNKNOWN_COVERAGE',
        coordinates: validCoords,
        geologicalUnit: null,
        siteClass: 'UNKNOWN',
        siteClassLabel: 'Unmapped / Unknown Coverage — Site Investigation Required',
        siteClassRationale: `${reasonDetail} Automated NHBRC site classification cannot be attested.`,
        foundationGuidance:
          'Commission a site-specific geotechnical investigation by a registered PrEng (ECSA) or PrSciNat (SACNASP) before foundation or excavation design.',
        isHighRiskFoundation: false,
        excavationSummary: {
          plannedExcavationDepthM,
          effectiveExcavationDepthM,
          basementLevels,
          retainingHeightM,
          slopePercentage,
          elevationSourceNote,
        },
        shoringAdvisory: {
          method: 'SITE_INVESTIGATION_REQUIRED',
          label: 'Site-Specific PrEng / PrSciNat Investigation Required',
          rationale: `${reasonDetail} Shoring and lateral support method cannot be inferred without mapped regional geology and site boreholes.`,
          lateralSupportRequired: effectiveExcavationDepthM >= 1.5 || retainingHeightM > 1.5,
          monitoringNotes: [
            'Commission intrusive geotechnical investigation before any excavation or retaining wall design.',
          ],
        },
        dewateringAlert: {
          triggered: false,
          severity: 'UNKNOWN',
          method: 'UNVERIFIED',
          estimatedWaterTableDepthM: null,
          waterTableDepthBand: 'Unverified (Outside Mapped Coverage)',
          clearanceToWaterTableM: null,
          summary: `${reasonDetail} Groundwater depth and dewatering requirements are unverified.`,
          recommendations: [
            'Verify groundwater table depth and permeability with a registered hydrogeologist or geotechnical engineer.',
          ],
        },
        seismicAmplification: {
          tier: 'UNVERIFIED',
          liquefactionSusceptibility: 'UNVERIFIED',
          advisory:
            'Local soil/bedrock seismic amplification could not be attested outside mapped Cape Town geological domains; commission a site-specific PrEng/PrSciNat geotechnical study.',
        },
        statutoryTriggers: unknownTriggers,
        dataSource: GEOTECHNICAL_DATA_SOURCE,
        safeHarborNotice: GEOTECHNICAL_SAFE_HARBOR_NOTICE,
        evaluatedAt,
      };
    }

    // Integrate groundwater table depth from riskService.ts
    const floodAndWater = evaluateFloodAndWaterTableRisk(
      input.suburb ?? null,
      input.elevationM ?? null,
      input.floodHazardArea ?? null,
      validCoords
    );

    let waterTableDepthM = floodAndWater.waterTableDepthM;
    let waterTableDepthBand: string = floodAndWater.waterTableDepthEstimate;

    // Refine water-table depth for Quaternary Cape Flats sand when elevation is not high
    if (
      geologicalUnit.code === 'QUATERNARY_CAPE_FLATS_SAND' &&
      waterTableDepthM !== null &&
      waterTableDepthM > 2.4 &&
      (input.elevationM === undefined || input.elevationM === null || input.elevationM <= 30)
    ) {
      waterTableDepthM = 2.0;
      waterTableDepthBand = '1.5m - 3.0m (Moderate)';
    }

    const siteClassification = classifyNhbrcSiteClass({
      unit: geologicalUnit.code,
      slopePercentage,
      waterTableDepthM,
      isLowLying: floodAndWater.isLowLyingCatchment,
      isFloodHazard: floodAndWater.isFloodHazardArea,
    });

    const dewateringAlert = buildDewateringAlert({
      effectiveExcavationDepthM,
      waterTableDepthM,
      waterTableDepthBand,
      unit: geologicalUnit.code,
    });

    const shoringAdvisory = buildShoringAdvisory({
      unit: geologicalUnit.code,
      effectiveExcavationDepthM,
      basementLevels,
      retainingHeightM,
      slopePercentage,
      dewatering: dewateringAlert,
    });

    const statutoryTriggers = buildStatutoryTriggers({
      slopePercentage,
      retainingHeightM,
      isHighRiskFoundation: siteClassification.isHighRiskFoundation,
      siteClass: siteClassification.siteClass,
      dewatering: dewateringAlert,
    });

    const seismicAdvisoryByTier: Record<Exclude<SeismicAmplificationTier, 'UNVERIFIED'>, string> = {
      LOW_ROCK: `Attested ${geologicalUnit.name} (indicative Class ${siteClassification.siteClass}) provides stiff bedrock founding with low seismic ground-motion amplification and low liquefaction susceptibility.`,
      MODERATE_RESIDUAL: `Attested ${geologicalUnit.name} (indicative Class ${siteClassification.siteClass}) exhibits moderate seismic amplification across weathered residual clay/saprolite horizons; verify shear-wave velocity and SANS 10160-4 site class.`,
      HIGH_UNCONSOLIDATED_SAND: `Attested ${geologicalUnit.name} (indicative Class ${siteClassification.siteClass}) presents elevated soft-soil seismic amplification and high liquefaction susceptibility where saturated; SANS 10160-4 dynamic soil verification is advised.`,
    };

    const tier = geologicalUnit.seismicAmplification as Exclude<
      SeismicAmplificationTier,
      'UNVERIFIED'
    >;

    return {
      status: 'MAPPED',
      coordinates: validCoords,
      geologicalUnit,
      siteClass: siteClassification.siteClass,
      siteClassLabel: siteClassification.siteClassLabel,
      siteClassRationale: siteClassification.siteClassRationale,
      foundationGuidance: siteClassification.foundationGuidance,
      isHighRiskFoundation: siteClassification.isHighRiskFoundation,
      excavationSummary: {
        plannedExcavationDepthM,
        effectiveExcavationDepthM,
        basementLevels,
        retainingHeightM,
        slopePercentage,
        elevationSourceNote,
      },
      shoringAdvisory,
      dewateringAlert,
      seismicAmplification: {
        tier,
        liquefactionSusceptibility: geologicalUnit.liquefactionSusceptibility,
        advisory: seismicAdvisoryByTier[tier],
      },
      statutoryTriggers,
      dataSource: GEOTECHNICAL_DATA_SOURCE,
      safeHarborNotice: GEOTECHNICAL_SAFE_HARBOR_NOTICE,
      evaluatedAt,
    };
  }
}
