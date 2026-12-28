/**
 * ============================================================
 * FILE: src/services/geospatialProviders/GeospatialProviderRegistry.ts
 * PURPOSE:
 *   Centralized registry and lifecycle manager for external geospatial data providers.
 *   Provides unified layer discovery, multi-provider health monitoring, layer
 *   resolution, and dynamic layer interchange across City of Cape Town ArcGIS Online,
 *   Western Cape Spatial Data Warehouse, Google Earth Engine (GEE), and
 *   arbitrary open GeoJSON/OGC service feeds.
 *
 * RESPONSIBILITIES:
 *   - Maintain registry of registered GeospatialDataProvider implementations
 *   - Aggregate layer discovery across all registered providers with category & text search
 *   - Perform asynchronous health auditing across all providers
 *   - Resolve layer identifiers to their governing provider and metadata contracts
 *   - Guarantee singleton access for consistent client-side layer state
 *
 * ARCHITECTURE ROLE:
 *   Core architectural hub bridging disparate external spatial providers
 *   to OpenDataPortalExplorerModal, MapPage layer lists, LayerAttributionBar,
 *   and spatial analytical pipelines.
 *
 * KEY ELEMENTS:
 *   - GeospatialProviderRegistry (Singleton class)
 *   - registerProvider(), getProvider(), getAllProviders()
 *   - discoverAllLayers(): Cross-provider layer aggregation
 *   - checkAllHealth(): Parallel health status resolution
 *   - resolveLayer(): Finds governing provider for a given layer ID
 *   - geospatialProviderRegistry: Exported canonical singleton instance
 *
 * DEPENDENCIES:
 *   - @/types/geospatialProvider (GeospatialDataProvider, DiscoveredGeospatialLayer, etc.)
 *   - ./CityOfCapeTownProvider
 *   - ./WesternCapeProvider
 *   - ./EarthEngineProvider
 *   - ./OpenGeoJsonProvider
 *   - ./StacSentinelProvider
 *   - ./OpenMeteoWeatherProvider
 *   - ./FirmsFireProvider
 *   - ./UsgsSeismicProvider
 *   - ./OsmTransportProvider
 *
 * DATA FLOW:
 *   Input:
 *     Discovery search terms, category filters, layer lookup IDs
 *   Output:
 *     Aggregated DiscoveredGeospatialLayer arrays and health reports
 *
 * CHANGE NOTES:
 *   - Built to fulfill the CapeWise Extensible Provider Architecture specification
 *   - Automatically seeds City of Cape Town, Western Cape, Earth Engine, and OpenGeoJson providers
 *   - 2026-09-09: Registered OpenMeteoWeatherProvider, FirmsFireProvider, UsgsSeismicProvider, OsmTransportProvider
 *   - 2026-09-10: Added getStacSentinelProvider() getter for Earth Observation analysis
 *   - Resilient against single-provider network degradation
 *
 * AI AGENT NOTES:
 *   - Always use the exported singleton instance geospatialProviderRegistry
 *   - Never mutate provider internals directly; use registry helper methods
 * ============================================================
 */

import type {
  GeospatialDataProvider,
  DiscoveredGeospatialLayer,
  ProviderHealthStatus
} from '@/types/geospatialProvider';
import { CityOfCapeTownProvider } from './CityOfCapeTownProvider';
import { WesternCapeProvider } from './WesternCapeProvider';
import { EarthEngineProvider } from './EarthEngineProvider';
import { OpenGeoJsonProvider } from './OpenGeoJsonProvider';
import { StacSentinelProvider } from './StacSentinelProvider';
import { OpenMeteoWeatherProvider } from './OpenMeteoWeatherProvider';
import { FirmsFireProvider } from './FirmsFireProvider';
import { UsgsSeismicProvider } from './UsgsSeismicProvider';
import { OsmTransportProvider } from './OsmTransportProvider';
import { SanbiProvider, SANBI_PROVIDER_ID } from './SanbiProvider';
import { CsgProvider, CSG_PROVIDER_ID } from './CsgProvider';
import { NgiProvider, NGI_PROVIDER_ID } from './NgiProvider';
import { SansaProvider, SANSA_PROVIDER_ID } from './SansaProvider';

export class GeospatialProviderRegistry {
  private static instance: GeospatialProviderRegistry | null = null;
  private providers: Map<string, GeospatialDataProvider> = new Map();

  private constructor() {
    this.registerDefaultProviders();
  }

  public static getInstance(): GeospatialProviderRegistry {
    if (!GeospatialProviderRegistry.instance) {
      GeospatialProviderRegistry.instance = new GeospatialProviderRegistry();
    }
    return GeospatialProviderRegistry.instance;
  }

  private registerDefaultProviders(): void {
    const cct = new CityOfCapeTownProvider();
    const wcg = new WesternCapeProvider();
    const ee = new EarthEngineProvider();
    const openGeoJson = new OpenGeoJsonProvider();
    const stacSentinel = new StacSentinelProvider();
    const weather = new OpenMeteoWeatherProvider();
    const fire = new FirmsFireProvider();
    const seismic = new UsgsSeismicProvider();
    const transport = new OsmTransportProvider();
    const sanbi = new SanbiProvider();
    const csg = new CsgProvider();
    const ngi = new NgiProvider();
    const sansa = new SansaProvider();

    this.registerProvider(cct);
    this.registerProvider(wcg);
    this.registerProvider(ee);
    this.registerProvider(openGeoJson);
    this.registerProvider(stacSentinel);
    this.registerProvider(weather);
    this.registerProvider(fire);
    this.registerProvider(seismic);
    this.registerProvider(transport);
    this.registerProvider(sanbi);
    this.registerProvider(csg);
    this.registerProvider(ngi);
    this.registerProvider(sansa);
  }

  public registerProvider(provider: GeospatialDataProvider): void {
    this.providers.set(provider.id, provider);
  }

  public getProvider(id: string): GeospatialDataProvider | undefined {
    return this.providers.get(id);
  }

  public getAllProviders(): GeospatialDataProvider[] {
    return Array.from(this.providers.values());
  }

  public getOpenGeoJsonProvider(): OpenGeoJsonProvider | undefined {
    return this.providers.get('open-geojson-provider') as OpenGeoJsonProvider | undefined;
  }

  public getEarthEngineProvider(): EarthEngineProvider | undefined {
    return this.providers.get('earth-engine-provider') as EarthEngineProvider | undefined;
  }

  public getStacSentinelProvider(): StacSentinelProvider | undefined {
    return this.providers.get('stac-sentinel-provider') as StacSentinelProvider | undefined;
  }

  public getWeatherProvider(): OpenMeteoWeatherProvider | undefined {
    return this.providers.get('open-meteo-weather-provider') as OpenMeteoWeatherProvider | undefined;
  }

  public getFireProvider(): FirmsFireProvider | undefined {
    return this.providers.get('firms-fire-provider') as FirmsFireProvider | undefined;
  }

  public getSeismicProvider(): UsgsSeismicProvider | undefined {
    return this.providers.get('usgs-seismic-provider') as UsgsSeismicProvider | undefined;
  }

  public getTransportProvider(): OsmTransportProvider | undefined {
    return this.providers.get('osm-transport-provider') as OsmTransportProvider | undefined;
  }

  public getSanbiProvider(): SanbiProvider | undefined {
    return this.providers.get(SANBI_PROVIDER_ID) as SanbiProvider | undefined;
  }

  public getCsgProvider(): CsgProvider | undefined {
    return this.providers.get(CSG_PROVIDER_ID) as CsgProvider | undefined;
  }

  public getNgiProvider(): NgiProvider | undefined {
    return this.providers.get(NGI_PROVIDER_ID) as NgiProvider | undefined;
  }

  public getSansaProvider(): SansaProvider | undefined {
    return this.providers.get(SANSA_PROVIDER_ID) as SansaProvider | undefined;
  }

  /**
   * Runs health checks in parallel across all registered providers.
   */
  public async checkAllHealth(): Promise<Record<string, ProviderHealthStatus>> {
    const results: Record<string, ProviderHealthStatus> = {};
    const checks = Array.from(this.providers.values()).map(async provider => {
      try {
        const health = await provider.checkHealth();
        results[provider.id] = health;
      } catch (err: unknown) {
        results[provider.id] = {
          status: 'offline',
          message: err instanceof Error ? err.message : 'Health check threw exception',
          lastChecked: new Date().toISOString()
        };
      }
    });

    await Promise.allSettled(checks);
    return results;
  }

  /**
   * Aggregates layer discovery across registered providers with query and category filtering.
   */
  public async discoverAllLayers(options?: {
    query?: string;
    category?: string;
    providerId?: string;
  }): Promise<DiscoveredGeospatialLayer[]> {
    let targetProviders = Array.from(this.providers.values());

    if (options?.providerId && options.providerId !== 'all') {
      const specific = this.providers.get(options.providerId);
      targetProviders = specific ? [specific] : [];
    }

    const promises = targetProviders.map(async provider => {
      try {
        return await provider.discoverLayers(options?.query, options?.category);
      } catch (err) {
        console.warn(`[ProviderRegistry] Discovery failed for provider ${provider.id}:`, err);
        return [];
      }
    });

    const layerArrays = await Promise.all(promises);
    return layerArrays.flat();
  }

  /**
   * Resolves a layer ID to its discovered layer item and governing provider.
   */
  public async resolveLayer(
    layerId: string
  ): Promise<{ layer: DiscoveredGeospatialLayer; provider: GeospatialDataProvider } | null> {
    for (const provider of this.providers.values()) {
      try {
        const layers = await provider.discoverLayers();
        const found = layers.find(l => l.id === layerId);
        if (found) {
          return { layer: found, provider };
        }
      } catch (err) {
        console.warn(`[ProviderRegistry] Error resolving layer ${layerId} on ${provider.id}:`, err);
      }
    }
    return null;
  }
}

export const geospatialProviderRegistry = GeospatialProviderRegistry.getInstance();
