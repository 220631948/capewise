/**
 * ============================================================
 * FILE: src/sources/index.ts
 * PURPOSE:
 *   Barrel module aggregating every map data-source catalog into a
 *   single typed ALL_SOURCES registry with lookup helpers. This is the
 *   canonical import point for the source catalog across the app
 *   (`@/sources`), so consumers never reach into catalog files.
 *
 * RESPONSIBILITIES:
 *   - Import all source descriptors from the sibling catalog modules
 *   - Export ALL_SOURCES: MapSourceContract[] for
 *     registry/layer iteration (entry count is asserted, not stated here -
 *     see scripts/all-sources-parity.test.ts, which fails when this header
 *     and the registry disagree)
 *   - Export getSourceById(id) and getSourcesByCategory(category)
 *     lookup helpers
 *
 * ARCHITECTURE ROLE:
 *   Registry aggregation layer between the catalog modules and their
 *   consumers: MapPage and AddBookmarkDialog render layer toggles from
 *   ALL_SOURCES, DataStatusBanner reports health, and the sources UI
 *   (SourcesPage / SourceDetailPage) resolves sources by id/category.
 *
 * KEY ELEMENTS:
 *   - ALL_SOURCES: GoogleMapsPlatformSource, GoogleTrafficSource,
 *     SaDeedsSource, Property24Source, CctErfBoundariesSource,
 *     CctZoningSource, OdpParkingSource, OdpRailwaySource,
 *     OdpRoadCenterlineSource, OdpSplitZoningSource, OdpLibrariesSource,
 *     OdpHealthSource, OdpMyCitiStopsSource, OdpParksSource,
 *     EnvironmentalNdviSource, WcgpCadastreSource, WcgProvincialCadastreSource,
 *     WcgpZoningSource, WcgpAdminBoundariesSource, FloodRiskSource, ComplianceRiskSource
 *   - getSourceById(id): MapSourceContract | undefined (linear find)
 *   - getSourcesByCategory(category): MapSourceContract[]
 *
 * DEPENDENCIES:
 *   - ./GoogleMapsSource, ./DataSources, ./CctSources,
 *     ./OdpAmenitySources, ./EnvironmentalSources, ./WcgpSources,
 *     ./RiskSources
 *   - ../contracts/MapSourceContract (MapSourceContract type)
 *
 * DATA FLOW:
 *   Input:
 *     static source constants imported from catalog modules
 *   Output:
 *     ALL_SOURCES array and lookup results consumed by the layer
 *     registry, sources pages, and data-status components
 *
 * CHANGE NOTES:
 *   - AerialSources (OpenAerialMap / NASA GIBS) is intentionally NOT
 *     aggregated here; add it if imagery should appear in the UI
 *   - getSourceById uses Array.find; fine for the small catalog
 *   - 2026-09-04 ODP live-swap: registered OdpParkingSource,
 *     OdpRailwaySource, OdpRoadCenterlineSource from
 *     ./OdpAmenitySources (verified-live esapqa FeatureServers)
 *   - 2026-09-04 phase-2 amenity overlays: registered
 *     OdpSplitZoningSource, OdpLibrariesSource, OdpHealthSource,
 *     OdpMyCitiStopsSource, OdpParksSource (each verified live with
 *     curl resultRecordCount=1 + outSR=4326 before wiring)
 *
 * AI AGENT NOTES:
 *   - Pure aggregation - do not add runtime dependencies
 *   - Register new sources here or they will not surface in the
 *     sources UI or layer registry
 * ============================================================
 */
import { GoogleMapsPlatformSource, GoogleTrafficSource } from './GoogleMapsSource';
import { MapSourceContract } from '../contracts/MapSourceContract';
import { SaDeedsSource, Property24Source } from './DataSources';
import { CctErfBoundariesSource, CctZoningSource } from './CctSources';
import { OdpParkingSource, OdpRailwaySource, OdpRoadCenterlineSource, OdpSplitZoningSource, OdpLibrariesSource, OdpHealthSource, OdpMyCitiStopsSource, OdpParksSource } from './OdpAmenitySources';
import { EnvironmentalNdviSource } from './EnvironmentalSources';
import { WcgpCadastreSource, WcgProvincialCadastreSource, WcgpZoningSource, WcgpAdminBoundariesSource } from './WcgpSources';
import { FloodRiskSource, ComplianceRiskSource } from './RiskSources';

export const ALL_SOURCES: MapSourceContract[] = [
  GoogleMapsPlatformSource,
  GoogleTrafficSource,
  SaDeedsSource,
  Property24Source,
  CctErfBoundariesSource,
  CctZoningSource,
  OdpParkingSource,
  OdpRailwaySource,
  OdpRoadCenterlineSource,
  OdpSplitZoningSource,
  OdpLibrariesSource,
  OdpHealthSource,
  OdpMyCitiStopsSource,
  OdpParksSource,
  EnvironmentalNdviSource,
  WcgpCadastreSource,
  WcgProvincialCadastreSource,
  WcgpZoningSource,
  WcgpAdminBoundariesSource,
  
  FloodRiskSource,
  ComplianceRiskSource
];

export function getSourceById(id: string): MapSourceContract | undefined {
  return ALL_SOURCES.find(s => s.id === id);
}

export function getSourcesByCategory(category: string): MapSourceContract[] {
  return ALL_SOURCES.filter(s => s.category === category);
}
