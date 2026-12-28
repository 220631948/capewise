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
 *   - 2026-09-10: Integrated Sentinel-2 Earth Observation (NDVI, canopy vigor, heat resilience)
 *     and statutory Copernicus/ESA open access license into dossier provenance.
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
  confidence: 'CONFIRMED' | 'CORROBORATED' | 'PROBABLE' | 'INFERRED';
}

export interface PropertySpatialDossier {
  propertyIdentity: {
    erfNumber: string;
    suburb: string;
    address: string;
    coordinates: [number, number]; // [lon, lat]
    assembledAt: string;
  };
  statutoryPlanning: {
    zoningCode: string;
    zoningDescription: string;
    municipalValuationZar: number;
    estimatedMonthlyRatesZar: number;
    applicableRebateZar: number;
    statutoryRatesBand: string;
  };
  environmentalContext: {
    weather: OpenMeteoWeatherObservation | null;
    fireRisk: PropertyFireRiskSummary | null;
    seismicRisk: PropertySeismicRiskSummary | null;
    earthObservation: PropertyEarthObservationSummary | null;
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
  erfNumber: string;
  coordinates: [number, number]; // [longitude, latitude]
  address?: string;
  suburb?: string;
  zoningCode?: string;
  marketValuationZar?: number;
  signal?: AbortSignal;
  maxFanOut?: number;
  providerTimeoutMs?: number;
}

function runProviderWithTimeout<T>(
  task: () => Promise<T>,
  timeoutMs?: number,
  signal?: AbortSignal
): Promise<T> {
  if (signal?.aborted) {
    const abortErr = new Error('Dossier assembly aborted');
    abortErr.name = 'AbortError';
    return Promise.reject(abortErr);
  }
  if (!timeoutMs || timeoutMs <= 0) {
    return task();
  }
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    const onAbort = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      const abortErr = new Error('Dossier provider aborted');
      abortErr.name = 'AbortError';
      reject(abortErr);
    };
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      signal?.removeEventListener('abort', onAbort);
      const timeoutErr = new Error(`Dossier provider timed out after ${timeoutMs}ms`);
      timeoutErr.name = 'TimeoutError';
      reject(timeoutErr);
    }, timeoutMs);
    if (typeof timer.unref === 'function') {
      timer.unref();
    }
    signal?.addEventListener('abort', onAbort, { once: true });

    task().then(
      (value) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        signal?.removeEventListener('abort', onAbort);
        resolve(value);
      },
      (err) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        signal?.removeEventListener('abort', onAbort);
        reject(err);
      }
    );
  });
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
    if (params.signal?.aborted) {
      const abortErr = new Error('Dossier assembly aborted');
      abortErr.name = 'AbortError';
      throw abortErr;
    }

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

    const erf = params.erfNumber || 'UNKNOWN_ERF';
    const suburb = params.suburb || 'City of Cape Town';
    const address = params.address || `Erf ${erf}, ${suburb}`;
    const zoning = params.zoningCode || 'SR1';
    const valuation = params.marketValuationZar || 2500000;

    // 1. Statutory municipal calculations via canonical coctFY2025()
    const ratesResult = coctFY2025(valuation, zoning);

    // 2. Bounded parallel fetch across external providers with fail-soft guarantees
    const weatherProvider = this.registry.getWeatherProvider();
    const fireProvider = this.registry.getFireProvider();
    const seismicProvider = this.registry.getSeismicProvider();
    const transportProvider = this.registry.getTransportProvider();
    const eoProvider = this.registry.getStacSentinelProvider();

    const maxFanOut =
      typeof params.maxFanOut === 'number' && Number.isFinite(params.maxFanOut)
        ? Math.max(0, Math.floor(params.maxFanOut))
        : 5;
    const providerTimeoutMs = params.providerTimeoutMs;
    const signal = params.signal;

    const invokeBounded = <T>(
      slotIndex: number,
      providerTask: (() => Promise<T>) | null,
      unconfiguredReason: string
    ): Promise<T> => {
      if (slotIndex >= maxFanOut) {
        return Promise.reject(new Error(`Provider skipped: fan-out cap (${maxFanOut}) reached`));
      }
      if (!providerTask) {
        return Promise.reject(unconfiguredReason);
      }
      return runProviderWithTimeout(providerTask, providerTimeoutMs, signal);
    };

    const [weatherRes, fireRes, seismicRes, transportRes, eoRes] = await Promise.allSettled([
      invokeBounded(0, weatherProvider ? () => weatherProvider.getObservation(lon, lat) : null, 'Weather provider unconfigured'),
      invokeBounded(1, fireProvider ? () => fireProvider.getPropertyFireRisk(lon, lat) : null, 'Fire provider unconfigured'),
      invokeBounded(2, seismicProvider ? () => seismicProvider.getPropertySeismicRisk(lon, lat) : null, 'Seismic provider unconfigured'),
      invokeBounded(3, transportProvider ? () => transportProvider.getPropertyTransitSummary(lon, lat, 800) : null, 'Transport provider unconfigured'),
      invokeBounded(4, eoProvider ? () => eoProvider.getParcelObservation(lon, lat) : null, 'EO provider unconfigured'),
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

    // 3. Compute Flood Vulnerability Index from precipitation and Cape Flats low-lying wetland baseline
    let floodIndex: 'LOW' | 'MODERATE' | 'ELEVATED' | 'HIGH' = 'LOW';
    const subLower = suburb.toLowerCase();
    const isKnownLowLyingCatchment =
      subLower.includes('cafda') ||
      subLower.includes('retreat') ||
      subLower.includes('lotus river') ||
      subLower.includes('grassy park') ||
      subLower.includes('wetton') ||
      subLower.includes('philippi');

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
    if (zoning.startsWith('GB') || zoning.startsWith('MU')) {
      opportunities.push('High-density mixed-use or commercial development allowances under City of Cape Town DMS.');
    }
    if (ratesResult.exemptValueZar > 0) {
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
    const nowIso = new Date().toISOString();
    const provenanceTrail: DossierProvenanceItem[] = [
      {
        layer: 'Statutory Municipal Cadastre & Valuation',
        source: 'City of Cape Town Open Data Portal',
        license: 'OGL-CCT Open Government Licence',
        attribution: 'City of Cape Town Open Data Portal',
        lifecycleState: 'STATIC',
        retrievedAt: nowIso,
        confidence: 'CONFIRMED'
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
        confidence: fireData ? 'CONFIRMED' : 'PROBABLE'
      },
      {
        layer: 'Regional Faults & Seismic History',
        source: 'USGS Earthquake Hazards / Council for Geoscience',
        license: 'US Gov Public Domain',
        attribution: 'Data courtesy of U.S. Geological Survey / Council for Geoscience',
        lifecycleState: seismicState,
        retrievedAt: nowIso,
        confidence: seismicData ? 'CONFIRMED' : 'PROBABLE'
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
        zoningDescription: ratesResult.band?.name || 'Single Residential / General',
        municipalValuationZar: valuation,
        estimatedMonthlyRatesZar: ratesResult.monthlyPropertyRatesZar,
        applicableRebateZar: ratesResult.exemptValueZar,
        statutoryRatesBand: ratesResult.band?.tier || ratesResult.band?.name || 'Standard Band'
      },
      environmentalContext: {
        weather: weatherData,
        fireRisk: fireData,
        seismicRisk: seismicData,
        earthObservation: eoData,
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
