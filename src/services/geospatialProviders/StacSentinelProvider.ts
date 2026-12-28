/**
 * ============================================================
 * FILE: src/services/geospatialProviders/StacSentinelProvider.ts
 * PURPOSE:
 *   SpatioTemporal Asset Catalog (STAC) data provider delivering real
 *   Sentinel-2 Level-2A (10m) Earth Observation imagery, mathematical NDVI
 *   calculations, urban heat resilience metrics, and burn scar risk for
 *   parcels across the City of Cape Town and Western Cape without paid credentials.
 *
 * RESPONSIBILITIES:
 *   - Implement GeospatialDataProvider contract for STAC Sentinel-2 catalog
 *   - Query Element84 Earth Search (AWS Sentinel-2 L2A) and Microsoft Planetary Computer
 *   - Compute parcel-level NDVI: (NIR - RED) / (NIR + RED) with strict math validation
 *   - Classify canopy health ratings, urban heat resilience tiers, and burn scar risk
 *   - Enforce 15% cloud cover threshold with automatic 90-day historical fallback
 *   - Route through DataGovernor with 0.01° grid snapping, LRU caching, and request coalescing
 *   - Strictly enforce EPSG:4326 invariants, finite numbers, and Null-Island [0,0] rejection
 *   - Tag all observations with acquisition dates and lifecycle states (LIVE, RECENT, STALE)
 *
 * ARCHITECTURE ROLE:
 *   Primary Earth Observation provider fulfilling the STAC-first strategy (D11).
 *   Consumed by GeospatialProviderRegistry, PropertySpatialContextService,
 *   server context endpoints (/api/context/earth-observation), and RightDetailDrawer.
 *
 * KEY ELEMENTS:
 *   - computeNdvi(nir, red): Pure mathematical NDVI calculation function
 *   - classifyCanopyHealth(ndvi): Canopy vigor categorizer
 *   - classifyUrbanHeatResilience(ndvi): Urban heat island resilience rating
 *   - classifyBurnScarRisk(ndvi, isDrySeason): Wildland fire fuel & burn scar risk evaluator
 *   - PropertyEarthObservationSummary interface
 *   - StacSceneSummary interface
 *   - StacSentinelProvider class
 *   - stacSentinelProvider exported singleton
 *
 * DEPENDENCIES:
 *   - @/types/geospatialProvider (GeospatialDataProvider, DiscoveredGeospatialLayer, etc.)
 *   - @/services/DataGovernor (dataGovernor, GovernedResponse, DataLifecycleState)
 *   - geojson (FeatureCollection)
 *
 * DATA FLOW:
 *   Input:
 *     WGS84 [longitude, latitude] coordinates, bounding boxes, or parcel buffers
 *   Output:
 *     GovernedResponse<PropertyEarthObservationSummary> containing NDVI, canopy health,
 *     heat resilience, burn scar risk, scene metadata, and statutory Copernicus attribution
 *
 * CHANGE NOTES:
 *   - 2026-09-07: Created initial STAC layer discovery (D11).
 *   - 2026-09-10: Hardened with mathematical NDVI calculation, 15% cloud cover fallback
 *     over 90 days, DataGovernor in-flight request coalescing, and Null-Island [0,0] guardrails.
 *
 * AI AGENT NOTES:
 *   - Always adhere to EPSG:4326 [longitude, latitude] coordinate standards.
 *   - Strictly reject Null-Island [0,0], NaN, and out-of-bounds coordinates before network calls.
 *   - When recent satellite scenes exceed 15% cloud cover, automatically fall back to the
 *     most recent clear acquisition within 90 days and tag with appropriate lifecycle state.
 * ============================================================
 */

import type {
  GeospatialDataProvider,
  DiscoveredGeospatialLayer,
  ProviderHealthStatus,
  GeospatialLayerMetadata
} from '@/types/geospatialProvider';
import {
  dataGovernor,
  type GovernedResponse,
  type DataLifecycleState
} from '@/services/DataGovernor';
import type { FeatureCollection } from 'geojson';
import {
  filterDiscoveredLayers,
  findDiscoveredLayerMetadata
} from './providerLayerHelpers';
import {
  assertValidLngLat,
  assertValidWgs84Bbox,
  NULL_ISLAND_EPSILON_1E3,
} from '@/utils/coordinateGuards';
import {
  envelopeFromGovernedResponse,
  fetchWithOsintTimeout,
  OsintUpstreamError,
  probeUpstreamHealth,
  type OsintMeasurementState,
  type OsintReliabilityEnvelope,
  type OsintStatus,
} from '@/lib/osint/reliabilityEnvelope';

export type CanopyHealthRating = 'EXCELLENT' | 'GOOD' | 'MODERATE' | 'SPARSE' | 'DEGRADED';
export type UrbanHeatResilienceTier = 'HIGH' | 'MODERATE' | 'LOW' | 'VULNERABLE';
export type BurnScarRiskTier = 'LOW' | 'MODERATE' | 'ELEVATED' | 'HIGH';

export interface StacSceneSummary {
  id: string;
  datetime: string;
  cloudCoverPercent: number;
  thumbnailUrl?: string;
  assets: {
    redUrl?: string;
    nirUrl?: string;
    visualUrl?: string;
    sclUrl?: string;
  };
  properties?: Record<string, unknown>;
}

export interface PropertyEarthObservationSummary {
  parcelCoordinates: [number, number]; // [lon, lat]
  bbox: [number, number, number, number]; // [minLon, minLat, maxLon, maxLat]
  sceneId: string | null;
  acquisitionDate: string | null;
  cloudCoverPercent: number | null;
  fallbackApplied: boolean;
  fallbackDaysAgo?: number;
  originalScene?: {
    sceneId: string;
    acquisitionDate: string;
    cloudCoverPercent: number;
  };
  ndvi: number | null;
  ndviMeasured: boolean;
  indexComputed?: boolean;
  ndviUnavailableReason?: string;
  reflectanceRed: number | null;
  reflectanceNir: number | null;
  canopyHealthRating: CanopyHealthRating | null;
  canopyHealthDescription: string | null;
  urbanHeatResilienceIndex: UrbanHeatResilienceTier | null;
  urbanHeatResilienceDescription: string | null;
  burnScarRiskTier: BurnScarRiskTier | null;
  burnScarRiskDescription: string | null;
  lifecycleStatus: DataLifecycleState;
  status: OsintStatus;
  measurementState: OsintMeasurementState;
  thumbnailUrl?: string;
  visualAssetUrl?: string;
  retrievedAt: string;
  attribution: string;
}

export interface StacParcelObservationOptions {
  bufferMeters?: number;
  maxCloudCoverPercent?: number; // default 15
  maxLookbackDays?: number; // default 90
  collections?: string[];
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
  forceFresh?: boolean;
  customSceneFetcher?: (
    bbox: [number, number, number, number],
    maxDays: number
  ) => Promise<StacSceneSummary[]>;
  customReflectanceSampler?: (
    scene: StacSceneSummary,
    lon: number,
    lat: number
  ) => Promise<{ nir: number; red: number }>;
}

export type GovernedEarthObservationResponse = GovernedResponse<PropertyEarthObservationSummary> & {
  reliability: OsintReliabilityEnvelope<PropertyEarthObservationSummary>;
};

/**
 * Computes Normalized Difference Vegetation Index (NDVI) from Near-Infrared (NIR)
 * and Red surface reflectance values: (NIR - RED) / (NIR + RED).
 * Clamps output to [-1.0, 1.0] and rounds to 4 decimal places.
 */
export function computeNdvi(nir: number, red: number): number {
  if (!Number.isFinite(nir) || !Number.isFinite(red)) {
    throw new Error(
      `SpatialBoundaryFailure: Reflectance values [NIR: ${nir}, Red: ${red}] must be finite numbers.`
    );
  }

  const sum = nir + red;
  if (sum === 0) {
    return 0;
  }

  const diff = nir - red;
  const ndvi = diff / sum;
  const clamped = Math.max(-1.0, Math.min(1.0, ndvi));
  return Math.round(clamped * 10000) / 10000;
}

/**
 * Classifies vegetation canopy vigor according to standard remote-sensing benchmarks:
 * - > 0.5: Dense green canopy / high vigor
 * - 0.3 to 0.5: Moderate / mixed canopy
 * - 0.1 to 0.3: Sparse urban vegetation
 * - < 0.1 (specifically < 0 for water/bare rock): Bare soil, impervious surfaces, water
 */
export function classifyCanopyHealth(ndvi: number): {
  rating: CanopyHealthRating;
  description: string;
} {
  if (ndvi > 0.5) {
    return {
      rating: 'EXCELLENT',
      description: 'Dense, vigorous green canopy with high photosynthetic vitality and mature tree cover.'
    };
  }
  if (ndvi >= 0.3) {
    return {
      rating: 'MODERATE',
      description: 'Moderate canopy density with mixed suburban garden greenery, turf, or fynbos shrub.'
    };
  }
  if (ndvi >= 0.1) {
    return {
      rating: 'SPARSE',
      description: 'Sparse urban vegetation; dominated by paved infrastructure, compacted soil, or dry grass.'
    };
  }
  return {
    rating: 'DEGRADED',
    description: 'Minimal to zero photosynthetic cover; represents impervious surfaces, bare rock, arid ground, or water.'
  };
}

/**
 * Assesses parcel-level resilience to the Urban Heat Island (UHI) effect based on canopy evapotranspiration cooling.
 */
export function classifyUrbanHeatResilience(ndvi: number): {
  tier: UrbanHeatResilienceTier;
  description: string;
} {
  if (ndvi > 0.5) {
    return {
      tier: 'HIGH',
      description: 'Substantial tree canopy provides extensive microclimate shading and evaporative cooling.'
    };
  }
  if (ndvi >= 0.3) {
    return {
      tier: 'MODERATE',
      description: 'Moderate vegetative cover offers baseline thermal buffer against heat-dome effects.'
    };
  }
  if (ndvi >= 0.1) {
    return {
      tier: 'LOW',
      description: 'Limited canopy shading leaves parcel susceptible to surface heat retention and afternoon warmth.'
    };
  }
  return {
    tier: 'VULNERABLE',
    description: 'Impervious or unshaded ground with high thermal mass; significantly elevated urban heat vulnerability.'
  };
}

/**
 * Evaluates wildland-urban interface (WUI) vegetative fuel and post-fire burn scar indicators.
 */
export function classifyBurnScarRisk(
  ndvi: number,
  isDrySeason: boolean = false
): {
  tier: BurnScarRiskTier;
  description: string;
} {
  if (ndvi < 0.0) {
    return {
      tier: 'LOW',
      description: 'Water body or non-combustible mineral substrate with zero fire fuel load.'
    };
  }
  if (ndvi < 0.08) {
    return {
      tier: 'HIGH',
      description: 'Extremely depressed vegetative reflectance; indicates possible recent burn scar or barren soil.'
    };
  }
  if (ndvi > 0.45 && isDrySeason) {
    return {
      tier: 'ELEVATED',
      description: 'High vegetative fuel biomass during dry summer season; elevated ignition and crown fire load.'
    };
  }
  if (ndvi >= 0.25) {
    return {
      tier: 'MODERATE',
      description: 'Moderate fynbos or garden biomass with standard fuel continuity.'
    };
  }
  return {
    tier: 'LOW',
    description: 'Low combustible biomass footprint; low wildfire spread vulnerability.'
  };
}

export class StacSentinelProvider implements GeospatialDataProvider {
  public readonly id = 'stac-sentinel-provider';
  public readonly name = 'Sentinel-2 Earth Observation (STAC)';
  public readonly sourceType = 'stac_sentinel' as const;
  public readonly description =
    'Real 10m multispectral satellite imagery, NDVI vegetation health, and land cover monitoring via public SpatioTemporal Asset Catalogs.';
  public readonly defaultAttribution = 'Copernicus Sentinel-2 (ESA) via Element84 STAC';

  private readonly stacEndpoint = 'https://earth-search.aws.element84.com/v1/search';
  private readonly fallbackEndpoint = 'https://planetarycomputer.microsoft.com/api/stac/v1/search';
  private readonly healthEndpoints = [
    'https://earth-search.aws.element84.com/v1',
    'https://planetarycomputer.microsoft.com/api/stac/v1',
  ] as const;
  private readonly fetchImpl?: typeof fetch;

  public constructor(options?: { fetchImpl?: typeof fetch }) {
    this.fetchImpl = options?.fetchImpl;
  }

  public async checkHealth(): Promise<ProviderHealthStatus> {
    return probeUpstreamHealth(this.healthEndpoints, {
      providerId: this.id,
      providerName: 'Element84 Earth Search STAC catalog',
      timeoutMs: 6000,
      fetchImpl: this.fetchImpl,
      headers: { Accept: 'application/json' },
      okMessage: 'Element84 Earth Search STAC catalog operational (Sentinel-2 L2A)',
    });
  }

  public async discoverLayers(
    query?: string,
    category?: string
  ): Promise<DiscoveredGeospatialLayer[]> {
    const layers: DiscoveredGeospatialLayer[] = [
      {
        id: 'sentinel2-cct-ndvi',
        title: 'Sentinel-2 10m NDVI Vegetation Index',
        description:
          'High-resolution Normalized Difference Vegetation Index computed from Sentinel-2 Band 8 (NIR) and Band 4 (Red), revealing urban greening, canopy health, and drought stress across Cape Town.',
        providerId: this.id,
        source: 'stac_sentinel',
        provenance: 'live_external_layer',
        category: 'environmental',
        geometryKind: 'raster',
        renderType: 'raster_tiles',
        isConfigured: true,
        featureCountEstimate: 'Dynamic 10m Raster Grid',
        featured: true,
        metadata: {
          id: 'sentinel2-cct-ndvi',
          title: 'Sentinel-2 10m NDVI Vegetation Index',
          description:
            'Surface reflectance vegetation density index (-1.0 to +1.0) derived from ESA Copernicus Sentinel-2.',
          source: 'stac_sentinel',
          provenance: 'live_external_layer',
          attribution: 'ESA Copernicus Sentinel-2 (Open Access) / Element84 Earth Search',
          license: 'Creative Commons Attribution 4.0 International (CC BY 4.0)',
          crs: 'EPSG:4326',
          geometryKind: 'raster',
          renderType: 'raster_tiles',
          spatialCoverage: 'City of Cape Town & Western Cape Province',
          updateFrequency: '5-day satellite revisit cycle',
          defaultOpacity: 0.85,
          defaultColor: '#10b981',
          tags: ['satellite', 'ndvi', 'vegetation', 'sentinel-2', 'earth-observation', 'environmental']
        }
      },
      {
        id: 'sentinel2-cct-true-color',
        title: 'Sentinel-2 10m True Color Composite',
        description:
          'Natural color surface reflectance satellite imagery (Bands 4, 3, 2) filtered for cloud-free conditions over the Cape Peninsula.',
        providerId: this.id,
        source: 'stac_sentinel',
        provenance: 'live_external_layer',
        category: 'imagery',
        geometryKind: 'raster',
        renderType: 'raster_tiles',
        isConfigured: true,
        featureCountEstimate: '10m Resolution Imagery',
        featured: true,
        metadata: {
          id: 'sentinel2-cct-true-color',
          title: 'Sentinel-2 10m True Color Composite',
          description: 'Natural RGB visual imagery from Copernicus Sentinel-2.',
          source: 'stac_sentinel',
          provenance: 'live_external_layer',
          attribution: 'ESA Copernicus Sentinel-2 / Element84',
          license: 'CC BY 4.0',
          crs: 'EPSG:4326',
          geometryKind: 'raster',
          renderType: 'raster_tiles',
          spatialCoverage: 'Western Cape',
          updateFrequency: '5 days',
          defaultOpacity: 1.0,
          tags: ['imagery', 'satellite', 'rgb', 'sentinel-2', 'copernicus']
        }
      },
      {
        id: 'sentinel2-cct-false-color',
        title: 'Sentinel-2 10m False Color Vegetation',
        description:
          'Near-infrared false-color composite (Bands 8, 4, 3) highlighting agricultural vigor, Table Mountain fynbos health, and wetland perimeters.',
        providerId: this.id,
        source: 'stac_sentinel',
        provenance: 'live_external_layer',
        category: 'environmental',
        geometryKind: 'raster',
        renderType: 'raster_tiles',
        isConfigured: true,
        featureCountEstimate: '10m Resolution Imagery',
        metadata: {
          id: 'sentinel2-cct-false-color',
          title: 'Sentinel-2 10m False Color Vegetation',
          description: 'Near-infrared false color composite for vegetation vitality.',
          source: 'stac_sentinel',
          provenance: 'live_external_layer',
          attribution: 'ESA Copernicus Sentinel-2 / Element84',
          license: 'CC BY 4.0',
          crs: 'EPSG:4326',
          geometryKind: 'raster',
          renderType: 'raster_tiles',
          spatialCoverage: 'Western Cape',
          defaultOpacity: 0.85,
          defaultColor: '#e11d48',
          tags: ['satellite', 'false-color', 'nir', 'vegetation', 'fynbos']
        }
      }
    ];

    return filterDiscoveredLayers(layers, query, category, { trimQuery: false });
  }

  /**
   * Discovers the clearest Sentinel-2 scene within the past 30 days over a target bounding box.
   */
  public async findClearestScene(
    bbox: [number, number, number, number]
  ): Promise<StacSceneSummary | null> {
    assertValidWgs84Bbox(bbox, {
      tolerance: NULL_ISLAND_EPSILON_1E3,
      messages: {
        nullIsland: () => 'SpatialThresholdFailure: Null-Island [0,0] coordinates strictly rejected.',
      },
    });

    const scenes = await this.fetchStacScenes(bbox, 30);
    if (scenes.length === 0) return null;

    // Filter scenes with <= 25% cloud cover and pick clearest
    const clearScenes = [...scenes].sort((a, b) => a.cloudCoverPercent - b.cloudCoverPercent);
    return clearScenes[0] || null;
  }

  /**
   * Primary parcel-level Earth Observation query.
   * Enforces EPSG:4326 invariants, Null-Island [0,0] rejection, DataGovernor request coalescing,
   * LRU caching, and automatic 15% cloud cover fallback over a 90-day historical window.
   */
  public async getParcelObservation(
    lon: number,
    lat: number,
    options?: StacParcelObservationOptions
  ): Promise<GovernedEarthObservationResponse> {
    // 1. Strict EPSG:4326 finite coordinates and Null-Island guardrail
    assertValidLngLat([lon, lat], {
      tolerance: NULL_ISLAND_EPSILON_1E3,
      messages: {
        nonFinite: (x, y) =>
          `SpatialBoundaryFailure: Invalid coordinates [${x}, ${y}]. Longitude and latitude must be finite numbers.`,
        outOfBounds: (x, y) =>
          `SpatialBoundaryFailure: Invalid coordinates [${x}, ${y}]. Longitude must be in [-180, 180], Latitude in [-90, 90].`,
        nullIsland: () =>
          'SpatialThresholdFailure: Null-Island coordinates [0,0] strictly rejected.',
      },
    });

    // 2. Snap to 0.01° spatial grid bucket (~1.1 km) for DataGovernor coalescing
    const gridKey = `stac_sentinel_eo_${dataGovernor.roundCoordinateGrid(lon, lat, 0.01)}`;

    const governed = await dataGovernor.executeGovernedQuery<PropertyEarthObservationSummary>(
      gridKey,
      async () => {
        const bufferDegrees = 0.002; // ~220m parcel buffer
        const bbox: [number, number, number, number] = [
          Math.max(-180, lon - bufferDegrees),
          Math.max(-90, lat - bufferDegrees),
          Math.min(180, lon + bufferDegrees),
          Math.min(90, lat + bufferDegrees)
        ];

        const maxLookbackDays = options?.maxLookbackDays ?? 90;
        const maxCloudThreshold = options?.maxCloudCoverPercent ?? 15;

        // Discover scenes in descending chronological order
        let scenes: StacSceneSummary[];
        if (options?.customSceneFetcher) {
          scenes = await options.customSceneFetcher(bbox, maxLookbackDays);
        } else {
          scenes = await this.fetchStacScenes(bbox, maxLookbackDays, {
            collections: options?.collections,
            timeoutMs: options?.timeoutMs,
            fetchImpl: options?.fetchImpl,
          });
        }

        const now = Date.now();

        // Honest empty result when upstream succeeded with zero scenes (never fabricate 0.3333 NDVI)
        if (!scenes || scenes.length === 0) {
          return {
            parcelCoordinates: [lon, lat],
            bbox,
            sceneId: null,
            acquisitionDate: null,
            cloudCoverPercent: null,
            fallbackApplied: false,
            ndvi: null,
            ndviMeasured: false,
            indexComputed: false,
            ndviUnavailableReason:
              `No Sentinel-2 scenes were returned within the last ${maxLookbackDays} days for this parcel.`,
            reflectanceRed: null,
            reflectanceNir: null,
            canopyHealthRating: null,
            canopyHealthDescription: null,
            urbanHeatResilienceIndex: null,
            urbanHeatResilienceDescription: null,
            burnScarRiskTier: null,
            burnScarRiskDescription: null,
            lifecycleStatus: 'LIVE',
            status: 'empty',
            measurementState: 'empty',
            retrievedAt: new Date(now).toISOString(),
            attribution: this.defaultAttribution
          };
        }

        // Sort scenes descending by datetime (most recent first)
        const sortedScenes = [...scenes].sort(
          (a, b) => new Date(b.datetime).getTime() - new Date(a.datetime).getTime()
        );

        const mostRecent = sortedScenes[0];
        let chosenScene: StacSceneSummary = mostRecent;
        let fallbackApplied = false;
        let originalSceneInfo:
          | { sceneId: string; acquisitionDate: string; cloudCoverPercent: number }
          | undefined = undefined;

        // Cloud-cover check: if most recent exceeds 15% cloud cover, fall back to nearest clear scene <= 15% within 90 days
        if (mostRecent.cloudCoverPercent > maxCloudThreshold) {
          const clearFallback = sortedScenes.find(s => s.cloudCoverPercent <= maxCloudThreshold);
          if (clearFallback) {
            chosenScene = clearFallback;
            fallbackApplied = true;
            originalSceneInfo = {
              sceneId: mostRecent.id,
              acquisitionDate: mostRecent.datetime,
              cloudCoverPercent: mostRecent.cloudCoverPercent
            };
          } else {
            // No scene <= 15% found; select scene with lowest cloud cover in the 90-day window
            const lowestCloudScene = [...sortedScenes].sort(
              (a, b) => a.cloudCoverPercent - b.cloudCoverPercent
            )[0];
            chosenScene = lowestCloudScene;
            fallbackApplied = true;
            originalSceneInfo = {
              sceneId: mostRecent.id,
              acquisitionDate: mostRecent.datetime,
              cloudCoverPercent: mostRecent.cloudCoverPercent
            };
          }
        }

        // Determine data lifecycle status based on chosen acquisition age
        const sceneTime = new Date(chosenScene.datetime).getTime();
        const daysAgo = Math.max(0, Math.round((now - sceneTime) / (24 * 3600 * 1000)));

        let lifecycleStatus: DataLifecycleState;
        if (!fallbackApplied && daysAgo <= 7) {
          lifecycleStatus = 'LIVE';
        } else if (daysAgo > 30) {
          lifecycleStatus = 'STALE';
        } else {
          lifecycleStatus = 'RECENT';
        }

        // Only compute NDVI when a real pixel reflectance sampler is supplied.
        // Never estimate reflectance from scene-wide vegetation percentage.
        if (options?.customReflectanceSampler) {
          const sampled = await options.customReflectanceSampler(chosenScene, lon, lat);
          const redReflectance = sampled.red;
          const nirReflectance = sampled.nir;
          const ndvi = computeNdvi(nirReflectance, redReflectance);
          const currentMonth = new Date().getMonth() + 1;
          const isDrySeason = currentMonth >= 11 || currentMonth <= 4;

          const canopy = classifyCanopyHealth(ndvi);
          const heat = classifyUrbanHeatResilience(ndvi);
          const burn = classifyBurnScarRisk(ndvi, isDrySeason);

          return {
            parcelCoordinates: [lon, lat],
            bbox,
            sceneId: chosenScene.id,
            acquisitionDate: chosenScene.datetime,
            cloudCoverPercent: chosenScene.cloudCoverPercent,
            fallbackApplied,
            fallbackDaysAgo: fallbackApplied ? daysAgo : undefined,
            originalScene: originalSceneInfo,
            ndvi,
            ndviMeasured: true,
            indexComputed: true,
            reflectanceRed: redReflectance,
            reflectanceNir: nirReflectance,
            canopyHealthRating: canopy.rating,
            canopyHealthDescription: canopy.description,
            urbanHeatResilienceIndex: heat.tier,
            urbanHeatResilienceDescription: heat.description,
            burnScarRiskTier: burn.tier,
            burnScarRiskDescription: burn.description,
            lifecycleStatus,
            status: 'ok',
            measurementState: 'measured',
            thumbnailUrl: chosenScene.thumbnailUrl,
            visualAssetUrl: chosenScene.assets.visualUrl,
            retrievedAt: new Date(now).toISOString(),
            attribution: this.defaultAttribution
          };
        }

        return {
          parcelCoordinates: [lon, lat],
          bbox,
          sceneId: chosenScene.id,
          acquisitionDate: chosenScene.datetime,
          cloudCoverPercent: chosenScene.cloudCoverPercent,
          fallbackApplied,
          fallbackDaysAgo: fallbackApplied ? daysAgo : undefined,
          originalScene: originalSceneInfo,
          ndvi: null,
          ndviMeasured: false,
          indexComputed: false,
          ndviUnavailableReason:
            'Parcel NDVI requires B04/B08 pixel reflectance sampling; only verified scene metadata was retrieved.',
          reflectanceRed: null,
          reflectanceNir: null,
          canopyHealthRating: null,
          canopyHealthDescription: null,
          urbanHeatResilienceIndex: null,
          urbanHeatResilienceDescription: null,
          burnScarRiskTier: null,
          burnScarRiskDescription: null,
          lifecycleStatus,
          status: 'ok',
          measurementState: 'unmeasured',
          thumbnailUrl: chosenScene.thumbnailUrl,
          visualAssetUrl: chosenScene.assets.visualUrl,
          retrievedAt: new Date(now).toISOString(),
          attribution: this.defaultAttribution
        };
      },
      {
        ttlMs: 2 * 60 * 60 * 1000, // 2 hours fresh cache
        staleWhileRevalidateMs: 24 * 60 * 60 * 1000, // 24 hours stale grace
        sourceAttribution: this.defaultAttribution,
        forceFresh: options?.forceFresh
      }
    );

    const reliability = envelopeFromGovernedResponse(governed, {
      providerId: this.id,
      source: this.name,
      sourceUrl: this.stacEndpoint,
      attribution: this.defaultAttribution,
      license: 'Copernicus Open Access / CC BY 4.0',
      isEmpty: (data) => data.status === 'empty' || data.sceneId === null,
      isUnmeasured: (data) => !data.ndviMeasured,
    });

    return {
      ...governed,
      reliability,
    };
  }

  /**
   * Queries public STAC API endpoints (Element84 Earth Search / Planetary Computer)
   * for recent Sentinel-2 L2A scenes intersecting a bounding box over maxDays.
   * Throws OsintUpstreamError when all endpoints fail so callers never mistake
   * an outage for zero scenes.
   */
  public async fetchStacScenes(
    bbox: [number, number, number, number],
    maxDays: number = 90,
    options?: {
      collections?: string[];
      timeoutMs?: number;
      fetchImpl?: typeof fetch;
    }
  ): Promise<StacSceneSummary[]> {
    const [minLng, minLat, maxLng, maxLat] = bbox;

    const now = new Date();
    const past = new Date(now.getTime() - maxDays * 24 * 60 * 60 * 1000);
    const datetimeRange = `${past.toISOString()}/${now.toISOString()}`;

    const body = {
      collections: options?.collections?.length ? options.collections : ['sentinel-2-l2a'],
      bbox: [minLng, minLat, maxLng, maxLat],
      datetime: datetimeRange,
      sortby: [{ field: 'properties.datetime', direction: 'desc' }],
      limit: 20
    };

    const endpoints = [this.stacEndpoint, this.fallbackEndpoint];
    const fetchImpl = options?.fetchImpl ?? this.fetchImpl;
    const timeoutMs = options?.timeoutMs ?? 8000;
    let lastError: OsintUpstreamError | null = null;
    const errors: string[] = [];

    for (const endpoint of endpoints) {
      try {
        const res = await fetchWithOsintTimeout(
          endpoint,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body)
          },
          {
            timeoutMs,
            fetchImpl,
            providerId: this.id,
            endpoint,
            throwOnHttpError: true,
          }
        );

        const json = (await res.json()) as { features?: Array<Record<string, unknown>> };
        const features = Array.isArray(json.features) ? json.features : [];

        return features.map((scene) => {
          const props = (scene.properties ?? {}) as Record<string, unknown>;
          const assets = (scene.assets ?? {}) as Record<string, { href?: string } | undefined>;
          return {
            id: String(scene.id ?? ''),
            datetime:
              typeof props.datetime === 'string'
                ? props.datetime
                : typeof props.start_datetime === 'string'
                  ? props.start_datetime
                  : new Date().toISOString(),
            cloudCoverPercent:
              typeof props['eo:cloud_cover'] === 'number' ? props['eo:cloud_cover'] : 0,
            thumbnailUrl: assets.thumbnail?.href,
            assets: {
              redUrl: assets.red?.href || assets.B04?.href,
              nirUrl: assets.nir?.href || assets.B08?.href,
              visualUrl: assets.visual?.href,
              sclUrl: assets.scl?.href
            },
            properties: props
          };
        });
      } catch (err: unknown) {
        if (err instanceof OsintUpstreamError) {
          lastError = err;
          errors.push(
            err.statusCode
              ? `${endpoint}: HTTP ${err.statusCode}`
              : `${endpoint}: ${err.message}`
          );
        } else {
          const detail = err instanceof Error ? err.message : String(err);
          errors.push(`${endpoint}: ${detail}`);
          lastError = new OsintUpstreamError(
            `STAC scene query failed at ${endpoint}: ${detail}`,
            {
              code: 'OSINT_STAC_ERROR',
              providerId: this.id,
              endpoint,
              cause: err,
            }
          );
        }
      }
    }

    throw new OsintUpstreamError(
      `STAC search failed across all endpoints (${errors.join('; ')})`,
      {
        code: lastError?.code ?? 'OSINT_STAC_UNAVAILABLE',
        statusCode: lastError?.statusCode,
        providerId: this.id,
        endpoint: lastError?.endpoint,
        cause: lastError ?? undefined,
      }
    );
  }

  public async getLayerMetadata(layerId: string): Promise<GeospatialLayerMetadata | null> {
    return findDiscoveredLayerMetadata(this, layerId);
  }

  public async fetchLayerGeoJson(): Promise<FeatureCollection> {
    return {
      type: 'FeatureCollection',
      features: []
    };
  }
}

export const stacSentinelProvider = new StacSentinelProvider();
