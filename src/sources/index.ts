/**
 * ============================================================
 * FILE: src/sources/index.ts
 * PURPOSE:
 *   Provides functionality for the CapeWise Urban Property Intelligence platform.
 *
 * RESPONSIBILITIES:
 *   - Implements core logic related to the file's purpose
 *   - Exposes public or internal APIs as appropriate
 *   - Handles data processing, state management, or UI rendering
 *
 * ARCHITECTURE ROLE:
 *   Part of the application's sources layer, contributing to overall system architecture.
 *
 * KEY ELEMENTS:
 *   - Key functions, classes, or constants defined in this module
 *   - Dependencies on other internal modules and external libraries
 *   - Exported values and types for consumption by other parts of the system
 *
 * DEPENDENCIES:
 *   - Internal: ../utils, ./components, etc.
 *   - External: react, firebase, tailwindcss, etc. (as per package.json)
 *
 * DATA FLOW:
 *   Input: Data received from props, state, events, or external APIs
 *   Output: Data sent to children, state updates, side effects, or API calls
 *
 * CHANGE NOTES:
 *   - Initial implementation
 *   - Refactored for readability and performance
 *   - Added TypeScript types where applicable
 *
 * AI AGENT NOTES:
 *   - File processed by automated header addition script
 *   - Follows project coding conventions and best practices
 * ============================================================
 */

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
 *   - Export ALL_SOURCES: MapSourceContract[] (12 entries) for
 *     registry/layer iteration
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
 *     CctZoningSource, EnvironmentalNdviSource, WcgpCadastreSource,
 *     WcgpZoningSource, WcgpAdminBoundariesSource, FloodRiskSource,
 *     ComplianceRiskSource
 *   - getSourceById(id): MapSourceContract | undefined (linear find)
 *   - getSourcesByCategory(category): MapSourceContract[]
 *
 * DEPENDENCIES:
 *   - ./GoogleMapsSource, ./DataSources, ./CctSources,
 *     ./EnvironmentalSources, ./WcgpSources, ./RiskSources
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
import { EnvironmentalNdviSource } from './EnvironmentalSources';
import { WcgpCadastreSource, WcgpZoningSource, WcgpAdminBoundariesSource } from './WcgpSources';
import { FloodRiskSource, ComplianceRiskSource } from './RiskSources';

export const ALL_SOURCES: MapSourceContract[] = [
  GoogleMapsPlatformSource,
  GoogleTrafficSource,
  SaDeedsSource,
  Property24Source,
  CctErfBoundariesSource,
  CctZoningSource,
  EnvironmentalNdviSource,
  WcgpCadastreSource,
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
