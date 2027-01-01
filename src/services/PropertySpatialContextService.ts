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
 *   - 2026-12-29: Made parcel identity and statutory planning fields nullable so missing
 *     parcel data stays null, coctFY2025 runs only with valuation + zoning, flood catchment
 *     baseline requires a non-null suburb, and unresolved cadastre provenance reports UNVERIFIED.
 *   - 2026-12-30: Added nearestFireStation and seasonalSpectralDelta enrichment hook entries
 *     to provenanceTrail with explicit source, license, lifecycleState, and retrievedAt metadata.
 *   - 2026-12-31: Eliminated silent enrichment hook failures in assemblePropertyDossier:
 *     rejected or unavailable provided hooks now emit structured logs, return explicit
 *     status: 'unavailable' payloads, and record LIVE/CACHED/UNAVAILABLE provenance items
 *     while keeping omitted hooks (undefined) silent and distinct.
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
import type { NearestFireStationSummary } from '@/services/infrastructure/nearestFireStationService';

export interface SeasonalSpectralDelta {
  status: 'measured' | 'partial' | 'unavailable';
  recentNdvi: number | null;
  recentNdwi: number | null;
  recentNbr: number | null;
  recentSceneDate: string | null;
  priorNdvi: number | null;
  priorNdwi: number | null;
  priorNbr: number | null;
  priorSceneDate: string | null;
  ndviDelta: number | null;
  ndwiDelta: number | null;
  nbrDelta: number | null;
  attribution: string;
  unavailableReason: string | null;
  cached?: boolean;
}

export interface DossierEnrichmentContext {
  signal?: AbortSignal;
  timeoutMs?: number;
}

export interface DossierEnrichmentHooks {
  signal?: AbortSignal;
  timeoutMs?: number;
  resolveNearestFireStation?: (
    coordinates: [number, number],
    context?: DossierEnrichmentContext,
  ) => Promise<NearestFireStationSummary>;
  resolveSeasonalSpectralDelta?: (
    coordinates: [number, number],
    context?: DossierEnrichmentContext,
  ) => Promise<SeasonalSpectralDelta>;
}

export interface DossierProvenanceItem {
  layer: string;
  source: string;
  license: string;
  attribution: string;
  lifecycleState: DataLifecycleState;
  retrievedAt: string;
  confidence: 'CONFIRMED' | 'CORROBORATED' | 'PROBABLE' | 'INFERRED' | 'UNVERIFIED';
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
    seasonalSpectralDelta?: SeasonalSpectralDelta | null;
    nearestFireStation?: NearestFireStationSummary | null;
    floodVulnerabilityIndex: 'LOW' | 'MODERATE' | 'ELEVATED' | 'HIGH';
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
  public async assemblePropertyDossier(
    params: AssembleDossierParams,
    hooks?: DossierEnrichmentHooks,
  ): Promise<PropertySpatialDossier> {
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
    const nearestFireStationProvider = this.registry.getNearestFireStationProvider();
    const seasonalSpectralDeltaProvider = this.registry.getSeasonalSpectralDeltaProvider();

    const hasFireStationHook = typeof hooks?.resolveNearestFireStation === 'function';
    const hasSpectralDeltaHook = typeof hooks?.resolveSeasonalSpectralDelta === 'function';
    const hasFireStationSource = hasFireStationHook || Boolean(nearestFireStationProvider);
    const hasSpectralDeltaSource = hasSpectralDeltaHook || Boolean(seasonalSpectralDeltaProvider);
    const enrichmentContext: DossierEnrichmentContext | undefined =
      hooks?.signal !== undefined || hooks?.timeoutMs !== undefined
        ? { signal: hooks.signal, timeoutMs: hooks.timeoutMs }
        : undefined;

    const [weatherRes, fireRes, seismicRes, transportRes, eoRes, fireStationRes, spectralDeltaRes] = await Promise.allSettled([
      weatherProvider ? weatherProvider.getObservation(lon, lat) : Promise.reject('Weather provider unconfigured'),
      fireProvider ? fireProvider.getPropertyFireRisk(lon, lat) : Promise.reject('Fire provider unconfigured'),
      seismicProvider ? seismicProvider.getPropertySeismicRisk(lon, lat) : Promise.reject('Seismic provider unconfigured'),
      transportProvider ? transportProvider.getPropertyTransitSummary(lon, lat, 800) : Promise.reject('Transport provider unconfigured'),
      eoProvider ? eoProvider.getParcelObservation(lon, lat) : Promise.reject('EO provider unconfigured'),
      hasFireStationHook
        ? hooks!.resolveNearestFireStation!([lon, lat], enrichmentContext)
        : nearestFireStationProvider
          ? nearestFireStationProvider.getNearestFireStation(lon, lat, enrichmentContext)
          : Promise.resolve(null),
      hasSpectralDeltaHook
        ? hooks!.resolveSeasonalSpectralDelta!([lon, lat], enrichmentContext)
        : seasonalSpectralDeltaProvider
          ? seasonalSpectralDeltaProvider.getSeasonalSpectralDelta(lon, lat)
          : Promise.resolve(null),
    ]);

    const nowIso = new Date().toISOString();
    const formatHookError = (reason: unknown): string => {
      if (reason instanceof Error) {
        return reason.message || reason.name || 'unknown_error';
      }
      if (typeof reason === 'string' && reason.trim().length > 0) {
        return reason.trim();
      }
      return 'unknown_error';
    };

    let nearestFireStation: NearestFireStationSummary | null = null;
    if (hasFireStationSource) {
      if (fireStationRes.status === 'fulfilled' && fireStationRes.value) {
        nearestFireStation = fireStationRes.value;
        const isAvailable = nearestFireStation.status === 'available';
        if (!isAvailable) {
          console.warn('[PropertySpatialContextService] Enrichment hook unavailable:', {
            hook: 'resolveNearestFireStation',
            coordinates: [lon, lat],
            reason: nearestFireStation.unavailableReason ?? 'unavailable',
          });
        }
      } else {
        const errorReason =
          fireStationRes.status === 'rejected'
            ? formatHookError(fireStationRes.reason)
            : 'empty_hook_result';
        console.warn('[PropertySpatialContextService] Enrichment hook failed:', {
          hook: 'resolveNearestFireStation',
          coordinates: [lon, lat],
          reason: errorReason,
        });
        nearestFireStation = {
          status: 'unavailable',
          name: null,
          distanceMeters: null,
          coordinates: null,
          source: 'City of Cape Town Open Data Portal',
          dataset: 'ODP_SPLIT_5/7 (Fire Stations)',
          retrievedAt: nowIso,
          unavailableReason: errorReason,
        };
      }
    }

    let seasonalSpectralDelta: SeasonalSpectralDelta | null = null;
    if (hasSpectralDeltaSource) {
      if (spectralDeltaRes.status === 'fulfilled' && spectralDeltaRes.value) {
        seasonalSpectralDelta = spectralDeltaRes.value;
        if (seasonalSpectralDelta.status === 'unavailable') {
          console.warn('[PropertySpatialContextService] Enrichment hook unavailable:', {
            hook: 'resolveSeasonalSpectralDelta',
            coordinates: [lon, lat],
            reason: seasonalSpectralDelta.unavailableReason ?? 'unavailable',
          });
        }
      } else {
        const errorReason =
          spectralDeltaRes.status === 'rejected'
            ? formatHookError(spectralDeltaRes.reason)
            : 'empty_hook_result';
        console.warn('[PropertySpatialContextService] Enrichment hook failed:', {
          hook: 'resolveSeasonalSpectralDelta',
          coordinates: [lon, lat],
          reason: errorReason,
        });
        seasonalSpectralDelta = {
          status: 'unavailable',
          recentNdvi: null,
          recentNdwi: null,
          recentNbr: null,
          recentSceneDate: null,
          priorNdvi: null,
          priorNdwi: null,
          priorNbr: null,
          priorSceneDate: null,
          ndviDelta: null,
          ndwiDelta: null,
          nbrDelta: null,
          attribution: 'Copernicus Sentinel-2 L2A (ESA) via Element84 STAC COG sampling',
          unavailableReason: errorReason,
        };
      }
    }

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

    // 3. Compute Flood Vulnerability Index from precipitation and Cape Flats low-lying wetland baseline
    let floodIndex: 'LOW' | 'MODERATE' | 'ELEVATED' | 'HIGH' = 'LOW';
    const subLower = suburb ? suburb.toLowerCase() : '';
    const isKnownLowLyingCatchment =
      subLower.length > 0 &&
      (subLower.includes('cafda') ||
        subLower.includes('retreat') ||
        subLower.includes('lotus river') ||
        subLower.includes('grassy park') ||
        subLower.includes('wetton') ||
        subLower.includes('philippi'));

    if (weatherData && weatherData.precipitationMm > 15) {
      floodIndex = 'HIGH';
    } else if (weatherData && weatherData.precipitationMm > 5) {
      floodIndex = isKnownLowLyingCatchment ? 'HIGH' : 'ELEVATED';
    } else if (weatherData && weatherData.precipitationMm > 1) {
      floodIndex = isKnownLowLyingCatchment ? 'ELEVATED' : 'MODERATE';
    } else if (isKnownLowLyingCatchment) {
      // Baseline seasonal high-water-table / stormwater detention context
      floodIndex = 'MODERATE';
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
    if (floodIndex === 'HIGH' || floodIndex === 'ELEVATED') {
      riskFlags.push(`Precipitation Vulnerability: Active rainfall (${weatherData?.precipitationMm ?? 0}mm) indicates storm-water drainage vigilance.`);
    }
    if (seismicData && seismicData.nearestFaultDistanceEstimateKm < 15) {
      riskFlags.push(`Geological Context: Within ~${seismicData.nearestFaultDistanceEstimateKm}km of ${seismicData.nearestFaultZone}.`);
    }

    // 5. Build Provenance Trail
    const hasResolvedCadastre = erf !== null;
    const fireStationAvailable = nearestFireStation?.status === 'available';
    const fireStationSource = nearestFireStation?.source || 'City of Cape Town Open Data Portal';
    const fireStationDataset = nearestFireStation?.dataset || 'ODP_SPLIT_5/7 (Fire Stations)';
    const spectralDeltaMeasured = seasonalSpectralDelta?.status === 'measured';
    const spectralDeltaPartial = seasonalSpectralDelta?.status === 'partial';
    const spectralDeltaSource = 'Copernicus Sentinel-2 L2A (ESA) via Element84 STAC COG sampling';
    const provenanceTrail: DossierProvenanceItem[] = [
      {
        layer: 'Statutory Municipal Cadastre & Valuation',
        source: 'City of Cape Town Open Data Portal',
        license: 'OGL-CCT Open Government Licence',
        attribution: 'City of Cape Town Open Data Portal',
        lifecycleState: hasResolvedCadastre ? 'STATIC' : 'UNAVAILABLE',
        retrievedAt: nowIso,
        confidence: hasResolvedCadastre ? 'CONFIRMED' : 'UNVERIFIED'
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
      },
      {
        layer: 'Nearest Fire Station Proximity',
        source: `${fireStationSource} (${fireStationDataset})`,
        license: 'OGL-CCT Open Government Licence',
        attribution: `${fireStationSource} — ${fireStationDataset} (OGL-CCT)`,
        lifecycleState: fireStationAvailable
          ? (nearestFireStation?.cached ? 'CACHED' : 'LIVE')
          : 'UNAVAILABLE',
        retrievedAt: nearestFireStation?.retrievedAt || nowIso,
        confidence: fireStationAvailable ? 'CONFIRMED' : 'UNVERIFIED'
      },
      {
        layer: 'Sentinel-2 Seasonal Spectral Delta (COG)',
        source: spectralDeltaSource,
        license: 'Copernicus Open Access / CC BY 4.0',
        attribution: seasonalSpectralDelta?.attribution || spectralDeltaSource,
        lifecycleState: spectralDeltaMeasured
          ? (seasonalSpectralDelta?.cached ? 'CACHED' : 'LIVE')
          : spectralDeltaPartial
            ? 'RECENT'
            : 'UNAVAILABLE',
        retrievedAt: nowIso,
        confidence: spectralDeltaMeasured
          ? 'CONFIRMED'
          : spectralDeltaPartial
            ? 'PROBABLE'
            : 'UNVERIFIED'
      }
    ];

    // Compute holistic composite score (0-100)
    let composite = 70; // baseline
    if (transportData) composite += (transportData.transitScore - 50) * 0.2;
    if (fireData?.wuiRiskTier === 'EXTREME') composite -= 15;
    else if (fireData?.wuiRiskTier === 'HIGH') composite -= 8;
    if (floodIndex === 'HIGH') composite -= 10;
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
        seasonalSpectralDelta,
        nearestFireStation,
        floodVulnerabilityIndex: floodIndex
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
