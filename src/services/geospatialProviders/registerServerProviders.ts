/**
 * ============================================================
 * FILE: src/services/geospatialProviders/registerServerProviders.ts
 * PURPOSE:
 *   SERVER-ONLY bootstrap helper registering NearestFireStationProvider and
 *   SeasonalSpectralDeltaProvider (backed by sentinelCogSampler) into
 *   GeospatialProviderRegistry so Express routes and MCP tools automatically
 *   receive both enrichments without passing manual DossierEnrichmentHooks.
 *
 * ARCHITECTURE ROLE:
 *   STRICTLY SERVER-ONLY module. Import only from server.ts,
 *   src/mcp/capewiseMcpServer.ts, or server-side tests — never from browser
 *   components or GeospatialProviderRegistry.ts — so geotiff and
 *   sentinelCogSampler stay excluded from dist/assets/*.js.
 * ============================================================
 */

import { searchAndSampleSentinelCog } from '../earthObservation/sentinelCogSampler.ts';
import {
  geospatialProviderRegistry,
  type GeospatialProviderRegistry,
} from './GeospatialProviderRegistry.ts';
import {
  NEAREST_FIRE_STATION_PROVIDER_ID,
  NearestFireStationProvider,
} from './NearestFireStationProvider.ts';
import {
  SEASONAL_SPECTRAL_DELTA_PROVIDER_ID,
  SeasonalSpectralDeltaProvider,
} from './SeasonalSpectralDeltaProvider.ts';

export function registerServerGeospatialProviders(
  registry: GeospatialProviderRegistry = geospatialProviderRegistry,
): {
  nearestFireStationProvider: NearestFireStationProvider;
  seasonalSpectralDeltaProvider: SeasonalSpectralDeltaProvider;
} {
  let nearestFireStationProvider = registry.getNearestFireStationProvider();
  if (!nearestFireStationProvider) {
    nearestFireStationProvider = new NearestFireStationProvider();
    registry.registerProvider(nearestFireStationProvider);
  }

  let seasonalSpectralDeltaProvider = registry.getSeasonalSpectralDeltaProvider();
  if (!seasonalSpectralDeltaProvider) {
    seasonalSpectralDeltaProvider = new SeasonalSpectralDeltaProvider({
      sampleCog: searchAndSampleSentinelCog,
    });
    registry.registerProvider(seasonalSpectralDeltaProvider);
  }

  return {
    nearestFireStationProvider,
    seasonalSpectralDeltaProvider,
  };
}

export {
  NEAREST_FIRE_STATION_PROVIDER_ID,
  SEASONAL_SPECTRAL_DELTA_PROVIDER_ID,
};
export {
  createServerDossierEnrichmentHooks,
  type ServerDossierEnrichmentHooksDeps,
} from '../../server/services/dossierEnrichmentService.ts';
