/**
 * ============================================================
 * FILE: src/services/PropertySpatialContextService.ts
 * PURPOSE:
 *   Flagship property-centric spatial context assembler for CapeWise.
 *   Fulfills Sections 31 and 68 of the geospatial intelligence mission by
 *   synthesizing statutory property cadastre, municipal valuation, environmental
 *   hazards (weather, wildfire, seismic), Copernicus Sentinel-2 Earth Observation
 *   (NDVI, canopy health, urban heat resilience), transport accessibility, and legal
 *   provenance into a single unified property intelligence dossier.
 *
 * RESPONSIBILITIES:
 *   - Assemble holistic property intelligence dossier for any selected Cape Town parcel
 *   - Coordinate parallel queries to Open-Meteo, NASA FIRMS, USGS, STAC Sentinel-2, and Overpass providers
 *   - Calculate composite environmental and transport vulnerability scores
 *   - Attach explicit statutory provenance, license tags, and attribution metadata
 *   - Enforce EPSG:4326 coordinate invariants and Null-Island [0,0] rejection guardrails
 *   - Fail soft on individual provider outages to ensure map drawers never crash
 *
 * ARCHITECTURE ROLE:
 *   Central intelligence aggregator consumed by RightDetailDrawer,
 *   UnifiedIntelligenceRail, ValuationAppealStudioDrawer, and /api/context/property-dossier.
 *
 * KEY ELEMENTS:
 *   - PropertySpatialDossier interface
 *   - DossierProvenanceItem interface
 *   - PropertySpatialContextService class and exported singleton
 *   - assemblePropertyDossier(params) async workflow
 *
 * DEPENDENCIES:
 *   - @/services/DataGovernor (dataGovernor, DataLifecycleState)
 *   - @/services/geospatialProviders/GeospatialProviderRegistry (geospatialProviderRegistry)
 *   - @/services/geospatialProviders/StacSentinelProvider (PropertyEarthObservationSummary)
 *   - @/services/SpatialComputationService (coctFY2025)
 *
 * DATA FLOW:
 *   Input:
 *     erfNumber, WGS84 [longitude, latitude], address, suburb, zoningCode, marketValuationZar
 *   Output:
 *     PropertySpatialDossier with environmental, Earth Observation, transport, zoning, and provenance layers
 *
 * CHANGE NOTES:
 *   - Created to fulfill Section 31 (Property-Centric Intelligence) & Section 68 (Final Vision)
 *   - Zero external credentials exposed to client; routed through DataGovernor
 *   - Strict fail-soft behavior: missing weather/fire feeds do not block cadastre valuation
 *   - Enforces Number.isFinite coordinate bounds validation rejecting NaN / non-finite inputs
 *   - Incorporates low-lying Cape Flats catchment baseline (Cafda / Retreat / Lotus River) for flood index
 *   - Generates risk flags for car-dependent transit access constraints (transitScore < 40)
 *   - 2026-12-28: Map wildfire and seismic provenance confidence strictly from
 *     DataLifecycleState (LIVE/CACHED -> CONFIRMED, STALE -> PROBABLE, UNAVAILABLE -> INFERRED).
 *   - 2026-09-10: Integrated Sentinel-2 Earth Observation (NDVI, canopy vigor, heat resilience)
 *     and statutory Copernicus/ESA open access license into dossier provenance.
 *   - 2026-12-28: Fail-closed valuation & statutory provenance (no R2.5M fallback; UNVERIFIED/UNAVAILABLE
 *     when valuation or erf identity is unverified from an authoritative source); removed 6-suburb
 *     flood heuristic in favor of UNVERIFIED municipal floodline status + separate Open-Meteo
 *     precipitation advisory.
 *   - 2026-12-29: Made parcel identity and statutory planning fields nullable so missing
 *     parcel data stays null, coctFY2025 runs only with valuation + zoning, and unresolved
 *     cadastre provenance reports UNVERIFIED.
 *
 * AI AGENT NOTES:
 *   - Never omit statutory CoCT advisory disclaimers on municipal rates
 *   - Coordinates must strictly adhere to EPSG:4326 [longitude, latitude]
 *   - Provenance items must document actual upstream licenses (ODbL, CC BY 4.0, CC0, Copernicus)
 * ============================================================
 */

import type { DataLifecycleState } from '@/services/DataGovernor';
import { GeospatialProviderRegistry } from '@/services/geospatialProviders/GeospatialProviderRegistry';
import { coctFY2025 } from '@/services/SpatialComputationService';
import type { OpenMeteoWeatherObservation } from '@/services/geospatialProviders/OpenMeteoWeatherProvider';
import type { PropertyFireRiskSummary } from '@/services/geospatialProviders/FirmsFireProvider';
import type { PropertySeismicRiskSummary } from '@/services/geospatialProviders/UsgsSeismicProvider';
import type { PropertyTransitSummary } from '@/services/geospatialProviders/OsmTransportProvider';
import type { PropertyEarthObservationSummary } from '@/services/geospatialProviders/StacSentinelProvider';

export interface DossierProvenanceItem {
  layer: string;
  source: string;
  license: string;
  attribution: string;
  lifecycleState: DataLifecycleState;
  retrievedAt: string;
  confidence: 'CONFIRMED' | 'CORROBORATED' | 'PROBABLE' | 'INFERRED' | 'UNVERIFIED';
}

export interface FloodLineExposureStatus {
  status: 'UNVERIFIED' | 'DATA_NOT_RELEASED';
  disclaimer: string;
}

export interface PrecipitationAdvisory {
  level: 'NONE' | 'MODERATE' | 'ELEVATED' | 'HIGH' | 'UNAVAILABLE';
  precipitationMm: number | null;
  message: string;
}

export interface PropertySpatialDossier {
  propertyIdentity: {
    erfNumber: string | null;
    suburb: string | null;
    address: string | null;
    coordinates: [number, number]; // [lon, lat]
    assembledAt: string;
  };
  statutoryPlanning: {
    zoningCode: string | null;
    zoningDescription: string | null;
    municipalValuationZar: number | null;
    estimatedMonthlyRatesZar: number | null;
    applicableRebateZar: number | null;
    statutoryRatesBand: string | null;
  };
  environmentalContext: {
    weather: OpenMeteoWeatherObservation | null;
    fireRisk: PropertyFireRiskSummary | null;
    seismicRisk: PropertySeismicRiskSummary | null;
    earthObservation: PropertyEarthObservationSummary | null;
    floodVulnerabilityIndex: 'UNVERIFIED' | 'LOW' | 'MODERATE' | 'ELEVATED' | 'HIGH';
    floodLineExposure: FloodLineExposureStatus;
    precipitationAdvisory: PrecipitationAdvisory;
  };
  transportAccessibility: PropertyTransitSummary | null;
  compositeIntelligence: {
    compositeScore: number; // 0-100 overall score
    primaryOpportunities: string[];
    primaryRiskFlags: string[];
  };
  provenanceTrail: DossierProvenanceItem[];
}

export interface AssembleDossierParams {
  erfNumber?: string | null;
  coordinates: [number, number]; // [longitude, latitude]
  address?: string | null;
  suburb?: string | null;
  zoningCode?: string | null;
  marketValuationZar?: number | null;
  statutorySourceVerified?: boolean;
}

export type DossierProvenanceHeaderValue =
  | 'verified-multi-provider'
  | 'unverified-partial'
  | 'unverified';

export function deriveDossierProvenanceHeader(
  dossier: PropertySpatialDossier
): DossierProvenanceHeaderValue {
  const statutoryLayer = dossier.provenanceTrail[0];
  const hasVerifiedStatutory =
    statutoryLayer?.confidence === 'CONFIRMED' &&
    dossier.statutoryPlanning.municipalValuationZar !== null;
  const hasConfirmedProvider = dossier.provenanceTrail.some(
    (item) => item.confidence === 'CONFIRMED' || item.confidence === 'CORROBORATED'
  );
  const allConfirmed =
    dossier.provenanceTrail.length > 0 &&
    dossier.provenanceTrail.every(
      (item) => item.confidence === 'CONFIRMED' || item.confidence === 'CORROBORATED'
    );

  if (hasVerifiedStatutory && allConfirmed) {
    return 'verified-multi-provider';
  }
  if (hasConfirmedProvider) {
    return 'unverified-partial';
  }
  return 'unverified';
}

function resolveHazardConfidence(state: DataLifecycleState): DossierProvenanceItem['confidence'] {
  if (state === 'LIVE' || state === 'CACHED') {
    return 'CONFIRMED';
  }
  if (state === 'STALE') {
    return 'PROBABLE';
  }
  return 'INFERRED';
}

export class PropertySpatialContextService {
  private static instance: PropertySpatialContextService | null = null;
  private registry: GeospatialProviderRegistry;

  private constructor() {
    this.registry = GeospatialProviderRegistry.getInstance();
  }

  public static getInstance(): PropertySpatialContextService {
    if (!PropertySpatialContextService.instance) {
      PropertySpatialContextService.instance = new PropertySpatialContextService();
    }
    return PropertySpatialContextService.instance;
  }

  /**
   * Assembles a comprehensive spatial intelligence dossier for a selected property parcel.
   */
  public async assemblePropertyDossier(params: AssembleDossierParams): Promise<PropertySpatialDossier> {
    const [lon, lat] = params.coordinates;

    // Strict EPSG:4326, finite coordinate, and Null-Island guardrail
    if (!Number.isFinite(lon) || !Number.isFinite(lat)) {
      throw new Error(`SpatialBoundaryFailure: Coordinates [${lon}, ${lat}] must be finite numbers.`);
    }
    if (Math.abs(lon) < 0.001 && Math.abs(lat) < 0.001) {
      throw new Error('SpatialThresholdFailure: Null-Island coordinates [0,0] strictly rejected.');
    }
    if (lon < -180 || lon > 180 || lat < -90 || lat > 90) {
      throw new Error(`SpatialBoundaryFailure: Coordinates [${lon}, ${lat}] out of valid geographic bounds.`);
    }

    const normalizeOptionalString = (value?: string | null): string | null => {
      if (typeof value !== 'string') return null;
      const trimmed = value.trim();
      return trimmed.length > 0 ? trimmed : null;
    };

    const erf = normalizeOptionalString(params.erfNumber);
    const hasErfIdentity =
      erf !== null &&
      erf.toUpperCase() !== 'UNKNOWN' &&
      erf.toUpperCase() !== 'UNKNOWN_ERF';
    const suburb = normalizeOptionalString(params.suburb);
    const address = normalizeOptionalString(params.address);
    const zoning = normalizeOptionalString(params.zoningCode);
    const valuation =
      typeof params.marketValuationZar === 'number' &&
      Number.isFinite(params.marketValuationZar) &&
      params.marketValuationZar > 0
        ? params.marketValuationZar
        : null;

    // 1. Statutory municipal calculations via canonical coctFY2025() only when both valuation and zoning are present
    const ratesResult = valuation !== null && zoning !== null ? coctFY2025(valuation, zoning) : null;

    // 2. Parallel fetch across external providers with fail-soft guarantees
    const weatherProvider = this.registry.getWeatherProvider();
    const fireProvider = this.registry.getFireProvider();
    const seismicProvider = this.registry.getSeismicProvider();
    const transportProvider = this.registry.getTransportProvider();
    const eoProvider = this.registry.getStacSentinelProvider();

    const [weatherRes, fireRes, seismicRes, transportRes, eoRes] = await Promise.allSettled([
      weatherProvider ? weatherProvider.getObservation(lon, lat) : Promise.reject('Weather provider unconfigured'),
      fireProvider ? fireProvider.getPropertyFireRisk(lon, lat) : Promise.reject('Fire provider unconfigured'),
      seismicProvider ? seismicProvider.getPropertySeismicRisk(lon, lat) : Promise.reject('Seismic provider unconfigured'),
      transportProvider ? transportProvider.getPropertyTransitSummary(lon, lat, 800) : Promise.reject('Transport provider unconfigured'),
      eoProvider ? eoProvider.getParcelObservation(lon, lat) : Promise.reject('EO provider unconfigured')
    ]);

    const weatherData = weatherRes.status === 'fulfilled' ? weatherRes.value.data : null;
    const weatherState = weatherRes.status === 'fulfilled' ? weatherRes.value.state : 'UNAVAILABLE';

    const fireData = fireRes.status === 'fulfilled' ? fireRes.value.data : null;
    const fireState = fireRes.status === 'fulfilled' ? fireRes.value.state : 'UNAVAILABLE';

    const seismicData = seismicRes.status === 'fulfilled' ? seismicRes.value.data : null;
    const seismicState = seismicRes.status === 'fulfilled' ? seismicRes.value.state : 'UNAVAILABLE';

    const transportData = transportRes.status === 'fulfilled' ? transportRes.value.data : null;
    const transportState = transportRes.status === 'fulfilled' ? transportRes.value.state : 'UNAVAILABLE';

    const eoData = eoRes.status === 'fulfilled' ? eoRes.value.data : null;
    const eoState = eoRes.status === 'fulfilled' ? eoRes.value.state : 'UNAVAILABLE';

    // 3. Statutory municipal floodline status fails closed (UNVERIFIED);
    //    report Open-Meteo rainfall separately as a live precipitation advisory.
    const floodIndex = 'UNVERIFIED' as const;
    const floodLineExposure: FloodLineExposureStatus = {
      status: 'UNVERIFIED',
      disclaimer:
        'Official 1:100yr Municipal Flood Line Data Not Released in City Open Data Portal — Site-specific hydrological engineering assessment required.'
    };

    let precipitationAdvisory: PrecipitationAdvisory;
    if (!weatherData) {
      precipitationAdvisory = {
        level: 'UNAVAILABLE',
        precipitationMm: null,
        message: 'Live Open-Meteo precipitation feed unavailable.'
      };
    } else if (weatherData.precipitationMm > 15) {
      precipitationAdvisory = {
        level: 'HIGH',
        precipitationMm: weatherData.precipitationMm,
        message: `Heavy active rainfall (${weatherData.precipitationMm}mm) — elevated surface stormwater runoff risk.`
      };
    } else if (weatherData.precipitationMm > 5) {
      precipitationAdvisory = {
        level: 'ELEVATED',
        precipitationMm: weatherData.precipitationMm,
        message: `Active rainfall (${weatherData.precipitationMm}mm) — monitor local stormwater drainage.`
      };
    } else if (weatherData.precipitationMm > 1) {
      precipitationAdvisory = {
        level: 'MODERATE',
        precipitationMm: weatherData.precipitationMm,
        message: `Light rainfall (${weatherData.precipitationMm}mm) observed via Open-Meteo.`
      };
    } else {
      precipitationAdvisory = {
        level: 'NONE',
        precipitationMm: weatherData.precipitationMm,
        message: `No significant rainfall (${weatherData.precipitationMm}mm) currently observed via Open-Meteo.`
      };
    }

    // 4. Derive opportunities and risk flags
    const opportunities: string[] = [];
    const riskFlags: string[] = [];

    if (transportData && transportData.transitScore >= 60) {
      opportunities.push(`Strong multimodal connectivity (Transit Score: ${transportData.transitScore}/100, nearest stop: ${transportData.nearestTransitStop?.name || 'Local Stop'}).`);
    } else if (transportData && transportData.transitScore < 40) {
      riskFlags.push(`Transit Access Constraint: Below-average accessibility score (${transportData.transitScore}/100); car-dependent transit corridor.`);
    }
    if (zoning && (zoning.startsWith('GB') || zoning.startsWith('MU'))) {
      opportunities.push('High-density mixed-use or commercial development allowances under City of Cape Town DMS.');
    }
    if (ratesResult && ratesResult.exemptValueZar > 0) {
      opportunities.push(`Statutory residential municipal rebate of R${ratesResult.exemptValueZar.toLocaleString()} applies.`);
    }

    // Earth Observation derived opportunities & risks
    if (eoData) {
      if (eoData.ndvi !== null && eoData.ndvi > 0.5) {
        opportunities.push(`High vegetative canopy vigor (NDVI: ${eoData.ndvi.toFixed(2)}) supports microclimate cooling and urban biodiversity.`);
      }
      if (eoData.urbanHeatResilienceIndex === 'VULNERABLE' && eoData.ndvi !== null) {
        riskFlags.push(`Urban Heat Vulnerability: Minimal vegetative canopy (NDVI: ${eoData.ndvi.toFixed(2)}) indicates heightened surface heat island exposure.`);
      }
      if (eoData.burnScarRiskTier === 'HIGH') {
        riskFlags.push(`Burn Scar / Vegetation Depletion: Depressed photosynthetic signal indicates potential burn scar or severe vegetative depletion.`);
      } else if (eoData.burnScarRiskTier === 'ELEVATED') {
        riskFlags.push(`Vegetation Fuel Load: Elevated combustible dry-season biomass adjacent to wildland interface.`);
      }
    }

    if (fireData && (fireData.wuiRiskTier === 'HIGH' || fireData.wuiRiskTier === 'EXTREME')) {
      riskFlags.push(`Wildfire Hazard: Situated in elevated ${fireData.wuiRiskTier} urban-wildland interface risk zone.`);
    }
    if (precipitationAdvisory.level === 'HIGH' || precipitationAdvisory.level === 'ELEVATED') {
      riskFlags.push(`Precipitation Advisory: Active rainfall (${weatherData?.precipitationMm ?? 0}mm) indicates storm-water drainage vigilance.`);
    }
    if (seismicData && seismicData.nearestFaultDistanceEstimateKm < 15) {
      riskFlags.push(`Geological Context: Within ~${seismicData.nearestFaultDistanceEstimateKm}km of ${seismicData.nearestFaultZone}.`);
    }

    // 5. Build Provenance Trail
    const nowIso = new Date().toISOString();
    const isStatutoryAuthoritativelyVerified =
      hasErfIdentity && params.statutorySourceVerified === true;
    const provenanceTrail: DossierProvenanceItem[] = [
      {
        layer: 'Statutory Municipal Cadastre & Valuation',
        source: isStatutoryAuthoritativelyVerified
          ? 'City of Cape Town Open Data Portal'
          : valuation !== null
            ? 'Caller-Supplied Valuation (Unverified against CoCT Roll)'
            : 'City of Cape Town Open Data Portal (Valuation Unavailable)',
        license: 'OGL-CCT Open Government Licence',
        attribution: 'City of Cape Town Open Data Portal',
        lifecycleState: isStatutoryAuthoritativelyVerified ? 'STATIC' : 'UNAVAILABLE',
        retrievedAt: nowIso,
        confidence: isStatutoryAuthoritativelyVerified ? 'CONFIRMED' : 'UNVERIFIED'
      },
      {
        layer: 'Live Weather & Precipitation',
        source: 'Open-Meteo Weather API',
        license: 'CC BY 4.0',
        attribution: 'Weather data by Open-Meteo.com (CC BY 4.0)',
        lifecycleState: weatherState,
        retrievedAt: nowIso,
        confidence: weatherData ? 'CONFIRMED' : 'INFERRED'
      },
      {
        layer: 'Sentinel-2 Multispectral & NDVI Vegetation Health',
        source: 'Copernicus Sentinel-2 (ESA) via Element84 STAC',
        license: 'Copernicus Open Access / CC BY 4.0',
        attribution: 'Contains modified Copernicus Sentinel data (ESA) processed via STAC',
        lifecycleState: eoState,
        retrievedAt: nowIso,
        confidence: eoData ? 'CONFIRMED' : 'INFERRED'
      },
      {
        layer: 'Wildfire Hotspots & WUI Risk',
        source: 'NASA EOSDIS FIRMS / CSIR AFIS',
        license: 'US Gov Public Domain / CC0',
        attribution: 'NASA FIRMS (EOSDIS) / CSIR Western Cape Fire Watch',
        lifecycleState: fireState,
        retrievedAt: nowIso,
        confidence: resolveHazardConfidence(fireState)
      },
      {
        layer: 'Regional Faults & Seismic History',
        source: 'USGS Earthquake Hazards / Council for Geoscience',
        license: 'US Gov Public Domain',
        attribution: 'Data courtesy of U.S. Geological Survey / Council for Geoscience',
        lifecycleState: seismicState,
        retrievedAt: nowIso,
        confidence: resolveHazardConfidence(seismicState)
      },
      {
        layer: 'Transport & Walkability Network',
        source: 'OpenStreetMap contributors',
        license: 'ODbL 1.0',
        attribution: '© OpenStreetMap contributors (ODbL 1.0)',
        lifecycleState: transportState,
        retrievedAt: nowIso,
        confidence: transportData ? 'CORROBORATED' : 'INFERRED'
      }
    ];

    // Compute holistic composite score (0-100)
    let composite = 70; // baseline
    if (transportData) composite += (transportData.transitScore - 50) * 0.2;
    if (fireData?.wuiRiskTier === 'EXTREME') composite -= 15;
    else if (fireData?.wuiRiskTier === 'HIGH') composite -= 8;
    if (precipitationAdvisory.level === 'HIGH') composite -= 10;
    if (eoData) {
      if (eoData.canopyHealthRating === 'EXCELLENT') composite += 4;
      else if (eoData.urbanHeatResilienceIndex === 'VULNERABLE') composite -= 4;
    }
    composite = Math.max(10, Math.min(95, Math.round(composite)));

    return {
      propertyIdentity: {
        erfNumber: erf,
        suburb,
        address,
        coordinates: [lon, lat],
        assembledAt: nowIso
      },
      statutoryPlanning: {
        zoningCode: zoning,
        zoningDescription: ratesResult ? (ratesResult.band?.name || 'Single Residential / General') : null,
        municipalValuationZar: valuation,
        estimatedMonthlyRatesZar: ratesResult ? ratesResult.monthlyPropertyRatesZar : null,
        applicableRebateZar: ratesResult ? ratesResult.exemptValueZar : null,
        statutoryRatesBand: ratesResult ? (ratesResult.band?.tier || ratesResult.band?.name || 'Standard Band') : null
      },
      environmentalContext: {
        weather: weatherData,
        fireRisk: fireData,
        seismicRisk: seismicData,
        earthObservation: eoData,
        floodVulnerabilityIndex: floodIndex,
        floodLineExposure,
        precipitationAdvisory
      },
      transportAccessibility: transportData,
      compositeIntelligence: {
        compositeScore: composite,
        primaryOpportunities: opportunities,
        primaryRiskFlags: riskFlags
      },
      provenanceTrail
    };
  }
}

export const propertySpatialContextService = PropertySpatialContextService.getInstance();
