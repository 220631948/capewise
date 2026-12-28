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
import {
  assertValidLngLat,
  NULL_ISLAND_EPSILON_1E3,
} from '@/utils/coordinateGuards';
import {
  envelopeFromGovernedResponse,
  type OsintReliabilityEnvelope,
  type OsintStatus,
} from '@/lib/osint/reliabilityEnvelope';

export interface DossierProvenanceItem {
  layer: string;
  source: string;
  license: string;
  attribution: string;
  lifecycleState: DataLifecycleState;
  reliabilityStatus?: OsintStatus;
  error?: string;
  retrievedAt: string;
  confidence: 'CONFIRMED' | 'CORROBORATED' | 'PROBABLE' | 'INFERRED';
}

export interface DossierProviderEnvelopes {
  weather: OsintReliabilityEnvelope<OpenMeteoWeatherObservation>;
  fireRisk: OsintReliabilityEnvelope<PropertyFireRiskSummary>;
  seismicRisk: OsintReliabilityEnvelope<PropertySeismicRiskSummary>;
  transportAccessibility: OsintReliabilityEnvelope<PropertyTransitSummary>;
  earthObservation: OsintReliabilityEnvelope<PropertyEarthObservationSummary>;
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
  providerReliability: DossierProviderEnvelopes;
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
}

export class PropertySpatialContextService {
  private static instance: PropertySpatialContextService | null = null;
  private registry: GeospatialProviderRegistry;

  public constructor(registry?: GeospatialProviderRegistry) {
    this.registry = registry ?? GeospatialProviderRegistry.getInstance();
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
    assertValidLngLat([lon, lat], {
      tolerance: NULL_ISLAND_EPSILON_1E3,
      messages: {
        nonFinite: (x, y) =>
          `SpatialBoundaryFailure: Coordinates [${x}, ${y}] must be finite numbers.`,
        outOfBounds: (x, y) =>
          `SpatialBoundaryFailure: Coordinates [${x}, ${y}] out of valid geographic bounds.`,
        nullIsland: () =>
          'SpatialThresholdFailure: Null-Island coordinates [0,0] strictly rejected.',
      },
    });

    const erf = params.erfNumber || 'UNKNOWN_ERF';
    const suburb = params.suburb || 'City of Cape Town';
    const address = params.address || `Erf ${erf}, ${suburb}`;
    const zoning = params.zoningCode || 'SR1';
    const valuation = params.marketValuationZar || 2500000;

    // 1. Statutory municipal calculations via canonical coctFY2025()
    const ratesResult = coctFY2025(valuation, zoning);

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

    const weatherGoverned = weatherRes.status === 'fulfilled' ? weatherRes.value : null;
    const weatherEnvelope = envelopeFromGovernedResponse(weatherGoverned, {
      providerId: 'open-meteo-weather-provider',
      source: 'Open-Meteo Weather API',
      attribution: 'Weather data by Open-Meteo.com (CC BY 4.0)',
      license: 'CC BY 4.0',
      fallbackError: weatherRes.status === 'rejected' ? String(weatherRes.reason) : undefined,
    });
    const weatherData = weatherEnvelope.status !== 'unavailable' ? weatherEnvelope.data : null;
    const weatherState: DataLifecycleState = weatherEnvelope.provenance.lifecycleState ?? 'UNAVAILABLE';

    const fireGoverned = fireRes.status === 'fulfilled' ? fireRes.value : null;
    const fireEnvelope = envelopeFromGovernedResponse(fireGoverned, {
      providerId: 'firms-fire-provider',
      source: 'NASA EOSDIS FIRMS / CSIR AFIS',
      attribution: 'NASA FIRMS (EOSDIS) / CSIR Western Cape Fire Watch',
      license: 'US Gov Public Domain / CC0',
      fallbackError: fireRes.status === 'rejected' ? String(fireRes.reason) : undefined,
    });
    const fireData = fireEnvelope.status !== 'unavailable' ? fireEnvelope.data : null;
    const fireState: DataLifecycleState = fireEnvelope.provenance.lifecycleState ?? 'UNAVAILABLE';

    const seismicGoverned = seismicRes.status === 'fulfilled' ? seismicRes.value : null;
    const seismicEnvelope = envelopeFromGovernedResponse(seismicGoverned, {
      providerId: 'usgs-seismic-provider',
      source: 'USGS Earthquake Hazards / Council for Geoscience',
      attribution: 'Data courtesy of U.S. Geological Survey / Council for Geoscience',
      license: 'US Gov Public Domain',
      fallbackError: seismicRes.status === 'rejected' ? String(seismicRes.reason) : undefined,
    });
    const seismicData = seismicEnvelope.status !== 'unavailable' ? seismicEnvelope.data : null;
    const seismicState: DataLifecycleState = seismicEnvelope.provenance.lifecycleState ?? 'UNAVAILABLE';

    const transportGoverned = transportRes.status === 'fulfilled' ? transportRes.value : null;
    const transportEnvelope =
      transportGoverned && 'reliability' in transportGoverned && transportGoverned.reliability
        ? transportGoverned.reliability
        : envelopeFromGovernedResponse(transportGoverned, {
            providerId: 'osm-transport-provider',
            source: 'OpenStreetMap contributors',
            attribution: '© OpenStreetMap contributors (ODbL 1.0)',
            license: 'ODbL 1.0',
            fallbackError: transportRes.status === 'rejected' ? String(transportRes.reason) : undefined,
            isEmpty: (data) => data.amenities.length === 0,
          });
    const transportData = transportEnvelope.status !== 'unavailable' ? transportEnvelope.data : null;
    const transportState: DataLifecycleState = transportEnvelope.provenance.lifecycleState ?? 'UNAVAILABLE';

    const eoGoverned = eoRes.status === 'fulfilled' ? eoRes.value : null;
    const eoEnvelope =
      eoGoverned && 'reliability' in eoGoverned && eoGoverned.reliability
        ? eoGoverned.reliability
        : envelopeFromGovernedResponse(eoGoverned, {
            providerId: 'stac-sentinel-provider',
            source: 'Copernicus Sentinel-2 (ESA) via Element84 STAC',
            attribution: 'Contains modified Copernicus Sentinel data (ESA) processed via STAC',
            license: 'Copernicus Open Access / CC BY 4.0',
            fallbackError: eoRes.status === 'rejected' ? String(eoRes.reason) : undefined,
            isEmpty: (data) => data.status === 'empty' || data.sceneId === null,
            isUnmeasured: (data) => !data.ndviMeasured,
          });
    const eoData = eoEnvelope.status !== 'unavailable' ? eoEnvelope.data : null;
    const eoState: DataLifecycleState = eoEnvelope.provenance.lifecycleState ?? 'UNAVAILABLE';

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

    // 4. Derive opportunities and risk flags only from verified, available provider observations
    const opportunities: string[] = [];
    const riskFlags: string[] = [];

    if (transportData && transportEnvelope.status !== 'unavailable') {
      if (transportData.transitScore >= 60) {
        opportunities.push(`Strong multimodal connectivity (Transit Score: ${transportData.transitScore}/100, nearest stop: ${transportData.nearestTransitStop?.name || 'Local Stop'}).`);
      } else if (transportData.transitScore < 40 && transportEnvelope.status !== 'empty') {
        riskFlags.push(`Transit Access Constraint: Below-average accessibility score (${transportData.transitScore}/100); car-dependent transit corridor.`);
      }
    }
    if (zoning.startsWith('GB') || zoning.startsWith('MU')) {
      opportunities.push('High-density mixed-use or commercial development allowances under City of Cape Town DMS.');
    }
    if (ratesResult.exemptValueZar > 0) {
      opportunities.push(`Statutory residential municipal rebate of R${ratesResult.exemptValueZar.toLocaleString()} applies.`);
    }

    // Earth Observation derived opportunities & risks (only when NDVI was genuinely measured)
    if (eoData && eoEnvelope.status !== 'unavailable' && eoData.ndviMeasured && eoData.ndvi !== null) {
      if (eoData.ndvi > 0.5) {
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

    if (fireData && fireEnvelope.status !== 'unavailable' && (fireData.wuiRiskTier === 'HIGH' || fireData.wuiRiskTier === 'EXTREME')) {
      riskFlags.push(`Wildfire Hazard: Situated in elevated ${fireData.wuiRiskTier} urban-wildland interface risk zone.`);
    }
    if (weatherData && weatherEnvelope.status !== 'unavailable' && (floodIndex === 'HIGH' || floodIndex === 'ELEVATED')) {
      riskFlags.push(`Precipitation Vulnerability: Active rainfall (${weatherData.precipitationMm}mm) indicates storm-water drainage vigilance.`);
    }
    if (seismicData && seismicEnvelope.status !== 'unavailable' && seismicData.nearestFaultDistanceEstimateKm < 15) {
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
        reliabilityStatus: 'ok',
        retrievedAt: nowIso,
        confidence: 'CONFIRMED'
      },
      {
        layer: 'Live Weather & Precipitation',
        source: 'Open-Meteo Weather API',
        license: 'CC BY 4.0',
        attribution: 'Weather data by Open-Meteo.com (CC BY 4.0)',
        lifecycleState: weatherState,
        reliabilityStatus: weatherEnvelope.status,
        ...(weatherEnvelope.error ? { error: weatherEnvelope.error.message } : {}),
        retrievedAt: weatherEnvelope.provenance.retrievedAt,
        confidence: weatherData ? 'CONFIRMED' : 'INFERRED'
      },
      {
        layer: 'Sentinel-2 Multispectral & NDVI Vegetation Health',
        source: 'Copernicus Sentinel-2 (ESA) via Element84 STAC',
        license: 'Copernicus Open Access / CC BY 4.0',
        attribution: 'Contains modified Copernicus Sentinel data (ESA) processed via STAC',
        lifecycleState: eoState,
        reliabilityStatus: eoEnvelope.status,
        ...(eoEnvelope.error ? { error: eoEnvelope.error.message } : {}),
        retrievedAt: eoEnvelope.provenance.retrievedAt,
        confidence: eoData && eoData.ndviMeasured ? 'CONFIRMED' : eoData ? 'CORROBORATED' : 'INFERRED'
      },
      {
        layer: 'Wildfire Hotspots & WUI Risk',
        source: 'NASA EOSDIS FIRMS / CSIR AFIS',
        license: 'US Gov Public Domain / CC0',
        attribution: 'NASA FIRMS (EOSDIS) / CSIR Western Cape Fire Watch',
        lifecycleState: fireState,
        reliabilityStatus: fireEnvelope.status,
        ...(fireEnvelope.error ? { error: fireEnvelope.error.message } : {}),
        retrievedAt: fireEnvelope.provenance.retrievedAt,
        confidence: fireData ? 'CONFIRMED' : 'PROBABLE'
      },
      {
        layer: 'Regional Faults & Seismic History',
        source: 'USGS Earthquake Hazards / Council for Geoscience',
        license: 'US Gov Public Domain',
        attribution: 'Data courtesy of U.S. Geological Survey / Council for Geoscience',
        lifecycleState: seismicState,
        reliabilityStatus: seismicEnvelope.status,
        ...(seismicEnvelope.error ? { error: seismicEnvelope.error.message } : {}),
        retrievedAt: seismicEnvelope.provenance.retrievedAt,
        confidence: seismicData ? 'CONFIRMED' : 'PROBABLE'
      },
      {
        layer: 'Transport & Walkability Network',
        source: 'OpenStreetMap contributors',
        license: 'ODbL 1.0',
        attribution: '© OpenStreetMap contributors (ODbL 1.0)',
        lifecycleState: transportState,
        reliabilityStatus: transportEnvelope.status,
        ...(transportEnvelope.error ? { error: transportEnvelope.error.message } : {}),
        retrievedAt: transportEnvelope.provenance.retrievedAt,
        confidence: transportData ? 'CORROBORATED' : 'INFERRED'
      }
    ];

    // Compute holistic composite score (0-100) only from available, measured inputs
    let composite = 70; // baseline
    if (transportData && transportEnvelope.status !== 'unavailable' && transportEnvelope.status !== 'empty') {
      composite += (transportData.transitScore - 50) * 0.2;
    }
    if (fireData && fireEnvelope.status !== 'unavailable') {
      if (fireData.wuiRiskTier === 'EXTREME') composite -= 15;
      else if (fireData.wuiRiskTier === 'HIGH') composite -= 8;
    }
    if (floodIndex === 'HIGH') composite -= 10;
    if (eoData && eoEnvelope.status !== 'unavailable' && eoData.ndviMeasured) {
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
      providerReliability: {
        weather: weatherEnvelope,
        fireRisk: fireEnvelope,
        seismicRisk: seismicEnvelope,
        transportAccessibility: transportEnvelope,
        earthObservation: eoEnvelope,
      },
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
